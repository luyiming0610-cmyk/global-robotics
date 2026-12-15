import {
  CpqError,
  cpqUuid,
  cpqCurrency,
  cpqInteger,
  cpqKey,
  inspectCpqDefinition,
  parseCpqRequest,
  type CpqDefinition,
  type CpqSelection,
} from "./cpq-configuration";
import { cpqMoney, type CpqPolicy } from "./cpq-pricing";
export const sections = [
  "configurations",
  "rules",
  "price-books",
  "customer-agreements",
  "pricing-policies",
  "preview",
  "audit",
] as const;
export type CpqSection = (typeof sections)[number];
export function requireValue(condition: unknown): asserts condition {
  if (!condition) throw new CpqError("INVALID_INPUT");
}
export function object(value: unknown, keys: string[]): Record<string, unknown> {
  requireValue(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      [Object.prototype, null].includes(Object.getPrototypeOf(value)),
  );
  const r = value as Record<string, unknown>;
  requireValue(
    Reflect.ownKeys(r).length === keys.length &&
      keys.every(
        (k) => Object.hasOwn(r, k) && "value" in (Object.getOwnPropertyDescriptor(r, k) ?? {}),
      ),
  );
  return r;
}
export function text(value: unknown, max = 100): string {
  requireValue(
    typeof value === "string" &&
      value.trim().length > 0 &&
      value.length <= max &&
      !/[\u0000-\u001f\u007f|]/.test(value),
  );
  return value.trim();
}
export function uuid(value: unknown): string {
  requireValue(cpqUuid(value));
  return value.toLowerCase();
}
export function integer(value: unknown, lo: number, hi: number): number {
  requireValue(cpqInteger(value, lo, hi));
  return value;
}
export function money(value: unknown, positive = false): string {
  cpqMoney(value, positive);
  return value as string;
}
export function currency(value: unknown) {
  requireValue(cpqCurrency(value));
  return value;
}
export function boolean(value: unknown): boolean {
  requireValue(typeof value === "boolean");
  return value;
}
export function instant(value: unknown): Date {
  requireValue(
    typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value),
  );
  const d = new Date(value);
  requireValue(Number.isFinite(d.getTime()) && d.toISOString().slice(0, 19) === value.slice(0, 19));
  return d;
}
export function windowInput(from: unknown, until: unknown) {
  const effectiveFrom = instant(from),
    effectiveUntil = until === null ? null : instant(until);
  requireValue(!effectiveUntil || effectiveUntil > effectiveFrom);
  return { effectiveFrom, effectiveUntil };
}
export function overlaps(
  a: { effectiveFrom: Date; effectiveUntil: Date | null },
  b: { effectiveFrom: Date; effectiveUntil: Date | null },
): boolean {
  return (
    (!a.effectiveUntil || b.effectiveFrom < a.effectiveUntil) &&
    (!b.effectiveUntil || a.effectiveFrom < b.effectiveUntil)
  );
}
function array(value: unknown, max: number) {
  requireValue(Array.isArray(value) && value.length <= max);
  return value as unknown[];
}
function key(value: unknown) {
  requireValue(cpqKey(value));
  return value;
}
export function definitionInput(raw: unknown, id: string, version: number): CpqDefinition {
  const r = object(raw, ["minQuantity", "maxQuantity", "groups", "options", "rules"]);
  const groups = array(r.groups, 30).map((x) => {
    const a = object(x, ["key", "label", "minSelections", "maxSelections"]);
    return {
      key: key(a.key),
      label: text(a.label),
      minSelections: integer(a.minSelections, 0, 30),
      maxSelections: integer(a.maxSelections, 0, 30),
    };
  });
  const options = array(r.options, 120).map((x) => {
    const a = object(x, ["key", "groupKey", "label", "minUnits", "maxUnits"]);
    return {
      key: key(a.key),
      groupKey: key(a.groupKey),
      label: text(a.label),
      minUnits: integer(a.minUnits, 1, 1000),
      maxUnits: integer(a.maxUnits, 1, 1000),
    };
  });
  const rules = array(r.rules, 300).map((x) => {
    const a = object(x, ["kind", "sourceKey", "targetKey"]);
    requireValue(a.kind === "REQUIRES" || a.kind === "EXCLUDES");
    let sourceKey = key(a.sourceKey),
      targetKey = key(a.targetKey);
    if (a.kind === "EXCLUDES" && sourceKey > targetKey)
      [sourceKey, targetKey] = [targetKey, sourceKey];
    return { kind: a.kind, sourceKey, targetKey };
  });
  const def = {
    id,
    version,
    minQuantity: integer(r.minQuantity, 1, 1000000),
    maxQuantity: integer(r.maxQuantity, 1, 1000000),
    groups,
    options,
    rules,
  };
  const issues = inspectCpqDefinition(def);
  if (issues.length) throw new CpqError("INVALID_CONFIGURATION", issues);
  return def;
}
export function policyInput(raw: unknown): CpqPolicy {
  const p = object(raw, [
    "productDiscountBps",
    "taxBps",
    "shippingFlat",
    "shippingPerUnit",
    "shippingTaxable",
  ]);
  return {
    productDiscountBps: integer(p.productDiscountBps, 0, 9999),
    taxBps: integer(p.taxBps, 0, 10000),
    shippingFlat: money(p.shippingFlat),
    shippingPerUnit: money(p.shippingPerUnit),
    shippingTaxable: boolean(p.shippingTaxable),
  };
}
export function bookInput(raw: unknown) {
  const r = object(raw, [
    "configurationId",
    "currency",
    "isPublic",
    "basePrice",
    "effectiveFrom",
    "effectiveUntil",
    "optionPrices",
    "tiers",
    "policy",
  ]);
  const optionPrices = array(r.optionPrices, 120).map((x) => {
    const a = object(x, ["key", "unitPrice"]);
    return { optionKey: key(a.key), unitPrice: money(a.unitPrice) };
  });
  const tiers = array(r.tiers, 100).map((x) => {
    const a = object(x, ["minQuantity", "unitPrice"]);
    return { minQuantity: integer(a.minQuantity, 2, 1000000), unitPrice: money(a.unitPrice, true) };
  });
  requireValue(
    new Set(optionPrices.map((x) => x.optionKey)).size === optionPrices.length &&
      new Set(tiers.map((x) => x.minQuantity)).size === tiers.length,
  );
  return {
    configurationId: uuid(r.configurationId),
    currency: currency(r.currency),
    isPublic: boolean(r.isPublic),
    basePrice: money(r.basePrice, true),
    ...windowInput(r.effectiveFrom, r.effectiveUntil),
    optionPrices,
    tiers,
    policy: policyInput(r.policy),
  };
}
export function agreementInput(raw: unknown) {
  const r = object(raw, [
    "bookId",
    "companyId",
    "basePrice",
    "discountBps",
    "effectiveFrom",
    "effectiveUntil",
  ]);
  requireValue(r.basePrice !== null || r.discountBps !== null);
  return {
    bookId: uuid(r.bookId),
    companyId: uuid(r.companyId),
    basePrice: r.basePrice === null ? null : money(r.basePrice, true),
    discountBps: r.discountBps === null ? null : integer(r.discountBps, 0, 9999),
    ...windowInput(r.effectiveFrom, r.effectiveUntil),
  };
}
export type RequestedConfiguration = {
  configurationId: string;
  selections: CpqSelection[];
  currency: "USD" | "EUR" | "GBP" | "CNY";
};
export function parseRequestedConfiguration(raw: unknown): RequestedConfiguration {
  const r = object(raw, ["configurationId", "selections", "currency"]);
  return {
    configurationId: uuid(r.configurationId),
    ...parseCpqRequest({ currency: r.currency, selections: r.selections }),
  };
}
