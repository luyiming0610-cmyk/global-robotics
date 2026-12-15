"use server";

import { queueNotice } from "@/lib/mail-events";
import { randomBytes } from "node:crypto";
import { consumeBudget, subjectSlot } from "@/lib/request-budget";
import { assertSalesAccess } from "@/lib/sales-access";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import {
  approved,
  digest,
  openQuotation,
  recordEvent,
  validId,
  validToken,
} from "@/lib/quotation-delivery";

export async function issueCustomerLink(revisionId: string) {
  const session = await requirePermission("sales.manage");
  if (!validId(revisionId)) return null;
  const token = randomBytes(32).toString("base64url");
  return prisma.$transaction(async (tx) => {
    await assertSalesAccess(tx, session.user.id, { revisionId });
    const rows = await tx.$queryRaw<{ expiryMs: bigint }[]>`
    INSERT INTO quotation_customer_links ("revisionId", "tokenHash", "expiresAt")
    SELECT r.id, ${digest(token)}, least(now() + interval '7 days',
      (((r.snapshot->>'validUntil')::date + 1)::timestamp AT TIME ZONE 'UTC'))
    FROM quotation_revisions r JOIN quotation_approvals a ON a."revisionId" = r.id
    WHERE r.id = ${revisionId}::uuid AND a.status = 'INTERNAL_APPROVED'
      AND (NOT (r.snapshot ? 'cpqCommercial') OR (EXISTS (SELECT 1 FROM quotations q WHERE q.id=r."quotationId" AND q.status='READY')
        AND NOT EXISTS (SELECT 1 FROM quotation_revisions newer WHERE newer."quotationId"=r."quotationId" AND newer.version>r.version)
        AND NOT EXISTS (SELECT 1 FROM quotation_customer_links old WHERE old."revisionId"=r.id AND old.decision='ACCEPTED')))
      AND (r.snapshot->>'validUntil')::date >= (now() AT TIME ZONE 'UTC')::date
    ON CONFLICT ("revisionId") DO UPDATE SET "tokenHash" = excluded."tokenHash",
      "expiresAt" = excluded."expiresAt", "revokedAt" = NULL, "confirmationHash" = NULL, "deliveredAt" = NULL, "viewedAt" = NULL
    RETURNING (extract(epoch FROM "expiresAt") * 1000)::bigint AS "expiryMs"
  `;
    if (!rows[0]) return null;
    const expiresAt = new Date(Number(rows[0].expiryMs)).toISOString();
    await recordEvent(tx, revisionId, "LINK_ISSUED", session.user.id, expiresAt);
    return { token, expiresAt, generation: digest(token) };
  });
}

export async function revokeCustomerLink(revisionId: string) {
  const session = await requirePermission("sales.manage");
  if (!validId(revisionId)) return;
  await prisma.$transaction(async (tx) => {
    await assertSalesAccess(tx, session.user.id, { revisionId });
    const result = await tx.quotationCustomerLink.updateMany({
      where: { revisionId, revokedAt: null },
      data: { revokedAt: new Date(), confirmationHash: null },
    });
    if (result.count) await recordEvent(tx, revisionId, "REVOKED", session.user.id);
  });
}

export async function readCustomerQuotation(token: string) {
  return openQuotation(token, "VIEW");
}

// Staff attest delivery and independently verify the named buyer via a trusted callback.
// The separate, single-use credential never appears in the quotation URL.
export async function confirmDelivery(revisionId: string, expectedHash: string, attested: boolean) {
  const session = await requirePermission("sales.manage");
  if (
    !validId(revisionId) ||
    attested !== true ||
    typeof expectedHash !== "string" ||
    !/^[a-f0-9]{64}$/.test(expectedHash)
  )
    return null;
  const code = randomBytes(16).toString("hex");
  return prisma.$transaction(async (tx) => {
    await assertSalesAccess(tx, session.user.id, { revisionId });
    const updated = await tx.$executeRaw`
      UPDATE quotation_customer_links l SET "confirmationHash"=${digest(code)}, "deliveredAt"=coalesce(l."deliveredAt", now())
      FROM quotation_approvals a WHERE a."revisionId"=l."revisionId" AND l."revisionId"=${revisionId}::uuid
        AND l."tokenHash"=${expectedHash} AND l.decision IS NULL AND ${approved}
    `;
    if (!updated) return null;
    await recordEvent(
      tx,
      revisionId,
      "DELIVERY_CONFIRMED",
      session.user.id,
      "Buyer verified via independent callback",
    );
    return code;
  });
}

