import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import OrderControls from "@/components/admin/OrderControls";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { readSnapshot, subtotalLabel } from "@/lib/quotation-snapshot";
import { formatQuotationMoney, priceToCents } from "@/lib/quotation-review";
import { formatRfqReference } from "@/lib/rfq-reference";

type Props = { params: Promise<{ id: string }> };
const date = (value: Date) => value.toISOString().slice(0,19).replace("T"," ") + " UTC";

async function Detail({ params }: Props) {
  await requirePermission("sales.manage");
  const { id } = await params;
  if (!/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647) notFound();
  const order = await prisma.salesOrder.findUnique({ where: { id: Number(id) }, include: {
    revision: { select: { id: true, snapshot: true, quotation: { select: {
      inquiry: { select: { id: true, companyId: true, referenceSeq: true, createdAt: true } },
      activities: { where: { action: { in: ["ORDER_CONFIRMED","ORDER_CANCELLED","ORDER_SHIPPED","ORDER_DELIVERED"] } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, action: true, createdAt: true,
          details: true, actor: { select: { name: true } } } },
    } } } },
  } }).catch(error => {
    if (error.code === "P2021") return undefined;
    throw error;
  });
  if (order === undefined) return <main className="p-6" role="status">Orders unavailable.</main>;
  if (!order) notFound();
  const { inquiry, activities } = order.revision.quotation;
  const quote = readSnapshot(order.revision.snapshot);
  const quoteUrl = "/admin/inquiries/" + inquiry.id + "/quote/buyer-preview?version=" + order.version;
  return <main className="mx-auto max-w-4xl space-y-6 break-words px-5 py-9 text-[#102A43]">
    <Link href="/admin/orders" className="text-blue-700">Orders</Link>
    <header className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
      <h1 className="text-3xl font-bold">SO-{order.id}</h1><strong>{order.status}</strong>
    </header>
    <dl className="grid gap-4 sm:grid-cols-2">
      <div><dt>Customer</dt><dd><Link className="text-blue-700" href={"/admin/customers/"+inquiry.companyId}>{quote.companyName}</Link>
        <p>{quote.contactName} · {quote.companyCountry}</p></dd></div>
      <div><dt>Customer PO</dt><dd>{order.purchaseReference}</dd></div>
      <div><dt>Quotation</dt><dd><Link className="text-blue-700" href={quoteUrl}>{quote.quotationNumber} · V{order.version}</Link></dd></div>
      <div><dt>Inquiry</dt><dd><Link className="text-blue-700" href={"/admin/inquiries/"+inquiry.id}>{formatRfqReference(inquiry.referenceSeq,inquiry.createdAt)}</Link></dd></div>
      {order.shipmentReference && <div><dt>Shipment reference</dt><dd>{order.shipmentReference}</dd></div>}
    </dl>
    <section><h2 className="text-xl font-bold">Order items</h2>
      <div className="mt-3 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>
        {["Product","Quantity","Unit price","Amount"].map(h => <th className="p-2" key={h}>{h}</th>)}
      </tr></thead><tbody>{quote.lines.map((line,index) => {
        const cents = priceToCents(line.unitPrice);
        return <tr key={index} className="border-t"><td className="p-2">{line.modelCode} {line.description}</td>
          <td className="p-2">{line.quantity}</td><td className="p-2">{cents === null ? "Pending" : formatQuotationMoney(cents,quote.currency)}</td>
          <td className="p-2">{cents === null ? "Pending" : formatQuotationMoney(cents*BigInt(line.quantity),quote.currency)}</td>
        </tr>;
      })}</tbody></table></div>
      <p className="mt-3 text-right font-bold">Total {subtotalLabel(quote)}</p>
    </section>
    <OrderControls revisionId={order.revision.id} status={order.status} />
    <section><h2 className="text-xl font-bold">Status history</h2>
      <ol className="mt-3 divide-y">{activities.map(a => <li key={a.id} className="py-2">
        <strong>{a.action.slice(6)}</strong> · {a.actor.name} · {date(a.createdAt)}{a.details && <p>{a.details}</p>}
      </li>)}</ol>
    </section>
  </main>;
}

export default function Page(props: Props) {
  return <Suspense fallback={<p role="status">Loading order…</p>}><Detail {...props} /></Suspense>;
}

