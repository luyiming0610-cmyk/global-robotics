import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { Suspense } from "react";
import Link from "next/link";
import { requirePermission } from "@/lib/require-admin";
import { getFunnelReport } from "@/lib/traffic-conversion-report";
import type { TrafficQuery } from "@/lib/traffic-filters";
import { AnalyticsPanel, Bars } from "@/components/admin/AnalyticsCharts";
import TrafficDateControls from "@/components/admin/TrafficDateControls";
async function Content({ searchParams }: { searchParams: Promise<TrafficQuery> }) {
  await requirePermission("marketing.manage");
  const query = await searchParams,
    report = await getFunnelReport(query);
  if (!report)
    return (
      <p role="alert">
        <AdminUiText k={"Invalid filters."} />
      </p>
    );
  const { stages, filters } = report;
  const visit = stages[0][1];
  const params = new URLSearchParams({
    days: filters.days,
    source: filters.source,
    campaign: filters.campaign,
    product: filters.product,
    ...(filters.days === "custom"
      ? {
          start: filters.start.toISOString().slice(0, 10),
          end: new Date(filters.end.getTime() - 1).toISOString().slice(0, 10),
        }
      : {}),
  });
  const download = (format: string) =>
    `/api/admin/analytics/traffic/conversions/export?report=funnel&format=${format}&${params}`;
  return (
    <main className="mx-auto max-w-6xl p-4 sm:p-8">
      <Link href="/admin/analytics/traffic" className="text-blue-700">
        <AdminUiText k={"Traffic Analytics"} />
      </Link>
      <h1 className="mt-4 text-3xl font-bold">
        <AdminUiText k={"Conversion Funnel"} />
      </h1>
      <TrafficDateControls query={query} />
      <div className="mt-4 flex gap-4 text-sm">
        <a href={download("csv")} className="text-blue-700">
          <AdminUiText k={"Export CSV"} />
        </a>
        <a href={download("xlsx")} className="text-blue-700">
          <AdminUiText k={"Export XLSX"} />
        </a>
      </div>
      <p className="mt-3 text-sm text-slate-600">
        <AdminUiText
          k={
            "Consented sessions in the selected UTC date range. Compare and selection are optional; each stage is measured against all sessions."
          }
        />
      </p>
      <div className="mt-6">
        <AnalyticsPanel title="Sessions">
          <Bars rows={stages.map(([label, count]) => ({ label, count: Number(count) }))} />
        </AnalyticsPanel>
      </div>
      <table className="mt-6 w-full text-left">
        <thead>
          <tr>
            <th>
              <AdminUiText k={"Stage"} />
            </th>
            <th>
              <AdminUiText k={"Sessions"} />
            </th>
            <th>
              <AdminUiText k={"Share of visits"} />
            </th>
          </tr>
        </thead>
        <tbody>
          {stages.map(([label, count]) => (
            <tr key={label} className="border-t">
              <th className="py-3">{label}</th>
              <td>{count.toString()}</td>
              <td>{visit ? `${((Number(count) * 100) / Number(visit)).toFixed(1)}%` : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
export default function Page(props: { searchParams: Promise<TrafficQuery> }) {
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
