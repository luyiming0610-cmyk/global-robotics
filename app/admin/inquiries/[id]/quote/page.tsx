import { T as FinalUiText } from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { T } from "@/components/i18n/LanguageProvider";
import { companyScope } from "@/lib/company-scope";

import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { formatRfqReference } from "@/lib/rfq-reference";
import QuotationEditor from "@/components/admin/QuotationEditor";
import CpqQuotationDraft from "@/components/admin/CpqQuotationDraft";
import { boundDraftAmount } from "@/lib/cpq-quotation-draft";
import { commercialTotals, readManualOverride, type ManualOverride } from "@/lib/cpq-commercial";
import { manualAmount, readFrozenConfiguration } from "@/lib/cpq-quotation-contract";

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
  searchParams: Promise<{ cpq?: string }>;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function QuotationContent({ params, searchParams }: Props) {
  const session = await requirePermission("sales.manage");

  const [{ id }, query] = await Promise.all([params, searchParams]);

  if (!UUID_RE.test(id)) {
    notFound();
  }

  const inquiry = await prisma.inquiry.findFirst({
    where: { id, company: { is: companyScope(session.user) } },
    include: {
      company: true,
      contact: true,
      items: { orderBy: { id: "asc" }, include: { cpqConfiguration: true } },
      quotation: {
        include: {
          cpqDraft: true,
          lines: {
            include: { cpqBinding: { include: { pricingSnapshot: true } } },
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

  const rfqReference = formatRfqReference(inquiry.referenceSeq, inquiry.createdAt);

  const quotationNumber = `${rfqReference}-Q01`;

  const quote = inquiry.quotation;

  const configured = inquiry.items.some((item) => item.cpqConfiguration);
  let cpqData: {
    override: ManualOverride | null;
    currencies: string[];
    currency: string;
    rows: Parameters<typeof CpqQuotationDraft>[0]["rows"];
    totals: Parameters<typeof CpqQuotationDraft>[0]["totals"];
  } | null = null;
  if (configured) {
    try {
      const currencies = [
        ...new Set(
          inquiry.items.flatMap((item) =>
            item.cpqConfiguration
              ? [readFrozenConfiguration(item.cpqConfiguration.payload).currency]
              : [],
          ),
        ),
      ];
      const currency = currencies[0] ?? "USD";
      const override = quote?.cpqDraft
        ? readManualOverride(quote.cpqDraft.commercialOverride)
        : null;
      const rows = inquiry.items.map((item) => {
        const frozen = item.cpqConfiguration
          ? readFrozenConfiguration(item.cpqConfiguration.payload)
          : null;
        const line = quote?.cpqDraft
          ? quote.lines.find((row) => row.inquiryItemId === item.id)
          : null;
        if (
          line &&
          (!!line.cpqBinding !== (!override && !!frozen) ||
            line.quantity !== item.quantity ||
            quote?.currency !== currency)
        )
          throw Error("INVALID_DRAFT_BINDING");
        return {
          id: item.id,
          name: item.productNameSnapshot ?? item.modelSnapshot ?? "Custom project",
          quantity: item.quantity,
          configured: !!frozen,
          options: frozen?.options.map(({ key, label, units }) => ({ key, label, units })) ?? [],
          manualPrice: !frozen ? (line?.unitPrice?.toString() ?? "") : "",
          amount: line
            ? override
              ? line.unitPrice
                ? manualAmount(line.quantity, line.unitPrice.toString())
                : null
              : boundDraftAmount(line, inquiry.companyId, currency, frozen, id)
            : null,
        };
      });
      if (
        quote?.cpqDraft &&
        (quote.lines.length !== rows.length ||
          new Set(quote.lines.map((line) => line.inquiryItemId)).size !== rows.length)
      )
        throw Error("INVALID_DRAFT_BINDING");
      cpqData = {
        currency,
        currencies,
        rows,
        override,
        totals: commercialTotals(
          rows.map((row) => row.amount),
          override,
        ),
      };
    } catch {
      cpqData = null;
    }
  }

  const initialRows =
    quote && quote.lines.length > 0
      ? quote.lines.map((line) => ({
          inquiryItemId: line.inquiryItemId ?? "",
          modelCode: line.modelCode ?? "",
          description: line.description,
          quantity: String(line.quantity),
          unitPrice: line.unitPrice?.toString() ?? "",
        }))
      : inquiry.items.length > 0
        ? inquiry.items.map((item) => ({
            inquiryItemId: item.id,
            modelCode: item.modelSnapshot ?? "",
            description: item.productNameSnapshot ?? item.modelSnapshot ?? "Custom project",
            quantity: String(item.quantity),
            unitPrice: "",
          }))
        : [
            {
              inquiryItemId: "",
              modelCode: "",
              description: "Custom project requirements",
              quantity: "1",
              unitPrice: "",
            },
          ];

  const initialQuote = {
    currency: quote?.currency ?? "USD",

    incoterm: quote?.incoterm ?? "",

    deliveryPlace: quote?.deliveryPlace ?? "",

    leadTime: quote?.leadTime ?? "",

    paymentTerms: quote?.paymentTerms ?? "",

    validUntil: quote?.validUntil?.toISOString().slice(0, 10) ?? "",

    notes: quote?.notes ?? "",

    status: quote?.status ?? "DRAFT",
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
              <AdminUiText k={"← Back to Inquiry"} />
            </Link>

            <p className="mt-7 text-xs font-bold uppercase tracking-widest text-blue-600">
              <AdminUiText k={"GLOBAL ROBOTICS / SALES"} />
            </p>

            <h1 className="mt-4 text-4xl font-bold text-[#102A43]">
              <T k="Quotation Workspace" />
            </h1>

            <p className="mt-4 max-w-2xl text-sm leading-8 text-slate-600">
              <AdminUiText
                k={
                  "Prepare and maintain a commercial quotation draft linked to an existing customer enquiry."
                }
              />
            </p>
          </div>

          <aside className="rounded-2xl bg-[#102A43] p-6 text-white">
            <p className="text-xs font-bold uppercase tracking-widest text-blue-300">
              <T k="LINKED INQUIRY" />
            </p>

            <p className="mt-4 break-words font-mono text-lg font-bold">{rfqReference}</p>

            <p className="mt-4 text-xs leading-7 text-slate-300">
              <AdminUiText k={"RFQ Status:"} /> {inquiry.status}
            </p>

            <p className="mt-2 text-xs leading-7 text-slate-300">
              <AdminUiText k={"Quotation:"} />{" "}
              {quote ? <FinalUiText k={"Saved draft"} /> : <FinalUiText k={"Not saved yet"} />}
            </p>
          </aside>
        </div>

        {/* Customer information */}
        <section className="my-9 grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
              <T k="COMPANY" />
            </p>

            <p className="mt-3 break-words text-sm font-bold text-[#102A43]">
              {inquiry.company.name}
            </p>

            <p className="mt-2 text-xs text-slate-500">{inquiry.company.country}</p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
              <T k="CONTACT" />
            </p>

            <p className="mt-3 text-sm font-bold text-[#102A43]">{inquiry.contact.fullName}</p>

            <p className="mt-2 break-all text-xs text-slate-500">{inquiry.contact.email}</p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
              <T k="REQUEST" />
            </p>

            <p className="mt-3 text-sm font-bold text-[#102A43]">
              {inquiry.items.length} <AdminUiText k={"requested product line(s)"} />
            </p>

            <p className="mt-2 text-xs text-slate-500">
              <AdminUiText k={"Submitted"} /> {inquiry.createdAt.toISOString().slice(0, 10)}
            </p>
          </div>
        </section>

        {inquiry.source === "WEBSITE_DEMO" && (
          <div className="mb-8 rounded-xl border border-amber-200 bg-amber-50 p-5">
            <p className="text-sm font-bold text-amber-900">
              <T k="Demonstration Inquiry" />
            </p>

            <p className="mt-2 text-sm leading-7 text-amber-800">
              <AdminUiText
                k={
                  "This RFQ originated from a demonstration workflow. Use the quotation only for internal testing. Do not treat these values as verified commercial pricing."
                }
              />
            </p>
          </div>
        )}

        {configured ? (
          cpqData ? (
            <CpqQuotationDraft
              canOverride={String(session.user.role ?? "")
                .split(",")
                .map((r) => r.trim())
                .includes("admin")}
              override={cpqData.override}
              inquiryId={id}
              editToken={quote?.cpqDraft?.editToken ?? "NEW"}
              locked={!!quote && (!quote.cpqDraft || quote.status !== "DRAFT")}
              currency={cpqData.currency}
              currencies={cpqData.currencies}
              notice={query.cpq}
              terms={initialQuote}
              rows={cpqData.rows}
              totals={cpqData.totals}
            />
          ) : (
            <p role="alert" className="rounded border p-4">
              Configured draft data is unavailable. Existing records have been preserved.
            </p>
          )
        ) : (
          <QuotationEditor
            inquiryId={id}
            quotationNumber={quotationNumber}
            initialRows={initialRows}
            initialQuote={initialQuote}
            inquiryItems={inquiry.items.map((item) => ({
              id: item.id,
              label: `${item.modelSnapshot ?? "Custom project"} · ${item.productNameSnapshot ?? ""}`,
            }))}
          />
        )}

        <div className="mt-10 border-t border-slate-200 pt-7">
          <Link href="/admin/inquiries" className="text-sm font-bold text-blue-700 hover:underline">
            <AdminUiText k={"← Return to Inquiry Management"} />
          </Link>
        </div>
      </div>
    </main>
  );
}

export default function QuotationPage({ params, searchParams }: Props) {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-slate-50 px-6 py-24 text-center text-sm text-slate-500">
          <T k="Loading quotation workspace..." />
        </main>
      }
    >
      <QuotationContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
