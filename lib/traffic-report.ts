import { prisma } from "@/lib/prisma";
import { trafficFilters, type TrafficQuery } from "@/lib/traffic-filters";
export async function getTrafficReport(query: TrafficQuery) {
  const filters = trafficFilters(query);
  if (!filters) return null;
  const { start, end, source, campaign, interval } = filters;
  const where = {
    createdAt: { gte: start, lt: end },
    ...(source ? { source } : {}),
    ...(campaign ? { campaign } : {}),
  };
  const [total, daily, sources, pages, devices] = await Promise.all([
    prisma.$queryRaw<
      { views: bigint; visitors: bigint; sessions: bigint }[]
    >`SELECT count(*) FILTER (WHERE kind='page_view') AS views,count(DISTINCT "visitorHash") AS visitors,count(DISTINCT "sessionId") AS sessions FROM traffic_events WHERE "createdAt">=${start.toISOString()}::timestamptz AND "createdAt"<${end.toISOString()}::timestamptz AND (${source}='' OR source=${source}) AND (${campaign}='' OR campaign=${campaign})`,
    prisma.$queryRaw<
      { day: string; count: bigint }[]
    >`SELECT to_char(date_trunc(${interval}::text,"createdAt" AT TIME ZONE 'UTC'),'YYYY-MM-DD') AS "day",count(*) AS "count" FROM traffic_events WHERE kind='page_view' AND "createdAt">=${start.toISOString()}::timestamptz AND "createdAt"<${end.toISOString()}::timestamptz AND (${source}='' OR source=${source}) AND (${campaign}='' OR campaign=${campaign}) GROUP BY 1 ORDER BY 1`,
    prisma.trafficEvent.groupBy({
      by: ["source"],
      where: { ...where, kind: "page_view" },
      _count: { _all: true },
      orderBy: { _count: { source: "desc" } },
      take: 10,
    }),
    prisma.trafficEvent.groupBy({
      by: ["path"],
      where: { ...where, kind: "page_view" },
      _count: { _all: true },
      orderBy: { _count: { path: "desc" } },
      take: 10,
    }),
    prisma.trafficEvent.groupBy({
      by: ["device"],
      where: { ...where, kind: "page_view" },
      _count: { _all: true },
      orderBy: { _count: { device: "desc" } },
      take: 4,
    }),
  ]);
  return {
    filters,
    total: total[0],
    daily: daily.map((r) => ({ label: r.day, count: Number(r.count) })),
    sources: sources.map((r) => ({ label: r.source || "Unknown / direct", count: r._count._all })),
    pages: pages.map((r) => ({ label: r.path, count: r._count._all })),
    devices: devices.map((r) => ({ label: r.device, count: r._count._all })),
  };
}
