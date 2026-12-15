import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { PRODUCT_CATEGORIES } from "@/types/product";

export type CatalogSort = "featured" | "name" | "newest";
type CatalogRow = {
  id: string;
  name: string;
  slug: string;
  modelCode: string;
  category: string;
  shortDescription: string | null;
  imageUrl: string | null;
  featured: boolean;
  isPublished: boolean;
  isDemo: boolean;
  specifications: unknown;
  metricCount: number;
};
const PAGE_SIZE = 12;

export type AttributeFilter = {
  id: string;
  kind: "NUMBER" | "TEXT" | "ENUM" | "BOOLEAN";
  min?: string;
  max?: string;
  value?: string;
};
export type CatalogFilters = {
  payloadMin?: number;
  payloadMax?: number;
  reachMin?: number;
  reachMax?: number;
  repeatabilityMin?: number;
  repeatabilityMax?: number;
  market?: string;
  application?: string;
  attributes?: AttributeFilter[];
};
export async function searchCatalog(input: {
  query: string;
  category: string;
  preview: boolean;
  page: number;
  sort: CatalogSort;
  filters?: CatalogFilters;
}) {
  const query = input.query.trim().slice(0, 80);
  const safePage = Math.max(1, Math.min(100000000, Math.floor(input.page) || 1));
  const escaped = query.replace(/[\\%_]/g, (value) => "\\" + value);
  const pattern = `%${escaped}%`;
  const aliases = PRODUCT_CATEGORIES.filter((category) =>
    category.label.toLowerCase().includes(query.toLowerCase()),
  ).map((category) => category.slug);
  const publicCondition = input.preview
    ? Prisma.sql`TRUE`
    : Prisma.sql`p."isPublished" = TRUE AND p."isDemo" = FALSE`;
  const f = input.filters ?? {};
  for (const n of [
    f.payloadMin,
    f.payloadMax,
    f.reachMin,
    f.reachMax,
    f.repeatabilityMin,
    f.repeatabilityMax,
  ])
    if (n !== undefined && (!Number.isFinite(n) || n <= 0 || n > 1000000))
      throw new Error("Invalid product filter");
  if ((f.market && !/^[A-Z]{2}$/.test(f.market)) || (f.application && f.application.length > 100))
    throw new Error("Invalid product filter");
  const metric = (key: string, min?: number, max?: number) =>
    min === undefined && max === undefined
      ? Prisma.empty
      : Prisma.sql` AND EXISTS (SELECT 1 FROM product_metric_values m WHERE m."productId"=p.id AND m.key=${key} AND (${min ?? null}::numeric IS NULL OR m.value >= ${min ?? null}::numeric) AND (${max ?? null}::numeric IS NULL OR m.value <= ${max ?? null}::numeric))`;
  const application = f.application
    ? `%${f.application.replace(/[\\%_]/g, (value) => "\\" + value)}%`
    : "";
  const attributes = f.attributes ?? [];
  if (attributes.length > 20) throw new Error("Invalid product filter");
  const attributeConditions = attributes.map((a) => {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(a.id) ||
      !["NUMBER", "TEXT", "ENUM", "BOOLEAN"].includes(a.kind)
    )
      throw new Error("Invalid product filter");
    if (a.kind === "NUMBER") {
      if ([a.min, a.max].some((v) => v !== undefined && !/^-?\d{1,10}(?:\.\d{1,6})?$/.test(v)))
        throw new Error("Invalid product filter");
      return Prisma.sql`AND EXISTS (SELECT 1 FROM product_attribute_values av JOIN product_attribute_definitions ad ON ad.id=av."attributeId" WHERE av."productId"=p.id AND ad.id=${a.id}::uuid AND ad.category=p.category AND ad.filterable AND ad.kind='NUMBER' AND (${a.min ?? null}::numeric IS NULL OR av."numberValue">=${a.min ?? null}::numeric) AND (${a.max ?? null}::numeric IS NULL OR av."numberValue"<=${a.max ?? null}::numeric))`;
    }
    if (
      !a.value ||
      a.value.length > 200 ||
      (a.kind === "BOOLEAN" && !["true", "false"].includes(a.value))
    )
      throw new Error("Invalid product filter");
    return a.kind === "BOOLEAN"
      ? Prisma.sql`AND EXISTS (SELECT 1 FROM product_attribute_values av JOIN product_attribute_definitions ad ON ad.id=av."attributeId" WHERE av."productId"=p.id AND ad.id=${a.id}::uuid AND ad.category=p.category AND ad.filterable AND ad.kind='BOOLEAN' AND av."boolValue"=${a.value === "true"})`
      : Prisma.sql`AND EXISTS (SELECT 1 FROM product_attribute_values av JOIN product_attribute_definitions ad ON ad.id=av."attributeId" WHERE av."productId"=p.id AND ad.id=${a.id}::uuid AND ad.category=p.category AND ad.filterable AND ad.kind=${a.kind} AND lower(av."textValue")=lower(${a.value}))`;
  });
  const filter = Prisma.sql`${publicCondition} AND (${input.category} = '' OR p.category = ${input.category}) AND (${query} = '' OR p.name ILIKE ${pattern} OR p."modelCode" ILIKE ${pattern} OR p.slug ILIKE ${pattern} OR p.category ILIKE ${pattern} OR COALESCE(p."shortDescription", '') ILIKE ${pattern} OR COALESCE(p.description, '') ILIKE ${pattern} OR COALESCE(p.applications::text, '') ILIKE ${pattern} OR COALESCE(p.specifications::text, '') ILIKE ${pattern} OR COALESCE(p."technicalAttributes"::text, '') ILIKE ${pattern} OR p.category = ANY(${aliases}::text[])) ${metric("payloadKg", f.payloadMin, f.payloadMax)} ${metric("reachMm", f.reachMin, f.reachMax)} ${metric("repeatabilityMm", f.repeatabilityMin, f.repeatabilityMax)} ${f.market ? Prisma.sql`AND EXISTS (SELECT 1 FROM product_markets pm WHERE pm."productId"=p.id AND pm.country=${f.market})` : Prisma.empty} ${application ? Prisma.sql`AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p.applications)='array' THEN p.applications ELSE '[]'::jsonb END) a(value) WHERE a.value ILIKE ${application})` : Prisma.empty} ${attributeConditions.length ? Prisma.join(attributeConditions, " ") : Prisma.empty}`;
  const ordering =
    input.sort === "name"
      ? Prisma.sql`p.name ASC, p.id ASC`
      : input.sort === "newest"
        ? Prisma.sql`p."createdAt" DESC, p.id ASC`
        : Prisma.sql`CASE WHEN ${query} <> '' AND lower(p."modelCode") = lower(${query}) THEN 0 ELSE 1 END, p.featured DESC, p."createdAt" DESC, p.id ASC`;
  const [rows, counts, groups] = await Promise.all([
    prisma.$queryRaw<CatalogRow[]>(
      Prisma.sql`SELECT p.id, p.name, p.slug, p."modelCode", p.category, p."shortDescription", p."imageUrl", p.featured, p."isPublished", p."isDemo", p.specifications, ((SELECT count(*)::int FROM product_metric_values pm WHERE pm."productId"=p.id) + (SELECT count(*)::int FROM product_attribute_values av JOIN product_attribute_definitions ad ON ad.id=av."attributeId" WHERE av."productId"=p.id AND ad.category=p.category)) AS "metricCount" FROM products p WHERE ${filter} ORDER BY ${ordering} LIMIT ${PAGE_SIZE} OFFSET ${(safePage - 1) * PAGE_SIZE}`,
    ),
    prisma.$queryRaw<{ count: bigint }[]>(
      Prisma.sql`SELECT count(*) AS count FROM products p WHERE ${filter}`,
    ),
    prisma.$queryRaw<{ category: string; count: bigint }[]>(
      Prisma.sql`SELECT p.category, count(*) AS count FROM products p WHERE ${publicCondition} GROUP BY p.category`,
    ),
  ]);
  const total = Number(counts[0]?.count ?? 0);
  const finalPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (safePage > finalPage) return searchCatalog({ ...input, page: finalPage });
  return {
    products: rows,
    total,
    page: safePage,
    pageCount: Math.ceil(total / PAGE_SIZE),
    categoryCounts: new Map(groups.map((group) => [group.category, Number(group.count)])),
    allCount: groups.reduce((sum, group) => sum + Number(group.count), 0),
  };
}
