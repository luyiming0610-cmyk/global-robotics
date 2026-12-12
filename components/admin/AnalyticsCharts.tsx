import { LocalizedElement as FinalUiElement } from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { Label, T } from "@/components/i18n/LanguageProvider";

type Row = { label: string; count: number };

export function AnalyticsPanel({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6"><h2 className="text-lg font-bold text-[#102A43]"><Label value={title} /></h2><div className="mt-6">{children}</div></section>;
}

export function Trend({ rows, start, end }: { rows: Row[]; start: string; end: string }) {
  if (!rows.length) return <p className="py-20 text-center text-sm text-slate-500"><T k="No data for this period." /></p>;
  const first = Date.parse(start + "T00:00:00Z");
  const last = Date.parse(end + "T00:00:00Z");
  const values = new Map(rows.map(row => [Date.parse(row.label + "T00:00:00Z"), row.count]));
  const points = new Set([first, last]);
  for (const timestamp of values.keys()) {
    points.add(timestamp);
    if (timestamp - 86400000 >= first) points.add(timestamp - 86400000);
    if (timestamp + 86400000 <= last) points.add(timestamp + 86400000);
  }
  const series = [...points].sort((a, b) => a - b).map(timestamp => ({ timestamp, count: values.get(timestamp) ?? 0 }));
  const max = Math.max(1, ...rows.map(row => row.count));
  const x = (timestamp: number) => 36 + (timestamp - first) * 520 / Math.max(1, last - first);
  const y = (n: number) => 170 - n * 135 / max;
  return <FinalUiElement as="svg" i18nFields={["aria-label"]} viewBox="0 0 580 210" className="h-56 w-full" role="img" aria-label="Daily trend">
    {[0, 0.5, 1].map(v => <g key={v}><line x1="36" x2="556" y1={y(v * max)} y2={y(v * max)} stroke="#e2e8f0" /><text x="28" y={y(v * max) + 4} textAnchor="end" fontSize="11" fill="#64748b">{(v * max).toFixed(v === 0.5 && max % 2 ? 1 : 0)}</text></g>)}
    <polyline fill="none" stroke="#2563eb" strokeWidth="3" points={series.map(row => `${x(row.timestamp)},${y(row.count)}`).join(" ")} />
    {rows.map(row => <circle key={row.label} cx={x(Date.parse(row.label + "T00:00:00Z"))} cy={y(row.count)} r="5" fill="#2563eb" tabIndex={0}><title>{`${row.label}: ${row.count}`}</title></circle>)}
    <text x="36" y="200" fontSize="11" fill="#64748b">{start}</text><text x="556" y="200" textAnchor="end" fontSize="11" fill="#64748b">{end}</text>
  </FinalUiElement>;
}

export function Bars({ rows }: { rows: Row[] }) {
  if (!rows.length || rows.every(row => row.count === 0)) return <p className="py-20 text-center text-sm text-slate-500"><T k="No data for this period." /></p>;
  const max = Math.max(1, ...rows.map(row => row.count));
  return <div className="space-y-4">{rows.map(row => <div key={row.label} tabIndex={0} title={`${row.label}: ${row.count.toLocaleString("en-US")}`}><div className="mb-1 flex justify-between gap-4 text-sm"><span className="min-w-0 truncate font-medium text-slate-700"><Label value={row.label} /></span><span className="shrink-0 text-slate-600">{row.count.toLocaleString("en-US")}</span></div><div className="h-2.5 rounded-full bg-slate-100"><div className="h-full rounded-full bg-blue-600" style={{ width: `${row.count / max * 100}%` }} /></div></div>)}</div>;
}

export function Donut({ rows }: { rows: Row[] }) {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  if (!total) return <p className="py-20 text-center text-sm text-slate-500"><T k="No data for this period." /></p>;
  const colors = ["#2563eb", "#0f766e", "#7c3aed", "#94a3b8"];
  const slices = rows.map((row, index) => {
    const start = rows.slice(0, index).reduce((sum, item) => sum + item.count, 0) / total * 100;
    const end = start + row.count / total * 100;
    return `${colors[index % colors.length]} ${start}% ${end}%`;
  });
  return <div className="flex flex-wrap items-center justify-center gap-8"><div role="img" aria-label={`Order status, ${total} orders`} className="grid h-44 w-44 shrink-0 place-items-center rounded-full" style={{ background: `conic-gradient(${slices.join(",")})` }}><div className="grid h-28 w-28 place-items-center rounded-full bg-white text-2xl font-bold text-[#102A43]">{total}</div></div><ul className="min-w-0 space-y-3">{rows.map((row, index) => <li key={row.label} tabIndex={0} title={`${row.label}: ${row.count}`} className="flex items-center gap-3 text-sm text-slate-700"><span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: colors[index % colors.length] }} /><span><Label value={row.label.replaceAll("_", " ")} /></span><span className="font-semibold">{row.count}</span></li>)}</ul></div>;
}

export function ForecastChart({ history, forecast }: { history: Row[]; forecast: number[] }) {
  const previous = history.slice(-30);
  const all = [...previous.map(row => row.count), ...forecast];
  const max = Math.max(1, ...all);
  const x = (index: number) => 30 + index * 520 / Math.max(1, all.length - 1);
  const y = (value: number) => 155 - value * 125 / max;
  const line = (values: number[], offset = 0) => values.map((value, index) => `${x(index + offset)},${y(value)}`).join(" ");
  return <div><div className="mb-3 flex gap-5 text-xs font-semibold text-slate-600"><span><AdminUiText k={"● History"} /></span><span className="text-blue-700"><AdminUiText k={"╌ Forecast"} /></span></div><FinalUiElement as="svg" i18nFields={["aria-label"]} viewBox="0 0 580 185" className="h-44 w-full" role="img" aria-label="History and forecast">
    <line x1="30" x2="550" y1="155" y2="155" stroke="#cbd5e1" />
    <polyline fill="none" stroke="#0f766e" strokeWidth="3" points={line(previous.map(row => row.count))} />
    <polyline fill="none" stroke="#2563eb" strokeWidth="3" strokeDasharray="7 5" points={line([previous.at(-1)?.count ?? 0, ...forecast], previous.length - 1)} />
    {forecast.map((value, i) => <circle key={i} cx={x(previous.length + i)} cy={y(value)} r="4" fill="#2563eb"><title>{`Day ${i + 1}: ${value.toFixed(1)}`}</title></circle>)}
  </FinalUiElement></div>;
}
