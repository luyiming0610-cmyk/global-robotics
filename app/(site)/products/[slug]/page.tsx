import {
  LocalizedElement as FinalUiElement,
  T as FinalUiText,
  Label as MetricLabel,
} from "@/components/i18n/LanguageProvider";
import { T as UiText } from "@/components/i18n/LanguageProvider";
import { T } from "@/components/i18n/LanguageProvider";

import type { Metadata } from "next";
import { privateRobots, publicMetadata, structuredData } from "@/lib/site-seo";
import { cache, Suspense } from "react";
import { metricForLabel } from "@/lib/product-selection";
import Link from "next/link";
import { notFound } from "next/navigation";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { PRODUCT_CATEGORIES } from "@/types/product";
import ProductGallery from "@/components/products/ProductGallery";
import AddToInquiry from "@/components/products/AddToInquiry";
import ProductConfigurator from "@/components/products/ProductConfigurator";

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ preview?: string }>;
};

type Spec = {
  label: string;
  value: string;
};

function parseList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function parseSpecs(value: unknown): Spec[] {
  if (!Array.isArray(value)) return [];

  const result: Spec[] = [];

  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }

    const record = item as Record<string, unknown>;

    const name =
      typeof record.label === "string"
        ? record.label
        : typeof record.name === "string"
          ? record.name
          : "";

    const rawValue = record.value;

    const specValue =
      typeof rawValue === "string" || typeof rawValue === "number" || typeof rawValue === "boolean"
        ? String(rawValue)
        : "";

    if (name.trim() && specValue.trim()) {
      result.push({
        label: name.trim(),
        value:
          typeof record.unit === "string" && record.unit.trim()
            ? `${specValue.trim()} ${record.unit.trim()}`
            : specValue.trim(),
      });
    }
  }

  return result;
}

const loadProduct = cache((slug: string, preview: boolean) =>
  prisma.product.findFirst({
    where: preview
      ? { slug }
      : {
          slug,
          isPublished: true,
          isDemo: false,
        },

    include: {
      metrics: true,
      cpqConfigurations: { where: { status: "ACTIVE" }, take: 1, select: { id: true } },
      attributes: { include: { attribute: true } },
      media: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      },
    },
  }),
);

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  if (query.preview === "1") return { title: "Product Preview", robots: privateRobots };
  const product = await loadProduct(slug, false);
  if (!product) return { title: "Product unavailable", robots: privateRobots };
  return publicMetadata(
    "/products/" + encodeURIComponent(slug),
    product.name + " · " + product.modelCode,
    product.shortDescription || product.name + " technical specifications and product information.",
  );
}

