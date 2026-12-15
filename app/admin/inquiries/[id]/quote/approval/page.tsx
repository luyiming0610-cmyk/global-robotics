import {
  T as FinalUiText,
  LocalizedElement as FinalUiElement,
} from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { T } from "@/components/i18n/LanguageProvider";
import { configuredSnapshot, snapshotOverride } from "@/lib/cpq-commercial";
import { companyScope } from "@/lib/company-scope";
import QuotationDeliveryHistory from "@/components/admin/QuotationDeliveryHistory";
import CustomerLink from "./CustomerLink";

import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";

import { priceToCents, formatQuotationMoney } from "@/lib/quotation-review";

import {
  requestQuotationApproval,
  decideQuotationApproval,
  withdrawQuotationApproval,
} from "./actions";

export const metadata: Metadata = {
  title: "Internal Quotation Approval | Global Robotics",
  robots: {
    index: false,
    follow: false,
  },
};

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    notice?: string | string[];
  }>;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ApprovalRole = "REQUESTER" | "REVIEWER" | null;

const MESSAGES: Record<string, string> = {
  requested: "Internal approval requested.",

  "internal-approved": "Internal approval recorded.",

  rejected: "Approval rejected. The historical quotation was not changed.",

  withdrawn: "Approval request withdrawn. Historical records were preserved.",

  "role-forbidden": "Your assigned account role does not permit this operation.",

  "role-unassigned": "Your account has not been assigned a quotation approval role.",

  "invalid-request": "Invalid form data. Check the required fields.",

  "reason-required": "Please enter at least 8 characters for the rejection reason.",

  "checks-required": "Complete both acknowledgement checkboxes.",

  "quote-not-ready": "The quotation must be READY.",

  "version-changed": "The requested quotation version is no longer current.",

  "version-expired": "The quotation validity date has passed.",

  "already-requested": "This version already has an approval record.",

  "not-pending": "No pending approval request was found.",

  "self-approval": "You cannot approve your own request.",

  "not-requester": "Only the original requester can withdraw this application.",

  "operation-failed": "The operation failed. Check the server terminal.",
};

function formatDate(value: Date | null) {
  if (!value) return "—";

  return (
    new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "UTC",
    }).format(value) + " UTC"
  );
}

function approvalLabel(status: string) {
  switch (status) {
    case "PENDING":
      return "Pending Review";

    case "INTERNAL_APPROVED":
      return "Internally Approved";

    case "REJECTED":
      return "Rejected";

    case "WITHDRAWN":
      return "Withdrawn";

    default:
      return status;
  }
}

function getSnapshotSummary(snapshot: unknown) {
  const result = {
    currency: "USD",
    validUntil: "",
    subtotal: null as bigint | null,
  };

  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
    return result;
  }

  const data = snapshot as Record<string, unknown>;

  if (typeof data.currency === "string") {
    result.currency = data.currency;
  }

  if (typeof data.validUntil === "string") {
    result.validUntil = data.validUntil;
  }

  if (!Array.isArray(data.lines) || data.lines.length === 0) {
    return result;
  }

  let subtotal = BigInt(0);

  for (const raw of data.lines) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return result;
    }

    const line = raw as Record<string, unknown>;

    if (
      typeof line.quantity !== "number" ||
      !Number.isSafeInteger(line.quantity) ||
      line.quantity < 1 ||
      typeof line.unitPrice !== "string"
    ) {
      return result;
    }

    const cents = priceToCents({
      toString: () => line.unitPrice as string,
    });

    if (cents === null) {
      return result;
    }

    subtotal += cents * BigInt(line.quantity);
  }

  result.subtotal = subtotal;

  return result;
}

function SummaryItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</p>

      <p className="mt-2 break-words text-lg font-bold text-[#102A43]">{value}</p>
    </div>
  );
}

const fieldClass =
  "mt-2 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm text-[#102A43] outline-none focus:border-blue-500";

