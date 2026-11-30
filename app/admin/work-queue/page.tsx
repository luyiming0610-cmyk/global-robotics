
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { getServerTimestamp } from "@/lib/server-timestamp";

export const metadata: Metadata = {
  title: "RFQ Work Queue | Global Robotics",
  robots: {
    index: false,
    follow: false,
  },
};

type Props = {
  searchParams: Promise<{
    view?: string | string[];
    q?: string | string[];
  }>;
};

type Stage =
  | "NEW"
  | "DRAFT"
  | "READY"
  | "PENDING"
  | "APPROVED"
  | "REJECTED"
  | "WITHDRAWN"
  | "OTHER";

const filters: {
  key: string;
  title: string;
}[] = [
  { key: "all", title: "All" },
  { key: "NEW", title: "New RFQs" },
  { key: "DRAFT", title: "Drafts" },
  { key: "READY", title: "Ready" },
  { key: "PENDING", title: "Pending Review" },
  { key: "APPROVED", title: "Approved" },
  { key: "REJECTED", title: "Rejected" },
  { key: "WITHDRAWN", title: "Withdrawn" },
  { key: "OTHER", title: "Other" },
];

const stageLabels: Record<Stage, string> = {
  NEW: "Needs Quotation",
  DRAFT: "Quotation Draft",
  READY: "Ready / No Request",
  PENDING: "Pending Approval",
  APPROVED: "Internally Approved",
  REJECTED: "Approval Rejected",
  WITHDRAWN: "Request Withdrawn",
  OTHER: "Check Record",
};

function dateLabel(date: Date) {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(date);
}

function stageStyle(stage: Stage) {
  switch (stage) {
    case "NEW":
      return "bg-blue-50 text-blue-800";
    case "DRAFT":
      return "bg-slate-100 text-slate-700";
    case "READY":
      return "bg-violet-50 text-violet-800";
    case "PENDING":
      return "bg-amber-100 text-amber-900";
    case "APPROVED":
      return "bg-emerald-50 text-emerald-800";
    case "REJECTED":
      return "bg-red-50 text-red-800";
    default:
      return "bg-slate-100 text-slate-600";
  }
}

