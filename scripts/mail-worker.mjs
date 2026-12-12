import { utcDatabaseUrl } from "./db-utc.mjs";
import { Pool } from "pg";
import { pathToFileURL } from "node:url";

const subjects = Object.freeze({
  "rfq-receipt": "Enquiry received",
  "rfq-admin": "New enquiry",
  "quote-accepted": "Quotation accepted",
  "quote-declined": "Quotation declined",
  "order-confirmed": "Order confirmed",
  "order-shipped": "Order shipped",
  "order-delivered": "Order delivered",
  "order-cancelled": "Order cancelled",
});
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const EVENT_KEY = /^[A-Za-z0-9:_-]{1,200}$/;
const REFERENCE = /^[\x20-\x7e]{1,160}$/;

function errorCode(error) {
  const message = error instanceof Error ? error.message : "";
  return /^provider-[1-5]\d\d$/.test(message) ? message : "send-error";
}

function messageFor(event, { admin, from }) {
  const subject = subjects[event.kind];
  const recipient = event.recipient ?? admin;
  if (!subject || !EVENT_KEY.test(event.key) || !REFERENCE.test(event.reference) ||
      !EMAIL.test(recipient ?? "") || !EMAIL.test(from ?? "")) return null;
  return {
    from,
    to: [recipient],
    subject: `${subject} - ${event.reference}`,
    text: event.kind === "rfq-receipt"
      ? `Thank you for your enquiry. Your reference is ${event.reference}.`
      : `${subject}. Reference: ${event.reference}.`,
  };
}

export async function sendProvider(key, message, apiKey, signal, fetcher = fetch) {
  const res = await fetcher("https://api.resend.com/emails", { method: "POST", redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]), headers: { Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify(message) });
  if (!res.ok) throw new Error("provider-" + res.status);
  const receipt = await res.json();
  if (!receipt || typeof receipt.id !== "string" || !receipt.id) throw new Error("invalid-provider-receipt");
}

export async function processNext(pool, { live, admin, from, send, signal }) {
  // An expired lease is recoverable. Never retry beyond the provider's 24h idempotency window.
  await pool.query(`UPDATE mail_events SET status='failed', "lastError"='expired'
    WHERE live=$1 AND status IN ('pending','processing') AND "dueAt"<=now()
    AND ("createdAt" < now()-interval '23 hours' OR attempts >= 8)`, [live]);
  const { rows: [event] } = await pool.query(`WITH candidate AS (
    SELECT key FROM mail_events WHERE live=$1 AND status IN ('pending','processing')
    AND "dueAt" <= now() AND "createdAt" >= now()-interval '23 hours' AND attempts < 8
    ORDER BY "dueAt",key LIMIT 1 FOR UPDATE SKIP LOCKED
  ) UPDATE mail_events e SET status='processing', attempts=attempts+1, "dueAt"=now()+interval '1 minute'
    FROM candidate WHERE e.key=candidate.key RETURNING e.*`, [live]);
  if (!event) return false;
  let status = "accepted", failure = null;
  try {
    const message = messageFor(event, { admin, from });
    if (!message) {
      status = "failed";
      failure = "invalid-event";
    } else {
      await send(event.key, message, signal);
    }
  } catch (error) {
    failure = errorCode(error);
    status = event.attempts >= 8 ? "failed" : "pending";
  }
  await pool.query(`UPDATE mail_events SET status=$3, "lastError"=$4,
      "sentAt"=CASE WHEN $3='accepted' THEN now() END,
      recipient=CASE WHEN $3='accepted' THEN NULL ELSE recipient END,
      "dueAt"=now()+make_interval(secs => $5::int)
    WHERE key=$1 AND status='processing' AND attempts=$2`,
    [event.key,event.attempts,status,failure,Math.min(3600, 30 * 2 ** event.attempts)]);
  if (failure) console.error("Mail attempt", status, failure);
  return true;
}

export async function run() {
  const { NODE_ENV, MAIL_NOTIFICATIONS_ENABLED, MAIL_FROM: from, MAIL_ADMIN: admin,
    RESEND_API_KEY: apiKey, DATABASE_URL: connectionString } = process.env;
  if (NODE_ENV !== "production" || MAIL_NOTIFICATIONS_ENABLED !== "true" || !connectionString || !apiKey ||
      ![from,admin].every(v => typeof v === "string" && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v))) {
    throw new Error("Mail worker is not configured");
  }
  const pool = new Pool({ connectionString: utcDatabaseUrl(connectionString), max: 1, connectionTimeoutMillis: 5000 });
  const abort = new AbortController();
  let stopping = false;
  const stop = () => { stopping = true; abort.abort(); };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  try {
    const send = (key, message, signal) => sendProvider(key, message, apiKey, signal ?? abort.signal);
    for (let i=0; i<100 && !stopping && await processNext(pool,{live:true,from,admin,send,signal:abort.signal}); i++) { /* bounded batch */ }
  } finally {
    process.removeListener("SIGTERM", stop);
    process.removeListener("SIGINT", stop);
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch(() => { console.error("Mail worker unavailable"); process.exitCode = 1; });
}
