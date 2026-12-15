import { Prisma } from "@/generated/prisma/client";
import { companyScope } from "@/lib/company-scope";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { prisma } from "@/lib/prisma";
import { getSubtotal, readSnapshot } from "@/lib/quotation-snapshot";
import { forecastSeries } from "@/lib/forecast";

async function sequential<T extends readonly (() => Promise<unknown>)[]>(
  queries: T,
): Promise<{ -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  const results: unknown[] = [];
  for (const run of queries) results.push(await run());
  return results as { -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> };
}

const DAY = 86400000;
type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? (v[0] ?? "") : (v ?? ""));
function parseDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}
export function analyticsFilters(query: Params, now = new Date()) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const requested = first(query.days);
  const days = ["7", "30", "90", "custom"].includes(requested) ? requested : "30";
  const customStart = parseDay(first(query.start));
  const customEnd = parseDay(first(query.end));
  const custom = days === "custom" && customStart && customEnd && customStart <= customEnd;
  const start = custom
    ? customStart
    : new Date(today.getTime() - (Number(days === "custom" ? 30 : days) - 1) * DAY);
  const end = custom ? new Date(customEnd.getTime() + DAY) : new Date(today.getTime() + DAY);
  return {
    days: custom ? "custom" : days === "custom" ? "30" : days,
    start,
    end,
    country: first(query.country).slice(0, 100),
    product: first(query.product).slice(0, 100),
  };
}
type CountRow = { label: string; count: bigint };
type DailyRow = { day: string; count: bigint };
export class AnalyticsLimitError extends Error {}
type Viewer = { id: string; role?: string | null };
function authorizedCompanySql(viewer: Viewer) {
  if (!hasAdminPermission(viewer.role, "analytics.view"))
    throw new Error("Analytics access denied.");
  if (hasAdminPermission(viewer.role, "crm.manage")) return Prisma.sql`TRUE`;
  const roles = String(viewer.role ?? "")
    .split(",")
    .map((x) => x.trim());
  if (roles.includes("sales_manager"))
    return Prisma.sql`(c."ownerId"=${viewer.id} OR EXISTS(SELECT 1 FROM sales_team_members stm JOIN "user" u ON u.id=stm."memberId" WHERE stm."managerId"=${viewer.id} AND u.id=c."ownerId" AND u.role='sales' AND coalesce(u.banned,false)=false))`;
  const purpose = roles.includes("finance")
    ? "FINANCE"
    : roles.includes("analyst")
      ? "ANALYST"
      : null;
  if (!purpose) return Prisma.sql`FALSE`;
  return Prisma.sql`EXISTS(SELECT 1 FROM company_access_grants g WHERE g."companyId"=c.id AND g."userId"=${viewer.id} AND g.purpose::text=${purpose})`;
}

