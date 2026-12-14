"use server";

import { snapshotOverride } from "@/lib/cpq-commercial";

import { assertSalesAccess } from "@/lib/sales-access";


import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ApprovalRole = "REQUESTER" | "REVIEWER";

const KNOWN_ERRORS = new Set([
  "quote-not-ready",
  "version-changed",
  "version-expired",
  "already-requested",
  "not-pending",
  "self-approval",
  "not-requester",
]);

function getId(form: FormData, field: string) {
  const value = form.get(field);

  return typeof value === "string" &&
    UUID_RE.test(value)
    ? value
    : null;
}

function getNote(form: FormData, field: string) {
  const value = form.get(field);

  if (typeof value !== "string") {
    return null;
  }

  const note = value.trim();

  return note.length <= 1000 ? note : null;
}

function url(inquiryId: string, notice: string) {
  return (
    `/admin/inquiries/${inquiryId}` +
    `/quote/approval?notice=${notice}`
  );
}

function refresh(inquiryId: string) {
  const base = `/admin/inquiries/${inquiryId}`;

  revalidatePath(`${base}/quote/approval`);
  revalidatePath(`${base}/quote/review`);
  revalidatePath(`${base}/quote/history`);
  revalidatePath(`${base}/quote`);
}

// ======================================
// FIXED ACCOUNT ROLE VERIFICATION
// ======================================

async function hasApprovalRole(
  userId: string,
  role: ApprovalRole
) {
  const user = await prisma.user.findUnique({
    where: {
      id: userId,
    },
    select: {
      quotationApprovalRole: true,
    },
  });

  return user?.quotationApprovalRole === role;
}

// ======================================
// ERROR HANDLING
// ======================================

function errorNotice(error: unknown) {
  if (
    error instanceof Error &&
    KNOWN_ERRORS.has(error.message)
  ) {
    return error.message;
  }

  if (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "P2002"
  ) {
    return "already-requested";
  }

  console.error(
    "[Internal approval]",
    error instanceof Error
      ? error.name
      : "Unknown error"
  );

  return "operation-failed";
}

// ======================================
// SNAPSHOT VALIDITY
// ======================================

function validSnapshotDate(snapshot: unknown) {
  if (
    snapshot === null ||
    typeof snapshot !== "object" ||
    Array.isArray(snapshot)
  ) {
    return false;
  }

  const data = snapshot as Record<string, unknown>;
  const validUntil = data.validUntil;

  if (
    typeof validUntil !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(validUntil)
  ) {
    return false;
  }

  return validUntil >=
    new Date().toISOString().slice(0, 10);
}

// ======================================
// 1. REQUEST INTERNAL APPROVAL
// Only REQUESTER can submit
// ======================================

