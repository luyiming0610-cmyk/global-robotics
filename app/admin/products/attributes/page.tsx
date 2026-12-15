import {
  LocalizedOption as FinalUiOption,
  T as FinalUiText,
} from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { Suspense } from "react";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { PRODUCT_CATEGORIES } from "@/types/product";
import { saveDefinition } from "./actions";
import type { ProductAttributeDefinition } from "@/generated/prisma/client";
function Edit({ definition: d }: { definition: ProductAttributeDefinition }) {
  const units = Array.isArray(d.allowedUnits)
    ? d.allowedUnits.filter((v): v is string => typeof v === "string").join(", ")
    : "";
  const options = Array.isArray(d.options)
    ? d.options.filter((v): v is string => typeof v === "string").join(", ")
    : "";
  return (
    <details>
      <summary className="cursor-pointer text-blue-700">
        <AdminUiText k={"Edit"} />
      </summary>
      <form action={saveDefinition} className="mt-3 grid min-w-64 gap-2">
        <input type="hidden" name="id" value={d.id} />
        <label>
          <AdminUiText k={"Category"} />
          <select
            name="category"
            defaultValue={d.category}
            className="block w-full rounded border p-2"
          >
            {PRODUCT_CATEGORIES.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <AdminUiText k={"Key"} />
          <input
            name="key"
            defaultValue={d.key}
            maxLength={40}
            className="block w-full rounded border p-2"
          />
        </label>
        <label>
          <AdminUiText k={"Label"} />
          <input
            name="label"
            defaultValue={d.label}
            maxLength={100}
            className="block w-full rounded border p-2"
          />
        </label>
        <label>
          <AdminUiText k={"Type"} />
          <select name="kind" defaultValue={d.kind} className="block w-full rounded border p-2">
            {["NUMBER", "TEXT", "ENUM", "BOOLEAN"].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <label>
          <AdminUiText k={"Standard unit"} />
          <input
            name="standardUnit"
            defaultValue={d.standardUnit}
            maxLength={12}
            className="block w-full rounded border p-2"
          />
        </label>
        <label>
          <AdminUiText k={"Allowed units"} />
          <input
            name="allowedUnits"
            defaultValue={units}
            maxLength={120}
            className="block w-full rounded border p-2"
          />
        </label>
        <label>
          <AdminUiText k={"Enum options"} />
          <input
            name="options"
            defaultValue={options}
            maxLength={1000}
            className="block w-full rounded border p-2"
          />
        </label>
        <label>
          <input type="checkbox" name="required" value="yes" defaultChecked={d.required} />{" "}
          <AdminUiText k={"Required"} />
        </label>
        <label>
          <input type="checkbox" name="filterable" value="yes" defaultChecked={d.filterable} />{" "}
          <AdminUiText k={"Filterable"} />
        </label>
        <button className="rounded bg-blue-700 p-2 text-white">
          <AdminUiText k={"Save"} />
        </button>
      </form>
    </details>
  );
}
async function Content({ searchParams }: { searchParams: Promise<{ result?: string }> }) {
  await requirePermission("products.manage");
  const q = await searchParams;
  const definitions = await prisma.productAttributeDefinition.findMany({
    orderBy: [{ category: "asc" }, { key: "asc" }],
    take: 101,
  });
  if (definitions.length > 100) throw new Error("Attribute definitions exceed configured limit");
  return (
    <main className="mx-auto max-w-5xl p-5">
      <Link href="/admin/products" className="text-blue-700">
        <AdminUiText k={"Products"} />
      </Link>
      <h1 className="mt-4 text-3xl font-bold">
        <AdminUiText k={"Category Attributes"} />
      </h1>
      {q.result === "invalid" && (
        <p role="alert" className="mt-3 text-red-700">
          <AdminUiText k={"Check the fields and existing values."} />
        </p>
      )}
      {q.result === "saved" && (
        <p role="status" className="mt-3 text-green-700">
          <AdminUiText k={"Saved."} />
        </p>
      )}
      <form
        action={saveDefinition}
        className="mt-6 grid gap-4 rounded border bg-white p-5 sm:grid-cols-2"
      >
        <input type="hidden" name="id" value="" />
        <label>
          <AdminUiText k={"Category"} />
          <select name="category" className="block w-full rounded border p-2">
            {PRODUCT_CATEGORIES.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <AdminUiText k={"Key"} />
          <input
            name="key"
            required
            maxLength={40}
            pattern="[a-z][a-z0-9-]*"
            className="block w-full rounded border p-2"
          />
        </label>
        <label>
          <AdminUiText k={"Label"} />
          <input
            name="label"
            required
            maxLength={100}
            className="block w-full rounded border p-2"
          />
        </label>
        <label>
          <AdminUiText k={"Type"} />
          <select name="kind" className="block w-full rounded border p-2">
            <FinalUiOption value="NUMBER" labelText={"Number"} />
            <FinalUiOption value="TEXT" labelText={"Text"} />
            <FinalUiOption value="ENUM" labelText={"Enum"} />
            <FinalUiOption value="BOOLEAN" labelText={"Boolean"} />
          </select>
        </label>
        <label>
          <AdminUiText k={"Standard unit"} />
          <input name="standardUnit" maxLength={12} className="block w-full rounded border p-2" />
        </label>
        <label>
          <AdminUiText k={"Allowed units"} />
          <input name="allowedUnits" maxLength={120} className="block w-full rounded border p-2" />
        </label>
        <label>
          <AdminUiText k={"Enum options"} />
          <input name="options" maxLength={1000} className="block w-full rounded border p-2" />
        </label>
        <div className="flex gap-4">
          <label>
            <input type="checkbox" name="required" value="yes" /> <AdminUiText k={"Required"} />
          </label>
          <label>
            <input type="checkbox" name="filterable" value="yes" /> <AdminUiText k={"Filterable"} />
          </label>
        </div>
        <button className="rounded bg-blue-700 px-4 py-2 text-white">
          <AdminUiText k={"Create attribute"} />
        </button>
      </form>
      <div className="mt-6 overflow-x-auto">
        <table className="w-full min-w-[36rem] text-left">
          <thead>
            <tr>
              {["Category", "Key", "Label", "Type", "Unit", "Required", "Filterable", "Action"].map(
                (h) => (
                  <th key={h} className="p-2">
                    {h}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {definitions.map((d) => (
              <tr key={d.id} className="border-t">
                <td className="p-2">{d.category}</td>
                <td className="p-2">{d.key}</td>
                <td className="p-2">{d.label}</td>
                <td className="p-2">{d.kind}</td>
                <td className="p-2">{d.standardUnit || "—"}</td>
                <td className="p-2">
                  {d.required ? <FinalUiText k={"Yes"} /> : <FinalUiText k={"No"} />}
                </td>
                <td className="p-2">
                  {d.filterable ? <FinalUiText k={"Yes"} /> : <FinalUiText k={"No"} />}
                </td>
                <td className="p-2">
                  <Edit definition={d} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
export default function Page(props: { searchParams: Promise<{ result?: string }> }) {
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
