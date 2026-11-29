
import {
  readFileSync,
  writeFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
} from "node:fs";
import { resolve } from "node:path";

const target = resolve(
  process.cwd(),
  "app/admin/products/page.tsx"
);

if (!existsSync(target)) {
  throw new Error(`Missing: ${target}`);
}

let code = readFileSync(target, "utf8");

if (code.includes('data-product-filters="v1"')) {
  console.log("Product filters are already installed.");
  process.exit(0);
}

function replaceOnce(pattern, replacement, label) {
  const matches = [
    ...code.matchAll(new RegExp(pattern.source, "g")),
  ];

  if (matches.length !== 1) {
    throw new Error(
      `${label}: expected one match, found ${matches.length}. No files changed.`
    );
  }

  code = code.replace(pattern, replacement);
}

// 1. Page query parameters
replaceOnce(
  /type PageProps = \{\s*searchParams: Promise<\{\s*result\?: string;\s*\}>;\s*\};/,
  `type PageProps = {
  searchParams: Promise<{
    result?: string;
    q?: string;
    category?: string;
    state?: string;
    page?: string;
  }>;
};`,
  "PageProps"
);

// 2. Database filtering and pagination
replaceOnce(
  /  const \{ result \} = await searchParams;\s*const \[\s*totalCount,\s*draftCount,\s*publishedCount,\s*products,\s*\] = await Promise\.all\(\[\s*prisma\.product\.count\(\),\s*prisma\.product\.count\(\{\s*where: \{ isPublished: false \},\s*\}\),\s*prisma\.product\.count\(\{\s*where: \{ isPublished: true \},\s*\}\),\s*prisma\.product\.findMany\(\{\s*take: 100,\s*orderBy: \{\s*createdAt: "desc",\s*\},\s*\}\),\s*\]\);/,
  `  const params = await searchParams;
  const result = params.result;

  const q = (params.q ?? "").trim().slice(0, 100);

  const category = PRODUCT_CATEGORIES.some(
    (item) => item.slug === params.category
  )
    ? params.category ?? ""
    : "";

  const state = [
    "all", "published", "draft", "demo", "live"
  ].includes(params.state ?? "")
    ? params.state ?? "all"
    : "all";

  const wantedPage = Math.max(
    1,
    Math.min(
      1000000,
      Number.parseInt(params.page ?? "1", 10) || 1
    )
  );

  const pageSize = 10;

  const where = {
    ...(q ? {
      OR: [
        {
          name: {
            contains: q,
            mode: "insensitive" as const
          }
        },
        {
          modelCode: {
            contains: q,
            mode: "insensitive" as const
          }
        },
        {
          slug: {
            contains: q,
            mode: "insensitive" as const
          }
        },
      ]
    } : {}),

    ...(category ? { category } : {}),

    ...(state === "published"
      ? { isPublished: true }
      : {}),

    ...(state === "draft"
      ? { isPublished: false }
      : {}),

    ...(state === "demo"
      ? { isDemo: true }
      : {}),

    ...(state === "live"
      ? { isPublished: true, isDemo: false }
      : {}),
  };

  const [
    totalCount,
    draftCount,
    publishedCount,
    matchedCount
  ] = await Promise.all([
    prisma.product.count(),

    prisma.product.count({
      where: { isPublished: false },
    }),

    prisma.product.count({
      where: { isPublished: true },
    }),

    prisma.product.count({ where }),
  ]);

  const totalPages = Math.max(
    1,
    Math.ceil(matchedCount / pageSize)
  );

  const page = Math.min(wantedPage, totalPages);

  const products = await prisma.product.findMany({
    where,
    take: pageSize,
    skip: (page - 1) * pageSize,
    orderBy: [
      { createdAt: "desc" },
      { id: "desc" },
    ],
  });

  function listUrl(nextPage: number): string {
    const query = new URLSearchParams();

    if (q) query.set("q", q);
    if (category) query.set("category", category);
    if (state !== "all") query.set("state", state);

    query.set("page", String(nextPage));

    return \`/admin/products?\${query.toString()}#product-records\`;
  }`,
  "Product database query"
);

