import { companyScope } from "@/lib/company-scope";

import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";

import {
  priceToCents,
  formatQuotationMoney,
} from "@/lib/quotation-review";

import PrintQuotationButton from "@/components/admin/PrintQuotationButton";

export const metadata: Metadata = {
  title: "Quotation Version Preview | Global Robotics",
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
    version?: string | string[];
  }>;
};

import { configuredSnapshot } from "@/lib/cpq-commercial";
import { readSnapshot, getSubtotal, subtotalLabel, type Snapshot, type SnapshotLine } from "@/lib/quotation-snapshot";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function lineDescription(
  snapshot: Snapshot
): string {
  return snapshot.lines
    .map(
      (line) =>
        `${line.modelCode || line.description} ` +
        `x ${line.quantity} ` +
        `@ ${line.unitPrice ?? "unpriced"}`
    )
    .join("; ");
}

type Difference = {
  label: string;
  before: string;
  after: string;
};

function compareVersions(
  previous: Snapshot,
  current: Snapshot
): Difference[] {
  const fields: Difference[] = [
    {
      label: "Product Subtotal",
      before: subtotalLabel(previous),
      after: subtotalLabel(current),
    },
    {
      label: "Currency",
      before: previous.currency,
      after: current.currency,
    },
    {
      label: "Product Lines",
      before: lineDescription(previous),
      after: lineDescription(current),
    },
    {
      label: "Incoterm",
      before: previous.incoterm,
      after: current.incoterm,
    },
    {
      label: "Named Delivery Place",
      before: previous.deliveryPlace,
      after: current.deliveryPlace,
    },
    {
      label: "Lead Time",
      before: previous.leadTime,
      after: current.leadTime,
    },
    {
      label: "Payment Terms",
      before: previous.paymentTerms,
      after: current.paymentTerms,
    },
    {
      label: "Valid Until",
      before: previous.validUntil,
      after: current.validUntil,
    },
  ];

  return fields.filter(
    (field) => field.before !== field.after
  );
}

function formatPrice(
  price: string | null,
  currency: string
): string {
  const cents = priceToCents(price);

  if (cents === null) {
    return "Pending";
  }

  return formatQuotationMoney(
    cents,
    currency
  );
}

function formatLineTotal(
  line: SnapshotLine,
  currency: string
): string {
  const cents = priceToCents(
    line.unitPrice
  );

  if (
    cents === null ||
    !Number.isSafeInteger(line.quantity) ||
    line.quantity < 1
  ) {
    return "Pending";
  }

  return formatQuotationMoney(
    cents * BigInt(line.quantity),
    currency
  );
}

