import assert from "node:assert/strict";
import pg from "pg";
import {
  createSchedulerInstanceId,
  claimOrTakeoverJob,
  completeJobRun,
} from "../lib/scheduler-repository.mjs";
const { Pool } = pg;
const JOB_KEY = "system.monitor";
const WORKER_COUNT = 20;
const LEASE_MS = 90000;
const connectionString = process.env.P2211_TEST_URL;
assert.equal(
  process.env.P2211_ALLOW_FIXTURE,
  "scheduler-integration-only",
  "Explicit fixture permission required"
);
assert.ok(connectionString, "P2211_TEST_URL required");
const url = new URL(connectionString);
assert.equal(url.protocol, "postgresql:");
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/fixture");
assert.equal(url.username, "fixture");
assert.ok(url.port);
const pools = Array.from(
  { length: WORKER_COUNT },
  () =>
    new Pool({
      connectionString,
      max: 1,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 10000,
      application_name: "p2211-concurrency-test",
    })
);
const control = pools[0];
async function main() {
  console.log("\n===== 1. VERIFY FIXTURE DATABASE =====");
  const identity = await control.query(
    `SELECT
       current_database() AS database,
       current_user AS username,
       current_setting('server_version_num')::int AS version`
  );
  const db = identity.rows[0];
  assert.equal(db.database, "fixture");
  assert.equal(db.username, "fixture");
  assert.ok(db.version >= 170000 && db.version < 180000);
  const migrations = await control.query(
    `SELECT count(*)::int AS count
     FROM _prisma_migrations
     WHERE finished_at IS NOT NULL
       AND rolled_back_at IS NULL`
  );
  assert.equal(migrations.rows[0].count, 35);
  console.log("Fixture database verified");
  console.log("PASS");
  console.log("\n===== 2. VERIFY 20 INDEPENDENT CONNECTIONS =====");
  const connections = await Promise.all(
    pools.map((pool) =>
      pool.query("SELECT pg_backend_pid() AS pid")
    )
  );
  const backendIds = new Set(
    connections.map((result) => result.rows[0].pid)
  );
  assert.equal(backendIds.size, WORKER_COUNT);
  console.log("Independent PostgreSQL sessions:", backendIds.size);
  console.log("PASS");
  console.log("\n===== 3. PREPARE DUE JOB =====");
  const active = await control.query(
    `SELECT count(*)::int AS count
     FROM scheduled_job_runs
     WHERE "jobKey" = $1
       AND "status" = 'RUNNING'`,
    [JOB_KEY]
  );
  assert.equal(
    active.rows[0].count,
    0,
    "Existing active execution detected"
  );
  const prepared = await control.query(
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
  assert.equal(
    prepared.rowCount,
    1,
    "Fixture job must be IDLE"
  );
  const originalToken = BigInt(prepared.rows[0].token);
  console.log("Original token:", originalToken.toString());
  console.log("PASS");
  console.log("\n===== 4. CONCURRENT CLAIM =====");
  const owners = Array.from(
    { length: WORKER_COUNT },
    () => createSchedulerInstanceId()
  );
  assert.equal(new Set(owners).size, WORKER_COUNT);
  const started = performance.now();
  const attempts = await Promise.allSettled(
    pools.map((pool, index) =>
      claimOrTakeoverJob(
        pool,
        JOB_KEY,
        owners[index],
        LEASE_MS
      )
    )
  );
  const elapsed = performance.now() - started;
  const rejected = attempts.filter(
    (result) => result.status === "rejected"
  );
  if (rejected.length > 0) {
    throw new AggregateError(
      rejected.map((result) => result.reason),
      "Concurrent claims produced unexpected errors"
    );
  }
  const results = attempts.map((result) => result.value);
  const winners = results.filter((result) => result !== null);
  const losers = results.filter((result) => result === null);
  console.log("Total attempts:", results.length);
  console.log("Winners:", winners.length);
  console.log("Losers:", losers.length);
  console.log("Unexpected errors:", rejected.length);
  console.log("Elapsed milliseconds:", elapsed.toFixed(2));
  assert.equal(winners.length, 1);
  assert.equal(losers.length, WORKER_COUNT - 1);
  const winner = winners[0];
  assert.equal(winner.jobKey, JOB_KEY);
  assert.ok(owners.includes(winner.leaseOwner));
  assert.equal(winner.takeover, false);
  assert.equal(typeof winner.fencingToken, "string");
  assert.equal(
    BigInt(winner.fencingToken),
    originalToken + 1n
  );
  console.log("Winner:", winner.leaseOwner);
  console.log("Fencing token:", winner.fencingToken);
  console.log("PASS");
  console.log("\n===== 5. VERIFY DATABASE LEASE =====");
  const state = await control.query(
    `SELECT
       "status",
       "leaseOwner"::text AS owner,
       "fencingToken"::text AS token,
       "leaseExpiresAt" > clock_timestamp() AS valid
     FROM scheduled_jobs
     WHERE "jobKey" = $1`,
    [JOB_KEY]
  );
  assert.equal(state.rowCount, 1);
  assert.equal(state.rows[0].status, "RUNNING");
  assert.equal(state.rows[0].owner, winner.leaseOwner);
  assert.equal(state.rows[0].token, winner.fencingToken);
  assert.equal(state.rows[0].valid, true);
  console.log("Database lease matches winning worker");
  console.log("PASS");
  console.log("\n===== 6. VERIFY SINGLE RUNNING AUDIT =====");
  const audit = await control.query(
    `SELECT
       "instanceId"::text AS owner,
       "fencingToken"::text AS token,
       "status"
     FROM scheduled_job_runs
     WHERE "jobKey" = $1
       AND "status" = 'RUNNING'`,
    [JOB_KEY]
  );
  assert.equal(audit.rowCount, 1);
  assert.equal(audit.rows[0].owner, winner.leaseOwner);
  assert.equal(audit.rows[0].token, winner.fencingToken);
  console.log("RUNNING audit records:", audit.rowCount);
  console.log("PASS");
  console.log("\n===== 7. REJECT DUPLICATE CLAIM =====");
  const duplicate = await claimOrTakeoverJob(
    control,
    JOB_KEY,
    winner.leaseOwner,
    LEASE_MS
  );
  assert.equal(duplicate, null);
  const competitor = await claimOrTakeoverJob(
    control,
    JOB_KEY,
    createSchedulerInstanceId(),
    LEASE_MS
  );
  assert.equal(competitor, null);
  console.log("Same owner rejected");
  console.log("Different owner rejected");
  console.log("PASS");
  console.log("\n===== 8. COMPLETE WINNING EXECUTION =====");
  const completed = await completeJobRun(
    control,
    winner,
    {
      test: "P22.1.1-B",
      workers: WORKER_COUNT,
      winners: winners.length,
      losers: losers.length,
    }
  );
  assert.ok(completed);
  assert.equal(completed.outcome, "SUCCEEDED");
  assert.equal(completed.fencingToken, winner.fencingToken);
  console.log("Completion:", completed.outcome);
  console.log("PASS");
  console.log("\n===== 9. VERIFY FINAL JOB STATE =====");
  const finalState = await control.query(
    `SELECT
       "status",
       "leaseOwner",
       "leaseExpiresAt",
       "fencingToken"::text AS token,
       "consecutiveFails",
       "lastSuccessAt" IS NOT NULL AS succeeded,
       "nextRunAt" > clock_timestamp() AS scheduled
     FROM scheduled_jobs
     WHERE "jobKey" = $1`,
    [JOB_KEY]
  );
  const finalJob = finalState.rows[0];
  assert.equal(finalJob.status, "IDLE");
  assert.equal(finalJob.leaseOwner, null);
  assert.equal(finalJob.leaseExpiresAt, null);
  assert.equal(finalJob.token, winner.fencingToken);
  assert.equal(finalJob.consecutiveFails, 0);
  assert.equal(finalJob.succeeded, true);
  assert.equal(finalJob.scheduled, true);
  console.log("Final job status:", finalJob.status);
  console.log("Lease released");
  console.log("Next execution scheduled");
  console.log("PASS");
  console.log("\n===== 10. VERIFY FINAL AUDIT =====");
  const finalAudit = await control.query(
    `SELECT
       "status",
       "finishedAt" IS NOT NULL AS finished,
       "durationMs" >= 0 AS duration_valid,
       "summaryJson",
       "errorCode"
     FROM scheduled_job_runs
     WHERE "jobKey" = $1
       AND "fencingToken" = $2::bigint`,
    [JOB_KEY, winner.fencingToken]
  );
  assert.equal(finalAudit.rowCount, 1);
  const record = finalAudit.rows[0];
  assert.equal(record.status, "SUCCEEDED");
  assert.equal(record.finished, true);
  assert.equal(record.duration_valid, true);
  assert.equal(record.errorCode, null);
  assert.equal(record.summaryJson.workers, WORKER_COUNT);
  assert.equal(record.summaryJson.winners, 1);
  assert.equal(record.summaryJson.losers, 19);
  console.log("Audit status:", record.status);
  console.log("Execution summary verified");
  console.log("PASS");
  console.log("\n===== 11. REJECT EARLY RECLAIM =====");
  const earlyClaim = await claimOrTakeoverJob(
    control,
    JOB_KEY,
    createSchedulerInstanceId(),
    LEASE_MS
  );
  assert.equal(earlyClaim, null);
  console.log("Not-yet-due job correctly rejected");
  console.log("PASS");
  console.log(
    "\n===== P22.1.1-B CONCURRENCY VALIDATION PASSED ====="
  );
}
try {
  await main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await Promise.all(pools.map((pool) => pool.end()));
}