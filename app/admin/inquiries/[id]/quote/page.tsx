
import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { formatRfqReference } from "@/lib/rfq-reference";
import QuotationEditor from "@/components/admin/QuotationEditor";

export const metadata: Metadata = {
  title: "Quotation Draft",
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

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function QuotationContent({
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
      include: {
        company: true,
        contact: true,
        items: true,
        quotation: {
          include: {
            lines: {
              orderBy: {
                position: "asc",
              },
            },
          },
        },
      },
    });

  if (!inquiry) {
    notFound();
  }

  const rfqReference =
    formatRfqReference(
      inquiry.referenceSeq,
      inquiry.createdAt
    );

  const quotationNumber =
    `${rfqReference}-Q01`;

  const quote = inquiry.quotation;

  const initialRows =
    quote && quote.lines.length > 0
      ? quote.lines.map((line) => ({
          modelCode:
            line.modelCode ?? "",
          description:
            line.description,
          quantity:
            String(line.quantity),
          unitPrice:
            line.unitPrice?.toString() ??
            "",
        }))
      : inquiry.items.length > 0
        ? inquiry.items.map((item) => ({
            modelCode:
              item.modelSnapshot ?? "",
            description:
              item.productNameSnapshot ??
              item.modelSnapshot ??
              "Custom project",
            quantity:
              String(item.quantity),
            unitPrice: "",
          }))
        : [
            {
              modelCode: "",
              description:
                "Custom project requirements",
              quantity: "1",
              unitPrice: "",
            },
          ];

  const initialQuote = {
    currency:
      quote?.currency ?? "USD",

    incoterm:
      quote?.incoterm ?? "",

    deliveryPlace:
      quote?.deliveryPlace ?? "",

    leadTime:
      quote?.leadTime ?? "",

    paymentTerms:
      quote?.paymentTerms ?? "",

    validUntil:
      quote?.validUntil
        ?.toISOString()
        .slice(0, 10) ?? "",

    notes:
      quote?.notes ?? "",

    status:
      quote?.status ?? "DRAFT",
  };

  return (
    <main className="min-h-screen bg-[#F7F9FC]">
      <div className="mx-auto max-w-7xl px-5 py-10 sm:px-6 lg:py-14">

        {/* Introduction */}
        <div className="grid gap-7 border-b border-slate-200 pb-9 lg:grid-cols-[1fr_300px]">
          <div>
            <Link
              href={`/admin/inquiries/${id}`}
              className="text-sm font-bold text-blue-700 hover:underline"
            >
              ← Back to Inquiry
            </Link>

            <p className="mt-7 text-xs font-bold uppercase tracking-widest text-blue-600">
              GLOBAL ROBOTICS / SALES
            </p>

            <h1 className="mt-4 text-4xl font-bold text-[#102A43]">
              Quotation Workspace
            </h1>

            <p className="mt-4 max-w-2xl text-sm leading-8 text-slate-600">
              Prepare and maintain a commercial
              quotation draft linked to an
              existing customer enquiry.
            </p>
          </div>

          <aside className="rounded-2xl bg-[#102A43] p-6 text-white">
            <p className="text-xs font-bold uppercase tracking-widest text-blue-300">
              LINKED INQUIRY
            </p>

            <p className="mt-4 break-words font-mono text-lg font-bold">
              {rfqReference}
            </p>

            <p className="mt-4 text-xs leading-7 text-slate-300">
              RFQ Status: {inquiry.status}
            </p>

            <p className="mt-2 text-xs leading-7 text-slate-300">
              Quotation:
              {" "}
              {quote ? "Saved draft" : "Not saved yet"}
            </p>
          </aside>
        </div>

        {/* Customer information */}
        <section className="my-9 grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
              COMPANY
            </p>

            <p className="mt-3 break-words text-sm font-bold text-[#102A43]">
              {inquiry.company.name}
            </p>

            <p className="mt-2 text-xs text-slate-500">
              {inquiry.company.country}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
              CONTACT
            </p>

            <p className="mt-3 text-sm font-bold text-[#102A43]">
              {inquiry.contact.fullName}
            </p>

            <p className="mt-2 break-all text-xs text-slate-500">
              {inquiry.contact.email}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
              REQUEST
            </p>

            <p className="mt-3 text-sm font-bold text-[#102A43]">
              {inquiry.items.length} requested product line(s)
            </p>

            <p className="mt-2 text-xs text-slate-500">
              Submitted{" "}
              {inquiry.createdAt
                .toISOString()
                .slice(0, 10)}
            </p>
          </div>
        </section>

        {inquiry.source === "WEBSITE_DEMO" && (
          <div className="mb-8 rounded-xl border border-amber-200 bg-amber-50 p-5">
            <p className="text-sm font-bold text-amber-900">
              Demonstration Inquiry
            </p>

            <p className="mt-2 text-sm leading-7 text-amber-800">
              This RFQ originated from a
              demonstration workflow.
              Use the quotation only for
              internal testing. Do not treat
              these values as verified
              commercial pricing.
            </p>
          </div>
        )}

        <QuotationEditor
          inquiryId={id}
          quotationNumber={quotationNumber}
          initialRows={initialRows}
          initialQuote={initialQuote}
        />

        <div className="mt-10 border-t border-slate-200 pt-7">
          <Link
            href="/admin/inquiries"
            className="text-sm font-bold text-blue-700 hover:underline"
          >
            ← Return to Inquiry Management
          </Link>
        </div>
      </div>
    </main>
  );
}

export default function QuotationPage({
  params,
}: Props) {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-slate-50 px-6 py-24 text-center text-sm text-slate-500">
          Loading quotation workspace...
        </main>
      }
    >
      <QuotationContent params={params} />
    </Suspense>
  );
}