export async function respondToQuotation(
  token: string,
  code: string,
  decision: string,
  reason: string,
) {
  if (
    !validToken(token) ||
    typeof code !== "string" ||
    !/^[a-f0-9]{32}$/.test(code) ||
    !["ACCEPTED", "DECLINED"].includes(decision) ||
    typeof reason !== "string" ||
    reason.length > 1000
  )
    return false;
  // BUYER_FEEDBACK_SERVER_DIAGNOSTICS
  const trace = process.env.GR_BUYER_FEEDBACK_DIAGNOSTICS === "1";
  const startedAt = Date.now();
  let phase = "transaction-start";
  if (trace) console.info("[Buyer feedback] ENTERED");
  try {
    const result = await prisma.$transaction(async (tx) => {
      phase = "request-budget";
      if (!(await consumeBudget(tx, "decision:" + subjectSlot(token), 12, 300))) {
        phase = "commit";
        return false;
      }
      phase = "decision-update";
      const rows = await tx.$queryRaw<{ revisionId: string }[]>`
      UPDATE quotation_customer_links l SET decision=${decision}, "decidedAt"=clock_timestamp(),
        reason=${decision === "DECLINED" ? reason.trim() || null : null}, "confirmationHash"=NULL
      FROM quotation_approvals a WHERE a."revisionId"=l."revisionId" AND ${approved}
        AND l."tokenHash"=${digest(token)} AND l."confirmationHash"=${digest(code)}
        AND l.decision IS NULL RETURNING l."revisionId"
    `;
      if (!rows.length) {
        phase = "commit";
        return false;
      }
      phase = "revision-lookup";
      const revision = await tx.quotationRevision.findUniqueOrThrow({
        where: { id: rows[0].revisionId },
        select: { quotation: { select: { quotationNumber: true } } },
      });
      phase = "mail-outbox";
      await queueNotice(
        tx,
        decision === "ACCEPTED" ? "quote-accepted" : "quote-declined",
        rows[0].revisionId + ":" + digest(token),
        revision.quotation.quotationNumber,
      );
      phase = "audit-event";
      await recordEvent(
        tx,
        rows[0].revisionId,
        decision,
        undefined,
        "Independent confirmation code",
      );
      phase = "commit";
      return true;
    });
    if (trace) console.info("[Buyer feedback] COMPLETED");
    return result;
  } catch (error) {
    const details = error as {
      code?: unknown;
      meta?: {
        code?: unknown;
        driverAdapterError?: {
          cause?: {
            originalCode?: unknown;
          };
        };
      };
    } | null;
    const safeCode = (value: unknown) =>
      typeof value === "string" && /^(?:P[0-9]{4}|[0-9A-Z]{5})$/.test(value) ? value : null;
    const message = error instanceof Error ? error.message : "";
    const category = /transaction already closed|expired transaction/i.test(message)
      ? "transaction-expired"
      : /deadlock/i.test(message)
        ? "deadlock"
        : /timeout|timed out/i.test(message)
          ? "timeout"
          : /unique constraint/i.test(message)
            ? "unique-constraint"
            : /foreign key/i.test(message)
              ? "foreign-key"
              : /connection/i.test(message)
                ? "connection"
                : "other";
    console.error(
      "[Buyer feedback failure]",
      JSON.stringify({
        phase,
        elapsedMs: Date.now() - startedAt,
        prismaCode: safeCode(details?.code),
        databaseCode:
          safeCode(details?.meta?.code) ??
          safeCode(details?.meta?.driverAdapterError?.cause?.originalCode),
        category,
      }),
    );
    throw error;
  }
}
