import { commercialTotals, parseManualOverride } from "./cpq-commercial";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { assertSalesAccess } from "@/lib/sales-access";
import { formatRfqReference } from "@/lib/rfq-reference";
import { CpqError, cpqUuid } from "./cpq-configuration";
import {
  cpqSnapshotHash,
  createInquiryPricingSnapshotInTransaction,
  type CpqSnapshotPayload,
} from "./cpq-server";
import {
  assertQuoteValidity,
  checkedAmount,
  manualAmount,
  parseConfiguredDraft,
  readFrozenConfiguration,
  type ExactQuoteAmount,
  type FrozenConfiguration,
} from "./cpq-quotation-contract";

function matchesFrozen(p: CpqSnapshotPayload, frozen: FrozenConfiguration): boolean {
  return (
    p.configurationId === frozen.configurationId &&
    p.configurationVersion === frozen.version &&
    p.currency === frozen.currency &&
    p.quantity === frozen.quantity &&
    Array.isArray(p.selectedOptions) &&
    p.selectedOptions.length === frozen.options.length &&
    frozen.options.every((o) =>
      p.selectedOptions.some(
        (s) =>
          s.key === o.key &&
          s.units === o.units &&
          s.label === o.label &&
          s.groupKey === o.groupKey,
      ),
    )
  );
}

export async function hasConfiguredInquiry(tx: Prisma.TransactionClient, inquiryId: string) {
  return (await tx.cpqInquiryConfiguration.count({ where: { inquiryItem: { inquiryId } } })) > 0;
}

