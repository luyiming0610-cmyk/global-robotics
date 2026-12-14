"use server";

import { companyScope } from "@/lib/company-scope";
import { hasConfiguredInquiry } from "@/lib/cpq-quotation-draft";
import { assertSalesAccess } from "@/lib/sales-access";


import { revalidatePath } from "next/cache";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { formatRfqReference } from "@/lib/rfq-reference";
import { getQuotationReviewIssues } from "@/lib/quotation-review";
import { MAX_LINE_QUANTITY } from "@/lib/business-limits";

export type SaveQuotationState = {
  ok: boolean;
  message: string;
  fieldErrors: Record<string, string>;
  reviewIssues: string[];
};

type QuoteLine = {
  inquiryItemId: string | null;
  modelCode: string;
  description: string;
  quantity: number;
  unitPrice: string | null;
  position: number;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CURRENCIES = new Set([
  "USD",
  "EUR",
  "GBP",
  "CNY",
]);

const INCOTERMS = new Set([
  "",
  "EXW",
  "FCA",
  "FOB",
  "CIF",
  "DAP",
]);

const PRICE_RE =
  /^(0|[1-9]\d{0,7})(\.\d{1,2})?$/;

function failure(
  message: string,
  fieldErrors: Record<string, string> = {}
): SaveQuotationState {
  return {
    ok: false,
    message,
    fieldErrors,
    reviewIssues: [],
  };
}

function readText(
  form: FormData,
  name: string,
  maxLength: number,
  errors: Record<string, string>
): string {
  const value = form.get(name);

  if (typeof value !== "string") {
    errors[name] = "Missing form field.";
    return "";
  }

  if (value.length > maxLength) {
    errors[name] =
      `Maximum ${maxLength} characters allowed.`;
  }

  return value.trim();
}

function parseLines(
  raw: FormDataEntryValue | null,
  errors: Record<string, string>
): QuoteLine[] {
  if (
    typeof raw !== "string" ||
    raw.length > 20_000
  ) {
    errors.lines = "Invalid quotation items.";
    return [];
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    errors.lines = "Unable to read quotation items.";
    return [];
  }

  if (
    !Array.isArray(parsed) ||
    parsed.length < 1 ||
    parsed.length > 12
  ) {
    errors.lines = "Enter between 1 and 12 items.";
    return [];
  }

  const lines: QuoteLine[] = [];

  parsed.forEach((item: unknown, index) => {
    if (
      !item ||
      typeof item !== "object" ||
      Array.isArray(item)
    ) {
      errors[`lines.${index}`] =
        "Invalid item.";
      return;
    }

    const entry = item as Record<string, unknown>;
    const prefix = `lines.${index}`;
    const inquiryItemId = entry.inquiryItemId === undefined || entry.inquiryItemId === "" ? null : entry.inquiryItemId;
    if (inquiryItemId !== null && (typeof inquiryItemId !== "string" || !UUID_RE.test(inquiryItemId))) errors[`${prefix}.inquiryItemId`] = "Invalid inquiry item.";

    const modelCode =
      typeof entry.modelCode === "string"
        ? entry.modelCode.trim()
        : "";

    const description =
      typeof entry.description === "string"
        ? entry.description.trim()
        : "";

    const quantityRaw = entry.quantity;
    const quantity = Number(quantityRaw);

    const price =
      typeof entry.unitPrice === "string"
        ? entry.unitPrice.trim()
        : "";

    if (
      typeof entry.modelCode !== "string" ||
      modelCode.length > 60
    ) {
      errors[`${prefix}.modelCode`] =
        "Model code must be 60 characters or fewer.";
    }

    if (
      typeof entry.description !== "string" ||
      description.length > 240
    ) {
      errors[`${prefix}.description`] =
        "Description must be 240 characters or fewer.";
    }

    // Drafts can have an empty description.
    // READY validation will require it.
    if (
      (typeof quantityRaw !== "string" &&
        typeof quantityRaw !== "number") ||
      quantityRaw === "" ||
      !Number.isSafeInteger(quantity) ||
      quantity < 1 ||
      quantity > MAX_LINE_QUANTITY
    ) {
      errors[`${prefix}.quantity`] =
        "Enter a whole number between 1 and 1,000,000.";
    }

    // Draft prices are allowed to be blank.
    if (
      typeof entry.unitPrice !== "string" ||
      (price !== "" && !PRICE_RE.test(price))
    ) {
      errors[`${prefix}.unitPrice`] =
        "Enter a valid number with up to 2 decimal places.";
    }

    lines.push({
      inquiryItemId: typeof inquiryItemId === "string" ? inquiryItemId : null,
      modelCode,
      description,
      quantity,
      unitPrice: price || null,
      position: index,
    });
  });

  return lines;
}

function parseDate(
  value: string,
  errors: Record<string, string>
): Date | null {
  if (!value) return null;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    errors.validUntil = "Invalid date format.";
    return null;
  }

  const parsed = new Date(
    `${value}T00:00:00.000Z`
  );

  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    errors.validUntil = "Enter a valid calendar date.";
    return null;
  }

  return parsed;
}

