import { createHash } from "node:crypto";
import { collectOperationalChecks, isValidAlertWebhookUrl } from "./ops-monitor.mjs";

export function schedulerInteger(raw, fallback, min, max) {
  const value = raw === undefined || raw === "" ? fallback : Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new Error("Invalid scheduler configuration");
  return value;
}

// Every write uses the existing row-lock, lease and pre-commit guard.
// Repeated deletion of an already absent row is a no-op; no receipt table needed.
const cleanupStatements = Object.freeze({
  events: `WITH candidate AS (SELECT id FROM traffic_events WHERE "createdAt" < $1 ORDER BY "createdAt",id LIMIT $2 FOR UPDATE SKIP LOCKED)
    DELETE FROM traffic_events e USING candidate c WHERE e.id=c.id`,
  jobs: `WITH candidate AS (SELECT "inquiryId" FROM traffic_attribution_jobs WHERE "createdAt" < $1 AND (status <> 'PROCESSING' OR "leaseUntil" IS NULL OR "leaseUntil" <= clock_timestamp()) ORDER BY "createdAt","inquiryId" LIMIT $2 FOR UPDATE SKIP LOCKED),
    old AS (DELETE FROM traffic_attribution_jobs j USING candidate c WHERE j."inquiryId"=c."inquiryId" RETURNING j."inquiryId",j.status),
    changed AS (UPDATE inquiries i SET "attributionStatus"='FAILED' FROM old WHERE i.id=old."inquiryId" AND old.status IN ('PENDING','PROCESSING') AND i."attributionStatus" IN ('PENDING','PROCESSING') RETURNING i.id)
    SELECT count(*)::int AS count FROM old`,
  conversions: `WITH candidate AS (SELECT "inquiryId" FROM traffic_conversions WHERE "createdAt" < $1 ORDER BY "createdAt","inquiryId" LIMIT $2 FOR UPDATE SKIP LOCKED)
    DELETE FROM traffic_conversions t USING candidate c WHERE t."inquiryId"=c."inquiryId"`,
});

export async function cleanupScheduledTraffic(context, { batchSize = 1000, maxBatches = 10 } = {}) {
  schedulerInteger(batchSize, 1000, 1, 1000);
  schedulerInteger(maxBatches, 10, 1, 10);
  const cutoffs = await context.withTransaction(
    async (client) =>
      (
        await client.query(
          `SELECT clock_timestamp()-interval '90 days' AS ordinary, clock_timestamp()-interval '180 days' AS revoked`,
        )
      ).rows[0],
  );
  const summary = { events: 0, jobs: 0, conversions: 0, visitors: 0 };
  for (const [key, sql] of Object.entries(cleanupStatements)) {
    for (let i = 0; i < maxBatches; i++) {
      context.signal.throwIfAborted();
      const count = await context.withTransaction(async (client) => {
        const result = await client.query(sql, [cutoffs.ordinary, batchSize]);
        return key === "jobs" ? result.rows[0].count : result.rowCount;
      });
      summary[key] += count;
      if (count < batchSize) break;
    }
  }
  // Match the existing withdrawal/attribution advisory lock, then recheck
  // retention eligibility. Never acquire visitor row locks before this lock.
  // Bound this loop separately because each visitor needs a lock.
  const visitorLimit = Math.min(batchSize, 100);
  for (let i = 0; i < maxBatches; i++) {
    const count = await context.withTransaction(async (client) => {
      const condition = `((revoked=false AND "updatedAt"<$1) OR (revoked=true AND COALESCE("revokedAt","updatedAt")<$2))`;
      const { rows } = await client.query(
        `SELECT "visitorHash" FROM traffic_visitors WHERE ${condition} ORDER BY "visitorHash" LIMIT $3`,
        [cutoffs.ordinary, cutoffs.revoked, visitorLimit],
      );
      let deleted = 0;
      for (const row of rows) {
        context.signal.throwIfAborted();
        const hash = row.visitorHash;
        const lock = await client.query(
          "SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS acquired",
          [hash],
        );
        if (!lock.rows[0].acquired) continue;
        const result = await client.query(
          `DELETE FROM traffic_visitors WHERE "visitorHash"=$3 AND ${condition}`,
          [cutoffs.ordinary, cutoffs.revoked, hash],
        );
        deleted += result.rowCount;
      }
      return { deleted, selected: rows.length };
    });
    summary.visitors += count.deleted;
    if (count.selected < visitorLimit || count.deleted === 0) break;
  }
  return summary;
}

