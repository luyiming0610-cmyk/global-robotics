import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import ExcelJS from "exceljs-community";

const require = createRequire(import.meta.url);
process.env.DATABASE_URL = "postgresql://fixture@127.0.0.1:1/offline";
const { forecastSeries } = require("../lib/forecast.ts");
const { csvReport, safeSpreadsheetText, xlsxReport, reportSheets } = require("../lib/analytics-report.ts");

test("rolling forecast requires completed sample and avoids overfitting a constant series", () => {
  assert.equal(forecastSeries(Array(59).fill(1), 7), null);
  assert.equal(forecastSeries([...Array(100).fill(0), ...Array(9).fill(1)], 7), null);
  for (const horizon of [7, 14, 30]) {
    const result = forecastSeries(Array(120).fill(4), horizon);
    assert.equal(result.model, "Naive Baseline");
    assert.equal(result.mae, 0);
    assert.equal(result.rmse, 0);
    assert.equal(result.values.length, horizon);
    assert.ok(result.values.every(value => value === 4));
    assert.equal(result.scores.length, 4);
  }
});

test("rolling forecast selects models without negative outputs and rejects invalid data", () => {
  const result = forecastSeries(Array.from({ length: 120 }, (_, i) => i + 1), 14);
  assert.equal(result.model, "Linear Regression");
  assert.ok(result.mae < 0.0001);
  assert.ok(result.values.every(value => value >= 0));
  assert.throws(() => forecastSeries([NaN], 7), /Invalid forecast/);
});

test("baseline backtest uses the same three 14-day rolling windows", () => {
  const series = Array.from({ length: 100 }, (_, i) => 1 + i % 9);
  const result = forecastSeries(series, 14);
  const errors = [];
  for (const fold of [2, 1, 0]) {
    const origin = series.length - 14 - fold * 7;
    for (const actual of series.slice(origin, origin + 14)) errors.push(series[origin - 1] - actual);
  }
  const expectedMAE = errors.reduce((sum, value) => sum + Math.abs(value), 0) / errors.length;
  const expectedRMSE = Math.sqrt(errors.reduce((sum, value) => sum + value * value, 0) / errors.length);
  const baseline = result.scores.find(score => score.model === "Naive Baseline");
  assert.equal(baseline.mae, expectedMAE);
  assert.equal(baseline.rmse, expectedRMSE);
});

test("CSV and XLSX reports retain typed values and neutralize formulas", async () => {
  assert.equal(safeSpreadsheetText("  =1+1"), "'  =1+1");
  const sheets = { Overview: [["Label", "Value"], ["=HYPERLINK(1)", 12], ["Normal", 1.25]], Trends: [["Date", "Count"], ["2026-01-01", 2]] };
  const csv = csvReport(sheets);
  assert.ok(csv.includes("'=HYPERLINK(1)"));
  const bytes = await xlsxReport(sheets);
  assert.equal(Buffer.from(bytes).subarray(0, 2).toString(), "PK");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(bytes));
  const sheet = workbook.getWorksheet("Overview");
  assert.equal(sheet.getCell("A2").value, "'=HYPERLINK(1)");
  assert.equal(sheet.getCell("B2").value, 12);
  assert.equal(sheet.views[0].ySplit, 1);
  assert.ok(workbook.getWorksheet("Trends").getCell("A2").value instanceof Date);
});

test("report uses no conversion percentage when its RFQ cohort is empty", () => {
  const data = { rfqDays: [], quoteDays: [], orderDays: [], rfqs: 0, quotations: 0, pending: 0, orders: 0, funnel: [{}, {}, {}, { count: 0 }], published: 0, markets: [], demand: [], statuses: [], amounts: [], productAmounts: [], productIncomplete: 0, incomplete: 0, filters: { start: new Date("2025-01-01T00:00:00Z"), end: new Date("2025-01-02T00:00:00Z"), country: "", product: "" } };
  const forecast = { rfq: { result: null, history: [] }, order: { result: null, history: [] } };
  assert.equal(reportSheets(data, forecast).Overview[5][1], "N/A");
});
