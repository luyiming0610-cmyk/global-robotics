import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";

import {
  createSchedulerInstanceId,
  claimOrTakeoverJob,
  renewJobLease,
  completeJobRun,
} from "../lib/scheduler-repository.mjs";

const { Pool } = pg;

const JOB_KEY = "system.monitor";

const connectionString = process.env.P2211_TEST_URL;

assert.equal(
  process.env.P2211_ALLOW_FIXTURE,
  "scheduler-integration-only"
);

assert.ok(connectionString, "Missing fixture connection");

const url = new URL(connectionString);

assert.equal(url.protocol, "postgresql:");
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.port, process.env.P2211_TEST_PORT);
assert.equal(url.pathname, "/fixture");
assert.equal(url.username, "fixture");

const pool = new Pool({
  connectionString,
  max: 5,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 10000,
  application_name: "p2211-lease-test",
});

async function getJob() {
  const result = await pool.query(
    `SELECT
       "jobKey",
       "status",
       "leaseOwner"::text AS owner,
       "fencingToken"::text AS token,
       "leaseExpiresAt" AS expires,
       "nextRunAt",
       "leaseExpiresAt" > clock_timestamp() AS valid,
       "leaseExpiresAt" <= clock_timestamp() AS expired
     FROM scheduled_jobs
     WHERE "jobKey" = $1`,
    [JOB_KEY]
  );

  assert.equal(result.rowCount, 1);

  return result.rows[0];
}

async function waitUntilExpired() {
  const deadline = performance.now() + 20000;

  while (performance.now() < deadline) {
    const job = await getJob();

    assert.equal(job.status, "RUNNING");

    if (job.expired === true) {
      return job;
    }

    await sleep(100);
  }

  throw new Error("Lease did not expire before deadline");
}

async function getAudit(token) {
  const result = await pool.query(
    `SELECT
       "status",
       "instanceId"::text AS owner,
       "fencingToken"::text AS token,
       "startedAt",
       "finishedAt",
       "durationMs" >= 0 AS duration_valid,
       "errorCode",
       "summaryJson"
     FROM scheduled_job_runs
     WHERE "jobKey" = $1
       AND "fencingToken" = $2::bigint`,
    [JOB_KEY, token]
  );

  assert.equal(result.rowCount, 1);

  return result.rows[0];
}

