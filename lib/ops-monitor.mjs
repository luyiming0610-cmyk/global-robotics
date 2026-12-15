const DEFAULT_COOLDOWN_MS = 6 * 3600 * 1000;
const STALE_WORKER_SECONDS = 90;

export function isValidAlertWebhookUrl(raw) {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

export async function dispatchAlertWebhook(webhookUrl, payload, fetcher = fetch) {
  if (!isValidAlertWebhookUrl(webhookUrl)) return false;
  try {
    const res = await fetcher(webhookUrl, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        key: payload.key,
        kind: payload.kind,
        severity: payload.severity,
        status: payload.status,
        summary: payload.summary,
        occurrences: payload.occurrences,
        timestamp: new Date().toISOString(),
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function evaluateOperationalHealth(
  pool,
  {
    mailEnabled = process.env.MAIL_NOTIFICATIONS_ENABLED === "true",
    backupMaxAgeHours = Number(process.env.BACKUP_MAX_AGE_HOURS ?? 26),
    cooldownMs = DEFAULT_COOLDOWN_MS,
    webhookUrl = process.env.OPS_ALERT_WEBHOOK_URL ?? "",
    notify = dispatchAlertWebhook,
    now = new Date(),
  } = {},
) {
  const checks = await collectOperationalChecks(pool, { mailEnabled, backupMaxAgeHours, now });

  const results = [];
  for (const check of checks) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `operational_alert:${check.key}`,
      ]);
      const existingRes = await client.query(`SELECT * FROM operational_alerts WHERE key = $1`, [
        check.key,
      ]);
      const existing = existingRes.rows[0];

      let row;
      let action;
      if (check.active) {
        row = (
          await client.query(
            `INSERT INTO operational_alerts (key,kind,severity,status,summary,occurrences,"firstSeenAt","lastSeenAt")
         VALUES ($1,$2,$3::varchar,'OPEN',$4::varchar,1,$5::timestamptz,$5::timestamptz)
         ON CONFLICT (key) DO UPDATE SET status='OPEN', severity=$3::varchar, summary=$4::varchar, "lastSeenAt"=$5::timestamptz,
           occurrences=CASE WHEN operational_alerts.status='OPEN' THEN operational_alerts.occurrences+1 ELSE 1 END,
           "firstSeenAt"=CASE WHEN operational_alerts.status='OPEN' THEN operational_alerts."firstSeenAt" ELSE $5::timestamptz END,
           "lastNotifiedAt"=CASE WHEN operational_alerts.status='OPEN' THEN operational_alerts."lastNotifiedAt" END,
           "resolvedAt"=NULL, "recoveryNotifiedAt"=NULL RETURNING *`,
            [check.key, check.kind, check.severity, check.summary, now],
          )
        ).rows[0];
        action = existing?.status === "OPEN" ? "alert_renotified" : "alert_opened";
      } else if (existing?.status === "OPEN") {
        row = (
          await client.query(
            `UPDATE operational_alerts SET status='RESOLVED', "resolvedAt"=$2 WHERE key=$1 RETURNING *`,
            [check.key, now],
          )
        ).rows[0];
        action = "recovered";
      } else {
        row = existing;
        action = "ok";
      }

      const open = row?.status === "OPEN";
      const due = open
        ? !row.lastNotifiedAt || now.getTime() - row.lastNotifiedAt.getTime() >= cooldownMs
        : row && row.lastNotifiedAt && !row.recoveryNotifiedAt;
      const notified = Boolean(due && webhookUrl && (await notify(webhookUrl, row)));
      if (notified) {
        const field = open ? "lastNotifiedAt" : "recoveryNotifiedAt";
        await client.query(`UPDATE operational_alerts SET "${field}"=$2 WHERE key=$1`, [
          check.key,
          now,
        ]);
      }
      if (open && !due) action = "deduplicated";
      results.push({ key: check.key, action, status: row?.status ?? "OK", notified });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
  return results;
}

export async function collectOperationalChecks(pool, { mailEnabled, backupMaxAgeHours, now }) {
  const checks = [];
  const staleCutoff = new Date(now.getTime() - STALE_WORKER_SECONDS * 1000);
  const backupCutoff = new Date(now.getTime() - Math.max(1, backupMaxAgeHours) * 3600 * 1000);

  const [
    attrWorkers,
    attrPending,
    attrExpiredOrFailed,
    mailWorkers,
    mailPending,
    mailExpiredOrFailed,
    recentBackup,
  ] = [
    await pool.query(
      `SELECT count(*) FILTER (WHERE status = 'RUNNING' AND "lastBeatAt" >= $1) AS active,
              count(*) FILTER (WHERE status = 'RUNNING' AND "lastBeatAt" < $1) AS stale
       FROM worker_heartbeats WHERE kind = 'attribution'`,
      [staleCutoff],
    ),
    await pool.query(
      `SELECT count(*) AS count FROM traffic_attribution_jobs WHERE status IN ('PENDING', 'PROCESSING')`,
    ),
    await pool.query(
      `SELECT count(*) AS count FROM traffic_attribution_jobs
       WHERE (status = 'PROCESSING' AND "leaseUntil" <= $1)
          OR (status = 'FAILED' AND "updatedAt" >= $1::timestamptz - interval '24 hours')`,
      [now],
    ),
    await pool.query(
      `SELECT count(*) FILTER (WHERE status = 'RUNNING' AND "lastBeatAt" >= $1) AS active,
              count(*) FILTER (WHERE status = 'RUNNING' AND "lastBeatAt" < $1) AS stale
       FROM worker_heartbeats WHERE kind = 'mail'`,
      [staleCutoff],
    ),
    await pool.query(
      `SELECT count(*) AS count FROM mail_events WHERE live = true AND status IN ('pending', 'processing')`,
    ),
    await pool.query(
      `SELECT count(*) AS count FROM mail_events
       WHERE live = true AND ((status = 'processing' AND "dueAt" <= $1)
          OR (status = 'failed' AND "createdAt" >= $1::timestamptz - interval '24 hours'))`,
      [now],
    ),
    await pool.query(
      `SELECT id FROM backup_records WHERE status = 'VERIFIED' AND "verifiedAt" >= $1 ORDER BY "verifiedAt" DESC LIMIT 1`,
      [backupCutoff],
    ),
  ];

  const activeAttr = Number(attrWorkers.rows[0]?.active ?? 0);
  const staleAttr = Number(attrWorkers.rows[0]?.stale ?? 0);
  const pendingAttr = Number(attrPending.rows[0]?.count ?? 0);
  const failedAttr = Number(attrExpiredOrFailed.rows[0]?.count ?? 0);

  checks.push({
    key: "worker.attribution.stale",
    kind: "worker",
    severity: "HIGH",
    active: (activeAttr === 0 && pendingAttr > 0) || staleAttr > 0,
    summary:
      staleAttr > 0
        ? `${staleAttr} attribution worker heartbeat(s) stale (> ${STALE_WORKER_SECONDS}s)`
        : `${pendingAttr} pending attribution job(s) with 0 active attribution workers`,
  });

  checks.push({
    key: "queue.attribution.expired",
    kind: "queue",
    severity: "MEDIUM",
    active: failedAttr > 0,
    summary: `${failedAttr} attribution job(s) failed or expired lease in last 24h`,
  });

  const activeMail = Number(mailWorkers.rows[0]?.active ?? 0);
  const staleMail = Number(mailWorkers.rows[0]?.stale ?? 0);
  const pendingMail = Number(mailPending.rows[0]?.count ?? 0);
  const failedMail = Number(mailExpiredOrFailed.rows[0]?.count ?? 0);

  checks.push({
    key: "worker.mail.stale",
    kind: "worker",
    severity: "HIGH",
    active: (mailEnabled && activeMail === 0 && pendingMail > 0) || staleMail > 0,
    summary:
      staleMail > 0
        ? `${staleMail} mail worker heartbeat(s) stale (> ${STALE_WORKER_SECONDS}s)`
        : `${pendingMail} live mail event(s) pending with 0 active mail workers`,
  });

  checks.push({
    key: "queue.mail.expired",
    kind: "queue",
    severity: "MEDIUM",
    active: mailEnabled && failedMail > 0,
    summary: `${failedMail} live mail event(s) failed or expired lease in last 24h`,
  });

  checks.push({
    key: "backup.overdue",
    kind: "backup",
    severity: "HIGH",
    active: recentBackup.rows.length === 0,
    summary: `No verified backup recorded within the last ${backupMaxAgeHours} hours`,
  });

  return checks;
}