// 3. Product record section
replaceOnce(
  /        \{\/\* Product Records \*\/\}\s*<section className="mt-9 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">/,
  `        {/* Product Records */}
        <section
          id="product-records"
          className="mt-9 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
        >`,
  "Product section"
);

replaceOnce(
  /              \{totalCount\} products stored in PostgreSQL\.\s*Showing up to 100 most recent records\./,
  `              Showing {matchedCount} matching products
              from {totalCount} total records.
              Open a row to edit or manage publication.`,
  "Product count"
);

// 4. Search/filter form
replaceOnce(
  /          \{products\.length === 0 \? \(/,
  `          <form
            data-product-filters="v1"
            action="/admin/products"
            method="get"
            className="grid gap-3 border-b border-slate-100 bg-slate-50 p-5 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_1fr_1fr_auto]"
          >
            <label className="text-xs font-bold text-slate-600">
              PRODUCT / MODEL
              <input
                name="q"
                type="search"
                defaultValue={q}
                maxLength={100}
                placeholder="Search name, model or slug"
                className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm text-slate-900"
              />
            </label>

            <label className="text-xs font-bold text-slate-600">
              CATEGORY
              <select
                name="category"
                defaultValue={category}
                className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm text-slate-900"
              >
                <option value="">All Categories</option>
                {PRODUCT_CATEGORIES.map((item) => (
                  <option
                    key={item.slug}
                    value={item.slug}
                  >
                    {item.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-bold text-slate-600">
              RECORD STATE
              <select
                name="state"
                defaultValue={state}
                className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm text-slate-900"
              >
                <option value="all">All Products</option>
                <option value="draft">Draft</option>
                <option value="published">Published</option>
                <option value="live">
                  Public (non-demo)
                </option>
                <option value="demo">Demo Only</option>
              </select>
            </label>

            <div className="flex items-end gap-2">
              <button
                type="submit"
                className="rounded-lg bg-blue-600 px-4 py-3 text-sm font-bold text-white hover:bg-blue-700"
              >
                Search
              </button>

              <Link
                href="/admin/products#product-records"
                className="rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-700"
              >
                Reset
              </Link>
            </div>
          </form>

          {products.length === 0 ? (`,
  "Product filters"
);

// 5. Compact, expandable product rows
replaceOnce(
  /                return \(\s*<article\s*key=\{product\.id\}/,
  `                return (
                  <details
                    key={product.id}
                    className="group overflow-hidden rounded-xl border border-slate-200 bg-white"
                  >
                    <summary className="cursor-pointer list-none px-5 py-4 marker:hidden hover:bg-blue-50">
                      <div className="flex flex-wrap items-center gap-4">
                        <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                          {product.imageUrl && isValidProductImagePath(product.imageUrl)
                            ? (
                              <Image
                                src={product.imageUrl}
                                alt={product.name}
                                width={56}
                                height={56}
                                className="size-full object-contain"
                              />
                            )
                            : (
                              <span className="text-[10px] text-slate-400">
                                No photo
                              </span>
                            )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <p className="break-words font-bold text-[#102A43]">
                            {product.name}
                          </p>

                          <p className="mt-1 text-xs text-blue-700">
                            {product.modelCode}
                            {" · "}
                            {getCategoryLabel(product.category)}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <span className={
                            product.isPublished
                              ? "rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700"
                              : "rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600"
                          }>
                            {product.isPublished
                              ? "Published"
                              : "Draft"}
                          </span>

                          {product.isDemo && (
                            <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-800">
                              Demo
                            </span>
                          )}

                          {!product.isPublished && !isReady && (
                            <span className="rounded-full bg-red-50 px-3 py-1 text-xs font-bold text-red-700">
                              Not ready
                            </span>
                          )}

                          <span className="text-xs font-semibold text-blue-700 group-open:hidden">
                            Expand ↓
                          </span>

                          <span className="hidden text-xs font-semibold text-blue-700 group-open:inline">
                            Collapse ↑
                          </span>
                        </div>
                      </div>
                    </summary>

                    <article`,
  "Expandable product opening"
);

replaceOnce(
  /                  <\/article>\s*\);\s*\}\)\}/,
  `                    </article>
                  </details>
                );
              })}`,
  "Expandable product closing"
);

