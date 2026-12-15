import { LocalizedOption as FinalUiOption } from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { saveAttribute } from "../../attributes/actions";
async function Content({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("products.manage");
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  const product = await prisma.product.findUnique({ where: { id }, include: { attributes: true } });
  if (!product) notFound();
  const definitions = await prisma.productAttributeDefinition.findMany({
    where: { category: product.category },
    orderBy: { key: "asc" },
    take: 20,
  });
  return (
    <main className="mx-auto max-w-4xl p-5">
      <Link href="/admin/products" className="text-blue-700">
        <AdminUiText k={"Products"} />
      </Link>
      <h1 className="mt-4 text-3xl font-bold">
        {product.name} <AdminUiText k={"· Attributes"} />
      </h1>
      {product.isPublished || product.isDemo ? (
        <p className="mt-5">
          <AdminUiText k={"Unpublish this formal product before editing."} />
        </p>
      ) : definitions.length === 0 ? (
        <p className="mt-5">
          <AdminUiText k={"No attributes configured."} />
        </p>
      ) : (
        <div className="mt-6 grid gap-4">
          {definitions.map((def) => {
            const saved = product.attributes.find((v) => v.attributeId === def.id);
            const value =
              saved?.numberValue?.toString() ??
              saved?.textValue ??
              (saved?.boolValue == null ? "" : String(saved.boolValue));
            const options = Array.isArray(def.options)
              ? def.options.filter((v): v is string => typeof v === "string")
              : [];
            const units = Array.isArray(def.allowedUnits)
              ? def.allowedUnits.filter((v): v is string => typeof v === "string")
              : [];
            return (
              <form
                action={saveAttribute}
                key={def.id}
                className="flex flex-wrap items-end gap-3 rounded border bg-white p-4"
              >
                <input type="hidden" name="productId" value={id} />
                <input type="hidden" name="attributeId" value={def.id} />
                <label className="grid flex-1 gap-1">
                  {def.label}
                  {def.kind === "BOOLEAN" ? (
                    <select name="value" defaultValue={value} className="rounded border p-2">
                      <FinalUiOption value="" labelText={"Not specified"} />
                      <FinalUiOption value="true" labelText={"Yes"} />
                      <FinalUiOption value="false" labelText={"No"} />
                    </select>
                  ) : def.kind === "ENUM" ? (
                    <select name="value" defaultValue={value} className="rounded border p-2">
                      <FinalUiOption value="" labelText={"Not specified"} />
                      {options.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      name="value"
                      maxLength={200}
                      defaultValue={value}
                      className="rounded border p-2"
                    />
                  )}
                </label>
                {def.kind === "NUMBER" ? (
                  <label className="grid gap-1">
                    <AdminUiText k={"Unit"} />
                    <select
                      name="unit"
                      defaultValue={def.standardUnit}
                      className="rounded border p-2"
                    >
                      {units.map((u) => (
                        <option key={u} value={u}>
                          {u || "None"}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <input type="hidden" name="unit" value="" />
                )}
                <button className="rounded bg-blue-700 px-4 py-2 text-white">
                  <AdminUiText k={"Save"} />
                </button>
              </form>
            );
          })}
        </div>
      )}
    </main>
  );
}
export default function Page(props: { params: Promise<{ id: string }> }) {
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
