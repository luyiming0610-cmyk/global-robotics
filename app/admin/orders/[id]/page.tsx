import { T as FinalUiText } from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import OrderControls from "@/components/admin/OrderControls";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { companyScope } from "@/lib/company-scope";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { readSnapshot, subtotalLabel } from "@/lib/quotation-snapshot";
import { formatQuotationMoney, priceToCents } from "@/lib/quotation-review";
import { formatRfqReference } from "@/lib/rfq-reference";

type Props = { params: Promise<{ id: string }> };
const date = (value: Date) => value.toISOString().slice(0, 19).replace("T", " ") + " UTC";

async function Detail({ params }: Props) {
  const session = await requirePermission("orders.read");
  const showFinancial = hasAdminPermission(session.user.role, "sales.manage");
  const { id } = await params;
  if (!/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647) notFound();
  const order = await prisma.salesOrder
    .findFirst({
      where: {
        id: Number(id),
        revision: { quotation: { inquiry: { company: { is: companyScope(session.user) } } } },
      },
      include: {
        revision: {
          select: {
            id: true,
            snapshot: true,
            quotation: {
              select: {
                inquiry: {
                  select: { id: true, companyId: true, referenceSeq: true, createdAt: true },
                },
                activities: {
                  where: {
                    action: {
                      in: [
                        "ORDER_CONFIRMED",
                        "ORDER_CANCELLED",
                        "ORDER_SHIPPED",
                        "ORDER_DELIVERED",
                      ],
                    },
                  },
                  orderBy: [{ createdAt: "asc" }, { id: "asc" }],
                  select: {
                    id: true,
                    action: true,
                    createdAt: true,
                    details: true,
                    actor: { select: { name: true } },
                  },
                },
              },
            },
          },
        },
      },
    })
    .catch((error) => {
      if (error.code === "P2021") return undefined;
      throw error;
    });
  if (order === undefined)
    return (
      <main className="p-6" role="status">
        <AdminUiText k={"Orders unavailable."} />
      </main>
    );
  if (!order) notFound();
  const { inquiry, activities } = order.revision.quotation;
  const quote = readSnapshot(order.revision.snapshot);
  const quoteUrl =
    "/admin/inquiries/" + inquiry.id + "/quote/buyer-preview?version=" + order.version;
  return (
    <main className="mx-auto max-w-4xl space-y-6 break-words px-5 py-9 text-[#102A43]">
      <Link href="/admin/orders" className="text-blue-700">
        <AdminUiText k={"Orders"} />
      </Link>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
        <h1 className="text-3xl font-bold">SO-{order.id}</h1>
        <strong>{order.status}</strong>
      </header>
      <dl className="grid gap-4 sm:grid-cols-2">
        <div>
          <dt>
            <AdminUiText k={"Customer"} />
          </dt>
          <dd>
            {showFinancial ? (
              <>
                <Link className="text-blue-700" href={"/admin/customers/" + inquiry.companyId}>
                  {quote.companyName}
                </Link>
                <p>
                  {quote.contactName} / {quote.companyCountry}
                </p>
              </>
            ) : (
              quote.companyName
            )}
          </dd>
        </div>
        <div>
          <dt>
            <AdminUiText k={"Customer PO"} />
          </dt>
          <dd>{order.purchaseReference}</dd>
        </div>
        <div>
          <dt>
            <AdminUiText k={"Quotation"} />
          </dt>
          <dd>
            {showFinancial ? (
              <Link className="text-blue-700" href={quoteUrl}>
                {quote.quotationNumber} / V{order.version}
              </Link>
            ) : (
              `${quote.quotationNumber} / V${order.version}`
            )}
          </dd>
        </div>
        <div>
          <dt>
            <AdminUiText k={"Inquiry"} />
          </dt>
          <dd>
            {showFinancial ? (
              <Link className="text-blue-700" href={"/admin/inquiries/" + inquiry.id}>
                {formatRfqReference(inquiry.referenceSeq, inquiry.createdAt)}
              </Link>
            ) : (
              formatRfqReference(inquiry.referenceSeq, inquiry.createdAt)
            )}
          </dd>
        </div>
        {order.shipmentReference && (
          <div>
            <dt>
              <AdminUiText k={"Shipment reference"} />
            </dt>
            <dd>{order.shipmentReference}</dd>
          </div>
        )}
      </dl>
      <section>
        <h2 className="text-xl font-bold">
          <AdminUiText k={"Order items"} />
        </h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                {(showFinancial
                  ? ["Product", "Quantity", "Unit price", "Amount"]
                  : ["Product", "Quantity"]
                ).map((h) => (
                  <th className="p-2" key={h}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {quote.lines.map((line, index) => {
                const cents = priceToCents(line.unitPrice);
                return (
                  <tr key={index} className="border-t">
                    <td className="p-2">
                      {line.modelCode} {line.description}
                    </td>
                    <td className="p-2">{line.quantity}</td>
                    {showFinancial && (
                      <>
                        <td className="p-2">
                          {cents === null ? (
                            <FinalUiText k={"Pending"} />
                          ) : (
                            formatQuotationMoney(cents, quote.currency)
                          )}
                        </td>
                        <td className="p-2">
                          {cents === null ? (
                            <FinalUiText k={"Pending"} />
                          ) : (
                            formatQuotationMoney(cents * BigInt(line.quantity), quote.currency)
                          )}
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {showFinancial && (
          <p className="mt-3 text-right font-bold">
            <AdminUiText k={"Total"} /> {subtotalLabel(quote)}
          </p>
        )}
      </section>
      <OrderControls
        revisionId={order.revision.id}
        status={order.status}
        canCancel={showFinancial}
      />
      <section>
        <h2 className="text-xl font-bold">
          <AdminUiText k={"Status history"} />
        </h2>
        <ol className="mt-3 divide-y">
          {activities.map((a) => (
            <li key={a.id} className="py-2">
              <strong>{a.action.slice(6)}</strong> · {a.actor.name} · {date(a.createdAt)}
              {a.details && <p>{a.details}</p>}
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}

export default function Page(props: Props) {
  return (
    <Suspense
      fallback={
        <p role="status">
          <AdminUiText k={"Loading order…"} />
        </p>
      }
    >
      <Detail {...props} />
    </Suspense>
  );
}
