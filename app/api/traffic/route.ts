import { createHash } from "node:crypto";
import { boundedBody } from "@/lib/bounded-body";
import { clientSlot, consumeBudget } from "@/lib/request-budget";
import { prisma } from "@/lib/prisma";
import { issueTrafficToken, trafficTokenIssuedAt, validTrafficToken } from "@/lib/traffic-token";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const kinds = new Set([
  "page_view",
  "product_view",
  "search",
  "compare",
  "selection",
  "rfq_list",
  "rfq_start",
  "rfq_submit",
]);
const labels = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,79}$/u;
const publicPath =
  /^\/(?:|products(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?|resources(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?|solutions|industries|about|contact|privacy|compare-products|product-selection|rfq)$/;
const noStore = { "Cache-Control": "no-store" };
function fail(status: number) {
  return Response.json({ ok: false }, { status, headers: noStore });
}
function validOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const configured = process.env.BETTER_AUTH_URL;
  return !!origin && origin === new URL(configured || request.url).origin;
}
function safeLabel(value: unknown) {
  return typeof value === "string" && labels.test(value) ? value : "";
}
export async function POST(request: Request) {
  if (!validOrigin(request)) return fail(403);
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json")
    return fail(415);
  if (
    !(await consumeBudget(prisma, "traffic:global", 300, 60)) ||
    !(await consumeBudget(prisma, "traffic:" + clientSlot(request), 90, 60))
  )
    return fail(429);
  const body = await boundedBody(request, 2048);
  if (!body) return fail(413);
  let data: Record<string, unknown>;
  try {
    const parsed = JSON.parse(await body.text());
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fail(400);
    data = parsed;
  } catch {
    return fail(400);
  }
  if (data.action === "grant" && data.consent === true) {
    try {
      return Response.json({ ok: true, visitor: issueTrafficToken() }, { headers: noStore });
    } catch {
      return fail(503);
    }
  }
  // Signed expired tokens and legacy 64-hex bearer tokens can delete their own data, but cannot collect or associate.
  if (typeof data.visitor !== "string") return fail(403);
  const validWithdrawToken =
    data.action === "withdraw" &&
    (data.visitor.startsWith("a1")
      ? validTrafficToken(data.visitor, Date.now(), true)
      : /^[0-9a-f]{64}$/.test(data.visitor));
  if (data.action === "withdraw" ? !validWithdrawToken : !validTrafficToken(data.visitor))
    return fail(403);
  const visitorHash = createHash("sha256").update(data.visitor).digest("hex");
  if (data.action === "withdraw") {
    const revokedAt = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${visitorHash}, 0))`;
      await tx.trafficVisitor.upsert({
        where: { visitorHash },
        create: { visitorHash, revoked: true, revokedAt },
        update: { revoked: true, revokedAt },
      });
      const jobs = await tx.trafficAttributionJob.findMany({
        where: { visitorHash },
        select: { inquiryId: true },
      });
      const conversions = await tx.trafficConversion.findMany({
        where: { visitorHash },
        select: { inquiryId: true },
      });
      const inquiryIds = [...new Set([...jobs, ...conversions].map((row) => row.inquiryId))];
      if (inquiryIds.length)
        await tx.inquiry.updateMany({
          where: { id: { in: inquiryIds } },
          data: { attributionStatus: "CANCELLED" },
        });
      await tx.trafficAttributionJob.updateMany({
        where: { visitorHash },
        data: {
          status: "CANCELLED",
          visitorHash: null,
          sessionId: null,
          leaseUntil: null,
          leaseToken: null,
          lastError: null,
        },
      });
      await tx.trafficEvent.deleteMany({ where: { visitorHash } });
      await tx.trafficConversion.deleteMany({ where: { visitorHash } });
    });
    return Response.json({ ok: true }, { headers: noStore });
  }
  if (
    data.action !== "record" ||
    data.consent !== true ||
    typeof data.id !== "string" ||
    !uuid.test(data.id) ||
    typeof data.sessionId !== "string" ||
    !uuid.test(data.sessionId) ||
    typeof data.kind !== "string" ||
    !kinds.has(data.kind) ||
    typeof data.path !== "string" ||
    !publicPath.test(data.path) ||
    !["desktop", "mobile", "tablet", "unknown"].includes(String(data.device))
  )
    return fail(400);
  const { id, sessionId, kind, path } = data as {
    id: string;
    sessionId: string;
    kind: string;
    path: string;
  };
  const product = /^\/products\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(path);
  if (
    product &&
    !(await prisma.product.findFirst({
      where: { slug: product[1], isPublished: true, isDemo: false },
      select: { id: true },
    }))
  )
    return fail(400);
  const resource = /^\/resources\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(path);
  if (
    resource &&
    !(await prisma.resourceArticle.findFirst({
      where: { slug: resource[1], status: "PUBLISHED" },
      select: { id: true },
    }))
  )
    return fail(400);
  // UTM values can contain personal data; retain only an exact known active campaign.
  const source = safeLabel(data.source),
    medium = safeLabel(data.medium),
    campaign = safeLabel(data.campaign);
  const known =
    source && medium && campaign
      ? await prisma.marketingCampaign.findFirst({
          where: { source, medium, name: campaign, status: "ACTIVE" },
          select: { source: true, medium: true, name: true },
        })
      : null;
  const issuedAt = trafficTokenIssuedAt(data.visitor);
  const accepted = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${visitorHash}, 0))`;
    const visitor = await tx.trafficVisitor.upsert({
      where: { visitorHash },
      create: { visitorHash },
      update: {},
    });
    if (
      visitor.revoked ||
      (visitor.revokedAt && issuedAt !== null && issuedAt <= visitor.revokedAt.getTime())
    )
      return false;
    await tx.trafficEvent.createMany({
      data: [
        {
          id,
          visitorHash,
          sessionId,
          kind,
          path,
          source: known?.source ?? "",
          medium: known?.medium ?? "",
          campaign: known?.name ?? "",
          device: String(data.device),
        },
      ],
      skipDuplicates: true,
    });
    return true;
  });
  if (!accepted) return fail(403);
  // Bounded retention work: keep revoked tombstones 180 days (longer than the 90-day token lifetime).
  await prisma.$executeRaw`DELETE FROM traffic_events WHERE id IN (SELECT id FROM traffic_events WHERE "createdAt" < now() - interval '90 days' LIMIT 100)`;
  await prisma.$executeRaw`DELETE FROM traffic_conversions WHERE "inquiryId" IN (SELECT "inquiryId" FROM traffic_conversions WHERE "createdAt" < now() - interval '90 days' LIMIT 100)`;
  await prisma.$executeRaw`DELETE FROM traffic_visitors WHERE "visitorHash" IN (SELECT "visitorHash" FROM traffic_visitors WHERE (revoked = false AND "updatedAt" < now() - interval '90 days') OR (revoked = true AND COALESCE("revokedAt", "updatedAt") < now() - interval '180 days') LIMIT 100)`;
  return Response.json({ ok: true }, { headers: noStore });
}
