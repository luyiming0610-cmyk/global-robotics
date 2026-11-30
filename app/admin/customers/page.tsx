
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { formatRfqReference } from "@/lib/rfq-reference";

export const metadata: Metadata = {
  title: "Customer Directory | Global Robotics",
  robots: { index: false, follow: false },
};

type PageProps = {
  searchParams: Promise<{
    q?: string | string[];
    country?: string | string[];
    page?: string | string[];
  }>;
};

const PAGE_SIZE = 12;

function first(value?: string | string[]) {
  return Array.isArray(value)
    ? value[0] ?? ""
    : value ?? "";
}

function normalizeName(value: string) {
  return value
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function normalizeCountry(value: string) {
  const key = normalizeName(value);

  if (
    ["英国", "uk", "united kingdom", "great britain"].includes(key)
  ) {
    return "GB";
  }

  if (["中国", "china", "prc"].includes(key)) {
    return "CN";
  }

  if (["美国", "usa", "us", "united states"].includes(key)) {
    return "US";
  }

  return key;
}

function formatDate(date: Date) {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(date);
}

async function CustomerDirectory({
  searchParams,
}: PageProps) {
  await requirePermission("crm.manage");

  const params = await searchParams;

  const q = first(params.q).trim().slice(0, 100);
  const country = first(params.country)
    .trim()
    .slice(0, 100);

  const pageNumber = Number(first(params.page));

  const requestedPage =
    Number.isSafeInteger(pageNumber) && pageNumber > 0
      ? Math.min(pageNumber, 1000000)
      : 1;

  const where = {
    ...(country
      ? {
          country: {
            equals: country,
            mode: "insensitive" as const,
          },
        }
      : {}),

    ...(q
      ? {
          OR: [
            {
              name: {
                contains: q,
                mode: "insensitive" as const,
              },
            },
            {
              contacts: {
                some: {
                  fullName: {
                    contains: q,
                    mode: "insensitive" as const,
                  },
                },
              },
            },
            {
              contacts: {
                some: {
                  email: {
                    contains: q,
                    mode: "insensitive" as const,
                  },
                },
              },
            },
          ],
        }
      : {}),
  };

  const [totalCustomers, totalMatched, countries] =
    await Promise.all([
      prisma.company.count(),

      prisma.company.count({ where }),

      prisma.company.findMany({
        select: { country: true },
        distinct: ["country"],
        orderBy: { country: "asc" },
      }),
    ]);

  const totalPages = Math.max(
    1,
    Math.ceil(totalMatched / PAGE_SIZE)
  );

  const page = Math.min(requestedPage, totalPages);

  const customers = await prisma.company.findMany({
    where,
    take: PAGE_SIZE,
    skip: (page - 1) * PAGE_SIZE,
    orderBy: [
      { createdAt: "desc" },
      { id: "desc" },
    ],
    select: {
      id: true,
      name: true,
      country: true,
      createdAt: true,
      _count: {
        select: {
          contacts: true,
          inquiries: true,
        },
      },
      contacts: {
        take: 1,
        orderBy: { createdAt: "asc" },
        select: {
          fullName: true,
          email: true,
        },
      },
      inquiries: {
        take: 1,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          referenceSeq: true,
          createdAt: true,
        },
      },
    },
  });

  // Detect possible duplicates without changing
  // any customer or inquiry records.
  const relatedNames = [
    ...new Set(customers.map((item) => item.name)),
  ];

  const duplicateCandidates =
    relatedNames.length > 0
      ? await prisma.company.findMany({
          where: {
            OR: relatedNames.map((name) => ({
              name: {
                equals: name,
                mode: "insensitive" as const,
              },
            })),
          },
          select: {
            id: true,
            name: true,
            country: true,
          },
        })
      : [];

  const duplicateCounts = new Map<string, number>();

  for (const item of duplicateCandidates) {
    const key =
      normalizeName(item.name) +
      "|" +
      normalizeCountry(item.country);

    duplicateCounts.set(
      key,
      (duplicateCounts.get(key) ?? 0) + 1
    );
  }

  function buildUrl(nextPage: number) {
    const query = new URLSearchParams();

    if (q) query.set("q", q);
    if (country) query.set("country", country);

    query.set("page", String(nextPage));

    return `/admin/customers?${query.toString()}`;
  }

  const inputClass =
    "w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm text-[#102A43] outline-none focus:border-blue-500";

  return (
    <main className="min-h-screen bg-[#F4F7FB]">
      <div className="mx-auto max-w-7xl px-5 py-10 sm:px-6 lg:py-14">
        <div className="flex flex-wrap gap-5 text-sm font-bold text-blue-700">
          <Link href="/admin">
            ← Dashboard
          </Link>

          <Link href="/admin/inquiries">
            Inquiries
          </Link>

          <Link href="/admin/work-queue">
            Work Queue
          </Link>
        </div>

        <header className="mt-8 border-b border-slate-200 pb-8">

          <h1 className="mt-3 text-3xl font-bold text-[#102A43] sm:text-4xl">
            Customer Directory
          </h1>
        </header>

        <section className="mt-8 grid gap-5 sm:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <p className="text-sm font-medium text-slate-500">
              Company Records
            </p>

            <p className="mt-3 text-4xl font-bold text-[#102A43]">
              {totalCustomers}
            </p>

            <p className="mt-2 text-xs text-slate-500">
              Includes unverified test records
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <p className="text-sm font-medium text-slate-500">
              Matching Customers
            </p>

            <p className="mt-3 text-4xl font-bold text-[#102A43]">
              {totalMatched}
            </p>

            <p className="mt-2 text-xs text-slate-500">
              Based on current search and filters
            </p>
          </div>
        </section>

        <section className="mt-8 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="border-b border-slate-100 p-6 sm:p-8">
            <h2 className="text-xl font-bold text-[#102A43]">
              Search Customers
            </h2>

            <form
              action="/admin/customers"
              method="get"
              className="mt-6 grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]"
            >
              <div>
                <label
                  htmlFor="customer-search"
                  className="mb-2 block text-xs font-bold text-slate-600"
                >
                  COMPANY / CONTACT / EMAIL
                </label>

                <input
                  id="customer-search"
                  name="q"
                  type="search"
                  maxLength={100}
                  defaultValue={q}
                  placeholder="Search customers..."
                  className={inputClass}
                />
              </div>

              <div>
                <label
                  htmlFor="customer-country"
                  className="mb-2 block text-xs font-bold text-slate-600"
                >
                  COUNTRY / REGION
                </label>

                <select
                  id="customer-country"
                  name="country"
                  defaultValue={country}
                  className={inputClass}
                >
                  <option value="">
                    All Countries
                  </option>

                  {countries.map((item) => (
                    <option
                      key={item.country}
                      value={item.country}
                    >
                      {item.country}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-end gap-2">
                <button
                  type="submit"
                  className="rounded-lg bg-blue-600 px-5 py-3 text-sm font-bold text-white"
                >
                  Search
                </button>

                <Link
                  href="/admin/customers"
                  className="rounded-lg border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-600"
                >
                  Reset
                </Link>
              </div>
            </form>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 px-6 py-4 text-xs text-slate-600">
            <span>
              {totalMatched} matching company records
            </span>

            <span>
              Page {page} of {totalPages}
            </span>
          </div>

          {customers.length === 0 ? (
            <div className="p-10 text-center">
              <h3 className="font-bold text-[#102A43]">
                No Customers Found
              </h3>

              <p className="mt-3 text-sm text-slate-500">
                Try another keyword or country.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {customers.map((customer) => {
                const key =
                  normalizeName(customer.name) +
                  "|" +
                  normalizeCountry(customer.country);

                const similarCount =
                  duplicateCounts.get(key) ?? 1;

                const latestInquiry =
                  customer.inquiries[0];

                return (
                  <article
                    key={customer.id}
                    className="grid gap-5 p-6 transition hover:bg-slate-50 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-3">
                        <h3 className="break-words text-lg font-bold text-[#102A43]">
                          {customer.name}
                        </h3>

                        {similarCount > 1 && (
                          <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">
                            Possible Duplicate
                          </span>
                        )}
                      </div>

                      <p className="mt-2 text-sm text-slate-600">
                        {customer.country}
                        {" · "}
                        Added {formatDate(customer.createdAt)}
                      </p>

                      <p className="mt-3 text-sm text-slate-700">
                        {customer._count.contacts} contacts
                        {" · "}
                        {customer._count.inquiries} inquiries
                      </p>

                      {customer.contacts[0] && (
                        <p className="mt-2 break-all text-xs text-slate-500">
                          {customer.contacts[0].fullName}
                          {" · "}
                          {customer.contacts[0].email}
                        </p>
                      )}

                      {latestInquiry && (
                        <p className="mt-2 font-mono text-xs text-blue-700">
                          Latest:{" "}
                          {formatRfqReference(
                            latestInquiry.referenceSeq,
                            latestInquiry.createdAt
                          )}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-3">
                      <Link
                        href={`/admin/customers/${customer.id}`}
                        className="rounded-lg bg-blue-600 px-5 py-3 text-sm font-bold text-white"
                      >
                        View Customer →
                      </Link>

                      {latestInquiry && (
                        <Link
                          href={`/admin/inquiries/${latestInquiry.id}`}
                          className="rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-bold text-[#102A43]"
                        >
                          Latest RFQ
                        </Link>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 p-6">
            <span className="text-xs text-slate-500">
              Showing{" "}
              {totalMatched === 0
                ? 0
                : (page - 1) * PAGE_SIZE + 1}
              –{Math.min(page * PAGE_SIZE, totalMatched)}
              {" "}of {totalMatched}
            </span>

            <nav
              className="flex gap-2"
              aria-label="Customer pagination"
            >
              {page > 1 && (
                <Link
                  href={buildUrl(page - 1)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-blue-700"
                >
                  ← Previous
                </Link>
              )}

              {page < totalPages && (
                <Link
                  href={buildUrl(page + 1)}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white"
                >
                  Next →
                </Link>
              )}
            </nav>
          </div>
        </section>

        <div className="mt-8 rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm leading-7 text-amber-900">
          Potential duplicates are identified using
          company names and normalized country
          labels. They are suggestions for manual
          review, not proof that two records represent
          the same legal entity. No records are merged
          automatically.
        </div>
      </div>
    </main>
  );
}

export default function CustomersPage(props: PageProps) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 p-12 text-center text-sm text-slate-500">
          Loading customers...
        </div>
      }
    >
      <CustomerDirectory {...props} />
    </Suspense>
  );
}
