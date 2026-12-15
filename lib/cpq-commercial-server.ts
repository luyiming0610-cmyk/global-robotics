import { randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { assertSalesAccess } from "@/lib/sales-access";
import { recordEvent } from "@/lib/quotation-delivery";
import { getQuotationReviewIssues } from "./quotation-review";
import { CpqError } from "./cpq-configuration";
import { boundDraftAmount } from "./cpq-quotation-draft";
import {
  assertQuoteValidity,
  manualAmount,
  readFrozenConfiguration,
} from "./cpq-quotation-contract";
import { commercialLines, readManualOverride } from "./cpq-commercial";
import type { CpqSnapshotPayload } from "./cpq-server";

/** Call with scoped inquiry access. In write transactions the shared sales lock is already held. */
export async function loadConfiguredCommercial(
  tx: Prisma.TransactionClient,
  inquiryId: string,
  now = new Date(),
) {
  const q = await tx.quotation.findUniqueOrThrow({
    where: { inquiryId },
    include: {
      cpqDraft: true,
      lines: {
        orderBy: [{ position: "asc" }, { id: "asc" }],
        include: { cpqBinding: { include: { pricingSnapshot: true } } },
      },
      inquiry: {
        include: { company: true, contact: true, items: { include: { cpqConfiguration: true } } },
      },
    },
  });
  if (
    !q.cpqDraft ||
    q.lines.length !== q.inquiry.items.length ||
    new Set(q.lines.map((l) => l.inquiryItemId)).size !== q.lines.length ||
    !q.inquiry.items.some((i) => i.cpqConfiguration)
  )
    throw new CpqError("INVALID_DRAFT_BINDING");
  const override = readManualOverride(q.cpqDraft.commercialOverride);
  const evidence: {
    inquiryItemId: string;
    pricingSnapshotId: string | null;
    contentHash: string | null;
  }[] = [];
  const rows = q.lines.map((l) => {
    const item = q.inquiry.items.find((i) => i.id === l.inquiryItemId);
    if (!item || item.quantity !== l.quantity) throw new CpqError("INVALID_DRAFT_BINDING");
    const frozen = item.cpqConfiguration
      ? readFrozenConfiguration(item.cpqConfiguration.payload)
      : null;
    if (
      frozen &&
      (frozen.quantity !== item.quantity ||
        frozen.currency !== q.currency ||
        frozen.configurationId !== item.cpqConfiguration?.configurationId)
    )
      throw new CpqError("INVALID_DRAFT_BINDING");
    if (override && l.cpqBinding) throw new CpqError("INVALID_OVERRIDE");
    const amount = override
      ? l.unitPrice === null
        ? null
        : manualAmount(l.quantity, l.unitPrice.toString())
      : boundDraftAmount(l, q.inquiry.companyId, q.currency, frozen, inquiryId);
    if (!amount) throw new CpqError("INCOMPLETE_QUOTATION");
    const binding = l.cpqBinding?.pricingSnapshot;
    const p = binding?.payload as CpqSnapshotPayload | undefined;
    if (q.status === "DRAFT") assertQuoteValidity(q.validUntil, p?.priceValidUntil ?? null, now);
    evidence.push({
      inquiryItemId: item.id,
      pricingSnapshotId: binding?.id ?? null,
      contentHash: binding?.contentHash ?? null,
    });
    const configuration = frozen?.options
      .map((o) => `${o.label} × ${o.units} per product`)
      .join("; ");
    return {
      amount,
      line: {
        modelCode: l.modelCode,
        description: l.description + (configuration ? ` · Configuration: ${configuration}` : ""),
        quantity: l.quantity,
        unitPrice: amount.unitPrice,
        inquiryItemId: item.id,
        requirements: item.requirements,
      },
    };
  });
  const commercial = commercialLines(rows, override);
  return {
    q,
    override,
    evidence,
    ...commercial,
    issues: getQuotationReviewIssues({ ...q, lines: commercial.lines }, now),
  };
}
export async function freezeConfiguredQuotation(
  tx: Prisma.TransactionClient,
  actorId: string,
  inquiryId: string,
  expectedToken: unknown,
) {
  await assertSalesAccess(tx, actorId, { inquiryId });
  await tx.$queryRaw`SELECT id FROM quotations WHERE "inquiryId"=${inquiryId}::uuid FOR UPDATE`;
  const { q, override, evidence, lines, totals, issues } = await loadConfiguredCommercial(
    tx,
    inquiryId,
  );
  if (q.status !== "DRAFT" || !q.cpqDraft || q.cpqDraft.editToken !== expectedToken)
    throw new CpqError("STALE_DRAFT");
  if (issues.length || !q.validUntil) throw new CpqError("INCOMPLETE_QUOTATION");
  const previous = await tx.quotationRevision.aggregate({
    where: { quotationId: q.id },
    _max: { version: true },
  });
  const version = (previous._max.version ?? 0) + 1;
  const snapshot = {
    quotationNumber: q.quotationNumber,
    version,
    companyName: q.inquiry.company.name,
    companyCountry: q.inquiry.company.country,
    contactName: q.inquiry.contact.fullName,
    contactEmail: q.inquiry.contact.email,
    inquirySource: q.inquiry.source,
    currency: q.currency,
    incoterm: q.incoterm,
    deliveryPlace: q.deliveryPlace,
    leadTime: q.leadTime,
    paymentTerms: q.paymentTerms,
    validUntil: q.validUntil.toISOString().slice(0, 10),
    internalNotes: q.notes,
    lines,
    cpqCommercial: {
      schemaVersion: 1,
      editToken: q.cpqDraft.editToken,
      mode: override ? "MANUAL" : "AUTOMATIC",
      override: override ? { ...override } : null,
      totals,
      evidence,
    },
  };
  const revision = await tx.quotationRevision.create({
    data: { quotationId: q.id, version, reviewedById: actorId, snapshot },
  });
  await tx.quotation.update({ where: { id: q.id }, data: { status: "READY" } });
  await tx.quotationActivity.create({
    data: {
      quotationId: q.id,
      actorId,
      action: "MARKED_READY",
      details: `Configured quotation V${version}; ${q.currency} ${totals.total}; ${override ? "manual override" : "automatic pricing"}.`,
    },
  });
  return revision;
}
/** With the sales advisory and quote row lock held, revoke links before reopening. */
export async function revokeConfiguredVersions(
  tx: Prisma.TransactionClient,
  quotationId: string,
  actorId: string,
) {
  const links = await tx.$queryRaw<
    { revisionId: string; decision: string | null; revokedAt: Date | null }[]
  >`SELECT l."revisionId",l.decision,l."revokedAt" FROM quotation_customer_links l JOIN quotation_revisions r ON r.id=l."revisionId" WHERE r."quotationId"=${quotationId}::uuid ORDER BY l."revisionId" FOR UPDATE OF l`;
  if (
    links.some((l) => l.decision === "ACCEPTED") ||
    (await tx.salesOrder.count({ where: { quotationId } }))
  )
    throw new CpqError("ACCEPTED_QUOTATION_LOCKED");
  for (const link of links.filter((l) => !l.revokedAt)) {
    await tx.quotationCustomerLink.update({
      where: { revisionId: link.revisionId },
      data: { revokedAt: new Date(), confirmationHash: null },
    });
    await recordEvent(
      tx,
      link.revisionId,
      "REVOKED",
      actorId,
      "Configured quotation reopened; new version requires approval",
    );
  }
}
export async function rotateConfiguredDraft(tx: Prisma.TransactionClient, quotationId: string) {
  await tx.cpqQuotationDraft.update({ where: { quotationId }, data: { editToken: randomUUID() } });
}