export async function getAnalytics(
  query: Params,
  options: { maxOrders?: number; maxRows?: number; viewer: Viewer },
) {
  const scope = authorizedCompanySql(options.viewer);
  const financialVisible = hasAdminPermission(options.viewer.role, "analytics.financial.view");
  const unrestricted = hasAdminPermission(options.viewer.role, "crm.manage");
  return prisma.$transaction(
    async (tx) => {
      const filters = analyticsFilters(query);
      const { start, end, country, product } = filters;
      const matching = Prisma.sql`AND ${scope} ${country ? Prisma.sql`AND c.country = ${country}` : Prisma.empty}
      ${product ? Prisma.sql`AND EXISTS (SELECT 1 FROM inquiry_items fi WHERE fi."inquiryId" = i.id AND (fi."productId"::text = ${product} OR (fi."productId" IS NULL AND fi."modelSnapshot" = ${product})))` : Prisma.empty}`;
      const period = Prisma.sql`i."createdAt" >= ${start} AND i."createdAt" < ${end}`;
      const reportRowLimit =
        options.maxRows === undefined ? Prisma.empty : Prisma.sql`LIMIT ${options.maxRows + 1}`;
      const [
        cohortRows,
        quotations,
        orders,
        pending,
        published,
        markets,
        demand,
        statuses,
        rfqDays,
        quoteDays,
        orderDays,
        countries,
        products,
        historicalProducts,
      ] = await sequential([
        () => tx.$queryRaw<
          [{ rfqs: bigint; quoted: bigint; approved: bigint; ordered: bigint }]
        >`SELECT count(*) AS rfqs, count(*) FILTER (WHERE q.id IS NOT NULL) AS quoted,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM quotation_revisions r JOIN quotation_approvals a ON a."revisionId"=r.id WHERE r."quotationId"=q.id AND a.status='INTERNAL_APPROVED' AND (NOT (r.snapshot ? 'cpqCommercial') OR (q.status='READY' AND r.version=(SELECT max(rv.version) FROM quotation_revisions rv WHERE rv."quotationId"=q.id))))) AS approved,
        count(*) FILTER (WHERE o.id IS NOT NULL AND o.status <> 'CANCELLED') AS ordered
        FROM inquiries i JOIN companies c ON c.id=i."companyId" LEFT JOIN quotations q ON q."inquiryId"=i.id LEFT JOIN sales_orders o ON o."quotationId"=q.id WHERE ${period} ${matching}`,
        () =>
          tx.$queryRaw<
            [{ count: bigint }]
          >`SELECT count(*) AS count FROM quotations q JOIN inquiries i ON i.id=q."inquiryId" JOIN companies c ON c.id=i."companyId" WHERE q."createdAt" >= ${start} AND q."createdAt" < ${end} ${matching}`,
        () =>
          tx.$queryRaw<
            [{ count: bigint }]
          >`SELECT count(*) AS count FROM sales_orders o JOIN quotations q ON q.id=o."quotationId" JOIN inquiries i ON i.id=q."inquiryId" JOIN companies c ON c.id=i."companyId" WHERE o."createdAt" >= ${start.toISOString()}::timestamptz AND o."createdAt" < ${end.toISOString()}::timestamptz AND o.status <> 'CANCELLED' ${matching}`,
        () =>
          tx.$queryRaw<
            [{ count: bigint }]
          >`SELECT count(*) AS count FROM quotation_approvals a JOIN quotation_revisions r ON r.id=a."revisionId" JOIN quotations q ON q.id=r."quotationId" JOIN inquiries i ON i.id=q."inquiryId" JOIN companies c ON c.id=i."companyId" WHERE a.status='PENDING' ${matching}`,
        () =>
          tx.$queryRaw<
            [{ count: bigint }]
          >`SELECT count(*) AS count FROM products p WHERE p."isPublished"=true AND p."isDemo"=false ${product ? Prisma.sql`AND p.id::text=${product}` : Prisma.empty} ${unrestricted ? Prisma.empty : Prisma.sql`AND EXISTS (SELECT 1 FROM inquiry_items pi JOIN inquiries i ON i.id=pi."inquiryId" JOIN companies c ON c.id=i."companyId" WHERE pi."productId"=p.id AND ${scope})`}`,
        () =>
          tx.$queryRaw<
            CountRow[]
          >`SELECT c.country AS label,count(*) AS count FROM inquiries i JOIN companies c ON c.id=i."companyId" WHERE ${period} ${matching} GROUP BY c.country ORDER BY count DESC,c.country ${reportRowLimit}`,
        () =>
          tx.$queryRaw<
            CountRow[]
          >`SELECT coalesce(nullif(ii."productNameSnapshot",''), nullif(ii."modelSnapshot",''), 'Custom Project') AS label, sum(ii.quantity)::bigint AS count FROM inquiry_items ii JOIN inquiries i ON i.id=ii."inquiryId" JOIN companies c ON c.id=i."companyId" WHERE ${period} ${matching} ${product ? Prisma.sql`AND (ii."productId"::text = ${product} OR (ii."productId" IS NULL AND ii."modelSnapshot" = ${product}))` : Prisma.empty} GROUP BY 1 ORDER BY count DESC,label ${reportRowLimit}`,
        () =>
          tx.$queryRaw<
            CountRow[]
          >`SELECT o.status::text AS label,count(*) AS count FROM sales_orders o JOIN quotations q ON q.id=o."quotationId" JOIN inquiries i ON i.id=q."inquiryId" JOIN companies c ON c.id=i."companyId" WHERE o."createdAt" >= ${start.toISOString()}::timestamptz AND o."createdAt" < ${end.toISOString()}::timestamptz ${matching} GROUP BY o.status ORDER BY count DESC,label`,
        () =>
          tx.$queryRaw<
            DailyRow[]
          >`SELECT to_char(i."createdAt",'YYYY-MM-DD') AS day,count(*) AS count FROM inquiries i JOIN companies c ON c.id=i."companyId" WHERE ${period} ${matching} GROUP BY 1 ORDER BY 1`,
        () =>
          tx.$queryRaw<
            DailyRow[]
          >`SELECT to_char(q."createdAt",'YYYY-MM-DD') AS day,count(*) AS count FROM quotations q JOIN inquiries i ON i.id=q."inquiryId" JOIN companies c ON c.id=i."companyId" WHERE q."createdAt" >= ${start} AND q."createdAt" < ${end} ${matching} GROUP BY 1 ORDER BY 1`,
        () =>
          tx.$queryRaw<
            DailyRow[]
          >`SELECT to_char(o."createdAt" AT TIME ZONE 'UTC','YYYY-MM-DD') AS day,count(*) AS count FROM sales_orders o JOIN quotations q ON q.id=o."quotationId" JOIN inquiries i ON i.id=q."inquiryId" JOIN companies c ON c.id=i."companyId" WHERE o."createdAt" >= ${start.toISOString()}::timestamptz AND o."createdAt" < ${end.toISOString()}::timestamptz AND o.status <> 'CANCELLED' ${matching} GROUP BY 1 ORDER BY 1`,
        () =>
          options.maxRows === undefined
            ? tx.company.findMany({
                where: companyScope(options.viewer),
                distinct: ["country"],
                select: { country: true },
                orderBy: { country: "asc" },
              })
            : Promise.resolve([]),
        () =>
          options.maxRows === undefined
            ? tx.product.findMany({
                where: unrestricted
                  ? {}
                  : {
                      inquiryItems: {
                        some: { inquiry: { company: { is: companyScope(options.viewer) } } },
                      },
                    },
                select: { id: true, name: true, modelCode: true },
                orderBy: { name: "asc" },
              })
            : Promise.resolve([]),
        () =>
          options.maxRows === undefined
            ? tx.$queryRaw<
                { model: string }[]
              >`SELECT DISTINCT fi."modelSnapshot" AS model FROM inquiry_items fi JOIN inquiries i ON i.id=fi."inquiryId" JOIN companies c ON c.id=i."companyId" WHERE fi."productId" IS NULL AND fi."modelSnapshot" IS NOT NULL AND fi."modelSnapshot" <> '' AND ${scope} ORDER BY 1`
            : Promise.resolve([]),
      ] as const);
      if (options.maxOrders !== undefined && orders[0].count > BigInt(options.maxOrders))
        throw new AnalyticsLimitError("Order limit exceeded");
      if (
        options.maxRows !== undefined &&
        (markets.length > options.maxRows || demand.length > options.maxRows)
      )
        throw new AnalyticsLimitError("Report row limit exceeded");
      const amounts = new Map<string, bigint>();
      const productAmounts = new Map<string, bigint>();
      let incomplete = 0;
      let productIncomplete = 0;
      let cursor = 0;
      while (financialVisible) {
        const values = await tx.$queryRaw<
          {
            id: number;
            currency: unknown;
            lines: unknown;
            models: string[];
            other_models: string[];
            missing_model: boolean;
          }[]
        >`SELECT o.id,r.snapshot->'currency' AS currency,r.snapshot->'lines' AS lines,
        ARRAY(SELECT DISTINCT fi."modelSnapshot" FROM inquiry_items fi WHERE fi."inquiryId"=i.id AND (fi."productId"::text=${product} OR (fi."productId" IS NULL AND fi."modelSnapshot"=${product})) AND fi."modelSnapshot" IS NOT NULL AND fi."modelSnapshot" <> '') AS models,
        ARRAY(SELECT DISTINCT fi."modelSnapshot" FROM inquiry_items fi WHERE fi."inquiryId"=i.id AND NOT coalesce((fi."productId"::text=${product} OR (fi."productId" IS NULL AND fi."modelSnapshot"=${product})), false) AND fi."modelSnapshot" IS NOT NULL AND fi."modelSnapshot" <> '') AS other_models,
        EXISTS(SELECT 1 FROM inquiry_items fi WHERE fi."inquiryId"=i.id AND (fi."modelSnapshot" IS NULL OR fi."modelSnapshot"='')) AS missing_model
        FROM sales_orders o JOIN quotation_revisions r ON r."quotationId"=o."quotationId" AND r.version=o.version JOIN quotations q ON q.id=o."quotationId" JOIN inquiries i ON i.id=q."inquiryId" JOIN companies c ON c.id=i."companyId" WHERE o."createdAt" >= ${start.toISOString()}::timestamptz AND o."createdAt" < ${end.toISOString()}::timestamptz AND o.status <> 'CANCELLED' AND o.id > ${cursor} ${matching} ORDER BY o.id LIMIT 500`;
        for (const value of values) {
          const snap = readSnapshot(value);
          const amount = getSubtotal(snap);
          const validCurrency =
            typeof value.currency === "string" && /^[A-Z]{3}$/.test(value.currency);
          if (amount === null || !validCurrency) incomplete++;
          else
            amounts.set(
              value.currency as string,
              (amounts.get(value.currency as string) ?? BigInt(0)) + amount,
            );
          if (product) {
            const lines = snap.lines.filter((line) => value.models.includes(line.modelCode));
            const matched =
              !value.missing_model &&
              value.models.length > 0 &&
              value.models.every(
                (model) =>
                  !value.other_models.includes(model) &&
                  lines.some((line) => line.modelCode === model),
              );
            const productTotal = matched ? getSubtotal({ ...snap, lines }) : null;
            if (productTotal === null || !validCurrency) productIncomplete++;
            else
              productAmounts.set(
                value.currency as string,
                (productAmounts.get(value.currency as string) ?? BigInt(0)) + productTotal,
              );
          }
        }
        if (values.length < 500) break;
        cursor = values[values.length - 1].id;
      }
      const toRows = (rows: CountRow[]) =>
        rows.map((row) => ({ label: row.label, count: Number(row.count) }));
      const daily = (rows: DailyRow[]) =>
        rows.map((row) => ({ label: row.day, count: Number(row.count) }));
      const cohort = cohortRows[0];
      return {
        financialVisible,
        filters,
        rfqs: Number(cohort.rfqs),
        quotations: Number(quotations[0].count),
        orders: Number(orders[0].count),
        pending: Number(pending[0].count),
        published: Number(published[0].count),
        funnel: [
          { label: "RFQs", count: Number(cohort.rfqs) },
          { label: "Quotations", count: Number(cohort.quoted) },
          { label: "Approved", count: Number(cohort.approved) },
          { label: "Orders", count: Number(cohort.ordered) },
        ],
        markets: toRows(markets),
        demand: toRows(demand),
        statuses: toRows(statuses),
        rfqDays: daily(rfqDays),
        quoteDays: daily(quoteDays),
        orderDays: daily(orderDays),
        countries,
        products,
        historicalProducts,
        amounts: [...amounts].map(
          ([currency, cents]) =>
            `${currency} ${cents / BigInt(100)}.${(cents % BigInt(100)).toString().padStart(2, "0")}`,
        ),
        incomplete,
        productAmounts: [...productAmounts].map(
          ([currency, cents]) =>
            `${currency} ${cents / BigInt(100)}.${(cents % BigInt(100)).toString().padStart(2, "0")}`,
        ),
        productIncomplete,
      };
    },
    { isolationLevel: "RepeatableRead", timeout: 30000 },
  );
}