async function WorkQueueContent({
  searchParams,
}: Props) {
  await requirePermission("crm.manage");

  const params = await searchParams;
  const rawView = Array.isArray(params.view)
    ? params.view[0]
    : params.view;

  const rawSearch = Array.isArray(params.q)
    ? params.q[0]
    : params.q;

  const search = (rawSearch ?? "").trim().slice(0, 80);

  const view = filters.some(
    (item) => item.key === rawView
  )
    ? rawView ?? "all"
    : "all";

  // Initial operational view:
  // most recent 200 inquiries only.
  const [totalCount, inquiries] = await Promise.all([
    prisma.inquiry.count(),

    prisma.inquiry.findMany({
      take: 200,
      orderBy: {
        createdAt: "desc",
      },
      select: {
        id: true,
        createdAt: true,
        company: {
          select: {
            name: true,
          },
        },
        quotation: {
          select: {
            quotationNumber: true,
            status: true,
            revisions: {
              take: 1,
              orderBy: {
                version: "desc",
              },
              select: {
                version: true,
                approval: {
                  select: {
                    status: true,
                  },
                },
              },
            },
          },
        },
      },
    }),
  ]);

  const now = await getServerTimestamp();

  const records = inquiries.map((inquiry) => {
    const quotation = inquiry.quotation;
    const latest = quotation?.revisions[0];
    const approvalStatus = latest?.approval?.status;

    let stage: Stage = "OTHER";

  
    if (!quotation) {
      stage = "NEW";
    } else if (approvalStatus === "PENDING") {
      stage = "PENDING";
    } else if (
      approvalStatus === "INTERNAL_APPROVED"
    ) {
      stage = "APPROVED";
    } else if (approvalStatus === "REJECTED") {
      stage = "REJECTED";
    } else if (approvalStatus === "WITHDRAWN") {
      stage = "WITHDRAWN";
    } else if (quotation.status === "DRAFT") {
      stage = "DRAFT";
    } else if (
      quotation.status === "READY" &&
      latest &&
      !approvalStatus
    ) {
      stage = "READY";
    }

    const ageDays = Math.max(
      0,
      Math.floor(
        (now - inquiry.createdAt.getTime()) /
          86400000
      )
    );

    const requiresAttention =
      ["NEW", "DRAFT", "READY", "PENDING"].includes(
        stage
      );

    // Age is measured from the inquiry creation date,
    // not the approval request date.
    const priorityScore =
      (stage === "PENDING"
        ? 4
        : stage === "NEW"
          ? 3
          : stage === "DRAFT"
            ? 2
            : stage === "READY"
              ? 1
              : 0) *
        100000 +
      Math.min(ageDays, 99999);

    let action = "Open Inquiry";
    let actionHref =
      `/admin/inquiries/${inquiry.id}`;

    if (stage === "NEW") {
      action = "Prepare Quotation";
      actionHref += "/quote";
    } else if (stage === "DRAFT") {
      action = "Edit Draft";
      actionHref += "/quote";
    } else if (
      ["READY", "PENDING", "APPROVED",
       "REJECTED", "WITHDRAWN"].includes(stage)
    ) {
      action = "View Approval";
      actionHref += "/quote/approval";
    }

    return {
      ...inquiry,
      stage,
      ageDays,
      priorityScore,
      requiresAttention,
      action,
      actionHref,
      latestVersion: latest?.version,
    };
  });

  const counts = Object.fromEntries(
    filters
      .filter((item) => item.key !== "all")
      .map((item) => [
        item.key,
        records.filter(
          (record) => record.stage === item.key
        ).length,
      ])
  );

  const filtered = records
    .filter((record) => {
      if (
        view !== "all" &&
        record.stage !== view
      ) {
        return false;
      }

      if (
        search &&
        !record.company.name
          .toLowerCase()
          .includes(search.toLowerCase())
      ) {
        return false;
      }

      return true;
    })
    .sort(
      (a, b) =>
        b.priorityScore - a.priorityScore ||
        a.createdAt.getTime() -
          b.createdAt.getTime()
    );

  const attentionCount = records.filter(
    (record) => record.requiresAttention
  ).length;

  const filterHref = (key: string) =>
    `/admin/work-queue?view=${key}` +
    (search
      ? `&q=${encodeURIComponent(search)}`
      : "");

  return (
    <main className="min-h-screen bg-[#F4F7FB]">
      <div className="mx-auto max-w-7xl px-5 py-10 sm:px-6 lg:py-14">
        <div className="flex flex-wrap gap-5 text-sm font-bold text-blue-700">
          <Link href="/admin">
            ← Dashboard
          </Link>

          <Link href="/admin/analytics">
            Business Analytics
          </Link>

          <Link href="/admin/inquiries">
            Inquiry Management
          </Link>
        </div>

        <header className="mt-8 border-b border-slate-200 pb-8">

          <h1 className="mt-3 text-3xl font-bold text-[#102A43] sm:text-4xl">
            RFQ Work Queue
          </h1>
        </header>

        <section className="mt-8 grid gap-5 sm:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <p className="text-sm font-semibold text-slate-500">
              All RFQ Records
            </p>

            <p className="mt-4 text-4xl font-bold text-[#102A43]">
              {totalCount}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <p className="text-sm font-semibold text-slate-500">
              Actionable in Loaded Records
            </p>

            <p className="mt-4 text-4xl font-bold text-[#102A43]">
              {attentionCount}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <p className="text-sm font-semibold text-slate-500">
              Pending Internal Approvals
            </p>

            <p className="mt-4 text-4xl font-bold text-[#102A43]">
              {counts.PENDING ?? 0}
            </p>
          </div>
        </section>

        <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-5">
            <div>
              <h2 className="text-xl font-bold text-[#102A43]">
                Manage Work Queue
              </h2>

              <p className="mt-2 text-sm text-slate-500">
                Search customers and filter tasks by
                quotation workflow stage.
              </p>
            </div>

            <form
              action="/admin/work-queue"
              method="get"
              className="flex flex-wrap gap-2"
            >
              <input
                type="hidden"
                name="view"
                value={view}
              />

              <input
                type="search"
                name="q"
                defaultValue={search}
                maxLength={80}
                placeholder="Search company..."
                className="rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm outline-none focus:border-blue-500"
              />

              <button
                type="submit"
                className="rounded-lg bg-[#102A43] px-5 py-3 text-sm font-bold text-white"
              >
                Search
              </button>
            </form>
          </div>

          <div className="mt-7 flex flex-wrap gap-2">
            {filters.map((item) => (
              <Link
                key={item.key}
                href={filterHref(item.key)}
                className={
                  view === item.key
                    ? "rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white"
                    : "rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-blue-50"
                }
              >
                {item.title}
                {item.key !== "all" &&
                  ` (${counts[item.key] ?? 0})`}
              </Link>
            ))}
          </div>

          <p className="mt-5 text-xs leading-6 text-slate-500">
            Showing tasks from the latest{" "}
            {records.length} of {totalCount} inquiry
            records. Filters and priority counts apply
            to loaded records only. Age is measured
            from RFQ creation and is not a contractual
            response deadline.
          </p>
        </section>

        <section className="mt-8 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="border-b border-slate-100 p-6">
            <h2 className="text-xl font-bold text-[#102A43]">
              Operational Tasks
            </h2>

            <p className="mt-2 text-sm text-slate-500">
              {filtered.length} matching records
            </p>
          </div>

          {filtered.length === 0 ? (
            <p className="p-8 text-sm text-slate-500">
              No matching inquiries found.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {filtered.map((record) => (
                <article
                  key={record.id}
                  className="grid gap-5 p-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-3">
                      <h3 className="break-words text-lg font-bold text-[#102A43]">
                        {record.company.name}
                      </h3>

                      <span
                        className={
                          "rounded-full px-3 py-1 text-xs font-bold " +
                          stageStyle(record.stage)
                        }
                      >
                        {stageLabels[record.stage]}
                      </span>
                    </div>

                    <p className="mt-3 text-sm text-slate-600">
                      Received:{" "}
                      {dateLabel(record.createdAt)}
                      {" · "}
                      {record.ageDays === 0
                        ? "Today"
                        : `${record.ageDays} days old`}
                    </p>

                    <p className="mt-2 break-words text-xs text-slate-500">
                      {record.quotation?.quotationNumber ??
                        "No quotation yet"}

                      {record.latestVersion
                        ? ` · Version V${record.latestVersion}`
                        : ""}
                    </p>

                    {record.requiresAttention &&
                      record.ageDays >= 2 && (
                        <p className="mt-3 inline-flex rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
                          Follow-up suggested: inquiry
                          is at least 2 days old
                        </p>
                      )}
                  </div>

                  <div className="flex flex-wrap gap-3">
                    <Link
                      href={`/admin/inquiries/${record.id}`}
                      className="rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm font-bold text-[#102A43]"
                    >
                      Inquiry Details
                    </Link>

                    <Link
                      href={record.actionHref}
                      className="rounded-lg bg-blue-600 px-4 py-3 text-sm font-bold text-white"
                    >
                      {record.action} →
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        <p className="mt-8 text-xs leading-6 text-slate-500">
          This work queue provides navigation and
          operational prioritization. It does not
          automatically change inquiry statuses,
          issue quotations, approve requests or send
          customer communications. Approval actions
          remain subject to server-side account permissions.
        </p>
      </div>
    </main>
  );
}

export default function WorkQueuePage(props: Props) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 p-16 text-center text-sm text-slate-500">
          Loading RFQ work queue...
        </div>
      }
    >
      <WorkQueueContent {...props} />
    </Suspense>
  );
}
