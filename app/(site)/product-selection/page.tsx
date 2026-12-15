import {
  T as FinalUiText,
  LocalizedElement as FinalUiElement,
  LocalizedOption as FinalUiOption,
} from "@/components/i18n/LanguageProvider";
import { T as UiText } from "@/components/i18n/LanguageProvider";
import { T } from "@/components/i18n/LanguageProvider";
import { Suspense } from "react";
import Link from "next/link";
import AddToInquiry from "@/components/products/AddToInquiry";
import { prisma } from "@/lib/prisma";
import {
  convertMetricInput,
  SELECTION_METRIC_UNITS,
  selectProduct,
  type SelectionAttribute,
  type SelectionCriteria,
  type SelectionResult,
} from "@/lib/product-selection";
import { normalizeAttributeNumber } from "@/lib/product-attributes";
import { PRODUCT_CATEGORIES } from "@/types/product";

export const metadata = { title: "Product Selection", robots: { index: false, follow: false } };
type Params = {
  payload?: string;
  payloadUnit?: string;
  reach?: string;
  reachUnit?: string;
  repeatability?: string;
  repeatabilityUnit?: string;
  application?: string;
  category?: string | string[];
  [key: string]: string | string[] | undefined;
};
type Props = { searchParams: Promise<Params> };

function first(value?: string | string[]): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function parseCategories(raw?: string | string[]): { valid: string[]; invalid: boolean } {
  const items = (Array.isArray(raw) ? raw : raw ? [raw] : []).map((v) => v.trim()).filter(Boolean);
  const validSlugs = new Set<string>(PRODUCT_CATEGORIES.map((c) => c.slug));
  const invalid = items.some((item) => !validSlugs.has(item));
  return { valid: [...new Set(items.filter((item) => validSlugs.has(item)))], invalid };
}

