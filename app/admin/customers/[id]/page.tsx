
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { formatRfqReference } from "@/lib/rfq-reference";

export const metadata: Metadata = {
  title: "Customer Profile | Global Robotics",
  robots: { index: false, follow: false },
};

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string }>;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalize(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function normalizeCountry(value: string) {
  const key = normalize(value);

  if (
    ["英国", "uk", "united kingdom", "great britain"].includes(key)
  ) {
    return "GB";
  }

  if (["中国", "china", "prc"].includes(key)) {
    return "CN";
  }

  if (["美国", "us", "usa", "united states"].includes(key)) {
    return "US";
  }

  return key;
}

function dateLabel(value: Date) {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(value);
}

async function CustomerProfile({ params, searchParams }: Props) {
  await requirePermission("crm.manage");

  const { id } = await params;

  if (!UUID_RE.test(id)) {
    notFound();
  }

  const page = Number((await searchParams).page ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 40000000) notFound();

  const company = await prisma.company.findUnique({
    where: { id },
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
        orderBy: { createdAt: "asc" },
        take: 50,
        select: {
          id: true,
          fullName: true,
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

  const candidates = await prisma.company.findMany({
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
  });

  const possibleDuplicates = candidates.filter(
    (item) =>
      normalize(item.name) === normalize(company.name) &&
      normalizeCountry(item.country) ===
        normalizeCountry(company.country)
  );

  const emailMatches = await prisma.$queryRaw<{ id: string; name: string; email: string }[]>`
    SELECT DISTINCT c.id, c.name, lower(trim(other.email)) AS email
    FROM contacts own
    JOIN contacts other ON lower(trim(other.email)) = lower(trim(own.email))
    JOIN companies c ON c.id = other."companyId"
    WHERE own."companyId" = ${id}::uuid AND c.id <> own."companyId"
      AND trim(own.email) <> ''
    ORDER BY c.name, c.id, email
    LIMIT 50
  `;

  return (
    <main className="min-h-screen bg-[#F4F7FB]">
      <div className="mx-auto max-w-7xl px-5 py-10 sm:px-6 lg:py-14">
        <Link
          href="/admin/customers"
          className="text-sm font-bold text-blue-700"
        >
          ← Customer Directory
        </Link>

        <header className="mt-8 border-b border-slate-200 pb-8">

          <h1 className="mt-3 break-words text-3xl font-bold text-[#102A43] sm:text-4xl">
            {company.name}
          </h1>

          <p className="mt-4 text-sm text-slate-600">
            {company.country}
            {" · "}
            Created {dateLabel(company.createdAt)}
          </p>
        </header>

        <section className="mt-8 grid gap-5 sm:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <p className="text-sm font-semibold text-slate-500">
              Contacts
            </p>

            <p className="mt-3 text-4xl font-bold text-[#102A43]">
              {company._count.contacts}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <p className="text-sm font-semibold text-slate-500">
              RFQ History
            </p>

            <p className="mt-3 text-4xl font-bold text-[#102A43]">
              {company._count.inquiries}
            </p>
          </div>
        </section>

        {possibleDuplicates.length > 0 && (
          <section className="mt-8 rounded-2xl border border-amber-200 bg-amber-50 p-6">
            <h2 className="text-lg font-bold text-amber-900">
              Potential Duplicate Customer Records
            </h2>

            <p className="mt-2 text-sm leading-7 text-amber-800">
              Other records have a matching company
              name and country. Review the original
              inquiries before making any changes.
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
            <h2 className="text-lg font-bold text-amber-900">Shared contact emails</h2>
            <p className="mt-2 text-sm text-amber-800">Review these profiles to verify the buyer?s identity.</p>
            <ul className="mt-4 space-y-2">
              {emailMatches.map(match => (
                <li key={match.id + match.email}>
                  <Link className="font-semibold text-blue-700" href={`/admin/customers/${match.id}`}>
                    {match.name} ? {match.email}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <h2 className="text-2xl font-bold text-[#102A43]">
            Customer Contacts
          </h2>

          {company.contacts.length === 0 ? (
            <p className="mt-5 text-sm text-slate-500">
              No contacts recorded.
            </p>
          ) : (
            <div className="mt-6 grid gap-4 md:grid-cols-2">
              {company.contacts.map((contact) => (
                <div
                  key={contact.id}
                  className="rounded-xl border border-slate-200 p-5"
                >
                  <p className="font-bold text-[#102A43]">
                    {contact.fullName}
                  </p>

                  <p className="mt-3 break-all text-sm text-slate-600">
                    {contact.email}
                  </p>

                  <p className="mt-2 text-sm text-slate-500">
                    {contact.phone || "No phone provided"}
                  </p>
                </div>
              ))}
            </div>
          )}

          {company._count.contacts > 50 && (
            <p className="mt-5 text-xs text-slate-500">
              Showing the first 50 contacts.
            </p>
          )}
        </section>

        <section className="mt-8 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="border-b border-slate-100 p-6 sm:p-8">
            <h2 className="text-2xl font-bold text-[#102A43]">
              Inquiry History
            </h2>

            <p className="mt-2 text-sm text-slate-500">
              Previously submitted requests linked
              to this company record.
            </p>
          </div>

          {company.inquiries.length === 0 ? (
            <p className="p-8 text-sm text-slate-500">
              No inquiries recorded.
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
                      {formatRfqReference(
                        inquiry.referenceSeq,
                        inquiry.createdAt
                      )}
                    </p>

                    <p className="mt-2 text-sm font-semibold text-[#102A43]">
                      {inquiry.contact.fullName}
                    </p>

                    <p className="mt-2 text-xs text-slate-500">
                      {dateLabel(inquiry.createdAt)}
                      {" · "}
                      {inquiry.status}
                      {inquiry.industry
                        ? ` · ${inquiry.industry}`
                        : ""}
                    </p>
                  </div>

                  <Link
                    href={`/admin/inquiries/${inquiry.id}`}
                    className="rounded-lg border border-blue-200 bg-blue-50 px-5 py-3 text-sm font-bold text-blue-700"
                  >
                    View RFQ →
                  </Link>
                </article>
              ))}
            </div>
          )}

          {company._count.inquiries > 50 && (
            <nav aria-label="Inquiry history pages" className="flex gap-5 p-5 text-sm font-semibold text-blue-700">
              {page > 1 && <Link href={`/admin/customers/${id}?page=${page - 1}`}>Previous</Link>}
              {page * 50 < company._count.inquiries && <Link href={`/admin/customers/${id}?page=${page + 1}`}>Next</Link>}
            </nav>
          )}
        </section>

        <p className="mt-8 text-xs leading-6 text-slate-500">
          Customer information is based on submitted
          RFQ records and may be unverified. Possible
          duplicates are not merged automatically.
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
          Loading customer profile...
        </div>
      }
    >
      <CustomerProfile {...props} />
    </Suspense>
  );
}
