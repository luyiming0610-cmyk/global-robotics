
import { LocalizedElement as FinalUiElement } from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";

type TrendPoint = {
  label: string;
  inquiries: number;
  quotations: number;
};

type Props = {
  data: TrendPoint[];
  forecast?: number[];
};

export default function AnalyticsTrendChart({
  data,
  forecast = [],
}: Props) {
  const width = 960;
  const height = 300;

  const left = 50;
  const right = 30;
  const top = 25;
  const bottom = 45;

  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;

  const totalPoints = data.length + forecast.length;

  const maximum = Math.max(
    1,
    ...data.map((item) => item.inquiries),
    ...data.map((item) => item.quotations),
    ...forecast
  );

  const maxY = Math.max(1, Math.ceil(maximum));

  const x = (index: number) =>
    left +
    (index / Math.max(1, totalPoints - 1)) *
      plotWidth;

  const y = (value: number) =>
    top + plotHeight -
    (value / maxY) * plotHeight;

  const line = (
    values: number[],
    startIndex = 0
  ) =>
    values
      .map((value, index) =>
        `${x(index + startIndex)},${y(value)}`
      )
      .join(" ");

  const inquiryValues = data.map(
    (item) => item.inquiries
  );

  const quotationValues = data.map(
    (item) => item.quotations
  );

  const forecastValues =
    data.length > 0 && forecast.length > 0
      ? [
          inquiryValues[inquiryValues.length - 1],
          ...forecast,
        ]
      : [];

  const labelStep = Math.max(
    1,
    Math.ceil(data.length / 6)
  );

  if (data.length === 0) {
    return (
      <div className="rounded-xl bg-slate-50 p-8 text-center text-sm text-slate-500"><AdminUiText k={"No historical data available."} /></div>
    );
  }

  return (
    <div className="w-full">
      <div className="mb-5 flex flex-wrap gap-5 text-xs font-semibold text-slate-600">
        <span className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-full bg-blue-600" /><AdminUiText k={"RFQ Inquiries"} /></span>

        <span className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-full bg-emerald-500" /><AdminUiText k={"Quotation Versions"} /></span>

        {forecast.length > 0 && (
          <span className="flex items-center gap-2">
            <span className="h-1 w-5 border-t-2 border-dashed border-amber-500" /><AdminUiText k={"Experimental Forecast"} /></span>
        )}
      </div>

      <div className="overflow-x-auto">
        <FinalUiElement as="svg" i18nFields={["aria-label"]}
          viewBox={`0 0 ${width} ${height}`}
          className="min-w-[520px] w-full"
          role="img"
          aria-label="Historical RFQ inquiries and quotation versions over time"
        >
          <title>
            Business activity trend chart
          </title>

          <desc><AdminUiText k={"Blue line represents daily RFQ inquiries. Green line represents quotation revisions. Dashed amber line, when present, represents an experimental inquiry forecast."} /></desc>

          {forecast.length > 0 && (
            <rect
              x={x(data.length - 1)}
              y={top}
              width={
                width -
                right -
                x(data.length - 1)
              }
              height={plotHeight}
              fill="#FFFBEB"
            />
          )}

          {Array.from({ length: 5 }, (_, index) => {
            const value = (maxY * index) / 4;
            const yy = y(value);

            return (
              <g key={index}>
                <line
                  x1={left}
                  y1={yy}
                  x2={width - right}
                  y2={yy}
                  stroke="#E2E8F0"
                  strokeDasharray="4 5"
                />

                <text
                  x={left - 12}
                  y={yy + 4}
                  textAnchor="end"
                  fontSize="12"
                  fill="#64748B"
                >
                  {Number.isInteger(value)
                    ? value
                    : value.toFixed(1)}
                </text>
              </g>
            );
          })}

          {data.map((point, index) => {
            if (
              index % labelStep !== 0 &&
              index !== data.length - 1
            ) {
              return null;
            }

            return (
              <text
                key={`${point.label}-${index}`}
                x={x(index)}
                y={height - 15}
                textAnchor="middle"
                fontSize="11"
                fill="#64748B"
              >
                {point.label}
              </text>
            );
          })}

          <polyline
            fill="none"
            stroke="#2563EB"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={line(inquiryValues)}
          />

          <polyline
            fill="none"
            stroke="#10B981"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={line(quotationValues)}
          />

          {data.length === 1 && (
            <>
              <circle
                cx={x(0)}
                cy={y(inquiryValues[0])}
                r="4"
                fill="#2563EB"
              />
              <circle
                cx={x(0)}
                cy={y(quotationValues[0])}
                r="4"
                fill="#10B981"
              />
            </>
          )}

          {forecastValues.length > 1 && (
            <>
              <line
                x1={x(data.length - 1)}
                y1={top}
                x2={x(data.length - 1)}
                y2={top + plotHeight}
                stroke="#F59E0B"
                strokeDasharray="4 4"
              />

              <polyline
                fill="none"
                stroke="#D97706"
                strokeWidth="3"
                strokeDasharray="8 6"
                strokeLinecap="round"
                points={line(
                  forecastValues,
                  data.length - 1
                )}
              />
            </>
          )}
        </FinalUiElement>
      </div>
    </div>
  );
}