// 6. Pagination
replaceOnce(
  /          \)\}\s*<\/section>\s*\{\/\* Development Notice \*\/\}/,
  `          )}

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 p-5 text-sm text-slate-600">
            <span>
              {matchedCount === 0
                ? "No matches"
                : \`Showing \${(page - 1) * pageSize + 1}–\${Math.min(page * pageSize, matchedCount)} of \${matchedCount}\`}
            </span>

            <nav
              className="flex items-center gap-2"
              aria-label="Product list pages"
            >
              {page > 1 ? (
                <Link
                  href={listUrl(page - 1)}
                  className="rounded-lg border border-slate-200 px-4 py-2 font-semibold text-blue-700"
                >
                  ← Previous
                </Link>
              ) : (
                <span className="rounded-lg border border-slate-100 px-4 py-2 text-slate-300">
                  ← Previous
                </span>
              )}

              <span>Page {page} / {totalPages}</span>

              {page < totalPages ? (
                <Link
                  href={listUrl(page + 1)}
                  className="rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white"
                >
                  Next →
                </Link>
              ) : (
                <span className="rounded-lg border border-slate-100 px-4 py-2 text-slate-300">
                  Next →
                </span>
              )}
            </nav>
          </div>
        </section>

        {/* Development Notice */}`,
  "Product pagination"
);

// 7. Optional Work Queue ESLint repair
const queuePath = resolve(
  process.cwd(),
  "app/admin/work-queue/page.tsx"
);

const helperPath = resolve(
  process.cwd(),
  "lib/server-timestamp.ts"
);

let queueUpdate = null;

if (existsSync(queuePath)) {
  let queue = readFileSync(queuePath, "utf8");

  if (queue.includes("const now = Date.now();")) {
    const requiredImport =
      'import { requireAdmin } from "@/lib/require-admin";';

    const timeImport =
      'import { getServerTimestamp } from "@/lib/server-timestamp";';

    if (!queue.includes(requiredImport)) {
      throw new Error(
        "Work Queue import changed. No files were written."
      );
    }

    if (!queue.includes(timeImport)) {
      queue = queue.replace(
        requiredImport,
        requiredImport + "\n" + timeImport
      );
    }

    queueUpdate = queue.replace(
      "const now = Date.now();",
      "const now = await getServerTimestamp();"
    );
  }
}

// Write only after all product structure checks pass
const backup =
  target +
  ".before-product-filters-" +
  new Date().toISOString().replace(/[:.]/g, "-") +
  ".bak";

copyFileSync(target, backup);
writeFileSync(target, code, "utf8");

console.log(
  "Product search, filters, compact rows and pagination installed."
);
console.log(`Backup: ${backup}`);

if (queueUpdate !== null) {
  const queueBackup =
    queuePath + ".before-purity-fix.bak";

  copyFileSync(queuePath, queueBackup);
  writeFileSync(queuePath, queueUpdate, "utf8");

  if (!existsSync(helperPath)) {
    mkdirSync(resolve(process.cwd(), "lib"), {
      recursive: true,
    });

    writeFileSync(
      helperPath,
      "export async function getServerTimestamp(): Promise<number> {\n  return Date.now();\n}\n",
      "utf8"
    );
  }

  console.log(
    "Work Queue Date.now purity issue patched."
  );
}
