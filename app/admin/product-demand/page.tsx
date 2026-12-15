import { T as FinalUiText } from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { Suspense } from "react";
import { requirePermission } from "@/lib/require-admin";
import { getProductDemand } from "@/lib/product-demand";
async function Demand() {
  const session = await requirePermission("products.demand");
  const rows = await getProductDemand(session.user);
  return (
    <main className="mx-auto max-w-7xl p-4 sm:p-8">
      <h1 className="text-3xl font-bold">
        <AdminUiText k={"Product Demand"} />
      </h1>
      <p className="mt-2 text-sm text-slate-600">
        <AdminUiText k={"Top 50 product groups"} />
      </p>
      <div className="mt-6 overflow-x-auto rounded-xl border bg-white">
        <table className="w-full min-w-[32rem] text-left text-sm">
          <thead>
            <tr>
              <th className="p-3">
                <AdminUiText k={"Product"} />
              </th>
              <th className="p-3">
                <AdminUiText k={"Model"} />
              </th>
              <th className="p-3">
                <AdminUiText k={"Quantity"} />
              </th>
              <th className="p-3">
                <AdminUiText k={"RFQ lines"} />
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={`${row.productId}:${row.modelSnapshot}:${index}`} className="border-t">
                <td className="p-3">
                  {row.productNameSnapshot ?? <FinalUiText k={"Custom Project"} />}
                </td>
                <td className="p-3">{row.modelSnapshot ?? "?"}</td>
                <td className="p-3">{row._sum.quantity ?? 0}</td>
                <td className="p-3">{row._count._all}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && (
          <p className="p-5 text-sm text-slate-600">
            <AdminUiText k={"No demand in the authorized scope."} />
          </p>
        )}
      </div>
    </main>
  );
}
export default function Page() {
  return (
    <Suspense
      fallback={
        <p role="status">
          <AdminUiText k={"Loading demand?"} />
        </p>
      }
    >
      <Demand />
    </Suspense>
  );
}
