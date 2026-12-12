import { T as FinalUiText } from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { companyScope } from "@/lib/company-scope";
import { prisma } from "@/lib/prisma";
import OrderControls from "./OrderControls";
import { getSubtotal, readSnapshot, subtotalLabel } from "@/lib/quotation-snapshot";
import { requirePermission } from "@/lib/require-admin";

const date = (value: Date) => value.toISOString().replace("T", " ").slice(0, 16) + " UTC";

export default async function QuotationDeliveryHistory({ inquiryId }: { inquiryId: string }) {
  const session=await requirePermission("sales.manage");
  let rows;
  try {
    rows = await prisma.quotationCustomerLink.findMany({
      where: { revision: { quotation: { inquiryId, inquiry:{company:{is:companyScope(session.user)}} } } },
      select: { deliveredAt: true, viewedAt: true, reason: true, decision: true, decidedAt: true,
        expiresAt: true, revokedAt: true, revision: { select: { id: true, version: true, snapshot: true, approval: { select: { status: true } } } },
        events: { orderBy: { id: "desc" }, select: { id: true, action: true, createdAt: true, actorId: true, detail: true } } },
      orderBy: { revision: { version: "desc" } },
    });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && ["P2021","P2022"].includes(String(error.code))) return null;
    throw error;
  }
  if (!rows.length) return null;
  // Keep the existing delivery history available until the sales order migration is deployed.
  const order = await prisma.salesOrder.findFirst({ where: { revision: { quotation: { inquiryId, inquiry:{company:{is:companyScope(session.user)}} } } } })
    .catch(error => {
      if (error.code !== "P2021") throw error;
      return undefined;
    });
  return <section className="my-6 space-y-4 rounded-xl border border-slate-200 bg-white p-5">
    <h2 className="text-xl font-bold"><AdminUiText k={"Quotation delivery"} /></h2>
    {rows.map(row => {
      const snapshot = readSnapshot(row.revision.snapshot);
      const currentOrder = order?.version === row.revision.version ? order : null;
      const eligible = order === null && row.decision === "ACCEPTED" && !row.revokedAt &&
        row.revision.approval?.status === "INTERNAL_APPROVED" && snapshot.validUntil >= new Date().toISOString().slice(0,10) &&
        getSubtotal(snapshot) !== null;
      return <article key={row.revision.version} className="space-y-1 border-t pt-3 text-sm">
      <h3 className="font-bold">V{row.revision.version} · {row.revokedAt ? <FinalUiText k={"Revoked"} /> :
        row.expiresAt <= new Date() ? <FinalUiText k={"Expired"} /> : row.revision.approval?.status !== "INTERNAL_APPROVED" ? <FinalUiText k={"Approval inactive"} /> : <FinalUiText k={"Active link"} />}</h3>
      <p>{row.deliveredAt ? <><FinalUiText k={"Delivery confirmed "} />{String(date(row.deliveredAt))}</> : <FinalUiText k={"Delivery unconfirmed"} />} · {row.viewedAt ? <><FinalUiText k={"Link viewed "} />{String(date(row.viewedAt))}</> : <FinalUiText k={"No recorded view"} />}</p>
      {row.decidedAt && <p>{row.decision} · {date(row.decidedAt)} {row.reason && "· " + row.reason}</p>}
      <details><summary className="cursor-pointer text-blue-700"><AdminUiText k={"Activity history"} /></summary>
        <ul>{row.events.map(event => <li key={event.id} className="mt-2 break-words">{date(event.createdAt)} · {event.action.replaceAll("_"," ")}
          {event.actorId && " · Staff " + event.actorId}{event.detail && " · " + event.detail}</li>)}</ul>
      </details>
      {(eligible || currentOrder) && <div className="mt-4 border-t pt-3">
        <h4 className="font-semibold">{currentOrder ? "SO-" + currentOrder.id + " · " + currentOrder.status : <FinalUiText k={"Sales order"} />}</h4>
        <p>{snapshot.companyName} · {snapshot.quotationNumber} V{row.revision.version} · {subtotalLabel(snapshot)}</p>
        {currentOrder && <p>PO {currentOrder.purchaseReference} · {date(currentOrder.createdAt)}</p>}
        {currentOrder?.shippedAt && <p><AdminUiText k={"Shipped"} />{" "}{date(currentOrder.shippedAt)} · {currentOrder.shipmentReference}</p>}
        {currentOrder?.deliveredAt && <p><AdminUiText k={"Delivered"} />{" "}{date(currentOrder.deliveredAt)}</p>}
        <OrderControls revisionId={row.revision.id} status={currentOrder?.status} />
      </div>}
    </article>; })}
  </section>;
}

