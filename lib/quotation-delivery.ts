import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { readSnapshot, subtotalLabel } from "./quotation-snapshot";
import { formatQuotationMoney, priceToCents } from "./quotation-review";

export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export const validId = (id: unknown): id is string =>
  typeof id === "string" && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id);
export const validToken = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
export const approved = Prisma.sql`a.status = 'INTERNAL_APPROVED' AND l."revokedAt" IS NULL AND l."expiresAt" > clock_timestamp()`;
export function recordEvent(
  tx: Prisma.TransactionClient,
  revisionId: string,
  action: string,
  actorId?: string,
  detail?: string,
) {
  return tx.quotationDeliveryEvent.create({ data: { revisionId, action, actorId, detail } });
}

export async function openQuotation(token: string, purpose: "VIEW" | "PDF" | "PDF_RENDER") {
  if (!validToken(token)) return null;
  return prisma.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<
      {
        revisionId: string;
        snapshot: unknown;
        version: number;
        decision: string | null;
        reason: string | null;
        needsConfirmation: boolean;
        viewed: boolean;
      }[]
    >`
      SELECT l."revisionId", r.snapshot, r.version, l.decision, l.reason,
        l."confirmationHash" IS NOT NULL AS "needsConfirmation", l."viewedAt" IS NOT NULL AS viewed
      FROM quotation_customer_links l JOIN quotation_revisions r ON r.id=l."revisionId"
      JOIN quotation_approvals a ON a."revisionId"=r.id
      WHERE l."tokenHash"=${digest(token)} AND ${approved} FOR UPDATE OF l FOR SHARE OF a
    `;
    if (!row) return null;
    if (purpose === "VIEW" && !row.viewed) {
      await tx.quotationCustomerLink.update({
        where: { revisionId: row.revisionId },
        data: { viewedAt: new Date() },
      });
      await recordEvent(tx, row.revisionId, "FIRST_VIEW");
    }
    if (purpose === "PDF") await recordEvent(tx, row.revisionId, "PDF_DOWNLOAD");
    const snapshot = readSnapshot(row.snapshot);
    return {
      ...snapshot,
      lines: snapshot.lines.map((line) => {
        const unit = priceToCents(line.unitPrice);
        return {
          ...line,
          amount:
            unit === null
              ? "—"
              : formatQuotationMoney(unit * BigInt(line.quantity), snapshot.currency),
        };
      }),
      version: row.version,
      subtotal: subtotalLabel(snapshot),
      decision: row.decision,
      reason: row.reason,
      canRespond: row.needsConfirmation && !row.decision,
    };
  });
}
