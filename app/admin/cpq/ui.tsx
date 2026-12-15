import { Label } from "@/components/i18n/LanguageProvider";
import type { ReactNode } from "react";
import Link from "next/link";
import { saveCpq } from "./actions";
import type { CpqSection } from "@/lib/cpq-authoring";
export const labels: Record<CpqSection, string> = {
  configurations: "Product configurations",
  rules: "Compatibility rules",
  "price-books": "Price books & tiers",
  "customer-agreements": "Customer agreements",
  "pricing-policies": "Pricing policies",
  preview: "Pricing simulator",
  audit: "Change history",
};
export const box = "space-y-4 gr-card p-4";
export const input = "mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2 text-sm";
export const button =
  "rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800";
export function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto max-w-7xl space-y-5 p-4 text-slate-900 sm:p-8">
      <header>
        <Link href="/admin" className="text-sm text-blue-700">
          <Label value="Operations dashboard" />
        </Link>
        <h1 className="mt-2 text-3xl font-bold">
          <Label value={title} />
        </h1>
      </header>
      <nav aria-label="CPQ navigation" className="flex flex-wrap gap-2">
        <Link href="/admin/cpq" className="rounded border bg-white px-3 py-2 text-sm">
          <Label value="CPQ overview" />
        </Link>
        {Object.entries(labels).map(([key, label]) => (
          <Link
            key={key}
            className="rounded border bg-white px-3 py-2 text-sm text-blue-700"
            href={`/admin/cpq/${key}`}
          >
            <Label value={label} />
          </Link>
        ))}
      </nav>
      {children}
    </main>
  );
}
export function TextField({
  name,
  label,
  value = "",
  type = "text",
  required = true,
}: {
  name: string;
  label: string;
  value?: string | number;
  type?: string;
  required?: boolean;
}) {
  return (
    <label className="block text-sm font-medium">
      <Label value={label} />
      <input name={name} type={type} defaultValue={value} required={required} className={input} />
    </label>
  );
}
export function Lines({
  name,
  label,
  value = "",
  help,
}: {
  name: string;
  label: string;
  value?: string;
  help: string;
}) {
  return (
    <label className="block text-sm font-medium">
      <Label value={label} />
      <span className="block text-sm font-normal text-slate-600">
        <Label value={help} />
      </span>
      <textarea
        name={name}
        defaultValue={value}
        rows={5}
        maxLength={30000}
        className={`${input} font-mono`}
      />
    </label>
  );
}
export function Form({
  section,
  operation,
  children,
  submit = "Save draft",
}: {
  section: CpqSection;
  operation: string;
  children: ReactNode;
  submit?: string;
}) {
  return (
    <form action={saveCpq} className={box}>
      <input type="hidden" name="section" value={section} />
      <input type="hidden" name="operation" value={operation} />
      {children}
      <button data-gr-primary={operation.endsWith(".create")} className={button}>
        <Label value={submit} />
      </button>
    </form>
  );
}
export function StatusControls({
  section,
  entity,
  id,
  status,
}: {
  section: CpqSection;
  entity: string;
  id: string;
  status: string;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {(status === "DRAFT" ? ["activate", "retire"] : status === "ACTIVE" ? ["retire"] : []).map(
        (action) => (
          <form key={action} action={saveCpq}>
            <input type="hidden" name="section" value={section} />
            <input type="hidden" name="operation" value={`${entity}.${action}`} />
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="expectedStatus" value={status} />
            <button
              data-gr-danger={action === "retire"}
              className="rounded border px-3 py-1.5 text-sm font-semibold text-blue-700"
            >
              <Label value={action === "activate" ? "Activate" : "Retire"} />
            </button>
          </form>
        ),
      )}
    </div>
  );
}
export function PolicyFields({
  value,
}: {
  value?: {
    productDiscountBps: number;
    taxBps: number;
    shippingFlat: { toString(): string };
    shippingPerUnit: { toString(): string };
    shippingTaxable: boolean;
  };
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <TextField
        name="productDiscountBps"
        label="Discount (basis points; 100 = 1%)"
        value={value?.productDiscountBps ?? 0}
        type="number"
      />
      <TextField
        name="taxBps"
        label="Tax (basis points)"
        value={value?.taxBps ?? 0}
        type="number"
      />
      <TextField
        name="shippingFlat"
        label="Flat shipping amount"
        value={value?.shippingFlat.toString() ?? "0.00"}
      />
      <TextField
        name="shippingPerUnit"
        label="Shipping per product"
        value={value?.shippingPerUnit.toString() ?? "0.00"}
      />
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="shippingTaxable"
          value="yes"
          defaultChecked={value?.shippingTaxable ?? false}
        />{" "}
        <Label value="Shipping is taxable" />
      </label>
    </div>
  );
}
export function WindowFields() {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <TextField name="effectiveFrom" label="Effective from (UTC ISO 8601)" />
      <TextField name="effectiveUntil" label="Effective until (UTC, optional)" required={false} />
    </div>
  );
}
