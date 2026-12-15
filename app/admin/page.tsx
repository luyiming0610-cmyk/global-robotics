import { LocalizedElement as FinalUiElement } from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { T, Label } from "@/components/i18n/LanguageProvider";

import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";

import { prisma } from "@/lib/prisma";
import { getProductDemandTotal } from "@/lib/product-demand";
import { getAnalytics } from "@/lib/analytics";
import { companyScope } from "@/lib/company-scope";
import { requirePermission } from "@/lib/require-admin";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { formatRfqReference } from "@/lib/rfq-reference";

export const metadata: Metadata = {
  title: "Admin Dashboard",
  robots: {
    index: false,
    follow: false,
  },
};

type FollowUpTask = {
  inquiryId: string;
  reference: string;
  companyName: string;
  channel: string;
  status: string;
  dueDate: string;
};

type DueCategory = "overdue" | "today" | "upcoming";

const BUSINESS_TIME_ZONE = "Asia/Shanghai";

const modules = [
  {
    code: "CPQ",
    title: "Configure, Price & Quote",
    href: "/admin/cpq",
    color: "bg-blue-50 text-blue-700",
  },
  {
    code: "QT",
    title: "Quotations",
    href: "/admin/inquiries?view=quotations",
    color: "bg-blue-50 text-blue-700",
  },
  {
    code: "CRM",
    title: "Customers",
    href: "/admin/customers",
    color: "bg-blue-50 text-blue-700",
  },
  {
    code: "RFQ",
    title: "Inquiries",
    href: "/admin/inquiries",
    color: "bg-indigo-50 text-indigo-700",
  },
  {
    code: "SO",
    title: "Orders",
    href: "/admin/orders",
    color: "bg-blue-50 text-blue-700",
  },
  {
    code: "OPS",
    title: "Work Queue",
    href: "/admin/work-queue",
    color: "bg-amber-50 text-amber-700",
  },
  {
    code: "PRD",
    title: "Products",
    href: "/admin/products",
    color: "bg-emerald-50 text-emerald-700",
  },
  {
    code: "BI",
    title: "Analytics",
    href: "/admin/analytics",
    color: "bg-violet-50 text-violet-700",
  },
];

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: BUSINESS_TIME_ZONE,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function getBusinessToday(): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const values: Record<string, string> = {};

  for (const part of parts) {
    values[part.type] = part.value;
  }

  return `${values.year}-${values.month}-${values.day}`;
}

function getDueCategory(dueDate: string, today: string): DueCategory {
  if (dueDate < today) return "overdue";
  if (dueDate === today) return "today";
  return "upcoming";
}

function getDueLabel(category: DueCategory): string {
  switch (category) {
    case "overdue":
      return "Overdue";
    case "today":
      return "Due Today";
    case "upcoming":
      return "Upcoming";
  }
}

function getDueStyle(category: DueCategory): string {
  switch (category) {
    case "overdue":
      return "border-red-200 bg-red-50 text-red-700";
    case "today":
      return "border-amber-200 bg-amber-50 text-amber-800";
    case "upcoming":
      return "border-blue-200 bg-blue-50 text-blue-700";
  }
}

function getStatusStyle(status: string): string {
  switch (status) {
    case "NEW":
      return "bg-blue-50 text-blue-700";
    case "REVIEWING":
      return "bg-amber-50 text-amber-800";
    case "QUOTED":
      return "bg-emerald-50 text-emerald-700";
    case "CLOSED":
      return "bg-slate-100 text-slate-600";
    default:
      return "bg-slate-100 text-slate-600";
  }
}

