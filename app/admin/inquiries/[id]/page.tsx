import {
  T as FinalUiText,
  LocalizedOption as FinalUiOption,
  LocalizedElement as FinalUiElement,
} from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import QuotationDeliveryHistory from "@/components/admin/QuotationDeliveryHistory";

import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { companyScope } from "@/lib/company-scope";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { formatRfqReference } from "@/lib/rfq-reference";
import SignOutButton from "@/components/admin/SignOutButton";

export const metadata: Metadata = {
  title: "Inquiry Details",
  robots: {
    index: false,
    follow: false,
  },
};

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ followup?: string }>;
};

type InquiryStatus = "NEW" | "REVIEWING" | "QUOTED" | "CLOSED";

const statusOptions: {
  value: InquiryStatus;
  label: string;
}[] = [
  { value: "NEW", label: "New" },
  { value: "REVIEWING", label: "Under Review" },
  { value: "QUOTED", label: "Quoted" },
  { value: "CLOSED", label: "Closed" },
];

const statusStyles: Record<InquiryStatus, string> = {
  NEW: "bg-blue-100 text-blue-800",
  REVIEWING: "bg-amber-100 text-amber-900",
  QUOTED: "bg-emerald-100 text-emerald-800",
  CLOSED: "bg-slate-100 text-slate-700",
};

const allowedChannels = ["EMAIL", "PHONE", "WHATSAPP", "MEETING", "OTHER"] as const;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

function formatDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Server Action:
 * Update an inquiry's business status.
 */
async function updateInquiryStatus(formData: FormData) {
  "use server";

  const session = await requirePermission("inquiries.manage");

  const inquiryId = formData.get("inquiryId");
  const nextStatus = formData.get("status");

  if (typeof inquiryId !== "string" || !uuidPattern.test(inquiryId)) {
    throw new Error("Invalid inquiry ID.");
  }

  if (
    nextStatus !== "NEW" &&
    nextStatus !== "REVIEWING" &&
    nextStatus !== "QUOTED" &&
    nextStatus !== "CLOSED"
  ) {
    throw new Error("Invalid inquiry status.");
  }

  const result = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
    const actor = await tx.user.findUnique({
      where: { id: session.user.id },
      select: { id: true, role: true, banned: true },
    });
    if (!actor || actor.banned || !hasAdminPermission(actor.role, "inquiries.manage"))
      throw new Error("Not authorized.");
    return tx.inquiry.updateMany({
      where: { id: inquiryId, company: { is: companyScope(actor) } },
      data: { status: nextStatus },
    });
  });

  if (result.count === 0) {
    throw new Error("Inquiry not found.");
  }

  revalidatePath("/admin");
  revalidatePath("/admin/inquiries");
  revalidatePath(`/admin/inquiries/${inquiryId}`);
}

/**
 * Server Action:
 * Create an internal sales follow-up record.
 *
 * This does not send emails or contact buyers.
 */
async function createFollowUp(formData: FormData) {
  "use server";

  const session = await requirePermission("inquiries.manage");

  const inquiryId = formData.get("inquiryId");
  const rawChannel = formData.get("channel");
  const rawNote = formData.get("note");
  const rawNextDate = formData.get("nextFollowUpOn");

  if (typeof inquiryId !== "string" || !uuidPattern.test(inquiryId)) {
    throw new Error("Invalid inquiry ID.");
  }

  if (
    typeof rawChannel !== "string" ||
    !allowedChannels.some((channel) => channel === rawChannel)
  ) {
    throw new Error("Invalid follow-up channel.");
  }

  if (typeof rawNote !== "string") {
    throw new Error("Invalid follow-up note.");
  }

  const note = rawNote.trim();

  if (note.length < 10 || note.length > 2000) {
    throw new Error("Follow-up notes must contain 10 to 2000 characters.");
  }

  if (typeof rawNextDate !== "string") {
    throw new Error("Invalid follow-up date.");
  }

  let nextFollowUpOn: Date | null = null;

  if (rawNextDate.trim() !== "") {
    const value = rawNextDate.trim();

    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new Error("Invalid date format.");
    }

    const date = new Date(`${value}T00:00:00.000Z`);

    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
      throw new Error("Invalid follow-up date.");
    }

    nextFollowUpOn = date;
  }

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
    const actor = await tx.user.findUnique({
      where: { id: session.user.id },
      select: { id: true, role: true, banned: true },
    });
    if (!actor || actor.banned || !hasAdminPermission(actor.role, "inquiries.manage"))
      throw new Error("Not authorized.");
    const existingInquiry = await tx.inquiry.findFirst({
      where: { id: inquiryId, company: { is: companyScope(actor) } },
      select: { id: true },
    });
    if (!existingInquiry) throw new Error("Inquiry not found.");
    await tx.inquiryFollowUp.create({
      data: {
        inquiryId,
        authorId: session.user.id,
        channel: rawChannel as (typeof allowedChannels)[number],
        note,
        nextFollowUpOn,
      },
    });
  });

  revalidatePath(`/admin/inquiries/${inquiryId}`);

  redirect(`/admin/inquiries/${inquiryId}?followup=saved#followups`);
}

