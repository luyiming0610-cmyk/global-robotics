
import { publicMetadata, privateRobots } from "@/lib/site-seo";
import { Suspense } from "react";
import Link from "next/link";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { PRODUCT_CATEGORIES } from "@/types/product";
import ProductArtwork from "@/components/products/ProductArtwork";

export async function generateMetadata({ searchParams }: PageProps) {
  const params = await searchParams;
  const metadata = publicMetadata("/products", "Product Catalog", "Browse published industrial automation products by category, model and specification.");
  return Object.keys(params).length ? { ...metadata, robots: privateRobots } : metadata;
}

type PageProps = {
  searchParams: Promise<{
    q?: string;
    category?: string;
    preview?: string;
  }>;
};

function normalize(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

function categoryLabel(slug: string): string {
  return (
    PRODUCT_CATEGORIES.find(
      (item) => item.slug === slug
    )?.label ?? slug
  );
}

function catalogUrl({
  q = "",
  category = "",
  preview = false,
}: {
  q?: string;
  category?: string;
  preview?: boolean;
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

  const suffix = params.toString();

  return suffix
    ? `/products?${suffix}`
    : "/products";
}

async function CatalogContent({
  searchParams,
}: PageProps) {
  const params = await searchParams;

  const preview = params.preview === "1";

  if (preview) {
    await requirePermission("products.manage");
  }

  const q =
    typeof params.q === "string"
      ? params.q.trim().slice(0, 80)
      : "";

  const requestedCategory =
    typeof params.category === "string"
      ? params.category
      : "";

  const category = PRODUCT_CATEGORIES.some(
    (item) =>
      item.slug === requestedCategory
  )
    ? requestedCategory
    : "";

  const databaseProducts =
    await prisma.product.findMany({
      where: preview
        ? {}
        : {
            isPublished: true,
            isDemo: false,
          },

      select: { id:true, name:true, slug:true, modelCode:true, category:true, shortDescription:true,
        imageUrl:true, featured:true, isPublished:true, isDemo:true, description:Boolean(q),
        applications:Boolean(q), specifications:true, technicalAttributes:Boolean(q) },
      orderBy: [
        { featured: "desc" },
        { createdAt: "desc" },
      ],

    });

  const normalizedQuery = normalize(q);

  const products = databaseProducts.filter(
    (product) => {
      if (
        category &&
        product.category !== category
      ) {
        return false;
      }

      if (!normalizedQuery) {
        return true;
      }

      const searchableText = [
        product.name,
        product.modelCode,
        product.slug,
        categoryLabel(product.category),
        product.shortDescription ?? "",
        product.description ?? "",
        JSON.stringify(
          product.applications ?? []
        ),
        JSON.stringify(
          product.specifications ?? []
        ),
        JSON.stringify(
          product.technicalAttributes ?? []
        ),
      ].join(" ");

      return normalize(
        searchableText
      ).includes(normalizedQuery);
    }
  );

  const categoryCounts = new Map<string,number>();
  for (const product of databaseProducts) {
    categoryCounts.set(product.category, (categoryCounts.get(product.category) ?? 0) + 1);
  }

  return (
    <main className="min-h-screen bg-[#F7F9FC]">
      <header className="border-b border-slate-200 bg-white">
        <h1 className="mx-auto max-w-7xl px-5 py-9 text-4xl font-bold text-[#102A43] sm:px-6">Product Catalog</h1>
      </header>

      <section className="mx-auto max-w-7xl px-5 py-10 sm:px-6 lg:py-14">
        {preview && (
          <div className="mb-8 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-amber-200 bg-amber-50 p-5">
            <div>
              <p className="text-sm font-bold text-amber-900">
                Administrator Preview
              </p>

              <p className="mt-2 text-xs leading-6 text-amber-800">
                Draft and demonstration products
                are visible here for internal review.
                They remain hidden from public visitors.
              </p>
            </div>

            <Link
              href="/admin/products"
              className="text-sm font-bold text-amber-900 underline"
            >
              Manage Products →
            </Link>
          </div>
        )}

        <div className="grid gap-8 lg:grid-cols-[245px_minmax(0,1fr)]">

          <aside className="self-start lg:sticky lg:top-28">
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold uppercase tracking-wider text-[#102A43]">
                  Categories
                </h2>
              </div>

              <nav
                aria-label="Product categories"
                className="mt-5 flex flex-wrap gap-2 lg:flex-col"
              >
                <Link
                  href={catalogUrl({
                    q,
                    preview,
                  })}
                  aria-current={
                    !category
                      ? "page"
                      : undefined
                  }
                  className={`flex items-center justify-between gap-4 rounded-lg px-4 py-3 text-sm font-semibold transition ${
                    !category
                      ? "bg-[#102A43]"
                      : "bg-slate-50 hover:bg-blue-50"
                  }`}
                  style={{
                    color: !category
                      ? "#ffffff"
                      : "#102A43",
                  }}
                >
                  <span>All Products</span>
                  <span>
                    {databaseProducts.length}
                  </span>
                </Link>

                {PRODUCT_CATEGORIES.map(
                  (item) => {
                    const selected =
                      category === item.slug;

                    return (
                      <Link
                        key={item.slug}
                        href={catalogUrl({
                          q,
                          category: item.slug,
                          preview,
                        })}
                        aria-current={
                          selected
                            ? "page"
                            : undefined
                        }
                        className={`flex items-center justify-between gap-4 rounded-lg px-4 py-3 text-sm transition ${
                          selected
                            ? "bg-blue-600 font-bold"
                            : "bg-slate-50 font-medium hover:bg-blue-50"
                        }`}
                        style={{
                          color: selected
                            ? "#ffffff"
                            : "#102A43",
                        }}
                      >
                        <span>{item.label}</span>

                        <span className="shrink-0 text-xs">
                          {categoryCounts.get(
                            item.slug
                          ) ?? 0}
                        </span>
                      </Link>
                    );
                  }
                )}
              </nav>
            </div>

            <div className="mt-5 rounded-2xl bg-[#102A43] p-6 text-white">
              <p className="text-xs font-bold uppercase tracking-wider text-blue-300">
                CUSTOM APPLICATION
              </p>

              <h3 className="mt-4 text-xl font-bold text-white">
                Not Sure Which Product Fits?
              </h3>

              <Link
                href="/solutions"
                className="mt-6 inline-flex text-sm font-bold text-blue-200 hover:text-white"
              >
                Automation solutions →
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
              {preview && (
                <input
                  type="hidden"
                  name="preview"
                  value="1"
                />
              )}

              {category && (
                <input
                  type="hidden"
                  name="category"
                  value={category}
                />
              )}

              <label
                htmlFor="product-search"
                className="sr-only"
              >
                Search the catalog
              </label>

              <input
                id="product-search"
                type="search"
                name="q"
                defaultValue={q}
                maxLength={80}
                placeholder="Search by product, model or specification..."
                className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-[#102A43] outline-none focus:border-blue-500"
              />

              <button
                type="submit"
                className="rounded-lg bg-blue-600 px-7 py-3 text-sm font-bold transition hover:bg-blue-700"
                style={{
                  color: "#ffffff",
                }}
              >
                Search →
              </button>
            </form>

            {/* Product cards */}
            {products.length > 0 ? (
              <div className="mt-6 grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
                {products.map((product) => {
                  const detailUrl =
                    `/products/${encodeURIComponent(
                      product.slug
                    )}` +
                    (preview
                      ? "?preview=1"
                      : "");

                  const specCount =
                    Array.isArray(
                      product.specifications
                    )
                      ? product.specifications.length
                      : 0;

                  return (
                    <Link
                      href={detailUrl}
                      key={product.id}
                      className="group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white transition hover:-translate-y-1 hover:border-blue-200 hover:shadow-xl"
                    >
                      <ProductArtwork
                        src={product.imageUrl}
                        name={product.name}
                        modelCode={product.modelCode}
                      />

                      <div className="flex flex-1 flex-col p-5">
                        <div className="flex flex-wrap items-center gap-2">
                          {preview && (
                            <span className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-bold text-slate-700">
                              {product.isPublished
                                ? "Published"
                                : "Draft"}
                            </span>
                          )}

                          {product.isDemo && (
                            <span className="rounded-md bg-amber-100 px-2 py-1 text-[11px] font-bold text-amber-800">
                              Demo
                            </span>
                          )}

                          {product.featured && (
                            <span className="rounded-md bg-blue-50 px-2 py-1 text-[11px] font-bold text-blue-700">
                              Featured
                            </span>
                          )}
                        </div>

                        <p className="mt-4 text-xs font-bold uppercase tracking-wider text-blue-600">
                          {categoryLabel(
                            product.category
                          )}
                        </p>

                        <h3 className="mt-3 text-lg font-bold leading-7 text-[#102A43]">
                          {product.name}
                        </h3>

                        <p className="mt-2 text-xs font-semibold text-slate-500">
                          Model: {product.modelCode}
                        </p>

                        <p className="mt-4 line-clamp-3 flex-1 text-sm leading-7 text-slate-600">
                          {product.shortDescription ||
                            "Detailed information is being prepared."}
                        </p>

                        <div className="mt-6 flex items-center justify-between gap-3 border-t border-slate-100 pt-4">
                          <span className="text-xs text-slate-500">
                            {specCount} specifications
                          </span>

                          <span className="text-sm font-bold text-blue-700 transition group-hover:translate-x-1">
                            Details →
                          </span>
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center">

                <h3 className="mt-6 text-xl font-bold text-[#102A43]">
                  {q || category
                    ? "No Matching Products"
                    : preview
                      ? "No products yet"
                      : "No published products"}
                </h3>

                {(q || category) && <p className="mt-3 text-sm text-slate-600">Try another keyword or clear the filters.</p>}

                <div className="mt-7 flex flex-wrap justify-center gap-3">
                  {(q || category) && (
                    <Link
                      href={catalogUrl({
                        preview,
                      })}
                      className="rounded-lg border border-slate-200 bg-white px-5 py-3 text-sm font-bold text-[#102A43] hover:bg-slate-50"
                    >
                      Clear Filters
                    </Link>
                  )}

                  <Link
                    href="/solutions"
                    className="rounded-lg bg-blue-600 px-5 py-3 text-sm font-bold hover:bg-blue-700"
                    style={{
                      color: "#ffffff",
                    }}
                  >
                    Automation solutions →
                  </Link>
                </div>
              </div>
            )}

            {/* Bottom information */}
            <div className="mt-10 border-t border-slate-200 pt-6">
              <p className="text-xs leading-7 text-slate-500">
                Published product information
                must be checked against actual
                supplier documentation.
                Specifications and availability
                require confirmation before
                commercial commitments.
              </p>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}

export default function ProductsPage({
  searchParams,
}: PageProps) {
  return (
    <Suspense
      fallback={
        <div
          role="status"
          className="min-h-[70vh] bg-slate-50 px-6 py-20 text-center text-slate-500"
        >
          Loading product catalog...
        </div>
      }
    >
      <CatalogContent
        searchParams={searchParams}
      />
    </Suspense>
  );
}
