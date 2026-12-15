"use server";

import { queueNotice } from "@/lib/mail-events";
import { assertSalesAccess } from "@/lib/sales-access";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { validId } from "@/lib/quotation-delivery";
import { getSubtotal, readSnapshot } from "@/lib/quotation-snapshot";

export async function updateSalesOrder(revisionId: string, operation: string, reference: string) {
  const permission =
    operation === "ship" || operation === "deliver" ? "orders.fulfill" : "sales.manage";
  const session = await requirePermission(permission);
  if (
    !validId(revisionId) ||
    typeof reference !== "string" ||
    reference.length > 120 ||
    !["confirm", "ship", "deliver", "cancel"].includes(operation)
  )
    return false;
  const value = reference.trim();
  if ((operation === "confirm" || operation === "ship") && !value) return false;
  return prisma.$transaction(async (tx) => {
    await assertSalesAccess(tx, session.user.id, { revisionId }, undefined, permission);
    if (operation === "confirm") {
      const [revision] = await tx.$queryRaw<
        { quotationId: string; version: number; snapshot: unknown }[]
      >`
        SELECT r."quotationId", r.version, r.snapshot FROM quotation_revisions r
        JOIN quotation_approvals a ON a."revisionId"=r.id
        JOIN quotation_customer_links l ON l."revisionId"=r.id
        WHERE r.id=${revisionId}::uuid AND a.status='INTERNAL_APPROVED'
          AND l.decision='ACCEPTED' AND l."revokedAt" IS NULL
          AND (r.snapshot->>'validUntil')::date >= (now() AT TIME ZONE 'UTC')::date
        FOR SHARE OF r, a, l`;
      if (!revision || getSubtotal(readSnapshot(revision.snapshot)) === null) return false;
      const created = await tx.salesOrder.createMany({
        data: {
          quotationId: revision.quotationId,
          version: revision.version,
          purchaseReference: value,
        },
        skipDuplicates: true,
      });
      if (!created.count) return false;
      await tx.quotationActivity.create({
        data: {
          quotationId: revision.quotationId,
          actorId: session.user.id,
          action: "ORDER_CONFIRMED",
          details: "V" + revision.version + " · PO " + value,
        },
      });
      const order = await tx.salesOrder.findUniqueOrThrow({
        where: { quotationId: revision.quotationId },
        select: { id: true },
      });
      await queueNotice(tx, "order-confirmed", String(order.id), "SO-" + order.id);
      return true;
    }
    const next =
      operation === "ship" ? "SHIPPED" : operation === "deliver" ? "DELIVERED" : "CANCELLED";
    const orders = await tx.salesOrder.updateManyAndReturn({
      where: {
        revision: { id: revisionId },
        status: operation === "deliver" ? "SHIPPED" : "CONFIRMED",
      },
      data: {
        status: next,
        ...(operation === "ship"
          ? { shippedAt: new Date(), shipmentReference: value }
          : operation === "deliver"
            ? { deliveredAt: new Date() }
            : {}),
      },
      select: { id: true, quotationId: true },
    });
    if (!orders.length) return false;
    await tx.quotationActivity.create({
      data: {
        quotationId: orders[0].quotationId,
        actorId: session.user.id,
        action: "ORDER_" + next,
        details: "SO-" + orders[0].id + (operation === "ship" ? " · " + value : ""),
      },
    });
    await queueNotice(
      tx,
      operation === "ship"
        ? "order-shipped"
        : operation === "deliver"
          ? "order-delivered"
          : "order-cancelled",
      String(orders[0].id),
      "SO-" + orders[0].id,
    );
    return true;
  });
}
