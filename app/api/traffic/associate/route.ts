import { createHash } from "node:crypto";
import { boundedBody } from "@/lib/bounded-body";
import { clientSlot, consumeBudget } from "@/lib/request-budget";
import { prisma } from "@/lib/prisma";
import { trafficTokenIssuedAt, validTrafficToken } from "@/lib/traffic-token";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const response = (status: number) =>
  Response.json(
    { status: status === 200 ? "associated" : status === 410 ? "ineligible" : "pending" },
    { status, headers: { "Cache-Control": "no-store" } },
  );
export async function POST(request: Request) {
  const origin = request.headers.get("origin"),
    configured = process.env.BETTER_AUTH_URL;
  if (!origin || origin !== new URL(configured || request.url).origin) return response(403);
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json")
    return response(400);
  try {
    if (
      !(await consumeBudget(prisma, "traffic:associate", 180, 60)) ||
      !(await consumeBudget(prisma, "traffic:associate:" + clientSlot(request), 60, 60))
    )
      return response(429);
    const body = await boundedBody(request, 1024);
    if (!body) return response(400);
    let data: Record<string, unknown>;
    try {
      const parsed = JSON.parse(await body.text());
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return response(400);
      data = parsed;
    } catch {
      return response(400);
    }
    const { visitor, sessionId, submissionKey } = data;
    if (!validTrafficToken(visitor)) return response(410);
    if (
      typeof sessionId !== "string" ||
      !uuid.test(sessionId) ||
      typeof submissionKey !== "string" ||
      !uuid.test(submissionKey)
    )
      return response(400);
    const visitorHash = createHash("sha256").update(visitor).digest("hex");
    const issuedAt = trafficTokenIssuedAt(visitor);
    const status = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${visitorHash}, 0))`;
      const person = await tx.trafficVisitor.findUnique({
        where: { visitorHash },
        select: { revoked: true, revokedAt: true },
      });
      if (
        person?.revoked ||
        (person?.revokedAt && issuedAt !== null && issuedAt <= person.revokedAt.getTime())
      )
        return 410;
      const inquiry = await tx.inquiry.findUnique({
        where: { submissionKey },
        select: { id: true, createdAt: true },
      });
      if (!inquiry || !person) return 202;
      const event = await tx.trafficEvent.findFirst({
        where: { visitorHash, sessionId, kind: "page_view", createdAt: { lte: inquiry.createdAt } },
        select: { id: true },
      });
      if (!event) return 202;
      const existing = await tx.trafficConversion.findUnique({
        where: { inquiryId: inquiry.id },
        select: { visitorHash: true, sessionId: true },
      });
      if (existing && (existing.visitorHash !== visitorHash || existing.sessionId !== sessionId))
        return 410;
      await tx.trafficConversion.createMany({
        data: [{ inquiryId: inquiry.id, visitorHash, sessionId }],
        skipDuplicates: true,
      });
      const saved = await tx.trafficConversion.findUnique({
        where: { inquiryId: inquiry.id },
        select: { visitorHash: true, sessionId: true },
      });
      if (saved?.visitorHash !== visitorHash || saved.sessionId !== sessionId) return 410;
      await tx.trafficAttributionJob.updateMany({
        where: {
          inquiryId: inquiry.id,
          visitorHash,
          sessionId,
          status: { in: ["PENDING", "FAILED"] },
        },
        data: { status: "COMPLETED", lastError: null },
      });
      await tx.inquiry.updateMany({
        where: { id: inquiry.id, attributionStatus: { in: ["PENDING", "UNAVAILABLE", "FAILED"] } },
        data: { attributionStatus: "COMPLETED" },
      });
      return 200;
    });
    return response(status);
  } catch {
    return response(503);
  }
}
