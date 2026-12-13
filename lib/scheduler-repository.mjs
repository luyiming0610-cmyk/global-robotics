import { randomUUID } from "node:crypto";

const JOB_KEYS = new Set([
  "system.monitor",
  "system.cleanup",
  "system.backup",
]);

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class LeaseLostError extends Error {
  constructor() {
    super("Scheduler lease is no longer valid");
    this.name = "LeaseLostError";
  }
}

export function createSchedulerInstanceId() {
  return randomUUID();
}

function validateJob(jobKey) {
  if (!JOB_KEYS.has(jobKey)) {
    throw new TypeError("Unknown scheduler job");
  }
}

function validateOwner(ownerId) {
  if (
    typeof ownerId !== "string" ||
    !UUID_PATTERN.test(ownerId)
  ) {
    throw new TypeError("Invalid scheduler instance ID");
  }
}

function validateLeaseMs(leaseMs) {
  if (
    !Number.isSafeInteger(leaseMs) ||
    leaseMs < 1000 ||
    leaseMs > 3600000
  ) {
    throw new TypeError("Invalid lease duration");
  }
}

function tokenString(token) {
  if (
    typeof token !== "string" &&
    typeof token !== "bigint"
  ) {
    throw new TypeError("Fencing token must be a string or BigInt");
  }

  const value = String(token);

  if (!/^[1-9][0-9]*$/.test(value)) {
    throw new TypeError("Invalid fencing token");
  }

  if (BigInt(value) > 9223372036854775807n) {
    throw new TypeError("Fencing token exceeds bigint range");
  }

  return value;
}

function validateLease(lease) {
  if (!lease || typeof lease !== "object") {
    throw new TypeError("Invalid scheduler lease");
  }

  validateJob(lease.jobKey);
  validateOwner(lease.leaseOwner);

  return [
    lease.jobKey,
    lease.leaseOwner,
    tokenString(lease.fencingToken),
  ];
}

function normalize(row) {
  if (!row) return null;

  return {
    ...row,
    fencingToken: String(row.fencingToken),
  };
}

function serializeSummary(summary) {
  if (summary === null || summary === undefined) {
    return null;
  }

  const value = JSON.stringify(
    summary,
    (_, item) =>
      typeof item === "bigint" ? item.toString() : item
  );

  if (
    typeof value !== "string" ||
    Buffer.byteLength(value, "utf8") > 16384
  ) {
    throw new TypeError("Invalid or oversized execution summary");
  }

  return value;
}

async function transaction(pool, callback, beforeCommit) {
  const client = await pool.connect();

  let destroy = false;

  try {
    await client.query(
      "BEGIN ISOLATION LEVEL READ COMMITTED"
    );

    await client.query(
      "SET LOCAL lock_timeout = '2s'"
    );

    await client.query(
      "SET LOCAL statement_timeout = '5s'"
    );

    await client.query(
      "SET LOCAL idle_in_transaction_session_timeout = '5s'"
    );

    await client.query(
      "SET LOCAL transaction_timeout = '10s'"
    );

    const result = await callback(client);

    beforeCommit?.();
    await client.query("COMMIT");

    return result;

  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      destroy = true;
    }

    throw error;

  } finally {
    client.release(destroy);
  }
}

async function lockJob(client, jobKey) {
  const result = await client.query(
    `SELECT "jobKey"
     FROM scheduled_jobs
     WHERE "jobKey" = $1
     FOR UPDATE`,
    [jobKey]
  );

  return result.rowCount === 1;
}

async function leaseIsValid(client, params) {
  const result = await client.query(
    `SELECT 1
     FROM scheduled_jobs
     WHERE "jobKey" = $1
       AND "leaseOwner" = $2::uuid
       AND "fencingToken" = $3::bigint
       AND "status" = 'RUNNING'
       AND "leaseExpiresAt" > clock_timestamp()`,
    params
  );

  return result.rowCount === 1;
}

