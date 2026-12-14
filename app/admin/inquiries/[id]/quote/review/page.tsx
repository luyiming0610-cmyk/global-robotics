import { PendingButton } from "@/components/ui/pending-button";
import { loadConfiguredCommercial } from "@/lib/cpq-commercial-server";
import { readSnapshot, subtotalLabel } from "@/lib/quotation-snapshot";
import { hasConfiguredInquiry } from "@/lib/cpq-quotation-draft";
import { companyScope } from "@/lib/company-scope";

import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";

import {
  formatQuotationMoney,
  getQuotationReviewIssues,
  priceToCents,
} from "@/lib/quotation-review";

import PrintQuotationButton from "@/components/admin/PrintQuotationButton";

import {
  markQuotationReady,
  reopenQuotationDraft,
} from "../review-actions";

export const metadata: Metadata = {
  title: "Quotation Review | Global Robotics",
  robots: {
    index: false,
    follow: false,
  },
};

type Props = {
  params: Promise<{
    id: string;
  }>;

  searchParams: Promise<{
    notice?: string;
  }>;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function displayText(
  value: string | null | undefined
): string {
  return (
    value?.trim() ||
    "Not confirmed"
  );
}

function formatDate(
  date: Date | null | undefined
): string {
  return date
    ? date.toISOString().slice(0, 10)
    : "Not specified";
}

function getNotice(
  notice: string | undefined
): string | null {
  switch (notice) {
    case "ready":
      return (
        "Quotation marked READY for internal use. " +
        "No customer email was sent."
      );

    case "reopened":
      return (
        "Quotation reopened as DRAFT. " +
        "You can edit it again."
      );

    case "incomplete":
      return (
        "Quotation was not marked READY. " +
        "Review the incomplete commercial terms below."
      );

    case "status-changed":
      return (
        "Quotation status changed. " +
        "Refresh and check the latest record."
      );

    case "no-quotation":
      return (
        "Save a quotation draft before reviewing it."
      );

    default:
      return null;
  }
}

async function ReviewContent({
  params,
  searchParams,
}: Props) {
  const session = await requirePermission("sales.manage");

  const [
    { id },
    query,
  ] = await Promise.all([
    params,
    searchParams,
  ]);

  if (!UUID_RE.test(id)) {
    notFound();
  }

  const inquiry =
    await prisma.inquiry.findFirst({
      where: {
        id, company:{is:companyScope(session.user)},
      },

      include: {
        company: true,
        contact: true,

        quotation: {
          include: {
            lines: {
              orderBy: [
                { position: "asc" },
                { id: "asc" },
              ],
            },
          },
        },
      },
    });

  if (!inquiry) {
    notFound();
  }

  const editorUrl =
    `/admin/inquiries/${id}/quote`;

  if (await hasConfiguredInquiry(prisma,id)) {
    const q=inquiry.quotation;
    const data=q?.status==="DRAFT"?await loadConfiguredCommercial(prisma,id).catch(()=>null):null;
    const latest=q?.status==="READY"?await prisma.quotationRevision.findFirst({where:{quotationId:q.id},orderBy:{version:"desc"}}):null;
    const frozen=latest?readSnapshot(latest.snapshot):null;
    const rows=frozen?.lines??data?.lines??[];
    const messages:Record<string,string>={ready:"Quotation ready for independent approval.",reopened:"Draft reopened; prior customer links revoked.",incomplete:"Save current prices and complete all commercial terms before review.","accepted-locked":"An accepted quotation or existing order cannot be reopened.","review-failed":"Unable to complete review. No partial changes were saved."};
    return <main className="mx-auto max-w-5xl space-y-6 px-6 py-12"><Link href={editorUrl} className="text-blue-700 underline">Open configured draft</Link><h1 className="text-3xl font-bold">Configured quotation review</h1>
      {query.notice&&messages[query.notice]&&<p role="status" data-gr-banner="true" className="rounded border p-3">{messages[query.notice]}</p>}
      <section className="rounded-xl border bg-white p-6"><h2 className="text-xl font-bold">Status: {q?.status??"Not saved"}</h2>
        {data?.override&&<p className="mt-3 text-sm">Manual override: {data.override.reason}</p>}
        {rows.length>0&&<div className="mt-4 overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className="text-left">Description</th><th data-gr-numeric="true">Quantity</th><th className="text-right">Unit price</th><th className="text-right">Amount</th></tr></thead><tbody>{rows.map((row,index)=><tr className="border-t" key={index}><td className="py-3">{row.description}</td><td data-gr-numeric="true">{row.quantity}</td><td className="text-right">{q?.currency} {row.unitPrice}</td><td className="text-right">{formatQuotationMoney((priceToCents(row.unitPrice)??BigInt(0))*BigInt(row.quantity),q?.currency??"USD")}</td></tr>)}</tbody></table></div>}
        {frozen?<p className="mt-5 text-right text-lg font-bold">Total {subtotalLabel(frozen)}</p>:data?<p className="mt-5 text-right text-lg font-bold">Total {q?.currency} {data.totals.total}</p>:<p role="alert" className="mt-3">Save a complete, valid draft before commercial review.</p>}
        {data&&data.issues.length>0&&<ul className="mt-4 list-disc pl-6 text-amber-800">{data.issues.map(issue=><li key={issue}>{issue}</li>)}</ul>}
        {q?.status==="DRAFT"&&data&&<form action={markQuotationReady} className="mt-5"><input type="hidden" name="inquiryId" value={id}/><input type="hidden" name="expectedToken" value={data.q.cpqDraft?.editToken}/><PendingButton data-gr-primary="true" type="submit" disabled={data.issues.length>0} className="rounded bg-blue-700 px-5 py-3 font-semibold text-white disabled:opacity-40">Mark as Ready</PendingButton></form>}
        {q?.status==="READY"&&latest&&<div className="mt-5 flex flex-wrap gap-4"><Link className="font-semibold text-blue-700 underline" href={`${editorUrl}/approval`}>Internal approval</Link><Link className="font-semibold text-blue-700 underline" href={`${editorUrl}/buyer-preview?version=${latest.version}`}>View frozen quotation</Link><form action={reopenQuotationDraft}><input type="hidden" name="inquiryId" value={id}/><button className="rounded border px-4 py-2" type="submit">Reopen Draft</button></form></div>}
      </section></main>;
  }

  const quotation =
    inquiry.quotation;

  if (!quotation) {
    return (
      <main className="min-h-screen bg-[#F7F9FC] px-5 py-16">
        <div className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-8">
          <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
            QUOTATION REVIEW
          </p>

          <h1 className="mt-4 text-3xl font-bold text-[#102A43]">
            No Quotation Draft Yet
          </h1>

          <p className="mt-4 text-sm leading-8 text-slate-600">
            Save the first quotation draft
            before reviewing or printing it.
          </p>

          <Link
            href={editorUrl}
            className="mt-7 inline-flex rounded-lg bg-blue-600 px-6 py-3 text-sm font-bold"
            style={{ color: "#ffffff" }}
          >
            Open Quotation Editor
          </Link>
        </div>
      </main>
    );
  }

  const lines =
    quotation.lines;

  // The same business rules are also
  // enforced by the server action.
  const issues =
    getQuotationReviewIssues(
      quotation
    );

  const status =
    quotation.status;

  const canMarkReady =
    status === "DRAFT" &&
    issues.length === 0;

  const needsCorrection =
    status === "READY" &&
    issues.length > 0;

  const pricesComplete =
    lines.length > 0 &&
    lines.every((line) => {
      const price =
        priceToCents(
          line.unitPrice
        );

      return (
        price !== null &&
        price > BigInt(0) &&
        Number.isSafeInteger(
          line.quantity
        ) &&
        line.quantity > 0
      );
    });

  let subtotalCents = BigInt(0);

  for (const line of lines) {
    const price =
      priceToCents(
        line.unitPrice
      );

    if (
      price !== null &&
      line.quantity > 0
    ) {
      subtotalCents +=
        price * BigInt(
          line.quantity
        );
    }
  }

  const feedback =
    getNotice(
      query.notice
    );

  const isDemo =
    inquiry.source ===
    "WEBSITE_DEMO";

  return (
    <main className="min-h-screen bg-[#EDF2F7] px-4 py-10 sm:px-6">

      <style>{`
        @media print {
          @page {
            size: A4;
            margin: 14mm;
          }

          html,
          body {
            background: #ffffff !important;
          }

          body * {
            visibility: hidden !important;
          }

          #gr-quotation-paper,
          #gr-quotation-paper * {
            visibility: visible !important;
          }

          #gr-quotation-paper {
            position: absolute !important;
            top: 0 !important;
            left: 0 !important;
            width: 100% !important;
            max-width: none !important;
            margin: 0 !important;
            padding: 0 !important;
            border: none !important;
            border-radius: 0 !important;
            box-shadow: none !important;
            background: white !important;
            color: #102A43 !important;
            print-color-adjust: exact;
            -webkit-print-color-adjust: exact;
          }

          #gr-quotation-paper tr,
          #gr-quotation-paper section {
            break-inside: avoid;
          }
        }
      `}</style>

      <div className="mx-auto max-w-6xl">

        {/* Page controls */}
        <div className="mb-7 flex flex-wrap items-start justify-between gap-5">
          <div>
            <Link
              href={editorUrl}
              className="text-sm font-bold text-blue-700 hover:underline"
            >
              ← Back to Quotation Editor
            </Link>

            <p className="mt-6 text-xs font-bold uppercase tracking-widest text-blue-700">
              SALES / INTERNAL REVIEW
            </p>

            <h1 className="mt-3 text-3xl font-bold text-[#102A43]">
              Quotation Review
            </h1>

            <p className="mt-3 max-w-2xl text-sm leading-7 text-slate-600">
              Check the completeness of product
              pricing and commercial terms
              before marking a quotation ready.
            </p>
          </div>

          <PrintQuotationButton />
        </div>

        {feedback && (
          <div
            role="status"
            className="mb-6 rounded-xl border border-blue-200 bg-blue-50 p-5 text-sm leading-7 text-blue-900"
          >
            {feedback}
          </div>
        )}

        {/* Review panel */}
        <section className="mb-8 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-5">

            <div>
              <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
                INTERNAL WORKFLOW
              </p>

              <h2 className="mt-3 text-2xl font-bold text-[#102A43]">
                Status: {status}
              </h2>

              <p className="mt-3 max-w-xl text-xs leading-7 text-slate-500">
                READY means the required fields
                passed automated review. It does
                not mean supplier approval,
                customer acceptance or successful
                email delivery.
              </p>
            </div>

            {status === "DRAFT" && (
              <form
                action={
                  markQuotationReady
                }
              >
                <input
                  type="hidden"
                  name="inquiryId"
                  value={id}
                />

                <PendingButton data-gr-primary="true"
                  type="submit"
                  disabled={
                    !canMarkReady
                  }
                  className="rounded-lg bg-blue-600 px-6 py-3 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-40"
                  style={{
                    color: "#ffffff",
                  }}
                >
                  Mark as Ready
                </PendingButton>
              </form>
            )}

            {status === "READY" && (
              <form
                action={
                  reopenQuotationDraft
                }
              >
                <input
                  type="hidden"
                  name="inquiryId"
                  value={id}
                />

                <button
                  type="submit"
                  className="rounded-lg border border-slate-300 bg-white px-6 py-3 text-sm font-bold"
                  style={{
                    color: "#102A43",
                  }}
                >
                  Reopen Draft
                </button>
              </form>
            )}
          </div>

          <div className="mt-7 border-t border-slate-200 pt-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-base font-bold text-[#102A43]">
                Commercial Readiness Check
              </h3>

              <span
                className={`rounded-full px-3 py-2 text-xs font-bold ${
                  issues.length === 0
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-amber-100 text-amber-900"
                }`}
              >
                {issues.length === 0
                  ? "Required fields complete"
                  : `${issues.length} issue(s) to resolve`}
              </span>
            </div>

            {issues.length === 0 ? (
              <p className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-sm leading-7 text-emerald-900">
                The quotation passed the
                automated completeness checks.
                Supplier verification and
                commercial authorization are
                still separate steps.
              </p>
            ) : (
              <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-5">
                {needsCorrection && (
                  <p className="mb-4 text-sm font-bold leading-7 text-amber-900">
                    This quotation was marked
                    READY under an earlier
                    validation rule. Reopen it
                    as DRAFT and correct the
                    following fields.
                  </p>
                )}

                <ul className="list-disc space-y-3 pl-5 text-sm leading-7 text-amber-900">
                  {issues.map(
                    (issue, index) => (
                      <li
                        key={`${issue}-${index}`}
                      >
                        {issue}
                      </li>
                    )
                  )}
                </ul>

                <Link
                  href={editorUrl}
                  className="mt-5 inline-flex text-sm font-bold text-blue-700 underline"
                >
                  Open quotation fields →
                </Link>
              </div>
            )}
          </div>
        </section>

        {/* Printable internal document */}
        <article
          id="gr-quotation-paper"
          className="mx-auto max-w-[850px] rounded-2xl border border-slate-200 bg-white p-7 text-[#102A43] shadow-sm sm:p-12"
        >
          <header className="flex flex-wrap items-start justify-between gap-6 border-b-2 border-[#102A43] pb-7">

            <div>
              <p className="text-xl font-bold tracking-tight">
                Global Robotics
              </p>

              <p className="mt-2 text-xs uppercase tracking-widest text-slate-500">
                Industrial Automation
              </p>
            </div>

            <div className="sm:text-right">
              <h2 className="text-3xl font-bold">
                QUOTATION
              </h2>

              <p className="mt-2 font-mono text-xs text-slate-600">
                {quotation.quotationNumber}
              </p>

              <p className="mt-3 text-xs font-bold text-amber-800">
                {isDemo
                  ? "DEMONSTRATION DATA — NOT FOR CUSTOMER USE"
                  : "INTERNAL COPY — NOT SENT TO CUSTOMER"}
              </p>

              {issues.length > 0 && (
                <p className="mt-2 text-xs font-bold text-red-700">
                  INCOMPLETE COMMERCIAL TERMS
                </p>
              )}
            </div>
          </header>

          {/* Customer and document information */}
          <section className="mt-9 grid gap-7 sm:grid-cols-2">

            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-blue-700">
                Prepared For
              </h3>

              <p className="mt-3 text-base font-bold">
                {inquiry.company.name}
              </p>

              <p className="mt-2 text-sm text-slate-600">
                {inquiry.company.country}
              </p>

              <p className="mt-2 text-sm text-slate-600">
                {inquiry.contact.fullName}
              </p>

              <p className="mt-2 break-all text-sm text-slate-600">
                {inquiry.contact.email}
              </p>
            </div>

            <div className="sm:text-right">
              <h3 className="text-xs font-bold uppercase tracking-wider text-blue-700">
                Document Information
              </h3>

              <p className="mt-3 text-sm">
                Status:{" "}
                <strong>{status}</strong>
              </p>

              <p className="mt-2 text-sm text-slate-600">
                Prepared:{" "}
                {formatDate(
                  quotation.createdAt
                )}
              </p>

              <p className="mt-2 text-sm text-slate-600">
                Valid Until:{" "}
                {formatDate(
                  quotation.validUntil
                )}
              </p>
            </div>
          </section>

          {/* Products */}
          <section className="mt-10">
            <h3 className="mb-4 text-sm font-bold">
              Quotation Items
            </h3>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs sm:text-sm">

                <thead>
                  <tr className="bg-[#102A43] text-white">
                    <th className="px-3 py-4">
                      Item
                    </th>

                    <th className="px-3 py-4">
                      Product / Description
                    </th>

                    <th className="px-3 py-4 text-right">
                      Qty
                    </th>

                    <th className="px-3 py-4 text-right">
                      Unit Price
                    </th>

                    <th className="px-3 py-4 text-right">
                      Amount
                    </th>
                  </tr>
                </thead>

                <tbody>
                  {lines.map(
                    (line, index) => {
                      const price =
                        priceToCents(
                          line.unitPrice
                        );

                      const amount =
                        price === null ||
                        line.quantity < 1
                          ? null
                          : price *
                            BigInt(
                              line.quantity
                            );

                      return (
                        <tr
                          key={line.id}
                          className="border-b border-slate-200"
                        >
                          <td className="px-3 py-4">
                            {index + 1}
                          </td>

                          <td className="px-3 py-4">
                            <p className="font-bold">
                              {line.description}
                            </p>

                            {line.modelCode && (
                              <p className="mt-1 font-mono text-xs text-slate-500">
                                {line.modelCode}
                              </p>
                            )}
                          </td>

                          <td className="px-3 py-4 text-right">
                            {line.quantity}
                          </td>

                          <td className="px-3 py-4 text-right">
                            {price === null
                              ? "Pending"
                              : formatQuotationMoney(
                                  price,
                                  quotation.currency
                                )}
                          </td>

                          <td className="px-3 py-4 text-right font-bold">
                            {amount === null
                              ? "Pending"
                              : formatQuotationMoney(
                                  amount,
                                  quotation.currency
                                )}
                          </td>
                        </tr>
                      );
                    }
                  )}
                </tbody>
              </table>
            </div>

            <div className="mt-6 flex justify-end">
              <div className="w-full border-t-2 border-[#102A43] pt-4 sm:w-80">

                <div className="flex items-center justify-between gap-4">
                  <span className="text-sm font-bold">
                    Product Subtotal
                  </span>

                  <span className="text-base font-bold">
                    {pricesComplete
                      ? formatQuotationMoney(
                          subtotalCents,
                          quotation.currency
                        )
                      : "Pending"}
                  </span>
                </div>

                <p className="mt-3 text-xs leading-6 text-slate-500">
                  Shipping, taxes, customs
                  duties and additional charges
                  are not included.
                </p>
              </div>
            </div>
          </section>

          {/* Commercial terms */}
          <section className="mt-10 border-t border-slate-200 pt-7">
            <h3 className="text-sm font-bold">
              Commercial Terms
            </h3>

            <dl className="mt-5 grid gap-x-8 gap-y-4 sm:grid-cols-2">
              {[
                [
                  "Currency",
                  quotation.currency,
                ],
                [
                  "Incoterm",
                  displayText(
                    quotation.incoterm
                  ),
                ],
                [
                  "Named Place",
                  displayText(
                    quotation.deliveryPlace
                  ),
                ],
                [
                  "Lead Time",
                  displayText(
                    quotation.leadTime
                  ),
                ],
                [
                  "Payment Terms",
                  displayText(
                    quotation.paymentTerms
                  ),
                ],
                [
                  "Valid Until",
                  formatDate(
                    quotation.validUntil
                  ),
                ],
              ].map(
                ([label, value]) => (
                  <div key={label}>
                    <dt className="text-xs font-bold uppercase text-slate-500">
                      {label}
                    </dt>

                    <dd className="mt-2 text-sm leading-6">
                      {value}
                    </dd>
                  </div>
                )
              )}
            </dl>
          </section>

          {/* Internal-only notes */}
          {quotation.notes && (
            <section className="mt-9 border-t border-slate-200 pt-6">
              <h3 className="text-sm font-bold">
                Internal Notes
              </h3>

              <p className="mt-3 whitespace-pre-wrap text-sm leading-7 text-slate-600">
                {quotation.notes}
              </p>
            </section>
          )}

          <footer className="mt-12 border-t border-slate-200 pt-5">
            <p className="text-xs leading-6 text-slate-500">
              Internal document preview only.
              Product pricing, seller legal
              identity and commercial terms
              must be independently verified
              and authorized before customer
              delivery.
            </p>
          </footer>
        </article>

        <p className="mt-6 text-center text-xs leading-6 text-slate-500">
          Internal copy only. Use Print / Save
          as PDF to export an A4 review copy.
        </p>
      </div>
    </main>
  );
}

export default function QuotationReviewPage(
  props: Props
) {
  return (
    <Suspense
      fallback={
        <div
          role="status"
          className="min-h-screen bg-slate-50 px-6 py-24 text-center text-slate-500"
        >
          Loading quotation review...
        </div>
      }
    >
      <ReviewContent {...props} />
    </Suspense>
  );
}
