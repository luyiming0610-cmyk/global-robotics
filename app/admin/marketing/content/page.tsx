import {
  LocalizedOption as FinalUiOption,
  LocalizedElement as FinalUiElement,
} from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { Suspense } from "react";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { saveResource } from "./actions";
import RelationPicker from "@/components/admin/RelationPicker";

const KINDS = [
  ["ARTICLE", "Industry article"],
  ["GUIDE", "Technical guide"],
  ["CASE", "Application case"],
  ["SELECTION", "Selection guide"],
  ["FAQ", "FAQ"],
] as const;

const STATUSES = ["DRAFT", "PUBLISHED", "WITHDRAWN"] as const;

type Row = {
  id: string;
  slug: string;
  title: string;
  kind: string;
  summary: string;
  body: string;
  author: string;
  source: string;
  seoTitle: string;
  seoDescription: string;
  status: string;
  productId: string | null;
  keywordId: string | null;
  product: { id: string; name: string; modelCode: string } | null;
  keyword: { id: string; keyword: string; market: string } | null;
};

function Fields({ row }: { row?: Row }) {
  const cls = "w-full rounded border border-slate-300 bg-white p-2";
  const productLabel = row?.product ? `${row.product.name} (${row.product.modelCode})` : "";
  const keywordLabel = row?.keyword
    ? row.keyword.market
      ? `${row.keyword.keyword} · ${row.keyword.market}`
      : row.keyword.keyword
    : "";
  return (
    <>
      <div className="grid gap-4 md:grid-cols-2">
        {(
          [
            ["title", "Title", 160],
            ["slug", "Slug", 120],
            ["summary", "Summary", 300],
            ["author", "Author", 120],
            ["source", "Source", 300],
            ["seoTitle", "SEO title", 160],
            ["seoDescription", "SEO description", 300],
          ] as const
        ).map(([key, label, max]) => (
          <label key={key} className="grid gap-1 text-sm">
            {label}
            <input
              name={key}
              maxLength={max}
              required={key === "title" || key === "slug"}
              defaultValue={row?.[key] ?? ""}
              className={cls}
            />
          </label>
        ))}
        <label className="grid gap-1 text-sm">
          <AdminUiText k={"Type"} />
          <select name="kind" defaultValue={row?.kind ?? "ARTICLE"} className={cls}>
            {KINDS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          <AdminUiText k={"Status"} />
          <select name="status" defaultValue={row?.status ?? "DRAFT"} className={cls}>
            <FinalUiOption value="DRAFT" labelText={"Draft"} />
            <FinalUiOption value="PUBLISHED" labelText={"Published"} />
            <FinalUiOption value="WITHDRAWN" labelText={"Withdrawn"} />
          </select>
        </label>
        <RelationPicker
          name="productId"
          label="Product"
          type="products"
          initialId={row?.productId ?? null}
          initialLabel={productLabel}
        />
        <RelationPicker
          name="keywordId"
          label="Keyword"
          type="keywords"
          initialId={row?.keywordId ?? null}
          initialLabel={keywordLabel}
        />
      </div>
      <label className="mt-4 grid gap-1 text-sm">
        <AdminUiText k={"Content"} />
        <textarea
          name="body"
          rows={12}
          maxLength={30000}
          defaultValue={row?.body ?? ""}
          className={cls}
        />
      </label>
      <button className="mt-4 rounded bg-blue-700 px-4 py-2 text-white">
        <AdminUiText k={"Save"} />
      </button>
    </>
  );
}

async function Content({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string;
    q?: string;
    kind?: string;
    status?: string;
    result?: string;
  }>;
}) {
  await requirePermission("marketing.manage");
  const q = await searchParams;
  const search = (q.q ?? "").slice(0, 100).trim();
  const kind = KINDS.some(([v]) => v === q.kind) ? q.kind! : "";
  const status = (STATUSES as readonly string[]).includes(q.status ?? "") ? q.status! : "";
  const where = {
    ...(search ? { title: { contains: search, mode: "insensitive" as const } } : {}),
    ...(kind ? { kind } : {}),
    ...(status ? { status } : {}),
  };
  const count = await prisma.resourceArticle.count({ where });
  const pages = Math.max(1, Math.ceil(count / 20));
  const page = Math.min(pages, Math.max(1, /^\d{1,6}$/.test(q.page ?? "") ? Number(q.page) : 1));
  const rows = await prisma.resourceArticle.findMany({
    where,
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    skip: (page - 1) * 20,
    take: 20,
    include: {
      product: { select: { id: true, name: true, modelCode: true } },
      keyword: { select: { id: true, keyword: true, market: true } },
    },
  });
  const pageUrl = (n: number) => {
    const params = new URLSearchParams({ page: String(n) });
    if (search) params.set("q", search);
    if (kind) params.set("kind", kind);
    if (status) params.set("status", status);
    return `?${params}`;
  };
  return (
    <main className="mx-auto max-w-5xl p-4 sm:p-8">
      <h1 className="text-3xl font-bold">
        <AdminUiText k={"Content"} />
      </h1>
      {q.result === "invalid" && (
        <p role="alert" className="mt-3 text-red-700">
          <AdminUiText k={"Check the fields and unique slug."} />
        </p>
      )}
      {q.result === "saved" && (
        <p role="status" className="mt-3 text-green-700">
          <AdminUiText k={"Saved."} />
        </p>
      )}
      <details className="mt-6 rounded border bg-white p-5">
        <summary className="cursor-pointer font-semibold">
          <AdminUiText k={"New content"} />
        </summary>
        <form action={saveResource} className="mt-4">
          <Fields />
        </form>
      </details>
      <form className="mt-6 flex flex-wrap gap-2">
        <FinalUiElement
          as="input"
          i18nFields={["aria-label", "placeholder"]}
          name="q"
          defaultValue={search}
          aria-label="Search content"
          placeholder="Title"
          className="rounded border p-2"
        />
        <FinalUiElement
          as="select"
          i18nFields={["aria-label"]}
          name="kind"
          defaultValue={kind}
          aria-label="Filter by type"
          className="rounded border bg-white p-2"
        >
          <FinalUiOption value="" labelText={"All types"} />
          {KINDS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </FinalUiElement>
        <FinalUiElement
          as="select"
          i18nFields={["aria-label"]}
          name="status"
          defaultValue={status}
          aria-label="Filter by status"
          className="rounded border bg-white p-2"
        >
          <FinalUiOption value="" labelText={"All statuses"} />
          <FinalUiOption value="DRAFT" labelText={"Draft"} />
          <FinalUiOption value="PUBLISHED" labelText={"Published"} />
          <FinalUiOption value="WITHDRAWN" labelText={"Withdrawn"} />
        </FinalUiElement>
        <button className="rounded bg-blue-700 px-4 py-2 text-white">
          <AdminUiText k={"Search"} />
        </button>
      </form>
      {rows.length === 0 && (
        <p className="mt-6">
          <AdminUiText k={"No content found."} />
        </p>
      )}
      {rows.map((row) => (
        <details key={row.id} className="mt-3 rounded border bg-white p-5">
          <summary className="cursor-pointer font-semibold">
            {row.title} · {KINDS.find(([v]) => v === row.kind)?.[1] ?? row.kind} · {row.status}
          </summary>
          <form action={saveResource} className="mt-4">
            <input type="hidden" name="id" value={row.id} />
            <Fields row={row} />
          </form>
          <Link
            href={"/admin/marketing/content/" + row.id + "/preview"}
            className="mt-4 mr-4 inline-block text-blue-700"
          >
            <AdminUiText k={"Preview"} />
          </Link>
          {row.status === "PUBLISHED" && (
            <Link href={`/resources/${row.slug}`} className="mt-4 inline-block text-blue-700">
              <AdminUiText k={"View published page"} />
            </Link>
          )}
        </details>
      ))}
      {pages > 1 && (
        <nav className="mt-4 flex gap-4">
          {page > 1 && (
            <Link href={pageUrl(page - 1)}>
              <AdminUiText k={"Previous"} />
            </Link>
          )}
          <span>
            <AdminUiText k={"Page"} /> {page} <AdminUiText k={"of"} /> {pages}
          </span>
          {page < pages && (
            <Link href={pageUrl(page + 1)}>
              <AdminUiText k={"Next"} />
            </Link>
          )}
        </nav>
      )}
    </main>
  );
}

export default function ContentPage(props: {
  searchParams: Promise<{
    page?: string;
    q?: string;
    kind?: string;
    status?: string;
    result?: string;
  }>;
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