/** Scope, input, immutable RFQ selection, price and quote writes share one transaction. */
export async function saveConfiguredQuotationDraft(
  actorId: string,
  inquiryId: string,
  raw: unknown,
  overrideRaw?: unknown,
) {
  if (!cpqUuid(inquiryId)) throw new CpqError("INVALID_REFERENCE");
  inquiryId = inquiryId.toLowerCase();
  const input = parseConfiguredDraft(raw);
  const override = overrideRaw === undefined ? null : parseManualOverride(overrideRaw, actorId);
  return prisma.$transaction(
    async (tx) => {
      const actor = await assertSalesAccess(tx, actorId, { inquiryId });
      if (
        override &&
        !String(actor.role ?? "")
          .split(",")
          .map((r) => r.trim())
          .includes("admin")
      )
        throw new CpqError("OVERRIDE_ADMIN_REQUIRED");
      // Same advisory lock as CPQ publication, role, CRM ownership and legacy quotation mutations.
      await tx.$queryRaw`SELECT id FROM inquiries WHERE id=${inquiryId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM inquiry_items WHERE "inquiryId"=${inquiryId}::uuid ORDER BY id FOR UPDATE`;
      await assertSalesAccess(tx, actorId, { inquiryId });
      const inquiry = await tx.inquiry.findUniqueOrThrow({
        where: { id: inquiryId },
        include: {
          items: { take: 11, orderBy: { id: "asc" }, include: { cpqConfiguration: true } },
          quotation: { include: { cpqDraft: true } },
        },
      });
      const current = inquiry.quotation;
      if (!inquiry.items.some((item) => item.cpqConfiguration) || inquiry.items.length > 10)
        throw new CpqError("CONFIGURED_INQUIRY_REQUIRED");
      // Legacy drafts are never silently converted; configured drafts can be reopened by the reviewed workflow.
      if (current && (!current.cpqDraft || current.status !== "DRAFT"))
        throw new CpqError("LEGACY_OR_LOCKED_QUOTATION");
      if (input.expectedToken !== (current?.cpqDraft?.editToken ?? "NEW"))
        throw new CpqError("STALE_DRAFT");
      const manualItems = inquiry.items.filter((item) => override || !item.cpqConfiguration);
      const manual = new Map(input.manualPrices.map((row) => [row.inquiryItemId, row.unitPrice]));
      if (manual.size !== manualItems.length || manualItems.some((item) => !manual.has(item.id)))
        throw new CpqError("INVALID_MANUAL_PRICE_SCOPE");
      const prepared: {
        inquiryItemId: string;
        modelCode: string | null;
        description: string;
        quantity: number;
        unitPrice: string | null;
        pricingSnapshotId: string | null;
        amount: ExactQuoteAmount | null;
      }[] = [];
      const [clock] = await tx.$queryRaw<
        { at: Date }[]
      >`SELECT date_trunc('milliseconds',clock_timestamp()) AS at`;
      const now = clock.at;
      assertQuoteValidity(input.terms.validUntil, null, now);
      for (const item of inquiry.items) {
        const base = {
          inquiryItemId: item.id,
          modelCode: item.modelSnapshot,
          description: item.productNameSnapshot ?? item.modelSnapshot ?? "Custom project",
          quantity: item.quantity,
        };
        if (override && item.cpqConfiguration) {
          const frozen = readFrozenConfiguration(item.cpqConfiguration.payload);
          if (
            frozen.currency !== input.terms.currency ||
            frozen.quantity !== item.quantity ||
            frozen.quantity !== item.cpqConfiguration.quantity ||
            frozen.configurationId !== item.cpqConfiguration.configurationId
          )
            throw new CpqError("CONFIGURATION_CHANGED");
        }
        if (override || !item.cpqConfiguration) {
          const unitPrice = manual.get(item.id) ?? null;
          if (override && unitPrice === null) throw new CpqError("INVALID_OVERRIDE");
          prepared.push({
            ...base,
            unitPrice,
            pricingSnapshotId: null,
            amount: unitPrice === null ? null : manualAmount(item.quantity, unitPrice),
          });
          continue;
        }
        const frozen = readFrozenConfiguration(item.cpqConfiguration.payload);
        if (
          frozen.configurationId !== item.cpqConfiguration.configurationId ||
          frozen.quantity !== item.quantity ||
          frozen.quantity !== item.cpqConfiguration.quantity
        )
          throw new CpqError("CONFIGURATION_CHANGED");
        if (frozen.currency !== input.terms.currency) throw new CpqError("CURRENCY_MISMATCH");
        const result = await createInquiryPricingSnapshotInTransaction(
          tx,
          actorId,
          inquiryId,
          item.id,
          { currency: frozen.currency, selections: frozen.selections },
          { id: frozen.configurationId, version: frozen.version, calculatedAt: now },
        );
        const p = result.payload;
        if (
          p.companyId !== inquiry.companyId ||
          p.inquiryItemId !== item.id ||
          p.quantity !== item.quantity ||
          !matchesFrozen(p, frozen)
        )
          throw new CpqError("CONFIGURATION_CHANGED");
        assertQuoteValidity(input.terms.validUntil, p.priceValidUntil, now);
        const amount = checkedAmount({ ...p, unitPrice: p.netUnitPrice });
        prepared.push({
          ...base,
          modelCode: item.modelSnapshot ?? p.product.modelCode,
          description: item.productNameSnapshot ?? p.product.name,
          unitPrice: amount.unitPrice,
          pricingSnapshotId: result.id,
          amount,
        });
      }
      const editToken = randomUUID();
      const quotation = current
        ? await tx.quotation.update({ where: { id: current.id }, data: input.terms })
        : await tx.quotation.create({
            data: {
              ...input.terms,
              inquiryId,
              quotationNumber: `${formatRfqReference(inquiry.referenceSeq, inquiry.createdAt)}-Q01`,
              status: "DRAFT",
            },
          });
      if (current) {
        // Old draft bindings cascade with their editable lines. Price evidence itself is never deleted.
        await tx.quotationLine.deleteMany({ where: { quotationId: quotation.id } });
        await tx.cpqQuotationDraft.update({
          where: { quotationId: quotation.id },
          data: { editToken, commercialOverride: override ? { ...override } : {} },
        });
      } else
        await tx.cpqQuotationDraft.create({
          data: {
            quotationId: quotation.id,
            editToken,
            commercialOverride: override ? { ...override } : {},
          },
        });
      for (const [position, row] of prepared.entries()) {
        const line = await tx.quotationLine.create({
          data: {
            quotationId: quotation.id,
            inquiryItemId: row.inquiryItemId,
            modelCode: row.modelCode,
            description: row.description,
            quantity: row.quantity,
            unitPrice: row.unitPrice,
            position,
          },
        });
        if (row.pricingSnapshotId)
          await tx.cpqQuotationDraftLine.create({
            data: { quotationLineId: line.id, pricingSnapshotId: row.pricingSnapshotId },
          });
      }
      await tx.quotationActivity.create({
        data: {
          quotationId: quotation.id,
          actorId,
          action: override ? "CPQ_MANUAL_OVERRIDE" : "CPQ_DRAFT_PRICED",
          details: override
            ? `Manual quotation: ${override.reason}; freight ${override.shipping}; tax ${override.tax}; ${input.terms.currency}.`
            : `Server-priced configured draft; ${prepared.filter((row) => row.pricingSnapshotId).length} configured line(s).`,
        },
      });
      return {
        quotationId: quotation.id,
        editToken,
        totals: commercialTotals(
          prepared.map((r) => r.amount),
          override,
        ),
      };
    },
    { maxWait: 5000, timeout: 30000 },
  );
}

