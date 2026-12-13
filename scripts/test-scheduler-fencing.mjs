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
  application_name: "p2211-fencing-test",
});

const observer = new Pool({
  connectionString,
  max: 1,
  connectionTimeoutMillis: 5000,
  application_name: "p2211-fencing-observer",
});

let probeCreated = false;
let rejectedCallbacks = 0;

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
       "instanceId"::text AS owner,
       "fencingToken"::text AS token,
       "startedAt",
       "finishedAt",
       "durationMs"::text AS duration,
       "summaryJson",
       "errorCode"
     FROM scheduled_job_runs
     WHERE "jobKey" = $1
       AND "fencingToken" = $2::bigint`,
    [JOB_KEY, token]
  );

  assert.equal(result.rowCount, 1);

  return result.rows[0];
}

async function getProbe() {
  const result = await observer.query(
    `SELECT
       value,
       "lastToken"::text AS token
     FROM public.p2211_fencing_probe
     WHERE id = 1`
  );

  assert.equal(result.rowCount, 1);

  return result.rows[0];
}

async function waitUntilExpired() {
  const deadline = performance.now() + 15000;

  while (performance.now() < deadline) {
    const result = await observer.query(
      `SELECT
         "leaseExpiresAt" <= clock_timestamp() AS expired
       FROM scheduled_jobs
       WHERE "jobKey" = $1`,
      [JOB_KEY]
    );

    if (result.rows[0]?.expired === true) {
      return;
    }

    await sleep(100);
  }

  throw new Error("Lease expiry deadline exceeded");
}

async function protectedWrite(lease, amount) {
  return withFencedTransaction(
    pool,
    lease,
    async (client) => {
      const result = await client.query(
        `UPDATE public.p2211_fencing_probe
         SET
           value = value + $1::integer,
           "lastToken" = $2::bigint
         WHERE id = 1
         RETURNING value`,
        [amount, lease.fencingToken]
      );

      assert.equal(result.rowCount, 1);

      return result.rows[0].value;
    }
  );
}

async function rejectLeaseOperations(lease, label) {
  const before = await getState();
  const probeBefore = await getProbe();
  const auditBefore = await getAudit(before.token);

  const renewal = await renewJobLease(
    pool,
    lease,
    90000
  );

  assert.equal(renewal, null);

  const completion = await completeJobRun(
    pool,
    lease,
    { invalidWrite: true }
  );

  assert.equal(completion, null);

  const failure = await failJobRun(
    pool,
    lease,
    "STALE_WORKER",
    { invalidWrite: true }
  );

  assert.equal(failure, null);

  let callbackExecuted = false;

  await assert.rejects(
    async () => {
      await withFencedTransaction(
        pool,
        lease,
        async (client) => {
          callbackExecuted = true;

          await client.query(
            `UPDATE public.p2211_fencing_probe
             SET value = value + 100000
             WHERE id = 1`
          );
        }
      );
    },
    LeaseLostError
  );

  assert.equal(callbackExecuted, false);

  rejectedCallbacks += 1;

  assert.deepEqual(await getState(), before);
  assert.deepEqual(await getProbe(), probeBefore);
  assert.deepEqual(
    await getAudit(before.token),
    auditBefore
  );

  console.log(label);
  console.log("Renewal: REJECTED");
  console.log("Completion: REJECTED");
  console.log("Failure: REJECTED");
  console.log("Protected transaction: REJECTED");
  console.log("Callback executed: false");
  console.log("Database state unchanged");
  console.log("PASS");
}

async function main() {
  console.log("\n===== 1. VERIFY FIXTURE DATABASE =====");

  await verifyFixture();

  console.log("PASS");

  console.log("\n===== 2. CREATE ISOLATED BUSINESS PROBE =====");

  await observer.query(
    `CREATE TABLE public.p2211_fencing_probe (
       id integer PRIMARY KEY,
       value integer NOT NULL,
       "lastToken" bigint NOT NULL
     )`
  );

  probeCreated = true;

  await observer.query(
    `INSERT INTO public.p2211_fencing_probe
       (id, value, "lastToken")
     VALUES (1, 0, 0)`
  );

  assert.deepEqual(
    await getProbe(),
    { value: 0, token: "0" }
  );

  console.log("Initial business value: 0");
  console.log("PASS");

  console.log("\n===== 3. PREPARE IDLE JOB =====");

  const active = await observer.query(
    `SELECT count(*)::int AS count
     FROM scheduled_job_runs
     WHERE "jobKey" = $1
       AND "status" = 'RUNNING'`,
    [JOB_KEY]
  );

  assert.equal(active.rows[0].count, 0);

  const prepared = await observer.query(
    `UPDATE scheduled_jobs
     SET
       "nextRunAt" =
         clock_timestamp() - interval '1 second',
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

  console.log("\n===== 4. WORKER A CLAIMS AND WRITES =====");

  const leaseA = await claimOrTakeoverJob(
    pool,
    JOB_KEY,
    ownerA,
    4000
  );

  assert.ok(leaseA);

  assert.equal(
    BigInt(leaseA.fencingToken),
    originalToken + 1n
  );

  const firstWrite = await protectedWrite(leaseA, 10);

  assert.equal(firstWrite, 10);

  assert.deepEqual(
    await getProbe(),
    {
      value: 10,
      token: leaseA.fencingToken,
    }
  );

  console.log("Worker A token:", leaseA.fencingToken);
  console.log("Committed business value: 10");
  console.log("Independent observer verified write");
  console.log("PASS");

  console.log("\n===== 5. WAIT FOR NATURAL LEASE EXPIRY =====");

  await waitUntilExpired();

  console.log("PostgreSQL confirmed expired lease");
  console.log("PASS");

  console.log("\n===== 6. REJECT EXPIRED WORKER BEFORE TAKEOVER =====");

  await rejectLeaseOperations(
    leaseA,
    "Expired Worker A"
  );

  console.log("\n===== 7. WORKER B TAKES OVER =====");

  const leaseB = await claimOrTakeoverJob(
    pool,
    JOB_KEY,
    ownerB,
    90000
  );

  assert.ok(leaseB);
  assert.equal(leaseB.takeover, true);

  assert.equal(
    BigInt(leaseB.fencingToken),
    BigInt(leaseA.fencingToken) + 1n
  );

  const timedOutAudit = await getAudit(
    leaseA.fencingToken
  );

  assert.equal(timedOutAudit.status, "TIMED_OUT");
  assert.equal(timedOutAudit.errorCode, "LEASE_EXPIRED");

  console.log("Worker B token:", leaseB.fencingToken);
  console.log("Previous execution: TIMED_OUT");
  console.log("PASS");

  console.log("\n===== 8. REJECT STALE WORKER AFTER TAKEOVER =====");

  await rejectLeaseOperations(
    leaseA,
    "Stale Worker A after takeover"
  );

  assert.deepEqual(
    await getAudit(leaseA.fencingToken),
    timedOutAudit
  );

  console.log("\n===== 9. CORRECT OWNER WITH STALE TOKEN =====");

  await rejectLeaseOperations(
    {
      ...leaseB,
      fencingToken: leaseA.fencingToken,
    },
    "Correct owner but old fencing token"
  );

  console.log("\n===== 10. CORRECT TOKEN WITH WRONG OWNER =====");

  await rejectLeaseOperations(
    {
      ...leaseB,
      leaseOwner: ownerA,
    },
    "Correct token but wrong lease owner"
  );

  console.log("\n===== 11. CURRENT WORKER WRITES SUCCESSFULLY =====");

  const secondWrite = await protectedWrite(
    leaseB,
    20
  );

  assert.equal(secondWrite, 30);

  assert.deepEqual(
    await getProbe(),
    {
      value: 30,
      token: leaseB.fencingToken,
    }
  );

  console.log("Worker B committed business value: 30");
  console.log("Independent observer verified write");
  console.log("PASS");

  console.log("\n===== 12. COMPLETE CURRENT EXECUTION =====");

  const completed = await completeJobRun(
    pool,
    leaseB,
    {
      test: "P22.1.1-D",
      businessValue: 30,
      fencingToken: BigInt(leaseB.fencingToken),
      rejectedCallbacks,
    }
  );

  assert.ok(completed);
  assert.equal(completed.outcome, "SUCCEEDED");

  const finalJob = await getState();

  assert.equal(finalJob.status, "IDLE");
  assert.equal(finalJob.owner, null);
  assert.equal(finalJob.leaseExpiresAt, null);
  assert.equal(finalJob.token, leaseB.fencingToken);

  const finalAudit = await getAudit(
    leaseB.fencingToken
  );

  assert.equal(finalAudit.status, "SUCCEEDED");
  assert.equal(finalAudit.errorCode, null);

  assert.equal(
    finalAudit.summaryJson.fencingToken,
    leaseB.fencingToken
  );

  assert.equal(
    finalAudit.summaryJson.businessValue,
    30
  );

  console.log("Final status: IDLE");
  console.log("BigInt summary serialization verified");
  console.log("PASS");

  console.log("\n===== 13. REJECT COMPLETED LEASE REUSE =====");

  await rejectLeaseOperations(
    leaseB,
    "Previously valid but already completed lease"
  );

  console.log("\n===== 14. FINAL INTEGRITY CHECK =====");

  assert.equal(rejectedCallbacks, 5);

  assert.deepEqual(
    await getProbe(),
    {
      value: 30,
      token: leaseB.fencingToken,
    }
  );

  assert.deepEqual(
    await getAudit(leaseA.fencingToken),
    timedOutAudit
  );

  assert.deepEqual(
    await getAudit(leaseB.fencingToken),
    finalAudit
  );

  const running = await observer.query(
    `SELECT count(*)::int AS count
     FROM scheduled_job_runs
     WHERE "jobKey" = $1
       AND "status" = 'RUNNING'`,
    [JOB_KEY]
  );

  assert.equal(running.rows[0].count, 0);

  console.log("Invalid lease scenarios: 5");
  console.log("Rejected lease operations: 20");
  console.log("Rejected callbacks:", rejectedCallbacks);
  console.log("Unauthorized business writes: 0");
  console.log("Authorized business writes: 2");
  console.log("Final business value: 30");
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
        "DROP TABLE public.p2211_fencing_probe"
      );

      console.log("Isolated business probe removed");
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
    "\n===== P22.1.1-D FENCING VALIDATION PASSED ====="
  );
}