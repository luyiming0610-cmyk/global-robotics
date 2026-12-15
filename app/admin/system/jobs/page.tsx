import Link from "next/link";
import { Suspense } from "react";
import { RefreshButton } from "./refresh-button";
import { requireSchedulerAdmin, schedulerQueryPort } from "@/lib/scheduler-admin-server";
import {
  getSchedulerJobs,
  getSchedulerWorkers,
  getSchedulerStats,
  getSchedulerTrend,
  getSchedulerAudits,
  getSchedulerRuns,
} from "@/lib/scheduler-admin.mjs";
import {
  AuditTable,
  Badge,
  Frame,
  RunsTable,
  TrendChart,
  Unavailable,
  cell,
  count,
  duration,
  labels,
  panel,
  successRate,
  utc,
} from "./ui";
export const metadata = {
  title: "Scheduler | Global Robotics",
  robots: { index: false, follow: false },
};
const empty = { succeeded: "0", failed: "0", timedout: "0", running: "0", averageMs: null };
async function Content() {
  await requireSchedulerAdmin();
  const db = schedulerQueryPort();
  const data = await Promise.all([
    getSchedulerJobs(db),
    getSchedulerWorkers(db),
    getSchedulerStats(db),
    getSchedulerTrend(db),
    getSchedulerAudits(db),
    getSchedulerRuns(db, { jobKey: null, status: null, page: 1 }),
  ]).catch(() => null);
  return (
    <Frame
      title="Scheduler"
      description="Manage scheduled maintenance, track worker availability and review execution history."
    >
      {!data ? (
        <Unavailable />
      ) : (
        (() => {
          const [jobs, workers, stats, trend, audits, runs] = data;
          const active = workers.filter((w) => w.active);
          const total = stats.reduce(
            (s, v) => ({
              succeeded: String(BigInt(s.succeeded) + BigInt(v.succeeded)),
              failed: String(BigInt(s.failed) + BigInt(v.failed)),
              timedout: String(BigInt(s.timedout) + BigInt(v.timedout)),
              running: String(BigInt(s.running) + BigInt(v.running)),
            }),
            { succeeded: "0", failed: "0", timedout: "0", running: "0" },
          );
          return (
            <>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {[
                  ["Enabled tasks", String(jobs.filter((j) => j.status !== "DISABLED").length)],
                  ["Active workers (latest 100)", String(active.length)],
                  ["Success rate · 7 days", successRate(total)],
                  [
                    "Failed / timed out · 7 days",
                    count(String(BigInt(total.failed) + BigInt(total.timedout))),
                  ],
                ].map(([name, value]) => (
                  <section className={panel} key={name}>
                    <h2 className="text-sm font-semibold text-slate-500">{name}</h2>
                    <p className="mt-2 text-3xl font-bold text-slate-900">{value}</p>
                  </section>
                ))}
              </div>
              <section className={panel}>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-bold text-slate-900">Scheduled tasks</h2>
                  <RefreshButton />
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[940px] text-left text-sm">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        {[
                          "Task",
                          "Status",
                          "Next scheduled",
                          "Last success",
                          "Interval",
                          "Failure streak",
                          "Success / 7d",
                          "Avg duration / 7d",
                          "Handler",
                        ].map((h) => (
                          <th className={cell} key={h} scope="col">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {jobs.map((j) => {
                        const stat = stats.find((s) => s.jobKey === j.jobKey) ?? empty;
                        return (
                          <tr className="border-t" key={j.jobKey}>
                            <td className={cell}>
                              <Link
                                className="font-semibold text-blue-700"
                                href={`/admin/system/jobs/${j.jobKey}`}
                              >
                                {labels[j.jobKey]}
                              </Link>
                              <div className="text-xs text-slate-500">{j.jobKey}</div>
                            </td>
                            <td className={cell}>
                              <Badge
                                value={
                                  j.leaseExpired
                                    ? "LEASE_EXPIRED"
                                    : j.status === "IDLE" && j.due
                                      ? "DUE"
                                      : j.status
                                }
                              />
                            </td>
                            <td className={cell}>
                              {j.status === "DISABLED" ? "Paused" : utc(j.nextRunAt)}
                            </td>
                            <td className={cell}>{utc(j.lastSuccessAt)}</td>
                            <td className={cell}>{duration(String(j.intervalMs))}</td>
                            <td className={cell}>{j.consecutiveFails}</td>
                            <td className={cell}>{successRate(stat)}</td>
                            <td className={cell}>{duration(stat.averageMs)}</td>
                            <td className={cell}>
                              {active.some((w) => w.jobKeys.includes(j.jobKey))
                                ? "Available"
                                : "No active handler"}
                            </td>
                          </tr>
                        );
                      })}
                      {jobs.length === 0 && (
                        <tr>
                          <td colSpan={9} className="p-6 text-slate-500">
                            No scheduler configuration found.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
              <section className={panel}>
                <h2 className="mb-4 text-lg font-bold text-slate-900">
                  Executions by status · 7 UTC days
                </h2>
                <TrendChart days={trend} />
              </section>
              <section className={panel}>
                <h2 className="mb-4 text-lg font-bold text-slate-900">Worker instances</h2>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] text-left text-sm">
                    <thead className="bg-slate-50">
                      <tr>
                        {[
                          "Instance",
                          "Status",
                          "Last heartbeat",
                          "Runtime ID",
                          "Registered tasks",
                        ].map((h) => (
                          <th className={cell} key={h} scope="col">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {workers.map((w) => (
                        <tr key={w.workerId} className="border-t">
                          <td className={cell}>
                            {w.instance} · PID {w.pid}
                          </td>
                          <td className={cell}>
                            <Badge
                              value={
                                w.active ? "ACTIVE" : w.status === "RUNNING" ? "STALE" : w.status
                              }
                            />
                          </td>
                          <td className={cell}>{utc(w.lastBeatAt)}</td>
                          <td className={`${cell} font-mono text-xs`}>{w.instanceId ?? "—"}</td>
                          <td className={cell}>{w.jobKeys.join(", ") || "—"}</td>
                        </tr>
                      ))}
                      {workers.length === 0 && (
                        <tr>
                          <td colSpan={5} className="p-6 text-slate-500">
                            No scheduler workers registered.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <p className="mt-3 text-xs text-slate-500">
                  Latest 100 instances. Active means a RUNNING heartbeat within 90 seconds.
                </p>
              </section>
              <section className={panel}>
                <div className="mb-4 flex justify-between gap-3">
                  <h2 className="text-lg font-bold text-slate-900">Recent executions</h2>
                  <Link
                    className="text-sm font-semibold text-blue-700"
                    href="/admin/system/jobs/runs"
                  >
                    View all runs
                  </Link>
                </div>
                <RunsTable runs={runs.items.slice(0, 10)} />
              </section>
              <section className={panel}>
                <h2 className="mb-4 text-lg font-bold text-slate-900">
                  Recent administrative changes
                </h2>
                <AuditTable audits={audits} />
              </section>
            </>
          );
        })()
      )}
    </Frame>
  );
}
export default function Page() {
  return (
    <Suspense
      fallback={
        <p role="status" className="p-6">
          Loading scheduler…
        </p>
      }
    >
      <Content />
    </Suspense>
  );
}