async function ApprovalContent({ params, searchParams }: Props) {
  const session = await requirePermission("sales.manage");

  const [{ id }, query] = await Promise.all([params, searchParams]);

  if (!UUID_RE.test(id)) {
    notFound();
  }

  // --------------------------------------
  // READ FIXED ACCOUNT ROLE FROM DATABASE
  // --------------------------------------

  const currentUser = await prisma.user.findUnique({
    where: {
      id: session.user.id,
    },
    select: {
      name: true,
      quotationApprovalRole: true,
    },
  });

  const role: ApprovalRole =
    currentUser?.quotationApprovalRole === "REQUESTER" ||
    currentUser?.quotationApprovalRole === "REVIEWER"
      ? currentUser.quotationApprovalRole
      : null;

  const isRequesterRole = role === "REQUESTER";
  const isReviewerRole = role === "REVIEWER";

  const roleLabel = isRequesterRole
    ? "Quotation Requester"
    : isReviewerRole
      ? "Quotation Reviewer"
      : "Role Not Assigned";

  const inquiry = await prisma.inquiry.findFirst({
    where: {
      id,
      company: { is: companyScope(session.user) },
    },
    select: {
      company: {
        select: {
          name: true,
        },
      },

      quotation: {
        select: {
          id: true,
          quotationNumber: true,
          status: true,

          revisions: {
            orderBy: {
              version: "desc",
            },

            select: {
              id: true,
              version: true,
              snapshot: true,
              createdAt: true,

              approval: {
                select: {
                  id: true,
                  status: true,
                  requestedById: true,
                  requestNote: true,
                  decisionNote: true,
                  requestedAt: true,
                  decidedAt: true,

                  requestedBy: {
                    select: {
                      name: true,
                    },
                  },

                  reviewedBy: {
                    select: {
                      name: true,
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  });

  if (!inquiry) {
    notFound();
  }

  const quotation = inquiry.quotation;
  const revisions = quotation?.revisions ?? [];
  const latest = revisions[0];
  const approval = latest?.approval;
  const override = latest ? snapshotOverride(latest.snapshot) : null;

  const summary = latest ? getSnapshotSummary(latest.snapshot) : null;

  const today = new Date().toISOString().slice(0, 10);

  const valid = !!summary?.validUntil && summary.validUntil >= today;

  const ready = quotation?.status === "READY";

  // --------------------------------------
  // FIXED ROLE PERMISSIONS
  // --------------------------------------

  const canRequest = isRequesterRole && ready && valid && !!latest && !approval;

  const canDecide =
    isReviewerRole &&
    ready &&
    valid &&
    approval?.status === "PENDING" &&
    approval.requestedById !== session.user.id &&
    override?.actorId !== session.user.id;

  const isOriginalRequester = isRequesterRole && approval?.requestedById === session.user.id;

  const canWithdraw = isOriginalRequester && approval?.status === "PENDING" && !!latest;

  // --------------------------------------
  // NOTIFICATION
  // --------------------------------------

  const notice = Array.isArray(query.notice) ? undefined : query.notice;

  const message = notice ? MESSAGES[notice] : undefined;

  const base = `/admin/inquiries/${id}/quote`;

  // --------------------------------------
  // OPERATION HISTORY
  // --------------------------------------

  const activities = quotation
    ? await prisma.quotationActivity.findMany({
        where: {
          quotationId: quotation.id,
        },

        orderBy: {
          createdAt: "desc",
        },

        take: 30,

        select: {
          id: true,
          action: true,
          details: true,
          createdAt: true,

          actor: {
            select: {
              name: true,
            },
          },
        },
      })
    : [];

  const amount =
    summary && summary.subtotal !== null
      ? formatQuotationMoney(summary.subtotal, summary.currency)
      : "Unavailable";

  return (
    <main className="min-h-screen bg-[#F4F7FB]">
      <div className="mx-auto max-w-7xl px-5 py-10 sm:px-6 lg:py-14">
        <Link href={`${base}/history`} className="text-sm font-bold text-blue-700">
          <AdminUiText k={"← Back to Version History"} />
        </Link>

        {/* PAGE HEADER */}

        <header className="mt-7 border-b border-slate-200 pb-8">
          <h1 className="mt-3 text-3xl font-bold text-[#102A43]">
            <T k="Quotation Approval" />
          </h1>

          <p className="mt-3 text-sm text-slate-600">
            <AdminUiText k={"Customer:"} /> <strong>{inquiry.company.name}</strong>
          </p>

          {/* ACCOUNT ROLE */}

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <span className="text-sm text-slate-500">
              <AdminUiText k={"Logged in as:"} />
            </span>

            <span className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-[#102A43]">
              {currentUser?.name ?? <FinalUiText k={"Administrator"} />}
            </span>

            <span
              className={
                isRequesterRole
                  ? "rounded-lg bg-blue-100 px-4 py-2 text-sm font-bold text-blue-800"
                  : isReviewerRole
                    ? "rounded-lg bg-emerald-100 px-4 py-2 text-sm font-bold text-emerald-800"
                    : "rounded-lg bg-amber-100 px-4 py-2 text-sm font-bold text-amber-800"
              }
            >
              {roleLabel}
            </span>
          </div>
        </header>

        {/* NOTIFICATIONS */}

        {message && (
          <div
            role="status"
            className="mt-7 rounded-xl border border-blue-200 bg-blue-50 p-5 text-sm leading-7 text-blue-900"
          >
            {message}
          </div>
        )}

        {/* UNASSIGNED ROLE */}

        {!role && (
          <div className="mt-7 rounded-xl border border-amber-300 bg-amber-50 p-6">
            <h2 className="font-bold text-amber-900">
              <T k="Quotation Approval Role Not Assigned" />
            </h2>

            <p className="mt-3 text-sm leading-7 text-amber-800">
              <AdminUiText
                k={
                  "Your administrator account has not been assigned a quotation approval role. You can view quotation information but cannot submit, approve or reject requests."
                }
              />
            </p>

            <p className="mt-2 text-sm text-amber-800">
              <AdminUiText k={"Please contact the system administrator."} />
            </p>
          </div>
        )}

        {/* QUOTATION SUMMARY */}

        <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_320px]">
          <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
            <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
              <T k="CURRENT REVIEWED VERSION" />
            </p>

            <h2 className="mt-3 text-2xl font-bold text-[#102A43]">
              {latest ? (
                <>
                  <FinalUiText k={"Version V"} />
                  {String(latest.version)}
                </>
              ) : (
                <FinalUiText k={"No Reviewed Version"} />
              )}
            </h2>

            <p className="mt-2 font-mono text-sm text-slate-500">
              {quotation?.quotationNumber ?? "—"}
            </p>

            <div className="mt-8 grid gap-6 sm:grid-cols-2">
              <SummaryItem label="Quotation Status" value={quotation?.status ?? "NONE"} />

              <SummaryItem
                label="Internal Approval"
                value={approval ? approvalLabel(approval.status) : "Not Requested"}
              />

              <SummaryItem
                label={
                  configuredSnapshot(latest?.snapshot) ? "Quotation total" : "Product Subtotal"
                }
                value={amount}
              />

              <SummaryItem label="Valid Until" value={summary?.validUntil || "—"} />
            </div>

            {latest && (
              <Link
                href={`${base}/buyer-preview?version=${latest.version}`}
                className="mt-7 inline-flex rounded-lg border border-blue-200 bg-blue-50 px-5 py-3 text-sm font-bold text-blue-700"
              >
                <AdminUiText k={"Inspect Version V"} />
                {latest.version} →
              </Link>
            )}
          </section>

          {/* APPROVAL POLICY */}

          <aside className="rounded-2xl bg-[#102A43] p-7 text-white">
            <h2 className="mt-4 text-xl font-bold">
              <T k="Independent Review" />
            </h2>

            <p className="mt-4 text-sm leading-7 text-slate-200">
              <AdminUiText
                k={
                  "The requester and reviewer must be different administrators. The requester can only submit and withdraw an approval request. The reviewer can only approve or reject the exact submitted version."
                }
              />
            </p>
          </aside>
        </div>

        {/* --------------------------------
            CURRENT WORKFLOW
        -------------------------------- */}

        <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
            <T k="CURRENT WORKFLOW" />
          </p>

          {/* REQUESTER: CREATE REQUEST */}

          {canRequest && latest && (
            <div className="mt-5">
              <h2 className="text-xl font-bold text-[#102A43]">
                <T k="Request Internal Approval" />
              </h2>

              <p className="mt-3 text-sm leading-7 text-slate-600">
                <AdminUiText
                  k={
                    "You are logged in as the designated quotation requester. Submit this version for independent internal review."
                  }
                />
              </p>

              <form action={requestQuotationApproval} className="mt-6 space-y-5">
                <input type="hidden" name="inquiryId" value={id} />

                <input type="hidden" name="revisionId" value={latest.id} />

                <div>
                  <label htmlFor="request-note" className="text-sm font-bold text-[#102A43]">
                    <T k="Review Request Notes" />
                  </label>

                  <FinalUiElement
                    as="textarea"
                    i18nFields={["placeholder"]}
                    id="request-note"
                    name="requestNote"
                    rows={4}
                    maxLength={1000}
                    className={fieldClass}
                    placeholder="Points the reviewer should check..."
                  />
                </div>

                <label className="flex items-start gap-3 text-sm leading-7 text-slate-700">
                  <input
                    type="checkbox"
                    name="internalOnly"
                    value="yes"
                    required
                    className="mt-1"
                  />
                  <AdminUiText
                    k={
                      "This request is for internal review only and does not authorize customer delivery."
                    }
                  />
                </label>

                <button
                  type="submit"
                  className="rounded-lg bg-blue-600 px-6 py-3 text-sm font-bold"
                  style={{ color: "#FFFFFF" }}
                >
                  <T k="Submit Approval Request" />
                </button>
              </form>
            </div>
          )}

          {/* REVIEWER: NO REQUEST YET */}

          {!approval && isReviewerRole && (
            <div className="mt-5 rounded-xl border border-blue-200 bg-blue-50 p-6">
              <h2 className="text-xl font-bold text-[#102A43]">
                <T k="Waiting for Approval Request" />
              </h2>

              <p className="mt-3 text-sm leading-7 text-slate-700">
                <AdminUiText
                  k={
                    "You are logged in as the designated quotation reviewer. There is currently no pending approval request. The requester must submit a quotation version first."
                  }
                />
              </p>
            </div>
          )}

          {/* REQUESTER: NO QUOTATION READY */}

          {!approval && isRequesterRole && !canRequest && (
            <div className="mt-5">
              <h2 className="text-xl font-bold text-[#102A43]">
                <T k="Approval Not Available" />
              </h2>

              <p className="mt-3 text-sm leading-7 text-slate-600">
                {!latest ? (
                  <FinalUiText k={"There is no historical quotation version yet."} />
                ) : !ready ? (
                  <FinalUiText k={"The quotation must be READY."} />
                ) : !valid ? (
                  <FinalUiText k={"The quotation is expired or missing its validity date."} />
                ) : (
                  <FinalUiText k={"The quotation is not currently available for approval."} />
                )}
              </p>
            </div>
          )}

          {/* PENDING APPROVAL */}

          {approval?.status === "PENDING" && latest && (
            <div className="mt-5">
              <h2 className="text-xl font-bold text-[#102A43]">
                <T k="Approval Pending" />
              </h2>

              <p className="mt-3 text-sm text-slate-600">
                <AdminUiText k={"Requested by"} /> <strong>{approval.requestedBy.name}</strong>{" "}
                <AdminUiText k={"on"} /> {formatDate(approval.requestedAt)}
              </p>

              {approval.requestNote && (
                <div className="mt-5 whitespace-pre-wrap rounded-lg bg-slate-50 p-4 text-sm leading-7 text-slate-700">
                  {approval.requestNote}
                </div>
              )}

              {/* REVIEWER ONLY */}

              {canDecide && (
                <form
                  action={decideQuotationApproval}
                  className="mt-7 space-y-5 border-t border-slate-200 pt-6"
                >
                  <input type="hidden" name="inquiryId" value={id} />

                  <input type="hidden" name="revisionId" value={latest.id} />

                  <h3 className="font-bold text-[#102A43]">
                    <AdminUiText k={"Independent Review Decision"} />
                  </h3>

                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4">
                    <p className="text-sm font-bold text-emerald-900">
                      <AdminUiText k={"Reviewer Access Confirmed"} />
                    </p>

                    <p className="mt-2 text-sm leading-6 text-emerald-800">
                      <AdminUiText
                        k={
                          "You are the designated reviewer. You can make an independent decision on this quotation version."
                        }
                      />
                    </p>
                  </div>

                  <label className="flex items-start gap-3 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      name="checkedVersion"
                      value="yes"
                      required
                      className="mt-1"
                    />
                    <AdminUiText k={"I checked the exact version and its commercial terms."} />
                  </label>

                  <label className="flex items-start gap-3 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      name="checkedScope"
                      value="yes"
                      required
                      className="mt-1"
                    />
                    <AdminUiText
                      k={"I reviewed this version. Customer delivery is a separate action."}
                    />
                  </label>

                  <div>
                    <label htmlFor="decision-note" className="text-sm font-bold text-[#102A43]">
                      <AdminUiText k={"Decision Notes"} />
                    </label>

                    <FinalUiElement
                      as="textarea"
                      i18nFields={["placeholder"]}
                      id="decision-note"
                      name="decisionNote"
                      rows={4}
                      maxLength={1000}
                      required
                      className={fieldClass}
                      placeholder="Reason for the decision..."
                    />
                  </div>

                  <div className="flex flex-wrap gap-3">
                    <button
                      type="submit"
                      name="decision"
                      value="approve"
                      className="rounded-lg bg-blue-600 px-6 py-3 text-sm font-bold"
                      style={{ color: "#FFFFFF" }}
                    >
                      <AdminUiText k={"Approve Internally"} />
                    </button>

                    <button
                      type="submit"
                      name="decision"
                      value="reject"
                      className="rounded-lg border border-red-200 bg-red-50 px-6 py-3 text-sm font-bold text-red-800"
                    >
                      <AdminUiText k={"Reject Request"} />
                    </button>
                  </div>
                </form>
              )}

              {/* REQUESTER ONLY */}

              {canWithdraw && (
                <div className="mt-6">
                  <p className="rounded-lg bg-amber-50 p-4 text-sm leading-7 text-amber-900">
                    <AdminUiText
                      k={
                        "You submitted this request. You cannot approve or reject it. The designated reviewer must make the decision."
                      }
                    />
                  </p>

                  <form action={withdrawQuotationApproval} className="mt-5">
                    <input type="hidden" name="inquiryId" value={id} />

                    <input type="hidden" name="revisionId" value={latest.id} />

                    <button
                      type="submit"
                      className="rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-bold text-[#102A43]"
                    >
                      <AdminUiText k={"Withdraw Pending Request"} />
                    </button>
                  </form>
                </div>
              )}

              {/* REVIEWER CANNOT DECIDE */}

              {isReviewerRole && !canDecide && (
                <p className="mt-6 rounded-lg bg-amber-50 p-4 text-sm leading-7 text-amber-900">
                  <AdminUiText
                    k={
                      "This version cannot currently be approved. Check quotation status, validity and requester identity."
                    }
                  />
                </p>
              )}

              {/* REQUESTER CANNOT REVIEW */}

              {isRequesterRole && !canWithdraw && (
                <p className="mt-6 rounded-lg bg-blue-50 p-4 text-sm leading-7 text-blue-900">
                  <AdminUiText
                    k={
                      "This pending request was not submitted by your account. You cannot withdraw or review another request."
                    }
                  />
                </p>
              )}
            </div>
          )}

          <QuotationDeliveryHistory inquiryId={id} />
          {/* COMPLETED APPROVAL */}

          {approval && approval.status !== "PENDING" && (
            <div className="mt-5">
              <h2 className="text-xl font-bold text-[#102A43]">{approvalLabel(approval.status)}</h2>

              <p className="mt-3 text-sm leading-7 text-slate-600">
                {approval.status === "INTERNAL_APPROVED" ? (
                  <FinalUiText k={"The designated reviewer approved this quotation version."} />
                ) : approval.status === "REJECTED" ? (
                  <FinalUiText
                    k={
                      "The designated reviewer rejected this approval request. The historical quotation remains unchanged."
                    }
                  />
                ) : (
                  <FinalUiText
                    k={"This approval request was withdrawn. Historical records were preserved."}
                  />
                )}
              </p>

              {approval.reviewedBy && (
                <p className="mt-3 text-sm text-slate-600">
                  <AdminUiText k={"Reviewed by:"} /> <strong>{approval.reviewedBy.name}</strong>
                </p>
              )}

              {approval.decisionNote && (
                <div className="mt-4 rounded-lg bg-slate-50 p-4 text-sm leading-7 text-slate-700">
                  {approval.decisionNote}
                </div>
              )}
            </div>
          )}

          {/* UNASSIGNED ROLE */}

          {!role && (
            <p className="mt-5 rounded-lg bg-amber-50 p-4 text-sm leading-7 text-amber-900">
              <AdminUiText
                k={
                  "Your account has no assigned quotation approval role. All approval operations are disabled."
                }
              />
            </p>
          )}
        </section>

        {/* --------------------------------
            APPROVAL HISTORY
        -------------------------------- */}

        <section className="mt-12">
          <h2 className="mt-3 text-2xl font-bold text-[#102A43]">
            <AdminUiText k={"Approval History"} />
          </h2>

          <div className="mt-6 space-y-4">
            {revisions.length === 0 ? (
              <p className="rounded-xl bg-white p-6 text-sm text-slate-600">
                <AdminUiText k={"No reviewed quotation versions yet."} />
              </p>
            ) : (
              revisions.map((revision) => {
                const record = revision.approval;

                return (
                  <article
                    key={revision.id}
                    className="rounded-xl border border-slate-200 bg-white p-6"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <h3 className="text-lg font-bold text-[#102A43]">
                          <AdminUiText k={"Version V"} />
                          {revision.version}
                        </h3>

                        <p className="mt-2 text-sm text-slate-600">
                          {record ? (
                            approvalLabel(record.status)
                          ) : (
                            <FinalUiText k={"No approval application"} />
                          )}
                        </p>
                      </div>

                      <Link
                        href={`${base}/buyer-preview?version=${revision.version}`}
                        className="text-sm font-bold text-blue-700 underline"
                      >
                        <AdminUiText k={"View Snapshot"} />
                      </Link>
                    </div>

                    {snapshotOverride(revision.snapshot) && (
                      <p className="mt-3 text-sm text-amber-900">
                        Manual pricing override: {snapshotOverride(revision.snapshot)?.reason}
                      </p>
                    )}
                    {record?.status === "INTERNAL_APPROVED" &&
                      (!configuredSnapshot(revision.snapshot) ||
                        (ready && revision.id === latest?.id)) && (
                        <CustomerLink revisionId={revision.id} />
                      )}

                    {record && (
                      <div className="mt-5 grid gap-4 border-t border-slate-100 pt-5 text-sm text-slate-600 sm:grid-cols-2">
                        <p>
                          <AdminUiText k={"Requested by:"} /> {record.requestedBy.name}
                        </p>

                        <p>
                          <AdminUiText k={"Requested:"} /> {formatDate(record.requestedAt)}
                        </p>

                        <p>
                          <AdminUiText k={"Reviewed by:"} />{" "}
                          {record.reviewedBy?.name ?? <FinalUiText k={"Not reviewed"} />}
                        </p>

                        <p>
                          <AdminUiText k={"Decision date:"} /> {formatDate(record.decidedAt)}
                        </p>

                        {record.decisionNote && (
                          <p className="sm:col-span-2">
                            <AdminUiText k={"Decision:"} /> {record.decisionNote}
                          </p>
                        )}
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        </section>

        {/* --------------------------------
            OPERATION LOG
        -------------------------------- */}

        <section className="mt-12 border-t border-slate-200 pt-10">
          <h2 className="text-2xl font-bold text-[#102A43]">
            <AdminUiText k={"Operation Log"} />
          </h2>

          <div className="mt-6 divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
            {activities.length === 0 ? (
              <p className="p-6 text-sm text-slate-500">
                <AdminUiText k={"No operations recorded."} />
              </p>
            ) : (
              activities.map((entry) => (
                <div key={entry.id} className="grid gap-3 p-5 sm:grid-cols-[1fr_auto]">
                  <div>
                    <p className="text-sm font-bold text-[#102A43]">
                      {entry.action.replaceAll("_", " ")}
                    </p>

                    <p className="mt-2 text-sm text-slate-600">{entry.details ?? "—"}</p>

                    <p className="mt-2 text-xs text-slate-500">
                      <AdminUiText k={"By"} /> {entry.actor.name}
                    </p>
                  </div>

                  <p className="text-xs text-slate-500">{formatDate(entry.createdAt)}</p>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </main>
  );
}

export default function QuotationApprovalPage(props: Props) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 px-6 py-24 text-center text-sm text-slate-500">
          <AdminUiText k={"Loading internal approval..."} />
        </div>
      }
    >
      <ApprovalContent {...props} />
    </Suspense>
  );
}