async function Results({ searchParams }: Props) {
  const params = await searchParams;
  const payloadRaw = first(params.payload).trim();
  const payloadUnit = (first(params.payloadUnit).trim() || "kg").toLowerCase();
  const reachRaw = first(params.reach).trim();
  const reachUnit = (first(params.reachUnit).trim() || "mm").toLowerCase();
  const repeatRaw = first(params.repeatability).trim();
  const repeatUnit = (first(params.repeatabilityUnit).trim() || "mm").toLowerCase();
  const application = first(params.application).trim();

  if (
    (payloadRaw && !convertMetricInput(payloadRaw, payloadUnit, "payloadKg")) ||
    (reachRaw && !convertMetricInput(reachRaw, reachUnit, "reachMm")) ||
    (repeatRaw && !convertMetricInput(repeatRaw, repeatUnit, "repeatabilityMm")) ||
    application.length > 100
  ) {
    return (
      <p role="alert" className="mt-8 text-red-700">
        <UiText k={"Enter valid positive values and supported units."} />
      </p>
    );
  }

  const payloadKg = payloadRaw
    ? convertMetricInput(payloadRaw, payloadUnit, "payloadKg")!
    : undefined;
  const reachMm = reachRaw ? convertMetricInput(reachRaw, reachUnit, "reachMm")! : undefined;
  const repeatabilityMm = repeatRaw
    ? convertMetricInput(repeatRaw, repeatUnit, "repeatabilityMm")!
    : undefined;
  if (
    (payloadKg !== undefined && payloadKg > 1_000_000) ||
    (reachMm !== undefined && reachMm > 10_000_000) ||
    (repeatabilityMm !== undefined && repeatabilityMm > 1_000_000)
  ) {
    return (
      <p role="alert" className="mt-8 text-red-700">
        <UiText k={"Enter valid positive values."} />
      </p>
    );
  }

  const criteria: SelectionCriteria = {
    ...(payloadKg !== undefined ? { payloadKg } : {}),
    ...(reachMm !== undefined ? { reachMm } : {}),
    ...(repeatabilityMm !== undefined ? { repeatabilityMm } : {}),
    ...(application ? { application } : {}),
  };

  const { valid: categories, invalid } = parseCategories(params.category);
  if (invalid)
    return (
      <p role="alert" className="mt-8 text-red-700">
        <UiText k={"Invalid category."} />
      </p>
    );

  const definitions = categories.length
    ? await prisma.productAttributeDefinition.findMany({
        where: { category: { in: categories }, filterable: true },
        orderBy: [{ category: "asc" }, { key: "asc" }],
        take: 40,
      })
    : [];
  const allowed = new Set(
    definitions.flatMap((def) =>
      def.kind === "NUMBER"
        ? [`attr-${def.id}-min`, `attr-${def.id}-max`, `attr-${def.id}-unit`]
        : [`attr-${def.id}`],
    ),
  );
  if (Object.keys(params).some((key) => key.startsWith("attr-") && !allowed.has(key))) {
    return (
      <p role="alert" className="mt-8 text-red-700">
        <UiText k={"Invalid attribute."} />
      </p>
    );
  }

  const selected: SelectionAttribute[] = [];
  for (const def of definitions) {
    if (def.kind === "NUMBER") {
      const rawMin = first(params[`attr-${def.id}-min`]).trim();
      const rawMax = first(params[`attr-${def.id}-max`]).trim();
      const allowedUnits = Array.isArray(def.allowedUnits)
        ? def.allowedUnits.filter((u): u is string => typeof u === "string")
        : [def.standardUnit];
      const unit = first(params[`attr-${def.id}-unit`]).trim() || def.standardUnit;
      const unitsToCheck = allowedUnits.length ? allowedUnits : [def.standardUnit];
      const min = rawMin
        ? normalizeAttributeNumber(rawMin, unit, def.standardUnit, unitsToCheck)
        : null;
      const max = rawMax
        ? normalizeAttributeNumber(rawMax, unit, def.standardUnit, unitsToCheck)
        : null;
      if (
        (rawMin && min === null) ||
        (rawMax && max === null) ||
        (min !== null && max !== null && Number(min) > Number(max))
      ) {
        return (
          <p role="alert" className="mt-8 text-red-700">
            <UiText k={"Invalid attribute range or unit."} />
          </p>
        );
      }
      if (min !== null || max !== null) {
        selected.push({
          id: def.id,
          category: def.category,
          kind: "NUMBER",
          ...(min !== null ? { min: Number(min) } : {}),
          ...(max !== null ? { max: Number(max) } : {}),
        });
      }
    } else {
      const value = first(params[`attr-${def.id}`]).trim();
      if (!value) continue;
      if (
        value.length > 200 ||
        (def.kind === "BOOLEAN" && !["true", "false"].includes(value)) ||
        (def.kind === "ENUM" && (!Array.isArray(def.options) || !def.options.includes(value))) ||
        !["TEXT", "ENUM", "BOOLEAN"].includes(def.kind)
      ) {
        return (
          <p role="alert" className="mt-8 text-red-700">
            <UiText k={"Invalid attribute value."} />
          </p>
        );
      }
      selected.push({
        id: def.id,
        category: def.category,
        kind: def.kind as "TEXT" | "ENUM" | "BOOLEAN",
        value,
      });
    }
  }
  if (selected.length) criteria.attributes = selected;
  if (!Object.keys(criteria).length && !categories.length) return null;
  if (!Object.keys(criteria).length && categories.length && first(params.configure) === "1")
    return null;
  if (!Object.keys(criteria).length) return null;

  let cursor: string | undefined;
  const matches: SelectionResult[] = [];
  let count = 0;
  let scanned = 0;
  do {
    const rows = await prisma.product.findMany({
      where: {
        isPublished: true,
        isDemo: false,
        ...(categories.length ? { category: { in: categories } } : {}),
      },
      select: {
        id: true,
        name: true,
        modelCode: true,
        slug: true,
        category: true,
        specifications: true,
        technicalAttributes: true,
        applications: true,
        metrics: { select: { key: true, value: true } },
        attributes: {
          where: categories.length ? { attribute: { category: { in: categories } } } : undefined,
          select: { attributeId: true, numberValue: true, textValue: true, boolValue: true },
        },
      },
      orderBy: { id: "asc" },
      take: 200,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    for (const row of rows) {
      const result = selectProduct({ ...row, attributeValues: row.attributes }, criteria);
      if (result) {
        count++;
        matches.push(result);
        matches.sort((a, b) => b.score - a.score || a.product.name.localeCompare(b.product.name));
        if (matches.length > 50) matches.pop();
      }
    }
    scanned += rows.length;
    cursor = rows.length === 200 ? rows[rows.length - 1].id : undefined;
  } while (cursor && scanned < 2000);

  return (
    <section aria-live="polite" className="mt-10">
      <h2 className="text-xl font-semibold">
        {cursor ? <FinalUiText k={"At least "} /> : ""}
        {count} <UiText k={"matching products"} />
        {count > 50 ? " · showing top 50" : ""}
      </h2>
      {(payloadUnit !== "kg" || reachUnit !== "mm" || repeatUnit !== "mm") && (
        <p className="mt-2 text-xs text-slate-600">
          <UiText k={"Converted criteria:"} />
          {payloadKg !== undefined ? ` Payload ≥ ${Number(payloadKg.toPrecision(6))} kg` : ""}
          {reachMm !== undefined ? ` · Reach ≥ ${Number(reachMm.toPrecision(6))} mm` : ""}
          {repeatabilityMm !== undefined
            ? ` · Repeatability ≤ ${Number(repeatabilityMm.toPrecision(6))} mm`
            : ""}
        </p>
      )}
      {cursor && (
        <p className="mt-2 text-sm text-amber-800">
          <UiText
            k={"Results cover the first 2,000 catalog products; contact us for a complete search."}
          />
        </p>
      )}
      {matches.length ? (
        <ul className="mt-4 divide-y border-y">
          {matches.map(({ product, reasons }) => (
            <li key={product.id} className="py-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link
                  className="font-semibold text-blue-700 hover:underline"
                  href={`/products/${encodeURIComponent(product.slug)}`}
                >
                  {product.name} · {product.modelCode}
                </Link>
                <span className="rounded bg-slate-100 px-2 py-1 text-xs font-medium text-slate-700">
                  {PRODUCT_CATEGORIES.find((c) => c.slug === product.category)?.label ??
                    product.category}
                </span>
              </div>
              <p className="mt-2 text-sm text-slate-600">{reasons.join(" · ")}</p>
              <div className="mt-2 flex flex-wrap items-center gap-4">
                <AddToInquiry id={product.id} model={product.modelCode} name={product.name} />
                <Link
                  className="inline-block text-sm font-semibold text-blue-700"
                  href={`/rfq?product=${encodeURIComponent(product.modelCode)}&productId=${encodeURIComponent(product.id)}`}
                >
                  <UiText k={"Request a quote →"} />
                </Link>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-slate-600">
          {cursor ? (
            <FinalUiText k={"No matches in searched records."} />
          ) : (
            <FinalUiText k={"No matching products."} />
          )}{" "}
          <Link href="/rfq" className="font-semibold text-blue-700">
            <UiText k={"Request assistance →"} />
          </Link>
        </p>
      )}
    </section>
  );
}

async function SelectionContent(props: Props) {
  const params = await props.searchParams;
  const { valid: categories } = parseCategories(params.category);
  const definitions = categories.length
    ? await prisma.productAttributeDefinition.findMany({
        where: { category: { in: categories }, filterable: true },
        orderBy: [{ category: "asc" }, { key: "asc" }],
        take: 40,
      })
    : [];
  const field =
    "mt-2 block min-w-0 w-full max-w-full rounded-md border border-slate-300 bg-white px-3 py-2";
  const metricField = `${field} flex-1 basis-0`;
  const unitSelect =
    "mt-2 min-w-0 max-w-[40%] shrink-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-sm";

  return (
    <main className="gr-selection mx-auto w-full min-w-0 min-h-[70vh] max-w-7xl px-5 py-16 sm:px-8">
      <h1 className="text-3xl font-semibold">
        <T k="Product Selection" />
      </h1>
      <p className="mt-3 text-sm text-slate-600">
        <T k="Results use recorded specifications and require engineering verification." />
      </p>
      <form method="get" className="mt-8 min-w-0 space-y-6">
        <div className="gr-selection-grid grid min-w-0 gap-6 sm:grid-cols-2 xl:grid-cols-4">
          <div className="min-w-0 text-sm font-medium">
            <label htmlFor="sel-payload">
              <T k="Minimum payload" />
            </label>
            <div className="gr-selection-metric flex min-w-0 gap-2">
              <input
                id="sel-payload"
                className={metricField}
                name="payload"
                type="number"
                min="0.001"
                max="1000000"
                step="any"
                defaultValue={first(params.payload)}
              />
              <FinalUiElement
                as="select"
                i18nFields={["aria-label"]}
                aria-label="Payload unit"
                name="payloadUnit"
                defaultValue={first(params.payloadUnit) || "kg"}
                className={unitSelect}
              >
                {SELECTION_METRIC_UNITS.payloadKg.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </FinalUiElement>
            </div>
          </div>

          <div className="min-w-0 text-sm font-medium">
            <label htmlFor="sel-reach">
              <T k="Minimum reach" />
            </label>
            <div className="gr-selection-metric flex min-w-0 gap-2">
              <input
                id="sel-reach"
                className={metricField}
                name="reach"
                type="number"
                min="0.001"
                max="1000000"
                step="any"
                defaultValue={first(params.reach)}
              />
              <FinalUiElement
                as="select"
                i18nFields={["aria-label"]}
                aria-label="Reach unit"
                name="reachUnit"
                defaultValue={first(params.reachUnit) || "mm"}
                className={unitSelect}
              >
                {SELECTION_METRIC_UNITS.reachMm.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </FinalUiElement>
            </div>
          </div>

          <div className="min-w-0 text-sm font-medium">
            <label htmlFor="sel-repeat">
              <T k="Maximum repeatability" />
            </label>
            <div className="gr-selection-metric flex min-w-0 gap-2">
              <input
                id="sel-repeat"
                className={metricField}
                name="repeatability"
                type="number"
                min="0.001"
                max="1000000"
                step="any"
                defaultValue={first(params.repeatability)}
              />
              <FinalUiElement
                as="select"
                i18nFields={["aria-label"]}
                aria-label="Repeatability unit"
                name="repeatabilityUnit"
                defaultValue={first(params.repeatabilityUnit) || "mm"}
                className={unitSelect}
              >
                {SELECTION_METRIC_UNITS.repeatabilityMm.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </FinalUiElement>
            </div>
          </div>

          <label className="min-w-0 text-sm font-medium">
            <UiText k={"Application"} />
            <input
              className={field}
              name="application"
              maxLength={100}
              defaultValue={first(params.application)}
            />
          </label>
        </div>

        <fieldset className="min-w-0 rounded-md border border-slate-200 bg-white p-6">
          <legend className="px-2 text-sm font-semibold text-slate-900">
            <UiText k={"Categories (optional multi-select)"} />
          </legend>
          <div className="mt-2 flex flex-wrap gap-4">
            {PRODUCT_CATEGORIES.map((item) => (
              <label
                key={item.slug}
                className="inline-flex min-w-0 max-w-full items-center gap-2 text-sm"
              >
                <input
                  type="checkbox"
                  name="category"
                  value={item.slug}
                  defaultChecked={categories.includes(item.slug)}
                />
                <span className="min-w-0 break-words">{item.label}</span>
              </label>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              name="configure"
              value="1"
              className="rounded border border-slate-300 px-4 py-2 text-sm font-semibold hover:bg-slate-50"
            >
              <T k="Load category attributes" />
            </button>
            <Link
              href="/product-selection"
              className="rounded border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <T k="Reset" />
            </Link>
          </div>
        </fieldset>

        {definitions.length > 0 && (
          <div className="grid min-w-0 gap-6 rounded-md border border-slate-200 bg-slate-50 p-6 sm:grid-cols-2 lg:grid-cols-3">
            {definitions.map((def) => {
              const options = Array.isArray(def.options)
                ? def.options.filter((item): item is string => typeof item === "string")
                : [];
              const allowedUnits = Array.isArray(def.allowedUnits)
                ? def.allowedUnits.filter((u): u is string => typeof u === "string")
                : [];
              const catLabel =
                PRODUCT_CATEGORIES.find((c) => c.slug === def.category)?.label ?? def.category;
              return def.kind === "NUMBER" ? (
                <div key={def.id} className="min-w-0 space-y-2 rounded-md border bg-white p-4">
                  <p className="text-xs font-semibold text-blue-700">{catLabel}</p>
                  <label className="block text-sm font-medium">
                    {def.label} <UiText k={"minimum"} />{" "}
                    {def.standardUnit && `(${def.standardUnit})`}
                    <input
                      className={field}
                      type="number"
                      step="0.000001"
                      name={`attr-${def.id}-min`}
                      defaultValue={first(params[`attr-${def.id}-min`])}
                    />
                  </label>
                  <label className="block text-sm font-medium">
                    <UiText k={"Maximum"} />
                    <input
                      className={field}
                      type="number"
                      step="0.000001"
                      name={`attr-${def.id}-max`}
                      defaultValue={first(params[`attr-${def.id}-max`])}
                    />
                  </label>
                  {allowedUnits.length > 1 && (
                    <label className="block text-sm font-medium">
                      <UiText k={"Input unit"} />
                      <select
                        name={`attr-${def.id}-unit`}
                        defaultValue={first(params[`attr-${def.id}-unit`]) || def.standardUnit}
                        className={field}
                      >
                        {allowedUnits.map((u) => (
                          <option key={u} value={u}>
                            {u}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              ) : (
                <label
                  key={def.id}
                  className="block min-w-0 rounded-md border bg-white p-4 text-sm font-medium"
                >
                  <span className="mb-1 block text-xs font-semibold text-blue-700">{catLabel}</span>
                  {def.label}
                  {def.kind === "ENUM" || def.kind === "BOOLEAN" ? (
                    <select
                      className={field}
                      name={`attr-${def.id}`}
                      defaultValue={first(params[`attr-${def.id}`])}
                    >
                      <FinalUiOption value="" labelText={"Any"} />
                      {(def.kind === "BOOLEAN" ? ["true", "false"] : options).map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className={field}
                      name={`attr-${def.id}`}
                      maxLength={200}
                      defaultValue={first(params[`attr-${def.id}`])}
                    />
                  )}
                </label>
              );
            })}
          </div>
        )}

        <button className="gr-button gr-button-primary" data-gr-primary="true">
          <T k="Find products" />
        </button>
      </form>
      <Suspense
        fallback={
          <p role="status" className="mt-8">
            <UiText k={"Loading products…"} />
          </p>
        }
      >
        <Results searchParams={props.searchParams} />
      </Suspense>
    </main>
  );
}

export default function ProductSelection(props: Props) {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen px-5 py-12" role="status">
          <UiText k={"Loading selection…"} />
        </main>
      }
    >
      <SelectionContent {...props} />
    </Suspense>
  );
}