export async function claimOrTakeoverJob(
  pool,
  jobKey,
  ownerId,
  leaseMs = 90000
) {
  validateJob(jobKey);
  validateOwner(ownerId);
  validateLeaseMs(leaseMs);

  return transaction(pool, async (client) => {
    const result = await client.query(
      `UPDATE scheduled_jobs
       SET
         "status" = 'RUNNING',
         "leaseOwner" = $2::uuid,
         "leaseExpiresAt" = clock_timestamp()
           + $3::integer * interval '1 millisecond',
         "fencingToken" = "fencingToken" + 1,
         "lastRunAt" = clock_timestamp(),
         "updatedAt" = clock_timestamp()
       WHERE "jobKey" = $1
         AND (
           (
             "status" = 'IDLE'
             AND "nextRunAt" <= clock_timestamp()
           )
           OR
           (
             "status" = 'RUNNING'
             AND "leaseExpiresAt" <= clock_timestamp()
           )
         )
       RETURNING
         "jobKey",
         "leaseOwner",
         "fencingToken",
         "leaseExpiresAt",
         "lastRunAt",
         "nextRunAt",
         "lastSuccessAt",
         "intervalMs",
         "consecutiveFails"`,
      [jobKey, ownerId, leaseMs]
    );

    if (result.rowCount === 0) {
      return null;
    }

    const lease = normalize(result.rows[0]);

    // Close the previous execution if its lease expired.
    // This happens in the same transaction as the claim.

    const previous = await client.query(
      `UPDATE scheduled_job_runs AS r
       SET
         "status" = 'TIMED_OUT',
         "finishedAt" = j."lastRunAt",
         "durationMs" = GREATEST(
           0,
           FLOOR(
             EXTRACT(
               EPOCH FROM j."lastRunAt" - r."startedAt"
             ) * 1000
           )
         )::bigint,
         "errorCode" = 'LEASE_EXPIRED'
       FROM scheduled_jobs AS j
       WHERE j."jobKey" = $1
         AND r."jobKey" = j."jobKey"
         AND r."fencingToken" = $2::bigint - 1
         AND r."status" = 'RUNNING'`,
      [jobKey, lease.fencingToken]
    );

    await client.query(
      `INSERT INTO scheduled_job_runs (
         "jobKey",
         "fencingToken",
         "instanceId",
         "status",
         "startedAt"
       )
       SELECT
         "jobKey",
         "fencingToken",
         "leaseOwner",
         'RUNNING',
         "lastRunAt"
       FROM scheduled_jobs
       WHERE "jobKey" = $1`,
      [jobKey]
    );

    return {
      ...lease,
      takeover: previous.rowCount === 1,
    };
  });
}

export async function renewJobLease(
  pool,
  lease,
  leaseMs = 90000
) {
  const params = validateLease(lease);

  validateLeaseMs(leaseMs);

  return transaction(pool, async (client) => {
    // Acquire the row lock before checking the current time.

    if (!(await lockJob(client, lease.jobKey))) {
      return null;
    }

    const result = await client.query(
      `UPDATE scheduled_jobs
       SET
         "leaseExpiresAt" = clock_timestamp()
           + $4::integer * interval '1 millisecond',
         "updatedAt" = clock_timestamp()
       WHERE "jobKey" = $1
         AND "leaseOwner" = $2::uuid
         AND "fencingToken" = $3::bigint
         AND "status" = 'RUNNING'
         AND "leaseExpiresAt" > clock_timestamp()
       RETURNING
         "jobKey",
         "leaseOwner",
         "fencingToken",
         "leaseExpiresAt"`,
      [...params, leaseMs]
    );

    return normalize(result.rows[0]);
  });
}

