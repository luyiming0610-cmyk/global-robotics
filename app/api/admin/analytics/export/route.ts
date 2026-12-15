import { requireAnalytics } from "@/lib/analytics-permissions";
import {
  AnalyticsLimitError,
  analyticsFilters,
  getAnalytics,
  getAnalyticsForecast,
} from "@/lib/analytics";
import { csvReport, reportSheets, xlsxReport } from "@/lib/analytics-report";

export async function GET(request: Request) {
  const session = await requireAnalytics("analytics.view");
  await requireAnalytics("analytics.export");
  await requireAnalytics("analytics.forecast");
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const filters = analyticsFilters(params);
  if (params.days === "custom" && filters.days !== "custom")
    return new Response("Invalid date range.", { status: 400 });
  if (filters.end.getTime() - filters.start.getTime() > 366 * 86400000)
    return new Response("Date range exceeds 366 days.", { status: 400 });
  if (!["csv", "xlsx"].includes(params.format))
    return new Response("Unsupported format.", { status: 400 });
  let data: Awaited<ReturnType<typeof getAnalytics>>;
  let forecast: Awaited<ReturnType<typeof getAnalyticsForecast>>;
  try {
    [data, forecast] = await Promise.all([
      getAnalytics(params, { maxOrders: 50000, maxRows: 10000, viewer: session.user }),
      getAnalyticsForecast(params, new Date(), session.user),
    ]);
  } catch (error) {
    if (error instanceof AnalyticsLimitError)
      return new Response("Report exceeds the order or row limit. Narrow the filters.", {
        status: 413,
      });
    throw error;
  }
  const sheets = reportSheets(data, forecast);
  if (Object.values(sheets).reduce((sum, rows) => sum + rows.length, 0) > 10000)
    return new Response("Report exceeds 10,000 rows. Narrow the filters.", { status: 413 });
  const headers = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": `attachment; filename="analytics.${params.format}"`,
  };
  if (params.format === "csv")
    return new Response(csvReport(sheets), {
      headers: { ...headers, "Content-Type": "text/csv; charset=utf-8" },
    });
  return new Response(await xlsxReport(sheets), {
    headers: {
      ...headers,
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    },
  });
}