async function DashboardContent() {
  const session = await requirePermission("dashboard.view");
  if (!hasAdminPermission(session.user.role, "crm.manage")) {
    const role = String(session.user.role ?? "");
    if (
      role
        .split(",")
        .map((x) => x.trim())
        .includes("product_manager")
    ) {
      const [published, draft, demand] = await Promise.all([
        prisma.product.count({ where: { isPublished: true, isDemo: false } }),
        prisma.product.count({ where: { isPublished: false, isDemo: false } }),
        getProductDemandTotal(session.user),
      ]);
      return (
        <main className="mx-auto max-w-7xl p-4 sm:p-8">
          <h1 className="text-3xl font-bold">
            <T k="Dashboard" />
          </h1>
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {[
              ["Published Products", published],
              ["Draft Products", draft],
              ["Product Demand", demand],
            ].map(([label, value]) => (
              <section key={label} className="rounded-xl border bg-white p-5">
                <h2 className="font-semibold text-slate-600">
                  <Label value={String(label)} />
                </h2>
                <p className="mt-4 text-3xl font-bold">{value}</p>
              </section>
            ))}
          </div>
          <Link
            href="/admin/products"
            className="mt-6 inline-block rounded bg-blue-700 px-4 py-2 text-white"
          >
            <T k="Products" />
          </Link>
          <Link
            href="/admin/product-demand"
            className="ml-3 mt-6 inline-block rounded border bg-white px-4 py-2"
          >
            <T k="Product Demand" />
          </Link>
        </main>
      );
    }
    if (role.split(",").some((x) => ["finance", "analyst"].includes(x.trim()))) {
      const data = await getAnalytics({ days: "30" }, { viewer: session.user });
      const financial = hasAdminPermission(session.user.role, "analytics.financial.view");
      const metrics = financial
        ? [
            ["Authorized Order Value", data.amounts.join(", ") || "—"],
            ["Orders", data.orders],
            ["Order Status", data.statuses.map((x) => `${x.label}: ${x.count}`).join(", ") || "—"],
          ]
        : [
            ["RFQs", data.rfqs],
            ["Orders", data.orders],
            ["Active Markets", data.markets.length],
          ];
      return (
        <main className="mx-auto max-w-7xl p-4 sm:p-8">
          <h1 className="text-3xl font-bold">
            <T k="Dashboard" />
          </h1>
          <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {metrics.map(([label, value]) => (
              <section key={label} className="rounded-xl border bg-white p-5">
                <h2 className="font-semibold text-slate-600">
                  <Label value={String(label)} />
                </h2>
                <p className="mt-4 break-words text-2xl font-bold">{value}</p>
              </section>
            ))}
          </div>
          <FinalUiElement
            as="nav"
            i18nFields={["aria-label"]}
            aria-label="Dashboard links"
            className="mt-6 flex flex-wrap gap-3"
          >
            <Link href="/admin/analytics" className="rounded bg-blue-700 px-4 py-2 text-white">
              <T k="Analytics" />
            </Link>
            <Link href="/admin/analytics#forecast" className="rounded border bg-white px-4 py-2">
              <T k="Forecast" />
            </Link>
            <a
              href="/api/admin/analytics/export?format=xlsx"
              className="rounded border bg-white px-4 py-2"
            >
              <T k="Reports" />
            </a>
          </FinalUiElement>
        </main>
      );
    }
    if (
      role
        .split(",")
        .map((x) => x.trim())
        .includes("operations")
    ) {
      const scope = companyScope(session.user);
      const base = { revision: { quotation: { inquiry: { company: { is: scope } } } } };
      const [confirmed, shipped, delivered] = await Promise.all([
        prisma.salesOrder.count({ where: { ...base, status: "CONFIRMED" } }),
        prisma.salesOrder.count({ where: { ...base, status: "SHIPPED" } }),
        prisma.salesOrder.count({ where: { ...base, status: "DELIVERED" } }),
      ]);
      const metrics = [
        ["Orders to Process", confirmed],
        ["Pending Deliveries", shipped],
        ["Completed Deliveries", delivered],
      ] as const;
      return (
        <main className="mx-auto max-w-7xl p-4 sm:p-8">
          <h1 className="text-3xl font-bold">
            <T k="Dashboard" />
          </h1>
          <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {metrics.map(([label, value]) => (
              <section key={label} className="rounded-xl border bg-white p-5">
                <h2 className="font-semibold text-slate-600">
                  <Label value={String(label)} />
                </h2>
                <p className="mt-4 text-3xl font-bold">{value}</p>
              </section>
            ))}
          </div>
          <Link
            href="/admin/orders"
            className="mt-6 inline-block rounded bg-blue-700 px-4 py-2 text-white"
          >
            <T k="Orders" />
          </Link>
        </main>
      );
    }
    const scope = companyScope(session.user);
    const isManager = role
      .split(",")
      .map((x) => x.trim())
      .includes("sales_manager");
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const [customers, rfqs, orders, tasks, approvals] = await Promise.all([
      prisma.company.count({ where: scope }),
      prisma.inquiry.count({ where: { company: { is: scope } } }),
      prisma.salesOrder.count({
        where: { revision: { quotation: { inquiry: { company: { is: scope } } } } },
      }),
      prisma.inquiryFollowUp.count({
        where: {
          completedAt: null,
          nextFollowUpOn: isManager ? { lt: today } : { not: null },
          inquiry: { company: { is: scope } },
        },
      }),
      prisma.quotationApproval.count({
        where: {
          status: "PENDING",
          revision: { quotation: { inquiry: { company: { is: scope } } } },
        },
      }),
    ]);
    const metrics = isManager
      ? ([
          ["Team Customers", customers],
          ["Team RFQs", rfqs],
          ["Overdue Follow-ups", tasks],
          ["Pending Approvals", approvals],
        ] as const)
      : ([
          ["My Customers", customers],
          ["My RFQs", rfqs],
          ["My Orders", orders],
          ["My Follow-ups", tasks],
        ] as const);
    return (
      <main className="mx-auto max-w-7xl p-4 sm:p-8">
        <h1 className="text-3xl font-bold">
          <T k="Dashboard" />
        </h1>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {metrics.map(([label, value]) => (
            <section key={label} className="rounded-xl border bg-white p-5">
              <h2 className="font-semibold text-slate-600">
                <Label value={String(label)} />
              </h2>
              <p className="mt-4 text-3xl font-bold">{value}</p>
            </section>
          ))}
        </div>
        <FinalUiElement
          as="nav"
          i18nFields={["aria-label"]}
          aria-label="Dashboard links"
          className="mt-6 flex flex-wrap gap-3"
        >
          <Link className="rounded bg-blue-700 px-4 py-2 text-white" href="/admin/customers">
            <T k="Companies" />
          </Link>
          <Link className="rounded border bg-white px-4 py-2" href="/admin/inquiries">
            <T k="RFQs" />
          </Link>
          <Link className="rounded border bg-white px-4 py-2" href="/admin/followups">
            <T k="Follow-ups" />
          </Link>
        </FinalUiElement>
      </main>
    );
  }

  const [
    totalInquiries,
    newInquiries,
    reviewingInquiries,
    quotedInquiries,
    recentInquiries,
    inquiriesWithFollowUps,
  ] = await Promise.all([
    prisma.inquiry.count(),

    prisma.inquiry.count({
      where: {
        status: "NEW",
      },
    }),

    prisma.inquiry.count({
      where: {
        status: "REVIEWING",
      },
    }),

    prisma.inquiry.count({
      where: {
        status: "QUOTED",
      },
    }),

    prisma.inquiry.findMany({
      take: 5,
      orderBy: {
        createdAt: "desc",
      },
      include: {
        company: true,
        items: true,
      },
    }),

    prisma.inquiry.findMany({
      where: {
        status: {
          not: "CLOSED",
        },
        followUps: {
          some: {},
        },
      },
      select: {
        id: true,
        referenceSeq: true,
        createdAt: true,
        status: true,
        company: {
          select: {
            name: true,
          },
        },
        followUps: {
          take: 1,
          orderBy: [
            {
              createdAt: "desc",
            },
            {
              id: "desc",
            },
          ],
          select: {
            channel: true,
            nextFollowUpOn: true,
          },
        },
      },
    }),
  ]);

  const inquiryStatistics = [
    {
      label: "Total Inquiries",
      href: "/admin/inquiries",
      value: totalInquiries,
      color: "text-[#102A43]",
    },
    {
      label: "New Inquiries",
      href: "/admin/inquiries?status=NEW",
      value: newInquiries,
      color: "text-blue-700",
    },
    {
      label: "Under Review",
      href: "/admin/inquiries?status=REVIEWING",
      value: reviewingInquiries,
      color: "text-amber-700",
    },
    {
      label: "Quoted",
      href: "/admin/inquiries?status=QUOTED",
      value: quotedInquiries,
      color: "text-emerald-700",
    },
  ];

  const followUpTasks: FollowUpTask[] = inquiriesWithFollowUps
    .flatMap((inquiry): FollowUpTask[] => {
      const latest = inquiry.followUps[0];

      if (!latest?.nextFollowUpOn) {
        return [];
      }

      return [
        {
          inquiryId: inquiry.id,
          reference: formatRfqReference(inquiry.referenceSeq, inquiry.createdAt),
          companyName: inquiry.company.name,
          channel: latest.channel,
          status: inquiry.status,
          dueDate: latest.nextFollowUpOn.toISOString().slice(0, 10),
        },
      ];
    })
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.reference.localeCompare(b.reference));

  const today = getBusinessToday();

  const overdueTasks = followUpTasks.filter((task) => task.dueDate < today);

  const todayTasks = followUpTasks.filter((task) => task.dueDate === today);

  const upcomingTasks = followUpTasks.filter((task) => task.dueDate > today);

  const visibleTasks = followUpTasks.slice(0, 6);

  const followUpStatistics = [
    {
      label: "Overdue",
      value: overdueTasks.length,
      color: "text-red-700",
    },
    {
      label: "Due Today",
      value: todayTasks.length,
      color: "text-amber-700",
    },
    {
      label: "Upcoming",
      value: upcomingTasks.length,
      color: "text-blue-700",
    },
  ];

  return (
    <main className="min-h-screen bg-[#F5F7FA]">
      <div className="mx-auto max-w-7xl px-5 py-8 sm:px-6 lg:py-10">
        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-5 border-b border-slate-200 pb-7">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-[#102A43] sm:text-4xl">
              <T k="Operations Dashboard" />
            </h1>
          </div>

          <span className="gr-role-badge">
            <span className="gr-status-dot" aria-hidden="true" />
            <Label value={String(session.user.role ?? "user")} />
          </span>
        </header>

        {/* Statistics */}
        <FinalUiElement
          as="section"
          i18nFields={["aria-label"]}
          aria-label="Inquiry statistics"
          className="mt-7 grid grid-cols-2 gap-4 lg:grid-cols-4"
        >
          {inquiryStatistics.map((stat) => (
            <Link
              href={stat.href}
              key={stat.label}
              className="rounded-xl border border-slate-200 bg-white p-5 transition-colors hover:border-blue-700 sm:p-6"
            >
              <p className="text-sm font-medium text-slate-500">
                <Label value={stat.label} />
              </p>

              <p className={`mt-3 text-3xl font-bold tabular-nums sm:text-4xl ${stat.color}`}>
                {stat.value}
              </p>
            </Link>
          ))}
        </FinalUiElement>

        {/* Main Navigation */}
        <section className="mt-10">
          <div className="mb-5 flex items-center justify-between">
            <h2 className="text-xl font-bold text-[#102A43]">
              <AdminUiText k={"Workspace"} />
            </h2>
          </div>

          <FinalUiElement
            as="nav"
            i18nFields={["aria-label"]}
            aria-label="Admin modules"
            className="grid auto-rows-fr grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
          >
            {modules
              .filter((module) =>
                hasAdminPermission(
                  session.user.role,
                  module.code === "CPQ"
                    ? "users.manage"
                    : module.code === "PRD"
                      ? "products.manage"
                      : module.code === "BI"
                        ? "analytics.view"
                        : module.code === "SO" || module.code === "QT"
                          ? "sales.manage"
                          : "crm.manage",
                ),
              )
              .map((module) => (
                <Link
                  key={module.code}
                  href={module.href}
                  className="gr-module-card group flex min-h-28 items-center justify-between gap-3 p-4 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:p-5"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      aria-hidden="true"
                      className="shrink-0 rounded-lg bg-blue-50 px-2.5 py-3 font-mono text-[11px] font-bold text-blue-700"
                    >
                      {module.code}
                    </span>
                    <span className="min-w-0 text-sm font-semibold text-[#102A43] sm:text-base">
                      <Label value={module.title} />
                    </span>
                  </div>

                  <svg
                    className="size-4 shrink-0 text-slate-400 transition group-hover:translate-x-1 group-hover:text-blue-600"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M5 12h14" />
                    <path d="m12 5 7 7-7 7" />
                  </svg>
                </Link>
              ))}
          </FinalUiElement>
        </section>

        {/* Follow-up Center */}
        <section className="mt-10 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-5 sm:px-6">
            <h2 className="text-xl font-bold text-[#102A43]">
              <AdminUiText k={"Follow-up Center"} />
            </h2>

            <Link
              href="/admin/inquiries"
              className="text-sm font-semibold text-blue-700 transition hover:text-blue-900"
            >
              <AdminUiText k={"View Inquiries →"} />
            </Link>
          </div>

          <div className="grid grid-cols-3 gap-3 p-5 sm:gap-4 sm:p-6">
            {followUpStatistics.map((stat) => (
              <div key={stat.label} className="rounded-lg bg-slate-50 p-4">
                <p className="text-xs font-medium text-slate-500 sm:text-sm">{stat.label}</p>

                <p className={`mt-2 text-2xl font-bold tabular-nums sm:text-3xl ${stat.color}`}>
                  {stat.value}
                </p>
              </div>
            ))}
          </div>

          <div className="border-t border-slate-100">
            {visibleTasks.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-8 sm:px-6">
                <p className="font-medium text-slate-600">
                  <AdminUiText k={"No scheduled follow-ups"} />
                </p>

                <Link
                  href="/admin/inquiries"
                  className="rounded-lg bg-[#102A43] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#173954]"
                >
                  <AdminUiText k={"Open Inquiries"} />
                </Link>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {visibleTasks.map((task) => {
                  const category = getDueCategory(task.dueDate, today);

                  return (
                    <article
                      key={task.inquiryId}
                      className="flex flex-col justify-between gap-4 px-5 py-5 transition hover:bg-slate-50 sm:flex-row sm:items-center sm:px-6"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-3">
                          <Link
                            href={`/admin/inquiries/${task.inquiryId}#followups`}
                            className="font-bold text-blue-700 hover:text-blue-900 hover:underline"
                          >
                            {task.reference}
                          </Link>

                          <span
                            className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${getDueStyle(category)}`}
                          >
                            {getDueLabel(category)}
                          </span>
                        </div>

                        <p className="mt-2 font-semibold text-[#102A43]">{task.companyName}</p>

                        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-500">
                          <span>{task.channel}</span>
                          <span>{task.status}</span>
                          <span>
                            <AdminUiText k={"Due:"} /> {task.dueDate}
                          </span>
                        </div>
                      </div>

                      <Link
                        href={`/admin/inquiries/${task.inquiryId}#followups`}
                        className="inline-flex shrink-0 items-center justify-center rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-semibold text-[#102A43] transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                      >
                        <AdminUiText k={"View →"} />
                      </Link>
                    </article>
                  );
                })}
              </div>
            )}

            {followUpTasks.length > visibleTasks.length && (
              <div className="border-t border-slate-100 px-5 py-4 text-right sm:px-6">
                <Link
                  href="/admin/inquiries"
                  className="text-sm font-semibold text-blue-700 hover:underline"
                >
                  <AdminUiText k={"View All Follow-ups →"} />
                </Link>
              </div>
            )}
          </div>
        </section>

        {/* Recent Inquiries */}
        <section className="mt-10 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-5 sm:px-6">
            <h2 className="text-xl font-bold text-[#102A43]">
              <AdminUiText k={"Recent Inquiries"} />
            </h2>

            <Link
              href="/admin/inquiries"
              className="text-sm font-semibold text-blue-700 hover:text-blue-900"
            >
              <AdminUiText k={"View All →"} />
            </Link>
          </div>

          {recentInquiries.length === 0 ? (
            <div className="gr-empty-state">
              <span className="gr-overline">RFQ / 00</span>
              <p>
                <AdminUiText k={"No inquiries yet."} />
              </p>
              <Link href="/admin/inquiries" className="gr-button gr-button-outline mt-3">
                <AdminUiText k={"RFQs"} />
              </Link>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-6 py-4 font-semibold">
                      <AdminUiText k={"Customer"} />
                    </th>

                    <th className="px-6 py-4 font-semibold">
                      <AdminUiText k={"Products"} />
                    </th>

                    <th className="px-6 py-4 font-semibold">
                      <AdminUiText k={"Status"} />
                    </th>

                    <th className="px-6 py-4 font-semibold">
                      <AdminUiText k={"Submitted"} />
                    </th>

                    <th className="px-6 py-4 text-right font-semibold">
                      <AdminUiText k={"Action"} />
                    </th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100">
                  {recentInquiries.map((inquiry) => (
                    <tr key={inquiry.id} className="transition hover:bg-slate-50">
                      <td className="px-6 py-5">
                        <p className="font-semibold text-[#102A43]">{inquiry.company.name}</p>

                        <p className="mt-1 text-xs text-slate-500">
                          {inquiry.company.country || "—"}
                        </p>
                      </td>

                      <td className="max-w-xs px-6 py-5 text-slate-600">
                        {inquiry.items
                          .map(
                            (item) => `${item.modelSnapshot ?? "Unspecified"} × ${item.quantity}`,
                          )
                          .join(", ") || "—"}
                      </td>

                      <td className="px-6 py-5">
                        <span
                          className={`inline-flex rounded-full px-3 py-1 text-xs font-bold ${getStatusStyle(inquiry.status)}`}
                        >
                          {inquiry.status}
                        </span>
                      </td>

                      <td className="whitespace-nowrap px-6 py-5 text-xs text-slate-500">
                        {formatDate(inquiry.createdAt)}
                      </td>

                      <td className="px-6 py-5 text-right">
                        <Link
                          href={`/admin/inquiries/${inquiry.id}`}
                          className="inline-flex whitespace-nowrap rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-[#102A43] transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                        >
                          <AdminUiText k={"Open →"} />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

export default function AdminDashboardPage() {
  return (
    <Suspense
      fallback={
        <div
          role="status"
          className="min-h-[60vh] bg-[#F5F7FA] p-10 text-center text-sm text-slate-500"
        >
          <AdminUiText k={"Loading..."} />
        </div>
      }
    >
      <DashboardContent />
    </Suspense>
  );
}