async function ProductContent({ params, searchParams }: Props) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);

  const preview = query.preview === "1";

  if (preview) {
    await requirePermission("products.manage");
  }

  const product = await loadProduct(slug, preview);

  if (!product) {
    notFound();
  }

  const category =
    PRODUCT_CATEGORIES.find((item) => item.slug === product.category)?.label ?? product.category;

  const specifications = parseSpecs(product.specifications);

  const attributes = parseSpecs(product.technicalAttributes);
  const recordedMetrics = (product.metrics ?? []).map((metric) => ({
    label:
      metric.key === "payloadKg" ? "Payload" : metric.key === "reachMm" ? "Reach" : "Repeatability",
    value: `${metric.value.toString()} ${metric.key === "payloadKg" ? "kg" : "mm"}`,
  }));
  const explicitKeys = new Set((product.metrics ?? []).map((metric) => metric.key));
  const dynamicAttributes = (product.attributes ?? [])
    .filter((item) => item.attribute.category === product.category)
    .map((item) => ({
      label: item.attribute.label,
      value:
        item.numberValue !== null
          ? `${item.numberValue.toString()}${item.attribute.standardUnit ? " " + item.attribute.standardUnit : ""}`
          : (item.textValue ??
            (item.boolValue === null ? "Not specified" : item.boolValue ? "Yes" : "No")),
    }));
  const allSpecifications = [...specifications, ...attributes]
    .filter((item) => {
      const key = metricForLabel(item.label);
      return !key || !explicitKeys.has(key);
    })
    .concat(recordedMetrics, dynamicAttributes);

  const highlights = parseList(product.highlights);

  const applications = parseList(product.applications);

  const imageRecords = product.media.filter((item) => item.kind === "IMAGE");

  const imagePaths = [product.imageUrl, ...imageRecords.map((item) => item.path)].filter(
    (value): value is string => Boolean(value),
  );

  const gallery = [...new Set(imagePaths)].map((path, index) => ({
    src: path,
    alt: `${product.name} - ${index === 0 ? "main product view" : `detail view ${index}`}`,
  }));

  const datasheets = product.media.filter((item) => item.kind === "DATASHEET");

  const catalogUrl = preview ? "/products?preview=1" : "/products";

  const canRequest = !preview && product.isPublished && !product.isDemo;

  const hasConfiguration = canRequest && !!product.cpqConfigurations?.length;

  return (
    <main className="gr-product-detail min-h-screen bg-[#F7F9FC]">
      {!preview && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={structuredData({
            "@context": "https://schema.org",
            "@type": "Product",
            name: product.name,
            model: product.modelCode,
            description: product.shortDescription || undefined,
            category,
          })}
        />
      )}
      {/* Breadcrumb */}
      <div className="border-b border-slate-200 bg-white">
        <FinalUiElement
          as="nav"
          i18nFields={["aria-label"]}
          aria-label="Breadcrumb"
          className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 px-5 py-5 text-xs text-slate-500 sm:px-6"
        >
          <Link href="/">
            <UiText k={"Home"} />
          </Link>
          <span>/</span>
          <Link href={catalogUrl}>
            <UiText k={"Products"} />
          </Link>
          <span>/</span>
          <span className="font-bold text-[#102A43]">{product.modelCode}</span>
        </FinalUiElement>
      </div>
      {canRequest && !hasConfiguration && (
        <div className="gr-product-mobile-rfq fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 p-3 shadow-lg backdrop-blur sm:hidden">
          <Link
            href={`/rfq?product=${encodeURIComponent(product.modelCode)}&productId=${product.id}`}
            className="block bg-blue-600 px-5 py-3 text-center text-sm font-semibold text-white hover:bg-blue-700"
          >
            <UiText k={"Request a Quote →"} />
          </Link>
        </div>
      )}

      <div className="mx-auto max-w-7xl px-5 py-10 sm:px-6 lg:py-16">
        {preview && (
          <div className="mb-8 rounded-xl border border-amber-200 bg-amber-50 p-5">
            <p className="font-bold text-amber-900">
              <UiText k={"Administrator Preview"} />
            </p>
            <p className="mt-2 text-sm text-amber-800">
              <UiText k={"Draft and demonstration content is visible for internal review only."} />
            </p>
          </div>
        )}

        {/* Product information area */}
        <section className="gr-detail-intro grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="gr-detail-gallery min-w-0">
            <ProductGallery images={gallery} name={product.name} modelCode={product.modelCode} />
          </div>

          <div className="min-w-0 lg:pt-3">
            <div className="flex flex-wrap gap-2">
              {preview && (
                <span className="rounded-md bg-slate-200 px-3 py-2 text-xs font-bold text-slate-700">
                  {product.isPublished ? (
                    <FinalUiText k={"Published"} />
                  ) : (
                    <FinalUiText k={"Draft"} />
                  )}
                </span>
              )}

              {product.isDemo && (
                <span className="rounded-md bg-amber-100 px-3 py-2 text-xs font-bold text-amber-900">
                  <T k="Demo" />
                </span>
              )}

              {product.featured && (
                <span className="rounded-md bg-blue-100 px-3 py-2 text-xs font-bold text-blue-800">
                  <T k="Featured" />
                </span>
              )}
            </div>

            <p className="mt-6 text-xs font-bold uppercase tracking-widest text-blue-600">
              {category}
            </p>

            <h1 className="mt-4 break-words text-3xl font-bold leading-tight text-[#102A43] sm:text-4xl lg:text-5xl">
              {product.name}
            </h1>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <span className="text-sm text-slate-500">
                <T k="Model Code" />
              </span>

              <span className="rounded-lg border border-slate-200 bg-white px-4 py-2 break-all font-mono text-sm font-bold text-[#102A43]">
                {product.modelCode}
              </span>
            </div>

            <p className="mt-7 text-base leading-8 text-slate-600">
              {product.shortDescription || (
                <FinalUiText k={"Product information is being prepared."} />
              )}
            </p>

            {recordedMetrics.length > 0 && (
              <dl className="gr-metrics">
                {recordedMetrics.map((metric) => (
                  <div key={metric.label}>
                    <dt>
                      <MetricLabel value={metric.label} />
                    </dt>
                    <dd>{metric.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            <div className="mt-8">
              {hasConfiguration ? (
                <Link
                  href="#product-configuration"
                  className="gr-button gr-button-primary mb-3 w-full"
                >
                  <T k="Configure your product" /> →
                </Link>
              ) : (
                canRequest && (
                  <div className="mb-4">
                    <AddToInquiry id={product.id} model={product.modelCode} name={product.name} />
                  </div>
                )
              )}
              {canRequest ? (
                <Link
                  href={`/rfq?product=${encodeURIComponent(
                    product.modelCode,
                  )}&productId=${product.id}`}
                  data-gr-primary="true"
                  data-gr-product-rfq="true"
                  className="flex justify-center rounded-md bg-blue-600 px-4 py-2 text-sm font-medium hover:bg-blue-700"
                  style={{ color: "#ffffff" }}
                >
                  <UiText k={"Request a Quote →"} />
                </Link>
              ) : (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
                  <UiText k={"This product is not available for public enquiries."} />
                </div>
              )}
            </div>

            <Link
              href={catalogUrl}
              className="mt-7 inline-flex text-sm font-bold text-blue-700 hover:underline"
            >
              <UiText k={"← Back to Products"} />
            </Link>
          </div>
        </section>

        {canRequest && (
          <ProductConfigurator
            key={product.id}
            id={product.id}
            model={product.modelCode}
            name={product.name}
          />
        )}

        {/* Editorial overview */}
        <section className="mt-20 grid gap-10 border-t border-slate-200 pt-12 lg:grid-cols-[260px_1fr]">
          <div>
            <h2 className="mt-4 text-3xl font-bold text-[#102A43]">
              <T k="About This Product" />
            </h2>
          </div>

          <div>
            <p className="whitespace-pre-line text-sm leading-9 text-slate-700">
              {product.description || (
                <FinalUiText k={"Detailed information has not been added."} />
              )}
            </p>

            {highlights.length > 0 && (
              <div className="mt-8 grid gap-3 sm:grid-cols-2">
                {highlights.map((item, index) => (
                  <div
                    key={`${item}-${index}`}
                    className="flex gap-3 rounded-xl border border-slate-200 bg-white p-5 text-sm leading-7 text-[#102A43]"
                  >
                    <span className="font-bold text-blue-600">✓</span>
                    {item}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Technical specifications */}
        <section className="mt-16 grid gap-10 border-t border-slate-200 pt-12 lg:grid-cols-[260px_1fr]">
          <div>
            <h2 className="mt-4 text-3xl font-bold text-[#102A43]">
              <T k="Specifications" />
            </h2>
          </div>

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            {allSpecifications.length > 0 ? (
              <dl className="divide-y divide-slate-100">
                {allSpecifications.map((item, index) => (
                  <div
                    key={`${item.label}-${index}`}
                    className="grid gap-2 px-6 py-5 sm:grid-cols-2"
                  >
                    <dt className="text-sm font-bold text-[#102A43]">{item.label}</dt>

                    <dd className="m-0 break-words text-sm leading-7 text-slate-600">
                      {item.value}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="p-7 text-sm text-slate-500">
                <T k="No specifications have been added." />
              </p>
            )}
          </div>
        </section>

        {/* Applications */}
        <section className="mt-16 grid gap-10 border-t border-slate-200 pt-12 lg:grid-cols-[260px_1fr]">
          <div>
            <p className="text-xs font-bold tracking-widest text-blue-600">
              <T k="APPLICATIONS" />
            </p>

            <h2 className="mt-4 text-3xl font-bold text-[#102A43]">
              <T k="Typical Uses" />
            </h2>
          </div>

          <div>
            <div className="flex flex-wrap gap-3">
              {applications.map((item, index) => (
                <span
                  key={`${item}-${index}`}
                  className="rounded-full border border-blue-200 bg-blue-50 px-5 py-3 text-sm font-semibold text-blue-800"
                >
                  {item}
                </span>
              ))}
            </div>

            {applications.length === 0 && (
              <p className="text-sm text-slate-500">
                <T k="Application details are being prepared." />
              </p>
            )}

            <Link
              href="/solutions"
              className="mt-7 inline-flex text-sm font-bold text-blue-700 hover:underline"
            >
              <UiText k={"Automation solutions →"} />
            </Link>
          </div>
        </section>

        {/* Datasheets */}
        <section className="mt-16 grid gap-10 border-t border-slate-200 pt-12 lg:grid-cols-[260px_1fr]">
          <div>
            <p className="text-xs font-bold tracking-widest text-blue-600">
              <T k="TECHNICAL DOCUMENTS" />
            </p>

            <h2 className="mt-4 text-3xl font-bold text-[#102A43]">
              <T k="Downloads" />
            </h2>
          </div>

          <div>
            {datasheets.length > 0 ? (
              <div className="space-y-3">
                {datasheets.map((item, index) => (
                  <a
                    key={item.id}
                    href={`/api/products/${encodeURIComponent(product.slug)}/datasheets/${item.id}${
                      preview ? "?preview=1" : ""
                    }`}
                    className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 transition hover:border-blue-300 hover:shadow-md"
                  >
                    <div className="min-w-0">
                      <p className="break-words text-sm font-bold text-[#102A43]">
                        {item.originalName || (
                          <>
                            <FinalUiText k={"Technical Datasheet "} />
                            {String(index + 1)}
                          </>
                        )}
                      </p>

                      <p className="mt-2 text-xs text-slate-500">
                        <UiText k={"PDF · Download technical document"} />
                      </p>
                    </div>

                    <span className="shrink-0 font-bold text-blue-700">↓</span>
                  </a>
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-slate-300 p-7 text-sm text-slate-500">
                <T k="No downloadable technical documents yet." />
              </p>
            )}
          </div>
        </section>

        <div className="mt-16 flex flex-wrap justify-between gap-3 border-t border-slate-200 pt-8">
          <Link
            href={catalogUrl}
            className="rounded-lg border border-slate-300 bg-white px-6 py-3 text-sm font-bold text-[#102A43]"
          >
            <UiText k={"← All Products"} />
          </Link>

          {preview && (
            <Link
              href="/admin/products"
              className="rounded-xl bg-blue-600 px-6 py-3 text-sm font-bold text-white"
            >
              <UiText k={"Manage Products →"} />
            </Link>
          )}
        </div>
      </div>
    </main>
  );
}

export default function ProductDetailPage(props: Props) {
  return (
    <Suspense
      fallback={
        <div
          role="status"
          className="min-h-screen bg-slate-50 px-6 py-20 text-center text-slate-500"
        >
          <UiText k={"Loading product information..."} />
        </div>
      }
    >
      <ProductContent {...props} />
    </Suspense>
  );
}
