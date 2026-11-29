
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/require-admin";
import { getServerTimestamp } from "@/lib/server-timestamp";
import AnalyticsTrendChart from "@/components/admin/AnalyticsTrendChart";
import RecentCustomerInquiries from "@/components/admin/RecentCustomerInquiries";

export const metadata: Metadata = {
  title: "Business Analytics | Global Robotics",
  robots: {
    index: false,
    follow: false,
  },
};

type Props = {
  searchParams: Promise<{
    days?: string | string[];
    q?: string | string[];
    country?: string | string[];
    status?: string | string[];
    page?: string | string[];
  }>;
};

type Breakdown = {
  label: string;
  count: number;
};

type DailyData = {
  date: Date;
  inquiries: number;
  quotations: number;
};

const DAY_MS = 86400000;

function first(value?: string | string[]) {
  return Array.isArray(value)
    ? value[0] ?? ""
    : value ?? "";
}

function dateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function formatDate(date: Date) {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(date);
}

function MetricCard({
  label,
  value,
  description,
}: {
  label: string;
  value: number;
  description: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6">
      <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
        {label}
      </p>

      <p className="mt-4 text-4xl font-bold text-[#102A43]">
        {value.toLocaleString("en-US")}
      </p>

      <p className="mt-3 text-sm leading-6 text-slate-500">
        {description}
      </p>
    </div>
  );
}

