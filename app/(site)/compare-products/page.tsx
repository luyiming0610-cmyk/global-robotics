import { T as FinalUiText } from "@/components/i18n/LanguageProvider";
import { T as UiText } from "@/components/i18n/LanguageProvider";
import { T } from "@/components/i18n/LanguageProvider";
import Link from "next/link";
import { Suspense } from "react";
import ProductArtwork from "@/components/products/ProductArtwork";
import AddToInquiry from "@/components/products/AddToInquiry";
import { prisma } from "@/lib/prisma";
import { metricForLabel, readProductMetric } from "@/lib/product-selection";

export const metadata = { title: "Compare Products", robots: { index: false, follow: false } };
type Props = { searchParams: Promise<{ product?: string | string[] }> };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function specifications(value: unknown): Map<string, string> {
  const result = new Map<string, string>();
  if (!Array.isArray(value)) return result;
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    const label =
      typeof row.label === "string"
        ? row.label.trim()
        : typeof row.name === "string"
          ? row.name.trim()
          : "";
    const raw = row.value;
    if (!label || !["string", "number", "boolean"].includes(typeof raw) || !String(raw).trim())
      continue;
    const value = String(raw).trim();
    const unit = typeof row.unit === "string" ? row.unit.trim() : "";
    result.set(label, unit ? `${value} ${unit}` : value);
  }
  return result;
}
async function Comparison({ searchParams }: Props) {
  const { product } = await searchParams;
  const ids = Array.isArray(product) ? product : product ? [product] : [];
  if (
    ids.length < 2 ||
    ids.length > 4 ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !uuid.test(id))
  )
    return (
      <p className="mt-8">
        <T k="Select two to four different products from the catalog." />
      </p>
    );
  const rows = await prisma.product.findMany({
    where: { id: { in: ids }, isPublished: true, isDemo: false },
    select: {
      id: true,
      name: true,
      modelCode: true,
      slug: true,
      category: true,
      imageUrl: true,
      specifications: true,
      technicalAttributes: true,
      applications: true,
      metrics: { select: { key: true, value: true } },
      attributes: { include: { attribute: true } },
    },
  });
  if (rows.length !== ids.length || new Set(rows.map((row) => row.category)).size !== 1)
    return (
      <p className="mt-8">
        <T k="Select available products from the same category." />
      </p>
    );
  const products = ids.map((id) => rows.find((row) => row.id === id)!);
  const specs = products.map((row) => {
    const values = new Map([
      ...specifications(row.specifications),
      ...specifications(row.technicalAttributes),
    ]);
    for (const metric of row.metrics ?? []) {
      const label =
        metric.key === "payloadKg"
          ? "Payload"
          : metric.key === "reachMm"
            ? "Reach"
            : metric.key === "repeatabilityMm"
              ? "Repeatability"
              : null;
      if (label) {
        for (const existing of values.keys())
          if (metricForLabel(existing) === metric.key) values.delete(existing);
        values.set(label, `${metric.value.toString()} ${metric.key === "payloadKg" ? "kg" : "mm"}`);
      }
    }
    for (const value of row.attributes ?? []) {
      if (value.attribute.category !== row.category) continue;
      const text =
        value.numberValue !== null
          ? `${value.numberValue.toString()}${value.attribute.standardUnit ? " " + value.attribute.standardUnit : ""}`
          : (value.textValue ??
            (value.boolValue === null ? "Not specified" : value.boolValue ? "Yes" : "No"));
      values.set(`${value.attribute.label} (attribute)`, text);
    }
    return values;
  });
  const labels = [...new Set(specs.flatMap((map) => [...map.keys()]))];
  return (
    <div className="mt-8 overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
      <table className="w-full min-w-[42rem] border-collapse text-left text-sm">
        <caption className="sr-only">
          <UiText k={"Product specifications"} />
        </caption>
        <thead>
          <tr>
            <th className="min-w-40 p-4">
              <UiText k={"Product"} />
            </th>
            {products.map((row) => (
              <th key={row.id} className="min-w-48 p-4 align-top">
                <Link href={`/products/${encodeURIComponent(row.slug)}`}>
                  <ProductArtwork src={row.imageUrl} name={row.name} modelCode={row.modelCode} />
                  <span className="mt-3 block text-base text-blue-700">{row.name}</span>
                </Link>
                <span className="mt-1 block font-normal text-slate-600">{row.modelCode}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {labels.map((label) => {
            const values = specs.map((map) => map.get(label) ?? "Not specified");
            const metric = metricForLabel(label);
            const normalized = metric
              ? products.map((product) => readProductMetric(product, metric))
              : [];
            const different =
              normalized.length &&
              values.every((value) => value !== "Not specified") &&
              normalized.every((value) => value !== null)
                ? new Set(normalized.map((value) => value!.toPrecision(9))).size > 1
                : new Set(values).size > 1;
            return (
              <tr
                key={label}
                className={`border-t border-slate-200 ${different ? "bg-blue-50/60" : ""}`}
              >
                <th scope="row" className="p-4 font-semibold">
                  {label}
                </th>
                {values.map((value, index) => (
                  <td key={products[index].id} className="p-4">
                    {value === "Not specified" ? <T k="Not specified" /> : value}
                  </td>
                ))}
              </tr>
            );
          })}
          <tr className="border-t border-slate-200">
            <th scope="row" className="p-4">
              <T k="Applications" />
            </th>
            {products.map((row) => (
              <td key={row.id} className="p-4">
                {Array.isArray(row.applications) ? (
                  row.applications
                    .filter((x): x is string => typeof x === "string" && !!x.trim())
                    .join(", ") || <FinalUiText k={"Not specified"} />
                ) : (
                  <FinalUiText k={"Not specified"} />
                )}
              </td>
            ))}
          </tr>
          <tr className="border-t border-slate-200">
            <th scope="row" className="p-4">
              <T k="Inquiry" />
            </th>
            {products.map((row) => (
              <td key={row.id} className="p-4">
                <AddToInquiry id={row.id} model={row.modelCode} name={row.name} />
                <Link
                  className="mt-2 inline-block font-semibold text-blue-700"
                  href={`/rfq?product=${encodeURIComponent(row.modelCode)}&productId=${encodeURIComponent(row.id)}`}
                >
                  <UiText k={"Request a quote →"} />
                </Link>
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
export default function ComparePage(props: Props) {
  return (
    <main className="mx-auto min-h-[70vh] max-w-7xl px-5 py-12 sm:px-8">
      <h1 className="text-3xl font-semibold text-slate-950">
        <T k="Compare Products" />
      </h1>
      <Link className="mt-4 inline-block text-sm font-semibold text-blue-700" href="/products">
        <UiText k={"← Product catalog"} />
      </Link>
      <Suspense
        fallback={
          <p role="status" className="mt-8">
            <T k="Loading products…" />
          </p>
        }
      >
        <Comparison {...props} />
      </Suspense>
    </main>
  );
}
