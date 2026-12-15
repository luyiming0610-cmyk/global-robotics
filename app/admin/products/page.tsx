import {
  LocalizedElement as FinalUiElement,
  LocalizedOption as FinalUiOption,
  T as FinalUiText,
} from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { T } from "@/components/i18n/LanguageProvider";

import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import Image from "next/image";
import { getPublicationIssues, isValidProductImagePath } from "@/lib/admin-product-input";
import {
  createProduct,
  updateProduct,
  changeProductPublication,
  updateProductFilters,
} from "./actions";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { PRODUCT_CATEGORIES } from "@/types/product";
import SignOutButton from "@/components/admin/SignOutButton";

export const metadata: Metadata = {
  title: "Product Management",
  robots: {
    index: false,
    follow: false,
  },
};

type PageProps = {
  searchParams: Promise<{
    result?: string;
    q?: string;
    category?: string;
    state?: string;
    page?: string;
  }>;
};

type ProductDefaults = {
  name: string;
  modelCode: string;
  slug: string;
  category: string;
  shortDescription: string | null;
  description: string | null;
  applications: unknown;
  highlights: unknown;
  specifications: unknown;
  imageUrl: string | null;
  featured: boolean;
};

const inputClass =
  "w-full min-w-0 rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100";

const labelClass = "mb-2 block text-sm font-semibold text-slate-700";

function getCategoryLabel(category: string): string {
  return PRODUCT_CATEGORIES.find((item) => item.slug === category)?.label ?? category;
}

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function displayStringList(value: unknown): string {
  if (!Array.isArray(value)) {
    return "";
  }

  return value.filter((item): item is string => typeof item === "string").join("\n");
}

function displaySpecifications(value: unknown): string {
  if (!Array.isArray(value)) {
    return "";
  }

  const lines: string[] = [];

  for (const item of value) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      continue;
    }

    const record = item as Record<string, unknown>;

    const label = typeof record.label === "string" ? record.label : "";

    const value =
      typeof record.value === "string" || typeof record.value === "number"
        ? String(record.value)
        : "";

    if (label && value) {
      lines.push(`${label} | ${value}`);
    }
  }

  return lines.join("\n");
}

