import { CpqError, cpqUuid } from "./cpq-configuration";
import { cpqMoney, moneyString } from "./cpq-pricing";
import { exactAmount, quoteAmounts, type ExactQuoteAmount } from "./cpq-quotation-contract";
import { priceToCents } from "./quotation-review";

export type ManualOverride = { actorId: string; reason: string; shipping: string; tax: string };
export function parseManualOverride(raw: unknown, actorId: string): ManualOverride {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new CpqError("INVALID_OVERRIDE");
  const v = raw as Record<string, unknown>;
  if (
    Object.keys(v).sort().join(",") !== "reason,shipping,tax" ||
    typeof v.reason !== "string" ||
    v.reason.trim().length < 8 ||
    v.reason.length > 1000 ||
    v.reason.includes("\u0000")
  )
    throw new CpqError("INVALID_OVERRIDE");
  return {
    actorId,
    reason: v.reason.trim(),
    shipping: moneyString(cpqMoney(v.shipping)),
    tax: moneyString(cpqMoney(v.tax)),
  };
}
export function readManualOverride(raw: unknown): ManualOverride | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new CpqError("INVALID_OVERRIDE");
  if (Object.keys(raw).length === 0) return null;
  const v = raw as Record<string, unknown>;
  if (
    Object.keys(v).sort().join(",") !== "actorId,reason,shipping,tax" ||
    typeof v.actorId !== "string" ||
    !v.actorId ||
    v.actorId.length > 200
  )
    throw new CpqError("INVALID_OVERRIDE");
  return parseManualOverride({ reason: v.reason, shipping: v.shipping, tax: v.tax }, v.actorId);
}
export function commercialTotals(
  amounts: readonly (ExactQuoteAmount | null)[],
  override: ManualOverride | null,
) {
  const totals = quoteAmounts(amounts);
  if (!totals || !override) return totals;
  if (amounts.some((a) => a && (a.shipping !== "0.00" || a.tax !== "0.00")))
    throw new CpqError("INVALID_OVERRIDE");
  return {
    ...totals,
    shipping: override.shipping,
    tax: override.tax,
    total: moneyString(
      exactAmount(totals.merchandise) + exactAmount(override.shipping) + exactAmount(override.tax),
    ),
  };
}
export type CommercialLine = {
  modelCode: string | null;
  description: string;
  quantity: number;
  unitPrice: string;
  inquiryItemId: string | null;
  requirements: string | null;
};
export function commercialLines(
  rows: readonly { line: CommercialLine; amount: ExactQuoteAmount }[],
  override: ManualOverride | null,
) {
  const totals = commercialTotals(
    rows.map((r) => r.amount),
    override,
  );
  if (!totals || !rows.length || rows.length > 10) throw new CpqError("INCOMPLETE_QUOTATION");
  const lines = rows.map(({ line, amount }) => {
    if (
      !cpqUuid(line.inquiryItemId) ||
      line.quantity !== amount.quantity ||
      priceToCents(line.unitPrice) !== priceToCents(amount.unitPrice)
    )
      throw new CpqError("INVALID_DRAFT_BINDING");
    return { ...line, unitPrice: amount.unitPrice };
  });
  for (const [description, unitPrice] of [
    ["Freight", totals.shipping],
    ["Tax", totals.tax],
  ]) {
    if (exactAmount(unitPrice) === BigInt(0)) continue;
    if (priceToCents(unitPrice) === null) throw new CpqError("FEE_LIMIT");
    lines.push({
      modelCode: null,
      description,
      quantity: 1,
      unitPrice,
      inquiryItemId: null,
      requirements: null,
    });
  }
  const sum = lines.reduce(
    (n, line) => n + priceToCents(line.unitPrice)! * BigInt(line.quantity),
    BigInt(0),
  );
  if (sum !== exactAmount(totals.total)) throw new CpqError("AMOUNT_MISMATCH");
  return { lines, totals };
}

export function configuredSnapshot(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "cpqCommercial")
  );
}
export function snapshotOverride(value: unknown): ManualOverride | null {
  if (!configuredSnapshot(value)) return null;
  const meta = (value as { cpqCommercial: unknown }).cpqCommercial;
  if (!meta || typeof meta !== "object" || Array.isArray(meta))
    throw new CpqError("INVALID_OVERRIDE");
  const data = meta as Record<string, unknown>;
  if (data.mode === "AUTOMATIC" && data.override === null) return null;
  if (data.mode !== "MANUAL") throw new CpqError("INVALID_OVERRIDE");
  const override = readManualOverride(data.override);
  if (!override) throw new CpqError("INVALID_OVERRIDE");
  return override;
}
