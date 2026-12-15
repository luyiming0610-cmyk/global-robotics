"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireSchedulerAdmin, schedulerQueryPort } from "@/lib/scheduler-admin-server";
import { changeSchedulerJob, isJobKey, type JobResult } from "@/lib/scheduler-admin.mjs";

export async function updateSchedulerJob(form: FormData) {
  const session = await requireSchedulerAdmin();
  const jobKey = form.get("jobKey");
  if (!isJobKey(jobKey)) redirect("/admin/system/jobs?result=INVALID");
  let result: JobResult | "UNAVAILABLE";
  try {
    result = await prisma.$transaction(
      async (tx) => {
        // No lock waits beyond the request budget; no retries of ambiguous commits.
        await tx.$executeRaw`SET LOCAL lock_timeout = '2s'`;
        await tx.$executeRaw`SET LOCAL statement_timeout = '5s'`;
        return changeSchedulerJob(
          schedulerQueryPort(tx),
          { userId: session.user.id, sessionId: session.session.id },
          {
            jobKey,
            operation: form.get("operation"),
            version: form.get("version"),
            intervalMs: form.get("intervalMs"),
          },
        );
      },
      { maxWait: 3000, timeout: 10000 },
    );
  } catch {
    result = "UNAVAILABLE";
  }
  if (result === "FORBIDDEN") redirect("/");
  revalidatePath("/admin/system/jobs");
  revalidatePath(`/admin/system/jobs/${jobKey}`);
  revalidatePath("/admin/system/jobs/runs");
  revalidatePath("/admin/system/status");
  redirect(`/admin/system/jobs/${jobKey}?result=${result}`);
}
