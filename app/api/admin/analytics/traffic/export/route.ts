import { requirePermission } from "@/lib/require-admin";
import { requireAnalytics } from "@/lib/analytics-permissions";
import { getTrafficReport } from "@/lib/traffic-report";
import { csvReport, xlsxReport } from "@/lib/analytics-report";
export async function GET(request: Request) {
  await requirePermission("marketing.manage");
  await requireAnalytics("analytics.export");
  const query = Object.fromEntries(new URL(request.url).searchParams);
  if (!["csv", "xlsx"].includes(query.format ?? ""))
    return new Response("Unsupported format", { status: 400 });
  const report = await getTrafficReport(query);
  if (!report) return new Response("Invalid filters", { status: 400 });
  const { filters, total, daily, sources, pages, devices } = report;
  const list = (rows: { label: string; count: number }[]) => [
    ["Label", "Count"],
    ...rows.map((row) => [row.label, row.count]),
  ];
  const sheets = {
    Summary: [
      ["Metric", "Value"],
      ["Page views", total.views.toString()],
      ["Visitors", total.visitors.toString()],
      ["Sessions", total.sessions.toString()],
      ["UTC from", filters.start.toISOString().slice(0, 10)],
      ["UTC through", new Date(filters.end.getTime() - 1).toISOString().slice(0, 10)],
      ["Source", filters.source || "All"],
      ["Campaign", filters.campaign || "All"],
      ["Interval", filters.interval],
    ],
    Trend: list(daily),
    "Top sources": list(sources),
    "Top pages": list(pages),
    Devices: list(devices),
  };
  const headers = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": `attachment; filename="traffic.${query.format}"`,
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