async function finishJobRun(
  pool,
  lease,
  success,
  errorCode,
  summary
) {
  const params = validateLease(lease);

  const summaryJson = serializeSummary(summary);

  return transaction(pool, async (client) => {
    if (!(await lockJob(client, lease.jobKey))) {
      return null;
    }

    const result = await client.query(
      `UPDATE scheduled_jobs
       SET
         "status" = 'IDLE',
         "leaseOwner" = NULL,
         "leaseExpiresAt" = NULL,

         "lastFinishedAt" = clock_timestamp(),

         "lastSuccessAt" = CASE
           WHEN $4::boolean THEN clock_timestamp()
           ELSE "lastSuccessAt"
         END,

         "nextRunAt" = clock_timestamp()
           + (
             CASE
               WHEN $4::boolean THEN "intervalMs"
               ELSE LEAST(
                 "intervalMs",
                 30000 * (1 << LEAST("consecutiveFails", 6))
               )
             END
           ) * interval '1 millisecond',

         "consecutiveFails" = CASE
           WHEN $4::boolean THEN 0
           ELSE LEAST("consecutiveFails" + 1, 30)
         END,

         "updatedAt" = clock_timestamp()

       WHERE "jobKey" = $1
         AND "leaseOwner" = $2::uuid
         AND "fencingToken" = $3::bigint
         AND "status" = 'RUNNING'
         AND "leaseExpiresAt" > clock_timestamp()

       RETURNING
         "jobKey",
         "fencingToken",
         "nextRunAt",
         "consecutiveFails",
         "lastFinishedAt"`,
      [...params, success]
    );

    if (result.rowCount === 0) {
      return null;
    }

    const outcome = success ? "SUCCEEDED" :
      errorCode === "EXECUTION_TIMEOUT" ? "TIMED_OUT" : "FAILED";

    const audit = await client.query(
      `UPDATE scheduled_job_runs AS r
       SET
         "status" = $3::"ScheduledJobRunStatus",
         "finishedAt" = j."lastFinishedAt",
         "durationMs" = GREATEST(
           0,
           FLOOR(
             EXTRACT(
               EPOCH FROM
                 j."lastFinishedAt" - r."startedAt"
             ) * 1000
           )
         )::bigint,
         "summaryJson" = $4::jsonb,
         "errorCode" = $5
       FROM scheduled_jobs AS j
       WHERE j."jobKey" = $1
         AND r."jobKey" = j."jobKey"
         AND r."fencingToken" = $2::bigint
         AND r."status" = 'RUNNING'`,
      [
        lease.jobKey,
        tokenString(lease.fencingToken),
        outcome,
        summaryJson,
        errorCode,
      ]
    );

    if (audit.rowCount !== 1) {
      throw new Error("Scheduler execution audit mismatch");
    }

    return {
      ...normalize(result.rows[0]),
      outcome,
    };
  });
}

export async function completeJobRun(
  pool,
  lease,
  summary = null
) {
  return finishJobRun(
    pool,
    lease,
    true,
    null,
    summary
  );
}

export async function failJobRun(
  pool,
  lease,
  errorCode = "EXECUTION_FAILED",
  summary = null
) {
  if (
    typeof errorCode !== "string" ||
    !/^[A-Z0-9_]{1,64}$/.test(errorCode)
  ) {
    throw new TypeError("Invalid scheduler error code");
  }

  return finishJobRun(
    pool,
    lease,
    false,
    errorCode,
    summary
  );
}

export async function withFencedTransaction(
  pool,
  lease,
  callback,
  { beforeCommit } = {}
) {
  const params = validateLease(lease);

  if (typeof callback !== "function") {
    throw new TypeError("Transaction callback required");
  }
  if (beforeCommit !== undefined && typeof beforeCommit !== "function") {
    throw new TypeError("Invalid pre-commit guard");
  }

  return transaction(pool, async (client) => {
    if (!(await lockJob(client, lease.jobKey))) {
      throw new LeaseLostError();
    }

    if (!(await leaseIsValid(client, params))) {
      throw new LeaseLostError();
    }

    // Only bounded database operations on this client.
    // No filesystem, external HTTP calls, or nested transactions.

    const result = await callback(client);

    if (!(await leaseIsValid(client, params))) {
      throw new LeaseLostError();
    }

    return result;
  }, beforeCommit);
}