// Pure read validation: accept only the persisted price bound to this draft line.
// No internal pricing payload is returned to a component or browser.
export function boundDraftAmount(
  row: {
    inquiryItemId: string | null;
    quantity: number;
    unitPrice: { toString(): string } | null;
    cpqBinding: {
      pricingSnapshot: {
        id: string;
        inquiryItemId: string;
        companyId: string;
        configurationId: string;
        productId: string;
        bookId: string;
        actorId: string;
        currency: string;
        quantity: number;
        total: { toFixed(n: number): string };
        payload: unknown;
        contentHash: string;
      };
    } | null;
  },
  companyId: string,
  currency: string,
  frozen: FrozenConfiguration | null,
  inquiryId: string,
): ExactQuoteAmount | null {
  const snapshot = row.cpqBinding?.pricingSnapshot;
  if (!snapshot) {
    if (frozen) throw new CpqError("INVALID_DRAFT_BINDING");
    return row.unitPrice === null ? null : manualAmount(row.quantity, row.unitPrice.toString());
  }
  if (!frozen) throw new CpqError("INVALID_DRAFT_BINDING");
  const p = snapshot.payload as CpqSnapshotPayload;
  if (
    !p ||
    p.schemaVersion !== 1 ||
    !matchesFrozen(p, frozen) ||
    p.inquiryId !== inquiryId ||
    p.configurationId !== snapshot.configurationId ||
    p.product?.id !== snapshot.productId ||
    p.bookId !== snapshot.bookId ||
    p.actorId !== snapshot.actorId ||
    cpqSnapshotHash(p) !== snapshot.contentHash ||
    snapshot.inquiryItemId !== row.inquiryItemId ||
    p.inquiryItemId !== row.inquiryItemId ||
    snapshot.companyId !== companyId ||
    p.companyId !== companyId ||
    snapshot.currency !== currency ||
    p.currency !== currency ||
    snapshot.quantity !== row.quantity ||
    p.quantity !== row.quantity
  )
    throw new CpqError("INVALID_DRAFT_BINDING");
  const amount = checkedAmount({ ...p, unitPrice: p.netUnitPrice });
  if (
    row.unitPrice === null ||
    manualAmount(row.quantity, row.unitPrice.toString()).unitPrice !== amount.unitPrice ||
    snapshot.total.toFixed(2) !== amount.total
  )
    throw new CpqError("INVALID_DRAFT_BINDING");
  return amount;
}
