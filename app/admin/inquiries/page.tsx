
import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { formatRfqReference } from "@/lib/rfq-reference";
import SignOutButton from "@/components/admin/SignOutButton";

export const metadata: Metadata = {
  title: "Inquiry Management",
  robots: {
    index: false,
    follow: false,
  },
};

function formatDate(date: Date): string {
  return (
    date.toISOString().slice(0, 16).replace("T", " ") +
    " UTC"
  );
}

function getStatusStyle(status: string): string {
  switch (status) {
    case "NEW":
      return "bg-blue-100 text-blue-800";

    case "REVIEWING":
      return "bg-amber-100 text-amber-900";

    case "QUOTED":
      return "bg-emerald-100 text-emerald-800";

    case "CLOSED":
      return "bg-slate-100 text-slate-700";

    default:
      return "bg-slate-100 text-slate-700";
  }
}

async function InquiryListContent() {
  await requirePermission("crm.manage");

  const [totalCount, inquiries] = await Promise.all([
    prisma.inquiry.count(),

    prisma.inquiry.findMany({
      take: 50,
      orderBy: {
        createdAt: "desc",
      },
      include: {
        company: true,
        contact: true,
        items: true,
      },
    }),
  ]);

  return (
    <main className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-7xl px-5 py-10 sm:px-6 lg:py-14">

        {/* Page Header */}
        <div className="flex flex-col gap-5 border-b border-slate-200 pb-8 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <Link
              href="/admin"
              className="text-sm font-semibold text-blue-600 hover:text-blue-800"
            >
              ← Back to Dashboard
            </Link>


            <h1 className="mt-3 text-3xl font-bold text-[#102A43] sm:text-4xl">
              Inquiry Management
            </h1>
          </div>

          <SignOutButton />
        </div>

        {/* Summary */}
        <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
                Total Inquiry Records
              </p>

              <p className="mt-3 text-4xl font-bold text-[#102A43]">
                {totalCount}
              </p>

              <p className="mt-2 text-xs text-slate-500">
                Showing {inquiries.length} recent
                records (maximum 50).
              </p>
            </div>

            <Link
              href="/rfq"
              className="inline-flex items-center justify-center rounded-lg border border-slate-300 px-4 py-3 text-sm font-semibold text-[#102A43] transition hover:bg-slate-50"
            >
              View RFQ Form →
            </Link>
          </div>
        </section>

        {/* Inquiry Table */}
        <section className="mt-7 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-6 py-5">
            <h2 className="text-lg font-bold text-[#102A43]">
              Customer Inquiries
            </h2>

            <p className="mt-2 text-sm text-slate-500">
              Each inquiry has a unique business
              reference for sales communication.
            </p>
          </div>

          {inquiries.length === 0 ? (
            <div className="p-10 text-center">
              <p className="font-bold text-[#102A43]">
                No inquiries yet
              </p>

              <p className="mt-3 text-sm text-slate-500">
                Submitted RFQs will appear here.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1100px] text-left text-sm">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-5 py-4 font-semibold">
                      RFQ Reference
                    </th>

                    <th className="px-5 py-4 font-semibold">
                      Company
                    </th>

                    <th className="px-5 py-4 font-semibold">
                      Contact
                    </th>

                    <th className="px-5 py-4 font-semibold">
                      Products
                    </th>

                    <th className="px-5 py-4 font-semibold">
                      Status
                    </th>

                    <th className="px-5 py-4 font-semibold">
                      Submitted
                    </th>

                    <th className="px-5 py-4 text-right font-semibold">
                      Actions
                    </th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100">
                  {inquiries.map((inquiry) => {
                    const reference = formatRfqReference(
                      inquiry.referenceSeq,
                      inquiry.createdAt
                    );

                    return (
                      <tr
                        key={inquiry.id}
                        className="align-top transition hover:bg-slate-50"
                      >
                        {/* RFQ Reference */}
                        <td className="px-5 py-5">
                          <Link
                            href={`/admin/inquiries/${inquiry.id}`}
                            className="whitespace-nowrap font-bold text-blue-700 hover:text-blue-900 hover:underline"
                          >
                            {reference}
                          </Link>
                        </td>

                        {/* Company */}
                        <td className="px-5 py-5">
                          <p className="font-bold text-[#102A43]">
                            {inquiry.company.name}
                          </p>

                          <p className="mt-2 text-xs text-slate-500">
                            {inquiry.company.country}
                          </p>
                        </td>

                        {/* Contact */}
                        <td className="px-5 py-5">
                          <p className="font-semibold text-slate-800">
                            {inquiry.contact.fullName}
                          </p>

                          <p className="mt-2 max-w-52 break-all text-xs text-slate-500">
                            {inquiry.contact.email}
                          </p>
                        </td>

                        {/* Requested Products */}
                        <td className="px-5 py-5">
                          {inquiry.items.length > 0 ? (
                            <ul className="space-y-2">
                              {inquiry.items.map((item) => (
                                <li
                                  key={item.id}
                                  className="text-xs font-semibold text-slate-700"
                                >
                                  {item.modelSnapshot ??
                                    "Unspecified"}
                                  {" × "}
                                  {item.quantity}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <span className="text-xs text-slate-400">
                              Not specified
                            </span>
                          )}
                        </td>

                        {/* Status */}
                        <td className="px-5 py-5">
                          <span
                            className={`inline-flex rounded-full px-3 py-1 text-xs font-bold ${getStatusStyle(
                              inquiry.status
                            )}`}
                          >
                            {inquiry.status}
                          </span>
                        </td>

                        {/* Date */}
                        <td className="px-5 py-5 text-xs text-slate-500">
                          {formatDate(inquiry.createdAt)}
                        </td>

                        {/* Actions */}
                        <td className="px-5 py-5 text-right">
                          <Link
                            href={`/admin/inquiries/${inquiry.id}`}
                            className="inline-flex items-center justify-center whitespace-nowrap rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-xs font-bold text-blue-700 transition hover:border-blue-400 hover:bg-blue-100"
                          >
                            View Details →
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <p className="mt-7 text-xs leading-6 text-slate-500">
          RFQ references identify inquiries only.
          They do not represent confirmed orders,
          accepted quotations or payment records.
        </p>
      </div>
    </main>
  );
}

export default function AdminInquiriesPage() {
  return (
    <Suspense
      fallback={
        <div
          role="status"
          className="min-h-[70vh] bg-slate-50 px-6 py-20 text-center text-sm text-slate-500"
        >
          Verifying administrator access
          and loading inquiries...
        </div>
      }
    >
      <InquiryListContent />
    </Suspense>
  );
}
