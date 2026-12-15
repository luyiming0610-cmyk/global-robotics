// Server-internal service, not a Server Action or public Route Handler.
// Only call with a session-derived actorId; never expose the returned internal
// calculation/snapshot to public configurators. P23.4/5/6 provide the surfaces.
import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { assertSalesAccess } from "@/lib/sales-access";
import { CpqError, cpqUuid, parseCpqRequest } from "./cpq-configuration";
import { calculateCpq, type CpqPriceContext, type CpqCalculation } from "./cpq-pricing";

type ItemContext = { productId: string | null; companyId: string; quantity: number };
export type CpqSnapshotPayload = CpqCalculation & {
  inquiryId: string;
  inquiryItemId: string;
  actorId: string;
};
// Stable recursive key ordering allows a hash to be recomputed after JSONB
// reorders its keys. All money values remain canonical decimal strings.
export function cpqSnapshotHash(payload: CpqSnapshotPayload): string {
  const canonical = JSON.stringify(payload, (_key, value: unknown) => {
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      const object = value as Record<string, unknown>;
      return Object.fromEntries(
        Object.keys(object)
          .sort()
          .map((key) => [key, object[key]]),
      );
    }
    return value;
  });
  return createHash("sha256").update(canonical).digest("hex");
}

// A single parameterized PostgreSQL statement gives one MVCC view of the
// product, configuration and every pricing input. LIMIT+1 detects oversized
// definitions without silently truncating the calculation. Numeric amounts
// are cast to text before JSON construction to avoid lossy driver conversion.
export async function loadCpqContext(
  tx: Prisma.TransactionClient,
  item: ItemContext,
  currency: string,
  publicOnly = false,
  calculationAt?: Date,
): Promise<
  Omit<CpqPriceContext, "books"> & {
    books: (CpqPriceContext["books"][number] & { isPublic: boolean })[];
  }
> {
  const rows = await tx.$queryRaw<
    {
      data: Omit<CpqPriceContext, "books"> & {
        books: (CpqPriceContext["books"][number] & { isPublic: boolean })[];
      };
    }[]
  >`
    WITH moment AS (SELECT date_trunc('milliseconds', COALESCE(${calculationAt ?? null}::timestamptz,statement_timestamp())) AS at)
    SELECT jsonb_build_object(
      'product', jsonb_build_object('id', p.id, 'modelCode', p."modelCode", 'name', p.name, 'category', p.category,
        'metrics', COALESCE((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.key) FROM (
          SELECT key,value::text AS value FROM product_metric_values WHERE "productId"=p.id ORDER BY key LIMIT 41
        ) m), '[]'::jsonb),
        'attributes', COALESCE((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.key) FROM (
          SELECT d.key,d.label,d."standardUnit" AS unit,v."numberValue"::text AS "numberValue",v."textValue",v."boolValue"
          FROM product_attribute_values v JOIN product_attribute_definitions d ON d.id=v."attributeId"
          WHERE v."productId"=p.id AND d.category=p.category ORDER BY d.key LIMIT 41
        ) a), '[]'::jsonb)),
      'definition', jsonb_build_object('id', c.id, 'version',c.version,'minQuantity',c."minQuantity",'maxQuantity',c."maxQuantity",
        'groups',COALESCE((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.key COLLATE "C") FROM (
          SELECT key,label,"minSelections","maxSelections" FROM cpq_option_groups WHERE "configurationId"=c.id ORDER BY key COLLATE "C" LIMIT 31
        ) g),'[]'::jsonb),
        'options',COALESCE((SELECT jsonb_agg(to_jsonb(o) ORDER BY o.key COLLATE "C") FROM (
          SELECT key,"groupKey",label,"minUnits","maxUnits" FROM cpq_options WHERE "configurationId"=c.id ORDER BY key COLLATE "C" LIMIT 121
        ) o),'[]'::jsonb),
        'rules',COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.kind,r."sourceKey",r."targetKey") FROM (
          SELECT kind,"sourceKey","targetKey" FROM cpq_rules WHERE "configurationId"=c.id ORDER BY kind,"sourceKey","targetKey" LIMIT 301
        ) r),'[]'::jsonb)),
      'companyId',${item.companyId}::uuid,'quantity',${item.quantity}::integer,'calculatedAt',moment.at,
      'books',COALESCE((SELECT jsonb_agg(b.data ORDER BY b.id) FROM (
        SELECT pb.id, jsonb_build_object('id',pb.id,'configurationId',pb."configurationId",'version',pb.version,'currency',pb.currency,'status',pb.status,
          'isPublic',pb."isPublic",'basePrice',pb."basePrice"::text,'effectiveFrom',pb."effectiveFrom",'effectiveUntil',pb."effectiveUntil",
          'optionPrices',COALESCE((SELECT jsonb_agg(to_jsonb(op) ORDER BY op.key COLLATE "C") FROM (
            SELECT "optionKey" AS key,"unitPrice"::text AS "unitPrice" FROM cpq_option_prices WHERE "bookId"=pb.id ORDER BY "optionKey" COLLATE "C" LIMIT 121
          ) op),'[]'::jsonb),
          'tiers',COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t."minQuantity") FROM (
            SELECT "minQuantity","unitPrice"::text AS "unitPrice" FROM cpq_tier_prices WHERE "bookId"=pb.id ORDER BY "minQuantity" LIMIT 101
          ) t),'[]'::jsonb),
          'agreements',COALESCE((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM (
            SELECT id,"companyId",version,status,"basePrice"::text AS "basePrice","discountBps","effectiveFrom","effectiveUntil"
            FROM cpq_customer_agreements WHERE NOT ${publicOnly}::boolean AND "bookId"=pb.id AND "companyId"=${item.companyId}::uuid AND status='ACTIVE'
              AND "effectiveFrom"<=moment.at AND ("effectiveUntil" IS NULL OR "effectiveUntil">moment.at) ORDER BY id LIMIT 2
          ) a),'[]'::jsonb),
          'policy',(SELECT jsonb_build_object('productDiscountBps',pp."productDiscountBps",'taxBps',pp."taxBps",'shippingFlat',pp."shippingFlat"::text,'shippingPerUnit',pp."shippingPerUnit"::text,'shippingTaxable',pp."shippingTaxable") FROM cpq_pricing_policies pp WHERE pp."bookId"=pb.id)
        ) AS data FROM cpq_price_books pb WHERE pb."configurationId"=c.id AND pb.currency=${currency}::varchar AND pb.status='ACTIVE'
          AND pb."effectiveFrom"<=moment.at AND (pb."effectiveUntil" IS NULL OR pb."effectiveUntil">moment.at) ORDER BY pb.id LIMIT 2
      ) b),'[]'::jsonb)
    ) AS data
    FROM products p JOIN cpq_configurations c ON c."productId"=p.id AND c.status='ACTIVE' CROSS JOIN moment
    WHERE p.id=${item.productId}::uuid AND p."isPublished" AND NOT p."isDemo" LIMIT 2
  `;
  if (rows.length !== 1)
    throw new CpqError(rows.length ? "AMBIGUOUS_CONFIGURATION" : "CONFIGURATION_NOT_AVAILABLE");
  return rows[0].data;
}

