import {
  LocalizedOption as FinalUiOption,
  T as FinalUiText,
  LocalizedElement as FinalUiElement,
} from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { companyScope } from "@/lib/company-scope";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { assignCompanyOwner, saveCompany, saveContact, updateCompanyGrant } from "../actions";
import { formatRfqReference } from "@/lib/rfq-reference";
import {
  COMPANY_STATUSES,
  companyStatusLabel,
  normalizeCustomerCountry,
  normalizeCustomerName,
} from "@/lib/customer-dedup";

export const metadata: Metadata = {
  title: "Customer Profile | Global Robotics",
  robots: { index: false, follow: false },
};

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string }>;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const normalize = normalizeCustomerName;
const normalizeCountry = normalizeCustomerCountry;

function dateLabel(value: Date) {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(value);
}

async function CustomerProfile({ params, searchParams }: Props) {
  const session = await requirePermission("crm.read");
  const scope = companyScope(session.user);
  const canManage = hasAdminPermission(session.user.role, "crm.manage");
  const canViewInquiry = hasAdminPermission(session.user.role, "inquiries.manage");

  const { id } = await params;

  if (!UUID_RE.test(id)) {
    notFound();
  }

  const page = Number((await searchParams).page ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 40000000) notFound();

  const company = await prisma.company.findFirst({
    where: { AND: [{ id }, scope] },
    select: {
      id: true,
      name: true,
      country: true,
      status: true,
      ownerId: true,
      createdAt: true,
      _count: {
        select: {
          contacts: true,
          inquiries: true,
        },
      },
      contacts: {
        orderBy: { createdAt: "asc" },
        take: 50,
        select: {
          id: true,
          fullName: true,
          position: true,
          email: true,
          phone: true,
        },
      },
      inquiries: {
        take: 50,
        skip: (page - 1) * 50,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: {
          id: true,
          referenceSeq: true,
          createdAt: true,
          status: true,
          industry: true,
          contact: {
            select: {
              fullName: true,
            },
          },
        },
      },
    },
  });

  if (!company) {
    notFound();
  }

  const owners = canManage
    ? await prisma.user.findMany({
        where: {
          OR: [
            { banned: false, role: { in: ["admin", "sales", "sales_manager"] } },
            ...(company.ownerId ? [{ id: company.ownerId }] : []),
          ],
        },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      })
    : [];
  const grantUsers = canManage
    ? await prisma.user.findMany({
        where: {
          role: { in: ["operations", "finance", "analyst", "product_manager"] },
          OR: [{ banned: false }, { banned: null }],
        },
        select: { id: true, name: true, role: true },
        orderBy: { name: "asc" },
      })
    : [];
  const grants = canManage
    ? await prisma.companyAccessGrant.findMany({
        where: { companyId: id },
        select: { userId: true, purpose: true, user: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
      })
    : [];
  const candidates = canManage
    ? await prisma.company.findMany({
        where: {
          name: {
            equals: company.name,
            mode: "insensitive",
          },
          id: {
            not: company.id,
          },
        },
        take: 100,
        select: {
          id: true,
          name: true,
          country: true,
        },
      })
    : [];

  const possibleDuplicates = candidates.filter(
    (item) =>
      normalize(item.name) === normalize(company.name) &&
      normalizeCountry(item.country) === normalizeCountry(company.country),
  );

  const emailMatches = canManage
    ? await prisma.$queryRaw<{ id: string; name: string; email: string }[]>`
    SELECT DISTINCT c.id, c.name, lower(trim(other.email)) AS email
    FROM contacts own
    JOIN contacts other ON lower(trim(other.email)) = lower(trim(own.email))
    JOIN companies c ON c.id = other."companyId"
    WHERE own."companyId" = ${id}::uuid AND c.id <> own."companyId"
      AND trim(own.email) <> ''
    ORDER BY c.name, c.id, email
    LIMIT 50
  `
    : [];

  return (
    <main className="min-h-screen bg-[#F4F7FB]">
      <div className="mx-auto max-w-7xl px-5 py-10 sm:px-6 lg:py-14">
        <Link href="/admin/customers" className="text-sm font-bold text-blue-700">
          <AdminUiText k={"← Customer Directory"} />
        </Link>

        <header className="mt-8 border-b border-slate-200 pb-8">
          <h1 className="mt-3 break-words text-3xl font-bold text-[#102A43] sm:text-4xl">
            {company.name}
          </h1>

          <p className="mt-4 text-sm text-slate-600">
            {company.country}
            {" · "}
            {companyStatusLabel(company.status)}
            {" · "}
            <AdminUiText k={"Created"} /> {dateLabel(company.createdAt)}
          </p>
        </header>

        <details className="mt-6 rounded-xl border bg-white p-4">
          <summary className="cursor-pointer font-semibold">
            <AdminUiText k={"Edit company"} />
          </summary>
          <form action={saveCompany} className="mt-4 flex flex-wrap items-end gap-3">
            <input type="hidden" name="companyId" value={company.id} />
            <label className="grid gap-1 text-sm">
              <AdminUiText k={"Company"} />
              <input
                name="name"
                defaultValue={company.name}
                required
                maxLength={160}
                className="rounded border p-2"
              />
            </label>
            <label className="grid gap-1 text-sm">
              <AdminUiText k={"Country"} />
              <input
                name="country"
                defaultValue={company.country}
                required
                maxLength={100}
                className="rounded border p-2"
              />
            </label>
            <label className="grid gap-1 text-sm">
              <AdminUiText k={"Status"} />
              <select
                name="status"
                defaultValue={company.status}
                className="rounded border bg-white p-2"
              >
                {COMPANY_STATUSES.map((status) => (
                  <FinalUiOption
                    key={status}
                    value={status}
                    labelText={companyStatusLabel(status)}
                  />
                ))}
              </select>
            </label>
            <button className="rounded bg-blue-700 px-4 py-2 text-sm font-semibold text-white">
              <AdminUiText k={"Save"} />
            </button>
          </form>
        </details>
        {canManage && (
          <form action={assignCompanyOwner} className="mt-6 flex flex-wrap items-end gap-3">
            <input type="hidden" name="companyId" value={company.id} />
            <label className="grid gap-1 text-sm font-semibold">
              <AdminUiText k={"Owner"} />
              <select
                name="ownerId"
                defaultValue={company.ownerId ?? ""}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2"
              >
                <FinalUiOption value="" labelText={"Unassigned"} />
                {owners.map((owner) => (
                  <option key={owner.id} value={owner.id}>
                    {owner.name}
                  </option>
                ))}
              </select>
            </label>
            <button className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white">
              <AdminUiText k={"Assign"} />
            </button>
          </form>
        )}

        {canManage && (
          <section className="mt-6 rounded-xl border bg-white p-4">
            <h2 className="font-bold">
              <AdminUiText k={"Data access"} />
            </h2>
            <form action={updateCompanyGrant} className="mt-3 flex flex-wrap gap-3">
              <input type="hidden" name="companyId" value={company.id} />
              <select name="userId" required className="rounded border bg-white p-2">
                <FinalUiOption value="" labelText={"Select user"} />
                {grantUsers.map((user) => (
                  <option key={user.id} value={user.id}>
                    {user.name} ? {user.role}
                  </option>
                ))}
              </select>
              <button
                name="operation"
                value="grant"
                className="rounded bg-blue-700 px-4 py-2 text-sm font-semibold text-white"
              >
                <AdminUiText k={"Grant"} />
              </button>
            </form>
            <ul className="mt-3 divide-y">
              {grants.map((grant) => (
                <li
                  key={grant.userId + grant.purpose}
                  className="flex flex-wrap items-center justify-between gap-2 py-2"
                >
                  <span>
                    {grant.user.name} ? {grant.purpose}
                  </span>
                  <form action={updateCompanyGrant}>
                    <input type="hidden" name="companyId" value={company.id} />
                    <input type="hidden" name="userId" value={grant.userId} />
                    <input type="hidden" name="purpose" value={grant.purpose} />
                    <button
                      name="operation"
                      value="revoke"
                      className="rounded border px-3 py-2 text-sm"
                    >
                      <AdminUiText k={"Revoke"} />
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="mt-8 grid gap-5 sm:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <p className="text-sm font-semibold text-slate-500">
              <AdminUiText k={"Contacts"} />
            </p>

            <p className="mt-3 text-4xl font-bold text-[#102A43]">{company._count.contacts}</p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <p className="text-sm font-semibold text-slate-500">
              <AdminUiText k={"RFQ History"} />
            </p>

            <p className="mt-3 text-4xl font-bold text-[#102A43]">{company._count.inquiries}</p>
          </div>
        </section>

        {possibleDuplicates.length > 0 && (
          <section className="mt-8 rounded-2xl border border-amber-200 bg-amber-50 p-6">
            <h2 className="text-lg font-bold text-amber-900">
              <AdminUiText k={"Potential Duplicate Customer Records"} />
            </h2>

            <p className="mt-2 text-sm leading-7 text-amber-800">
              <AdminUiText
                k={
                  "Other records have a matching company name and country. Review the original inquiries before making any changes."
                }
              />
            </p>

            <div className="mt-5 flex flex-wrap gap-3">
              {possibleDuplicates.map((item) => (
                <Link
                  key={item.id}
                  href={`/admin/customers/${item.id}`}
                  className="rounded-lg border border-amber-300 bg-white px-4 py-3 text-sm font-semibold text-amber-900"
                >
                  {item.name} →
                </Link>
              ))}
            </div>
          </section>
        )}

        {emailMatches.length > 0 && (
          <section className="mt-8 rounded-2xl border border-amber-200 bg-amber-50 p-6">
            <h2 className="text-lg font-bold text-amber-900">
              <AdminUiText k={"Shared contact emails"} />
            </h2>
            <p className="mt-2 text-sm text-amber-800">
              <AdminUiText k={"Review these profiles to verify the buyer?s identity."} />
            </p>
            <ul className="mt-4 space-y-2">
              {emailMatches.map((match) => (
                <li key={match.id + match.email}>
                  <Link
                    className="font-semibold text-blue-700"
                    href={`/admin/customers/${match.id}`}
                  >
                    {match.name} ? {match.email}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <h2 className="text-2xl font-bold text-[#102A43]">
            <AdminUiText k={"Customer Contacts"} />
          </h2>

          <details className="mt-4">
            <summary className="cursor-pointer font-semibold text-blue-700">
              <AdminUiText k={"Add contact"} />
            </summary>
            <form action={saveContact} className="mt-3 flex flex-wrap items-end gap-3">
              <input type="hidden" name="companyId" value={company.id} />
              <label className="grid gap-1 text-sm">
                <AdminUiText k={"Name"} />
                <input name="fullName" required maxLength={160} className="rounded border p-2" />
              </label>
              <label className="grid gap-1 text-sm">
                <AdminUiText k={"Position"} />
                <input name="position" maxLength={120} className="rounded border p-2" />
              </label>
              <label className="grid gap-1 text-sm">
                <AdminUiText k={"Email"} />
                <input
                  name="email"
                  type="email"
                  required
                  maxLength={254}
                  className="rounded border p-2"
                />
              </label>
              <label className="grid gap-1 text-sm">
                <AdminUiText k={"Phone"} />
                <input name="phone" maxLength={80} className="rounded border p-2" />
              </label>
              <button className="rounded bg-blue-700 px-4 py-2 text-sm font-semibold text-white">
                <AdminUiText k={"Create"} />
              </button>
            </form>
          </details>
          {company.contacts.length === 0 ? (
            <p className="mt-5 text-sm text-slate-500">
              <AdminUiText k={"No contacts recorded."} />
            </p>
          ) : (
            <div className="mt-6 grid gap-4 md:grid-cols-2">
              {company.contacts.map((contact) => (
                <div key={contact.id} className="rounded-xl border border-slate-200 p-5">
                  <p className="font-bold text-[#102A43]">{contact.fullName}</p>
                  {contact.position && (
                    <p className="mt-1 text-sm text-slate-600">{contact.position}</p>
                  )}
                  <details className="mt-2">
                    <summary className="cursor-pointer text-sm font-semibold text-blue-700">
                      <AdminUiText k={"Edit"} />
                    </summary>
                    <form action={saveContact} className="mt-3 grid gap-2">
                      <input type="hidden" name="companyId" value={company.id} />
                      <input type="hidden" name="contactId" value={contact.id} />
                      <label className="grid gap-1 text-sm">
                        <AdminUiText k={"Name"} />
                        <input
                          name="fullName"
                          defaultValue={contact.fullName}
                          required
                          maxLength={160}
                          className="rounded border p-2"
                        />
                      </label>
                      <label className="grid gap-1 text-sm">
                        <AdminUiText k={"Position"} />
                        <input
                          name="position"
                          defaultValue={contact.position ?? ""}
                          maxLength={120}
                          className="rounded border p-2"
                        />
                      </label>
                      <label className="grid gap-1 text-sm">
                        <AdminUiText k={"Email"} />
                        <input
                          name="email"
                          type="email"
                          defaultValue={contact.email}
                          required
                          maxLength={254}
                          className="rounded border p-2"
                        />
                      </label>
                      <label className="grid gap-1 text-sm">
                        <AdminUiText k={"Phone"} />
                        <input
                          name="phone"
                          defaultValue={contact.phone ?? ""}
                          maxLength={80}
                          className="rounded border p-2"
                        />
                      </label>
                      <button className="rounded bg-blue-700 px-4 py-2 text-sm font-semibold text-white">
                        <AdminUiText k={"Save"} />
                      </button>
                    </form>
                  </details>

                  <p className="mt-3 break-all text-sm text-slate-600">{contact.email}</p>

                  <p className="mt-2 text-sm text-slate-500">
                    {contact.phone || <FinalUiText k={"No phone provided"} />}
                  </p>
                </div>
              ))}
            </div>
          )}

          {company._count.contacts > 50 && (
            <p className="mt-5 text-xs text-slate-500">
              <AdminUiText k={"Showing the first 50 contacts."} />
            </p>
          )}
        </section>

        <section className="mt-8 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="border-b border-slate-100 p-6 sm:p-8">
            <h2 className="text-2xl font-bold text-[#102A43]">
              <AdminUiText k={"Inquiry History"} />
            </h2>

            <p className="mt-2 text-sm text-slate-500">
              <AdminUiText k={"Previously submitted requests linked to this company record."} />
            </p>
          </div>

          {company.inquiries.length === 0 ? (
            <p className="p-8 text-sm text-slate-500">
              <AdminUiText k={"No inquiries recorded."} />
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {company.inquiries.map((inquiry) => (
                <article
                  key={inquiry.id}
                  className="flex flex-wrap items-center justify-between gap-5 p-6"
                >
                  <div>
                    <p className="font-mono text-sm font-bold text-blue-700">
                      {formatRfqReference(inquiry.referenceSeq, inquiry.createdAt)}
                    </p>

                    <p className="mt-2 text-sm font-semibold text-[#102A43]">
                      {inquiry.contact.fullName}
                    </p>

                    <p className="mt-2 text-xs text-slate-500">
                      {dateLabel(inquiry.createdAt)}
                      {" · "}
                      {inquiry.status}
                      {inquiry.industry ? ` · ${inquiry.industry}` : ""}
                    </p>
                  </div>

                  {canViewInquiry && (
                    <Link
                      href={`/admin/inquiries/${inquiry.id}`}
                      className="rounded-lg border border-blue-200 bg-blue-50 px-5 py-3 text-sm font-bold text-blue-700"
                    >
                      <AdminUiText k={"View RFQ →"} />
                    </Link>
                  )}
                </article>
              ))}
            </div>
          )}

          {company._count.inquiries > 50 && (
            <FinalUiElement
              as="nav"
              i18nFields={["aria-label"]}
              aria-label="Inquiry history pages"
              className="flex gap-5 p-5 text-sm font-semibold text-blue-700"
            >
              {page > 1 && (
                <Link href={`/admin/customers/${id}?page=${page - 1}`}>
                  <AdminUiText k={"Previous"} />
                </Link>
              )}
              {page * 50 < company._count.inquiries && (
                <Link href={`/admin/customers/${id}?page=${page + 1}`}>
                  <AdminUiText k={"Next"} />
                </Link>
              )}
            </FinalUiElement>
          )}
        </section>

        <p className="mt-8 text-xs leading-6 text-slate-500">
          <AdminUiText
            k={
              "Customer information is based on submitted RFQ records and may be unverified. Possible duplicates are not merged automatically."
            }
          />
        </p>
      </div>
    </main>
  );
}

export default function CustomerProfilePage(props: Props) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 p-12 text-center text-sm text-slate-500">
          <AdminUiText k={"Loading customer profile..."} />
        </div>
      }
    >
      <CustomerProfile {...props} />
    </Suspense>
  );
}
