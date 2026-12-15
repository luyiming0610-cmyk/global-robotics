import {
  LocalizedElement as FinalUiElement,
  LocalizedOption as FinalUiOption,
} from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { T, Label } from "@/components/i18n/LanguageProvider";

import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { companyScope } from "@/lib/company-scope";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { formatRfqReference } from "@/lib/rfq-reference";
import CreateCompanyForm from "@/components/admin/CreateCompanyForm";
import {
  COMPANY_STATUSES,
  companyStatusLabel,
  isCompanyStatus,
  normalizeCustomerCountry,
  normalizeCustomerName,
} from "@/lib/customer-dedup";

export const metadata: Metadata = {
  title: "Customer Directory | Global Robotics",
  robots: { index: false, follow: false },
};

type PageProps = {
  searchParams: Promise<{
    q?: string | string[];
    country?: string | string[];
    status?: string | string[];
    page?: string | string[];
    owner?: string | string[];
  }>;
};

const PAGE_SIZE = 12;

function first(value?: string | string[]) {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

const normalizeName = normalizeCustomerName;
const normalizeCountry = normalizeCustomerCountry;

function formatDate(date: Date) {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(date);
}

async function CustomerDirectory({ searchParams }: PageProps) {
  const session = await requirePermission("crm.read");
  const scope = companyScope(session.user);
  const canManage = hasAdminPermission(session.user.role, "crm.manage");

  const params = await searchParams;

  const q = first(params.q).trim().slice(0, 100);
  const country = first(params.country).trim().slice(0, 100);

  const rawStatus = first(params.status).trim().toUpperCase();
  const status = isCompanyStatus(rawStatus) ? rawStatus : "";
  const owner = first(params.owner).slice(0, 128);
  const pageNumber = Number(first(params.page));

  const requestedPage =
    Number.isSafeInteger(pageNumber) && pageNumber > 0 ? Math.min(pageNumber, 1000000) : 1;

  const where = {
    AND: [scope],
    ...(owner === "unassigned" ? { ownerId: null } : owner ? { ownerId: owner } : {}),
    ...(status ? { status } : {}),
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

  const [totalCustomers, totalMatched, countries, owners] = await Promise.all([
    prisma.company.count({ where: scope }),

    prisma.company.count({ where }),

    prisma.company.findMany({
      where: scope,
      select: { country: true },
      distinct: ["country"],
      orderBy: { country: "asc" },
    }),
    prisma.user.findMany({
      where: { ownedCompanies: { some: scope } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalMatched / PAGE_SIZE));

  const page = Math.min(requestedPage, totalPages);

  const customers = await prisma.company.findMany({
    where,
    take: PAGE_SIZE,
    skip: (page - 1) * PAGE_SIZE,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      name: true,
      country: true,
      status: true,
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
  const relatedNames = [...new Set(customers.map((item) => item.name))];

  const duplicateCandidates =
    relatedNames.length > 0
      ? await prisma.company.findMany({
          where: {
            AND: [scope],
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
    const key = normalizeName(item.name) + "|" + normalizeCountry(item.country);

    duplicateCounts.set(key, (duplicateCounts.get(key) ?? 0) + 1);
  }

  function buildUrl(nextPage: number) {
    const query = new URLSearchParams();

    if (q) query.set("q", q);
    if (owner) query.set("owner", owner);
    if (status) query.set("status", status);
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
            <AdminUiText k={"← Dashboard"} />
          </Link>

          {canManage && (
            <Link href="/admin/inquiries">
              <AdminUiText k={"Inquiries"} />
            </Link>
          )}
          {canManage && (
            <Link href="/admin/customers/reassignment">
              <AdminUiText k={"Reassignment"} />
            </Link>
          )}

          {canManage && (
            <Link href="/admin/work-queue">
              <AdminUiText k={"Work Queue"} />
            </Link>
          )}
        </div>

        <header className="mt-8 border-b border-slate-200 pb-8">
          <h1 className="mt-3 text-3xl font-bold text-[#102A43] sm:text-4xl">
            <T k="Customer Directory" />
          </h1>
        </header>

        <details className="mt-6 rounded-xl border bg-white p-4">
          <summary className="cursor-pointer font-semibold">
            <T k="Add company" />
          </summary>
          <CreateCompanyForm />
        </details>
        <section className="mt-8 grid gap-5 sm:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <p className="text-sm font-medium text-slate-500">
              <T k="Company Records" />
            </p>

            <p className="mt-3 text-4xl font-bold text-[#102A43]">{totalCustomers}</p>

            <p className="mt-2 text-xs text-slate-500">
              <AdminUiText k={"Includes unverified test records"} />
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <p className="text-sm font-medium text-slate-500">
              <AdminUiText k={"Matching Customers"} />
            </p>

            <p className="mt-3 text-4xl font-bold text-[#102A43]">{totalMatched}</p>

            <p className="mt-2 text-xs text-slate-500">
              <AdminUiText k={"Based on current search and filters"} />
            </p>
          </div>
        </section>

        <section className="mt-8 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="border-b border-slate-100 p-6 sm:p-8">
            <h2 className="text-xl font-bold text-[#102A43]">
              <AdminUiText k={"Search Customers"} />
            </h2>

            <form
              action="/admin/customers"
              method="get"
              className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
            >
              <div>
                <label
                  htmlFor="customer-search"
                  className="mb-2 block text-xs font-bold text-slate-600"
                >
                  <T k="COMPANY / CONTACT / EMAIL" />
                </label>

                <FinalUiElement
                  as="input"
                  i18nFields={["placeholder"]}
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
                  <T k="COUNTRY / REGION" />
                </label>

                <select
                  id="customer-country"
                  name="country"
                  defaultValue={country}
                  className={inputClass}
                >
                  <FinalUiOption value="" labelText={"All Countries"} />

                  {countries.map((item) => (
                    <option key={item.country} value={item.country}>
                      {item.country}
                    </option>
                  ))}
                </select>
              </div>

              <label className="grid gap-2 text-xs font-bold text-slate-600">
                <AdminUiText k={"STATUS"} />
                <select name="status" defaultValue={status} className={inputClass}>
                  <FinalUiOption value="" labelText={"All Statuses"} />
                  {COMPANY_STATUSES.map((item) => (
                    <FinalUiOption key={item} value={item} labelText={companyStatusLabel(item)} />
                  ))}
                </select>
              </label>
              <label className="grid gap-2 text-xs font-bold text-slate-600">
                <AdminUiText k={"OWNER"} />
                <select name="owner" defaultValue={owner} className={inputClass}>
                  <FinalUiOption value="" labelText={"All Owners"} />
                  {canManage && <FinalUiOption value="unassigned" labelText={"Unassigned"} />}
                  {owners.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex items-end gap-2">
                <button
                  type="submit"
                  className="rounded-lg bg-blue-600 px-5 py-3 text-sm font-bold text-white"
                >
                  <T k="Search" />
                </button>

                <Link
                  href="/admin/customers"
                  className="rounded-lg border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-600"
                >
                  <T k="Reset" />
                </Link>
              </div>
            </form>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 px-6 py-4 text-xs text-slate-600">
            <span>
              {totalMatched} <AdminUiText k={"matching company records"} />
            </span>

            <span>
              <AdminUiText k={"Page"} /> {page} <AdminUiText k={"of"} /> {totalPages}
            </span>
          </div>

          {customers.length === 0 ? (
            <div className="p-10 text-center">
              <h3 className="font-bold text-[#102A43]">
                <T k="No Customers Found" />
              </h3>

              <p className="mt-3 text-sm text-slate-500">
                <T k="Try another keyword or country." />
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {customers.map((customer) => {
                const key = normalizeName(customer.name) + "|" + normalizeCountry(customer.country);

                const similarCount = duplicateCounts.get(key) ?? 1;

                const latestInquiry = customer.inquiries[0];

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

                        <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
                          <Label value={companyStatusLabel(customer.status)} />
                        </span>

                        {similarCount > 1 && (
                          <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">
                            <T k="Possible Duplicate" />
                          </span>
                        )}
                      </div>

                      <p className="mt-2 text-sm text-slate-600">
                        {customer.country}
                        {" · "}
                        <AdminUiText k={"Added"} /> {formatDate(customer.createdAt)}
                      </p>

                      <p className="mt-3 text-sm text-slate-700">
                        {customer._count.contacts} <AdminUiText k={"contacts"} />
                        {" · "}
                        {customer._count.inquiries} <AdminUiText k={"inquiries"} />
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
                          <AdminUiText k={"Latest:"} />{" "}
                          {formatRfqReference(latestInquiry.referenceSeq, latestInquiry.createdAt)}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-3">
                      <Link
                        href={`/admin/customers/${customer.id}`}
                        className="rounded-lg bg-blue-600 px-5 py-3 text-sm font-bold text-white"
                      >
                        <AdminUiText k={"View Customer →"} />
                      </Link>

                      {canManage && latestInquiry && (
                        <Link
                          href={`/admin/inquiries/${latestInquiry.id}`}
                          className="rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-bold text-[#102A43]"
                        >
                          <AdminUiText k={"Latest RFQ"} />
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
              <AdminUiText k={"Showing"} /> {totalMatched === 0 ? 0 : (page - 1) * PAGE_SIZE + 1}–
              {Math.min(page * PAGE_SIZE, totalMatched)} <AdminUiText k={"of"} /> {totalMatched}
            </span>

            <FinalUiElement
              as="nav"
              i18nFields={["aria-label"]}
              className="flex gap-2"
              aria-label="Customer pagination"
            >
              {page > 1 && (
                <Link
                  href={buildUrl(page - 1)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-blue-700"
                >
                  <AdminUiText k={"← Previous"} />
                </Link>
              )}

              {page < totalPages && (
                <Link
                  href={buildUrl(page + 1)}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white"
                >
                  <AdminUiText k={"Next →"} />
                </Link>
              )}
            </FinalUiElement>
          </div>
        </section>

        <div className="mt-8 rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm leading-7 text-amber-900">
          <AdminUiText
            k={
              "Potential duplicates are identified using company names and normalized country labels. They are suggestions for manual review, not proof that two records represent the same legal entity. No records are merged automatically."
            }
          />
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
          <AdminUiText k={"Loading customers..."} />
        </div>
      }
    >
      <CustomerDirectory {...props} />
    </Suspense>
  );
}
