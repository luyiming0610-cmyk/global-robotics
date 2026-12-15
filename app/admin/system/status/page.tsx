import Link from "next/link";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { T, Label } from "@/components/i18n/LanguageProvider";
import { Suspense } from "react";
import { performance } from "node:perf_hooks";
import { requirePermission } from "@/lib/require-admin";
import { prisma } from "@/lib/prisma";
import packageInfo from "@/package.json";

const processStartedAt = new Date(Date.now() - process.uptime() * 1000).toISOString();

async function StatusContent() {
  await requirePermission("users.manage");
  const started = performance.now();
  let database = "Unavailable";
  let latency = "—";
  let migrations = "Unknown";
  let mail = "Unknown";
  let attribution = "Unknown";
  let lastMail = "—";
  let lastAttribution = "—";
  let mailRetries = "Unknown";
  let mailTimeouts = "Unknown";
  let attributionRetries = "Unknown";
  let attributionTimeouts = "Unknown";
  let mailWorkerStatus = "Unknown";
  let attrWorkerStatus = "Unknown";
  let schedulerStatus = "Unknown";
  let lastBackupText = "Unknown";
  let openAlertsCount = "Unknown";
  let alerts: {
    key: string;
    severity: string;
    status: string;
    summary: string;
    occurrences: number;
    lastSeenAt: Date;
    resolvedAt: Date | null;
  }[] = [];
  let workers: {
    workerId: string;
    kind: string;
    instance: string;
    pid: number;
    status: string;
    lastBeatAt: Date;
  }[] = [];

  try {
    await prisma.$queryRaw`SELECT 1`;
    latency = `${Math.round(performance.now() - started)} ms`;
    database = "Ready";
    const history = await prisma.$queryRaw<[{ applied: bigint; incomplete: bigint }]>`
      SELECT count(*) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) applied,
             count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL) incomplete
      FROM _prisma_migrations`;
    migrations = `${history[0].applied} applied · ${history[0].incomplete} incomplete`;

    const cutoff = new Date(Date.now() - 90 * 1000);
    const [
      mailRows,
      mailSent,
      attributionRows,
      recent,
      mr,
      mt,
      ar,
      at,
      workerRows,
      latestBackup,
      alertRows,
      openCount,
      workerTotals,
    ] = await Promise.all([
      prisma.mailEvent.groupBy({ by: ["status"], _count: { _all: true } }),
      prisma.mailEvent.aggregate({ _max: { sentAt: true } }),
      prisma.trafficAttributionJob.groupBy({ by: ["status"], _count: { _all: true } }),
      prisma.trafficAttributionJob.aggregate({
        where: { status: "COMPLETED" },
        _max: { updatedAt: true },
      }),
      prisma.mailEvent.count({ where: { status: "pending", attempts: { gt: 0 } } }),
      prisma.mailEvent.count({ where: { status: "processing", dueAt: { lte: new Date() } } }),
      prisma.trafficAttributionJob.count({ where: { status: "PENDING", attempts: { gt: 0 } } }),
      prisma.trafficAttributionJob.count({
        where: { status: "PROCESSING", leaseUntil: { lte: new Date() } },
      }),
      prisma.workerHeartbeat.findMany({
        orderBy: [{ kind: "asc" }, { lastBeatAt: "desc" }],
        take: 30,
      }),
      prisma.backupRecord.findFirst({
        where: { status: "VERIFIED" },
        orderBy: { verifiedAt: "desc" },
      }),
      prisma.operationalAlert.findMany({
        orderBy: [{ status: "asc" }, { lastSeenAt: "desc" }],
        take: 20,
      }),
      prisma.operationalAlert.count({ where: { status: "OPEN" } }),
      prisma.$queryRaw<{ kind: string; active: bigint; stale: bigint; total: bigint }[]>`
        SELECT kind, count(*) AS total,
          count(*) FILTER (WHERE status = 'RUNNING' AND "lastBeatAt" >= ${cutoff.toISOString()}::timestamptz) AS active,
          count(*) FILTER (WHERE status = 'RUNNING' AND "lastBeatAt" < ${cutoff.toISOString()}::timestamptz) AS stale
        FROM worker_heartbeats GROUP BY kind`,
    ]);

    const asText = (rows: { status: string; _count: { _all: number } }[]) =>
      rows.length ? rows.map((row) => `${row.status}: ${row._count._all}`).join(" · ") : "No tasks";

    mail = asText(mailRows);
    attribution = asText(attributionRows);
    mailRetries = String(mr);
    mailTimeouts = String(mt);
    attributionRetries = String(ar);
    attributionTimeouts = String(at);
    lastMail = mailSent._max.sentAt?.toISOString() ?? "—";
    lastAttribution = recent._max.updatedAt?.toISOString() ?? "—";

    workers = workerRows;
    const summarizeWorkers = (kind: string) => {
      const counts = workerTotals.find((row) => row.kind === kind);
      return counts
        ? `${counts.active} active · ${counts.stale} stale · ${counts.total} total`
        : "No instances registered";
    };
    mailWorkerStatus = summarizeWorkers("mail");
    attrWorkerStatus = summarizeWorkers("attribution");
    schedulerStatus = summarizeWorkers("scheduler");

    lastBackupText = "No backups recorded";
    if (latestBackup) {
      const ts = (latestBackup.verifiedAt ?? latestBackup.createdAt).toISOString();
      const drill = latestBackup.restoreVerifiedAt
        ? ` · drill ${latestBackup.restoreVerifiedAt.toISOString().slice(0, 10)}`
        : "";
      lastBackupText = `${ts} · ${latestBackup.sha256.slice(0, 12)}… · ${latestBackup.encrypted ? "encrypted" : "plain"} · offsite ${latestBackup.offsiteStatus}${drill}`;
    }

    alerts = alertRows;
    openAlertsCount = String(openCount);
  } catch {
    /* Availability is reported without exposing database details. */
  }

  const cards = [
    ["Web", "Alive"],
    ["Database", database],
    ["Database response", latency],
    ["Application version", packageInfo.version],
    ["Environment", process.env.NODE_ENV ?? "Unknown"],
    ["Web process started", processStartedAt],
    ["Migration history", migrations],
    ["Open operational alerts", openAlertsCount],
    ["Mail worker", mailWorkerStatus],
    ["Mail tasks", mail],
    ["Mail retries", mailRetries],
    ["Mail expired leases", mailTimeouts],
    ["Last mail sent", lastMail],
    ["Attribution worker", attrWorkerStatus],
    ["Attribution tasks", attribution],
    ["Attribution retries", attributionRetries],
    ["Attribution expired leases", attributionTimeouts],
    ["Last attribution completed", lastAttribution],
    ["Scheduler", schedulerStatus],
    ["Last verified backup", lastBackupText],
  ];

  return (
    <main className="mx-auto max-w-7xl p-4 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold text-slate-900">
          <T k="System Status" />
        </h1>
        <Link
          href="/admin/system/jobs"
          className="rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"
        >
          Scheduler management
        </Link>
      </div>
      <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(([label, value]) => (
          <section key={label} className="rounded-lg border bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-600">
              <Label value={String(label)} />
            </h2>
            <p className="mt-3 break-words font-semibold text-slate-900">{value}</p>
          </section>
        ))}
      </div>

      {workers.length > 0 && (
        <section className="mt-8 rounded-lg border bg-white p-5">
          <h2 className="text-lg font-bold text-slate-900">
            <T k="Worker Instances" />
          </h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b">
                  <th className="p-2">
                    <T k="Worker ID" />
                  </th>
                  <th className="p-2">
                    <T k="Kind" />
                  </th>
                  <th className="p-2">
                    <T k="Instance" />
                  </th>
                  <th className="p-2">
                    <T k="Status" />
                  </th>
                  <th className="p-2">
                    <T k="Last Heartbeat (UTC)" />
                  </th>
                </tr>
              </thead>
              <tbody>
                {workers.map((w) => (
                  <tr key={w.workerId} className="border-t">
                    <td className="p-2 font-mono text-xs">{w.workerId}</td>
                    <td className="p-2">{w.kind}</td>
                    <td className="p-2">
                      {w.instance} (PID {w.pid})
                    </td>
                    <td className="p-2 font-semibold">
                      <Label value={w.status} />
                    </td>
                    <td className="p-2">{w.lastBeatAt.toISOString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {alerts.length > 0 && (
        <section className="mt-8 rounded-lg border bg-white p-5">
          <h2 className="text-lg font-bold text-slate-900">
            <T k="Operational Alerts" />
          </h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b">
                  <th className="p-2">
                    <T k="Key" />
                  </th>
                  <th className="p-2">
                    <T k="Severity" />
                  </th>
                  <th className="p-2">
                    <T k="Status" />
                  </th>
                  <th className="p-2">
                    <T k="Occurrences" />
                  </th>
                  <th className="p-2">
                    <T k="Summary" />
                  </th>
                  <th className="p-2">
                    <T k="Last Seen / Resolved" />
                  </th>
                </tr>
              </thead>
              <tbody>
                {alerts.map((a) => (
                  <tr key={a.key} className="border-t">
                    <td className="p-2 font-mono text-xs">{a.key}</td>
                    <td className="p-2">
                      <Label value={a.severity} />
                    </td>
                    <td
                      className={`p-2 font-semibold ${a.status === "OPEN" ? "text-red-700" : "text-emerald-700"}`}
                    >
                      <Label value={a.status} />
                    </td>
                    <td className="p-2">{a.occurrences}</td>
                    <td className="p-2">{a.summary}</td>
                    <td className="p-2 text-xs">{(a.resolvedAt ?? a.lastSeenAt).toISOString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}

export default function StatusPage() {
  return (
    <Suspense
      fallback={
        <p role="status">
          <AdminUiText k={"Loading…"} />
        </p>
      }
    >
      <StatusContent />
    </Suspense>
  );
}
