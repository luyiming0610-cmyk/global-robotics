
import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";

import {
  formatQuotationMoney,
  priceToCents,
} from "@/lib/quotation-review";

export const metadata: Metadata = {
  title: "Quotation History | Global Robotics",
  robots: {
    index: false,
    follow: false,
  },
};

type Props = {
  params: Promise<{
    id: string;
  }>;
};

type HistoricalLine = {
  modelCode: string;
  description: string;
  quantity: number;
  unitPrice: string | null;
};

type HistoricalSnapshot = {
  quotationNumber: string;
  companyName: string;
  contactName: string;
  currency: string;
  incoterm: string;
  deliveryPlace: string;
  leadTime: string;
  paymentTerms: string;
  validUntil: string;
  lines: HistoricalLine[];
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function objectOf(
  value: unknown
): Record<string, unknown> {
  if (
    value &&
    typeof value === "object" &&
    !Array.isArray(value)
  ) {
    return value as Record<string, unknown>;
  }

  return {};
}

function stringOf(
  value: unknown,
  fallback = "—"
): string {
  return typeof value === "string" &&
    value.trim().length > 0
    ? value
    : fallback;
}

function snapshotOf(
  value: unknown
): HistoricalSnapshot {
  const data = objectOf(value);

  const rawLines = Array.isArray(data.lines)
    ? data.lines
    : [];

  const lines = rawLines.map(
    (value): HistoricalLine => {
      const item = objectOf(value);

      const rawQuantity = item.quantity;
      const quantity =
        typeof rawQuantity === "number" &&
        Number.isSafeInteger(rawQuantity)
          ? rawQuantity
          : 0;

      return {
        modelCode:
          stringOf(item.modelCode, ""),
        description:
          stringOf(item.description),
        quantity,
        unitPrice:
          typeof item.unitPrice === "string"
            ? item.unitPrice
            : null,
      };
    }
  );

  return {
    quotationNumber:
      stringOf(data.quotationNumber),

    companyName:
      stringOf(data.companyName),

    contactName:
      stringOf(data.contactName),

    currency:
      stringOf(data.currency, "USD"),

    incoterm:
      stringOf(data.incoterm),

    deliveryPlace:
      stringOf(data.deliveryPlace),

    leadTime:
      stringOf(data.leadTime),

    paymentTerms:
      stringOf(data.paymentTerms),

    validUntil:
      stringOf(data.validUntil),

    lines,
  };
}

function lineCents(
  price: string | null
): bigint | null {
  if (price === null) {
    return null;
  }

  return priceToCents({
    toString: () => price,
  });
}

function snapshotSubtotal(
  snapshot: HistoricalSnapshot
): bigint | null {
  let total = BigInt(0);

  for (const line of snapshot.lines) {
    const price = lineCents(
      line.unitPrice
    );

    if (
      price === null ||
      !Number.isSafeInteger(
        line.quantity
      ) ||
      line.quantity < 1
    ) {
      return null;
    }

    total +=
      price * BigInt(line.quantity);
  }

  return snapshot.lines.length > 0
    ? total
    : null;
}

function formatTimestamp(
  date: Date
): string {
  return new Intl.DateTimeFormat(
    "en-GB",
    {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "UTC",
    }
  ).format(date) + " UTC";
}

async function HistoryContent({
  params,
}: Props) {
  await requirePermission("sales.manage");

  const { id } = await params;

  if (!UUID_RE.test(id)) {
    notFound();
  }

  const inquiry =
    await prisma.inquiry.findUnique({
      where: { id },

      select: {
        id: true,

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

              include: {
                reviewedBy: {
                  select: {
                    name: true,
                    email: true,
                  },
                },
              },
            },

            activities: {
              orderBy: {
                createdAt: "desc",
              },

              include: {
                actor: {
                  select: {
                    name: true,
                    email: true,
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

  const quote =
    inquiry.quotation;

  const base =
    `/admin/inquiries/${id}/quote`;

  return (
    <main className="min-h-screen bg-[#F7F9FC]">
      <div className="mx-auto max-w-7xl px-5 py-10 sm:px-6 lg:py-14">

        <Link
          href={base}
          className="text-sm font-bold text-blue-700 hover:underline"
        >
          ← Back to Quotation
        </Link>

        <div className="mt-8 grid gap-6 border-b border-slate-200 pb-10 lg:grid-cols-[1fr_300px]">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
              SALES / VERSION CONTROL
            </p>

            <h1 className="mt-4 text-4xl font-bold text-[#102A43]">
              Quotation History
            </h1>

            <p className="mt-4 max-w-2xl text-sm leading-8 text-slate-600">
              Review historical pricing snapshots
              and internal workflow activity.
              Saved versions are read-only.
            </p>

            <p className="mt-4 text-sm text-slate-500">
              Customer:{" "}
              <strong className="text-[#102A43]">
                {inquiry.company.name}
              </strong>
            </p>
          </div>

          <div className="rounded-2xl bg-[#102A43] p-6 text-white">
            <p className="text-xs font-bold uppercase tracking-widest text-blue-300">
              CURRENT QUOTATION
            </p>

            <p className="mt-4 break-all font-mono text-sm font-bold">
              {quote?.quotationNumber ??
                "Not created"}
            </p>

            <p className="mt-4 text-sm">
              Current status:{" "}
              <strong>
                {quote?.status ?? "NONE"}
              </strong>
            </p>

            <p className="mt-3 text-sm">
              Reviewed versions:{" "}
              <strong>
                {quote?.revisions.length ?? 0}
              </strong>
            </p>
          </div>
        </div>

        {/* Historical snapshots */}
        <section className="mt-10">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
                SAVED REVISIONS
              </p>

              <h2 className="mt-3 text-2xl font-bold text-[#102A43]">
                Reviewed Versions
              </h2>
            </div>

            <Link
              href={`${base}/review`}
              className="rounded-lg border border-slate-200 bg-white px-5 py-3 text-sm font-bold"
              style={{ color: "#102A43" }}
            >
              Open Current Review →
            </Link>
          </div>

          {!quote ||
          quote.revisions.length === 0 ? (
            <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-white p-8">
              <h3 className="text-lg font-bold text-[#102A43]">
                No reviewed versions recorded yet
              </h3>

              <p className="mt-3 text-sm leading-8 text-slate-600">
                After this feature was installed,
                each successful DRAFT-to-READY
                review creates a historical
                snapshot. Older quotations are
                not reconstructed automatically.
              </p>
            </div>
          ) : (
            <div className="mt-6 space-y-5">
              {quote.revisions.map(
                (revision) => {
                  const snapshot =
                    snapshotOf(
                      revision.snapshot
                    );

                  const subtotal =
                    snapshotSubtotal(
                      snapshot
                    );

                  return (
                    <details
                      key={revision.id}
                      className="group overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
                    >
                      <summary className="cursor-pointer list-none p-6 sm:p-8">
                        <div className="flex flex-wrap items-center justify-between gap-5">
                          <div>
                            <span className="inline-flex rounded-full bg-blue-100 px-4 py-2 text-xs font-bold text-blue-800">
                              Version V{revision.version}
                            </span>

                            <p className="mt-4 font-mono text-sm font-bold text-[#102A43]">
                              {snapshot.quotationNumber}
                            </p>

                            <p className="mt-2 text-xs leading-6 text-slate-500">
                              Reviewed by{" "}
                              {revision.reviewedBy.name}
                              {" · "}
                              {formatTimestamp(
                                revision.createdAt
                              )}
                            </p>
                          </div>

                          <div className="text-left sm:text-right">
                            <p className="text-xl font-bold text-[#102A43]">
                              {subtotal === null
                                ? "Subtotal unavailable"
                                : formatQuotationMoney(
                                    subtotal,
                                    snapshot.currency
                                  )}
                            </p>

                            <p className="mt-2 text-xs font-bold text-blue-600">
                              Show / Hide Details
                            </p>
                          </div>
                        </div>
                      </summary>

                      <div className="border-t border-slate-200 px-6 pb-7 pt-6 sm:px-8">
                        <div className="grid gap-5 sm:grid-cols-2">
                          {[
                            [
                              "Company",
                              snapshot.companyName,
                            ],
                            [
                              "Contact",
                              snapshot.contactName,
                            ],
                            [
                              "Currency",
                              snapshot.currency,
                            ],
                            [
                              "Incoterm",
                              snapshot.incoterm,
                            ],
                            [
                              "Named Place",
                              snapshot.deliveryPlace,
                            ],
                            [
                              "Lead Time",
                              snapshot.leadTime,
                            ],
                            [
                              "Payment Terms",
                              snapshot.paymentTerms,
                            ],
                            [
                              "Valid Until",
                              snapshot.validUntil,
                            ],
                          ].map(([label, value]) => (
                            <div key={label}>
                              <p className="text-xs font-bold uppercase tracking-widest text-slate-500">
                                {label}
                              </p>

                              <p className="mt-2 text-sm leading-7 text-[#102A43]">
                                {value}
                              </p>
                            </div>
                          ))}
                        </div>

                        <h3 className="mt-8 text-base font-bold text-[#102A43]">
                          Historical Line Items
                        </h3>

                        <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200">
                          <table className="w-full min-w-[540px] text-left text-sm">
                            <thead className="bg-slate-100 text-xs text-slate-600">
                              <tr>
                                <th className="px-4 py-4">
                                  Product
                                </th>
                                <th className="px-4 py-4 text-right">
                                  Qty
                                </th>
                                <th className="px-4 py-4 text-right">
                                  Unit Price
                                </th>
                                <th className="px-4 py-4 text-right">
                                  Amount
                                </th>
                              </tr>
                            </thead>

                            <tbody>
                              {snapshot.lines.map(
                                (line, index) => {
                                  const price =
                                    lineCents(
                                      line.unitPrice
                                    );

                                  const amount =
                                    price === null
                                      ? null
                                      : price *
                                        BigInt(
                                          line.quantity
                                        );

                                  return (
                                    <tr
                                      key={index}
                                      className="border-t border-slate-100"
                                    >
                                      <td className="px-4 py-4">
                                        <p className="font-semibold text-[#102A43]">
                                          {line.description}
                                        </p>

                                        {line.modelCode && (
                                          <p className="mt-1 font-mono text-xs text-slate-500">
                                            {line.modelCode}
                                          </p>
                                        )}
                                      </td>

                                      <td className="px-4 py-4 text-right">
                                        {line.quantity}
                                      </td>

                                      <td className="px-4 py-4 text-right">
                                        {price === null
                                          ? "Pending"
                                          : formatQuotationMoney(
                                              price,
                                              snapshot.currency
                                            )}
                                      </td>

                                      <td className="px-4 py-4 text-right font-bold">
                                        {amount === null
                                          ? "Pending"
                                          : formatQuotationMoney(
                                              amount,
                                              snapshot.currency
                                            )}
                                      </td>
                                    </tr>
                                  );
                                }
                              )}
                            </tbody>
                          </table>
                        </div>

                        <p className="mt-5 text-xs leading-6 text-slate-500">
                          This version is a historical
                          internal record. It cannot be
                          edited or emailed from here.
                        </p>
                      </div>
                    </details>
                  );
                }
              )}
            </div>
          )}
        </section>

        {/* Activity log */}
        <section className="mt-14 border-t border-slate-200 pt-10">
          <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
            OPERATION LOG
          </p>

          <h2 className="mt-3 text-2xl font-bold text-[#102A43]">
            Review Activity
          </h2>

          <div className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white">
            {!quote ||
            quote.activities.length === 0 ? (
              <p className="p-7 text-sm leading-7 text-slate-500">
                No review or reopen events have
                been recorded since the history
                module was enabled.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {quote.activities.map(
                  (activity) => (
                    <div
                      key={activity.id}
                      className="grid gap-3 px-6 py-5 sm:grid-cols-[1fr_auto]"
                    >
                      <div>
                        <p className="text-sm font-bold text-[#102A43]">
                          {activity.action ===
                          "MARKED_READY"
                            ? "Quotation Marked Ready"
                            : activity.action ===
                                "REOPENED_DRAFT"
                              ? "Draft Reopened"
                              : activity.action}
                        </p>

                        <p className="mt-2 text-sm text-slate-600">
                          {activity.details ??
                            "Internal workflow action"}
                        </p>

                        <p className="mt-2 text-xs text-slate-500">
                          By{" "}
                          {activity.actor.name}
                        </p>
                      </div>

                      <p className="text-xs text-slate-500">
                        {formatTimestamp(
                          activity.createdAt
                        )}
                      </p>
                    </div>
                  )
                )}
              </div>
            )}
          </div>
        </section>

        <p className="mt-8 text-xs leading-7 text-slate-500">
          Historical records are available only
          in the administrator workspace.
          They do not represent supplier
          authorization or customer acceptance.
        </p>
      </div>
    </main>
  );
}

export default function QuotationHistoryPage(
  props: Props
) {
  return (
    <Suspense
      fallback={
        <div
          role="status"
          className="min-h-screen bg-slate-50 px-6 py-20 text-center text-sm text-slate-500"
        >
          Loading quotation history...
        </div>
      }
    >
      <HistoryContent {...props} />
    </Suspense>
  );
}
