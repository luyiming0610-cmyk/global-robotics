export type ForecastModel =
  | "Naive Baseline"
  | "Moving Average"
  | "Simple Exponential Smoothing"
  | "Linear Regression";
export type ModelScore = { model: ForecastModel; mae: number; rmse: number };
const models: ForecastModel[] = [
  "Naive Baseline",
  "Moving Average",
  "Simple Exponential Smoothing",
  "Linear Regression",
];

function predict(model: ForecastModel, series: number[], horizon: number): number[] {
  const last = series.at(-1) ?? 0;
  if (model === "Naive Baseline") return Array(horizon).fill(last);
  if (model === "Moving Average") {
    const values = series.slice(-7);
    return Array(horizon).fill(values.reduce((a, b) => a + b, 0) / values.length);
  }
  if (model === "Simple Exponential Smoothing") {
    const value = series
      .slice(1)
      .reduce((previous, current) => 0.3 * current + 0.7 * previous, series[0]);
    return Array(horizon).fill(value);
  }
  const meanX = (series.length - 1) / 2;
  const meanY = series.reduce((a, b) => a + b, 0) / series.length;
  const denominator = series.reduce((sum, _, i) => sum + (i - meanX) ** 2, 0);
  const slope = denominator
    ? series.reduce((sum, value, i) => sum + (i - meanX) * (value - meanY), 0) / denominator
    : 0;
  return Array.from({ length: horizon }, (_, i) =>
    Math.max(0, meanY + slope * (series.length + i - meanX)),
  );
}

export function forecastSeries(series: number[], horizon: 7 | 14 | 30) {
  if (series.some((n) => !Number.isFinite(n) || n < 0)) throw new Error("Invalid forecast series");
  const folds = 3;
  const minimumTraining = 28;
  if (
    series.length < Math.max(60, minimumTraining + horizon + (folds - 1) * 7) ||
    series.filter((n) => n > 0).length < 10
  )
    return null;
  const scores = models.map((model) => {
    const errors: number[] = [];
    for (let fold = folds - 1; fold >= 0; fold--) {
      const origin = series.length - horizon - fold * 7;
      const expected = series.slice(origin, origin + horizon);
      const predictions = predict(model, series.slice(0, origin), horizon);
      errors.push(...expected.map((value, i) => predictions[i] - value));
    }
    return {
      model,
      mae: errors.reduce((sum, value) => sum + Math.abs(value), 0) / errors.length,
      rmse: Math.sqrt(errors.reduce((sum, value) => sum + value ** 2, 0) / errors.length),
    };
  });
  const selected = [...scores].sort((a, b) => a.mae - b.mae || a.rmse - b.rmse)[0];
  const baseline = scores[0];
  const winner = selected.mae < baseline.mae ? selected : baseline;
  const values = predict(winner.model, series, horizon).map((n) => Math.max(0, n));
  return { ...winner, scores, values, total: values.reduce((a, b) => a + b, 0) };
}
