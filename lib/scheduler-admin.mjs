import { randomUUID } from "node:crypto";

export const jobKeys = Object.freeze(["system.monitor", "system.cleanup", "system.backup"]);
export const runStatuses = Object.freeze(["RUNNING", "SUCCEEDED", "FAILED", "TIMED_OUT"]);
const minimums = Object.freeze({
  "system.monitor": 15000,
  "system.cleanup": 60000,
  "system.backup": 300000,
});
const maximum = 2147483647;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const operations = new Set(["enable", "disable", "run", "interval"]);
const jobColumns = `"jobKey",status::text AS status,"intervalMs","nextRunAt","lastRunAt","lastFinishedAt","lastSuccessAt","leaseOwner","leaseExpiresAt","fencingToken"::text AS "fencingToken","consecutiveFails","updatedAt"`;
const onlyKnown = `"jobKey" IN ('system.monitor','system.cleanup','system.backup')`;
const rows = async (db, sql, args = []) => (await db.query(sql, args)).rows;

export function isJobKey(value) {
  return typeof value === "string" && jobKeys.includes(value);
}
export function isSchedulerAdmin(user) {
  return (
    !!user &&
    !user.banned &&
    typeof user.role === "string" &&
    user.role
      .split(",")
      .map((s) => s.trim())
      .includes("admin")
  );
}
export function jobVersion(job) {
  return [
    job.updatedAt.toISOString(),
    job.fencingToken,
    job.status,
    job.intervalMs,
    job.nextRunAt.toISOString(),
  ].join("|");
}
export function parseJobCommand(input) {
  if (
    !input ||
    !isJobKey(input.jobKey) ||
    !operations.has(input.operation) ||
    typeof input.version !== "string" ||
    input.version.length < 1 ||
    input.version.length > 180
  )
    return null;
  let intervalMs = null;
  if (input.operation === "interval") {
    if (typeof input.intervalMs !== "string" || !/^\d{1,10}$/.test(input.intervalMs)) return null;
    intervalMs = Number(input.intervalMs);
    if (
      !Number.isSafeInteger(intervalMs) ||
      intervalMs < minimums[input.jobKey] ||
      intervalMs > maximum
    )
      return null;
  }
  return { jobKey: input.jobKey, operation: input.operation, version: input.version, intervalMs };
}
export function minJobInterval(key) {
  if (!isJobKey(key)) throw new TypeError("Unknown scheduler job");
  return minimums[key];
}
export function parseHistoryFilters(input = {}) {
  const jobKey = input.job === undefined || input.job === "" ? null : input.job;
  const status = input.status === undefined || input.status === "" ? null : input.status;
  if ((jobKey !== null && !isJobKey(jobKey)) || (status !== null && !runStatuses.includes(status)))
    return null;
  const page =
    input.page === undefined
      ? 1
      : typeof input.page === "string" && /^[1-9]\d{0,2}$/.test(input.page)
        ? Number(input.page)
        : 0;
  if (page < 1 || page > 200) return null;
  return { jobKey, status, page };
}

