import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import type { Prisma } from "@/generated/prisma/client";

// Fixed subject slots bound storage even when callers vary their identifiers.
export function subjectSlot(subject: string) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("Security configuration unavailable");
  return createHmac("sha256", secret).update(subject).digest("hex").slice(0, 4);
}

// Configure only behind an ingress that overwrites X-Real-IP and blocks direct traffic.
export function clientSlot(request: Request) {
  const address = request.headers.get("x-real-ip") ?? "";
  return process.env.TRUST_PROXY_REAL_IP === "true" && isIP(address)
    ? subjectSlot(address.toLowerCase())
    : "shared";
}

export async function consumeBudget(
  db: Pick<Prisma.TransactionClient, "$executeRaw">,
  bucket: string,
  maximum: number,
  seconds: number,
) {
  const changed = await db.$executeRaw`
    INSERT INTO request_budgets (bucket, hits, expires) VALUES (${bucket}, 1, statement_timestamp() + make_interval(secs => ${seconds}::int))
    ON CONFLICT (bucket) DO UPDATE SET
      hits = CASE WHEN request_budgets.expires <= statement_timestamp() THEN 1 ELSE request_budgets.hits + 1 END,
      expires = CASE WHEN request_budgets.expires <= statement_timestamp() THEN excluded.expires ELSE request_budgets.expires END
    WHERE request_budgets.expires <= statement_timestamp() OR request_budgets.hits < ${maximum}::int
  `;
  return changed === 1;
}