export async function getAnalyticsForecast(query: Params, now: Date, viewer: Viewer) {
  const scope = authorizedCompanySql(viewer);
  const { country, product } = analyticsFilters(query, now);
  const requested = Number(first(query.horizon));
  const horizon: 7 | 14 | 30 = requested === 14 || requested === 30 ? requested : 7;
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const start = new Date(end.getTime() - 180 * DAY);
  const matching = Prisma.sql`AND ${scope} ${country ? Prisma.sql`AND c.country=${country}` : Prisma.empty}
    ${product ? Prisma.sql`AND EXISTS (SELECT 1 FROM inquiry_items fi WHERE fi."inquiryId"=i.id AND (fi."productId"::text=${product} OR (fi."productId" IS NULL AND fi."modelSnapshot"=${product})))` : Prisma.empty}`;
  const [rfqs, orders] = await Promise.all([
    prisma.$queryRaw<
      DailyRow[]
    >`SELECT to_char(i."createdAt",'YYYY-MM-DD') AS day,count(*) AS count FROM inquiries i JOIN companies c ON c.id=i."companyId" WHERE i."createdAt">=${start} AND i."createdAt"<${end} ${matching} GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<
      DailyRow[]
    >`SELECT to_char(o."createdAt" AT TIME ZONE 'UTC','YYYY-MM-DD') AS day,count(*) AS count FROM sales_orders o JOIN quotations q ON q.id=o."quotationId" JOIN inquiries i ON i.id=q."inquiryId" JOIN companies c ON c.id=i."companyId" WHERE o."createdAt">=${start.toISOString()}::timestamptz AND o."createdAt"<${end.toISOString()}::timestamptz AND o.status<>'CANCELLED' ${matching} GROUP BY 1 ORDER BY 1`,
  ]);
  const build = (rows: DailyRow[]) => {
    if (!rows.length) return { history: [] as { label: string; count: number }[], result: null };
    const firstDay = Date.parse(rows[0].day + "T00:00:00Z");
    const counts = new Map(rows.map((row) => [row.day, Number(row.count)]));
    const history = Array.from({ length: Math.round((end.getTime() - firstDay) / DAY) }, (_, i) => {
      const label = new Date(firstDay + i * DAY).toISOString().slice(0, 10);
      return { label, count: counts.get(label) ?? 0 };
    });
    return {
      history,
      result: forecastSeries(
        history.map((row) => row.count),
        horizon,
      ),
    };
  };
  return { horizon, end, rfq: build(rfqs), order: build(orders) };
}
