import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/require-admin";
import { prisma } from "@/lib/prisma";
import { configurationEditToken } from "@/lib/cpq-admin";
import { sections, type CpqSection } from "@/lib/cpq-authoring";
import type { CpqDefinition } from "@/lib/cpq-configuration";
import CpqPreview from "@/components/admin/CpqPreview";
import {
  Frame,
  labels,
  box,
  input,
  Form,
  TextField,
  Lines,
  StatusControls,
  PolicyFields,
  WindowFields,
} from "../ui";
export const metadata = { title: "CPQ management", robots: { index: false, follow: false } };
function DefinitionFields({ def }: { def?: CpqDefinition }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          name="minQuantity"
          type="number"
          label="Minimum order quantity"
          value={def?.minQuantity ?? 1}
        />
        <TextField
          name="maxQuantity"
          type="number"
          label="Maximum order quantity"
          value={def?.maxQuantity ?? 1000000}
        />
      </div>
      <Lines
        name="groups"
        label="Option groups"
        help="One per line: key | label | minimum selections | maximum selections"
        value={def?.groups
          .map((g) => [g.key, g.label, g.minSelections, g.maxSelections].join(" | "))
          .join("\n")}
      />
      <Lines
        name="options"
        label="Options"
        help="One per line: option key | group key | label | minimum units | maximum units"
        value={def?.options
          .map((o) => [o.key, o.groupKey, o.label, o.minUnits, o.maxUnits].join(" | "))
          .join("\n")}
      />
      <Lines
        name="rules"
        label="Compatibility rules"
        help="One per line: REQUIRES or EXCLUDES | source option | target option"
        value={def?.rules.map((r) => [r.kind, r.sourceKey, r.targetKey].join(" | ")).join("\n")}
      />
    </>
  );
}
async function Content({
  params,
  searchParams,
}: {
  params: Promise<{ section: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  await requireAdmin();
  const { section: raw } = await params;
  if (!sections.includes(raw as CpqSection)) notFound();
  const section = raw as CpqSection;
  const { notice } = await searchParams;
  let content;
  const unavailable = () => (
    <Frame title={labels[section]}>
      <p role="alert">CPQ data is unavailable.</p>
    </Frame>
  );
  if (section === "configurations" || section === "rules") {
    const rows = await Promise.all([
      prisma.product.findMany({
        where: { isDemo: false },
        orderBy: { name: "asc" },
        take: 200,
        select: { id: true, modelCode: true, name: true },
      }),
      prisma.productConfiguration.findMany({
        orderBy: { createdAt: "desc" },
        take: 100,
        include: {
          groups: true,
          options: true,
          rules: true,
          product: { select: { name: true, modelCode: true } },
          _count: { select: { priceBooks: true } },
        },
      }),
    ]).catch(() => null);
    if (rows === null) return unavailable();
    const [products, configs] = rows;
    content = (
      <>
        {section === "configurations" && (
          <Form section={section} operation="configuration.create">
            <h2 className="font-bold">New configuration version</h2>
            <label>
              Product
              <select name="productId" className={input} required>
                {products.map((p) => (
                  <option value={p.id} key={p.id}>
                    {p.modelCode} · {p.name}
                  </option>
                ))}
              </select>
            </label>
            <DefinitionFields />
          </Form>
        )}
        {configs.map((c) => {
          const { product, _count, ...editable } = c;
          return (
            <article key={c.id} className={box}>
              <div className="flex flex-wrap justify-between gap-2">
                <h2 className="font-bold">
                  {product.modelCode} · {product.name} · V{c.version}
                </h2>
                <span>{c.status}</span>
              </div>
              <p className="text-sm">
                {c.groups.length} groups · {c.options.length} options · {c.rules.length} rules
              </p>
              {section === "rules" && (
                <ul className="text-sm">
                  {c.rules.map((r) => (
                    <li key={r.id}>
                      {r.sourceKey} {r.kind} {r.targetKey}
                    </li>
                  ))}
                </ul>
              )}
              {c.status === "DRAFT" && _count.priceBooks === 0 && (
                <details>
                  <summary className="cursor-pointer font-semibold text-blue-700">
                    Edit draft configuration and rules
                  </summary>
                  <Form section={section} operation="configuration.edit" submit="Save changes">
                    <input type="hidden" name="id" value={c.id} />
                    <input
                      type="hidden"
                      name="expectedHash"
                      value={configurationEditToken(editable)}
                    />
                    <DefinitionFields def={c} />
                  </Form>
                </details>
              )}
              <StatusControls
                section={section}
                entity="configuration"
                id={c.id}
                status={c.status}
              />
            </article>
          );
        })}
      </>
    );
  } else if (section === "price-books" || section === "pricing-policies") {
    const rows = await Promise.all([
      prisma.productConfiguration.findMany({
        where: { status: { not: "RETIRED" } },
        take: 200,
        orderBy: { createdAt: "desc" },
        include: {
          product: { select: { modelCode: true } },
          options: { select: { key: true, label: true } },
        },
      }),
      prisma.priceBook.findMany({
        take: 100,
        orderBy: { createdAt: "desc" },
        include: {
          configuration: { include: { product: { select: { modelCode: true } } } },
          policy: true,
          optionPrices: true,
          tiers: true,
        },
      }),
    ]).catch(() => null);
    if (rows === null) return unavailable();
    const [configs, books] = rows;
    content = (
      <>
        {section === "price-books" && (
          <Form section={section} operation="book.create">
            <h2 className="font-bold">New price book version</h2>
            <label>
              Configuration
              <select name="configurationId" required className={input}>
                {configs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.product.modelCode} · V{c.version}
                  </option>
                ))}
              </select>
            </label>
            <details>
              <summary>Configuration option keys</summary>
              {configs.map((c) => (
                <p className="text-sm" key={c.id}>
                  {c.product.modelCode} V{c.version}: {c.options.map((o) => o.key).join(", ")}
                </p>
              ))}
            </details>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                Currency
                <select name="currency" className={input}>
                  {["USD", "EUR", "GBP", "CNY"].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <TextField name="basePrice" label="Base unit price" />
            </div>
            <label className="flex gap-2 text-sm">
              <input type="checkbox" name="isPublic" value="yes" />
              Publish indicative totals to customers (never agreement prices)
            </label>
            <WindowFields />
            <Lines
              name="optionPrices"
              label="Option prices"
              help="Every option must have a price: key | unit price (0.00 for free)"
            />
            <Lines
              name="tiers"
              label="Quantity tiers"
              help="One per line: minimum quantity | base unit price"
            />
            <PolicyFields />
          </Form>
        )}
        {books.map((b) => (
          <article key={b.id} className={box}>
            <h2 className="font-bold">
              {b.configuration.product.modelCode} · {b.currency} · V{b.version} · {b.status}
            </h2>
            <p className="text-sm">
              Base {b.basePrice.toFixed(2)} ·{" "}
              {b.isPublic ? "Public indicative totals" : "Inquiry only"} ·{" "}
              {b.effectiveFrom.toISOString()} – {b.effectiveUntil?.toISOString() ?? "Open ended"}
            </p>
            {section === "price-books" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <h3 className="font-semibold">Options</h3>
                  {b.optionPrices.map((p) => (
                    <p className="text-sm" key={p.optionKey}>
                      {p.optionKey}: {p.unitPrice.toFixed(2)}
                    </p>
                  ))}
                </div>
                <div>
                  <h3 className="font-semibold">Tiers</h3>
                  {b.tiers.map((t) => (
                    <p className="text-sm" key={t.minQuantity}>
                      {t.minQuantity}+: {t.unitPrice.toFixed(2)}
                    </p>
                  ))}
                </div>
              </div>
            )}
            {b.policy && (
              <p className="text-sm">
                Discount {b.policy.productDiscountBps} bps · Tax {b.policy.taxBps} bps · Shipping{" "}
                {b.policy.shippingFlat.toFixed(2)} + {b.policy.shippingPerUnit.toFixed(2)}/unit
              </p>
            )}
            {section === "pricing-policies" && b.status === "DRAFT" && b.policy && (
              <Form section={section} operation="policy.edit" submit="Save policy">
                <input type="hidden" name="bookId" value={b.id} />
                <input type="hidden" name="expectedHash" value={configurationEditToken(b.policy)} />
                <PolicyFields value={b.policy} />
              </Form>
            )}
            <StatusControls section={section} entity="book" id={b.id} status={b.status} />
          </article>
        ))}
      </>
    );
  } else if (section === "customer-agreements") {
    const rows = await Promise.all([
      prisma.priceBook.findMany({
        where: { status: { not: "RETIRED" } },
        take: 200,
        include: { configuration: { include: { product: { select: { modelCode: true } } } } },
      }),
      prisma.company.findMany({
        take: 200,
        orderBy: { name: "asc" },
        select: { id: true, name: true, country: true },
      }),
      prisma.customerAgreement.findMany({
        take: 100,
        orderBy: { createdAt: "desc" },
        include: {
          company: { select: { name: true } },
          book: {
            include: { configuration: { include: { product: { select: { modelCode: true } } } } },
          },
        },
      }),
    ]).catch(() => null);
    if (rows === null) return unavailable();
    const [books, companies, agreements] = rows;
    content = (
      <>
        <Form section={section} operation="agreement.create">
          <h2 className="font-bold">New customer agreement</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              Price book
              <select className={input} name="bookId" required>
                {books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.configuration.product.modelCode} {b.currency} V{b.version}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Customer
              <select name="companyId" required className={input}>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {c.country}
                  </option>
                ))}
              </select>
            </label>
            <TextField name="basePrice" label="Fixed base price (optional)" required={false} />
            <TextField
              name="discountBps"
              label="Discount override, basis points (optional)"
              required={false}
            />
          </div>
          <WindowFields />
        </Form>
        {agreements.map((a) => (
          <article className={box} key={a.id}>
            <h2 className="font-bold">
              {a.company.name} · {a.book.configuration.product.modelCode} · {a.book.currency} · V
              {a.version} · {a.status}
            </h2>
            <p>
              Fixed price: {a.basePrice?.toFixed(2) ?? "Use price book"} · Discount:{" "}
              {a.discountBps ?? "Use policy"}
            </p>
            <p className="text-sm">
              {a.effectiveFrom.toISOString()} – {a.effectiveUntil?.toISOString() ?? "Open ended"}
            </p>
            <StatusControls section={section} entity="agreement" id={a.id} status={a.status} />
          </article>
        ))}
      </>
    );
  } else if (section === "preview") {
    const rows = await Promise.all([
      prisma.product.findMany({
        where: {
          isPublished: true,
          isDemo: false,
          cpqConfigurations: { some: { status: "ACTIVE" } },
        },
        take: 200,
        orderBy: { name: "asc" },
        select: { id: true, name: true, modelCode: true },
      }),
      prisma.company.findMany({
        take: 200,
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      }),
    ]).catch(() => null);
    if (rows === null) return unavailable();
    const [products, companies] = rows;
    content = <CpqPreview products={products} companies={companies} />;
  } else {
    const audits = await prisma.cpqAdminAudit
      .findMany({ orderBy: { createdAt: "desc" }, take: 100 })
      .catch(() => null);
    if (audits === null) return unavailable();
    content = (
      <section className={box}>
        {audits.length === 0 && <p>No CPQ changes recorded.</p>}
        {audits.map((a) => (
          <details key={a.id} className="border-b pb-3">
            <summary className="cursor-pointer text-sm">
              {a.createdAt.toISOString()} · {a.operation} · {a.actorId}
            </summary>
            <div className="grid gap-3 sm:grid-cols-2">
              <pre className="overflow-auto whitespace-pre-wrap break-all text-xs">
                {JSON.stringify(a.beforeJson, null, 2)}
              </pre>
              <pre className="overflow-auto whitespace-pre-wrap break-all text-xs">
                {JSON.stringify(a.afterJson, null, 2)}
              </pre>
            </div>
          </details>
        ))}
      </section>
    );
  }
  return (
    <Frame title={labels[section]}>
      {notice && (
        <p
          role={notice === "saved" ? "status" : "alert"}
          className="rounded border bg-white p-3 text-sm"
        >
          {notice === "saved"
            ? "Changes saved."
            : "Unable to save changes. Check the current status, required fields and compatibility rules."}
        </p>
      )}
      {content}
    </Frame>
  );
}
export default function Page(props: {
  params: Promise<{ section: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <p role="status" className="p-6">
          Loading CPQ…
        </p>
      }
    >
      <Content {...props} />
    </Suspense>
  );
}
