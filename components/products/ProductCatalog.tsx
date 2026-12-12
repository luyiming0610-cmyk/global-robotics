"use client";

import { LocalizedElement as FinalUiElement, LocalizedOption as FinalUiOption, T as FinalUiText } from "@/components/i18n/LanguageProvider";
import { useMemo, useState } from "react";
import Link from "next/link";
import { products } from "@/data/products";
import {
  PRODUCT_CATEGORIES,
  type ProductCategorySlug,
} from "@/types/product";

type CategoryFilter = "all" | ProductCategorySlug;

type SortOption = "featured" | "name-asc" | "name-desc";

/**
 * Normalize search text:
 * - Ignore spaces
 * - Ignore punctuation and symbols
 * - Ignore uppercase/lowercase differences
 * - Normalize full-width characters
 *
 * Examples:
 * 500kg = 500 kg
 * GR-A06 = gra06
 * Robot Arm = robotarm
 */
function normalizeSearchText(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

export default function ProductCatalog() {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [sort, setSort] = useState<SortOption>("featured");

  // Product search, category filtering and sorting
  const filteredProducts = useMemo(() => {
    const keyword = normalizeSearchText(search);

    const result = products.filter((product) => {
      const categoryLabel =
        PRODUCT_CATEGORIES.find(
          (item) => item.slug === product.category
        )?.label ?? product.category;

      const searchableText = normalizeSearchText(
        [
          product.id,
          product.slug,
          product.name,
          product.model,
          product.category,
          categoryLabel,
          product.visual.replaceAll("-", " "),
          product.shortDescription,
          product.description,
          ...product.applications,
          ...product.highlights,
          ...product.specifications.flatMap((item) => [
            item.label,
            item.value,
          ]),
        ].join(" ")
      );

      const matchesSearch =
        !keyword || searchableText.includes(keyword);

      const matchesCategory =
        category === "all" || product.category === category;

      return matchesSearch && matchesCategory;
    });

    return [...result].sort((a, b) => {
      if (sort === "name-asc") {
        return a.name.localeCompare(b.name);
      }

      if (sort === "name-desc") {
        return b.name.localeCompare(a.name);
      }

      return (
        Number(b.featured) - Number(a.featured) ||
        a.name.localeCompare(b.name)
      );
    });
  }, [search, category, sort]);

  // Reset all filters
  const resetFilters = () => {
    setSearch("");
    setCategory("all");
    setSort("featured");
  };

  return (
    <main className="min-w-0">
      {/* =========================================
          PAGE HERO
      ========================================= */}
      <section className="relative overflow-hidden bg-[#0B2035] text-white">
        <div className="absolute inset-0 bg-[linear-gradient(rgba(96,165,250,0.16)_1px,transparent_1px),linear-gradient(90deg,rgba(96,165,250,0.16)_1px,transparent_1px)] bg-[size:48px_48px] opacity-20" />

        <div className="relative mx-auto max-w-7xl px-5 py-16 sm:px-6 md:py-28">
          <div className="mb-6 flex items-center gap-3">
            <span className="h-px w-10 bg-blue-400" />

            <span className="text-xs font-bold uppercase tracking-[0.2em] text-blue-300 sm:text-sm">
              Our Product Portfolio
            </span>
          </div>

          <h1 className="max-w-4xl text-4xl font-bold leading-tight tracking-tight sm:text-5xl md:text-6xl">
            Robotics & Automation
            <span className="block text-blue-400">
              Engineered for Industry.
            </span>
          </h1>

          <p className="mt-7 max-w-2xl text-sm leading-7 text-slate-300 sm:text-base sm:leading-8 md:text-lg">
            Explore our industrial robotics and automation
            product concepts, designed around precision
            engineering, intelligent systems and evolving
            manufacturing requirements.
          </p>

          {/* Portfolio Statistics */}
          <div className="mt-10 grid grid-cols-3 gap-4 border-t border-white/15 pt-8 sm:mt-12 sm:gap-12">
            <div>
              <div className="text-2xl font-bold sm:text-3xl">
                {String(products.length).padStart(2, "0")}
              </div>

              <div className="mt-2 text-[9px] uppercase tracking-wider text-slate-400 sm:text-xs sm:tracking-widest">
                Demo Products
              </div>
            </div>

            <div>
              <div className="text-2xl font-bold sm:text-3xl">
                {String(PRODUCT_CATEGORIES.length).padStart(2, "0")}
              </div>

              <div className="mt-2 text-[9px] uppercase tracking-wider text-slate-400 sm:text-xs sm:tracking-widest">
                Categories
              </div>
            </div>

            <div>
              <div className="text-2xl font-bold sm:text-3xl">
                B2B
              </div>

              <div className="mt-2 text-[9px] uppercase tracking-wider text-slate-400 sm:text-xs sm:tracking-widest">
                Business Focus
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================
          PRODUCT CATALOG
      ========================================= */}
      <section
        id="catalog"
        className="mx-auto w-full max-w-7xl min-w-0 px-5 py-14 sm:px-6 md:py-24"
      >
        {/* Section Heading */}
        <div className="mb-10">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-blue-600 sm:text-sm">
            Product catalog
          </p>

          <div className="mt-3 flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div>
              <h2 className="text-3xl font-bold tracking-tight text-[#102A43] sm:text-4xl">
                Find the Right Solution
              </h2>

              <p className="mt-3 text-sm leading-6 text-slate-500 sm:text-base">
                Browse our robotics and industrial automation portfolio.
              </p>
            </div>

            <p
              className="text-sm text-slate-500"
              aria-live="polite"
            >
              Showing{" "}
              <span className="font-bold text-[#102A43]">
                {filteredProducts.length}
              </span>{" "}
              of {products.length} products
            </p>
          </div>
        </div>

        {/* =====================================
            SEARCH AND SORT
        ===================================== */}
        <div className="mb-7 grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_220px]">
          {/* Search Input */}
          <div className="relative min-w-0">
            <label
              htmlFor="product-search"
              className="sr-only"
            >
              Search products
            </label>

            {/* Search Icon */}
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path
                d="m16 16 4 4"
                strokeLinecap="round"
              />
            </svg>

            <FinalUiElement as="input" i18nFields={["placeholder"]}
              id="product-search"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search products, models or applications..."
              autoComplete="off"
              className="w-full min-w-0 rounded-lg border border-slate-200 bg-white py-4 pl-12 pr-12 text-sm text-slate-800 outline-none transition placeholder:text-xs placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 sm:placeholder:text-sm"
            />

            {/* Clear Search Button */}
            {search.length > 0 && (
              <FinalUiElement as="button" i18nFields={["aria-label"]}
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-xl text-slate-400 transition hover:bg-slate-100 hover:text-slate-800"
              >
                ×
              </FinalUiElement>
            )}
          </div>

          {/* Sorting */}
          <div className="min-w-0">
            <label
              htmlFor="product-sort"
              className="sr-only"
            >
              Sort products
            </label>

            <select
              id="product-sort"
              value={sort}
              onChange={(event) =>
                setSort(event.target.value as SortOption)
              }
              className="w-full min-w-0 rounded-lg border border-slate-200 bg-white px-4 py-4 text-sm text-slate-700 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            >
              <FinalUiOption value="featured" labelText={"Featured First"} />
              <FinalUiOption value="name-asc" labelText={"Name: A to Z"} />
              <FinalUiOption value="name-desc" labelText={"Name: Z to A"} />
            </select>
          </div>
        </div>

        {/* =====================================
            CATEGORY FILTERS
        ===================================== */}
        <div className="relative mb-10 min-w-0">
          <FinalUiElement as="div" i18nFields={["aria-label"]}
            aria-label="Product categories"
            className="flex max-w-full gap-2 overflow-x-auto overscroll-x-contain pb-3 touch-pan-x"
          >
            {/* All Products */}
            <button
              type="button"
              onClick={() => setCategory("all")}
              aria-pressed={category === "all"}
              className={`shrink-0 whitespace-nowrap rounded-full px-5 py-3 text-sm font-semibold transition ${
                category === "all"
                  ? "bg-[#102A43] text-white"
                  : "border border-slate-200 bg-white text-slate-600 hover:border-blue-400 hover:text-blue-600"
              }`}
            >
              All Products
            </button>

            {/* Dynamic Categories */}
            {PRODUCT_CATEGORIES.map((item) => (
              <button
                key={item.slug}
                type="button"
                onClick={() => setCategory(item.slug)}
                aria-pressed={category === item.slug}
                className={`shrink-0 whitespace-nowrap rounded-full px-5 py-3 text-sm font-semibold transition ${
                  category === item.slug
                    ? "bg-[#102A43] text-white"
                    : "border border-slate-200 bg-white text-slate-600 hover:border-blue-400 hover:text-blue-600"
                }`}
              >
                {item.label}
              </button>
            ))}
          </FinalUiElement>
        </div>

        {/* =====================================
            PRODUCT GRID
        ===================================== */}
        {filteredProducts.length > 0 ? (
          <div className="grid min-w-0 gap-6 sm:grid-cols-2 lg:grid-cols-3 lg:gap-7">
            {filteredProducts.map((product) => {
              const categoryName = PRODUCT_CATEGORIES.find(
                (item) => item.slug === product.category
              )?.label;

              return (
                <article
                  key={product.id}
                  className="group min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white transition duration-300 hover:-translate-y-1 hover:border-blue-300 hover:shadow-xl hover:shadow-slate-200/60"
                >
                  {/* Product Visual */}
                  <div className="relative h-56 overflow-hidden bg-[#102A43] sm:h-60">
                    <div className="absolute inset-0 bg-[linear-gradient(rgba(96,165,250,0.10)_1px,transparent_1px),linear-gradient(90deg,rgba(96,165,250,0.10)_1px,transparent_1px)] bg-[size:32px_32px]" />

                    <div className="absolute -right-10 -top-10 size-56 rounded-full border border-blue-300/20" />

                    <div className="absolute right-6 top-6 size-40 rounded-full border border-blue-300/20" />

                    <div className="absolute right-16 top-16 size-20 rounded-full border border-blue-400/30 bg-blue-500/10" />

                    {/* Product Model */}
                    <div className="absolute bottom-6 left-5 sm:left-6">
                      <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-blue-300">
                        Engineering Series
                      </p>

                      <p className="mt-2 text-2xl font-bold text-white sm:text-3xl">
                        {product.model}
                      </p>

                      <p className="mt-1 text-xs uppercase tracking-widest text-slate-400">
                        {product.visual.replaceAll("-", " ")}
                      </p>
                    </div>

                    {/* Featured Badge */}
                    {product.featured && (
                      <span className="absolute right-4 top-5 rounded bg-blue-500 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-white sm:right-5">
                        <FinalUiText k={"Featured"} />
                      </span>
                    )}
                  </div>

                  {/* Product Information */}
                  <div className="p-5 sm:p-6">
                    <p className="text-xs font-semibold uppercase tracking-wider text-blue-600">
                      {categoryName}
                    </p>

                    <h3 className="mt-3 text-xl font-bold text-[#102A43] transition group-hover:text-blue-600">
                      {product.name}
                    </h3>

                    <p className="mt-3 min-h-16 text-sm leading-7 text-slate-500">
                      {product.shortDescription}
                    </p>

                    {/* Applications */}
                    <div className="mt-4 flex flex-wrap gap-2">
                      {product.applications.slice(0, 2).map((application) => (
                        <span
                          key={application}
                          className="rounded bg-slate-50 px-2.5 py-1 text-[10px] font-medium text-slate-500"
                        >
                          {application}
                        </span>
                      ))}
                    </div>

                    {/* Product Details Link */}
                    <div className="mt-6 border-t border-slate-100 pt-5">
                      <Link
                        href={`/products/${product.slug}`}
                        className="inline-flex items-center gap-2 text-sm font-bold text-[#102A43] transition hover:text-blue-600"
                      >
                        View product

                        <span
                          aria-hidden="true"
                          className="transition-transform group-hover:translate-x-1"
                        >
                          →
                        </span>
                      </Link>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          /* =====================================
              EMPTY SEARCH RESULTS
          ===================================== */
          <div className="rounded-xl border border-dashed border-slate-300 px-5 py-16 text-center sm:py-20">
            <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-slate-100 text-slate-400">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                className="size-7"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" />
                <path
                  d="m16 16 4 4"
                  strokeLinecap="round"
                />
              </svg>
            </div>

            <h3 className="mt-5 text-xl font-bold text-[#102A43]">
              No products found
            </h3>

            <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-slate-500">
              We couldn&apos;t find products matching your search.
              Try another keyword or select a different category.
            </p>

            <button
              type="button"
              onClick={resetFilters}
              className="mt-6 rounded-lg bg-[#102A43] px-6 py-3 text-sm font-semibold text-white transition hover:bg-blue-600"
            >
              Reset Filters
            </button>
          </div>
        )}
      </section>
    </main>
  );
}