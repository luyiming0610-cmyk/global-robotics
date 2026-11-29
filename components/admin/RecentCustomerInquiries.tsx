
import Link from "next/link";

import { prisma } from "@/lib/prisma";
import { formatRfqReference } from "@/lib/rfq-reference";

type InquiryStatus =
  | "NEW"
  | "REVIEWING"
  | "QUOTED"
  | "CLOSED";

type Props = {
  days: number;
  search: string;
  country: string;
  status: string;
  page: number;
};

const PAGE_SIZE = 6;

const statuses: InquiryStatus[] = [
  "NEW",
  "REVIEWING",
  "QUOTED",
  "CLOSED",
];

function formatDate(date: Date) {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(date);
}

function getStatusColor(status: string) {
  switch (status) {
    case "NEW":
      return "bg-blue-50 text-blue-800";
    case "REVIEWING":
      return "bg-amber-50 text-amber-800";
    case "QUOTED":
      return "bg-emerald-50 text-emerald-800";
    case "CLOSED":
      return "bg-slate-100 text-slate-700";
    default:
      return "bg-slate-100 text-slate-700";
  }
}

function extractReferenceSequence(
  search: string
): number | null {
  const fullReference = /^RFQ-\d{4}-(\d{1,9})(?:-Q\d+)?$/i.exec(
    search
  );

  const numericReference = /^(\d{1,9})$/.exec(
    search
  );

  const match = fullReference ?? numericReference;

  return match ? Number(match[1]) : null;
}

