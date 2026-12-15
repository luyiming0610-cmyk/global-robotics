import { prisma } from "@/lib/prisma";
import { trafficFilters, type TrafficQuery } from "@/lib/traffic-filters";
export async function getFunnelReport(query: TrafficQuery) {
  const filters = trafficFilters(query);
  if (!filters) return null;
  const { start, end, source, campaign, product } = filters;
  const [row] = await prisma.$queryRaw<
    {
      visits: bigint;
      products: bigint;
      compare: bigint;
      list: bigint;
      rfqs: bigint;
      quotes: bigint;
      accepted: bigint;
      orders: bigint;
    }[]
  >`
 WITH sessions AS (SELECT DISTINCT e."visitorHash",e."sessionId" FROM traffic_events e WHERE e.kind='page_view' AND e."createdAt">=${start.toISOString()}::timestamptz AND e."createdAt"<${end.toISOString()}::timestamptz AND (${source}='' OR e.source=${source}) AND (${campaign}='' OR e.campaign=${campaign}) AND (${product}='' OR EXISTS(SELECT 1 FROM traffic_events pv WHERE pv."visitorHash"=e."visitorHash" AND pv."sessionId"=e."sessionId" AND pv.kind='product_view' AND pv.path='/products/'||${product} AND pv."createdAt">=${start.toISOString()}::timestamptz AND pv."createdAt"<${end.toISOString()}::timestamptz))),
 conversions AS (SELECT c."visitorHash",c."sessionId",c."inquiryId" FROM traffic_conversions c JOIN inquiries i ON i.id=c."inquiryId" WHERE i."createdAt">=${start} AND i."createdAt"<${end} AND (${product}='' OR EXISTS(SELECT 1 FROM inquiry_items it JOIN products p ON p.id=it."productId" WHERE it."inquiryId"=i.id AND p.slug=${product}))),
 flags AS (SELECT s.*,
 EXISTS(SELECT 1 FROM traffic_events e WHERE e."visitorHash"=s."visitorHash" AND e."sessionId"=s."sessionId" AND e.kind='product_view' AND e."createdAt">=${start.toISOString()}::timestamptz AND e."createdAt"<${end.toISOString()}::timestamptz AND (${product}='' OR e.path='/products/'||${product})) product,
 EXISTS(SELECT 1 FROM traffic_events e WHERE e."visitorHash"=s."visitorHash" AND e."sessionId"=s."sessionId" AND e.kind IN ('compare','selection') AND e."createdAt">=${start.toISOString()}::timestamptz AND e."createdAt"<${end.toISOString()}::timestamptz) compared,
 EXISTS(SELECT 1 FROM traffic_events e WHERE e."visitorHash"=s."visitorHash" AND e."sessionId"=s."sessionId" AND e.kind='rfq_list' AND e."createdAt">=${start.toISOString()}::timestamptz AND e."createdAt"<${end.toISOString()}::timestamptz) listed,
 EXISTS(SELECT 1 FROM conversions c WHERE c."visitorHash"=s."visitorHash" AND c."sessionId"=s."sessionId") rfq,
 EXISTS(SELECT 1 FROM conversions c JOIN quotations q ON q."inquiryId"=c."inquiryId" WHERE c."visitorHash"=s."visitorHash" AND c."sessionId"=s."sessionId" AND q."createdAt"<${end}) quote,
 EXISTS(SELECT 1 FROM conversions c JOIN quotations q ON q."inquiryId"=c."inquiryId" JOIN quotation_revisions r ON r."quotationId"=q.id JOIN quotation_customer_links l ON l."revisionId"=r.id WHERE c."visitorHash"=s."visitorHash" AND c."sessionId"=s."sessionId" AND l.decision='ACCEPTED' AND l."decidedAt"<${end.toISOString()}::timestamptz) accepted,
 EXISTS(SELECT 1 FROM conversions c JOIN quotations q ON q."inquiryId"=c."inquiryId" JOIN sales_orders o ON o."quotationId"=q.id WHERE c."visitorHash"=s."visitorHash" AND c."sessionId"=s."sessionId" AND o."createdAt"<${end.toISOString()}::timestamptz AND o.status<>'CANCELLED') ordered FROM sessions s)
 SELECT count(*) visits,count(*) FILTER(WHERE product) products,count(*) FILTER(WHERE compared) compare,count(*) FILTER(WHERE listed) list,count(*) FILTER(WHERE rfq) rfqs,count(*) FILTER(WHERE quote) quotes,count(*) FILTER(WHERE accepted) accepted,count(*) FILTER(WHERE ordered) orders FROM flags`;
  return {
    filters,
    stages: [
      ["Visits", row.visits],
      ["Product views", row.products],
      ["Compare or select", row.compare],
      ["Inquiry list", row.list],
      ["RFQ", row.rfqs],
      ["Quotation", row.quotes],
      ["Customer accepted", row.accepted],
      ["Order", row.orders],
    ] as [string, bigint][],
  };
}
export async function getAttributionReport(query: TrafficQuery) {
  const filters = trafficFilters(query);
  if (!filters) return null;
  const { start, end, source, campaign, product, model } = filters;
  const rows = await prisma.$queryRaw<
    {
      source: string;
      campaign: string;
      rfqs: bigint;
      quotes: bigint;
      accepted: bigint;
      orders: bigint;
    }[]
  >`
 WITH conversions AS (SELECT c."inquiryId",c."visitorHash",i."createdAt" inquiry_time FROM traffic_conversions c JOIN inquiries i ON i.id=c."inquiryId" WHERE i."createdAt">=${start} AND i."createdAt"<${end} AND (${product}='' OR EXISTS(SELECT 1 FROM inquiry_items it JOIN products p ON p.id=it."productId" WHERE it."inquiryId"=i.id AND p.slug=${product}))), touches AS (
 SELECT c.*,COALESCE(first.source,'') first_source,COALESCE(first.campaign,'') first_campaign,COALESCE(last.source,'') last_source,COALESCE(last.campaign,'') last_campaign FROM conversions c
 LEFT JOIN LATERAL (SELECT e.source,e.campaign FROM traffic_events e WHERE e."visitorHash"=c."visitorHash" AND e.kind='page_view' AND e."createdAt"<=(c.inquiry_time AT TIME ZONE 'UTC') ORDER BY e."createdAt" ASC,e.id ASC LIMIT 1) first ON TRUE
 LEFT JOIN LATERAL (SELECT e.source,e.campaign FROM traffic_events e WHERE e."visitorHash"=c."visitorHash" AND e.kind='page_view' AND e.source<>'' AND e."createdAt"<=(c.inquiry_time AT TIME ZONE 'UTC') ORDER BY e."createdAt" DESC,e.id DESC LIMIT 1) last ON TRUE), attributed AS (
 SELECT t.*,CASE WHEN ${model}='first' THEN t.first_source ELSE t.last_source END source,CASE WHEN ${model}='first' THEN t.first_campaign ELSE t.last_campaign END campaign FROM touches t)
 SELECT a.source,a.campaign,count(*) rfqs,count(*) FILTER(WHERE q.id IS NOT NULL AND q."createdAt"<${end}) quotes,
 count(*) FILTER(WHERE EXISTS(SELECT 1 FROM quotation_revisions r JOIN quotation_customer_links l ON l."revisionId"=r.id WHERE r."quotationId"=q.id AND l.decision='ACCEPTED' AND l."decidedAt"<${end.toISOString()}::timestamptz)) accepted,
 count(*) FILTER(WHERE EXISTS(SELECT 1 FROM sales_orders o WHERE o."quotationId"=q.id AND o.status<>'CANCELLED' AND o."createdAt"<${end.toISOString()}::timestamptz)) orders
 FROM attributed a LEFT JOIN quotations q ON q."inquiryId"=a."inquiryId" WHERE (${source}='' OR a.source=${source}) AND (${campaign}='' OR a.campaign=${campaign}) GROUP BY a.source,a.campaign ORDER BY rfqs DESC,a.source,a.campaign LIMIT 10001`;
  if (rows.length > 10000) throw new Error("Attribution report exceeds row limit");
  return { filters, rows };
}
