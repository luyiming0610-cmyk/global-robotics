import { T as FinalUiText } from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { Suspense } from "react";
import Link from "next/link";
import { requirePermission } from "@/lib/require-admin";
import { getAttributionReport } from "@/lib/traffic-conversion-report";
import type { TrafficQuery } from "@/lib/traffic-filters";
import TrafficDateControls from "@/components/admin/TrafficDateControls";
async function Content({ searchParams }: { searchParams: Promise<TrafficQuery> }) {
  await requirePermission("marketing.manage");
  const query = await searchParams,
    report = await getAttributionReport(query);
  if (!report)
    return (
      <p role="alert">
        <AdminUiText k={"Invalid filters."} />
      </p>
    );
  const { rows, filters } = report;
  const params = new URLSearchParams({
    days: filters.days,
    source: filters.source,
    campaign: filters.campaign,
    product: filters.product,
    model: filters.model,
    ...(filters.days === "custom"
      ? {
          start: filters.start.toISOString().slice(0, 10),
          end: new Date(filters.end.getTime() - 1).toISOString().slice(0, 10),
        }
      : {}),
  });
  const download = (format: string) =>
    `/api/admin/analytics/traffic/conversions/export?report=attribution&format=${format}&${params}`;
  return (
    <main className="mx-auto max-w-6xl p-4 sm:p-8">
      <Link href="/admin/analytics/traffic" className="text-blue-700">
        <AdminUiText k={"Traffic Analytics"} />
      </Link>
      <h1 className="mt-4 text-3xl font-bold">
        <AdminUiText k={"Marketing Attribution"} />
      </h1>
      <TrafficDateControls query={query} attribution />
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
            "Consented RFQs from the selected UTC date range. Touchpoints are limited to retained events and identified campaigns; missing sources are unknown."
          }
        />
      </p>
      {rows.length === 0 ? (
        <p className="mt-8">
          <AdminUiText k={"No attributed RFQs."} />
        </p>
      ) : (
        <div className="mt-6 overflow-x-auto">
          <table className="w-full min-w-[40rem] text-left">
            <thead>
              <tr>
                {["Source", "Campaign", "RFQs", "Quotes", "Accepted", "Orders"].map((s) => (
                  <th key={s} className="p-3">
                    {s}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-t">
                  <td className="p-3">{r.source || <FinalUiText k={"Unknown"} />}</td>
                  <td className="p-3">{r.campaign || <FinalUiText k={"Unknown"} />}</td>
                  <td className="p-3">{r.rfqs.toString()}</td>
                  <td className="p-3">{r.quotes.toString()}</td>
                  <td className="p-3">{r.accepted.toString()}</td>
                  <td className="p-3">{r.orders.toString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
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