export default async function RecentCustomerInquiries({
  days,
  search,
  country,
  status,
  page,
}: Props) {
  const query = search.trim().slice(0, 100);
  const selectedCountry = country.trim().slice(0, 100);

  const selectedStatus = statuses.find(
    (item) => item === status
  );

  const sequence = extractReferenceSequence(query);

  const where = {
    ...(selectedCountry
      ? {
          company: {
            is: {
              country: {
                equals: selectedCountry,
                mode: "insensitive" as const,
              },
            },
          },
        }
      : {}),

    ...(selectedStatus
      ? { status: selectedStatus }
      : {}),

    ...(query
      ? {
          OR: [
            {
              company: {
                is: {
                  name: {
                    contains: query,
                    mode: "insensitive" as const,
                  },
                },
              },
            },
            {
              contact: {
                is: {
                  fullName: {
                    contains: query,
                    mode: "insensitive" as const,
                  },
                },
              },
            },
            {
              contact: {
                is: {
                  email: {
                    contains: query,
                    mode: "insensitive" as const,
                  },
                },
              },
            },
            ...(sequence === null
              ? []
              : [{ referenceSeq: sequence }]),
          ],
        }
      : {}),
  };

  const [total, countryRecords] = await Promise.all([
    prisma.inquiry.count({ where }),

    prisma.company.findMany({
      where: {
        inquiries: {
          some: {},
        },
      },
      select: {
        country: true,
      },
      distinct: ["country"],
      orderBy: {
        country: "asc",
      },
    }),
  ]);

  const totalPages = Math.max(
    1,
    Math.ceil(total / PAGE_SIZE)
  );

  const currentPage = Math.min(
    totalPages,
    Math.max(
      1,
      Number.isFinite(page) ? Math.floor(page) : 1
    )
  );

  const inquiries = await prisma.inquiry.findMany({
    where,
    take: PAGE_SIZE,
    skip: (currentPage - 1) * PAGE_SIZE,
    orderBy: [
      { createdAt: "desc" },
      { id: "desc" },
    ],
    select: {
      id: true,
      referenceSeq: true,
      createdAt: true,
      status: true,
      company: {
        select: {
          name: true,
          country: true,
        },
      },
      contact: {
        select: {
          fullName: true,
          email: true,
        },
      },
    },
  });

  function buildPageUrl(targetPage: number) {
    const params = new URLSearchParams();

    params.set("days", String(days));

    if (query) {
      params.set("q", query);
    }

    if (selectedCountry) {
      params.set("country", selectedCountry);
    }

    if (selectedStatus) {
      params.set("status", selectedStatus);
    }

    params.set("page", String(targetPage));

    return `/admin/analytics?${params.toString()}#recent-inquiries`;
  }

  const start =
    total === 0
      ? 0
      : (currentPage - 1) * PAGE_SIZE + 1;

  const end = Math.min(
    currentPage * PAGE_SIZE,
    total
  );

  const fieldClass =
    "w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm text-[#102A43] outline-none focus:border-blue-500";

  return (
    <section
      id="recent-inquiries"
      className="mt-8 overflow-hidden rounded-2xl border border-slate-200 bg-white"
    >
      <div className="border-b border-slate-100 p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
              CUSTOMER MANAGEMENT
            </p>

            <h2 className="mt-3 text-2xl font-bold text-[#102A43]">
              Customer Inquiries
            </h2>

            <p className="mt-2 text-sm text-slate-500">
              Search and manage customer RFQ records
              across your database.
            </p>
          </div>

          <Link
            href="/admin/inquiries"
            className="text-sm font-bold text-blue-700 hover:text-blue-900"
          >
            Inquiry Management →
          </Link>
        </div>

        <form
          action="/admin/analytics"
          method="get"
          className="mt-7 grid gap-4 md:grid-cols-2 xl:grid-cols-[2fr_1fr_1fr_auto]"
        >
          <input
            type="hidden"
            name="days"
            value={days}
          />

          <div>
            <label
              htmlFor="inquiry-search"
              className="mb-2 block text-xs font-bold text-slate-600"
            >
              SEARCH CUSTOMER / RFQ
            </label>

            <input
              id="inquiry-search"
              name="q"
              type="search"
              maxLength={100}
              defaultValue={query}
              placeholder="Company, contact, email, RFQ..."
              className={fieldClass}
            />
          </div>

          <div>
            <label
              htmlFor="inquiry-country"
              className="mb-2 block text-xs font-bold text-slate-600"
            >
              COUNTRY / REGION
            </label>

            <select
              id="inquiry-country"
              name="country"
              defaultValue={selectedCountry}
              className={fieldClass}
            >
              <option value="">
                All Countries
              </option>

              {countryRecords.map((item) => (
                <option
                  key={item.country}
                  value={item.country}
                >
                  {item.country}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="inquiry-status"
              className="mb-2 block text-xs font-bold text-slate-600"
            >
              RFQ STATUS
            </label>

            <select
              id="inquiry-status"
              name="status"
              defaultValue={selectedStatus ?? ""}
              className={fieldClass}
            >
              <option value="">
                All Statuses
              </option>

              {statuses.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end gap-2">
            <button
              type="submit"
              className="rounded-lg bg-blue-600 px-5 py-3 text-sm font-bold text-white hover:bg-blue-700"
            >
              Search
            </button>

            <Link
              href={`/admin/analytics?days=${days}#recent-inquiries`}
              className="rounded-lg border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-600 hover:bg-slate-50"
            >
              Reset
            </Link>
          </div>
        </form>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-50 px-6 py-4 text-sm text-slate-600 sm:px-8">
        <span>
          {total.toLocaleString("en-US")} matching
          inquiries
        </span>

        <span>
          Showing {start}–{end} of {total}
        </span>
      </div>

      {inquiries.length === 0 ? (
        <div className="p-10 text-center">
          <p className="text-lg font-bold text-[#102A43]">
            No Matching Inquiries
          </p>

          <p className="mt-3 text-sm text-slate-500">
            Try another company name, country,
            email or status.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="bg-white text-xs uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-6 py-4 font-semibold">
                  RFQ Reference
                </th>
                <th className="px-6 py-4 font-semibold">
                  Customer
                </th>
                <th className="px-6 py-4 font-semibold">
                  Country
                </th>
                <th className="px-6 py-4 font-semibold">
                  Status
                </th>
                <th className="px-6 py-4 font-semibold">
                  Submitted
                </th>
                <th className="px-6 py-4 text-right font-semibold">
                  Action
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100">
              {inquiries.map((inquiry) => (
                <tr
                  key={inquiry.id}
                  className="transition hover:bg-slate-50"
                >
                  <td className="px-6 py-5">
                    <span className="font-mono text-xs font-bold text-blue-700">
                      {formatRfqReference(
                        inquiry.referenceSeq,
                        inquiry.createdAt
                      )}
                    </span>
                  </td>

                  <td className="px-6 py-5">
                    <p className="max-w-[260px] break-words font-bold text-[#102A43]">
                      {inquiry.company.name}
                    </p>

                    <p className="mt-1 text-xs text-slate-500">
                      {inquiry.contact.fullName}
                    </p>

                    <p className="mt-1 break-all text-xs text-slate-400">
                      {inquiry.contact.email}
                    </p>
                  </td>

                  <td className="px-6 py-5 text-slate-600">
                    {inquiry.company.country}
                  </td>

                  <td className="px-6 py-5">
                    <span
                      className={
                        "rounded-full px-3 py-1 text-xs font-bold " +
                        getStatusColor(inquiry.status)
                      }
                    >
                      {inquiry.status}
                    </span>
                  </td>

                  <td className="px-6 py-5 text-xs text-slate-500">
                    {formatDate(inquiry.createdAt)}
                  </td>

                  <td className="px-6 py-5 text-right">
                    <Link
                      href={`/admin/inquiries/${inquiry.id}`}
                      className="inline-flex whitespace-nowrap rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-xs font-bold text-blue-700 hover:bg-blue-100"
                    >
                      Open Inquiry →
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 px-6 py-5 sm:px-8">
        <p className="text-xs text-slate-500">
          Page {currentPage} of {totalPages}
        </p>

        <div className="flex gap-2">
          {currentPage > 1 ? (
            <Link
              href={buildPageUrl(currentPage - 1)}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-blue-700"
            >
              ← Previous
            </Link>
          ) : (
            <span className="rounded-lg border border-slate-100 px-4 py-2 text-sm text-slate-300">
              ← Previous
            </span>
          )}

          {currentPage < totalPages ? (
            <Link
              href={buildPageUrl(currentPage + 1)}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white"
            >
              Next →
            </Link>
          ) : (
            <span className="rounded-lg border border-slate-100 px-4 py-2 text-sm text-slate-300">
              Next →
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
