import {
  LocalizedOption as FinalUiOption,
  T as FinalUiText,
} from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { T, Label } from "@/components/i18n/LanguageProvider";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { requireAnalytics } from "@/lib/analytics-permissions";
import { getAnalytics, getAnalyticsForecast } from "@/lib/analytics";
import {
  AnalyticsPanel,
  Bars,
  Donut,
  ForecastChart,
  Trend,
} from "@/components/admin/AnalyticsCharts";

export const metadata: Metadata = {
  title: "Business Analytics | Global Robotics",
  robots: { index: false, follow: false },
};
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const date = (value: Date) => value.toISOString().slice(0, 10);

async function AnalyticsContent({ searchParams }: Props) {
  const session = await requireAnalytics("analytics.view");
  await requireAnalytics("analytics.forecast");
  const financialVisible = hasAdminPermission(session.user.role, "analytics.financial.view");
  const query = await searchParams;
  const [data, prediction] = await Promise.all([
    getAnalytics(query, { viewer: session.user }),
    getAnalyticsForecast(query, new Date(), session.user),
  ]);
  const { filters } = data;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query))
    if (typeof value === "string" && value) params.set(key, value);
  const exportUrl = (format: string) => {
    const next = new URLSearchParams(params);
    next.set("format", format);
    return `/api/admin/analytics/export?${next}`;
  };
  const horizonUrl = (horizon: number) => {
    const next = new URLSearchParams(params);
    next.set("horizon", String(horizon));
    return `/admin/analytics?${next}#forecast`;
  };
  const metrics = [
    ["RFQs Received", data.rfqs.toLocaleString("en-US")],
    ["Quotations Created", data.quotations.toLocaleString("en-US")],
    ["Pending Approvals", data.pending.toLocaleString("en-US")],
    ["Orders Confirmed", data.orders.toLocaleString("en-US")],
    [
      "RFQ-to-Order Conversion",
      data.rfqs ? `${((data.funnel[3].count / data.rfqs) * 100).toFixed(1)}%` : "—",
    ],
    ["Published Products", data.published.toLocaleString("en-US")],
    ["Active Markets", data.markets.length.toLocaleString("en-US")],
    ["Order Value", data.amounts.length ? data.amounts.join(" · ") : "—"],
  ].filter(([label]) => financialVisible || label !== "Order Value");
  return (
    <main className="min-h-screen bg-[#f4f7fb]">
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:py-12">
        {hasAdminPermission(session.user.role, "marketing.manage") && (
          <Link href="/admin/analytics/traffic" className="text-sm font-semibold text-blue-700">
            <T k="Traffic Analytics" />
          </Link>
        )}
        <Link href="/admin" className="text-sm font-semibold text-blue-700 hover:text-blue-900">
          <AdminUiText k={"← Dashboard"} />
        </Link>
        <header className="mt-6 flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-3xl font-bold text-[#102A43]">
            <T k="Analytics" />
          </h1>
          <div className="flex gap-2">
            <a
              href={exportUrl("csv")}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-blue-700"
            >
              <T k="Export CSV" />
            </a>
            <a
              href={exportUrl("xlsx")}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-blue-700"
            >
              <T k="Export Excel" />
            </a>
          </div>
        </header>
        <form
          action="/admin/analytics"
          className="mt-6 grid grid-cols-1 items-end gap-3 rounded-2xl border border-slate-200 bg-white p-5 sm:grid-cols-2 xl:grid-cols-6"
        >
          <input type="hidden" name="horizon" value={prediction.horizon} />
          <label className="text-sm font-semibold text-slate-700">
            <T k="Period" />
            <select
              name="days"
              defaultValue={filters.days}
              className="mt-2 w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm"
            >
              <FinalUiOption value="7" labelText={"Last 7 Days"} />
              <FinalUiOption value="30" labelText={"Last 30 Days"} />
              <FinalUiOption value="90" labelText={"Last 90 Days"} />
              <FinalUiOption value="custom" labelText={"Custom Date Range"} />
            </select>
          </label>
          <label className="text-sm font-semibold text-slate-700">
            <T k="From" />
            <input
              type="date"
              name="start"
              defaultValue={date(filters.start)}
              className="mt-2 w-full min-w-0 rounded-lg border border-slate-300 p-2.5 text-sm"
            />
          </label>
          <label className="text-sm font-semibold text-slate-700">
            <T k="To" />
            <input
              type="date"
              name="end"
              defaultValue={date(new Date(filters.end.getTime() - 1))}
              className="mt-2 w-full min-w-0 rounded-lg border border-slate-300 p-2.5 text-sm"
            />
          </label>
          <label className="text-sm font-semibold text-slate-700">
            <T k="Country" />
            <select
              name="country"
              defaultValue={filters.country}
              className="mt-2 w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm"
            >
              <FinalUiOption value="" labelText={"All countries"} />
              {data.countries.map((row) => (
                <option key={row.country} value={row.country}>
                  {row.country}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm font-semibold text-slate-700">
            <T k="Product" />
            <select
              name="product"
              defaultValue={filters.product}
              className="mt-2 w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm"
            >
              <FinalUiOption value="" labelText={"All products"} />
              {data.products.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name} · {row.modelCode}
                </option>
              ))}
              {data.historicalProducts.map((row) => (
                <option key={row.model} value={row.model}>
                  {row.model}
                </option>
              ))}
            </select>
          </label>
          <div className="flex gap-2">
            <button className="rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800">
              <T k="Apply" />
            </button>
            <Link
              href="/admin/analytics"
              className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700"
            >
              <T k="Reset" />
            </Link>
          </div>
        </form>
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {metrics.map(([label, value]) => (
            <section
              key={label}
              className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5"
            >
              <div className="flex items-start justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-600">
                  <Label value={String(label)} />
                </h2>
                {(label === "Pending Approvals" || label === "Published Products") && (
                  <span className="text-xs font-medium text-slate-500">
                    <T k="Current" />
                  </span>
                )}
              </div>
              <p className="mt-4 break-words text-2xl font-bold text-[#102A43]">{value}</p>
            </section>
          ))}
        </div>
        {financialVisible && filters.product && (
          <p className="mt-3 text-sm text-slate-600">
            <AdminUiText
              k={"Associated order value includes the entire order. Matched product lines:"}
            />{" "}
            {data.productAmounts.length ? (
              data.productAmounts.join(" · ")
            ) : (
              <FinalUiText k={"Unavailable"} />
            )}
            {data.productIncomplete > 0 ? ` (${data.productIncomplete} orders unmatched)` : ""}.
          </p>
        )}
        {data.incomplete > 0 && (
          <p className="mt-3 text-sm text-amber-800">
            {data.incomplete} <AdminUiText k={"orders have incomplete pricing snapshots."} />
          </p>
        )}
        <div className="mt-6 grid min-w-0 gap-4 lg:grid-cols-2">
          <AnalyticsPanel title="RFQ Trend">
            <Trend
              rows={data.rfqDays}
              start={date(filters.start)}
              end={date(new Date(filters.end.getTime() - 1))}
            />
          </AnalyticsPanel>
          <AnalyticsPanel title="Quotation Trend">
            <Trend
              rows={data.quoteDays}
              start={date(filters.start)}
              end={date(new Date(filters.end.getTime() - 1))}
            />
          </AnalyticsPanel>
          <AnalyticsPanel title="Order Trend">
            <Trend
              rows={data.orderDays}
              start={date(filters.start)}
              end={date(new Date(filters.end.getTime() - 1))}
            />
          </AnalyticsPanel>
          <AnalyticsPanel title="Sales Funnel">
            <Bars rows={data.funnel} />
          </AnalyticsPanel>
          <AnalyticsPanel title="Markets">
            <Bars rows={data.markets} />
          </AnalyticsPanel>
          <AnalyticsPanel title="Product Demand">
            <Bars rows={data.demand} />
          </AnalyticsPanel>
          <div className="lg:col-span-2">
            <AnalyticsPanel title="Order Status">
              <Donut rows={data.statuses} />
            </AnalyticsPanel>
          </div>
        </div>
        <section id="forecast" className="mt-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="text-xl font-bold text-[#102A43]">
              <T k="Forecast" />
            </h2>
            <div className="flex gap-2">
              {[7, 14, 30].map((days) => (
                <Link
                  key={days}
                  href={horizonUrl(days)}
                  className={`rounded-lg px-3 py-2 text-sm font-semibold ${prediction.horizon === days ? "bg-blue-700 text-white" : "border border-slate-300 bg-white text-slate-700"}`}
                >
                  {days} <AdminUiText k={"Days"} />
                </Link>
              ))}
            </div>
          </div>
          <p className="mt-2 text-sm text-slate-600">
            <T k="Training: up to 180 completed UTC days." />
          </p>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            {(
              [
                ["RFQ Forecast", prediction.rfq],
                ["Order Forecast", prediction.order],
              ] as const
            ).map(([title, item]) => (
              <AnalyticsPanel key={title} title={title}>
                {item.result ? (
                  <>
                    <p className="text-2xl font-bold text-[#102A43]">
                      {item.result.total.toFixed(1)}
                    </p>
                    <p className="mt-2 text-sm text-slate-600">
                      {item.result.model} · MAE {item.result.mae.toFixed(2)} · RMSE{" "}
                      {item.result.rmse.toFixed(2)}
                    </p>
                    <p className="mt-2 text-sm text-slate-600">
                      <AdminUiText k={"Training:"} /> {item.history[0].label} –{" "}
                      {item.history[item.history.length - 1].label} UTC
                    </p>
                    <div className="mt-4">
                      <ForecastChart history={item.history} forecast={item.result.values} />
                    </div>
                    <details className="mt-4 text-sm text-slate-700">
                      <summary className="cursor-pointer font-semibold">
                        <T k="Model comparison" />
                      </summary>
                      <ul className="mt-3 space-y-2">
                        {item.result.scores.map((score) => (
                          <li key={score.model}>
                            {score.model} · MAE {score.mae.toFixed(2)} · RMSE{" "}
                            {score.rmse.toFixed(2)}
                          </li>
                        ))}
                      </ul>
                    </details>
                  </>
                ) : (
                  <p className="py-24 text-center text-sm text-slate-500">
                    <T k="Insufficient data" />
                  </p>
                )}
              </AnalyticsPanel>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}

export default function AnalyticsPage(props: Props) {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-slate-500">
          <T k="Loading analytics…" />
        </div>
      }
    >
      <AnalyticsContent {...props} />
    </Suspense>
  );
}
