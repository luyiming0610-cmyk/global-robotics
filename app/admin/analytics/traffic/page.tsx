import { LocalizedOption as FinalUiOption } from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { Suspense } from "react";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { AnalyticsPanel, Bars, Trend } from "@/components/admin/AnalyticsCharts";
import { type TrafficQuery } from "@/lib/traffic-filters";
import { getTrafficReport } from "@/lib/traffic-report";

async function Content({ searchParams }: { searchParams: Promise<TrafficQuery> }) {
  await requirePermission("marketing.manage");
  const query = await searchParams;
  const report = await getTrafficReport(query);
  if (!report)
    return (
      <main className="p-8">
        <p role="alert">
          <AdminUiText k={"Invalid date range or filter."} />
        </p>
        <Link href="/admin/analytics/traffic">
          <AdminUiText k={"Reset filters"} />
        </Link>
      </main>
    );
  const { days, start, end, source, campaign, interval } = report.filters;
  const exportParams = new URLSearchParams({
    days,
    interval,
    ...(source ? { source } : {}),
    ...(campaign ? { campaign } : {}),
    ...(days === "custom"
      ? {
          start: start.toISOString().slice(0, 10),
          end: new Date(end.getTime() - 1).toISOString().slice(0, 10),
        }
      : {}),
  });
  const { daily, sources, pages, devices, total } = report;
  const [jobs, unavailable, unattributed] = await Promise.all([
    prisma.trafficAttributionJob.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.inquiry.count({ where: { attributionStatus: "UNAVAILABLE" } }),
    prisma.inquiry.count({ where: { attributionStatus: "UNATTRIBUTED" } }),
  ]);
  const metrics = [
    ["Page views", total.views],
    ["Visitors", total.visitors],
    ["Sessions", total.sessions],
  ] as const;
  const jobCounts = new Map(jobs.map((row) => [row.status, row._count._all]));
  return (
    <main className="mx-auto max-w-7xl p-4 sm:p-8">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold text-slate-900">
          <AdminUiText k={"Traffic Analytics"} />
        </h1>
        <Link href="/admin/analytics" className="text-blue-700">
          <AdminUiText k={"Business Analytics"} />
        </Link>
      </div>
      <nav className="mt-5 flex gap-4 text-sm">
        <Link href="/admin/analytics/traffic/funnel" className="text-blue-700">
          <AdminUiText k={"Conversion Funnel"} />
        </Link>
        <Link href="/admin/analytics/traffic/attribution" className="text-blue-700">
          <AdminUiText k={"Marketing Attribution"} />
        </Link>
        <Link href="/admin/analytics/traffic/tasks" className="text-blue-700">
          <AdminUiText k={"Attribution Tasks"} />
        </Link>
      </nav>
      <div className="mt-4 flex gap-4 text-sm">
        <a
          className="text-blue-700"
          href={"/api/admin/analytics/traffic/export?" + exportParams.toString() + "&format=csv"}
        >
          <AdminUiText k={"Export CSV"} />
        </a>
        <a
          className="text-blue-700"
          href={"/api/admin/analytics/traffic/export?" + exportParams.toString() + "&format=xlsx"}
        >
          <AdminUiText k={"Export XLSX"} />
        </a>
      </div>
      <form className="mt-6 flex flex-wrap gap-3">
        <label>
          <AdminUiText k={"Period"} />{" "}
          <select name="days" defaultValue={String(days)} className="rounded border p-2">
            <FinalUiOption value="7" labelText={"7 days"} />
            <FinalUiOption value="30" labelText={"30 days"} />
            <FinalUiOption value="90" labelText={"90 days"} />
            <FinalUiOption value="custom" labelText={"Custom"} />
          </select>
        </label>
        <label>
          <AdminUiText k={"From"} />{" "}
          <input
            type="date"
            name="start"
            defaultValue={query.start}
            className="rounded border p-2"
          />
        </label>
        <label>
          <AdminUiText k={"Through"} />{" "}
          <input type="date" name="end" defaultValue={query.end} className="rounded border p-2" />
        </label>
        <label>
          <AdminUiText k={"Interval"} />{" "}
          <select name="interval" defaultValue={interval} className="rounded border p-2">
            <FinalUiOption value="day" labelText={"Day"} />
            <FinalUiOption value="week" labelText={"Week"} />
            <FinalUiOption value="month" labelText={"Month"} />
          </select>
        </label>
        <label>
          <AdminUiText k={"Source"} />{" "}
          <input
            name="source"
            defaultValue={source}
            maxLength={80}
            className="rounded border p-2"
          />
        </label>
        <label>
          <AdminUiText k={"Campaign"} />{" "}
          <input
            name="campaign"
            defaultValue={campaign}
            maxLength={80}
            className="rounded border p-2"
          />
        </label>
        <button className="rounded bg-blue-700 px-4 py-2 text-white">
          <AdminUiText k={"Apply"} />
        </button>
      </form>
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {metrics.map(([name, value]) => (
          <section key={name} className="rounded-lg border bg-white p-5">
            <h2 className="text-sm font-semibold">{name}</h2>
            <p className="mt-3 text-3xl font-bold">{value.toString()}</p>
          </section>
        ))}
      </div>
      <section className="mt-6">
        <h2 className="text-xl font-semibold">
          <AdminUiText k={"Attribution tasks (all time)"} />
        </h2>
        <dl className="mt-3 flex flex-wrap gap-5 text-sm">
          {["PENDING", "PROCESSING", "COMPLETED", "FAILED", "CANCELLED"].map((status) => (
            <div key={status}>
              <dt>{status}</dt>
              <dd className="font-semibold">{jobCounts.get(status) ?? 0}</dd>
            </div>
          ))}
          <div>
            <dt>
              <AdminUiText k={"UNAVAILABLE"} />
            </dt>
            <dd className="font-semibold">{unavailable}</dd>
          </div>
          <div>
            <dt>
              <AdminUiText k={"UNATTRIBUTED"} />
            </dt>
            <dd className="font-semibold">{unattributed}</dd>
          </div>
        </dl>
      </section>
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <AnalyticsPanel title="Page views">
          {interval === "day" ? (
            <Trend
              rows={daily}
              start={start.toISOString().slice(0, 10)}
              end={new Date(end.getTime() - 1).toISOString().slice(0, 10)}
            />
          ) : (
            <Bars rows={daily} />
          )}
        </AnalyticsPanel>
        <AnalyticsPanel title="Top 10 sources">
          <Bars rows={sources} />
        </AnalyticsPanel>
        <AnalyticsPanel title="Top 10 pages">
          <Bars rows={pages} />
        </AnalyticsPanel>
        <AnalyticsPanel title="Devices">
          <Bars rows={devices} />
        </AnalyticsPanel>
      </div>
    </main>
  );
}
export default function TrafficPage(props: { searchParams: Promise<TrafficQuery> }) {
  return (
    <Suspense
      fallback={
        <p role="status">
          <AdminUiText k={"Loading…"} />
        </p>
      }
    >
      <Content {...props} />
    </Suspense>
  );
}
