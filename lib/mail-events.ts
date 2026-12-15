import type { Prisma } from "@/generated/prisma/client";

export const MAIL_EVENT_KINDS = [
  "rfq-receipt",
  "rfq-admin",
  "quote-accepted",
  "quote-declined",
  "order-confirmed",
  "order-shipped",
  "order-delivered",
  "order-cancelled",
] as const;

export type MailEventKind = (typeof MAIL_EVENT_KINDS)[number];

export function queueNotice(
  tx: Prisma.TransactionClient,
  kind: MailEventKind,
  id: string,
  reference: string,
  recipient?: string,
) {
  const key = `${kind}:${id}`;
  return tx.mailEvent.upsert({
    where: { key },
    create: {
      key,
      kind,
      reference,
      recipient,
      live:
        process.env.NODE_ENV === "production" && process.env.MAIL_NOTIFICATIONS_ENABLED === "true",
    },
    update: {},
  });
}
