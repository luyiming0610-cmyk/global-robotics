import { requirePermission } from "@/lib/require-admin";
import { requireAnalytics } from "@/lib/analytics-permissions";
import { getFunnelReport, getAttributionReport } from "@/lib/traffic-conversion-report";
import { csvReport, xlsxReport } from "@/lib/analytics-report";
export async function GET(request: Request) {
  await requirePermission("marketing.manage");
  await requireAnalytics("analytics.export");
  const query = Object.fromEntries(new URL(request.url).searchParams);
  if (
    !["csv", "xlsx"].includes(query.format ?? "") ||
    !["funnel", "attribution"].includes(query.report ?? "")
  )
    return new Response("Invalid format", { status: 400 });
  const report =
    query.report === "funnel" ? await getFunnelReport(query) : await getAttributionReport(query);
  if (!report) return new Response("Invalid filters", { status: 400 });
  const f = report.filters;
  const summary = [
    ["Filter", "Value"],
    ["UTC from", f.start.toISOString().slice(0, 10)],
    ["UTC through", new Date(f.end.getTime() - 1).toISOString().slice(0, 10)],
    ["Source", f.source || "All"],
    ["Campaign", f.campaign || "All"],
    ["Product", f.product || "All"],
    ["Model", f.model],
  ];
  const data =
    "stages" in report
      ? [["Stage", "Sessions"], ...report.stages.map(([label, count]) => [label, count.toString()])]
      : [
          ["Source", "Campaign", "RFQs", "Quotes", "Accepted", "Orders"],
          ...report.rows.map((row) => [
            row.source || "Unknown",
            row.campaign || "Unknown",
            row.rfqs.toString(),
            row.quotes.toString(),
            row.accepted.toString(),
            row.orders.toString(),
          ]),
        ];
  const sheets = { Summary: summary, Results: data };
  const headers = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": `attachment; filename="${query.report}.${query.format}"`,
  };
  if (query.format === "csv")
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
