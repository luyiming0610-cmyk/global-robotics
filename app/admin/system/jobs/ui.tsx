import Link from "next/link";
import type { ReactNode } from "react";
import type { Audit, Counts, JobKey, Run, Trend } from "@/lib/scheduler-admin.mjs";

export const labels: Record<JobKey, string> = {
  "system.monitor": "Operational monitoring",
  "system.cleanup": "Traffic retention",
  "system.backup": "Database backup",
};
export const panel = "rounded-xl border border-slate-200 bg-white p-5 shadow-sm";
export const button =
  "inline-flex items-center justify-center rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600";
export const primary =
  "inline-flex items-center justify-center rounded-md bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-blue-600";
export const input = "rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900";
export const cell = "px-3 py-3 align-top";
export function utc(value: Date | null) {
  return value ? value.toISOString().replace("T", " ").slice(0, 19) + " UTC" : "—";
}
export function duration(value: string | null) {
  if (value === null) return "—";
  const ms = Number(value);
  return Number.isFinite(ms)
    ? ms < 1000
      ? `${ms.toLocaleString("en-US")} ms`
      : `${(ms / 1000).toLocaleString("en-US", { maximumFractionDigits: 2 })} s`
    : "—";
}
export function count(value: string) {
  return BigInt(value).toLocaleString("en-US");
}
export function successRate(c: Counts) {
  const terminal = BigInt(c.succeeded) + BigInt(c.failed) + BigInt(c.timedout);
  return terminal === BigInt(0)
    ? "—"
    : `${Number((BigInt(c.succeeded) * BigInt(1000) + terminal / BigInt(2)) / terminal) / 10}%`;
}
export function Badge({ value }: { value: string }) {
  const tone =
    value === "SUCCEEDED" || value === "ACTIVE"
      ? "bg-emerald-50 text-emerald-800"
      : value === "FAILED" ||
          value === "TIMED_OUT" ||
          value === "LEASE_EXPIRED" ||
          value === "STALE"
        ? "bg-red-50 text-red-800"
        : value === "RUNNING" || value === "DUE"
          ? "bg-blue-50 text-blue-800"
          : "bg-slate-100 text-slate-700";
  return (
    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${tone}`}>
      {value.replaceAll("_", " ")}
    </span>
  );
}
export function Frame({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto max-w-7xl space-y-6 p-4 sm:p-8">
      <nav
        aria-label="Scheduler navigation"
        className="flex flex-wrap gap-3 text-sm font-semibold text-blue-700"
      >
        <Link href="/admin/system/status">System status</Link>
        <Link href="/admin/system/jobs">Scheduler overview</Link>
        <Link href="/admin/system/jobs/runs">Run history</Link>
      </nav>
      <header className="rounded-xl bg-slate-900 px-6 py-7 text-white">
        <div className="text-xs font-semibold uppercase tracking-widest text-blue-300">
          System operations
        </div>
        <h1 className="mt-2 text-3xl font-bold">{title}</h1>
        <p className="mt-2 max-w-3xl text-sm text-slate-300">{description}</p>
      </header>
      {children}
    </main>
  );
}
export function Unavailable() {
  return (
    <section
      className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
      role="alert"
    >
      Scheduler data is unavailable. Verify database connectivity and that the reviewed migrations
      are installed.{" "}
      <Link className="font-semibold underline" href="/admin/system/status">
        System status
      </Link>
    </section>
  );
}
export function RunsTable({ runs }: { runs: Run[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[900px] text-left text-sm">
        <thead className="bg-slate-50 text-slate-600">
          <tr>
            {[
              "Task / token",
              "Status",
              "Started",
              "Finished",
              "Duration",
              "Error",
              "Worker instance",
            ].map((h) => (
              <th className={cell} key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr className="border-t border-slate-100" key={`${r.jobKey}:${r.fencingToken}`}>
              <td className={cell}>
                <Link
                  className="font-semibold text-blue-700"
                  href={`/admin/system/jobs/${r.jobKey}`}
                >
                  {labels[r.jobKey]}
                </Link>
                <div className="text-xs text-slate-500">#{r.fencingToken}</div>
              </td>
              <td className={cell}>
                <Badge value={r.status} />
              </td>
              <td className={cell}>{utc(r.startedAt)}</td>
              <td className={cell}>{utc(r.finishedAt)}</td>
              <td className={cell}>{duration(r.durationMs)}</td>
              <td className={cell}>{r.errorCode ?? "—"}</td>
              <td className={`${cell} font-mono text-xs`}>{r.instanceId}</td>
            </tr>
          ))}
          {runs.length === 0 && (
            <tr>
              <td className="p-6 text-center text-slate-500" colSpan={7}>
                No matching executions.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
export function AuditTable({ audits }: { audits: Audit[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-left text-sm">
        <thead className="bg-slate-50 text-slate-600">
          <tr>
            {["Time (UTC)", "Task", "Action", "Actor ID", "Before", "After"].map((h) => (
              <th key={h} scope="col" className={cell}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {audits.map((a) => (
            <tr className="border-t" key={a.id}>
              <td className={cell}>{utc(a.createdAt)}</td>
              <td className={cell}>{labels[a.jobKey]}</td>
              <td className={`${cell} font-semibold`}>{a.operation.toUpperCase()}</td>
              <td className={`${cell} break-all font-mono text-xs`}>{a.actorId}</td>
              {[a.beforeJson, a.afterJson].map((v, i) => (
                <td className={cell} key={i}>
                  {v.status}
                  <div className="text-xs text-slate-500">
                    {v.intervalMs} ms
                    <br />
                    {v.nextRunAt}
                  </div>
                </td>
              ))}
            </tr>
          ))}
          {audits.length === 0 && (
            <tr>
              <td colSpan={6} className="p-6 text-center text-slate-500">
                No administrative changes recorded.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
export function TrendChart({ days }: { days: Trend[] }) {
  const series = days.map((d) => ({
    ...d,
    total: Number(d.succeeded) + Number(d.failed) + Number(d.timedout) + Number(d.running),
  }));
  const max = Math.max(1, ...series.map((d) => d.total));
  const colors = [
    { key: "succeeded", name: "Succeeded", color: "#059669" },
    { key: "failed", name: "Failed", color: "#dc2626" },
    { key: "timedout", name: "Timed out", color: "#d97706" },
    { key: "running", name: "Running", color: "#2563eb" },
  ] as const;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-4 text-xs text-slate-600">
        {colors.map((c) => (
          <span className="flex items-center gap-1.5" key={c.key}>
            <svg aria-hidden="true" width="10" height="10">
              <rect width="10" height="10" fill={c.color} />
            </svg>
            {c.name}
          </span>
        ))}
      </div>
      <div className="overflow-x-auto">
        <svg
          className="h-56 w-full min-w-[440px]"
          viewBox="0 0 560 206"
          role="img"
          aria-label="Execution status counts by UTC day, last seven calendar days"
        >
          <line x1="20" x2="550" y1="164" y2="164" stroke="#cbd5e1" />
          {series.map((d, i) => {
            let y = 164;
            const x = 35 + i * 76;
            return (
              <g key={d.day}>
                {colors.map((c) => {
                  const h = (Number(d[c.key]) / max) * 140;
                  y -= h;
                  return (
                    <rect key={c.key} x={x} y={y} width="36" height={h} fill={c.color}>
                      <title>{`${d.day}: ${c.name} ${d[c.key]}`}</title>
                    </rect>
                  );
                })}
                <text
                  x={x + 18}
                  y={Math.max(12, y - 5)}
                  textAnchor="middle"
                  fontSize="10"
                  fill="#334155"
                >
                  {d.total}
                </text>
                <text x={x + 18} y="184" textAnchor="middle" fontSize="11" fill="#475569">
                  {d.day.slice(5)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <details className="text-sm text-slate-700">
        <summary className="cursor-pointer font-semibold">Daily counts</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr>
                <th className="p-2">UTC day</th>
                {colors.map((c) => (
                  <th key={c.key} className="p-2">
                    {c.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.day} className="border-t">
                  <td className="p-2">{d.day}</td>
                  {colors.map((c) => (
                    <td key={c.key} className="p-2">
                      {count(d[c.key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
