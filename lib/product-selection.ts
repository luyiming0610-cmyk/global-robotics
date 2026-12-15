export type SelectionCriteria = {
  payloadKg?: number;
  reachMm?: number;
  repeatabilityMm?: number;
  application?: string;
  attributes?: SelectionAttribute[];
};
export type SelectionAttribute = {
  id: string;
  category?: string;
  kind: "NUMBER" | "TEXT" | "ENUM" | "BOOLEAN";
  min?: number;
  max?: number;
  value?: string;
};
export type SelectionProduct = {
  id: string;
  name: string;
  modelCode: string;
  slug: string;
  category: string;
  specifications: unknown;
  technicalAttributes: unknown;
  applications: unknown;
  metrics?: readonly { key: string; value: { toString(): string } }[];
  attributeValues?: readonly {
    attributeId: string;
    numberValue: { toString(): string } | null;
    textValue: string | null;
    boolValue: boolean | null;
  }[];
};
export type SelectionResult = { product: SelectionProduct; score: number; reasons: string[] };

const definitions = {
  payloadKg: {
    labels: /^(payload|rated payload|maximum payload|load capacity)$/i,
    units: { kg: 1, g: 0.001, lb: 0.45359237, lbs: 0.45359237 },
  },
  reachMm: {
    labels: /^(reach|working reach|maximum reach)$/i,
    units: { mm: 1, cm: 10, m: 1000, in: 25.4, inch: 25.4 },
  },
  repeatabilityMm: {
    labels: /^(repeatability|position repeatability)$/i,
    units: { mm: 1, cm: 10, m: 1000, in: 25.4, inch: 25.4 },
  },
} as const;

export type ProductMetric = keyof typeof definitions;
export const SELECTION_METRIC_UNITS: Record<ProductMetric, readonly string[]> = {
  payloadKg: ["kg", "g", "lb"],
  reachMm: ["mm", "cm", "m", "in"],
  repeatabilityMm: ["mm", "cm", "m", "in"],
};

export function convertMetricInput(
  raw: string,
  unit: string,
  metric: ProductMetric,
): number | null {
  if (!/^\d+(?:\.\d+)?$/.test(raw.trim())) return null;
  const factor = (definitions[metric].units as Record<string, number>)[unit.trim().toLowerCase()];
  if (!factor) return null;
  const value = Number(raw.trim()) * factor;
  if (!Number.isFinite(value) || value <= 0 || value > 1_000_000_000) return null;
  return value;
}

export function metricForLabel(label: string): ProductMetric | null {
  return (
    (Object.keys(definitions) as ProductMetric[]).find((key) =>
      definitions[key].labels.test(label.trim()),
    ) ?? null
  );
}

export function readProductMetric(
  product: Pick<SelectionProduct, "specifications" | "technicalAttributes" | "metrics">,
  key: ProductMetric,
): number | null {
  const explicit = product.metrics?.filter((metric) => metric.key === key) ?? [];
  if (explicit.length) {
    const value = Number(explicit[0].value.toString());
    return explicit.length === 1 && Number.isFinite(value) && value > 0 ? value : null;
  }
  const definition = definitions[key];
  const items = [product.specifications, product.technicalAttributes].flatMap((value) =>
    Array.isArray(value) ? value : [],
  );
  const values: number[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const label =
      typeof record.label === "string"
        ? record.label
        : typeof record.name === "string"
          ? record.name
          : "";
    if (!definition.labels.test(label.trim())) continue;
    const raw =
      typeof record.value === "number" || typeof record.value === "string"
        ? String(record.value).trim()
        : "";
    const parsed = raw.match(/^(?:±\s*)?(\d+(?:\.\d+)?)\s*([a-zA-Z]+)?$/);
    if (!parsed) return null;
    const unit = (
      typeof record.unit === "string" && record.unit.trim() ? record.unit.trim() : (parsed[2] ?? "")
    ).toLowerCase();
    const factor = (definition.units as Record<string, number>)[unit];
    if (
      !factor ||
      (parsed[2] &&
        typeof record.unit === "string" &&
        record.unit.trim() &&
        parsed[2].toLowerCase() !== unit)
    )
      return null;
    const value = Number(parsed[1]) * factor;
    if (!Number.isFinite(value) || value <= 0) return null;
    values.push(value);
  }
  return values.length && values.every((value) => Math.abs(value - values[0]) < 1e-9)
    ? values[0]
    : null;
}

export function selectProduct(
  product: SelectionProduct,
  criteria: SelectionCriteria,
): SelectionResult | null {
  const reasons: string[] = [];
  let score = 0;
  for (const key of ["payloadKg", "reachMm", "repeatabilityMm"] as const) {
    const required = criteria[key];
    if (required === undefined) continue;
    if (!Number.isFinite(required) || required <= 0) return null;
    const actual = readProductMetric(product, key);
    if (actual === null || (key === "repeatabilityMm" ? actual > required : actual < required))
      return null;
    const label = key === "payloadKg" ? "Payload" : key === "reachMm" ? "Reach" : "Repeatability";
    reasons.push(`${label}: ${Number(actual.toPrecision(8))} ${key === "payloadKg" ? "kg" : "mm"}`);
    const closeness = key === "repeatabilityMm" ? 1 - actual / required : required / actual;
    score += 20 + Math.round(Math.min(1, closeness) * 5);
  }
  for (const condition of criteria.attributes ?? []) {
    if (condition.category && condition.category !== product.category) continue;
    const matches =
      product.attributeValues?.filter((item) => item.attributeId === condition.id) ?? [];
    if (matches.length !== 1) return null;
    const value = matches[0];
    if (condition.kind === "NUMBER") {
      if (value.numberValue === null) return null;
      const number = Number(value.numberValue.toString());
      if (
        !Number.isFinite(number) ||
        (condition.min !== undefined && number < condition.min) ||
        (condition.max !== undefined && number > condition.max)
      )
        return null;
    } else if (condition.kind === "BOOLEAN") {
      if (value.boolValue === null || String(value.boolValue) !== condition.value) return null;
    } else if (
      value.textValue === null ||
      !condition.value ||
      value.textValue.toLowerCase() !== condition.value.toLowerCase()
    )
      return null;
    reasons.push(`Matched attribute`);
    score += 20;
  }
  if (criteria.application) {
    const applications = Array.isArray(product.applications)
      ? product.applications.filter((item): item is string => typeof item === "string")
      : [];
    const match = applications.find((value) =>
      value.toLowerCase().includes(criteria.application!.toLowerCase()),
    );
    if (!match) return null;
    reasons.push(`Application: ${match}`);
    score += 25;
  }
  return reasons.length ? { product, score, reasons } : null;
}
