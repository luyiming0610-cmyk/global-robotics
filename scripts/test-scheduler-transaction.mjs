import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";

import {
  LeaseLostError,
  createSchedulerInstanceId,
  claimOrTakeoverJob,
  renewJobLease,
  completeJobRun,
  failJobRun,
  withFencedTransaction,
} from "../lib/scheduler-repository.mjs";

const { Pool } = pg;
const JOB_KEY = "system.monitor";

const connectionString = process.env.P2211_TEST_URL;

assert.equal(
  process.env.P2211_ALLOW_FIXTURE,
  "scheduler-integration-only"
);

assert.ok(connectionString);

const url = new URL(connectionString);

assert.equal(url.protocol, "postgresql:");
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/fixture");
assert.equal(url.username, "fixture");
assert.ok(/^\d+$/.test(url.port));
assert.equal(url.port, process.env.P2211_TEST_PORT);

const pool = new Pool({
  connectionString,
  max: 3,
  connectionTimeoutMillis: 5000,
  application_name: "p2211-transaction-worker",
});

const observer = new Pool({
  connectionString,
  max: 2,
  connectionTimeoutMillis: 5000,
  application_name: "p2211-transaction-observer",
});

let probeCreated = false;

async function verifyFixture() {
  const result = await observer.query(
    `SELECT
       current_database() AS database,
       current_user AS username,
       current_setting('server_version_num')::int AS version`
  );

  const db = result.rows[0];

  assert.equal(db.database, "fixture");
  assert.equal(db.username, "fixture");
  assert.ok(db.version >= 170000 && db.version < 180000);

  const migrations = await observer.query(
    `SELECT count(*)::int AS count
     FROM _prisma_migrations
     WHERE finished_at IS NOT NULL
       AND rolled_back_at IS NULL`
  );

  assert.equal(migrations.rows[0].count, 35);
}

async function getState() {
  const result = await observer.query(
    `SELECT
       "status",
       "leaseOwner"::text AS owner,
       "fencingToken"::text AS token,
       "leaseExpiresAt",
       "lastRunAt",
       "lastFinishedAt",
       "lastSuccessAt",
       "nextRunAt",
       "consecutiveFails",
       "updatedAt"
     FROM scheduled_jobs
     WHERE "jobKey" = $1`,
    [JOB_KEY]
  );

  assert.equal(result.rowCount, 1);

  return result.rows[0];
}

async function getAudit(token) {
  const result = await observer.query(
    `SELECT
       "status",
       "errorCode",
       "summaryJson",
       "finishedAt",
       "durationMs"::text AS duration
     FROM scheduled_job_runs
     WHERE "jobKey" = $1
       AND "fencingToken" = $2::bigint`,
    [JOB_KEY, token]
  );

  assert.equal(result.rowCount, 1);

  return result.rows[0];
}

async function getValue() {
  const result = await observer.query(
    `SELECT value
     FROM public.p2211_transaction_probe
     WHERE id = 1`
  );

  assert.equal(result.rowCount, 1);

  return result.rows[0].value;
}

async function increment(client, amount) {
  const result = await client.query(
    `UPDATE public.p2211_transaction_probe
     SET value = value + $1::integer
     WHERE id = 1
     RETURNING value`,
    [amount]
  );

  assert.equal(result.rowCount, 1);

  return result.rows[0].value;
}

async function prepareJob() {
  const running = await observer.query(
    `SELECT count(*)::int AS count
     FROM scheduled_job_runs
     WHERE "jobKey" = $1
       AND "status" = 'RUNNING'`,
    [JOB_KEY]
  );

  assert.equal(running.rows[0].count, 0);

  const result = await observer.query(
    `UPDATE scheduled_jobs
     SET
       "nextRunAt" = clock_timestamp() - interval '1 second',
       "updatedAt" = clock_timestamp()
     WHERE "jobKey" = $1
       AND "status" = 'IDLE'
       AND "leaseOwner" IS NULL
       AND "leaseExpiresAt" IS NULL
     RETURNING "fencingToken"::text AS token`,
    [JOB_KEY]
  );

  assert.equal(result.rowCount, 1);

  return BigInt(result.rows[0].token);
}

