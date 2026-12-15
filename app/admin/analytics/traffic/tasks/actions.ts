"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
export async function retryJob(form: FormData) {
  const session = await requirePermission("marketing.manage");
  const id = form.get("id");
  if (
    typeof id !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  )
    redirect("/admin/analytics/traffic/tasks?result=invalid");
  const candidate = await prisma.trafficAttributionJob.findUnique({
    where: { inquiryId: id },
    select: { visitorHash: true },
  });
  let retried = false;
  if (candidate?.visitorHash)
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
      const actor = await tx.user.findUnique({
        where: { id: session.user.id },
        select: { role: true, banned: true },
      });
      if (
        !actor ||
        actor.banned ||
        !String(actor.role ?? "")
          .split(",")
          .map((r) => r.trim())
          .includes("admin")
      )
        throw new Error("Not authorized.");
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${candidate.visitorHash}, 0))`;
      const visitor = await tx.trafficVisitor.findUnique({
        where: { visitorHash: candidate.visitorHash! },
        select: { revoked: true },
      });
      if (!visitor || visitor.revoked) return;
      const updated = await tx.trafficAttributionJob.updateMany({
        where: {
          inquiryId: id,
          visitorHash: candidate.visitorHash,
          status: "FAILED",
          createdAt: { gte: new Date(Date.now() - 24 * 3600000) },
        },
        data: {
          status: "PENDING",
          attempts: 0,
          dueAt: new Date(),
          lastError: null,
          leaseUntil: null,
          leaseToken: null,
        },
      });
      if (updated.count) {
        await tx.inquiry.updateMany({
          where: { id, attributionStatus: "FAILED" },
          data: { attributionStatus: "PENDING" },
        });
        retried = true;
      }
    });
  revalidatePath("/admin/analytics/traffic/tasks");
  revalidatePath("/admin/analytics/traffic");
  redirect(`/admin/analytics/traffic/tasks?result=${retried ? "queued" : "invalid"}`);
}
