import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { Suspense } from "react";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { saveKeyword } from "./actions";

type Row = {
  id: string;
  keyword: string;
  category: string;
  market: string;
  intent: string;
  target: string;
};
function Fields({ row }: { row?: Row }) {
  return (
    <>
      <div className="grid gap-3 md:grid-cols-2">
        {(
          [
            ["keyword", "Keyword", 160],
            ["category", "Category", 80],
            ["market", "Target market", 80],
            ["target", "Target page", 300],
          ] as const
        ).map(([key, label, max]) => (
          <label key={key} className="grid gap-1 text-sm">
            {label}
            <input
              name={key}
              required
              maxLength={max}
              defaultValue={row?.[key] ?? (key === "target" ? "/products" : "")}
              className="rounded border p-2"
            />
          </label>
        ))}
        <label className="grid gap-1 text-sm">
          <AdminUiText k={"Search intent"} />
          <select
            name="intent"
            defaultValue={row?.intent ?? "INFORMATIONAL"}
            className="rounded border p-2"
          >
            {["INFORMATIONAL", "COMMERCIAL", "NAVIGATIONAL", "TRANSACTIONAL"].map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      <button
        name="operation"
        value="save"
        className="mt-4 rounded bg-blue-700 px-4 py-2 text-white"
      >
        <AdminUiText k={"Save"} />
      </button>
    </>
  );
}
async function Content({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; result?: string }>;
}) {
  await requirePermission("marketing.manage");
  const q = await searchParams;
  const count = await prisma.marketingKeyword.count();
  const pages = Math.max(1, Math.ceil(count / 20));
  const page = Math.min(pages, Math.max(1, /^\d{1,6}$/.test(q.page ?? "") ? Number(q.page) : 1));
  const rows = await prisma.marketingKeyword.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    skip: (page - 1) * 20,
    take: 20,
  });
  return (
    <main className="mx-auto max-w-5xl p-4 sm:p-8">
      <h1 className="text-3xl font-bold">
        <AdminUiText k={"Keywords"} />
      </h1>
      {q.result === "invalid" && (
        <p role="alert" className="mt-4 text-red-700">
          <AdminUiText k={"Check the fields and target page."} />
        </p>
      )}
      {q.result === "saved" && (
        <p role="status" className="mt-4 text-green-700">
          <AdminUiText k={"Saved."} />
        </p>
      )}
      <form action={saveKeyword} className="mt-6 rounded-lg border bg-white p-5">
        <h2 className="mb-4 text-lg font-semibold">
          <AdminUiText k={"New keyword"} />
        </h2>
        <Fields />
      </form>
      <section className="mt-6">
        {rows.length === 0 && (
          <p>
            <AdminUiText k={"No keywords yet."} />
          </p>
        )}
        {rows.map((row) => (
          <details key={row.id} className="mt-3 rounded-lg border bg-white p-5">
            <summary className="cursor-pointer font-semibold">
              {row.keyword} · {row.market}
            </summary>
            <form action={saveKeyword} className="mt-4">
              <input type="hidden" name="id" value={row.id} />
              <Fields row={row} />
            </form>
            <form action={saveKeyword} className="mt-3">
              <input type="hidden" name="id" value={row.id} />
              <input type="hidden" name="operation" value="delete" />
              <button className="text-red-700">
                <AdminUiText k={"Delete"} />
              </button>
            </form>
          </details>
        ))}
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
      </section>
    </main>
  );
}
export default function KeywordsPage(props: {
  searchParams: Promise<{ page?: string; result?: string }>;
}) {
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
