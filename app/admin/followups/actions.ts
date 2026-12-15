"use server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { companyScope } from "@/lib/company-scope";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { requirePermission } from "@/lib/require-admin";

export async function updateFollowUp(form: FormData) {
  const session = await requirePermission("inquiries.manage");
  const id = String(form.get("id") ?? "");
  const operation = String(form.get("operation") ?? "");
  const day = String(form.get("date") ?? "");
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ||
    !["complete", "reschedule"].includes(operation)
  )
    throw new Error("Invalid task.");
  let next: Date | undefined;
  if (operation === "reschedule") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("Invalid date.");
    next = new Date(day + "T00:00:00Z");
    if (!Number.isFinite(next.getTime()) || next.toISOString().slice(0, 10) !== day)
      throw new Error("Invalid date.");
  }
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
    const actor = await tx.user.findUnique({
      where: { id: session.user.id },
      select: { id: true, role: true, banned: true },
    });
    if (!actor || actor.banned || !hasAdminPermission(actor.role, "inquiries.manage"))
      throw new Error("Not authorized.");
    const result = await tx.inquiryFollowUp.updateMany({
      where: { id, inquiry: { company: { is: companyScope(actor) } } },
      data:
        operation === "complete"
          ? { completedAt: new Date() }
          : { nextFollowUpOn: next, completedAt: null },
    });
    if (result.count !== 1) throw new Error("Task not found.");
  });
  revalidatePath("/admin/followups");
}
