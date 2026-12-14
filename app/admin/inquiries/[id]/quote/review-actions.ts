"use server";

import { freezeConfiguredQuotation, revokeConfiguredVersions, rotateConfiguredDraft } from "@/lib/cpq-commercial-server";
import { hasConfiguredInquiry } from "@/lib/cpq-quotation-draft";
import { assertSalesAccess } from "@/lib/sales-access";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { getQuotationReviewIssues } from "@/lib/quotation-review";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getInquiryId(form: FormData) {
  const value = form.get("inquiryId");

  return typeof value === "string" &&
    UUID_RE.test(value)
    ? value
    : null;
}

function reviewUrl(id: string, notice: string) {
  return (
    `/admin/inquiries/${id}` +
    `/quote/review?notice=${notice}`
  );
}

function refresh(id: string) {
  const base = `/admin/inquiries/${id}`;

  revalidatePath(base);
  revalidatePath(`${base}/quote`);
  revalidatePath(`${base}/quote/review`);
  revalidatePath(`${base}/quote/history`);
  revalidatePath(`${base}/quote/approval`);
  revalidatePath(`${base}/quote/buyer-preview`);
}

// --------------------------------------
// MARK AS READY
// --------------------------------------

export async function markQuotationReady(
  formData: FormData
) {
  const session = await requirePermission("sales.manage");
  const inquiryId = getInquiryId(formData);

  if (!inquiryId) {
    redirect("/admin/inquiries");
  }

  let notice = "review-failed";

  try {
    await prisma.$transaction(async (tx) => {
      await assertSalesAccess(tx, session.user.id, {inquiryId});
      if (await hasConfiguredInquiry(tx,inquiryId)) {
        await freezeConfiguredQuotation(tx,session.user.id,inquiryId,formData.get("expectedToken"));
        return;
      }
      // Lock the editable quotation by changing
      // its status in the same transaction.
      const changed = await tx.quotation.updateMany({
        where: {
          inquiryId,
          status: "DRAFT",
        },
        data: {
          status: "READY",
        },
      });

      if (changed.count !== 1) {
        throw new Error("status-changed");
      }

      const quotationBase =
        await tx.quotation.findUniqueOrThrow({
          where: { inquiryId },
        });
      const lines = await tx.quotationLine.findMany({
        where: { quotationId: quotationBase.id },
        orderBy: [{ position: "asc" }, { id: "asc" }],
      });
      const inquiryBase = await tx.inquiry.findUniqueOrThrow({
        where: { id: inquiryId },
      });
      const company = await tx.company.findUniqueOrThrow({
        where: { id: inquiryBase.companyId },
      });
      const contact = await tx.contact.findUniqueOrThrow({
        where: { id: inquiryBase.contactId },
      });
      const inquiryItems = await tx.inquiryItem.findMany({
        where: { inquiryId },
        select: { id: true, modelSnapshot: true, requirements: true },
      });
      const quotation = {
        ...quotationBase,
        lines,
        inquiry: { ...inquiryBase, company, contact, items: inquiryItems },
      };

      const issues = getQuotationReviewIssues({
        currency: quotation.currency,
        incoterm: quotation.incoterm,
        deliveryPlace: quotation.deliveryPlace,
        leadTime: quotation.leadTime,
        paymentTerms: quotation.paymentTerms,
        validUntil: quotation.validUntil,
        lines: quotation.lines.map((line) => ({
          description: line.description,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
        })),
      });

      if (issues.length > 0) {
        throw new Error("incomplete");
      }

      const previous =
        await tx.quotationRevision.aggregate({
          where: {
            quotationId: quotation.id,
          },
          _max: {
            version: true,
          },
        });

      const nextVersion =
        (previous._max.version ?? 0) + 1;

      const snapshot = {
        quotationNumber:
          quotation.quotationNumber,

        version: nextVersion,

        companyName:
          quotation.inquiry.company.name,

        companyCountry:
          quotation.inquiry.company.country,

        contactName:
          quotation.inquiry.contact.fullName,

        contactEmail:
          quotation.inquiry.contact.email,

        inquirySource:
          quotation.inquiry.source,

        currency:
          quotation.currency,

        incoterm:
          quotation.incoterm,

        deliveryPlace:
          quotation.deliveryPlace,

        leadTime:
          quotation.leadTime,

        paymentTerms:
          quotation.paymentTerms,

        validUntil:
          quotation.validUntil
            ?.toISOString()
            .slice(0, 10) ?? null,

        // This field is INTERNAL ONLY.
        // Buyer preview uses an allowlist
        // and must never expose it.
        internalNotes:
          quotation.notes,

        lines: quotation.lines.map((line) => ({
          modelCode: line.modelCode,
          description: line.description,
          quantity: line.quantity,
          unitPrice:
            line.unitPrice?.toString() ?? null,
          inquiryItemId: line.inquiryItemId,
          // Only associate when both sides identify exactly one matching line.
          requirements: line.inquiryItemId
            ? quotation.inquiry.items.find(item=>item.id===line.inquiryItemId)?.requirements ?? null
            : line.modelCode && quotation.lines.filter(row => row.modelCode === line.modelCode).length === 1 && quotation.inquiry.items.filter(item => item.modelSnapshot === line.modelCode).length === 1
              ? quotation.inquiry.items.find(item => item.modelSnapshot === line.modelCode)?.requirements ?? null : null,
        })),
      };

      await tx.quotationRevision.create({
        data: {
          quotationId: quotation.id,
          version: nextVersion,
          reviewedById: session.user.id,
          snapshot,
        },
      });

      await tx.quotationActivity.create({
        data: {
          quotationId: quotation.id,
          actorId: session.user.id,
          action: "MARKED_READY",
          details:
            `Created reviewed quotation version V${nextVersion}.`,
        },
      });
    });

    notice = "ready";
  } catch (error) {
    if (error instanceof Error) {
      if (["STALE_DRAFT","INVALID_DRAFT_BINDING","INCOMPLETE_QUOTATION","PRICE_WINDOW_TOO_SHORT","INVALID_VALIDITY_DATE","FEE_LIMIT"].includes(error.message)) {
        notice = "incomplete";
      } else if (error.message === "incomplete") {
        notice = "incomplete";
      } else if (error.message === "status-changed") {
        notice = "status-changed";
      } else {
        console.error(
          "[Quotation mark ready]",
          error.name
        );
      }
    }
  }

  refresh(inquiryId);
  redirect(reviewUrl(inquiryId, notice));
}

