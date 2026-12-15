"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/require-admin";
import { mutateCpq, cpqAdminActor } from "@/lib/cpq-admin";
import { prisma } from "@/lib/prisma";
import { loadCpqContext } from "@/lib/cpq-server";
import { calculateCpq } from "@/lib/cpq-pricing";
import { CpqError, parseCpqRequest } from "@/lib/cpq-configuration";
import { integer, requireValue, uuid, sections, type CpqSection } from "@/lib/cpq-authoring";
const field = (f: FormData, k: string, max = 30000) => {
  const v = f.get(k);
  requireValue(typeof v === "string" && v.length <= max);
  return v.trim();
};
const num = (s: string) => {
  requireValue(/^\d{1,7}$/.test(s));
  return Number(s);
};
const rows = (f: FormData, k: string, count: number) =>
  field(f, k)
    .split(/\r?\n/)
    .filter((x) => x.trim())
    .map((line) => {
      const cells = line.split("|").map((x) => x.trim());
      requireValue(cells.length === count);
      return cells;
    });
const definition = (f: FormData) => ({
  minQuantity: num(field(f, "minQuantity")),
  maxQuantity: num(field(f, "maxQuantity")),
  groups: rows(f, "groups", 4).map(([key, label, min, max]) => ({
    key,
    label,
    minSelections: num(min),
    maxSelections: num(max),
  })),
  options: rows(f, "options", 5).map(([key, groupKey, label, min, max]) => ({
    key,
    groupKey,
    label,
    minUnits: num(min),
    maxUnits: num(max),
  })),
  rules: rows(f, "rules", 3).map(([kind, sourceKey, targetKey]) => ({
    kind,
    sourceKey,
    targetKey,
  })),
});
const policy = (f: FormData) => ({
  productDiscountBps: num(field(f, "productDiscountBps")),
  taxBps: num(field(f, "taxBps")),
  shippingFlat: field(f, "shippingFlat"),
  shippingPerUnit: field(f, "shippingPerUnit"),
  shippingTaxable: f.get("shippingTaxable") === "yes",
});
const windowFields = (f: FormData) => ({
  effectiveFrom: field(f, "effectiveFrom"),
  effectiveUntil: field(f, "effectiveUntil") || null,
});
export async function saveCpq(form: FormData) {
  const session = await requireAdmin();
  const section = form.get("section");
  if (typeof section !== "string" || !sections.includes(section as CpqSection))
    redirect("/admin/cpq");
  let notice = "saved";
  try {
    const op = field(form, "operation", 40);
    let raw: unknown;
    if (op === "configuration.create")
      raw = { productId: field(form, "productId"), definition: definition(form) };
    else if (op === "configuration.edit")
      raw = {
        id: field(form, "id"),
        expectedHash: field(form, "expectedHash"),
        definition: definition(form),
      };
    else if (op === "book.create")
      raw = {
        configurationId: field(form, "configurationId"),
        currency: field(form, "currency"),
        isPublic: form.get("isPublic") === "yes",
        basePrice: field(form, "basePrice"),
        ...windowFields(form),
        optionPrices: rows(form, "optionPrices", 2).map(([key, unitPrice]) => ({ key, unitPrice })),
        tiers: rows(form, "tiers", 2).map(([minQuantity, unitPrice]) => ({
          minQuantity: num(minQuantity),
          unitPrice,
        })),
        policy: policy(form),
      };
    else if (op === "agreement.create")
      raw = {
        bookId: field(form, "bookId"),
        companyId: field(form, "companyId"),
        basePrice: field(form, "basePrice") || null,
        discountBps: field(form, "discountBps") === "" ? null : num(field(form, "discountBps")),
        ...windowFields(form),
      };
    else if (op === "policy.edit")
      raw = {
        bookId: field(form, "bookId"),
        expectedHash: field(form, "expectedHash"),
        policy: policy(form),
      };
    else raw = { id: field(form, "id"), expectedStatus: field(form, "expectedStatus") };
    await mutateCpq(session.user.id, op, raw);
  } catch (error) {
    notice = error instanceof CpqError ? error.code : "operation-failed";
  }
  revalidatePath("/admin/cpq", "layout");
  redirect(`/admin/cpq/${section}?notice=${encodeURIComponent(notice)}`);
}
export type PreviewState = {
  error?: string;
  result?: {
    currency: string;
    quantity: number;
    unitPrice: string;
    merchandise: string;
    shipping: string;
    tax: string;
    total: string;
    source: string;
    discountBps: number;
  };
};
export async function previewCpq(_state: PreviewState, form: FormData): Promise<PreviewState> {
  const session = await requireAdmin();
  try {
    const productId = uuid(field(form, "productId")),
      companyId = uuid(field(form, "companyId")),
      quantity = integer(num(field(form, "quantity")), 1, 1000000);
    const request = parseCpqRequest({
      currency: field(form, "currency"),
      selections: rows(form, "selections", 2).map(([key, units]) => ({ key, units: num(units) })),
    });
    return await prisma.$transaction(async (tx) => {
      await cpqAdminActor(tx, session.user.id);
      requireValue((await tx.company.count({ where: { id: companyId } })) === 1);
      const c = calculateCpq(
        await loadCpqContext(tx, { productId, companyId, quantity }, request.currency),
        request,
      );
      return {
        result: {
          currency: c.currency,
          quantity: c.quantity,
          unitPrice: c.netUnitPrice,
          merchandise: c.merchandise,
          shipping: c.shipping,
          tax: c.tax,
          total: c.total,
          source: c.baseSource,
          discountBps: c.discountBps,
        },
      };
    });
  } catch (error) {
    return { error: error instanceof CpqError ? error.code : "Unable to calculate price" };
  }
}