async function BuyerPreviewContent({
  params,
  searchParams,
}: Props) {
  const session = await requirePermission("sales.manage");

  const [{ id }, query] = await Promise.all([
    params,
    searchParams,
  ]);

  if (!UUID_RE.test(id)) {
    notFound();
  }

  const inquiry =
    await prisma.inquiry.findFirst({
      where: { id, company:{is:companyScope(session.user)} },
      select: {
        source: true,
        quotation: {
          select: {
            quotationNumber: true,
            status: true,
            revisions: {
              orderBy: {
                version: "desc",
              },
              select: {
                id: true,
                version: true,
                createdAt: true,
                snapshot: true,
              },
            },
          },
        },
      },
    });

  if (!inquiry) {
    notFound();
  }

  const base =
    `/admin/inquiries/${id}/quote`;

  const previewBase =
    `${base}/buyer-preview`;

  const revisions =
    inquiry.quotation?.revisions ?? [];

  const requestedVersion = Array.isArray(
    query.version
  )
    ? ""
    : query.version;

  const selectedRevision =
    requestedVersion === undefined
      ? revisions[0]
      : /^[1-9]\d{0,5}$/.test(
          requestedVersion
        )
        ? revisions.find(
            (revision) =>
              revision.version ===
              Number(requestedVersion)
          )
        : undefined;

  if (!selectedRevision) {
    return (
      <main className="min-h-screen bg-[#F7F9FC] px-5 py-16">
        <div className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-8">
          <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
            VERSION CONTROL
          </p>

          <h1 className="mt-4 text-3xl font-bold text-[#102A43]">
            No Available Quotation Version
          </h1>

          <p className="mt-4 text-sm leading-8 text-slate-600">
            No reviewed quotation version
            matches the selected number.
            Drafts are not available for
            buyer-layout preview.
          </p>

          <div className="mt-7 flex flex-wrap gap-3">
            <Link
              href={`${base}/history`}
              className="rounded-lg border border-slate-200 px-5 py-3 text-sm font-bold"
              style={{ color: "#102A43" }}
            >
              View Version History
            </Link>

            {revisions.length > 0 && (
              <Link
                href={previewBase}
                className="rounded-lg bg-blue-600 px-5 py-3 text-sm font-bold"
                style={{ color: "#FFFFFF" }}
              >
                Preview Latest Version
              </Link>
            )}
          </div>
        </div>
      </main>
    );
  }

  const selected =
    readSnapshot(
      selectedRevision.snapshot
    );

  const previousRevision =
    revisions.find(
      (revision) =>
        revision.version <
        selectedRevision.version
    );

  const previous =
    previousRevision
      ? readSnapshot(
          previousRevision.snapshot
        )
      : null;

  const differences =
    previous
      ? compareVersions(
          previous,
          selected
        )
      : [];

  const currentSubtotal =
    getSubtotal(selected);

  const previousSubtotal =
    previous
      ? getSubtotal(previous)
      : null;

  const canCalculateDifference =
    previous !== null &&
    previousSubtotal !== null &&
    currentSubtotal !== null &&
    previous.currency ===
      selected.currency;

  const differenceCents =
    canCalculateDifference &&
    currentSubtotal !== null &&
    previousSubtotal !== null
      ? currentSubtotal -
        previousSubtotal
      : null;

  const isLatest =
    selectedRevision.id ===
    revisions[0]?.id;

  return (
    <main className="min-h-screen bg-[#E8EEF5] px-4 py-10 sm:px-6">
      <style>{`
        @media print {
          @page {
            size: A4;
            margin: 14mm;
          }

          html,
          body {
            background: #FFFFFF !important;
          }

          body * {
            visibility: hidden !important;
          }

          #buyer-paper,
          #buyer-paper * {
            visibility: visible !important;
          }

          #buyer-paper {
            position: absolute !important;
            top: 0 !important;
            left: 0 !important;
            width: 100% !important;
            max-width: none !important;
            margin: 0 !important;
            padding: 0 !important;
            border: 0 !important;
            border-radius: 0 !important;
            box-shadow: none !important;
            background: #FFFFFF !important;
            color: #102A43 !important;
            print-color-adjust: exact;
            -webkit-print-color-adjust: exact;
          }

          #buyer-paper tr,
          #buyer-paper section {
            break-inside: avoid;
          }
        }
      `}</style>

      <div className="mx-auto max-w-6xl">

        {/* Toolbar */}
        <div className="mb-7 flex flex-wrap items-start justify-between gap-5">
          <div>
            <Link
              href={`${base}/history`}
              className="text-sm font-bold text-blue-700 hover:underline"
            >
              ← Back to Version History
            </Link>

            <p className="mt-6 text-xs font-bold uppercase tracking-widest text-blue-700">
              QUOTATION / DOCUMENT CONTROL
            </p>

            <h1 className="mt-3 text-3xl font-bold text-[#102A43]">
              Buyer Layout Preview
            </h1>

            <p className="mt-3 max-w-2xl text-sm leading-7 text-slate-600">
              Viewing historical version V
              {selectedRevision.version}.
              This is an internal document
              sample, not an issued quotation.
            </p>
          </div>

          <PrintQuotationButton />
        </div>

        {/* Version selector */}
        <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#102A43]">
                Select a Reviewed Version
              </h2>

              <p className="mt-2 text-sm text-slate-500">
                The document below always uses
                the selected historical snapshot.
              </p>
            </div>

            <span className="rounded-full bg-slate-100 px-3 py-2 text-xs font-bold text-[#102A43]">
              Current draft status:{" "}
              {inquiry.quotation?.status ?? "NONE"}
            </span>
          </div>

          <div className="mt-5 flex flex-wrap gap-3">
            {revisions.map((revision) => {
              const active =
                revision.id ===
                selectedRevision.id;

              return (
                <Link
                  key={revision.id}
                  href={
                    `${previewBase}?version=` +
                    revision.version
                  }
                  aria-current={
                    active ? "page" : undefined
                  }
                  className={`inline-flex min-h-11 items-center rounded-lg border px-5 py-3 text-sm font-bold transition ${
                    active
                      ? "border-blue-600 bg-blue-600"
                      : "border-slate-200 bg-white hover:bg-blue-50"
                  }`}
                  style={{
                    color: active
                      ? "#FFFFFF"
                      : "#102A43",
                  }}
                >
                  Version V{revision.version}
                  {revision.id === revisions[0]?.id
                    ? " · Latest"
                    : ""}
                </Link>
              );
            })}
          </div>

          {!isLatest && (
            <p className="mt-5 rounded-lg bg-amber-50 p-4 text-sm text-amber-900">
              You are viewing an older version.
              It may contain superseded prices
              or delivery terms.
            </p>
          )}
        </section>

        {/* Difference comparison: screen only */}
        <section className="mb-8 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-6 py-5">
            <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
              INTERNAL COMPARISON
            </p>

            <h2 className="mt-2 text-xl font-bold text-[#102A43]">
              Changes from Previous Version
            </h2>
          </div>

          <div className="p-6">
            {!previous ||
            !previousRevision ? (
              <p className="text-sm leading-7 text-slate-600">
                V{selectedRevision.version} is
                the first recorded review
                version. There is no earlier
                version to compare.
              </p>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="rounded-xl bg-slate-50 p-5">
                    <p className="text-xs font-bold text-slate-500">
                      V{previousRevision.version} Subtotal
                    </p>

                    <p className="mt-3 text-lg font-bold text-[#102A43]">
                      {subtotalLabel(previous)}
                    </p>
                  </div>

                  <div className="rounded-xl bg-slate-50 p-5">
                    <p className="text-xs font-bold text-slate-500">
                      V{selectedRevision.version} Subtotal
                    </p>

                    <p className="mt-3 text-lg font-bold text-[#102A43]">
                      {subtotalLabel(selected)}
                    </p>
                  </div>

                  <div className="rounded-xl bg-blue-50 p-5">
                    <p className="text-xs font-bold text-blue-700">
                      Subtotal Difference
                    </p>

                    <p className="mt-3 text-lg font-bold text-[#102A43]">
                      {differenceCents === null
                        ? "Not comparable"
                        : formatQuotationMoney(
                            differenceCents,
                            selected.currency
                          )}
                    </p>
                  </div>
                </div>

                {differences.length === 0 ? (
                  <p className="mt-5 text-sm text-slate-600">
                    No changes detected in the
                    compared fields.
                  </p>
                ) : (
                  <div className="mt-6 overflow-x-auto">
                    <table className="w-full min-w-[520px] text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="px-3 py-3">
                            Changed Field
                          </th>

                          <th className="px-3 py-3">
                            V{previousRevision.version}
                          </th>

                          <th className="px-3 py-3">
                            V{selectedRevision.version}
                          </th>
                        </tr>
                      </thead>

                      <tbody>
                        {differences.map((field) => (
                          <tr
                            key={field.label}
                            className="border-b border-slate-100 align-top"
                          >
                            <td className="px-3 py-4 font-bold text-[#102A43]">
                              {field.label}
                            </td>

                            <td className="max-w-64 break-words px-3 py-4 text-slate-600">
                              {field.before}
                            </td>

                            <td className="max-w-64 break-words px-3 py-4 text-blue-800">
                              {field.after}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>
        </section>

        <div className="mb-7 rounded-xl border border-amber-300 bg-amber-50 p-5">
          <p className="text-sm font-bold text-amber-950">
            Internal sample — not approved or issued
          </p>

          <p className="mt-2 text-sm leading-7 text-amber-900">
            The selected version may contain
            unverified commercial information.
            Internal notes are excluded.
            Do not send this document to a
            customer.
          </p>
        </div>

        {/* Printable historical quotation */}
        <article
          id="buyer-paper"
          className="mx-auto max-w-[850px] rounded-xl border border-slate-200 bg-white p-7 text-[#102A43] shadow-sm sm:p-12"
        >
          <header className="border-b-2 border-[#102A43] pb-7">
            <div className="flex flex-wrap items-start justify-between gap-5">
              <div>
                <p className="text-2xl font-extrabold tracking-tight">
                  Global Robotics
                </p>

                <p className="mt-2 text-xs uppercase tracking-widest text-blue-700">
                  Industrial Automation
                </p>
              </div>

              <div className="sm:text-right">
                <p className="text-3xl font-bold">
                  QUOTATION
                </p>

                <p className="mt-2 font-mono text-xs text-slate-500">
                  {selected.quotationNumber}
                  {" / V"}
                  {selectedRevision.version}
                </p>
              </div>
            </div>

            <div className="mt-7 rounded-md border-2 border-amber-500 bg-amber-50 px-4 py-3 text-center">
              <p className="text-xs font-extrabold uppercase tracking-wider text-amber-900">
                SAMPLE — NOT APPROVED OR ISSUED
              </p>

              <p className="mt-1 text-xs text-amber-800">
                INTERNAL REVIEW ONLY
              </p>
            </div>
          </header>

          <section className="mt-9 grid gap-7 sm:grid-cols-2">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-blue-700">
                Prepared For
              </p>

              <p className="mt-3 text-base font-bold">
                {selected.companyName}
              </p>

              <p className="mt-2 text-sm text-slate-600">
                {selected.companyCountry}
              </p>

              <p className="mt-2 text-sm text-slate-600">
                {selected.contactName}
              </p>

              <p className="mt-2 break-all text-sm text-slate-600">
                {selected.contactEmail}
              </p>
            </div>

            <div className="sm:text-right">
              <p className="text-xs font-bold uppercase tracking-wider text-blue-700">
                Document Control
              </p>

              <p className="mt-3 text-sm">
                Historical version:{" "}
                <strong>
                  V{selectedRevision.version}
                </strong>
              </p>

              <p className="mt-2 text-sm text-slate-600">
                Reviewed:{" "}
                {selectedRevision.createdAt
                  .toISOString()
                  .slice(0, 10)}
              </p>

              <p className="mt-2 text-sm text-slate-600">
                Valid Until:{" "}
                {selected.validUntil}
              </p>
            </div>
          </section>

          <section className="mt-10">
            <h2 className="mb-4 text-sm font-bold">
              Products and Pricing
            </h2>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs sm:text-sm">
                <thead>
                  <tr className="bg-[#102A43] text-white">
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
                  {selected.lines.map(
                    (line, index) => (
                      <tr
                        key={index}
                        className="border-b border-slate-200"
                      >
                        <td className="px-3 py-4">
                          <p className="font-semibold">
                            {line.description}
                          </p>
                          {line.requirements && <p className="mt-1 whitespace-pre-wrap">{line.requirements}</p>}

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
                          {formatPrice(
                            line.unitPrice,
                            selected.currency
                          )}
                        </td>

                        <td className="px-3 py-4 text-right font-bold">
                          {formatLineTotal(
                            line,
                            selected.currency
                          )}
                        </td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
            </div>

            <div className="mt-7 flex justify-end">
              <div className="w-full border-t-2 border-[#102A43] pt-4 sm:w-80">
                <div className="flex justify-between gap-4 text-base font-bold">
                  <span>
                    {configuredSnapshot(selectedRevision.snapshot)?"Quotation total":"Product Subtotal"}
                  </span>

                  <span>
                    {subtotalLabel(selected)}
                  </span>
                </div>
              </div>
            </div>

            <p className="mt-4 text-xs leading-6 text-slate-500">
              {configuredSnapshot(selectedRevision.snapshot)?"The total includes the freight and tax shown in the frozen quotation. Unlisted charges are not included.":"Product subtotal only. Freight, tax, insurance, customs duties and other charges are not independently verified."}
            </p>
          </section>

          <section className="mt-10 border-t border-slate-200 pt-7">
            <h2 className="text-sm font-bold">
              Commercial Terms
            </h2>

            <dl className="mt-5 grid gap-x-8 gap-y-5 sm:grid-cols-2">
              {[
                ["Currency", selected.currency],
                ["Incoterm", selected.incoterm],
                [
                  "Named Place",
                  selected.deliveryPlace,
                ],
                ["Lead Time", selected.leadTime],
                [
                  "Payment Terms",
                  selected.paymentTerms,
                ],
                [
                  "Valid Until",
                  selected.validUntil,
                ],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs font-bold uppercase text-slate-500">
                    {label}
                  </dt>

                  <dd className="mt-2 text-sm leading-7">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          <footer className="mt-12 border-t border-slate-200 pt-6">
            <p className="text-xs leading-6 text-slate-500">
              Global Robotics is a demonstration
              project brand. This sample does
              not identify a verified legal
              seller or establish a binding
              commercial offer.
            </p>

            <p className="mt-4 text-xs font-bold text-amber-900">
              NOT FOR CUSTOMER DISTRIBUTION
            </p>
          </footer>
        </article>

        <p className="mt-6 text-center text-xs leading-7 text-slate-500">
          Selected version: V
          {selectedRevision.version}.
          The PDF printout uses this version,
          not the current editable draft.
          No email is sent.
        </p>
      </div>
    </main>
  );
}

export default function BuyerPreviewPage(
  props: Props
) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 px-6 py-24 text-center text-slate-500">
          Loading quotation version...
        </div>
      }
    >
      <BuyerPreviewContent {...props} />
    </Suspense>
  );
}