export async function requestQuotationApproval(
  formData: FormData
) {
  const session = await requirePermission("sales.manage");

  const inquiryId = getId(formData, "inquiryId");
  const revisionId = getId(formData, "revisionId");
  const note = getNote(formData, "requestNote");

  if (!inquiryId || !revisionId) {
    redirect("/admin/inquiries");
  }

  // Fixed role verification
  if (
    !(await hasApprovalRole(
      session.user.id,
      "REQUESTER"
    ))
  ) {
    redirect(url(inquiryId, "role-required"));
  }

  if (
    note === null ||
    formData.get("internalOnly") !== "yes"
  ) {
    redirect(url(inquiryId, "invalid-request"));
  }

  let notice = "requested";

  try {
    await prisma.$transaction(async (tx) => {
      await assertSalesAccess(tx, session.user.id, {inquiryId}, "REQUESTER");
      const quotation = await tx.quotation.findUnique({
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
        throw new Error("quote-not-ready");
      }

      // Serialize changes concerning this quote
      const lock = await tx.quotation.updateMany({
        where: {
          id: quotation.id,
          status: "READY",
        },
        data: {
          updatedAt: new Date(),
        },
      });

      if (lock.count !== 1) {
        throw new Error("quote-not-ready");
      }

      const latest =
        await tx.quotationRevision.findFirst({
          where: {
            quotationId: quotation.id,
          },
          orderBy: {
            version: "desc",
          },
          select: {
            id: true,
            version: true,
            snapshot: true,
          },
        });

      if (
        !latest ||
        latest.id !== revisionId
      ) {
        throw new Error("version-changed");
      }

      if (!validSnapshotDate(latest.snapshot)) {
        throw new Error("version-expired");
      }

      const existing =
        await tx.quotationApproval.findUnique({
          where: { revisionId },
          select: {
            id: true,
          },
        });

      if (existing) {
        throw new Error("already-requested");
      }

      await tx.quotationApproval.create({
        data: {
          revisionId,
          requestedById: session.user.id,
          status: "PENDING",
          requestNote: note || null,
        },
      });

      await tx.quotationActivity.create({
        data: {
          quotationId: quotation.id,
          actorId: session.user.id,
          action: "APPROVAL_REQUESTED",
          details:
            `Internal review requested for V${latest.version}.`,
        },
      });
    });
  } catch (error) {
    notice = errorNotice(error);
  }

  refresh(inquiryId);
  redirect(url(inquiryId, notice));
}

// ======================================
// 2. APPROVE OR REJECT
// Only REVIEWER can decide
// ======================================

export async function decideQuotationApproval(
  formData: FormData
) {
  const session = await requirePermission("sales.manage");

  const inquiryId = getId(formData, "inquiryId");
  const revisionId = getId(formData, "revisionId");
  const decision = formData.get("decision");
  const note = getNote(formData, "decisionNote");

  if (!inquiryId || !revisionId) {
    redirect("/admin/inquiries");
  }

  // Fixed role verification
  if (
    !(await hasApprovalRole(
      session.user.id,
      "REVIEWER"
    ))
  ) {
    redirect(url(inquiryId, "role-required"));
  }

  if (
    (decision !== "approve" &&
      decision !== "reject") ||
    note === null
  ) {
    redirect(url(inquiryId, "invalid-request"));
  }

  if (
    decision === "reject" &&
    note.length < 8
  ) {
    redirect(url(inquiryId, "reason-required"));
  }

  if (
    decision === "approve" &&
    (
      formData.get("checkedVersion") !== "yes" ||
      formData.get("checkedScope") !== "yes"
    )
  ) {
    redirect(url(inquiryId, "checks-required"));
  }

  let notice =
    decision === "approve"
      ? "internal-approved"
      : "rejected";

  try {
    await prisma.$transaction(async (tx) => {
      await assertSalesAccess(tx, session.user.id, {inquiryId}, "REVIEWER");
      const quotation = await tx.quotation.findUnique({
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
        throw new Error("quote-not-ready");
      }

      const lock = await tx.quotation.updateMany({
        where: {
          id: quotation.id,
          status: "READY",
        },
        data: {
          updatedAt: new Date(),
        },
      });

      if (lock.count !== 1) {
        throw new Error("quote-not-ready");
      }

      const latest =
        await tx.quotationRevision.findFirst({
          where: {
            quotationId: quotation.id,
          },
          orderBy: {
            version: "desc",
          },
          select: {
            id: true,
            version: true,
            snapshot: true,
          },
        });

      if (
        !latest ||
        latest.id !== revisionId
      ) {
        throw new Error("version-changed");
      }

      if (
        decision === "approve" &&
        !validSnapshotDate(latest.snapshot)
      ) {
        throw new Error("version-expired");
      }

      const approval =
        await tx.quotationApproval.findUnique({
          where: { revisionId },
          select: {
            id: true,
            status: true,
            requestedById: true,
          },
        });

      if (
        !approval ||
        approval.status !== "PENDING"
      ) {
        throw new Error("not-pending");
      }

      // Requester cannot approve their own request
      if (
        approval.requestedById === session.user.id || snapshotOverride(latest.snapshot)?.actorId === session.user.id
      ) {
        throw new Error("self-approval");
      }

      const nextStatus =
        decision === "approve"
          ? "INTERNAL_APPROVED"
          : "REJECTED";

      const changed =
        await tx.quotationApproval.updateMany({
          where: {
            id: approval.id,
            status: "PENDING",
          },
          data: {
            status: nextStatus,
            reviewedById: session.user.id,
            decisionNote: note || null,
            decidedAt: new Date(),
          },
        });

      if (changed.count !== 1) {
        throw new Error("not-pending");
      }

      await tx.quotationActivity.create({
        data: {
          quotationId: quotation.id,
          actorId: session.user.id,
          action:
            decision === "approve"
              ? "INTERNAL_APPROVAL_GRANTED"
              : "INTERNAL_APPROVAL_REJECTED",
          details:
            `Internal decision recorded for V${latest.version}.`,
        },
      });
    });
  } catch (error) {
    notice = errorNotice(error);
  }

  refresh(inquiryId);
  redirect(url(inquiryId, notice));
}

// ======================================
// 3. WITHDRAW PENDING REQUEST
// Only REQUESTER can withdraw
// ======================================

export async function withdrawQuotationApproval(
  formData: FormData
) {
  const session = await requirePermission("sales.manage");

  const inquiryId = getId(formData, "inquiryId");
  const revisionId = getId(formData, "revisionId");

  if (!inquiryId || !revisionId) {
    redirect("/admin/inquiries");
  }

  // Fixed role verification
  if (
    !(await hasApprovalRole(
      session.user.id,
      "REQUESTER"
    ))
  ) {
    redirect(url(inquiryId, "role-required"));
  }

  let notice = "withdrawn";

  try {
    await prisma.$transaction(async (tx) => {
      await assertSalesAccess(tx, session.user.id, {inquiryId}, "REQUESTER");
      const record =
        await tx.quotationApproval.findUnique({
          where: { revisionId },
          select: {
            id: true,
            status: true,
            requestedById: true,
            revision: {
              select: {
                version: true,
                quotation: {
                  select: {
                    id: true,
                    inquiryId: true,
                  },
                },
              },
            },
          },
        });

      if (
        !record ||
        record.status !== "PENDING" ||
        record.revision.quotation.inquiryId !== inquiryId
      ) {
        throw new Error("not-pending");
      }

      // Only original requester can withdraw
      if (
        record.requestedById !== session.user.id
      ) {
        throw new Error("not-requester");
      }

      const changed =
        await tx.quotationApproval.updateMany({
          where: {
            id: record.id,
            status: "PENDING",
          },
          data: {
            status: "WITHDRAWN",
            decidedAt: new Date(),
          },
        });

      if (changed.count !== 1) {
        throw new Error("not-pending");
      }

      await tx.quotationActivity.create({
        data: {
          quotationId: record.revision.quotation.id,
          actorId: session.user.id,
          action: "APPROVAL_WITHDRAWN",
          details:
            `Request withdrawn for V${record.revision.version}.`,
        },
      });
    });
  } catch (error) {
    notice = errorNotice(error);
  }

  refresh(inquiryId);
  redirect(url(inquiryId, notice));
}
