import {
  CpqError,
  cpqInteger,
  cpqUuid,
  cpqCurrency,
  CPQ_LIMITS,
  parseCpqRequest,
  validateCpqConfiguration,
  type CpqDefinition,
  type CpqCurrency,
} from "./cpq-configuration";
import { priceToCents } from "./quotation-review";

const ZERO = BigInt(0),
  HUNDRED = BigInt(100),
  BPS = BigInt(10000),
  MAX_UNIT = BigInt("9999999999");
export type CpqProduct = {
  id: string;
  modelCode: string;
  name: string;
  category: string;
  metrics: { key: string; value: string }[];
  attributes: {
    key: string;
    label: string;
    unit: string;
    numberValue: string | null;
    textValue: string | null;
    boolValue: boolean | null;
  }[];
};
export type CpqWindow = { status: string; effectiveFrom: string; effectiveUntil: string | null };
export type CpqAgreement = CpqWindow & {
  id: string;
  companyId: string;
  version: number;
  basePrice: string | null;
  discountBps: number | null;
};
export type CpqPolicy = {
  productDiscountBps: number;
  taxBps: number;
  shippingFlat: string;
  shippingPerUnit: string;
  shippingTaxable: boolean;
};
export type CpqBook = CpqWindow & {
  id: string;
  configurationId: string;
  version: number;
  currency: string;
  basePrice: string;
  optionPrices: { key: string; unitPrice: string }[];
  tiers: { minQuantity: number; unitPrice: string }[];
  agreements: CpqAgreement[];
  policy: CpqPolicy | null;
};
export type CpqPriceContext = {
  product: CpqProduct;
  definition: CpqDefinition;
  books: CpqBook[];
  companyId: string;
  quantity: number;
  calculatedAt: string;
};
export function cpqMoney(value: unknown, positive = false): bigint {
  if (typeof value !== "string" || !/^(0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(value))
    throw new CpqError("INVALID_MONEY");
  const cents = priceToCents(value);
  if (cents === null || cents > MAX_UNIT || (positive && cents <= ZERO))
    throw new CpqError("INVALID_MONEY");
  return cents;
}
export function moneyString(cents: bigint): string {
  if (cents < ZERO) throw new CpqError("INVALID_MONEY");
  return `${cents / HUNDRED}.${(cents % HUNDRED).toString().padStart(2, "0")}`;
}
function roundBps(cents: bigint, bps: number): bigint {
  if (!cpqInteger(bps, 0, 10000) || cents < ZERO) throw new CpqError("INVALID_RATE");
  return (cents * BigInt(bps) + BPS / BigInt(2)) / BPS;
}
function instant(v: unknown): number {
  if (
    typeof v !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(v)
  )
    throw new CpqError("INVALID_TIME");
  const day = new Date(v.slice(0, 10) + "T00:00:00Z");
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== v.slice(0, 10))
    throw new CpqError("INVALID_TIME");
  const n = Date.parse(v);
  if (!Number.isFinite(n)) throw new CpqError("INVALID_TIME");
  return n;
}
function effective(w: CpqWindow, now: number): boolean {
  if (!w || !["DRAFT", "ACTIVE", "RETIRED"].includes(w.status))
    throw new CpqError("INVALID_PRICE_STATUS");
  const from = instant(w.effectiveFrom),
    until = w.effectiveUntil === null ? Infinity : instant(w.effectiveUntil);
  if (until <= from) throw new CpqError("INVALID_PRICE_WINDOW");
  return w.status === "ACTIVE" && from <= now && now < until;
}
function only<T>(items: T[], missing: string, ambiguous: string): T {
  if (items.length === 0) throw new CpqError(missing);
  if (items.length !== 1) throw new CpqError(ambiguous);
  return items[0];
}
export function calculateCpq(context: CpqPriceContext, raw: unknown) {
  const request = parseCpqRequest(raw),
    { definition, product, companyId, quantity } = context;
  if (
    !cpqUuid(companyId) ||
    !product ||
    !cpqUuid(product.id) ||
    typeof product.name !== "string" ||
    typeof product.modelCode !== "string" ||
    typeof product.category !== "string" ||
    !Array.isArray(product.metrics) ||
    product.metrics.length > 40 ||
    !Array.isArray(product.attributes) ||
    product.attributes.length > 40
  )
    throw new CpqError("INVALID_PRODUCT_CONTEXT");
  const issues = validateCpqConfiguration(definition, request.selections, quantity);
  if (issues.length) throw new CpqError("INVALID_CONFIGURATION", issues);
  const now = instant(context.calculatedAt);
  if (!Array.isArray(context.books) || context.books.length > 100)
    throw new CpqError("INVALID_PRICE_BOOKS");
  const eligible = context.books.filter((b) => {
    if (
      !b ||
      !cpqUuid(b.id) ||
      b.configurationId !== definition.id ||
      !cpqCurrency(b.currency) ||
      !cpqInteger(b.version, 1, 2147483647)
    )
      throw new CpqError("INVALID_PRICE_BOOK");
    return effective(b, now) && b.currency === request.currency;
  });
  const book = only(eligible, "PRICE_NOT_AVAILABLE", "AMBIGUOUS_PRICE_BOOK");
  if (
    !Array.isArray(book.optionPrices) ||
    book.optionPrices.length > CPQ_LIMITS.options ||
    !Array.isArray(book.tiers) ||
    book.tiers.length > CPQ_LIMITS.tiers ||
    !Array.isArray(book.agreements) ||
    book.agreements.length > 100
  )
    throw new CpqError("INVALID_PRICE_BOOK");
  const agreementMatches = book.agreements.filter((a) => {
    if (!a || !cpqUuid(a.id) || a.companyId !== companyId || !cpqInteger(a.version, 1, 2147483647))
      throw new CpqError("INVALID_AGREEMENT_SCOPE");
    return effective(a, now);
  });
  if (agreementMatches.length > 1) throw new CpqError("AMBIGUOUS_CUSTOMER_AGREEMENT");
  const agreement = agreementMatches[0] ?? null;
  if (agreement && agreement.basePrice === null && agreement.discountBps === null)
    throw new CpqError("INVALID_AGREEMENT");
  const policy = book.policy;
  if (
    !policy ||
    !cpqInteger(policy.productDiscountBps, 0, 10000) ||
    !cpqInteger(policy.taxBps, 0, 10000) ||
    typeof policy.shippingTaxable !== "boolean"
  )
    throw new CpqError("INVALID_PRICING_POLICY");
  if (agreement && agreement.discountBps !== null && !cpqInteger(agreement.discountBps, 0, 10000))
    throw new CpqError("INVALID_RATE");
  const listBase = cpqMoney(book.basePrice, true),
    tiers = new Map<number, bigint>();
  for (const t of book.tiers) {
    if (!t || !cpqInteger(t.minQuantity, 2, 1000000) || tiers.has(t.minQuantity))
      throw new CpqError("INVALID_TIER");
    tiers.set(t.minQuantity, cpqMoney(t.unitPrice, true));
  }
  const tierThreshold =
    [...tiers.keys()].filter((n) => n <= quantity).sort((a, b) => b - a)[0] ?? null;
  const tierBase = tierThreshold === null ? listBase : tiers.get(tierThreshold)!;
  const base = agreement?.basePrice != null ? cpqMoney(agreement.basePrice, true) : tierBase;
  const baseSource =
    agreement?.basePrice != null ? "AGREEMENT" : tierThreshold !== null ? "TIER" : "LIST";
  const options = new Map(definition.options.map((o) => [o.key, o])),
    prices = new Map<string, bigint>();
  for (const p of book.optionPrices) {
    if (!p || !options.has(p.key) || prices.has(p.key)) throw new CpqError("INVALID_OPTION_PRICE");
    prices.set(p.key, cpqMoney(p.unitPrice));
  }
  // Missing is not free. A deliberately free option has an explicit 0.00 row.
  let extras = ZERO;
  const selectedOptions = request.selections.map((s) => {
    const o = options.get(s.key)!;
    const unit = prices.get(s.key);
    if (unit === undefined) throw new CpqError("OPTION_PRICE_MISSING");
    const amount = unit * BigInt(s.units);
    extras += amount;
    return {
      key: s.key,
      label: o.label,
      groupKey: o.groupKey,
      units: s.units,
      unitPrice: moneyString(unit),
      perProductAmount: moneyString(amount),
    };
  });
  const grossUnit = base + extras;
  if (grossUnit > MAX_UNIT) throw new CpqError("UNIT_PRICE_LIMIT");
  // An explicit agreement discount (including 0) overrides product discount.
  // The two are never stacked accidentally. Fixed agreement base overrides tier.
  const discountBps = agreement?.discountBps ?? policy.productDiscountBps;
  const unitDiscount = roundBps(grossUnit, discountBps),
    netUnit = grossUnit - unitDiscount;
  if (netUnit <= ZERO || netUnit > MAX_UNIT) throw new CpqError("UNIT_PRICE_LIMIT");
  const count = BigInt(quantity),
    merchandise = netUnit * count;
  const shippingFlat = cpqMoney(policy.shippingFlat),
    shippingPerUnit = cpqMoney(policy.shippingPerUnit),
    shipping = shippingFlat + shippingPerUnit * count;
  const taxable = merchandise + (policy.shippingTaxable ? shipping : ZERO),
    tax = roundBps(taxable, policy.taxBps),
    total = merchandise + shipping + tax;
  const priceValidUntil =
    [book.effectiveUntil, agreement?.effectiveUntil ?? null]
      .filter((x): x is string => x !== null)
      .sort((a, b) => instant(a) - instant(b))[0] ?? null;
  return {
    schemaVersion: 1,
    product: {
      id: product.id,
      modelCode: product.modelCode,
      name: product.name,
      category: product.category,
      metrics: product.metrics,
      attributes: product.attributes,
    },
    configurationId: definition.id,
    configurationVersion: definition.version,
    bookId: book.id,
    bookVersion: book.version,
    agreementId: agreement?.id ?? null,
    agreementVersion: agreement?.version ?? null,
    companyId,
    currency: request.currency as CpqCurrency,
    quantity,
    calculatedAt: new Date(now).toISOString(),
    priceValidUntil,
    selectedOptions,
    listBasePrice: moneyString(listBase),
    tierThreshold,
    tierBasePrice: moneyString(tierBase),
    baseSource,
    basePrice: moneyString(base),
    optionsPerProduct: moneyString(extras),
    grossUnitPrice: moneyString(grossUnit),
    discountSource: agreement?.discountBps != null ? "AGREEMENT" : "PRODUCT",
    discountBps,
    unitDiscount: moneyString(unitDiscount),
    netUnitPrice: moneyString(netUnit),
    merchandise: moneyString(merchandise),
    discountTotal: moneyString(unitDiscount * count),
    shippingFlat: moneyString(shippingFlat),
    shippingPerUnit: moneyString(shippingPerUnit),
    shipping: moneyString(shipping),
    taxBps: policy.taxBps,
    shippingTaxable: policy.shippingTaxable,
    taxable: moneyString(taxable),
    tax: moneyString(tax),
    total: moneyString(total),
    rounding: "HALF_UP_PER_UNIT_DISCOUNT_AND_LINE_TAX" as const,
  };
}
export type CpqCalculation = ReturnType<typeof calculateCpq>;
