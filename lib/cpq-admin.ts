import { randomUUID, createHash } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { CpqError, inspectCpqDefinition } from "./cpq-configuration";
import {
  agreementInput,
  bookInput,
  definitionInput,
  object,
  overlaps,
  policyInput,
  requireValue,
  uuid,
} from "./cpq-authoring";
const include = { groups: true, options: true, rules: true } as const;
export async function cpqAdminActor(tx: Prisma.TransactionClient, actorId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
  const actor = await tx.user.findUnique({
    where: { id: actorId },
    select: { role: true, banned: true },
  });
  if (!actor || actor.banned || !hasAdminPermission(actor.role, "users.manage"))
    throw new CpqError("NOT_AUTHORIZED");
}
function json(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}
async function audit(
  tx: Prisma.TransactionClient,
  actorId: string,
  entity: string,
  entityId: string,
  operation: string,
  before: unknown,
  after: unknown,
) {
  await tx.cpqAdminAudit.create({
    data: {
      actorId,
      entity,
      entityId,
      operation,
      beforeJson: json({ value: before }),
      afterJson: json({ value: after }),
    },
  });
}
export async function mutateCpq(actorId: string, operation: string, raw: unknown) {
  return prisma.$transaction(
    async (tx) => {
      await cpqAdminActor(tx, actorId);
      if (operation === "configuration.create") {
        const r = object(raw, ["productId", "definition"]),
          productId = uuid(r.productId);
        const product = await tx.product.findFirst({
          where: { id: productId, isDemo: false },
          select: { id: true },
        });
        requireValue(product);
        const version =
          (
            await tx.productConfiguration.aggregate({
              where: { productId },
              _max: { version: true },
            })
          )._max.version ?? 0;
        const def = definitionInput(r.definition, randomUUID(), version + 1);
        const { groups, options, rules, ...fields } = def;
        const created = await tx.productConfiguration.create({
          data: { ...fields, productId },
          select: { id: true },
        });
        if (groups.length)
          await tx.productOptionGroup.createMany({
            data: groups.map((g) => ({ ...g, configurationId: created.id })),
          });
        if (options.length)
          await tx.productOption.createMany({
            data: options.map((o) => ({ ...o, configurationId: created.id })),
          });
        if (rules.length)
          await tx.configurationRule.createMany({
            data: rules.map((r) => ({ ...r, configurationId: created.id })),
          });
        await audit(tx, actorId, "configuration", created.id, operation, null, {
          productId,
          ...def,
          status: "DRAFT",
        });
        return created.id;
      }
      if (operation === "configuration.edit") {
        const r = object(raw, ["id", "definition", "expectedHash"]),
          id = uuid(r.id);
        const old = await tx.productConfiguration.findUnique({ where: { id }, include });
        requireValue(
          old &&
            old.status === "DRAFT" &&
            (await tx.priceBook.count({ where: { configurationId: id } })) === 0,
        );
        requireValue(r.expectedHash === configurationEditToken(old));
        const def = definitionInput(r.definition, id, old.version);
        await tx.configurationRule.deleteMany({ where: { configurationId: id } });
        await tx.productOption.deleteMany({ where: { configurationId: id } });
        await tx.productOptionGroup.deleteMany({ where: { configurationId: id } });
        await tx.productConfiguration.update({
          where: { id },
          data: { minQuantity: def.minQuantity, maxQuantity: def.maxQuantity },
        });
        if (def.groups.length)
          await tx.productOptionGroup.createMany({
            data: def.groups.map((g) => ({ ...g, configurationId: id })),
          });
        if (def.options.length)
          await tx.productOption.createMany({
            data: def.options.map((o) => ({ ...o, configurationId: id })),
          });
        if (def.rules.length)
          await tx.configurationRule.createMany({
            data: def.rules.map((r) => ({ ...r, configurationId: id })),
          });
        await audit(tx, actorId, "configuration", id, operation, old, def);
        return id;
      }
      if (operation === "book.create") {
        const { optionPrices, tiers, policy, ...fields } = bookInput(raw);
        const def = await tx.productConfiguration.findUnique({
          where: { id: fields.configurationId },
          include,
        });
        requireValue(def && def.status !== "RETIRED" && !inspectCpqDefinition(def).length);
        requireValue(
          optionPrices.length === def.options.length &&
            optionPrices.every((p) => def.options.some((o) => o.key === p.optionKey)),
        );
        const version =
          ((
            await tx.priceBook.aggregate({
              where: { configurationId: fields.configurationId, currency: fields.currency },
              _max: { version: true },
            })
          )._max.version ?? 0) + 1;
        const book = await tx.priceBook.create({ data: { ...fields, version } });
        if (optionPrices.length)
          await tx.optionPrice.createMany({
            data: optionPrices.map((p) => ({
              ...p,
              bookId: book.id,
              configurationId: fields.configurationId,
            })),
          });
        if (tiers.length)
          await tx.tierPrice.createMany({ data: tiers.map((t) => ({ ...t, bookId: book.id })) });
        await tx.pricingPolicy.create({ data: { ...policy, bookId: book.id } });
        await audit(tx, actorId, "book", book.id, operation, null, {
          ...book,
          optionPrices,
          tiers,
          policy,
        });
        return book.id;
      }
      if (operation === "agreement.create") {
        const fields = agreementInput(raw);
        const book = await tx.priceBook.findUnique({ where: { id: fields.bookId } });
        requireValue(
          book &&
            book.status !== "RETIRED" &&
            (await tx.company.count({ where: { id: fields.companyId } })) === 1,
        );
        const version =
          ((
            await tx.customerAgreement.aggregate({
              where: { bookId: fields.bookId, companyId: fields.companyId },
              _max: { version: true },
            })
          )._max.version ?? 0) + 1;
        const row = await tx.customerAgreement.create({ data: { ...fields, version } });
        await audit(tx, actorId, "agreement", row.id, operation, null, row);
        return row.id;
      }
      if (operation === "policy.edit") {
        const r = object(raw, ["bookId", "policy", "expectedHash"]),
          bookId = uuid(r.bookId),
          policy = policyInput(r.policy);
        const book = await tx.priceBook.findUnique({
          where: { id: bookId },
          include: { policy: true },
        });
        requireValue(
          book &&
            book.status === "DRAFT" &&
            book.policy &&
            r.expectedHash === configurationEditToken(book.policy),
        );
        await tx.pricingPolicy.update({ where: { bookId }, data: policy });
        await audit(tx, actorId, "book", bookId, operation, book.policy, policy);
        return bookId;
      }
      const r = object(raw, ["id", "expectedStatus"]),
        id = uuid(r.id);
      const active = operation.endsWith(".activate"),
        retire = operation.endsWith(".retire");
      requireValue(active || retire);
      const status = active ? "ACTIVE" : "RETIRED";
      requireValue(
        active
          ? r.expectedStatus === "DRAFT"
          : r.expectedStatus === "ACTIVE" || r.expectedStatus === "DRAFT",
      );
      if (operation === "configuration.activate" || operation === "configuration.retire") {
        const row = await tx.productConfiguration.findUnique({
          where: { id },
          include: { ...include, product: { select: { isDemo: true } } },
        });
        requireValue(row && row.status === r.expectedStatus);
        if (active) {
          requireValue(
            !row.product.isDemo &&
              !inspectCpqDefinition(row).length &&
              (await tx.productConfiguration.count({
                where: { productId: row.productId, status: "ACTIVE" },
              })) === 0,
          );
        }
        await tx.productConfiguration.update({ where: { id }, data: { status } });
        await audit(
          tx,
          actorId,
          "configuration",
          id,
          operation,
          { status: row.status },
          { status },
        );
        return id;
      }
      if (operation === "book.activate" || operation === "book.retire") {
        const row = await tx.priceBook.findUnique({
          where: { id },
          include: { optionPrices: true, policy: true, configuration: { include } },
        });
        requireValue(row && row.status === r.expectedStatus);
        if (active) {
          requireValue(
            row.configuration.status === "ACTIVE" &&
              row.policy &&
              row.optionPrices.length === row.configuration.options.length &&
              (!row.effectiveUntil || row.effectiveUntil > new Date()),
          );
          const others = await tx.priceBook.findMany({
            where: {
              configurationId: row.configurationId,
              currency: row.currency,
              status: "ACTIVE",
            },
            take: 101,
          });
          requireValue(others.length <= 100 && !others.some((b) => overlaps(b, row)));
        }
        await tx.priceBook.update({ where: { id }, data: { status } });
        await audit(tx, actorId, "book", id, operation, { status: row.status }, { status });
        return id;
      }
      if (operation === "agreement.activate" || operation === "agreement.retire") {
        const row = await tx.customerAgreement.findUnique({
          where: { id },
          include: { book: true },
        });
        requireValue(row && row.status === r.expectedStatus);
        if (active) {
          requireValue(
            row.book.status === "ACTIVE" &&
              (!row.effectiveUntil || row.effectiveUntil > new Date()),
          );
          const others = await tx.customerAgreement.findMany({
            where: { bookId: row.bookId, companyId: row.companyId, status: "ACTIVE" },
            take: 101,
          });
          requireValue(others.length <= 100 && !others.some((a) => overlaps(a, row)));
        }
        await tx.customerAgreement.update({ where: { id }, data: { status } });
        await audit(tx, actorId, "agreement", id, operation, { status: row.status }, { status });
        return id;
      }
      throw new CpqError("INVALID_OPERATION");
    },
    { timeout: 20000 },
  );
}
// The shared authorization lock serializes updates; hash prevents stale edits.
export function configurationEditToken(value: unknown) {
  return createHash("sha256")
    .update(
      JSON.stringify(value, (_k, v: unknown) =>
        Array.isArray(v)
          ? [...v].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
          : v && typeof v === "object"
            ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
            : v,
      ),
    )
    .digest("hex");
}
