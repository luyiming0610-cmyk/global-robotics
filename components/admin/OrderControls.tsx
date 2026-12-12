"use client";

import { T as FinalUiText } from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateSalesOrder } from "@/app/admin/inquiries/[id]/order-actions";
import type { OrderStatus } from "@/generated/prisma/enums";

export default function OrderControls({ revisionId, status, canCancel = true }: { revisionId: string; status?: OrderStatus; canCancel?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState("");
  const [reference, setReference] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const field = !status ? "Customer PO number" : status === "CONFIRMED" ? "Shipment reference" : null;
  function submit(operation: string) {
    start(async () => {
      try {
        const ok = await updateSalesOrder(revisionId, operation, reference);
        setMessage(ok ? "" : "Action unavailable. Check the quotation and order status.");
        if (ok) { setReference(""); setCancelling(false); }
        router.refresh();
      } catch { setMessage("Unable to update order."); }
    });
  }
  if (status === "CANCELLED" || status === "DELIVERED") return null;
  return <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={event => {
    event.preventDefault(); submit(!status ? "confirm" : status === "CONFIRMED" ? "ship" : "deliver");
  }}>
    {field && <label>{field}<input required maxLength={120} value={reference} onChange={e => setReference(e.target.value)}
      className="block rounded border p-2" /></label>}
    <button disabled={pending} className="rounded bg-blue-700 px-4 py-2 font-semibold text-white">
      {!status ? <FinalUiText k={"Confirm order"} /> : status === "CONFIRMED" ? <FinalUiText k={"Mark shipped"} /> : <FinalUiText k={"Mark delivered"} />}
    </button>
    {status === "CONFIRMED" && canCancel && <button type="button" disabled={pending} className="p-2 text-red-700"
      onClick={() => cancelling ? submit("cancel") : setCancelling(true)}>{cancelling ? <FinalUiText k={"Confirm cancellation"} /> : <FinalUiText k={"Cancel order"} />}</button>}
    {cancelling && <button type="button" onClick={() => setCancelling(false)}><AdminUiText k={"Keep order"} /></button>}
    {message && <p role="status">{message}</p>}
  </form>;
}

