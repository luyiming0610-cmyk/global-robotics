import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { Suspense } from "react";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { retryJob } from "./actions";
async function Content({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; result?: string }>;
}) {
  await requirePermission("marketing.manage");
  const q = await searchParams;
  const where = { status: { in: ["PENDING", "PROCESSING", "FAILED"] } };
  const total = await prisma.trafficAttributionJob.count({ where });
  const pages = Math.max(1, Math.ceil(total / 50));
  const page = Math.min(pages, Math.max(1, /^\d{1,6}$/.test(q.page ?? "") ? Number(q.page) : 1));
  const rows = await prisma.trafficAttributionJob.findMany({
    where,
    select: {
      inquiryId: true,
      status: true,
      attempts: true,
      lastError: true,
      dueAt: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: "desc" }, { inquiryId: "asc" }],
    skip: (page - 1) * 50,
    take: 50,
  });
  return (
    <main className="mx-auto max-w-6xl p-4 sm:p-8">
      <Link href="/admin/analytics/traffic" className="text-blue-700">
        <AdminUiText k={"Traffic Analytics"} />
      </Link>
      <h1 className="mt-4 text-3xl font-bold">
        <AdminUiText k={"Attribution Tasks"} />
      </h1>
      {q.result === "invalid" && (
        <p role="alert" className="mt-4 text-red-700">
          <AdminUiText k={"Task cannot be retried."} />
        </p>
      )}
      {q.result === "queued" && (
        <p role="status" className="mt-4 text-green-700">
          <AdminUiText k={"Task queued."} />
        </p>
      )}
      {!rows.length ? (
        <p className="mt-8">
          <AdminUiText k={"No pending or failed tasks."} />
        </p>
      ) : (
        <div className="mt-6 overflow-x-auto">
          <table className="w-full min-w-[45rem] text-left">
            <thead>
              <tr>
                {["Inquiry", "Status", "Attempts", "Error", "Next attempt", "Action"].map(
                  (name) => (
                    <th className="p-3" key={name}>
                      {name}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr className="border-t" key={row.inquiryId}>
                  <td className="p-3">
                    <Link className="text-blue-700" href={`/admin/inquiries/${row.inquiryId}`}>
                      <AdminUiText k={"View inquiry"} />
                    </Link>
                  </td>
                  <td className="p-3">{row.status}</td>
                  <td className="p-3">{row.attempts}</td>
                  <td className="p-3">{row.lastError || "—"}</td>
                  <td className="p-3">{row.dueAt.toISOString()}</td>
                  <td className="p-3">
                    {row.status === "FAILED" && (
                      <form action={retryJob}>
                        <input type="hidden" name="id" value={row.inquiryId} />
                        <button className="text-blue-700">
                          <AdminUiText k={"Retry"} />
                        </button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <nav className="mt-4 flex gap-4">
          {page > 1 && (
            <Link href={`?page=${page - 1}`}>
              <AdminUiText k={"Previous"} />
            </Link>
          )}
          <span>
            <AdminUiText k={"Page"} /> {page} <AdminUiText k={"of"} /> {pages}
          </span>
          {page < pages && (
            <Link href={`?page=${page + 1}`}>
              <AdminUiText k={"Next"} />
            </Link>
          )}
        </nav>
      )}
    </main>
  );
}
export default function Page(props: { searchParams: Promise<{ page?: string; result?: string }> }) {
  return (
    <Suspense
      fallback={
        <p role="status">
          <AdminUiText k={"Loading…"} />
        </p>
      }
    >
      <Content {...props} />
    </Suspense>
  );
}