// Caller MUST supply a single transaction. User role changes take the same
// advisory lock; a row lock also protects against concurrent direct changes.
// Each business action and its audit entry commit or roll back together.
export async function changeSchedulerJob(tx, actor, input) {
  const command = parseJobCommand(input);
  if (!command) return "INVALID";
  if (
    !actor ||
    typeof actor.userId !== "string" ||
    !actor.userId ||
    actor.userId.length > 256 ||
    typeof actor.sessionId !== "string" ||
    !actor.sessionId ||
    actor.sessionId.length > 256
  )
    return "FORBIDDEN";
  await rows(tx, "SELECT 1 AS locked FROM pg_advisory_xact_lock(104283719)");
  const [user] = await rows(tx, `SELECT role,banned FROM "user" WHERE id=$1 FOR SHARE`, [
    actor.userId,
  ]);
  if (!isSchedulerAdmin(user)) return "FORBIDDEN";
  const [session] = await rows(
    tx,
    `SELECT id FROM "session" WHERE id=$1 AND "userId"=$2 AND "expiresAt">(clock_timestamp() AT TIME ZONE 'UTC') AND "impersonatedBy" IS NULL FOR SHARE`,
    [actor.sessionId, actor.userId],
  );
  if (!session) return "FORBIDDEN";
  const [job] = await rows(
    tx,
    `SELECT ${jobColumns},"nextRunAt"<=clock_timestamp() AS due FROM scheduled_jobs WHERE "jobKey"=$1 FOR UPDATE`,
    [command.jobKey],
  );
  if (!job) return "NOT_FOUND";
  if (jobVersion(job) !== command.version) return "STALE";
  // Even an expired RUNNING lease must be settled by the runtime. Never
  // clear ownership, force a takeover, or write a fake run from the dashboard.
  if (job.status === "RUNNING") return "BUSY";
  let status = job.status,
    interval = job.intervalMs,
    trigger = false;
  if (command.operation === "enable") {
    if (status === "IDLE") return "UNCHANGED";
    status = "IDLE";
  } else if (command.operation === "disable") {
    if (status === "DISABLED") return "UNCHANGED";
    status = "DISABLED";
  } else if (command.operation === "interval") {
    if (interval === command.intervalMs) return "UNCHANGED";
    interval = command.intervalMs;
  } else {
    if (status !== "IDLE") return "DISABLED";
    if (job.due) return "ALREADY_DUE";
    const [worker] = await rows(
      tx,
      `SELECT 1 AS available FROM worker_heartbeats WHERE kind='scheduler' AND status='RUNNING' AND "lastBeatAt">=clock_timestamp()-interval '90 seconds' AND meta->>'mode'='distributed' AND jsonb_typeof(meta->'jobKeys')='array' AND (meta->'jobKeys') ? $1::text LIMIT 1`,
      [command.jobKey],
    );
    if (!worker) return "NO_WORKER";
    trigger = true;
  }
  const [updated] = await rows(
    tx,
    `UPDATE scheduled_jobs SET status=$2::"ScheduledJobStatus","intervalMs"=$3::integer,"nextRunAt"=CASE WHEN $4::boolean THEN clock_timestamp() ELSE "nextRunAt" END,"updatedAt"=clock_timestamp() WHERE "jobKey"=$1 RETURNING ${jobColumns}`,
    [command.jobKey, status, interval, trigger],
  );
  if (!updated) throw new Error("Scheduler update missing");
  const snapshot = (row) =>
    JSON.stringify({
      status: row.status,
      intervalMs: row.intervalMs,
      nextRunAt: row.nextRunAt.toISOString(),
      fencingToken: row.fencingToken,
    });
  await rows(
    tx,
    `INSERT INTO scheduler_job_audits (id,"jobKey","actorId",operation,"beforeJson","afterJson","createdAt") VALUES ($1::uuid,$2,$3,$4,$5::jsonb,$6::jsonb,clock_timestamp()) RETURNING id`,
    [
      randomUUID(),
      command.jobKey,
      actor.userId,
      command.operation,
      snapshot(job),
      snapshot(updated),
    ],
  );
  return "APPLIED";
}

