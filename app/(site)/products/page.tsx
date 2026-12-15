import {
  LocalizedElement as FinalUiElement,
  LocalizedOption as FinalUiOption,
  T as FinalUiText,
} from "@/components/i18n/LanguageProvider";
import { T as UiText } from "@/components/i18n/LanguageProvider";
import { T } from "@/components/i18n/LanguageProvider";

import { publicMetadata, privateRobots } from "@/lib/site-seo";
import { Suspense } from "react";
import Link from "next/link";

import { searchCatalog, type CatalogSort, type CatalogFilters } from "@/lib/catalog-search";
import { requirePermission } from "@/lib/require-admin";
import { PRODUCT_CATEGORIES } from "@/types/product";
import ProductArtwork from "@/components/products/ProductArtwork";
import AddToInquiry from "@/components/products/AddToInquiry";
import CatalogFilterDrawer from "@/components/products/CatalogFilterDrawer";
import { prisma } from "@/lib/prisma";
import { normalizeAttributeNumber } from "@/lib/product-attributes";

export async function generateMetadata({ searchParams }: PageProps) {
  const params = await searchParams;
  const metadata = publicMetadata(
    "/products",
    "Product Catalog",
    "Browse published industrial automation products by category, model and specification.",
  );
  return Object.keys(params).length ? { ...metadata, robots: privateRobots } : metadata;
}

type PageProps = {
  searchParams: Promise<
    {
      q?: string;
      category?: string;
      preview?: string;
      page?: string;
      sort?: string;
      payloadMin?: string;
      payloadMax?: string;
      reachMin?: string;
      reachMax?: string;
      repeatabilityMin?: string;
      repeatabilityMax?: string;
      market?: string;
      application?: string;
    } & Record<string, string | undefined>
  >;
};

function categoryLabel(slug: string): string {
  return PRODUCT_CATEGORIES.find((item) => item.slug === slug)?.label ?? slug;
}

function catalogUrl({
  q = "",
  category = "",
  preview = false,
  page = 1,
  sort = "featured",
  filters = {},
}: {
  q?: string;
  category?: string;
  preview?: boolean;
  page?: number;
  sort?: CatalogSort;
  filters?: CatalogFilters;
}): string {
  const params = new URLSearchParams();

  if (q) {
    params.set("q", q);
  }

  if (category) {
    params.set("category", category);
  }

  if (preview) {
    params.set("preview", "1");
  }
  if (page > 1) params.set("page", String(page));
  if (sort !== "featured") params.set("sort", sort);
  for (const [key, value] of Object.entries(filters))
    if (key !== "attributes" && value !== undefined && value !== "") params.set(key, String(value));
  for (const attribute of filters.attributes ?? []) {
    if (attribute.min !== undefined) params.set(`attr-${attribute.id}-min`, attribute.min);
    if (attribute.max !== undefined) params.set(`attr-${attribute.id}-max`, attribute.max);
    if (attribute.value !== undefined) params.set(`attr-${attribute.id}`, attribute.value);
  }

  const suffix = params.toString();

  return suffix ? `/products?${suffix}` : "/products";
}