export async function createInquiryPricingSnapshotInTransaction(
  tx: Prisma.TransactionClient,
  actorId: string,
  inquiryId: string,
  inquiryItemId: string,
  raw: unknown,
  expectedConfiguration?: { id: string; version: number; calculatedAt?: Date },
) {
  if (
    typeof actorId !== "string" ||
    !actorId ||
    actorId.length > 256 ||
    !cpqUuid(inquiryId) ||
    !cpqUuid(inquiryItemId)
  )
    throw new CpqError("INVALID_REFERENCE");
  inquiryId = inquiryId.toLowerCase();
  inquiryItemId = inquiryItemId.toLowerCase();
  const request = parseCpqRequest(raw);
  // Re-check the current role, ban state and company ownership in the same
  // transaction, using the established shared authorization advisory lock.
  await assertSalesAccess(tx, actorId, { inquiryId });
  const rows = await tx.$queryRaw<ItemContext[]>`
    SELECT ii."productId", i."companyId", ii.quantity
    FROM inquiry_items ii JOIN inquiries i ON i.id=ii."inquiryId"
    WHERE ii.id=${inquiryItemId}::uuid AND i.id=${inquiryId}::uuid
    FOR UPDATE OF ii, i
  `;
  const item = rows[0];
  if (!item || !item.productId) throw new CpqError("INQUIRY_ITEM_NOT_AVAILABLE");
  await assertSalesAccess(tx, actorId, { inquiryId });
  const context = await loadCpqContext(
    tx,
    item,
    request.currency,
    false,
    expectedConfiguration?.calculatedAt,
  );
  if (
    expectedConfiguration &&
    (context.definition.id !== expectedConfiguration.id ||
      context.definition.version !== expectedConfiguration.version)
  )
    throw new CpqError("CONFIGURATION_CHANGED");
  const calculation = calculateCpq(context, request);
  const payload: CpqSnapshotPayload = { ...calculation, inquiryId, inquiryItemId, actorId };
  const contentHash = cpqSnapshotHash(payload),
    id = randomUUID();
  const serialized = JSON.stringify(payload);
  if (Buffer.byteLength(serialized, "utf8") > 60000) throw new CpqError("SNAPSHOT_LIMIT");
  const changed = await tx.$executeRaw`
    INSERT INTO cpq_pricing_snapshots(id,"configurationId","bookId","productId","companyId","inquiryItemId","actorId",currency,quantity,total,payload,"contentHash")
    VALUES (${id}::uuid,${calculation.configurationId}::uuid,${calculation.bookId}::uuid,${item.productId}::uuid,${item.companyId}::uuid,${inquiryItemId}::uuid,${actorId},${calculation.currency}::varchar,${item.quantity}::integer,${calculation.total}::decimal,${serialized}::jsonb,${contentHash})
  `;
  if (changed !== 1) throw new CpqError("SNAPSHOT_NOT_SAVED");
  return { id, contentHash, payload };
}

export async function createInquiryPricingSnapshot(
  actorId: string,
  inquiryId: string,
  inquiryItemId: string,
  raw: unknown,
) {
  return prisma.$transaction(
    (tx) => createInquiryPricingSnapshotInTransaction(tx, actorId, inquiryId, inquiryItemId, raw),
    { maxWait: 5000, timeout: 20000 },
  );
}