async function main() {
  console.log("\n===== 1. VERIFY FIXTURE DATABASE =====");

  const identity = await pool.query(
    `SELECT
       current_database() AS database,
       current_user AS username,
       current_setting('server_version_num')::int AS version`
  );

  const db = identity.rows[0];

  assert.equal(db.database, "fixture");
  assert.equal(db.username, "fixture");
  assert.ok(db.version >= 170000 && db.version < 180000);

  const migrations = await pool.query(
    `SELECT count(*)::int AS count
     FROM _prisma_migrations
     WHERE finished_at IS NOT NULL
       AND rolled_back_at IS NULL`
  );

  assert.equal(migrations.rows[0].count, 35);

  console.log("Fixture database verified");
  console.log("PASS");

  console.log("\n===== 2. PREPARE IDLE JOB =====");

  const active = await pool.query(
    `SELECT count(*)::int AS count
     FROM scheduled_job_runs
     WHERE "jobKey" = $1
       AND "status" = 'RUNNING'`,
    [JOB_KEY]
  );

  assert.equal(active.rows[0].count, 0);

  const prepared = await pool.query(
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

  assert.equal(prepared.rowCount, 1);

  const originalToken = BigInt(prepared.rows[0].token);

  console.log("Original token:", originalToken.toString());
  console.log("PASS");

  const ownerA = createSchedulerInstanceId();
  const ownerB = createSchedulerInstanceId();

  assert.notEqual(ownerA, ownerB);

  console.log("\n===== 3. WORKER A CLAIMS JOB =====");

  const leaseA = await claimOrTakeoverJob(
    pool,
    JOB_KEY,
    ownerA,
    8000
  );

  assert.ok(leaseA);
  assert.equal(leaseA.leaseOwner, ownerA);
  assert.equal(leaseA.takeover, false);

  assert.equal(
    BigInt(leaseA.fencingToken),
    originalToken + 1n
  );

  const initialJob = await getJob();

  assert.equal(initialJob.status, "RUNNING");
  assert.equal(initialJob.valid, true);
  assert.equal(initialJob.owner, ownerA);
  assert.equal(initialJob.token, leaseA.fencingToken);

  console.log("Worker A:", ownerA);
  console.log("Token A:", leaseA.fencingToken);
  console.log("Initial expiry:", initialJob.expires.toISOString());
  console.log("PASS");

  console.log("\n===== 4. VALID LEASE RENEWAL =====");

  const renewed = await renewJobLease(
    pool,
    leaseA,
    10000
  );

  assert.ok(renewed);
  assert.equal(renewed.leaseOwner, ownerA);
  assert.equal(renewed.fencingToken, leaseA.fencingToken);

  const renewedJob = await getJob();

  assert.equal(renewedJob.valid, true);
  assert.equal(renewedJob.owner, ownerA);
  assert.equal(renewedJob.token, leaseA.fencingToken);

  assert.ok(
    renewedJob.expires.getTime() >
      initialJob.expires.getTime()
  );

  console.log("Renewed expiry:", renewedJob.expires.toISOString());
  console.log(
    "Expiry extended by milliseconds:",
    renewedJob.expires.getTime() -
      initialJob.expires.getTime()
  );
  console.log("Token unchanged");
  console.log("PASS");

  console.log("\n===== 5. REJECT WRONG OWNER RENEWAL =====");

  const wrongOwner = await renewJobLease(
    pool,
    {
      ...leaseA,
      leaseOwner: ownerB,
    },
    90000
  );

  assert.equal(wrongOwner, null);

  const afterWrongOwner = await getJob();

  assert.equal(afterWrongOwner.owner, ownerA);
  assert.equal(afterWrongOwner.token, leaseA.fencingToken);
  assert.equal(
    afterWrongOwner.expires.getTime(),
    renewedJob.expires.getTime()
  );

  console.log("Wrong owner rejected");
  console.log("Lease remained unchanged");
  console.log("PASS");

  console.log("\n===== 6. REJECT PREMATURE TAKEOVER =====");

  const premature = await claimOrTakeoverJob(
    pool,
    JOB_KEY,
    ownerB,
    90000
  );

  assert.equal(premature, null);

  console.log("Worker B blocked while lease is valid");
  console.log("PASS");

  console.log("\n===== 7. SIMULATE LOST HEARTBEAT =====");

  console.log("Waiting for PostgreSQL clock to confirm expiry");

  const waitStarted = performance.now();

  const expiredJob = await waitUntilExpired();

  assert.equal(expiredJob.owner, ownerA);
  assert.equal(expiredJob.token, leaseA.fencingToken);
  assert.equal(expiredJob.valid, false);
  assert.equal(expiredJob.expired, true);

  console.log(
    "Waited milliseconds:",
    (performance.now() - waitStarted).toFixed(2)
  );

  console.log("Lease expired according to database clock");
  console.log("PASS");

  console.log("\n===== 8. REJECT EXPIRED SELF-RENEWAL =====");

  const expiredRenewal = await renewJobLease(
    pool,
    leaseA,
    90000
  );

  assert.equal(expiredRenewal, null);

  const afterExpiredRenewal = await getJob();

  assert.equal(afterExpiredRenewal.expired, true);
  assert.equal(afterExpiredRenewal.owner, ownerA);
  assert.equal(afterExpiredRenewal.token, leaseA.fencingToken);

  assert.equal(
    afterExpiredRenewal.expires.getTime(),
    expiredJob.expires.getTime()
  );

  console.log("Expired worker cannot revive its lease");
  console.log("PASS");

  console.log("\n===== 9. WORKER B TAKES OVER =====");

  const leaseB = await claimOrTakeoverJob(
    pool,
    JOB_KEY,
    ownerB,
    90000
  );

  assert.ok(leaseB);
  assert.equal(leaseB.takeover, true);
  assert.equal(leaseB.leaseOwner, ownerB);

  assert.equal(
    BigInt(leaseB.fencingToken),
    BigInt(leaseA.fencingToken) + 1n
  );

  const currentJob = await getJob();

  assert.equal(currentJob.status, "RUNNING");
  assert.equal(currentJob.owner, ownerB);
  assert.equal(currentJob.token, leaseB.fencingToken);
  assert.equal(currentJob.valid, true);

  console.log("Worker B:", ownerB);
  console.log("Token B:", leaseB.fencingToken);
  console.log("Takeover:", leaseB.takeover);
  console.log("PASS");

  console.log("\n===== 10. VERIFY TAKEOVER AUDIT =====");

  const auditA = await getAudit(leaseA.fencingToken);
  const auditB = await getAudit(leaseB.fencingToken);

  assert.equal(auditA.status, "TIMED_OUT");
  assert.equal(auditA.owner, ownerA);
  assert.equal(auditA.errorCode, "LEASE_EXPIRED");
  assert.ok(auditA.finishedAt);
  assert.equal(auditA.duration_valid, true);

  assert.equal(auditB.status, "RUNNING");
  assert.equal(auditB.owner, ownerB);
  assert.equal(auditB.finishedAt, null);
  assert.equal(auditB.errorCode, null);

  assert.equal(
    auditA.finishedAt.getTime(),
    auditB.startedAt.getTime()
  );

  const running = await pool.query(
    `SELECT count(*)::int AS count
     FROM scheduled_job_runs
     WHERE "jobKey" = $1
       AND "status" = 'RUNNING'`,
    [JOB_KEY]
  );

  assert.equal(running.rows[0].count, 1);

  console.log("Previous audit:", auditA.status);
  console.log("Previous error:", auditA.errorCode);
  console.log("New audit:", auditB.status);
  console.log("RUNNING audit count:", running.rows[0].count);
  console.log("PASS");

  console.log("\n===== 11. REJECT OLD WORKER AFTER TAKEOVER =====");

  const staleRenewal = await renewJobLease(
    pool,
    leaseA,
    90000
  );

  assert.equal(staleRenewal, null);

  const afterStale = await getJob();

  assert.equal(afterStale.owner, ownerB);
  assert.equal(afterStale.token, leaseB.fencingToken);
  assert.equal(afterStale.valid, true);

  console.log("Old worker cannot renew new worker's lease");
  console.log("PASS");

  console.log("\n===== 12. NEW WORKER COMPLETES JOB =====");

  const completed = await completeJobRun(
    pool,
    leaseB,
    {
      test: "P22.1.1-C",
      takeover: true,
      previousToken: leaseA.fencingToken,
      currentToken: leaseB.fencingToken,
    }
  );

  assert.ok(completed);
  assert.equal(completed.outcome, "SUCCEEDED");

  const finalJob = await getJob();

  assert.equal(finalJob.status, "IDLE");
  assert.equal(finalJob.owner, null);
  assert.equal(finalJob.expires, null);
  assert.equal(finalJob.token, leaseB.fencingToken);

  const finalAudit = await getAudit(leaseB.fencingToken);

  assert.equal(finalAudit.status, "SUCCEEDED");
  assert.equal(finalAudit.duration_valid, true);
  assert.equal(finalAudit.errorCode, null);
  assert.equal(finalAudit.summaryJson.takeover, true);

  const oldAudit = await getAudit(leaseA.fencingToken);

  assert.equal(oldAudit.status, "TIMED_OUT");
  assert.equal(oldAudit.errorCode, "LEASE_EXPIRED");

  const remaining = await pool.query(
    `SELECT count(*)::int AS count
     FROM scheduled_job_runs
     WHERE "jobKey" = $1
       AND "status" = 'RUNNING'`,
    [JOB_KEY]
  );

  assert.equal(remaining.rows[0].count, 0);

  console.log("Final job status:", finalJob.status);
  console.log("Final token:", finalJob.token);
  console.log("Worker A outcome:", oldAudit.status);
  console.log("Worker B outcome:", finalAudit.status);
  console.log("Remaining RUNNING records:", remaining.rows[0].count);
  console.log("PASS");

  console.log(
    "\n===== P22.1.1-C LEASE VALIDATION PASSED ====="
  );
}

try {
  await main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await pool.end();
}