function ProductFields({ defaults, prefix }: { defaults?: ProductDefaults; prefix: string }) {
  return (
    <div className="space-y-8">
      {/* Basic Information */}
      <section>
        <h3 className="mb-5 text-base font-bold text-[#102A43]">
          <T k="01. Basic Information" />
        </h3>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor={`${prefix}-name`} className={labelClass}>
              <T k="Product Name *" />
            </label>

            <FinalUiElement
              as="input"
              i18nFields={["placeholder"]}
              id={`${prefix}-name`}
              name="name"
              required
              minLength={2}
              maxLength={150}
              defaultValue={defaults?.name ?? ""}
              placeholder="Industrial Robot Arm"
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor={`${prefix}-model`} className={labelClass}>
              <T k="Model Code *" />
            </label>

            <input
              id={`${prefix}-model`}
              name="modelCode"
              required
              minLength={2}
              maxLength={60}
              pattern="[A-Za-z0-9][A-Za-z0-9._-]*"
              defaultValue={defaults?.modelCode ?? ""}
              placeholder="GR-MODEL-01"
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor={`${prefix}-slug`} className={labelClass}>
              <T k="URL Slug *" />
            </label>

            <input
              id={`${prefix}-slug`}
              name="slug"
              required
              minLength={2}
              maxLength={100}
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              defaultValue={defaults?.slug ?? ""}
              placeholder="industrial-robot-arm"
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor={`${prefix}-category`} className={labelClass}>
              <T k="Category *" />
            </label>

            <select
              id={`${prefix}-category`}
              name="category"
              required
              defaultValue={defaults?.category ?? ""}
              className={inputClass}
            >
              <FinalUiOption value="" disabled labelText={"Select a category"} />

              {PRODUCT_CATEGORIES.map((category) => (
                <option key={category.slug} value={category.slug}>
                  {category.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Descriptions */}
      <section className="border-t border-slate-200 pt-7">
        <h3 className="mb-5 text-base font-bold text-[#102A43]">
          <AdminUiText k={"02. Product Description"} />
        </h3>

        <div className="space-y-5">
          <div>
            <label htmlFor={`${prefix}-short`} className={labelClass}>
              <AdminUiText k={"Short Description"} />
            </label>

            <FinalUiElement
              as="textarea"
              i18nFields={["placeholder"]}
              id={`${prefix}-short`}
              name="shortDescription"
              rows={3}
              maxLength={500}
              defaultValue={defaults?.shortDescription ?? ""}
              placeholder="Short summary for catalog cards..."
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor={`${prefix}-description`} className={labelClass}>
              <AdminUiText k={"Full Description"} />
            </label>

            <FinalUiElement
              as="textarea"
              i18nFields={["placeholder"]}
              id={`${prefix}-description`}
              name="description"
              rows={6}
              maxLength={6000}
              defaultValue={defaults?.description ?? ""}
              placeholder="Detailed description of the product and its intended applications..."
              className={inputClass}
            />
          </div>
        </div>
      </section>

      {/* Applications */}
      <section className="border-t border-slate-200 pt-7">
        <h3 className="mb-5 text-base font-bold text-[#102A43]">
          <AdminUiText k={"03. Applications & Highlights"} />
        </h3>

        <div className="grid gap-5 md:grid-cols-2">
          <div>
            <label htmlFor={`${prefix}-applications`} className={labelClass}>
              <AdminUiText k={"Applications"} />
            </label>

            <textarea
              id={`${prefix}-applications`}
              name="applications"
              rows={6}
              defaultValue={displayStringList(defaults?.applications)}
              placeholder={"Automotive Assembly\nMaterial Handling"}
              className={inputClass}
            />

            <p className="mt-2 text-xs text-slate-500">
              <AdminUiText k={"One application per line."} />
            </p>
          </div>

          <div>
            <label htmlFor={`${prefix}-highlights`} className={labelClass}>
              <AdminUiText k={"Product Highlights"} />
            </label>

            <textarea
              id={`${prefix}-highlights`}
              name="highlights"
              rows={6}
              defaultValue={displayStringList(defaults?.highlights)}
              placeholder={"Compact Industrial Design\nFlexible Integration"}
              className={inputClass}
            />

            <p className="mt-2 text-xs text-slate-500">
              <AdminUiText k={"One highlight per line."} />
            </p>
          </div>
        </div>
      </section>

      {/* Technical Specifications */}
      <section className="border-t border-slate-200 pt-7">
        <h3 className="mb-5 text-base font-bold text-[#102A43]">
          <AdminUiText k={"04. Technical Specifications"} />
        </h3>

        <label htmlFor={`${prefix}-specifications`} className={labelClass}>
          <AdminUiText k={"Specifications"} />
        </label>

        <textarea
          id={`${prefix}-specifications`}
          name="specifications"
          rows={8}
          defaultValue={displaySpecifications(defaults?.specifications)}
          placeholder={"Payload | 6 kg\nReach | 900 mm"}
          className={`${inputClass} font-mono leading-7`}
        />

        <p className="mt-2 text-xs leading-6 text-slate-500">
          <AdminUiText k={"One specification per line. Format: Name | Value."} />
        </p>
      </section>

      {/* Main Product Photo */}
      <section className="border-t border-slate-200 pt-7">
        <h3 className="mb-5 text-base font-bold text-[#102A43]">
          <AdminUiText k={"05. Primary Product Image"} />
        </h3>

        <label htmlFor={`${prefix}-image`} className={labelClass}>
          <AdminUiText k={"Image Path"} />
        </label>

        <input
          id={`${prefix}-image`}
          name="imageUrl"
          type="text"
          maxLength={255}
          defaultValue={defaults?.imageUrl ?? ""}
          placeholder="/product-images/industrial-robot-arm.webp"
          className={inputClass}
          spellCheck={false}
          autoComplete="off"
        />

        <p className="mt-3 text-xs leading-6 text-slate-600">
          <AdminUiText k={"Choose an uploaded photo or enter an existing /product-images/ path."} />
        </p>

        {defaults?.imageUrl && isValidProductImagePath(defaults.imageUrl) && (
          <div className="mt-5 inline-flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3">
            <Image
              src={defaults.imageUrl}
              width={320}
              height={240}
              alt={`${defaults.name} product image`}
              className="h-40 w-60 object-contain"
            />
            <span className="break-all text-xs text-slate-500">
              <AdminUiText k={"Current saved photo:"} /> {defaults.imageUrl}
            </span>
          </div>
        )}
      </section>

      {/* Featured */}
      <section className="border-t border-slate-200 pt-7">
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            name="featured"
            defaultChecked={defaults?.featured ?? false}
            className="mt-1 size-4 accent-blue-600"
          />

          <span>
            <span className="block text-sm font-bold text-[#102A43]">
              <AdminUiText k={"Featured Product"} />
            </span>

            <span className="mt-1 block text-xs leading-6 text-slate-500">
              <AdminUiText
                k={"Prioritize this product in the catalog. This does not publish it."}
              />
            </span>
          </span>
        </label>
      </section>
    </div>
  );
}

function FeedbackMessage({ result }: { result?: string }) {
  const messages: Record<
    string,
    {
      message: string;
      style: string;
    }
  > = {
    created: {
      message: "Product saved successfully as a draft.",
      style: "border-emerald-200 bg-emerald-50 text-emerald-800",
    },
    updated: {
      message: "Product content updated successfully.",
      style: "border-emerald-200 bg-emerald-50 text-emerald-800",
    },
    published: {
      message:
        "Product published. It is now available in the public catalog, product API and RFQ selector.",
      style: "border-emerald-200 bg-emerald-50 text-emerald-800",
    },
    unpublished: {
      message: "Product has been returned to draft status.",
      style: "border-emerald-200 bg-emerald-50 text-emerald-800",
    },
    duplicate: {
      message: "A product with this model code or slug already exists.",
      style: "border-amber-200 bg-amber-50 text-amber-900",
    },
    invalid: {
      message:
        "Invalid product information. Check required fields, specification format, and that any image path points to an existing file under public/product-images.",
      style: "border-red-200 bg-red-50 text-red-800",
    },
    "not-ready": {
      message:
        "Publication blocked. The product is a demo or required product information is missing.",
      style: "border-amber-200 bg-amber-50 text-amber-900",
    },
    "verification-required": {
      message:
        "Publication blocked. Manufacturer information must be confirmed by an administrator.",
      style: "border-amber-200 bg-amber-50 text-amber-900",
    },
    "edit-blocked": {
      message: "Product could not be edited. Unpublish it first or refresh the page.",
      style: "border-amber-200 bg-amber-50 text-amber-900",
    },
    "not-found": {
      message: "Product was not found or its status has changed. Refresh the page.",
      style: "border-red-200 bg-red-50 text-red-800",
    },
  };

  if (!result || !messages[result]) {
    return null;
  }

  const feedback = messages[result];

  return (
    <div
      role={
        ["created", "updated", "published", "unpublished"].includes(result) ? "status" : "alert"
      }
      className={`mt-8 rounded-xl border p-5 text-sm font-semibold ${feedback.style}`}
    >
      {feedback.message}
    </div>
  );
}

async function ProductManagementContent({ searchParams }: PageProps) {
  await requirePermission("products.manage");

  const params = await searchParams;
  const result = params.result;

  const q = (params.q ?? "").trim().slice(0, 100);

  const category = PRODUCT_CATEGORIES.some((item) => item.slug === params.category)
    ? (params.category ?? "")
    : "";

  const state = ["all", "published", "draft", "demo", "live"].includes(params.state ?? "")
    ? (params.state ?? "all")
    : "all";

  const wantedPage = Math.max(1, Math.min(1000000, Number.parseInt(params.page ?? "1", 10) || 1));

  const pageSize = 10;

  const where = {
    ...(q
      ? {
          OR: [
            {
              name: {
                contains: q,
                mode: "insensitive" as const,
              },
            },
            {
              modelCode: {
                contains: q,
                mode: "insensitive" as const,
              },
            },
            {
              slug: {
                contains: q,
                mode: "insensitive" as const,
              },
            },
          ],
        }
      : {}),

    ...(category ? { category } : {}),

    ...(state === "published" ? { isPublished: true } : {}),

    ...(state === "draft" ? { isPublished: false } : {}),

    ...(state === "demo" ? { isDemo: true } : {}),

    ...(state === "live" ? { isPublished: true, isDemo: false } : {}),
  };

  const [totalCount, matchedCount] = await Promise.all([
    prisma.product.count(),

    prisma.product.count({ where }),
  ]);

  const totalPages = Math.max(1, Math.ceil(matchedCount / pageSize));

  const page = Math.min(wantedPage, totalPages);

  const products = await prisma.product.findMany({
    where,
    include: { metrics: true, markets: true },
    take: pageSize,
    skip: (page - 1) * pageSize,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });

  function listUrl(nextPage: number): string {
    const query = new URLSearchParams();

    if (q) query.set("q", q);
    if (category) query.set("category", category);
    if (state !== "all") query.set("state", state);

    query.set("page", String(nextPage));

    return `/admin/products?${query.toString()}#product-records`;
  }

  return (
    <main className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-7xl px-5 py-10 sm:px-6 lg:py-14">
        {/* Header */}
        <Link href="/admin/products/attributes" className="text-sm font-semibold text-blue-700">
          <AdminUiText k={"Category Attributes"} />
        </Link>
        <div className="flex flex-col gap-5 border-b border-slate-200 pb-8 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <Link href="/admin" className="text-sm font-semibold text-blue-600 hover:text-blue-800">
              <AdminUiText k={"← Back to Dashboard"} />
            </Link>

            <h1 className="mt-3 text-3xl font-bold text-[#102A43] sm:text-4xl">
              <T k="Product Management" />
            </h1>
          </div>

          <SignOutButton />
        </div>

        <FeedbackMessage result={result} />

        {/* Create Product */}
        <section className="mt-8 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <details className="group">
            <summary className="cursor-pointer list-none p-6 marker:hidden sm:p-8">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
                    <AdminUiText k={"CATALOG / NEW RECORD"} />
                  </p>

                  <h2 className="mt-3 text-2xl font-bold text-[#102A43]">
                    <AdminUiText k={"Add a Product"} />
                  </h2>

                  <p className="mt-2 text-sm text-slate-500">
                    <AdminUiText k={"Create a new unpublished product."} />
                  </p>
                </div>

                <span className="text-2xl font-bold text-blue-600 transition-transform group-open:rotate-45">
                  +
                </span>
              </div>
            </summary>

            <div className="border-t border-slate-200 p-6 sm:p-8">
              <form action={createProduct}>
                <ProductFields prefix="create-product" />

                <div className="mt-8 border-t border-slate-200 pt-6">
                  <button
                    type="submit"
                    className="rounded-lg bg-blue-600 px-7 py-3 text-sm font-bold text-white transition hover:bg-blue-700"
                  >
                    <AdminUiText k={"Save Product as Draft →"} />
                  </button>
                </div>
              </form>
            </div>
          </details>
        </section>

        {/* Product Records */}
        <section
          id="product-records"
          className="mt-9 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
        >
          <div className="border-b border-slate-200 p-6">
            <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
              <AdminUiText k={"DATABASE CATALOG"} />
            </p>

            <h2 className="mt-3 text-xl font-bold text-[#102A43]">
              <AdminUiText k={"Product Records"} />
            </h2>

            <p className="mt-2 text-sm leading-6 text-slate-500">
              <AdminUiText k={"Showing"} /> {matchedCount}{" "}
              <AdminUiText k={"matching products from"} /> {totalCount}{" "}
              <AdminUiText k={"total records. Open a row to edit or manage publication."} />
            </p>
          </div>

          <form
            data-product-filters="v1"
            action="/admin/products"
            method="get"
            className="grid gap-3 border-b border-slate-100 bg-slate-50 p-5 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_1fr_1fr_auto]"
          >
            <label className="text-xs font-bold text-slate-600">
              <AdminUiText k={"PRODUCT / MODEL"} />
              <FinalUiElement
                as="input"
                i18nFields={["placeholder"]}
                name="q"
                type="search"
                defaultValue={q}
                maxLength={100}
                placeholder="Search name, model or slug"
                className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm text-slate-900"
              />
            </label>

            <label className="text-xs font-bold text-slate-600">
              <AdminUiText k={"CATEGORY"} />
              <select
                name="category"
                defaultValue={category}
                className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm text-slate-900"
              >
                <FinalUiOption value="" labelText={"All Categories"} />
                {PRODUCT_CATEGORIES.map((item) => (
                  <option key={item.slug} value={item.slug}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-bold text-slate-600">
              <AdminUiText k={"RECORD STATE"} />
              <select
                name="state"
                defaultValue={state}
                className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm text-slate-900"
              >
                <FinalUiOption value="all" labelText={"All Products"} />
                <FinalUiOption value="draft" labelText={"Draft"} />
                <FinalUiOption value="published" labelText={"Published"} />
                <FinalUiOption value="live" labelText={"Public (non-demo)"} />
                <FinalUiOption value="demo" labelText={"Demo Only"} />
              </select>
            </label>

            <div className="flex items-end gap-2">
              <button
                type="submit"
                className="rounded-lg bg-blue-600 px-4 py-3 text-sm font-bold text-white hover:bg-blue-700"
              >
                <T k="Search" />
              </button>

              <Link
                href="/admin/products#product-records"
                className="rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-700"
              >
                <T k="Reset" />
              </Link>
            </div>
          </form>

          {products.length === 0 ? (
            <div className="p-8 text-sm text-slate-600">
              <T k="No products have been created yet." />
            </div>
          ) : (
            <div className="space-y-5 p-5 sm:p-6">
              {products.map((product) => {
                const issues = getPublicationIssues(product);

                const isReady = issues.length === 0;

                const specCount = Array.isArray(product.specifications)
                  ? product.specifications.length
                  : 0;

                const attributeCount = Array.isArray(product.technicalAttributes)
                  ? product.technicalAttributes.length
                  : 0;

                return (
                  <details
                    key={product.id}
                    className="group overflow-hidden rounded-xl border border-slate-200 bg-white"
                  >
                    <summary className="cursor-pointer list-none px-5 py-4 marker:hidden hover:bg-blue-50">
                      <div className="flex flex-wrap items-center gap-4">
                        <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                          {product.imageUrl && isValidProductImagePath(product.imageUrl) ? (
                            <Image
                              src={product.imageUrl}
                              alt={product.name}
                              width={56}
                              height={56}
                              className="size-full object-contain"
                            />
                          ) : (
                            <span className="text-[10px] text-slate-400">
                              <T k="No photo" />
                            </span>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <p className="break-words font-bold text-[#102A43]">{product.name}</p>

                          <p className="mt-1 text-xs text-blue-700">
                            {product.modelCode}
                            {" · "}
                            {getCategoryLabel(product.category)}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={
                              product.isPublished
                                ? "rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700"
                                : "rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600"
                            }
                          >
                            {product.isPublished ? (
                              <FinalUiText k={"Published"} />
                            ) : (
                              <FinalUiText k={"Draft"} />
                            )}
                          </span>

                          {product.isDemo && (
                            <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-800">
                              <AdminUiText k={"Demo"} />
                            </span>
                          )}

                          {!product.isPublished && !isReady && (
                            <span className="rounded-full bg-red-50 px-3 py-1 text-xs font-bold text-red-700">
                              <AdminUiText k={"Not ready"} />
                            </span>
                          )}

                          <span className="text-xs font-semibold text-blue-700 group-open:hidden">
                            <AdminUiText k={"Expand ↓"} />
                          </span>

                          <span className="hidden text-xs font-semibold text-blue-700 group-open:inline">
                            <AdminUiText k={"Collapse ↑"} />
                          </span>
                        </div>
                      </div>
                    </summary>

                    <article className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                      {/* Product Summary */}
                      <div className="p-5">
                        <div className="mb-5 flex h-44 w-full max-w-xs items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
                          {product.imageUrl && isValidProductImagePath(product.imageUrl) ? (
                            <Image
                              src={product.imageUrl}
                              width={320}
                              height={220}
                              alt={`${product.name} primary photo`}
                              className="h-full w-full object-contain p-3"
                            />
                          ) : (
                            <p className="px-4 text-center text-xs leading-6 text-slate-500">
                              <T k="No verified product photo configured" />
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-3">
                          <h3 className="text-lg font-bold text-[#102A43]">{product.name}</h3>

                          <span
                            className={
                              product.isPublished
                                ? "rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800"
                                : "rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-700"
                            }
                          >
                            {product.isPublished ? (
                              <FinalUiText k={"Published"} />
                            ) : (
                              <FinalUiText k={"Draft"} />
                            )}
                          </span>

                          {product.isDemo && (
                            <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800">
                              <AdminUiText k={"Demo"} />
                            </span>
                          )}

                          {product.featured && (
                            <span className="rounded-full bg-blue-100 px-3 py-1 text-xs font-bold text-blue-700">
                              <AdminUiText k={"Featured"} />
                            </span>
                          )}
                        </div>

                        <p className="mt-3 text-sm font-bold text-blue-700">{product.modelCode}</p>

                        <p className="mt-2 text-xs text-slate-500">
                          {getCategoryLabel(product.category)}
                        </p>

                        <p className="mt-1 break-all text-xs text-slate-500">
                          <AdminUiText k={"Slug:"} /> {product.slug}
                        </p>

                        <p className="mt-4 text-sm leading-7 text-slate-600">
                          {product.shortDescription || <FinalUiText k={"No short description."} />}
                        </p>

                        <div className="mt-5 flex flex-wrap gap-3 text-xs text-slate-500">
                          <span>
                            {specCount} <AdminUiText k={"specifications"} />
                          </span>

                          <span>
                            {attributeCount} <AdminUiText k={"structured attributes"} />
                          </span>

                          <span>
                            <AdminUiText k={"Updated:"} /> {formatDate(product.updatedAt)}
                          </span>
                        </div>

                        <div className="mt-5 flex flex-wrap gap-4 text-sm font-semibold">
                          <Link
                            href={`/admin/products/${product.id}/attributes`}
                            className="text-blue-700"
                          >
                            <AdminUiText k={"Attributes →"} />
                          </Link>
                          <Link
                            href={`/products/${encodeURIComponent(product.slug)}?preview=1`}
                            className="text-blue-700 transition hover:text-blue-900"
                          >
                            <AdminUiText k={"Preview as Admin →"} />
                          </Link>
                          {product.isPublished && !product.isDemo && (
                            <Link
                              href={`/products/${encodeURIComponent(product.slug)}`}
                              className="text-emerald-700 transition hover:text-emerald-900"
                            >
                              <AdminUiText k={"View Public Page →"} />
                            </Link>
                          )}
                        </div>
                      </div>

                      {/* Edit Section */}
                      <details className="group border-t border-slate-200">
                        <summary className="cursor-pointer px-5 py-4 text-sm font-bold text-blue-700 transition hover:bg-blue-50">
                          <AdminUiText k={"Edit Product"} />
                          <span className="ml-2 inline-block transition-transform group-open:rotate-90">
                            →
                          </span>
                        </summary>

                        <div className="border-t border-slate-200 bg-slate-50 p-5 sm:p-7">
                          {product.isPublished ? (
                            <p className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
                              <AdminUiText
                                k={
                                  "This product is currently published. Unpublish it before editing its information."
                                }
                              />
                            </p>
                          ) : (
                            <>
                              {product.isDemo && (
                                <p className="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
                                  <AdminUiText
                                    k={
                                      "Demonstration product. Technical information is illustrative and must not be presented as verified."
                                    }
                                  />
                                </p>
                              )}

                              <form action={updateProduct}>
                                <input type="hidden" name="id" value={product.id} />

                                <ProductFields
                                  prefix={`edit-${product.id}`}
                                  defaults={{
                                    name: product.name,
                                    modelCode: product.modelCode,
                                    slug: product.slug,
                                    category: product.category,
                                    shortDescription: product.shortDescription,
                                    description: product.description,
                                    applications: product.applications,
                                    highlights: product.highlights,
                                    specifications: product.specifications,
                                    imageUrl: product.imageUrl,
                                    featured: product.featured,
                                  }}
                                />

                                <div className="mt-8 border-t border-slate-200 pt-6">
                                  <button
                                    type="submit"
                                    className="rounded-lg bg-blue-600 px-7 py-3 text-sm font-bold text-white transition hover:bg-blue-700"
                                  >
                                    <AdminUiText k={"Save Product Changes →"} />
                                  </button>
                                </div>
                              </form>
                            </>
                          )}
                        </div>
                      </details>

                      {!product.isPublished && !product.isDemo && (
                        <details className="border-t border-slate-200">
                          <summary className="cursor-pointer px-5 py-4 text-sm font-bold text-blue-700">
                            <T k="Filter attributes" />
                          </summary>
                          <form
                            action={updateProductFilters}
                            className="grid gap-4 border-t bg-slate-50 p-5 sm:grid-cols-2"
                          >
                            <input type="hidden" name="id" value={product.id} />
                            {(
                              [
                                ["payloadKg", "Payload (kg)"],
                                ["reachMm", "Reach (mm)"],
                                ["repeatabilityMm", "Repeatability (mm)"],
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
                                  defaultValue={
                                    product.metrics
                                      .find((metric) => metric.key === key)
                                      ?.value.toString() ?? ""
                                  }
                                />
                              </label>
                            ))}
                            <label className="grid gap-1 text-sm">
                              <AdminUiText k={"Markets (country codes)"} />
                              <input
                                className="rounded border p-2"
                                name="markets"
                                maxLength={200}
                                defaultValue={product.markets
                                  .map((market) => market.country)
                                  .join(", ")}
                              />
                            </label>
                            <button className="rounded bg-blue-700 px-4 py-2 text-white">
                              <T k="Save attributes" />
                            </button>
                          </form>
                        </details>
                      )}

                      {/* Publication Section */}
                      <div className="border-t border-slate-200 bg-slate-50 px-5 py-5">
                        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                          <div>
                            <h4 className="text-sm font-bold text-[#102A43]">
                              <AdminUiText k={"Publication Control"} />
                            </h4>

                            <p className="mt-2 max-w-xl text-xs leading-6 text-slate-600">
                              <AdminUiText
                                k={
                                  "Publishing a verified, non-demo product makes it available in the public catalog, product API and RFQ selector. Unpublishing removes it from those views."
                                }
                              />
                            </p>
                          </div>

                          {product.isPublished ? (
                            <form action={changeProductPublication}>
                              <input type="hidden" name="id" value={product.id} />

                              <input type="hidden" name="publicationAction" value="unpublish" />

                              <button
                                type="submit"
                                className="rounded-lg border border-amber-300 bg-white px-5 py-3 text-sm font-bold text-amber-800 transition hover:bg-amber-50"
                              >
                                <AdminUiText k={"Unpublish Product"} />
                              </button>
                            </form>
                          ) : !isReady ? (
                            <span className="self-start rounded-full bg-amber-100 px-3 py-2 text-xs font-bold text-amber-800">
                              <AdminUiText k={"Not Ready"} />
                            </span>
                          ) : (
                            <span className="self-start rounded-full bg-blue-100 px-3 py-2 text-xs font-bold text-blue-800">
                              <AdminUiText k={"Ready for Review"} />
                            </span>
                          )}
                        </div>

                        {!product.isPublished && (
                          <div className="mt-5">
                            {issues.length > 0 ? (
                              <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
                                <p className="text-sm font-bold text-amber-900">
                                  <AdminUiText k={"Publication Checklist"} />
                                </p>

                                <ul className="mt-3 list-disc space-y-2 pl-5 text-xs leading-6 text-amber-900">
                                  {issues.map((issue) => (
                                    <li key={issue}>{issue}</li>
                                  ))}
                                </ul>
                              </div>
                            ) : (
                              <details className="rounded-xl border border-blue-200 bg-blue-50">
                                <summary className="cursor-pointer p-4 text-sm font-bold text-blue-800">
                                  <AdminUiText k={"Review and Publish →"} />
                                </summary>

                                <form
                                  action={changeProductPublication}
                                  className="space-y-5 border-t border-blue-200 p-4"
                                >
                                  <input type="hidden" name="id" value={product.id} />

                                  <input type="hidden" name="publicationAction" value="publish" />

                                  <p className="text-sm leading-7 text-slate-700">
                                    <AdminUiText
                                      k={
                                        "Confirm that the product description and technical information have been checked against reliable manufacturer materials."
                                      }
                                    />
                                  </p>

                                  <label className="flex cursor-pointer items-start gap-3 text-sm leading-6 text-slate-700">
                                    <input
                                      type="checkbox"
                                      name="verified"
                                      value="yes"
                                      required
                                      className="mt-1 size-4 accent-blue-600"
                                    />

                                    <span>
                                      <AdminUiText
                                        k={
                                          "I confirm that this is not a demonstration product and that its commercial information has been verified."
                                        }
                                      />
                                    </span>
                                  </label>

                                  <button
                                    type="submit"
                                    className="rounded-lg bg-emerald-700 px-6 py-3 text-sm font-bold text-white transition hover:bg-emerald-800"
                                  >
                                    <AdminUiText k={"Confirm Publication →"} />
                                  </button>
                                </form>
                              </details>
                            )}
                          </div>
                        )}
                      </div>
                    </article>
                  </details>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 p-5 text-sm text-slate-600">
            <span>
              {matchedCount === 0 ? (
                <FinalUiText k={"No matches"} />
              ) : (
                <>
                  <FinalUiText k={"Showing "} />
                  {String((page - 1) * pageSize + 1)}
                  {"–"}
                  {String(Math.min(page * pageSize, matchedCount))}
                  <FinalUiText k={" of "} />
                  {String(matchedCount)}
                </>
              )}
            </span>

            <FinalUiElement
              as="nav"
              i18nFields={["aria-label"]}
              className="flex items-center gap-2"
              aria-label="Product list pages"
            >
              {page > 1 ? (
                <Link
                  href={listUrl(page - 1)}
                  className="rounded-lg border border-slate-200 px-4 py-2 font-semibold text-blue-700"
                >
                  <AdminUiText k={"← Previous"} />
                </Link>
              ) : (
                <span className="rounded-lg border border-slate-100 px-4 py-2 text-slate-300">
                  <AdminUiText k={"← Previous"} />
                </span>
              )}

              <span>
                <AdminUiText k={"Page"} /> {page} / {totalPages}
              </span>

              {page < totalPages ? (
                <Link
                  href={listUrl(page + 1)}
                  className="rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white"
                >
                  <AdminUiText k={"Next →"} />
                </Link>
              ) : (
                <span className="rounded-lg border border-slate-100 px-4 py-2 text-slate-300">
                  <AdminUiText k={"Next →"} />
                </span>
              )}
            </FinalUiElement>
          </div>
        </section>
      </div>
    </main>
  );
}

export default function AdminProductsPage({ searchParams }: PageProps) {
  return (
    <Suspense
      fallback={
        <div
          role="status"
          className="min-h-[70vh] bg-slate-50 px-6 py-20 text-center text-sm text-slate-500"
        >
          <T k="Loading product management..." />
        </div>
      }
    >
      <ProductManagementContent searchParams={searchParams} />
    </Suspense>
  );
}