function configurationLines(raw: unknown): string[] {
  if (!raw || typeof raw !== "object" || !("selections" in raw) || !Array.isArray(raw.selections))
    return [];
  return raw.selections.slice(0, 60).flatMap((value: unknown) => {
    if (
      !value ||
      typeof value !== "object" ||
      !("label" in value) ||
      !("units" in value) ||
      typeof value.label !== "string" ||
      typeof value.units !== "number"
    )
      return [];
    return [`${value.label} × ${value.units}`];
  });
}

async function InquiryDetailContent({ params, searchParams }: PageProps) {
  // Authenticate before reading customer records.
  const session = await requirePermission("inquiries.manage");

  const { id } = await params;
  const { followup } = await searchParams;

  if (!uuidPattern.test(id)) {
    notFound();
  }

  const inquiry = await prisma.inquiry.findFirst({
    where: { id, company: { is: companyScope(session.user) } },
    include: {
      company: true,
      contact: true,
      items: { include: { cpqConfiguration: true } },
      followUps: {
        orderBy: {
          createdAt: "desc",
        },
        include: {
          author: {
            select: {
              name: true,
            },
          },
        },
      },
    },
  });

  if (!inquiry) {
    notFound();
  }

  const referenceNumber = formatRfqReference(inquiry.referenceSeq, inquiry.createdAt);

  const currentStatus = inquiry.status as InquiryStatus;

  return (
    <main className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-7xl px-5 py-10 sm:px-6 lg:py-14">
        {/* Page Header */}
        <div className="flex flex-col gap-5 border-b border-slate-200 pb-8 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <Link
              href="/admin/inquiries"
              className="text-sm font-semibold text-blue-600 hover:text-blue-800"
            >
              <AdminUiText k={"← Back to Inquiry List"} />
            </Link>

            <h1 className="mt-3 text-3xl font-bold text-[#102A43] sm:text-4xl">
              <AdminUiText k={"Inquiry Details"} />
            </h1>

            <p className="mt-3 text-sm leading-7 text-slate-600">
              <AdminUiText
                k={"Review purchasing requirements, manage sales status and record follow-ups."}
              />
            </p>
          </div>

          <SignOutButton />
        </div>

        {hasAdminPermission(session.user.role, "sales.manage") && (
          <QuotationDeliveryHistory inquiryId={id} />
        )}
        {/* RFQ Summary */}
        <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
          <div className="flex flex-wrap items-start justify-between gap-5">
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
                <AdminUiText k={"RFQ Reference Number"} />
              </p>

              <h2 className="mt-3 break-words text-2xl font-bold text-[#102A43] sm:text-3xl">
                {referenceNumber}
              </h2>
            </div>

            <span
              className={`rounded-full px-4 py-2 text-xs font-bold ${statusStyles[currentStatus]}`}
            >
              {currentStatus}
            </span>
          </div>

          <div className="mt-7 grid gap-5 border-t border-slate-100 pt-6 sm:grid-cols-3">
            <div>
              <p className="text-xs font-semibold text-slate-500">
                <AdminUiText k={"Submitted At"} />
              </p>
              <p className="mt-2 text-sm text-slate-800">{formatDate(inquiry.createdAt)}</p>
            </div>

            <div>
              <p className="text-xs font-semibold text-slate-500">
                <AdminUiText k={"Last Updated"} />
              </p>
              <p className="mt-2 text-sm text-slate-800">{formatDate(inquiry.updatedAt)}</p>
            </div>

            <div>
              <p className="text-xs font-semibold text-slate-500">
                <AdminUiText k={"Inquiry Source"} />
              </p>
              <p className="mt-2 text-sm text-slate-800">{inquiry.source}</p>
            </div>
          </div>
        </section>

        <div className="mt-7 grid gap-7 lg:grid-cols-[minmax(0,1fr)_340px]">
          {/* Main Column */}
          <div className="min-w-0 space-y-7">
            {/* Buyer Information */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
              <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
                <AdminUiText k={"Buyer Information"} />
              </p>

              <h2 className="mt-2 border-b border-slate-100 pb-5 text-xl font-bold text-[#102A43]">
                <AdminUiText k={"Customer Information"} />
              </h2>

              <dl className="mt-6 grid gap-6 sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-semibold text-slate-500">
                    <AdminUiText k={"Company"} />
                  </dt>
                  <dd className="mt-2 break-words text-sm font-semibold text-[#102A43]">
                    <Link
                      href={`/admin/customers/${inquiry.companyId}`}
                      className="font-semibold text-blue-700 hover:underline"
                    >
                      {inquiry.company.name}
                    </Link>
                  </dd>
                </div>

                <div>
                  <dt className="text-xs font-semibold text-slate-500">
                    <AdminUiText k={"Country / Region"} />
                  </dt>
                  <dd className="mt-2 text-sm text-slate-800">{inquiry.company.country}</dd>
                </div>

                <div>
                  <dt className="text-xs font-semibold text-slate-500">
                    <AdminUiText k={"Contact Person"} />
                  </dt>
                  <dd className="mt-2 text-sm text-slate-800">{inquiry.contact.fullName}</dd>
                </div>

                <div>
                  <dt className="text-xs font-semibold text-slate-500">
                    <AdminUiText k={"Business Email"} />
                  </dt>
                  <dd className="mt-2 break-all text-sm text-slate-800">{inquiry.contact.email}</dd>
                </div>

                <div className="sm:col-span-2">
                  <dt className="text-xs font-semibold text-slate-500">
                    <AdminUiText k={"Phone / WhatsApp"} />
                  </dt>
                  <dd className="mt-2 text-sm text-slate-800">
                    {inquiry.contact.phone || <FinalUiText k={"Not provided"} />}
                  </dd>
                </div>
              </dl>
            </section>

            {/* Requested Products */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
              <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
                <AdminUiText k={"Purchasing Requirements"} />
              </p>

              <h2 className="mt-2 border-b border-slate-100 pb-5 text-xl font-bold text-[#102A43]">
                <AdminUiText k={"Requested Products"} />
              </h2>

              <div className="mt-6 space-y-3">
                {inquiry.items.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    <AdminUiText k={"No product details recorded."} />
                  </p>
                ) : (
                  inquiry.items.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50 p-5"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#102A43]">
                          {item.modelSnapshot || <FinalUiText k={"Product not specified"} />}
                        </p>

                        <p className="mt-2 text-xs leading-6 text-slate-600">
                          {item.productNameSnapshot || (
                            <FinalUiText k={"No description available"} />
                          )}
                        </p>
                        {item.requirements && (
                          <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">
                            {item.requirements}
                          </p>
                        )}
                        {item.cpqConfiguration && (
                          <div className="mt-3 rounded border border-blue-200 bg-white p-3 text-sm">
                            <h3 className="font-semibold">Requested configuration</h3>
                            {configurationLines(item.cpqConfiguration.payload).map(
                              (line, index) => (
                                <p className="break-words" key={index}>
                                  {line}
                                </p>
                              ),
                            )}
                          </div>
                        )}
                      </div>

                      <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-[#102A43]">
                        <AdminUiText k={"Qty:"} /> {item.quantity}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* Technical Requirements */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
              <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
                <AdminUiText k={"Project Details"} />
              </p>

              <h2 className="mt-2 border-b border-slate-100 pb-5 text-xl font-bold text-[#102A43]">
                <AdminUiText k={"Technical Requirements"} />
              </h2>

              <dl className="mt-6 space-y-6">
                <div>
                  <dt className="text-xs font-semibold text-slate-500">
                    <AdminUiText k={"Industry"} />
                  </dt>
                  <dd className="mt-2 text-sm text-slate-800">
                    {inquiry.industry || <FinalUiText k={"Not specified"} />}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs font-semibold text-slate-500">
                    <AdminUiText k={"Expected Purchase Timeline"} />
                  </dt>
                  <dd className="mt-2 text-sm text-slate-800">
                    {inquiry.purchaseTimeline || <FinalUiText k={"Not specified"} />}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs font-semibold text-slate-500">
                    <AdminUiText k={"Application / Technical Specifications"} />
                  </dt>
                  <dd className="mt-2 whitespace-pre-wrap break-words rounded-xl bg-slate-50 p-4 text-sm leading-7 text-slate-800">
                    {inquiry.application}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs font-semibold text-slate-500">
                    <AdminUiText k={"Additional Comments"} />
                  </dt>
                  <dd className="mt-2 whitespace-pre-wrap break-words text-sm leading-7 text-slate-800">
                    {inquiry.message || <FinalUiText k={"Not provided"} />}
                  </dd>
                </div>
              </dl>
            </section>

            {/* Follow-Up Activities */}
            <section
              id="followups"
              className="scroll-mt-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7"
            >
              <div className="border-b border-slate-100 pb-5">
                <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
                  <AdminUiText k={"Sales Activity"} />
                </p>

                <h2 className="mt-2 text-xl font-bold text-[#102A43]">
                  <AdminUiText k={"Follow-up Activity"} />
                </h2>

                <p className="mt-3 text-sm leading-6 text-slate-500">
                  <AdminUiText k={"Log communications and planned next steps for this inquiry."} />
                </p>
              </div>

              {followup === "saved" && (
                <div
                  role="status"
                  className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold text-emerald-800"
                >
                  <AdminUiText k={"Follow-up record saved successfully."} />
                </div>
              )}

              {/* Add Activity */}
              <form
                action={createFollowUp}
                className="mt-6 space-y-5 rounded-xl border border-slate-200 bg-slate-50 p-5"
              >
                <input type="hidden" name="inquiryId" value={inquiry.id} />

                <h3 className="text-base font-bold text-[#102A43]">
                  <AdminUiText k={"Add Follow-up Record"} />
                </h3>

                <div className="grid gap-5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="followup-channel"
                      className="mb-2 block text-sm font-semibold text-slate-700"
                    >
                      <AdminUiText k={"Contact Method *"} />
                    </label>

                    <select
                      id="followup-channel"
                      name="channel"
                      required
                      defaultValue="EMAIL"
                      className="w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm text-slate-800 outline-none focus:border-blue-500"
                    >
                      <FinalUiOption value="EMAIL" labelText={"Email"} />
                      <FinalUiOption value="PHONE" labelText={"Phone"} />
                      <option value="WHATSAPP">WhatsApp</option>
                      <FinalUiOption value="MEETING" labelText={"Meeting"} />
                      <FinalUiOption value="OTHER" labelText={"Other"} />
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="followup-date"
                      className="mb-2 block text-sm font-semibold text-slate-700"
                    >
                      <AdminUiText k={"Next Follow-up Date"} />
                    </label>

                    <input
                      id="followup-date"
                      name="nextFollowUpOn"
                      type="date"
                      className="w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm text-slate-800 outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="followup-note"
                    className="mb-2 block text-sm font-semibold text-slate-700"
                  >
                    <AdminUiText k={"Activity Notes *"} />
                  </label>

                  <FinalUiElement
                    as="textarea"
                    i18nFields={["placeholder"]}
                    id="followup-note"
                    name="note"
                    required
                    minLength={10}
                    maxLength={2000}
                    rows={4}
                    placeholder="Record the discussion and next action."
                    className="w-full resize-y rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm leading-7 text-slate-800 outline-none focus:border-blue-500"
                  />

                  <p className="mt-2 text-xs text-slate-500">
                    <AdminUiText
                      k={
                        "Describe what actually happened. For development tests, use fictional activity details."
                      }
                    />
                  </p>
                </div>

                <button
                  type="submit"
                  className="rounded-lg bg-blue-600 px-6 py-3 text-sm font-bold text-white transition hover:bg-blue-700"
                >
                  <AdminUiText k={"Save Follow-up"} />
                </button>
              </form>

              {/* Activity History */}
              <div className="mt-8">
                <h3 className="text-base font-bold text-[#102A43]">
                  <AdminUiText k={"Activity History"} />
                </h3>

                {inquiry.followUps.length === 0 ? (
                  <div className="mt-4 rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-500">
                    <AdminUiText
                      k={"No follow-up records yet. Saved activities will appear here."}
                    />
                  </div>
                ) : (
                  <div className="mt-5 space-y-4">
                    {inquiry.followUps.map((activity) => (
                      <article key={activity.id} className="rounded-xl border border-slate-200 p-5">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-blue-700">
                            {activity.channel}
                          </span>

                          <time className="text-xs text-slate-500">
                            {formatDate(activity.createdAt)}
                          </time>
                        </div>

                        <p className="mt-4 whitespace-pre-wrap break-words text-sm leading-7 text-slate-800">
                          {activity.note}
                        </p>

                        <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 border-t border-slate-100 pt-4 text-xs text-slate-500">
                          <span>
                            <AdminUiText k={"Recorded by:"} />{" "}
                            <strong className="text-slate-700">{activity.author.name}</strong>
                          </span>

                          {activity.nextFollowUpOn && (
                            <span>
                              <AdminUiText k={"Next follow-up:"} />{" "}
                              <strong className="text-blue-700">
                                {formatDay(activity.nextFollowUpOn)}
                              </strong>
                            </span>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Internal Record */}
            <section className="rounded-xl border border-slate-200 bg-slate-100 p-5">
              <h3 className="text-sm font-bold text-[#102A43]">
                <AdminUiText k={"Internal Record Information"} />
              </h3>

              <p className="mt-3 text-xs leading-6 text-slate-600">
                <AdminUiText
                  k={
                    "The following UUID is used for internal database relationships. Customer-facing communication should use the RFQ number."
                  }
                />
              </p>

              <p className="mt-3 break-all font-mono text-xs text-slate-500">{inquiry.id}</p>
            </section>
          </div>

          {/* Sales Workflow */}
          <aside className="min-w-0">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm lg:sticky lg:top-6">
              <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
                <AdminUiText k={"Sales Workflow"} />
              </p>

              <h2 className="mt-3 text-xl font-bold text-[#102A43]">
                <AdminUiText k={"Manage Inquiry"} />
              </h2>

              <p className="mt-3 text-sm leading-6 text-slate-600">
                <AdminUiText k={"Update the status to reflect your sales progress."} />
              </p>

              <div className="mt-5 rounded-lg bg-blue-50 p-4">
                <p className="text-xs font-semibold text-blue-600">
                  <AdminUiText k={"CURRENT RFQ"} />
                </p>
                <p className="mt-2 break-words text-sm font-bold text-[#102A43]">
                  {referenceNumber}
                </p>
              </div>

              <form action={updateInquiryStatus} className="mt-6 space-y-4">
                <input type="hidden" name="inquiryId" value={inquiry.id} />

                <div>
                  <label
                    htmlFor="inquiry-status"
                    className="mb-2 block text-sm font-semibold text-slate-700"
                  >
                    <AdminUiText k={"Sales Status"} />
                  </label>

                  <select
                    id="inquiry-status"
                    name="status"
                    key={currentStatus}
                    defaultValue={currentStatus}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm text-slate-900 outline-none focus:border-blue-500"
                  >
                    {statusOptions.map((option) => (
                      <FinalUiOption
                        key={option.value}
                        value={option.value}
                        labelText={option.label}
                      />
                    ))}
                  </select>
                </div>

                <button
                  type="submit"
                  className="w-full rounded-lg bg-blue-600 px-4 py-3 text-sm font-bold text-white transition hover:bg-blue-700"
                >
                  <AdminUiText k={"Save Status"} />
                </button>
              </form>

              <div className="mt-7 border-t border-slate-200 pt-5">
                <h3 className="text-sm font-bold text-[#102A43]">
                  <AdminUiText k={"Status Guide"} />
                </h3>

                <div className="mt-4 space-y-3 text-xs leading-6 text-slate-600">
                  <p>
                    <strong>
                      <AdminUiText k={"NEW:"} />
                    </strong>{" "}
                    <AdminUiText k={"Inquiry received."} />
                  </p>
                  <p>
                    <strong>
                      <AdminUiText k={"REVIEWING:"} />
                    </strong>{" "}
                    <AdminUiText k={"Checking buyer requirements."} />
                  </p>
                  <p>
                    <strong>
                      <AdminUiText k={"QUOTED:"} />
                    </strong>{" "}
                    <AdminUiText k={"Formal quotation actually sent."} />
                  </p>
                  <p>
                    <strong>
                      <AdminUiText k={"CLOSED:"} />
                    </strong>{" "}
                    <AdminUiText k={"Inquiry closed."} />
                  </p>
                </div>
              </div>

              <div className="mt-7 rounded-lg border border-amber-200 bg-amber-50 p-4">
                <p className="text-xs font-bold text-amber-900">
                  <AdminUiText k={"Development Notice"} />
                </p>

                <p className="mt-2 text-xs leading-6 text-amber-800">
                  <AdminUiText
                    k={
                      "Inquiry statuses and follow-up notes are stored in PostgreSQL. Email sending and quotation documents are not enabled yet."
                    }
                  />
                </p>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </main>
  );
}

export default function AdminInquiryDetailPage({ params, searchParams }: PageProps) {
  return (
    <Suspense
      fallback={
        <div
          role="status"
          className="min-h-[70vh] bg-slate-50 px-6 py-20 text-center text-sm text-slate-500"
        >
          <AdminUiText k={"Verifying access and loading inquiry..."} />
        </div>
      }
    >
      <InquiryDetailContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
