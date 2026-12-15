"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/require-admin";
import { CpqError, cpqUuid } from "@/lib/cpq-configuration";
import { saveConfiguredQuotationDraft } from "@/lib/cpq-quotation-draft";

export async function saveCpqDraft(form: FormData) {
  const session = await requirePermission("sales.manage");
  const inquiryId = form.get("inquiryId");
  if (!cpqUuid(inquiryId)) redirect("/admin/inquiries");
  let notice = "saved";
  try {
    const manualPrices = [];
    const override = form.get("pricingMode") === "manual";
    const prefix = override ? "override:" : "manual:";
    for (const [key, value] of form.entries()) {
      if (!key.startsWith(prefix)) continue;
      if (manualPrices.length >= 10) throw new CpqError("INVALID_MANUAL_PRICE");
      manualPrices.push({ inquiryItemId: key.slice(prefix.length), unitPrice: value });
    }
    await saveConfiguredQuotationDraft(
      session.user.id,
      inquiryId,
      {
        expectedToken: form.get("expectedToken"),
        currency: form.get("currency"),
        incoterm: form.get("incoterm"),
        deliveryPlace: form.get("deliveryPlace"),
        leadTime: form.get("leadTime"),
        paymentTerms: form.get("paymentTerms"),
        validUntil: form.get("validUntil"),
        notes: form.get("notes"),
        manualPrices,
      },
      override
        ? {
            reason: form.get("overrideReason"),
            shipping: form.get("overrideShipping"),
            tax: form.get("overrideTax"),
          }
        : undefined,
    );
  } catch (error) {
    const code = error instanceof CpqError ? error.code : "FAILED";
    notice = (
      [
        "STALE_DRAFT",
        "CURRENCY_MISMATCH",
        "PRICE_WINDOW_TOO_SHORT",
        "CONFIGURATION_CHANGED",
        "CONFIGURATION_NOT_AVAILABLE",
        "PRICE_NOT_AVAILABLE",
        "LEGACY_OR_LOCKED_QUOTATION",
        "INVALID_MANUAL_PRICE_SCOPE",
        "INVALID_VALIDITY_DATE",
        "INVALID_DRAFT_INPUT",
        "INVALID_MANUAL_PRICE",
        "INVALID_MONEY",
        "INVALID_OVERRIDE",
        "OVERRIDE_ADMIN_REQUIRED",
      ].includes(code)
        ? code
        : "FAILED"
    ).toLowerCase();
  }
  revalidatePath(`/admin/inquiries/${inquiryId}`);
  revalidatePath(`/admin/inquiries/${inquiryId}/quote`);
  revalidatePath(`/admin/inquiries/${inquiryId}/quote/review`);
  redirect(`/admin/inquiries/${inquiryId}/quote?cpq=${notice}`);
}
