import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import {
  CpqError,
  inspectCpqDefinition,
  validateCpqConfiguration,
  type CpqDefinition,
} from "./cpq-configuration";
import { parseRequestedConfiguration, type RequestedConfiguration } from "./cpq-authoring";
import { calculateCpq } from "./cpq-pricing";
import { loadCpqContext } from "./cpq-server";
export async function publicDefinition(
  tx: Prisma.TransactionClient,
  productId: string,
): Promise<CpqDefinition | null> {
  const rows = await tx.productConfiguration.findMany({
    where: { productId, status: "ACTIVE", product: { isPublished: true, isDemo: false } },
    take: 2,
    select: {
      id: true,
      version: true,
      minQuantity: true,
      maxQuantity: true,
      groups: {
        take: 31,
        orderBy: { key: "asc" },
        select: { key: true, label: true, minSelections: true, maxSelections: true },
      },
      options: {
        take: 121,
        orderBy: { key: "asc" },
        select: { key: true, groupKey: true, label: true, minUnits: true, maxUnits: true },
      },
      rules: { take: 301, select: { kind: true, sourceKey: true, targetKey: true } },
    },
  });
  if (rows.length !== 1 || inspectCpqDefinition(rows[0]).length) return null;
  return rows[0];
}
export async function verifiedConfiguration(
  tx: Prisma.TransactionClient,
  productId: string,
  quantity: number,
  request: RequestedConfiguration,
) {
  const def = await publicDefinition(tx, productId);
  if (!def || def.id !== request.configurationId) throw new CpqError("CONFIGURATION_CHANGED");
  const issues = validateCpqConfiguration(def, request.selections, quantity);
  if (issues.length) throw new CpqError("INVALID_CONFIGURATION", issues);
  return {
    schemaVersion: 1,
    configurationId: def.id,
    version: def.version,
    quantity,
    currency: request.currency,
    selections: request.selections.map((s) => {
      const option = def.options.find((o) => o.key === s.key)!;
      return {
        key: s.key,
        units: s.units,
        label: option.label,
        groupKey: option.groupKey,
        groupLabel: def.groups.find((g) => g.key === option.groupKey)!.label,
      };
    }),
  };
}
export async function publicPrice(productId: string, quantity: number, raw: unknown) {
  const request = parseRequestedConfiguration(raw);
  return prisma.$transaction(async (tx) => {
    const context = await loadCpqContext(
      tx,
      { productId, companyId: "00000000-0000-0000-0000-000000000000", quantity },
      request.currency,
      true,
    );
    if (context.definition.id !== request.configurationId)
      throw new CpqError("CONFIGURATION_CHANGED");
    if (context.books.length !== 1 || context.books[0].isPublic !== true) return null;
    const calculation = calculateCpq(context, {
      currency: request.currency,
      selections: request.selections,
    });
    return {
      currency: calculation.currency,
      quantity: calculation.quantity,
      unitPrice: calculation.netUnitPrice,
      total: calculation.total,
      validUntil: calculation.priceValidUntil,
    };
  });
}
