import {
  CpqError,
  cpqUuid,
  cpqInteger,
  cpqCurrency,
  cpqKey,
  parseCpqRequest,
  type CpqRequest,
} from "./cpq-configuration";
import { cpqMoney, moneyString } from "./cpq-pricing";

const ZERO = BigInt(0);
// A line may be larger than the existing per-unit price parser's limit.
export function exactAmount(value: unknown): bigint {
  if (typeof value !== "string" || !/^(0|[1-9]\d{0,21})\.\d{2}$/.test(value))
    throw new CpqError("INVALID_AMOUNT");
  const [whole, fraction] = value.split(".");
  return BigInt(whole) * BigInt(100) + BigInt(fraction);
}
function requireCondition(condition: unknown, code: string): asserts condition {
  if (!condition) throw new CpqError(code);
}
function record(value: unknown): Record<string, unknown> {
  requireCondition(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      [Object.prototype, null].includes(Object.getPrototypeOf(value)),
    "INVALID_DRAFT_INPUT",
  );
  return value as Record<string, unknown>;
}
function fields(value: unknown, keys: string[]) {
  const r = record(value);
  requireCondition(
    Reflect.ownKeys(r).length === keys.length &&
      keys.every(
        (k) => Object.hasOwn(r, k) && "value" in (Object.getOwnPropertyDescriptor(r, k) ?? {}),
      ),
    "INVALID_DRAFT_INPUT",
  );
  return r;
}
export type FrozenConfiguration = CpqRequest & {
  configurationId: string;
  version: number;
  quantity: number;
  options: { key: string; units: number; label: string; groupKey: string; groupLabel: string }[];
};
export function readFrozenConfiguration(raw: unknown): FrozenConfiguration {
  const r = fields(raw, [
    "schemaVersion",
    "configurationId",
    "version",
    "quantity",
    "currency",
    "selections",
  ]);
  requireCondition(
    r.schemaVersion === 1 &&
      cpqUuid(r.configurationId) &&
      cpqInteger(r.version, 1, 2147483647) &&
      cpqInteger(r.quantity, 1, 1000000) &&
      Array.isArray(r.selections) &&
      r.selections.length <= 60,
    "INVALID_FROZEN_CONFIGURATION",
  );
  const options = r.selections.map((v) => {
    const s = fields(v, ["key", "units", "label", "groupKey", "groupLabel"]);
    requireCondition(
      cpqKey(s.key) &&
        cpqInteger(s.units, 1, 1000) &&
        typeof s.label === "string" &&
        s.label.length > 0 &&
        s.label.length <= 100 &&
        cpqKey(s.groupKey) &&
        typeof s.groupLabel === "string" &&
        s.groupLabel.length > 0 &&
        s.groupLabel.length <= 100,
      "INVALID_FROZEN_CONFIGURATION",
    );
    return {
      key: s.key,
      units: s.units,
      label: s.label,
      groupKey: s.groupKey,
      groupLabel: s.groupLabel,
    };
  });
  const request = parseCpqRequest({
    currency: r.currency,
    selections: options.map(({ key, units }) => ({ key, units })),
  });
  return {
    ...request,
    configurationId: r.configurationId,
    version: r.version,
    quantity: r.quantity,
    options,
  };
}
export type DraftTerms = {
  currency: string;
  incoterm: string | null;
  deliveryPlace: string | null;
  leadTime: string | null;
  paymentTerms: string | null;
  validUntil: Date | null;
  notes: string | null;
};
export type ConfiguredDraftInput = {
  expectedToken: string;
  terms: DraftTerms;
  manualPrices: { inquiryItemId: string; unitPrice: string | null }[];
};
function optionalText(value: unknown, max: number) {
  requireCondition(
    typeof value === "string" && value.length <= max && !value.includes("\u0000"),
    "INVALID_DRAFT_INPUT",
  );
  return value.trim() || null;
}
export function parseConfiguredDraft(raw: unknown): ConfiguredDraftInput {
  const r = fields(raw, [
    "expectedToken",
    "currency",
    "incoterm",
    "deliveryPlace",
    "leadTime",
    "paymentTerms",
    "validUntil",
    "notes",
    "manualPrices",
  ]);
  requireCondition(r.expectedToken === "NEW" || cpqUuid(r.expectedToken), "INVALID_DRAFT_INPUT");
  requireCondition(
    cpqCurrency(r.currency) &&
      typeof r.incoterm === "string" &&
      ["", "EXW", "FCA", "FOB", "CIF", "DAP"].includes(r.incoterm),
    "INVALID_DRAFT_INPUT",
  );
  requireCondition(
    typeof r.validUntil === "string" &&
      (r.validUntil === "" || /^\d{4}-\d{2}-\d{2}$/.test(r.validUntil)),
    "INVALID_DRAFT_INPUT",
  );
  const date = r.validUntil ? new Date(r.validUntil + "T00:00:00.000Z") : null;
  requireCondition(
    !date || (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === r.validUntil),
    "INVALID_DRAFT_INPUT",
  );
  requireCondition(
    Array.isArray(r.manualPrices) && r.manualPrices.length <= 10,
    "INVALID_DRAFT_INPUT",
  );
  const seen = new Set<string>();
  const manualPrices = r.manualPrices.map((v) => {
    const p = fields(v, ["inquiryItemId", "unitPrice"]);
    requireCondition(
      cpqUuid(p.inquiryItemId) && !seen.has(p.inquiryItemId.toLowerCase()),
      "INVALID_MANUAL_PRICE",
    );
    const id = p.inquiryItemId.toLowerCase();
    seen.add(id);
    requireCondition(typeof p.unitPrice === "string", "INVALID_MANUAL_PRICE");
    const unitPrice = p.unitPrice === "" ? null : moneyString(cpqMoney(p.unitPrice, true));
    return { inquiryItemId: id, unitPrice };
  });
  return {
    expectedToken: r.expectedToken,
    terms: {
      currency: r.currency,
      incoterm: r.incoterm || null,
      deliveryPlace: optionalText(r.deliveryPlace, 120),
      leadTime: optionalText(r.leadTime, 120),
      paymentTerms: optionalText(r.paymentTerms, 240),
      validUntil: date,
      notes: optionalText(r.notes, 2000),
    },
    manualPrices,
  };
}
export type ExactQuoteAmount = {
  quantity: number;
  unitPrice: string;
  merchandise: string;
  shipping: string;
  tax: string;
  total: string;
};
export function checkedAmount(value: unknown): ExactQuoteAmount {
  const r = record(value);
  requireCondition(
    cpqInteger(r.quantity, 1, 1000000) && typeof r.unitPrice === "string",
    "INVALID_AMOUNT",
  );
  const unit = cpqMoney(r.unitPrice, true),
    merchandise = exactAmount(r.merchandise),
    shipping = exactAmount(r.shipping),
    tax = exactAmount(r.tax),
    total = exactAmount(r.total);
  requireCondition(
    merchandise === unit * BigInt(r.quantity) && total === merchandise + shipping + tax,
    "AMOUNT_MISMATCH",
  );
  return {
    quantity: r.quantity,
    unitPrice: moneyString(unit),
    merchandise: moneyString(merchandise),
    shipping: moneyString(shipping),
    tax: moneyString(tax),
    total: moneyString(total),
  };
}
export function manualAmount(quantity: number, unitPrice: string): ExactQuoteAmount {
  requireCondition(cpqInteger(quantity, 1, 1000000), "INVALID_AMOUNT");
  const unit = cpqMoney(unitPrice, true),
    merchandise = moneyString(unit * BigInt(quantity));
  return {
    quantity,
    unitPrice: moneyString(unit),
    merchandise,
    shipping: "0.00",
    tax: "0.00",
    total: merchandise,
  };
}
export function quoteAmounts(lines: readonly (ExactQuoteAmount | null)[]) {
  if (!lines.length || lines.some((l) => l === null)) return null;
  let merchandise = ZERO,
    shipping = ZERO,
    tax = ZERO,
    total = ZERO;
  for (const raw of lines) {
    const l = checkedAmount(raw);
    merchandise += exactAmount(l.merchandise);
    shipping += exactAmount(l.shipping);
    tax += exactAmount(l.tax);
    total += exactAmount(l.total);
  }
  return {
    merchandise: moneyString(merchandise),
    shipping: moneyString(shipping),
    tax: moneyString(tax),
    total: moneyString(total),
  };
}
// The legacy quote validity date is inclusive in UTC. Price windows are exclusive.
export function assertQuoteValidity(date: Date | null, priceExpiry: string | null, now: Date) {
  if (date === null) return;
  requireCondition(
    Number.isFinite(date.getTime()) &&
      Number.isFinite(now.getTime()) &&
      date.toISOString().slice(0, 10) >= now.toISOString().slice(0, 10),
    "INVALID_VALIDITY_DATE",
  );
  if (priceExpiry !== null) {
    const expiry = Date.parse(priceExpiry);
    requireCondition(
      Number.isFinite(expiry) && date.getTime() + 86400000 <= expiry,
      "PRICE_WINDOW_TOO_SHORT",
    );
  }
}