async function claim(leaseMs = 90000) {
  const previousToken = await prepareJob();

  const lease = await claimOrTakeoverJob(
    pool,
    JOB_KEY,
    createSchedulerInstanceId(),
    leaseMs
  );

  assert.ok(lease);
  assert.equal(lease.takeover, false);
  assert.equal(BigInt(lease.fencingToken), previousToken + 1n);

  return lease;
}

async function remainingMs() {
  const result = await observer.query(
    `SELECT
       EXTRACT(
         EPOCH FROM "leaseExpiresAt" - clock_timestamp()
       ) * 1000 AS remaining
     FROM scheduled_jobs
     WHERE "jobKey" = $1
       AND "status" = 'RUNNING'`,
    [JOB_KEY]
  );

  assert.equal(result.rowCount, 1);

  return Number(result.rows[0].remaining);
}

async function waitFor(predicate, timeoutMs, label) {
  const deadline = performance.now() + timeoutMs;

  while (performance.now() < deadline) {
    if (await predicate()) {
      return;
    }

    await sleep(20);
  }

  throw new Error(label);
}

async function takeover(oldLease) {
  const lease = await claimOrTakeoverJob(
    pool,
    JOB_KEY,
    createSchedulerInstanceId(),
    90000
  );

  assert.ok(lease);
  assert.equal(lease.takeover, true);

  assert.equal(
    BigInt(lease.fencingToken),
    BigInt(oldLease.fencingToken) + 1n
  );

  const oldAudit = await getAudit(oldLease.fencingToken);

  assert.equal(oldAudit.status, "TIMED_OUT");
  assert.equal(oldAudit.errorCode, "LEASE_EXPIRED");

  return lease;
}

async function finish(lease) {
  const result = await completeJobRun(
    pool,
    lease,
    { test: "P22.1.1-E" }
  );

  assert.ok(result);
  assert.equal(result.outcome, "SUCCEEDED");

  const state = await getState();

  assert.equal(state.status, "IDLE");
  assert.equal(state.owner, null);
  assert.equal(state.leaseExpiresAt, null);
  assert.equal(state.consecutiveFails, 0);
}

