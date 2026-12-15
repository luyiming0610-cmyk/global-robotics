import ExcelJS from "exceljs-community";
import { getAnalytics, getAnalyticsForecast } from "@/lib/analytics";

type Data = Awaited<ReturnType<typeof getAnalytics>>;
type Forecast = Awaited<ReturnType<typeof getAnalyticsForecast>>;
type Cell = string | number;
export function safeSpreadsheetText(value: string) {
  return /^[\s\u0000-\u001f]*[=+\-@\t\r]/.test(value) ? "'" + value : value;
}
function moneyCell(value: string): [string, string | number] {
  const [currency, amount] = value.split(" ");
  const numeric = Number(amount);
  return [
    currency,
    Number.isFinite(numeric) &&
    numeric.toFixed(2) === amount &&
    amount.replace(".", "").length <= 15
      ? numeric
      : amount,
  ];
}
export function reportSheets(data: Data, forecast: Forecast): Record<string, Cell[][]> {
  const dates = [
    ...new Set([...data.rfqDays, ...data.quoteDays, ...data.orderDays].map((row) => row.label)),
  ].sort();
  const lookup = (rows: { label: string; count: number }[]) =>
    new Map(rows.map((row) => [row.label, row.count]));
  const rfqs = lookup(data.rfqDays),
    quotes = lookup(data.quoteDays),
    orders = lookup(data.orderDays);
  const forecastRows: Cell[][] = [["Series", "Type", "Date / Model", "Value", "MAE", "RMSE"]];
  for (const [label, item] of [
    ["RFQ", forecast.rfq],
    ["Order", forecast.order],
  ] as const) {
    if (item.history.length)
      forecastRows.push([
        label,
        "Training UTC",
        `${item.history[0].label} – ${item.history[item.history.length - 1].label}`,
        item.history.length,
        "",
        "",
      ]);
    if (!item.result) forecastRows.push([label, "Status", "Insufficient data", "", "", ""]);
    else {
      for (const score of item.result.scores)
        forecastRows.push([
          label,
          "Model",
          score.model,
          score.model === item.result.model ? "Selected" : "",
          score.mae,
          score.rmse,
        ]);
      item.result.values.forEach((value, i) =>
        forecastRows.push([
          label,
          "Forecast",
          new Date(forecast.end.getTime() + i * 86400000).toISOString().slice(0, 10),
          value,
          "",
          "",
        ]),
      );
    }
  }
  return {
    Overview: [
      ["Metric", "Value", "Currency"],
      ["RFQs Received", data.rfqs],
      ["Quotations Created", data.quotations],
      ["Pending Approvals (current)", data.pending],
      ["Orders Confirmed", data.orders],
      ["RFQ-to-Order Conversion", data.rfqs ? data.funnel[3].count / data.rfqs : "N/A"],
      ["Published Products (current)", data.published],
      ["Active Markets", data.markets.length],
      ...data.amounts.map((value) => {
        const [currency, amount] = moneyCell(value);
        return ["Order Value", amount, currency] as Cell[];
      }),
      ...(data.financialVisible ? [["Incomplete order values", data.incomplete] as Cell[]] : []),
      ["From UTC", data.filters.start.toISOString().slice(0, 10)],
      ["Through UTC", new Date(data.filters.end.getTime() - 1).toISOString().slice(0, 10)],
      ["Country", data.filters.country || "All"],
      ["Product", data.filters.product || "All"],
    ],
    Trends: [
      ["UTC date", "RFQs", "Quotations", "Orders"],
      ...dates.map((day) => [day, rfqs.get(day) ?? 0, quotes.get(day) ?? 0, orders.get(day) ?? 0]),
    ],
    Funnel: [["Stage", "RFQs"], ...data.funnel.map((row) => [row.label, row.count])],
    Markets: [["Country", "RFQs"], ...data.markets.map((row) => [row.label, row.count])],
    Products: [["Product", "Quantity"], ...data.demand.map((row) => [row.label, row.count])],
    Orders: [
      ["Type", "Status / Currency", "Count / Amount"],
      ...data.statuses.map((row) => ["Status", row.label, row.count]),
      ...data.amounts.map((value) => {
        const [currency, amount] = moneyCell(value);
        return ["Associated order value", currency, amount] as Cell[];
      }),
      ...data.productAmounts.map((value) => {
        const [currency, amount] = moneyCell(value);
        return ["Matched product lines", currency, amount] as Cell[];
      }),
      ...(data.financialVisible && data.filters.product
        ? [["Unmatched product orders", "", data.productIncomplete] as Cell[]]
        : []),
    ],
    Forecast: forecastRows,
  };
}

export async function xlsxReport(sheets: Record<string, Cell[][]>) {
  const workbook = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) {
    const sheet = workbook.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    rows.forEach((row, index) => {
      const cells = row.map((value, column) => {
        const dateCell =
          index > 0 &&
          typeof value === "string" &&
          /^\d{4}-\d{2}-\d{2}$/.test(value) &&
          ((name === "Trends" && column === 0) ||
            (name === "Forecast" && column === 2 && row[1] === "Forecast"));
        return dateCell
          ? new Date(value + "T00:00:00Z")
          : typeof value === "string"
            ? safeSpreadsheetText(value)
            : value;
      });
      const added = sheet.addRow(cells);
      cells.forEach((value, column) => {
        if (value instanceof Date) added.getCell(column + 1).numFmt = "yyyy-mm-dd";
      });
    });
    sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF102A43" } };
    sheet.columns.forEach((column) => {
      column.width = 24;
    });
    if (name === "Overview") sheet.getCell("B6").numFmt = "0.0%";
    if (name === "Overview" || name === "Orders")
      sheet.eachRow((row, index) => {
        if (index === 1) return;
        const label = row.getCell(1).value;
        const amountColumn = name === "Overview" ? 2 : 3;
        if (
          ["Order Value", "Associated order value", "Matched product lines"].includes(String(label))
        )
          row.getCell(amountColumn).numFmt = "0.00";
      });
  }
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

export function csvReport(sheets: Record<string, Cell[][]>) {
  return (
    "\uFEFF" +
    Object.entries(sheets)
      .flatMap(([sheet, rows]) =>
        rows.map((row) =>
          [sheet, ...row]
            .map(
              (value) =>
                `"${String(typeof value === "string" ? safeSpreadsheetText(value) : value).replaceAll('"', '""')}"`,
            )
            .join(","),
        ),
      )
      .join("\r\n")
  );
}