// --------------------------------------
// REOPEN DRAFT
// --------------------------------------

export async function reopenQuotationDraft(
  formData: FormData
) {
  const session = await requirePermission("sales.manage");
  const inquiryId = getInquiryId(formData);

  if (!inquiryId) {
    redirect("/admin/inquiries");
  }

  let notice = "review-failed";

  try {
    notice = await prisma.$transaction(
      async (tx) => {
        await assertSalesAccess(tx, session.user.id, {inquiryId});
        const quotation =
          await tx.quotation.findUnique({
            where: { inquiryId },
            select: {
              id: true,
              status: true,
            },
          });

        if (
          !quotation ||
          quotation.status !== "READY"
        ) {
          return "status-changed";
        }

        // Lock the quote row first so that
        // approval submission and reopening
        // cannot race past each other.
        const lock =
          await tx.quotation.updateMany({
            where: {
              id: quotation.id,
              status: "READY",
            },
            data: {
              updatedAt: new Date(),
            },
          });

        if (lock.count !== 1) {
          return "status-changed";
        }

        const pending =
          await tx.quotationApproval.findFirst({
            where: {
              status: "PENDING",
              revision: {
                quotationId: quotation.id,
              },
            },
            select: {
              id: true,
            },
          });

        if (pending) {
          return "pending-approval";
        }

        const configured=await hasConfiguredInquiry(tx,inquiryId);
        if(configured)await revokeConfiguredVersions(tx,quotation.id,session.user.id);

        const changed =
          await tx.quotation.updateMany({
            where: {
              id: quotation.id,
              status: "READY",
            },
            data: {
              status: "DRAFT",
            },
          });

        if (changed.count !== 1) {
          if(configured)throw new Error("status-changed");
          return "status-changed";
        }

        if(configured)await rotateConfiguredDraft(tx,quotation.id);
        await tx.quotationActivity.create({
          data: {
            quotationId: quotation.id,
            actorId: session.user.id,
            action: "REOPENED_DRAFT",
            details:
              "Quotation reopened for editing.",
          },
        });

        return "reopened";
      }
    );
  } catch (error) {
    if(error instanceof Error&&error.message==="ACCEPTED_QUOTATION_LOCKED")notice="accepted-locked";
    console.error(
      "[Quotation reopen]",
      error instanceof Error
        ? error.name
        : "Unknown error"
    );
  }

  refresh(inquiryId);

  if (notice === "pending-approval") {
    redirect(
      `/admin/inquiries/${inquiryId}` +
      `/quote/approval?notice=withdraw-first`
    );
  }

  redirect(reviewUrl(inquiryId, notice));
}