async function main() {
  console.log("\n===== 1. VERIFY FIXTURE DATABASE =====");

  await verifyFixture();

  console.log("PASS");

  console.log("\n===== 2. CREATE TRANSACTION PROBE =====");

  await observer.query(
    `CREATE TABLE public.p2211_transaction_probe (
       id integer PRIMARY KEY,
       value integer NOT NULL
     )`
  );

  probeCreated = true;

  await observer.query(
    `INSERT INTO public.p2211_transaction_probe
       (id, value)
     VALUES (1, 0)`
  );

  assert.equal(await getValue(), 0);

  console.log("Initial value: 0");
  console.log("PASS");

  console.log("\n===== 3. APPLICATION ERROR ROLLBACK =====");

  const leaseA = await claim();
  const stateA = await getState();
  const auditA = await getAudit(leaseA.fencingToken);

  const expectedError = new Error(
    "INTENTIONAL_APPLICATION_FAILURE"
  );

  await assert.rejects(
    () => withFencedTransaction(
      pool,
      leaseA,
      async (client) => {
        assert.equal(await increment(client, 100), 100);

        assert.equal(await getValue(), 0);

        throw expectedError;
      }
    ),
    (error) => error === expectedError
  );

  assert.equal(await getValue(), 0);
  assert.deepEqual(await getState(), stateA);
  assert.deepEqual(
    await getAudit(leaseA.fencingToken),
    auditA
  );

  console.log("Uncommitted write invisible to observer");
  console.log("Application error propagated");
  console.log("Business write rolled back");
  console.log("Scheduler state unchanged");
  console.log("PASS");

  console.log("\n===== 4. SQL ERROR ROLLBACK =====");

  await assert.rejects(
    () => withFencedTransaction(
      pool,
      leaseA,
      async (client) => {
        assert.equal(await increment(client, 200), 200);

        await client.query("SELECT 1 / 0");
      }
    ),
    (error) => error.code === "22012"
  );

  assert.equal(await getValue(), 0);
  assert.deepEqual(await getState(), stateA);
  assert.deepEqual(
    await getAudit(leaseA.fencingToken),
    auditA
  );

  console.log("PostgreSQL division-by-zero error verified");
  console.log("SQL transaction rolled back");
  console.log("PASS");

  console.log("\n===== 5. RECOVERY AFTER ROLLBACK =====");

  const recovered = await withFencedTransaction(
    pool,
    leaseA,
    async (client) => increment(client, 10)
  );

  assert.equal(recovered, 10);
  assert.equal(await getValue(), 10);

  await finish(leaseA);

  console.log("Same lease recovered successfully");
  console.log("Committed value: 10");
  console.log("PASS");

  console.log("\n===== 6. LEASE EXPIRES DURING TRANSACTION =====");

  const leaseB = await claim(3000);

  let callbackFinished = false;

  await assert.rejects(
    () => withFencedTransaction(
      pool,
      leaseB,
      async (client) => {
        assert.equal(await increment(client, 500), 510);
        assert.equal(await getValue(), 10);

        await client.query("SELECT pg_sleep(3.2)");

        callbackFinished = true;

        return "MUST_NOT_COMMIT";
      }
    ),
    LeaseLostError
  );

  assert.equal(callbackFinished, true);
  assert.ok(await remainingMs() <= 0);
  assert.equal(await getValue(), 10);

  console.log("Callback completed after lease expiry");
  console.log("Final lease validation rejected commit");
  console.log("Expired transaction write rolled back");
  console.log("Business value remains: 10");
  console.log("PASS");

  const leaseC = await takeover(leaseB);

  assert.equal(
    await withFencedTransaction(
      pool,
      leaseC,
      async (client) => increment(client, 20)
    ),
    30
  );

  assert.equal(await getValue(), 30);

  await finish(leaseC);

  console.log("Takeover recovered expired transaction");
  console.log("Committed value: 30");
  console.log("PASS");

  console.log("\n===== 7. LEASE EXPIRES WHILE WAITING FOR ROW LOCK =====");

  const leaseD = await claim(5000);
  const holder = await observer.connect();

  let pending;
  let lockOpen = false;
  let callbackExecuted = false;

  try {
    await holder.query("BEGIN");

    lockOpen = true;

    await holder.query(
      `SELECT "jobKey"
       FROM scheduled_jobs
       WHERE "jobKey" = $1
       FOR UPDATE`,
      [JOB_KEY]
    );

    await waitFor(
      async () => await remainingMs() <= 1200,
      6000,
      "Could not reach lease expiry window"
    );

    assert.ok(await remainingMs() > 0);

    pending = Promise.allSettled([
      renewJobLease(pool, leaseD, 90000),

      withFencedTransaction(
        pool,
        leaseD,
        async (client) => {
          callbackExecuted = true;

          return increment(client, 1000);
        }
      ),
    ]);

    await waitFor(
      async () => {
        const result = await observer.query(
          `SELECT count(*)::int AS count
           FROM pg_stat_activity
           WHERE application_name = $1
             AND wait_event_type = 'Lock'
             AND query ILIKE '%FOR UPDATE%'`,
          ["p2211-transaction-worker"]
        );

        return result.rows[0].count === 2;
      },
      700,
      "Both workers did not enter row-lock wait"
    );

    assert.ok(
      await remainingMs() > 0,
      "Lease expired before lock wait was verified"
    );

    console.log("Two real PostgreSQL lock waiters verified");

    await waitFor(
      async () => await remainingMs() <= 0,
      2000,
      "Lease did not expire while blocked"
    );

    await holder.query("COMMIT");

    lockOpen = false;

  } finally {
    try {
      if (lockOpen) {
        await holder.query("ROLLBACK");
      }
    } finally {
      holder.release();

      if (pending) {
        await pending;
      }
    }
  }

  const results = await pending;

  assert.equal(results[0].status, "fulfilled");
  assert.equal(results[0].value, null);

  assert.equal(results[1].status, "rejected");

  assert.ok(
    results[1].reason instanceof LeaseLostError
  );

  assert.equal(callbackExecuted, false);
  assert.equal(await getValue(), 30);

  console.log("Lease expired while workers waited for lock");
  console.log("Expired renewal rejected");
  console.log("Protected transaction rejected");
  console.log("Protected callback never executed");
  console.log("Business value remains: 30");
  console.log("PASS");

  const leaseE = await takeover(leaseD);

  await finish(leaseE);

  console.log("\n===== 8. DATABASE CONNECTION INTERRUPTION =====");

  const leaseF = await claim();

  let terminated = false;

  await assert.rejects(
    () => withFencedTransaction(
      pool,
      leaseF,
      async (client) => {
        // Prevent an unhandled client error in this test harness.
        // The terminated client must still be discarded by the pool.
        client.on("error", () => {});

        assert.equal(await increment(client, 1000), 1030);
        assert.equal(await getValue(), 30);

        const pidResult = await client.query(
          "SELECT pg_backend_pid() AS pid"
        );

        const pid = pidResult.rows[0].pid;

        const query = client.query(
          "SELECT pg_sleep(4)"
        ).then(
          (value) => ({ ok: true, value }),
          (error) => ({ ok: false, error })
        );

        await waitFor(
          async () => {
            const result = await observer.query(
              `SELECT EXISTS (
                 SELECT 1
                 FROM pg_stat_activity
                 WHERE pid = $1
                   AND application_name = $2
                   AND state = 'active'
                   AND query ILIKE '%pg_sleep%'
               ) AS active`,
              [pid, "p2211-transaction-worker"]
            );

            return result.rows[0].active;
          },
          1500,
          "Target transaction was not active"
        );

        const result = await observer.query(
          "SELECT pg_terminate_backend($1, 1000) AS terminated",
          [pid]
        );

        terminated = result.rows[0].terminated;

        assert.equal(terminated, true);

        const outcome = await query;

        assert.equal(outcome.ok, false);

        throw outcome.error;
      }
    ),
    (error) => (
      error.code === "57P01" ||
      /terminat|connection|closed/i.test(error.message)
    )
  );

  assert.equal(terminated, true);
  assert.equal(await getValue(), 30);

  const disconnectedState = await getState();

  assert.equal(disconnectedState.status, "RUNNING");
  assert.equal(disconnectedState.token, leaseF.fencingToken);

  console.log("PostgreSQL backend terminated");
  console.log("Uncommitted transaction rolled back");
  console.log("Business value remains: 30");
  console.log("Lease remains valid");
  console.log("PASS");

  console.log("\n===== 9. RECOVER DATABASE CONNECTION =====");

  const restored = await withFencedTransaction(
    pool,
    leaseF,
    async (client) => increment(client, 40)
  );

  assert.equal(restored, 70);
  assert.equal(await getValue(), 70);

  await finish(leaseF);

  console.log("Database transaction recovered");
  console.log("Committed value: 70");
  console.log("PASS");

  console.log("\n===== 10. FAILURE AUDIT AND RETRY BACKOFF =====");

  const leaseG = await claim();
  const beforeFailure = await getState();

  assert.equal(beforeFailure.consecutiveFails, 0);

  const failure = await failJobRun(
    pool,
    leaseG,
    "TEST_TRANSIENT_FAILURE",
    {
      test: "P22.1.1-E",
      retryable: true,
    }
  );

  assert.ok(failure);
  assert.equal(failure.outcome, "FAILED");

  const failedState = await getState();
  const failedAudit = await getAudit(leaseG.fencingToken);

  assert.equal(failedState.status, "IDLE");
  assert.equal(failedState.owner, null);
  assert.equal(failedState.leaseExpiresAt, null);
  assert.equal(failedState.consecutiveFails, 1);

  assert.equal(
    failedState.lastSuccessAt.getTime(),
    beforeFailure.lastSuccessAt.getTime()
  );

  assert.equal(failedAudit.status, "FAILED");
  assert.equal(
    failedAudit.errorCode,
    "TEST_TRANSIENT_FAILURE"
  );

  assert.equal(failedAudit.summaryJson.retryable, true);
  assert.ok(failedAudit.finishedAt);
  assert.ok(BigInt(failedAudit.duration) >= 0n);

  const backoff =
    failedState.nextRunAt.getTime() -
    failedState.lastFinishedAt.getTime();

  assert.ok(
    backoff >= 29990 && backoff <= 30100,
    "Unexpected first-failure retry delay"
  );

  const early = await claimOrTakeoverJob(
    pool,
    JOB_KEY,
    createSchedulerInstanceId(),
    90000
  );

  assert.equal(early, null);

  console.log("Failure audit: FAILED");
  console.log("Consecutive failures: 1");
  console.log("Retry backoff milliseconds:", backoff);
  console.log("Premature retry rejected");
  console.log("PASS");

  console.log("\n===== 11. SECOND FAILURE AND BACKOFF =====");

  // Test fixture only: advance the next run instead of
  // waiting for the full retry interval.
  const leaseH = await claim();

  const secondFailure = await failJobRun(
    pool,
    leaseH,
    "TEST_SECOND_FAILURE",
    { retryable: true }
  );

  assert.ok(secondFailure);
  assert.equal(secondFailure.outcome, "FAILED");

  const secondState = await getState();

  assert.equal(secondState.consecutiveFails, 2);

  const secondBackoff =
    secondState.nextRunAt.getTime() -
    secondState.lastFinishedAt.getTime();

  assert.ok(
    secondBackoff >= 59990 && secondBackoff <= 60100
  );

  console.log("Consecutive failures: 2");
  console.log("Second retry backoff:", secondBackoff);
  console.log("PASS");

  console.log("\n===== 12. SUCCESS RESETS FAILURE COUNTER =====");

  const leaseI = await claim();

  const finalValue = await withFencedTransaction(
    pool,
    leaseI,
    async (client) => increment(client, 30)
  );

  assert.equal(finalValue, 100);

  await finish(leaseI);

  assert.equal(await getValue(), 100);

  const finalState = await getState();

  assert.equal(finalState.consecutiveFails, 0);
  assert.equal(finalState.status, "IDLE");
  assert.equal(finalState.owner, null);

  console.log("Consecutive failures reset: 0");
  console.log("Final committed value: 100");
  console.log("PASS");

  console.log("\n===== 13. FINAL DATABASE INTEGRITY =====");

  const running = await observer.query(
    `SELECT count(*)::int AS count
     FROM scheduled_job_runs
     WHERE "status" = 'RUNNING'`
  );

  assert.equal(running.rows[0].count, 0);

  assert.equal(await getValue(), 100);

  console.log("Application exception rollback: PASS");
  console.log("SQL exception rollback: PASS");
  console.log("Mid-transaction lease expiry: PASS");
  console.log("Row-lock expiry protection: PASS");
  console.log("Connection interruption rollback: PASS");
  console.log("Connection recovery: PASS");
  console.log("Failure audit and retry backoff: PASS");
  console.log("Final business value: 100");
  console.log("Remaining RUNNING records: 0");
  console.log("PASS");
}

try {
  await main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  try {
    if (probeCreated) {
      await observer.query(
        "DROP TABLE public.p2211_transaction_probe"
      );

      console.log("Transaction probe removed");
    }
  } catch (error) {
    console.error("Probe cleanup failed:", error);
    process.exitCode = 1;
  } finally {
    await Promise.all([
      pool.end(),
      observer.end(),
    ]);
  }
}

if (!process.exitCode) {
  console.log(
    "\n===== P22.1.1-E TRANSACTION VALIDATION PASSED ====="
  );
}