export async function getSchedulerJobs(db) {
  return rows(
    db,
    `SELECT ${jobColumns},"nextRunAt"<=clock_timestamp() AS due,CASE WHEN status='RUNNING' THEN "leaseExpiresAt"<=clock_timestamp() ELSE false END AS "leaseExpired" FROM scheduled_jobs WHERE ${onlyKnown} ORDER BY "jobKey"`,
  );
}
export async function getSchedulerWorkers(db) {
  const workers = await rows(
    db,
    `SELECT "workerId",instance,pid,status,"lastBeatAt",CASE WHEN status='RUNNING' AND "lastBeatAt">=clock_timestamp()-interval '90 seconds' THEN true ELSE false END AS active,meta->>'instanceId' AS "instanceId",meta->'jobKeys' AS "jobKeys" FROM worker_heartbeats WHERE kind='scheduler' ORDER BY "lastBeatAt" DESC,"workerId" LIMIT 100`,
  );
  return workers.map((w) => ({
    ...w,
    instanceId: typeof w.instanceId === "string" && uuid.test(w.instanceId) ? w.instanceId : null,
    jobKeys: Array.isArray(w.jobKeys) ? jobKeys.filter((k) => w.jobKeys.includes(k)) : [],
  }));
}
export async function getSchedulerStats(db) {
  return rows(
    db,
    `SELECT "jobKey",count(*) FILTER (WHERE status='SUCCEEDED')::text AS succeeded,count(*) FILTER (WHERE status='FAILED')::text AS failed,count(*) FILTER (WHERE status='TIMED_OUT')::text AS timedout,count(*) FILTER (WHERE status='RUNNING')::text AS running,round(avg("durationMs") FILTER (WHERE status<>'RUNNING'))::text AS "averageMs" FROM scheduled_job_runs WHERE ${onlyKnown} AND "startedAt">=clock_timestamp()-interval '7 days' GROUP BY "jobKey" ORDER BY "jobKey"`,
  );
}
export async function getSchedulerTrend(db) {
  return rows(
    db,
    `WITH today AS (SELECT (clock_timestamp() AT TIME ZONE 'UTC')::date AS day),days AS (SELECT today.day-n AS day FROM today CROSS JOIN generate_series(0,6) AS n),counts AS (SELECT ("startedAt" AT TIME ZONE 'UTC')::date AS day,count(*) FILTER (WHERE status='SUCCEEDED')::text AS succeeded,count(*) FILTER (WHERE status='FAILED')::text AS failed,count(*) FILTER (WHERE status='TIMED_OUT')::text AS timedout,count(*) FILTER (WHERE status='RUNNING')::text AS running FROM scheduled_job_runs WHERE ${onlyKnown} AND "startedAt">=((SELECT day-6 FROM today)::timestamp AT TIME ZONE 'UTC') GROUP BY 1) SELECT to_char(days.day,'YYYY-MM-DD') AS day,coalesce(counts.succeeded,'0') AS succeeded,coalesce(counts.failed,'0') AS failed,coalesce(counts.timedout,'0') AS timedout,coalesce(counts.running,'0') AS running FROM days LEFT JOIN counts USING(day) ORDER BY days.day`,
  );
}
export async function getSchedulerRuns(db, filters) {
  if (
    !filters ||
    (filters.jobKey !== null && !isJobKey(filters.jobKey)) ||
    (filters.status !== null && !runStatuses.includes(filters.status)) ||
    !Number.isInteger(filters.page) ||
    filters.page < 1 ||
    filters.page > 200
  )
    throw new TypeError("Invalid history filter");
  const result = await rows(
    db,
    `SELECT "jobKey","fencingToken"::text AS "fencingToken","instanceId",status::text AS status,"startedAt","finishedAt","durationMs"::text AS "durationMs",CASE WHEN "errorCode" IN ('LEASE_EXPIRED','EXECUTION_TIMEOUT','EXECUTION_FAILED') THEN "errorCode" WHEN "errorCode" IS NOT NULL THEN 'OTHER' ELSE NULL END AS "errorCode" FROM scheduled_job_runs WHERE ${onlyKnown} AND ($1::text IS NULL OR "jobKey"=$1::text) AND ($2::"ScheduledJobRunStatus" IS NULL OR status=$2::"ScheduledJobRunStatus") ORDER BY "startedAt" DESC,"jobKey",scheduled_job_runs."fencingToken" DESC LIMIT 51 OFFSET $3::integer`,
    [filters.jobKey, filters.status, (filters.page - 1) * 50],
  );
  return { items: result.slice(0, 50), hasNext: result.length > 50 && filters.page < 200 };
}
export async function getSchedulerAudits(db, jobKey = null) {
  if (jobKey !== null && !isJobKey(jobKey)) throw new TypeError("Invalid audit filter");
  return rows(
    db,
    `SELECT id,"jobKey","actorId",operation,"beforeJson","afterJson","createdAt" FROM scheduler_job_audits WHERE ${onlyKnown} AND ($1::text IS NULL OR "jobKey"=$1::text) ORDER BY "createdAt" DESC,id DESC LIMIT 20`,
    [jobKey],
  );
}
