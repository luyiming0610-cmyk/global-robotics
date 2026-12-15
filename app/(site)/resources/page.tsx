import {
  LocalizedElement as FinalUiElement,
  LocalizedOption as FinalUiOption,
} from "@/components/i18n/LanguageProvider";
import { T as UiText } from "@/components/i18n/LanguageProvider";
import { T, Label } from "@/components/i18n/LanguageProvider";
import Link from "next/link";
import { Suspense } from "react";
import { prisma } from "@/lib/prisma";
import { publicMetadata } from "@/lib/site-seo";
export const metadata = publicMetadata(
  "/resources",
  "Resources",
  "Industrial robotics guides and articles.",
);
type Params = { page?: string; q?: string; kind?: string };
const kinds = [
  ["ARTICLE", "Industry articles"],
  ["GUIDE", "Technical guides"],
  ["CASE", "Application cases"],
  ["SELECTION", "Selection guides"],
  ["FAQ", "FAQ"],
] as const;
async function Listing({ searchParams }: { searchParams: Promise<Params> }) {
  const q = await searchParams;
  const search = typeof q.q === "string" ? q.q.trim().slice(0, 100) : "";
  const kind =
    typeof q.kind === "string" && kinds.some(([value]) => value === q.kind) ? q.kind : "";
  const where = {
    status: "PUBLISHED",
    ...(kind ? { kind } : {}),
    ...(search
      ? {
          OR: [
            { title: { contains: search, mode: "insensitive" as const } },
            { summary: { contains: search, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };
  const total = await prisma.resourceArticle.count({ where });
  const pages = Math.max(1, Math.ceil(total / 20));
  const page = Math.min(pages, Math.max(1, /^\d{1,6}$/.test(q.page ?? "") ? Number(q.page) : 1));
  const rows = await prisma.resourceArticle.findMany({
    where,
    select: { slug: true, title: true, summary: true, kind: true },
    orderBy: [{ publishedAt: "desc" }, { id: "asc" }],
    skip: (page - 1) * 20,
    take: 20,
  });
  const href = (n: number) => {
    const params = new URLSearchParams({ page: String(n) });
    if (search) params.set("q", search);
    if (kind) params.set("kind", kind);
    return `?${params}`;
  };
  return (
    <main className="mx-auto max-w-6xl px-4 py-12">
      <h1 className="text-4xl font-bold text-slate-900">
        <T k="Resources" />
      </h1>
      <form className="mt-6 flex flex-wrap gap-3">
        <label className="sr-only" htmlFor="resource-search">
          <T k="Search resources" />
        </label>
        <FinalUiElement
          as="input"
          i18nFields={["placeholder"]}
          id="resource-search"
          name="q"
          defaultValue={search}
          maxLength={100}
          placeholder="Search resources"
          className="rounded border p-2"
        />
        <label className="sr-only" htmlFor="resource-kind">
          <T k="Type" />
        </label>
        <select id="resource-kind" name="kind" defaultValue={kind} className="rounded border p-2">
          <FinalUiOption value="" labelText={"All types"} />
          {kinds.map(([value, label]) => (
            <FinalUiOption key={value} value={value} labelText={label} />
          ))}
        </select>
        <button className="rounded bg-blue-700 px-4 py-2 text-white">
          <UiText k={"Search"} />
        </button>
      </form>
      {rows.length === 0 ? (
        <p className="mt-8">
          <T k="No resources available." />
        </p>
      ) : (
        <div className="mt-8 divide-y">
          {rows.map((row) => (
            <article key={row.slug} className="py-6">
              <p className="text-sm text-blue-700">
                <Label value={kinds.find(([value]) => value === row.kind)?.[1] ?? ""} />
              </p>
              <h2 className="mt-2 text-xl font-semibold">
                <Link href={`/resources/${row.slug}`}>{row.title}</Link>
              </h2>
              <p className="mt-2 text-slate-600">{row.summary}</p>
            </article>
          ))}
        </div>
      )}
      {pages > 1 && (
        <FinalUiElement
          as="nav"
          i18nFields={["aria-label"]}
          aria-label="Resource pages"
          className="mt-8 flex gap-4"
        >
          {page > 1 && (
            <Link href={href(page - 1)}>
              <T k="Previous" />
            </Link>
          )}
          <span>
            <UiText k={"Page"} /> {page} <UiText k={"of"} /> {pages}
          </span>
          {page < pages && (
            <Link href={href(page + 1)}>
              <T k="Next" />
            </Link>
          )}
        </FinalUiElement>
      )}
    </main>
  );
}
export default function ResourcesPage(props: { searchParams: Promise<Params> }) {
  return (
    <Suspense
      fallback={
        <p role="status">
          <T k="Loading…" />
        </p>
      }
    >
      <Listing {...props} />
    </Suspense>
  );
}