async function CatalogContent({ searchParams }: PageProps) {
  const params = await searchParams;

  const preview = params.preview === "1";

  if (preview) {
    await requirePermission("products.manage");
  }

  const q = typeof params.q === "string" ? params.q.trim().slice(0, 80) : "";

  const requestedCategory = typeof params.category === "string" ? params.category : "";

  const category = PRODUCT_CATEGORIES.some((item) => item.slug === requestedCategory)
    ? requestedCategory
    : "";

  const sort: CatalogSort =
    params.sort === "name" || params.sort === "newest" ? params.sort : "featured";
  const requestedPage =
    typeof params.page === "string" && /^\d{1,9}$/.test(params.page) ? Number(params.page) : 1;
  const metricKeys = [
    "payloadMin",
    "payloadMax",
    "reachMin",
    "reachMax",
    "repeatabilityMin",
    "repeatabilityMax",
  ] as const;
  const filters: CatalogFilters = {};
  for (const key of metricKeys) {
    const value = params[key];
    if (value) {
      if (!/^\d{1,7}(?:\.\d{1,6})?$/.test(value) || Number(value) <= 0 || Number(value) > 1000000)
        return (
          <main className="p-8">
            <p role="alert">
              <UiText k={"Invalid filter value."} />
            </p>
            <Link href="/products">
              <UiText k={"Reset filters"} />
            </Link>
          </main>
        );
      filters[key] = Number(value);
    }
  }
  if (
    (params.market && !/^[A-Za-z]{2}$/.test(params.market)) ||
    (params.application?.length ?? 0) > 100 ||
    (filters.payloadMin && filters.payloadMax && filters.payloadMin > filters.payloadMax) ||
    (filters.reachMin && filters.reachMax && filters.reachMin > filters.reachMax) ||
    (filters.repeatabilityMin &&
      filters.repeatabilityMax &&
      filters.repeatabilityMin > filters.repeatabilityMax)
  )
    return (
      <main className="p-8">
        <p role="alert">
          <UiText k={"Invalid filter range."} />
        </p>
        <Link href="/products">
          <UiText k={"Reset filters"} />
        </Link>
      </main>
    );
  if (params.market) filters.market = params.market.toUpperCase();
  if (params.application?.trim()) filters.application = params.application.trim();
  const definitions = category
    ? await prisma.productAttributeDefinition.findMany({
        where: { category, filterable: true },
        orderBy: { key: "asc" },
        take: 20,
      })
    : [];
  const allowed = new Set(
    definitions.flatMap((def) =>
      def.kind === "NUMBER" ? [`attr-${def.id}-min`, `attr-${def.id}-max`] : [`attr-${def.id}`],
    ),
  );
  if (Object.keys(params).some((key) => key.startsWith("attr-") && !allowed.has(key)))
    return (
      <main className="p-8">
        <p role="alert">
          <UiText k={"Invalid attribute filter."} />
        </p>
        <Link href="/products">
          <UiText k={"Reset filters"} />
        </Link>
      </main>
    );
  filters.attributes = [];
  for (const def of definitions) {
    if (def.kind === "NUMBER") {
      const rawMin = params[`attr-${def.id}-min`],
        rawMax = params[`attr-${def.id}-max`];
      const min = rawMin
          ? normalizeAttributeNumber(rawMin, def.standardUnit, def.standardUnit, [def.standardUnit])
          : null,
        max = rawMax
          ? normalizeAttributeNumber(rawMax, def.standardUnit, def.standardUnit, [def.standardUnit])
          : null;
      if (
        (rawMin && !min) ||
        (rawMax && !max) ||
        (min !== null && max !== null && Number(min) > Number(max))
      )
        return (
          <main className="p-8">
            <p role="alert">
              <UiText k={"Invalid attribute range."} />
            </p>
            <Link href="/products">
              <UiText k={"Reset filters"} />
            </Link>
          </main>
        );
      if (min !== null || max !== null)
        filters.attributes.push({
          id: def.id,
          kind: "NUMBER",
          ...(min !== null ? { min } : {}),
          ...(max !== null ? { max } : {}),
        });
    } else {
      const value = params[`attr-${def.id}`]?.trim();
      if (!value) continue;
      if (
        value.length > 200 ||
        (def.kind === "BOOLEAN" && !["true", "false"].includes(value)) ||
        (def.kind === "ENUM" && (!Array.isArray(def.options) || !def.options.includes(value))) ||
        !["TEXT", "ENUM", "BOOLEAN"].includes(def.kind)
      )
        return (
          <main className="p-8">
            <p role="alert">
              <UiText k={"Invalid attribute value."} />
            </p>
            <Link href="/products">
              <UiText k={"Reset filters"} />
            </Link>
          </main>
        );
      filters.attributes.push({ id: def.id, kind: def.kind as "TEXT" | "ENUM" | "BOOLEAN", value });
    }
  }
  if (!filters.attributes.length) delete filters.attributes;
  const { products, total, page, pageCount, categoryCounts, allCount } = await searchCatalog({
    query: q,
    category,
    preview,
    page: requestedPage,
    sort,
    filters,
  });

  return (
    <main className="gr-catalog min-h-screen bg-[#F5F8FC]">
      <header className="gr-catalog-heading">
        <div className="gr-container">
          <span className="text-xs font-semibold uppercase tracking-widest text-blue-200">
            Global Robotics
          </span>
          <h1>
            <T k="Product Catalog" />
          </h1>
          <p>
            <T k="Browse product specifications" /> · <T k="Product Selection" />
          </p>
        </div>
      </header>

      <section className="mx-auto max-w-7xl px-5 py-10 sm:px-6 lg:py-14">
        {!preview && (
          <Link
            href="/product-selection"
            className="mb-6 inline-block font-semibold text-blue-700 hover:text-blue-900"
          >
            <UiText k={"Find products by requirements →"} />
          </Link>
        )}
        {preview && (
          <div className="mb-8 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-amber-200 bg-amber-50 p-5">
            <div>
              <p className="text-sm font-bold text-amber-900">
                <UiText k={"Administrator Preview"} />
              </p>

              <p className="mt-2 text-xs leading-6 text-amber-800">
                <UiText
                  k={
                    "Draft and demonstration products are visible here for internal review. They remain hidden from public visitors."
                  }
                />
              </p>
            </div>

            <Link href="/admin/products" className="text-sm font-bold text-amber-900 underline">
              <UiText k={"Manage Products →"} />
            </Link>
          </div>
        )}

        <div className="grid gap-8 lg:grid-cols-[245px_minmax(0,1fr)]">
          <aside className="self-start lg:sticky lg:top-28">
            <div className="gr-card p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold uppercase tracking-wider text-[#102A43]">
                  <UiText k={"Categories"} />
                </h2>
              </div>

              <FinalUiElement
                as="nav"
                i18nFields={["aria-label"]}
                aria-label="Product categories"
                className="mt-5 flex flex-wrap gap-2 lg:flex-col"
              >
                <Link
                  href={catalogUrl({
                    q,
                    preview,
                    sort,
                    filters: { ...filters, attributes: undefined },
                  })}
                  aria-current={!category ? "page" : undefined}
                  className={`flex items-center justify-between gap-4 rounded-lg px-4 py-3 text-sm font-semibold transition ${
                    !category ? "bg-[#102A43]" : "bg-slate-50 hover:bg-blue-50"
                  }`}
                  style={{
                    color: !category ? "#ffffff" : "#102A43",
                  }}
                >
                  <span>
                    <UiText k={"All Products"} />
                  </span>
                  <span>{allCount}</span>
                </Link>

                {PRODUCT_CATEGORIES.map((item) => {
                  const selected = category === item.slug;

                  return (
                    <Link
                      key={item.slug}
                      href={catalogUrl({
                        q,
                        category: item.slug,
                        preview,
                        sort,
                        filters: selected ? filters : { ...filters, attributes: undefined },
                      })}
                      aria-current={selected ? "page" : undefined}
                      className={`flex items-center justify-between gap-4 rounded-lg px-4 py-3 text-sm transition ${
                        selected
                          ? "bg-blue-600 font-bold"
                          : "bg-slate-50 font-medium hover:bg-blue-50"
                      }`}
                      style={{
                        color: selected ? "#ffffff" : "#102A43",
                      }}
                    >
                      <span>{item.label}</span>

                      <span className="shrink-0 text-xs">{categoryCounts.get(item.slug) ?? 0}</span>
                    </Link>
                  );
                })}
              </FinalUiElement>
            </div>

            <div className="mt-5 rounded-2xl bg-[#102A43] p-6 text-white">
              <p className="text-xs font-bold uppercase tracking-wider text-blue-300">
                <UiText k={"CUSTOM APPLICATION"} />
              </p>

              <h3 className="mt-4 text-xl font-bold text-white">
                <UiText k={"Not Sure Which Product Fits?"} />
              </h3>

              <Link
                href="/solutions"
                className="mt-6 inline-flex text-sm font-bold text-blue-200 hover:text-white"
              >
                <UiText k={"Automation solutions →"} />
              </Link>
            </div>
          </aside>

          {/* Product results */}
          <div className="min-w-0">
            {/* Search toolbar */}
            <form
              action="/products"
              method="GET"
              className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row"
            >
              {preview && <input type="hidden" name="preview" value="1" />}

              {category && <input type="hidden" name="category" value={category} />}

              <label htmlFor="product-search" className="sr-only">
                <UiText k={"Search the catalog"} />
              </label>

              <FinalUiElement
                as="input"
                i18nFields={["placeholder"]}
                id="product-search"
                type="search"
                name="q"
                defaultValue={q}
                maxLength={80}
                placeholder="Search by product, model or specification..."
                className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-[#102A43] outline-none focus:border-blue-500"
              />

              <label className="sr-only" htmlFor="catalog-sort">
                <UiText k={"Sort products"} />
              </label>
              <select
                id="catalog-sort"
                name="sort"
                defaultValue={sort}
                className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-[#102A43]"
              >
                <FinalUiOption value="featured" labelText={"Featured"} />
                <FinalUiOption value="name" labelText={"Name"} />
                <FinalUiOption value="newest" labelText={"Newest"} />
              </select>

              <CatalogFilterDrawer
                clearHref={catalogUrl({ q, category, preview, sort })}
                count={
                  Object.entries(filters).filter(
                    ([key, value]) => key !== "attributes" && value !== undefined && value !== "",
                  ).length + (filters.attributes?.length ?? 0)
                }
              >
                <div className="grid gap-3">
                  {(
                    [
                      ["payloadMin", "Minimum payload (kg)"],
                      ["payloadMax", "Maximum payload (kg)"],
                      ["reachMin", "Minimum reach (mm)"],
                      ["reachMax", "Maximum reach (mm)"],
                      ["repeatabilityMin", "Minimum repeatability (mm)"],
                      ["repeatabilityMax", "Maximum repeatability (mm)"],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="grid gap-1 text-sm">
                      {label}
                      <input
                        className="rounded border p-2"
                        type="number"
                        name={key}
                        min="0.000001"
                        max="1000000"
                        step="0.000001"
                        defaultValue={filters[key]}
                      />
                    </label>
                  ))}
                  <label className="grid gap-1 text-sm">
                    <UiText k={"Market country code"} />
                    <input
                      className="rounded border p-2"
                      name="market"
                      maxLength={2}
                      defaultValue={filters.market}
                    />
                  </label>
                  <label className="grid gap-1 text-sm">
                    <UiText k={"Application"} />
                    <input
                      className="rounded border p-2"
                      name="application"
                      maxLength={100}
                      defaultValue={filters.application}
                    />
                  </label>
                  {definitions.map((def) => {
                    const selected = filters.attributes?.find((item) => item.id === def.id);
                    const options = Array.isArray(def.options)
                      ? def.options.filter((value): value is string => typeof value === "string")
                      : [];
                    return def.kind === "NUMBER" ? (
                      <div key={def.id} className="grid gap-2">
                        <label className="grid gap-1 text-sm">
                          {def.label} <UiText k={"minimum"} />{" "}
                          {def.standardUnit && `(${def.standardUnit})`}
                          <input
                            className="rounded border p-2"
                            name={`attr-${def.id}-min`}
                            type="number"
                            step="0.000001"
                            defaultValue={selected?.min}
                          />
                        </label>
                        <label className="grid gap-1 text-sm">
                          {def.label} <UiText k={"maximum"} />{" "}
                          {def.standardUnit && `(${def.standardUnit})`}
                          <input
                            className="rounded border p-2"
                            name={`attr-${def.id}-max`}
                            type="number"
                            step="0.000001"
                            defaultValue={selected?.max}
                          />
                        </label>
                      </div>
                    ) : (
                      <label key={def.id} className="grid gap-1 text-sm">
                        {def.label}
                        {def.kind === "ENUM" || def.kind === "BOOLEAN" ? (
                          <select
                            className="rounded border p-2"
                            name={`attr-${def.id}`}
                            defaultValue={selected?.value ?? ""}
                          >
                            <FinalUiOption value="" labelText={"Any"} />
                            {(def.kind === "BOOLEAN" ? ["true", "false"] : options).map((value) => (
                              <option key={value} value={value}>
                                {value}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            className="rounded border p-2"
                            name={`attr-${def.id}`}
                            maxLength={200}
                            defaultValue={selected?.value}
                          />
                        )}
                      </label>
                    );
                  })}
                </div>
              </CatalogFilterDrawer>

              <button
                type="submit"
                className="rounded-lg bg-blue-600 px-7 py-3 text-sm font-bold transition hover:bg-blue-700"
                style={{
                  color: "#ffffff",
                }}
              >
                <UiText k={"Search →"} />
              </button>
            </form>

            {/* Product cards */}
            {products.length > 0 ? (
              <form action="/compare-products" method="get" className="mt-6">
                <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
                  {products.map((product) => {
                    const detailUrl =
                      `/products/${encodeURIComponent(product.slug)}` +
                      (preview ? "?preview=1" : "");

                    const specCount = Math.max(
                      product.metricCount ?? 0,
                      Array.isArray(product.specifications) ? product.specifications.length : 0,
                    );

                    return (
                      <article
                        key={product.id}
                        className="gr-product-card group flex min-w-0 flex-col"
                      >
                        <Link href={detailUrl} aria-label={`View ${product.name}`}>
                          <ProductArtwork
                            src={product.imageUrl}
                            name={product.name}
                            modelCode={product.modelCode}
                          />
                        </Link>

                        <div className="flex flex-1 flex-col p-5">
                          {!preview && (
                            <label className="flex items-center gap-2 text-sm text-slate-600">
                              <input type="checkbox" name="product" value={product.id} />{" "}
                              <UiText k={"Compare"} />
                            </label>
                          )}
                          <div className="flex flex-wrap items-center gap-2">
                            {preview && (
                              <span className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-bold text-slate-700">
                                {product.isPublished ? (
                                  <FinalUiText k={"Published"} />
                                ) : (
                                  <FinalUiText k={"Draft"} />
                                )}
                              </span>
                            )}

                            {product.isDemo && (
                              <span className="rounded-md bg-amber-100 px-2 py-1 text-[11px] font-bold text-amber-800">
                                <UiText k={"Demo"} />
                              </span>
                            )}

                            {product.featured && (
                              <span className="rounded-md bg-blue-50 px-2 py-1 text-[11px] font-bold text-blue-700">
                                <UiText k={"Featured"} />
                              </span>
                            )}
                          </div>

                          <p className="mt-4 text-xs font-bold uppercase tracking-wider text-blue-600">
                            {categoryLabel(product.category)}
                          </p>

                          <h3 className="mt-3 text-lg font-bold leading-7 text-[#102A43]">
                            <Link href={detailUrl} className="hover:text-blue-700">
                              {product.name}
                            </Link>
                          </h3>

                          <p className="mt-2 text-xs font-semibold text-slate-500">
                            <UiText k={"Model:"} /> {product.modelCode}
                          </p>
                          {!preview && (
                            <div className="mt-3">
                              <AddToInquiry
                                id={product.id}
                                model={product.modelCode}
                                name={product.name}
                              />
                            </div>
                          )}

                          <p className="mt-4 line-clamp-3 flex-1 text-sm leading-7 text-slate-600">
                            {product.shortDescription || (
                              <FinalUiText k={"Detailed information is being prepared."} />
                            )}
                          </p>

                          <div className="mt-6 flex items-center justify-between gap-3 border-t border-slate-100 pt-4">
                            <span className="text-xs text-slate-500">
                              {specCount > 0 ? (
                                <FinalUiText k={"Specifications available"} />
                              ) : (
                                <FinalUiText k={"Specifications not provided"} />
                              )}
                            </span>

                            <Link
                              href={`/rfq?product=${encodeURIComponent(product.modelCode)}&productId=${encodeURIComponent(product.id)}`}
                              className="text-sm font-bold text-blue-700 hover:text-blue-900"
                            >
                              <UiText k={"Request a quote →"} />
                            </Link>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
                {!preview && (
                  <button
                    type="submit"
                    className="mt-6 border border-blue-700 px-5 py-3 text-sm font-semibold text-blue-700 hover:bg-blue-50"
                  >
                    <T k="Compare selected" />
                  </button>
                )}
              </form>
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center">
                <h3 className="mt-6 text-xl font-bold text-[#102A43]">
                  {q || category ? (
                    <FinalUiText k={"No Matching Products"} />
                  ) : preview ? (
                    <FinalUiText k={"No products yet"} />
                  ) : (
                    <FinalUiText k={"No published products"} />
                  )}
                </h3>

                {(q || category) && (
                  <p className="mt-3 text-sm text-slate-600">
                    <UiText k={"Try another keyword or clear the filters."} />
                  </p>
                )}

                <div className="mt-7 flex flex-wrap justify-center gap-3">
                  {(q || category || Object.keys(filters).length > 0) && (
                    <Link
                      href={catalogUrl({
                        preview,
                      })}
                      className="rounded-lg border border-slate-200 bg-white px-5 py-3 text-sm font-bold text-[#102A43] hover:bg-slate-50"
                    >
                      <UiText k={"Clear Filters"} />
                    </Link>
                  )}

                  <Link
                    href="/solutions"
                    className="rounded-lg bg-blue-600 px-5 py-3 text-sm font-bold hover:bg-blue-700"
                    style={{
                      color: "#ffffff",
                    }}
                  >
                    <UiText k={"Automation solutions →"} />
                  </Link>
                </div>
              </div>
            )}

            {pageCount > 1 && (
              <FinalUiElement
                as="nav"
                i18nFields={["aria-label"]}
                aria-label="Catalog pages"
                className="mt-8 flex flex-wrap items-center gap-4 text-sm"
              >
                <span>
                  {total} <UiText k={"products · Page"} /> {page} <UiText k={"of"} /> {pageCount}
                </span>
                {page > 1 && (
                  <Link
                    href={catalogUrl({ q, category, preview, sort, filters, page: page - 1 })}
                    className="font-semibold text-blue-700"
                  >
                    <UiText k={"Previous"} />
                  </Link>
                )}
                {page < pageCount && (
                  <Link
                    href={catalogUrl({ q, category, preview, sort, filters, page: page + 1 })}
                    className="font-semibold text-blue-700"
                  >
                    <UiText k={"Next"} />
                  </Link>
                )}
              </FinalUiElement>
            )}

            {/* Bottom information */}
            <div className="mt-10 border-t border-slate-200 pt-6">
              <p className="text-xs leading-7 text-slate-500">
                <UiText
                  k={
                    "Published product information must be checked against actual supplier documentation. Specifications and availability require confirmation before commercial commitments."
                  }
                />
              </p>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}

export default function ProductsPage({ searchParams }: PageProps) {
  return (
    <Suspense
      fallback={
        <div
          role="status"
          className="min-h-screen bg-slate-50 px-6 py-20 text-center text-slate-500"
        >
          <UiText k={"Loading product catalog..."} />
        </div>
      }
    >
      <CatalogContent searchParams={searchParams} />
    </Suspense>
  );
}