export async function saveQuotation(
  _previous: SaveQuotationState,
  formData: FormData
): Promise<SaveQuotationState> {
  const session = await requirePermission("sales.manage");

  const inquiryId = formData.get("inquiryId");

  if (
    typeof inquiryId !== "string" ||
    !UUID_RE.test(inquiryId)
  ) {
    return failure("Invalid inquiry reference.");
  }

  const errors: Record<string, string> = {};

  const currency = readText(
    formData, "currency", 3, errors
  );

  const incoterm = readText(
    formData, "incoterm", 3, errors
  );

  const deliveryPlace = readText(
    formData, "deliveryPlace", 120, errors
  );

  const leadTime = readText(
    formData, "leadTime", 120, errors
  );

  const paymentTerms = readText(
    formData, "paymentTerms", 240, errors
  );

  const validUntil = readText(
    formData, "validUntil", 10, errors
  );

  const notes = readText(
    formData, "notes", 2000, errors
  );

  if (!CURRENCIES.has(currency)) {
    errors.currency = "Select a supported currency.";
  }

  if (!INCOTERMS.has(incoterm)) {
    errors.incoterm = "Invalid Incoterm.";
  }

  const date = parseDate(validUntil, errors);

  const lines = parseLines(
    formData.get("lines"),
    errors
  );

  if (Object.keys(errors).length > 0) {
    return failure(
      "Some fields need correction. See the messages below.",
      errors
    );
  }

  const inquiry = await prisma.inquiry.findFirst({
    where: { id: inquiryId, company:{is:companyScope(session.user)} },
    select: {
      id: true,
      referenceSeq: true,
      createdAt: true,
    },
  });

  if (!inquiry) {
    return failure("Inquiry not found.");
  }

  const quotationNumber =
    `${formatRfqReference(
      inquiry.referenceSeq,
      inquiry.createdAt
    )}-Q01`;

  try {
    await prisma.$transaction(async (tx) => {
      await assertSalesAccess(tx, session.user.id, {inquiryId});
      if (await hasConfiguredInquiry(tx,inquiryId)) throw new Error("CPQ_DRAFT_REQUIRED");
      const itemIds = [...new Set(lines.flatMap(line => line.inquiryItemId ? [line.inquiryItemId] : []))];
      if (itemIds.length && await tx.inquiryItem.count({where:{inquiryId,id:{in:itemIds}}}) !== itemIds.length) throw new Error("INVALID_INQUIRY_ITEM");
      const existing = await tx.quotation.findUnique({
        where: { inquiryId },
        select: { status: true },
      });

      if (existing && existing.status !== "DRAFT") {
        throw new Error("QUOTATION_LOCKED");
      }

      const quotation = await tx.quotation.upsert({
        where: { inquiryId },

        create: {
          inquiryId,
          quotationNumber,
          status: "DRAFT",
          currency,
          incoterm: incoterm || null,
          deliveryPlace: deliveryPlace || null,
          leadTime: leadTime || null,
          paymentTerms: paymentTerms || null,
          validUntil: date,
          notes: notes || null,
        },

        update: {
          currency,
          incoterm: incoterm || null,
          deliveryPlace: deliveryPlace || null,
          leadTime: leadTime || null,
          paymentTerms: paymentTerms || null,
          validUntil: date,
          notes: notes || null,
        },
      });

      await tx.quotationLine.deleteMany({
        where: {
          quotationId: quotation.id,
        },
      });

      await tx.quotationLine.createMany({
        data: lines.map((line) => ({
          quotationId: quotation.id,
          inquiryItemId: line.inquiryItemId,
          position: line.position,
          modelCode: line.modelCode || null,
          description: line.description,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
        })),
      });
    });
  } catch (error) {
    if (error instanceof Error && error.message === "CPQ_DRAFT_REQUIRED") return failure("Use the configured quotation draft workspace.");
    if (error instanceof Error && error.message === "INVALID_INQUIRY_ITEM") return failure("Invalid inquiry item.");
    if (
      error instanceof Error &&
      error.message === "QUOTATION_LOCKED"
    ) {
      return failure(
        "Quotation is locked. Reopen it as DRAFT before editing."
      );
    }

    console.error(
      "[Quotation draft save]",
      error instanceof Error
        ? error.name
        : "Unknown error"
    );

    return failure(
      "Unable to save the draft. Check the server logs."
    );
  }

  const reviewIssues = getQuotationReviewIssues({
    currency,
    incoterm: incoterm || null,
    deliveryPlace: deliveryPlace || null,
    leadTime: leadTime || null,
    paymentTerms: paymentTerms || null,
    validUntil: date,
    lines: lines.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      unitPrice:
        line.unitPrice === null
          ? null
          : { toString: () => line.unitPrice! },
    })),
  });

  revalidatePath(
    `/admin/inquiries/${inquiryId}`
  );

  revalidatePath(
    `/admin/inquiries/${inquiryId}/quote`
  );

  revalidatePath(
    `/admin/inquiries/${inquiryId}/quote/review`
  );

  return {
    ok: true,
    message:
      "Draft saved.",
    fieldErrors: {},
    reviewIssues,
  };
}
