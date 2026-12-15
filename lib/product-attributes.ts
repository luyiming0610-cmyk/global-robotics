import { Prisma } from "@/generated/prisma/client";
const units: Record<string, { dimension: string; factor: string }> = {
  "": { dimension: "none", factor: "1" },
  mm: { dimension: "length", factor: "1" },
  cm: { dimension: "length", factor: "10" },
  m: { dimension: "length", factor: "1000" },
  in: { dimension: "length", factor: "25.4" },
  kg: { dimension: "mass", factor: "1" },
  g: { dimension: "mass", factor: "0.001" },
  lb: { dimension: "mass", factor: "0.45359237" },
  s: { dimension: "time", factor: "1" },
  ms: { dimension: "time", factor: "0.001" },
};
export const attributeUnits = Object.keys(units);
export function compatibleUnits(standard: string, allowed: string[]) {
  return (
    !!units[standard] &&
    allowed.length > 0 &&
    allowed.length <= 10 &&
    new Set(allowed).size === allowed.length &&
    allowed.includes(standard) &&
    allowed.every((unit) => units[unit]?.dimension === units[standard].dimension)
  );
}
export function normalizeAttributeNumber(
  raw: string,
  unit: string,
  standard: string,
  allowed: string[],
): string | null {
  if (
    !/^-?\d{1,10}(?:\.\d{1,6})?$/.test(raw) ||
    !compatibleUnits(standard, allowed) ||
    !allowed.includes(unit)
  )
    return null;
  try {
    const value = new Prisma.Decimal(raw).mul(units[unit].factor).div(units[standard].factor);
    if (value.abs().gt("1000000000") || value.decimalPlaces() > 6) return null;
    return value.toFixed();
  } catch {
    return null;
  }
}