function BreakdownPanel({
  title,
  description,
  rows,
}: {
  title: string;
  description: string;
  rows: Breakdown[];
}) {
  const total = rows.reduce(
    (sum, row) => sum + row.count,
    0
  );

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
      <h2 className="text-xl font-bold text-[#102A43]">
        {title}
      </h2>

      <p className="mt-2 text-sm text-slate-500">
        {description}
      </p>

      {total === 0 ? (
        <p className="mt-8 rounded-lg bg-slate-50 p-5 text-sm text-slate-500">
          No records available.
        </p>
      ) : (
        <div className="mt-8 space-y-6">
          {rows.map((row) => {
            const percentage =
              (row.count / total) * 100;

            return (
              <div key={row.label}>
                <div className="flex justify-between gap-3 text-sm">
                  <span className="font-semibold text-[#102A43]">
                    {row.label}
                  </span>

                  <span className="text-slate-600">
                    {row.count} ({percentage.toFixed(1)}%)
                  </span>
                </div>

                <div className="mt-3 h-3 overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-blue-600"
                    style={{
                      width: `${percentage}%`,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function QuickAction({
  title,
  description,
  href,
}: {
  title: string;
  description: string;
  href: string;
}) {
  return (
    <Link
      href={href}
      className="group rounded-xl border border-slate-200 bg-white p-6 transition hover:border-blue-300 hover:shadow-md"
    >
      <h3 className="font-bold text-[#102A43]">
        {title}
      </h3>

      <p className="mt-2 text-sm leading-6 text-slate-500">
        {description}
      </p>

      <p className="mt-5 text-sm font-bold text-blue-700">
        Open Module →
      </p>
    </Link>
  );
}

async function AnalyticsContent({
  searchParams,
}: Props) {
  await requireAdmin();

  const query = await searchParams;

  const rawDays = Number(first(query.days));

  const days = [7, 30, 90].includes(rawDays)
    ? rawDays
    : 30;

  const search = first(query.q).slice(0, 100);
  const country = first(query.country).slice(0, 100);
  const status = first(query.status).slice(0, 30);

  const rawPage = Number(first(query.page));

  const page =
    Number.isSafeInteger(rawPage) && rawPage > 0
      ? Math.min(rawPage, 1000000)
      : 1;

  const now = new Date(
    await getServerTimestamp()
  );

  const today = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate()
    )
  );

  const lookbackDays = Math.max(days, 30);

  const historyStart = new Date(
    today.getTime() -
      (lookbackDays - 1) * DAY_MS
  );

  const last30Start = new Date(
    today.getTime() - 29 * DAY_MS
  );

  const [
    totalProducts,
    publishedProducts,
    totalInquiries,
    recentInquiryCount,
    totalQuotations,
    totalRevisions,
    quotationGroups,
    approvalGroups,
    pendingApprovals,
    inquiryDates,
    revisionDates,
  ] = await Promise.all([
    prisma.product.count(),

    prisma.product.count({
      where: {
        isPublished: true,
        isDemo: false,
      },
    }),

    prisma.inquiry.count(),

    prisma.inquiry.count({
      where: {
        createdAt: {
          gte: last30Start,
        },
      },
    }),

    prisma.quotation.count(),

    prisma.quotationRevision.count(),

    prisma.quotation.groupBy({
      by: ["status"],
      _count: {
        _all: true,
      },
    }),

    prisma.quotationApproval.groupBy({
      by: ["status"],
      _count: {
        _all: true,
      },
    }),

    prisma.quotationApproval.findMany({
      where: {
        status: "PENDING",
      },
      take: 8,
      orderBy: {
        requestedAt: "desc",
      },
      select: {
        id: true,
        requestedAt: true,
        requestedBy: {
          select: {
            name: true,
          },
        },
        revision: {
          select: {
            version: true,
            quotation: {
              select: {
                inquiryId: true,
                quotationNumber: true,
              },
            },
          },
        },
      },
    }),

    prisma.inquiry.findMany({
      where: {
        createdAt: {
          gte: historyStart,
        },
      },
      select: {
        createdAt: true,
      },
      orderBy: {
        createdAt: "desc",
      },
      take: 10000,
    }),

    prisma.quotationRevision.findMany({
      where: {
        createdAt: {
          gte: historyStart,
        },
      },
      select: {
        createdAt: true,
      },
      orderBy: {
        createdAt: "desc",
      },
      take: 10000,
    }),
  ]);

  // ---------------------------------------
  // DAILY BUSINESS ACTIVITY
  // ---------------------------------------

  const dateMap = new Map<string, DailyData>();

  for (
    let index = lookbackDays - 1;
    index >= 0;
    index--
  ) {
    const date = new Date(
      today.getTime() - index * DAY_MS
    );

    dateMap.set(dateKey(date), {
      date,
      inquiries: 0,
      quotations: 0,
    });
  }

  for (const inquiry of inquiryDates) {
    const record = dateMap.get(
      dateKey(inquiry.createdAt)
    );

    if (record) {
      record.inquiries += 1;
    }
  }

  for (const revision of revisionDates) {
    const record = dateMap.get(
      dateKey(revision.createdAt)
    );

    if (record) {
      record.quotations += 1;
    }
  }

  const allDaily = Array.from(
    dateMap.values()
  );

  const daily = allDaily.slice(-days);
  const last30Daily = allDaily.slice(-30);

  const chartData = daily.map((item) => ({
    label: new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      month: "short",
      timeZone: "UTC",
    }).format(item.date),

    inquiries: item.inquiries,
    quotations: item.quotations,
  }));

  // ---------------------------------------
  // EXPERIMENTAL RFQ FORECAST
  // ---------------------------------------

  const last30Total = last30Daily.reduce(
    (sum, item) => sum + item.inquiries,
    0
  );

  const activeDays = last30Daily.filter(
    (item) => item.inquiries > 0
  ).length;

  const sampleLimitReached =
    inquiryDates.length === 10000 ||
    revisionDates.length === 10000;

  const last7 = last30Daily.slice(-7);
  const previous7 = last30Daily.slice(-14, -7);

  const last7Total = last7.reduce(
    (sum, item) => sum + item.inquiries,
    0
  );

  const previous7Total = previous7.reduce(
    (sum, item) => sum + item.inquiries,
    0
  );

  const forecastAvailable =
    last30Total >= 30 &&
    activeDays >= 10 &&
    !sampleLimitReached;

  const dailyForecast = forecastAvailable
    ? 0.7 * (last7Total / 7) +
      0.3 * (previous7Total / 7)
    : 0;

  const forecast = forecastAvailable
    ? Array.from(
        { length: 7 },
        () => dailyForecast
      )
    : [];

  const forecastTotal = Math.round(
    dailyForecast * 7
  );

  // ---------------------------------------
  // QUOTATION AND APPROVAL STATUS
  // ---------------------------------------

  const quotationStatuses: Breakdown[] =
    quotationGroups
      .map((group) => ({
        label: group.status.replaceAll("_", " "),
        count: group._count._all,
      }))
      .sort((a, b) => b.count - a.count);

  const approvalStatuses: Breakdown[] =
    approvalGroups
      .map((group) => ({
        label: group.status.replaceAll("_", " "),
        count: group._count._all,
      }))
      .sort((a, b) => b.count - a.count);

  const pendingCount =
    approvalStatuses.find(
      (item) => item.label === "PENDING"
    )?.count ?? 0;

  // ---------------------------------------
  // CSV EXPORT
  // ---------------------------------------

  const csvRows = [
    "date,rfq_inquiries,quotation_versions",
    ...daily.map((item) =>
      [
        dateKey(item.date),
        item.inquiries,
        item.quotations,
      ].join(",")
    ),
  ];

  const csvHref =
    "data:text/csv;charset=utf-8," +
    encodeURIComponent(
      "\uFEFF" + csvRows.join("\r\n")
    );

  return (
    <main className="min-h-screen bg-[#F4F7FB]">
      <div className="mx-auto max-w-7xl px-5 py-10 sm:px-6 lg:py-14">
        <div className="flex flex-wrap gap-5 text-sm font-bold text-blue-700">
          <Link href="/admin">
            ← Back to Dashboard
          </Link>

          <Link href="/admin/work-queue">
            RFQ Work Queue
          </Link>
        </div>

        <header className="mt-7 flex flex-wrap items-end justify-between gap-6 border-b border-slate-200 pb-8">
          <div>

            <h1 className="mt-3 text-3xl font-bold text-[#102A43] sm:text-4xl">
              Analytics
            </h1>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
            Data as of {formatDate(now)} UTC
          </div>
        </header>

        {/* MAIN KPIs */}

        <section className="mt-8 grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            label="Total Inquiries"
            value={totalInquiries}
            description="All RFQ records"
          />

          <MetricCard
            label="Last 30 Days"
            value={recentInquiryCount}
            description="Recently created inquiries"
          />

          <MetricCard
            label="Quotations"
            value={totalQuotations}
            description="Quotation records"
          />

          <MetricCard
            label="Pending Approvals"
            value={pendingCount}
            description="Awaiting internal review"
          />
        </section>

        {/* TREND CHART */}

        <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-5">
            <div>
              <h2 className="text-2xl font-bold text-[#102A43]">
                Business Activity Trends
              </h2>

              <p className="mt-2 text-sm text-slate-500">
                Daily inquiry volume and quotation
                version activity
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {[7, 30, 90].map((period) => (
                <Link
                  key={period}
                  href={`/admin/analytics?days=${period}`}
                  className={
                    days === period
                      ? "rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white"
                      : "rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
                  }
                >
                  {period} Days
                </Link>
              ))}
            </div>
          </div>

          <div className="mt-8">
            <AnalyticsTrendChart
              data={chartData}
              forecast={forecast}
            />
          </div>

          {sampleLimitReached && (
            <p className="mt-4 rounded-lg bg-amber-50 p-4 text-sm text-amber-900">
              The selected time period exceeds
              the current 10,000-record query limit.
              Chart totals may be incomplete.
            </p>
          )}

          <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-6">
            <p className="text-xs text-slate-500">
              Daily counts use UTC dates.
              Quotation versions are not completed
              sales.
            </p>

            <a
              href={csvHref}
              download={`global-robotics-trends-${days}d.csv`}
              className="rounded-lg border border-blue-200 bg-blue-50 px-5 py-3 text-sm font-bold text-blue-700 hover:bg-blue-100"
            >
              Export CSV
            </a>
          </div>
        </section>

        {/* FORECAST */}

        <section className="mt-8 grid gap-6 lg:grid-cols-[1fr_340px]">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
            <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
              FORECASTING ENGINE
            </p>

            <h2 className="mt-3 text-2xl font-bold text-[#102A43]">
              7-Day RFQ Outlook
            </h2>

            {forecastAvailable ? (
              <>
                <p className="mt-5 text-5xl font-bold text-[#102A43]">
                  {forecastTotal}
                </p>

                <p className="mt-3 text-sm text-slate-600">
                  Estimated inquiries over the next
                  seven days
                </p>

                <p className="mt-5 rounded-lg bg-amber-50 p-4 text-sm leading-7 text-amber-900">
                  Experimental estimate only.
                  This is a weighted moving-average
                  baseline, not a guaranteed forecast.
                </p>
              </>
            ) : (
              <>
                <p className="mt-5 text-2xl font-bold text-slate-500">
                  Insufficient Data
                </p>

                <p className="mt-4 text-sm leading-7 text-slate-600">
                  Forecasting requires at least
                  30 inquiries and activity across
                  10 separate days within the last
                  30 days.
                </p>

                <p className="mt-3 text-sm text-slate-500">
                  Current sample: {last30Total} inquiries,
                  {" "}{activeDays} active days.
                </p>
              </>
            )}
          </div>

          <div className="rounded-2xl bg-[#102A43] p-7 text-white">
            <p className="text-xs font-bold uppercase tracking-widest text-blue-300">
              ALGORITHM
            </p>

            <h2 className="mt-4 text-xl font-bold">
              Weighted Moving Average
            </h2>

            <p className="mt-4 text-sm leading-7 text-slate-200">
              70% weight: average daily RFQs over
              the most recent seven days.
            </p>

            <p className="mt-3 text-sm leading-7 text-slate-200">
              30% weight: average daily RFQs over
              the preceding seven days.
            </p>

            <p className="mt-6 border-t border-white/20 pt-5 text-xs leading-6 text-blue-200">
              Future upgrades may include seasonal
              patterns, lead-source attribution,
              confidence intervals and model evaluation.
            </p>
          </div>
        </section>

        {/* QUOTATION STATISTICS */}

        <div className="mt-8 grid gap-6 lg:grid-cols-2">
          <BreakdownPanel
            title="Quotation Status"
            description="Distribution of quotation records"
            rows={quotationStatuses}
          />

          <BreakdownPanel
            title="Internal Approval Status"
            description="Historical approval outcomes"
            rows={approvalStatuses}
          />
        </div>

        {/* PENDING APPROVALS */}

        <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-widest text-amber-600">
                ACTION REQUIRED
              </p>

              <h2 className="mt-3 text-2xl font-bold text-[#102A43]">
                Pending Quotation Approvals
              </h2>

              <p className="mt-2 text-sm text-slate-500">
                Latest eight pending requests
              </p>
            </div>

            <span className="rounded-full bg-amber-100 px-4 py-2 text-sm font-bold text-amber-900">
              {pendingCount} Pending
            </span>
          </div>

          <div className="mt-6 divide-y divide-slate-100">
            {pendingApprovals.length === 0 ? (
              <p className="rounded-lg bg-slate-50 p-6 text-sm text-slate-500">
                No pending quotation approvals.
              </p>
            ) : (
              pendingApprovals.map((approval) => (
                <div
                  key={approval.id}
                  className="flex flex-wrap items-center justify-between gap-5 py-5"
                >
                  <div>
                    <p className="font-bold text-[#102A43]">
                      {approval.revision.quotation.quotationNumber}
                    </p>

                    <p className="mt-2 text-sm text-slate-600">
                      Version V{approval.revision.version}
                      {" · "}Requested by{" "}
                      {approval.requestedBy.name}
                    </p>

                    <p className="mt-2 text-xs text-slate-500">
                      {formatDate(approval.requestedAt)} UTC
                    </p>
                  </div>

                  <Link
                    href={`/admin/inquiries/${approval.revision.quotation.inquiryId}/quote/approval`}
                    className="rounded-lg border border-blue-200 bg-blue-50 px-5 py-3 text-sm font-bold text-blue-700"
                  >
                    View Approval →
                  </Link>
                </div>
              ))
            )}
          </div>
        </section>

        {/* PRODUCT STATISTICS */}

        <section className="mt-8 grid gap-5 sm:grid-cols-3">
          <MetricCard
            label="Catalog Products"
            value={totalProducts}
            description="All database products"
          />

          <MetricCard
            label="Live Products"
            value={publishedProducts}
            description="Published non-demo products"
          />

          <MetricCard
            label="Quotation Versions"
            value={totalRevisions}
            description="Stored historical versions"
          />
        </section>

        {/* CUSTOMER SEARCH / COUNTRY FILTER */}

        <RecentCustomerInquiries
          days={days}
          search={search}
          country={country}
          status={status}
          page={page}
        />

        {/* MANAGEMENT SHORTCUTS */}

        <section className="mt-10">
          <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
            OPERATIONS
          </p>

          <h2 className="mt-3 text-2xl font-bold text-[#102A43]">
            Management Shortcuts
          </h2>

          <div className="mt-6 grid gap-5 md:grid-cols-3">
            <QuickAction
              title="Inquiry Management"
              description="Review RFQs and manage customer inquiries."
              href="/admin/inquiries"
            />

            <QuickAction
              title="RFQ Work Queue"
              description="Prioritize and process commercial tasks."
              href="/admin/work-queue"
            />

            <QuickAction
              title="Product Catalog"
              description="Create, verify and publish industrial products."
              href="/admin/products"
            />
          </div>
        </section>

        <footer className="mt-12 border-t border-slate-200 pt-6 text-xs leading-6 text-slate-500">
          Quotation revisions and approval
          decisions are not revenue or completed orders.
          All forecasts are experimental.
        </footer>
      </div>
    </main>
  );
}

export default function AnalyticsPage(props: Props) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 px-6 py-24 text-center text-sm text-slate-500">
          Loading analytics...
        </div>
      }
    >
      <AnalyticsContent {...props} />
    </Suspense>
  );
}
