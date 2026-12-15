import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireSchedulerAdmin, schedulerQueryPort } from "@/lib/scheduler-admin-server";
import {
  isJobKey,
  jobVersion,
  minJobInterval,
  getSchedulerJobs,
  getSchedulerWorkers,
  getSchedulerStats,
  getSchedulerRuns,
  getSchedulerAudits,
} from "@/lib/scheduler-admin.mjs";
import { updateSchedulerJob } from "../actions";
import {
  AuditTable,
  Badge,
  Frame,
  RunsTable,
  Unavailable,
  button,
  duration,
  input,
  labels,
  panel,
  primary,
  successRate,
  utc,
} from "../ui";
export const metadata = {
  title: "Scheduled task | Global Robotics",
  robots: { index: false, follow: false },
};
type Props = {
  params: Promise<{ jobKey: string }>;
  searchParams: Promise<{ result?: string | string[] }>;
};
const messages: Record<string, string> = {
  APPLIED: "Change saved. A queued task will be claimed by an eligible worker on its next poll.",
  UNCHANGED: "No change was necessary.",
  INVALID: "Invalid task configuration.",
  STALE: "The task changed since this page was loaded. Review its current state and try again.",
  BUSY: "A run owns this task. Wait for it to finish or for the runtime to recover it.",
  DISABLED: "Enable the task before queuing it.",
  ALREADY_DUE: "This task is already due; no additional run was queued.",
  NO_WORKER: "No active scheduler advertises this task. Check worker configuration.",
  NOT_FOUND: "Task configuration was not found.",
  UNAVAILABLE:
    "The operation could not be confirmed. Refresh and check the audit trail before retrying.",
};
async function Content({ params, searchParams }: Props) {
  await requireSchedulerAdmin();
  const { jobKey } = await params;
  if (!isJobKey(jobKey)) notFound();
  const result = (await searchParams).result;
  const db = schedulerQueryPort();
  const data = await Promise.all([
    getSchedulerJobs(db),
    getSchedulerWorkers(db),
    getSchedulerStats(db),
    getSchedulerRuns(db, { jobKey, status: null, page: 1 }),
    getSchedulerAudits(db, jobKey),
  ]).catch(() => null);
  if (!data)
    return (
      <Frame title={labels[jobKey]} description={jobKey}>
        <Unavailable />
      </Frame>
    );
  const [jobs, workers, stats, runs, audits] = data;
  const job = jobs.find((j) => j.jobKey === jobKey);
  if (!job) notFound();
  const available = workers.some((w) => w.active && w.jobKeys.includes(jobKey)),
    stat = stats.find((s) => s.jobKey === jobKey),
    busy = job.status === "RUNNING";
  const fields = (
    <>
      <input type="hidden" name="jobKey" value={jobKey} />
      <input type="hidden" name="version" value={jobVersion(job)} />
    </>
  );
  const operation = job.status === "DISABLED" ? "enable" : "disable";
  return (
    <Frame title={labels[jobKey]} description={jobKey}>
      {typeof result === "string" && Object.hasOwn(messages, result) && (
        <p
          role="status"
          className={`rounded-md border p-4 text-sm ${["APPLIED", "UNCHANGED", "ALREADY_DUE"].includes(result) ? "border-blue-200 bg-blue-50 text-blue-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}
        >
          {messages[result]}
        </p>
      )}
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold">Task configuration</h2>
          <Badge
            value={
              job.leaseExpired
                ? "LEASE_EXPIRED"
                : job.status === "IDLE" && job.due
                  ? "DUE"
                  : job.status
            }
          />
        </div>
        <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[
            ["Next scheduled", job.status === "DISABLED" ? "Paused" : utc(job.nextRunAt)],
            ["Last run", utc(job.lastRunAt)],
            ["Last finish", utc(job.lastFinishedAt)],
            ["Last success", utc(job.lastSuccessAt)],
            ["Interval", duration(String(job.intervalMs))],
            ["Consecutive failures", String(job.consecutiveFails)],
            ["Lease owner", job.leaseOwner ?? "—"],
            ["Lease expires", utc(job.leaseExpiresAt)],
            ["Fencing token", job.fencingToken],
            ["Success rate · 7 days", stat ? successRate(stat) : "—"],
            ["Average duration · 7 days", duration(stat?.averageMs ?? null)],
            ["Handler", available ? "Available" : "No active handler"],
          ].map(([k, v]) => (
            <div key={k}>
              <dt className="text-sm text-slate-500">{k}</dt>
              <dd className="mt-1 break-all font-semibold text-slate-900">{v}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className={panel}>
        <h2 className="mb-3 text-lg font-bold">Scheduling controls</h2>
        {busy ? (
          <p role="status" className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
            Controls are locked while the runtime owns the task, including an expired lease awaiting
            recovery.
          </p>
        ) : (
          <div className="flex flex-wrap items-end gap-4">
            <form action={updateSchedulerJob}>
              {fields}
              <input type="hidden" name="operation" value={operation} />
              <button className={button} type="submit">
                {operation === "enable" ? "Enable task" : "Disable task"}
              </button>
            </form>
            {job.status === "IDLE" && !job.due && available && (
              <form action={updateSchedulerJob}>
                {fields}
                <input type="hidden" name="operation" value="run" />
                <button className={primary} type="submit">
                  Queue now
                </button>
              </form>
            )}
            <form className="flex flex-wrap items-end gap-2" action={updateSchedulerJob}>
              {fields}
              <input type="hidden" name="operation" value="interval" />
              <label className="flex flex-col gap-1 text-sm font-semibold text-slate-700">
                Interval (milliseconds)
                <input
                  className={input}
                  required
                  type="number"
                  name="intervalMs"
                  min={minJobInterval(jobKey)}
                  max={2147483647}
                  step={1}
                  defaultValue={job.intervalMs}
                />
              </label>
              <button className={button} type="submit">
                Save interval
              </button>
            </form>
          </div>
        )}
        <p className="mt-4 text-sm text-slate-600">
          Queue now only advances the next eligible run; it never creates a parallel execution.
          Interval changes take effect when the current schedule next completes. Enabling an overdue
          task makes it immediately eligible.{" "}
          {jobKey === "system.backup"
            ? "Backups require a worker with backup configuration; retrying an unfinished backup occurrence may reuse its verified archive."
            : ""}
        </p>
      </section>
      <section className={panel}>
        <div className="mb-4 flex justify-between gap-2">
          <h2 className="text-lg font-bold">Execution history</h2>
          <Link
            className="text-sm font-semibold text-blue-700"
            href={`/admin/system/jobs/runs?job=${jobKey}`}
          >
            View all runs
          </Link>
        </div>
        <RunsTable runs={runs.items.slice(0, 20)} />
      </section>
      <section className={panel}>
        <h2 className="mb-4 text-lg font-bold">Administrative audit</h2>
        <AuditTable audits={audits} />
      </section>
    </Frame>
  );
}
export default function Page(props: Props) {
  return (
    <Suspense
      fallback={
        <p role="status" className="p-6">
          Loading task…
        </p>
      }
    >
      <Content {...props} />
    </Suspense>
  );
}