export async function sendScheduledAlert(url, row, signal, idempotencyKey, fetcher = fetch) {
  if (!isValidAlertWebhookUrl(url)) return false;
  signal.throwIfAborted();
  try {
    const response = await fetcher(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({
        key: row.key,
        kind: row.kind,
        severity: row.severity,
        status: row.status,
        summary: row.summary,
        occurrences: row.occurrences,
        timestamp: new Date().toISOString(),
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function monitorScheduledHealth(
  context,
  {
    mailEnabled = false,
    backupMaxAgeHours = 26,
    cooldownMs = 21600000,
    webhookUrl = "",
    notify = sendScheduledAlert,
  } = {},
) {
  schedulerInteger(backupMaxAgeHours, 26, 1, 8760);
  schedulerInteger(cooldownMs, 21600000, 1000, 604800000);
  if (webhookUrl && !isValidAlertWebhookUrl(webhookUrl))
    throw new Error("Invalid alert webhook configuration");
  const now = await context.withTransaction(
    async (client) => (await client.query("SELECT clock_timestamp() AS now")).rows[0].now,
  );
  const checks = await context.withTransaction((client) =>
    collectOperationalChecks(client, { mailEnabled, backupMaxAgeHours, now }),
  );
  const results = [];
  for (const check of checks) {
    const current = await context.withTransaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `operational_alert:${check.key}`,
      ]);
      const existing = (
        await client.query("SELECT * FROM operational_alerts WHERE key=$1", [check.key])
      ).rows[0];
      let row = existing;
      let action = "ok";
      if (check.active) {
        row = (
          await client.query(
            `INSERT INTO operational_alerts (key,kind,severity,status,summary,occurrences,"firstSeenAt","lastSeenAt")
          VALUES ($1,$2,$3::varchar,'OPEN',$4::varchar,1,$5::timestamptz,$5::timestamptz)
          ON CONFLICT (key) DO UPDATE SET status='OPEN', severity=$3::varchar, summary=$4::varchar, "lastSeenAt"=$5::timestamptz,
          occurrences=CASE WHEN operational_alerts.status='OPEN' THEN operational_alerts.occurrences+1 ELSE 1 END,
          "firstSeenAt"=CASE WHEN operational_alerts.status='OPEN' THEN operational_alerts."firstSeenAt" ELSE $5::timestamptz END,
          "lastNotifiedAt"=CASE WHEN operational_alerts.status='OPEN' THEN operational_alerts."lastNotifiedAt" END,
          "resolvedAt"=NULL,"recoveryNotifiedAt"=NULL RETURNING *`,
            [check.key, check.kind, check.severity, check.summary, now],
          )
        ).rows[0];
        action = existing?.status === "OPEN" ? "alert_renotified" : "alert_opened";
      } else if (existing?.status === "OPEN") {
        row = (
          await client.query(
            `UPDATE operational_alerts SET status='RESOLVED',"resolvedAt"=$2 WHERE key=$1 RETURNING *`,
            [check.key, now],
          )
        ).rows[0];
        action = "recovered";
      }
      const open = row?.status === "OPEN";
      const due = open
        ? !row.lastNotifiedAt || now.getTime() - row.lastNotifiedAt.getTime() >= cooldownMs
        : Boolean(row?.lastNotifiedAt && !row.recoveryNotifiedAt);
      if (open && !due) action = "deduplicated";
      return { row, due, action, open };
    });
    const { row, due, action, open } = current;
    let notified = false;
    if (due && webhookUrl) {
      // Network I/O must not run inside a fenced transaction. The receiver
      // must honor this stable key for deduplication after ambiguous delivery.
      const generation = open ? (row.lastNotifiedAt ?? row.firstSeenAt) : row.resolvedAt;
      const key = createHash("sha256")
        .update(
          JSON.stringify([
            row.key,
            row.status,
            row.firstSeenAt,
            open ? (row.lastNotifiedAt ? "repeat" : "initial") : "recovery",
            generation,
          ]),
        )
        .digest("hex");
      await context.withTransaction(async () => {});
      context.signal.throwIfAborted();
      notified = await notify(webhookUrl, row, context.signal, key);
      if (notified) {
        const field = open ? "lastNotifiedAt" : "recoveryNotifiedAt";
        const result = await context.withTransaction((client) =>
          client.query(
            `UPDATE operational_alerts SET "${field}"=$2 WHERE key=$1 AND status=$3 AND "firstSeenAt"=$4 AND "${field}" IS NOT DISTINCT FROM $5`,
            [row.key, now, row.status, row.firstSeenAt, row[field]],
          ),
        );
        if (result.rowCount !== 1) throw new Error("Alert acknowledgment no longer current");
      }
    }
    results.push({ key: check.key, action, status: row?.status ?? "OK", notified });
  }
  return { checks: results };
}
