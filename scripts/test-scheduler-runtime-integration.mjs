// Isolated PostgreSQL 17 fixture. No project DATABASE_URL or existing data.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { Pool } from "pg";
import { runRuntimeIntegrationCases } from "./scheduler-runtime-integration-cases.mjs";
import { createSchedulerRuntime, RuntimeOutcome } from "../lib/scheduler-runtime.mjs";
import { claimOrTakeoverJob, failJobRun, withFencedTransaction } from "../lib/scheduler-repository.mjs";

const runId = process.env.GR_P229_FIXTURE_ID ?? randomUUID();
if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(runId)) throw new Error("Invalid fixture ID");
const name = `gr-p229-${runId}`;
const label = "global-robotics.p229-fixture";
const database = "p229_fixture";
const password = randomBytes(24).toString("hex");
let pool;
let attempted = false;
let interrupted = false;
const onStop = () => { interrupted = true; };
process.on("SIGINT", onStop);
process.on("SIGTERM", onStop);

function docker(args, env = process.env) {
  return spawnSync("docker", args, { encoding: "utf8", env, timeout: 30000, windowsHide: true, maxBuffer: 1024 * 1024 });
}
function required(args, env) {
  const result = docker(args, env);
  if (result.status !== 0 || result.error) throw new Error(`Docker ${args[0]} failed; inspect the fixture and Docker engine locally`);
  return result.stdout.trim();
}
function inspectOwned() {
  const result = docker(["container", "inspect", "--format", `{{.Id}} {{index .Config.Labels "${label}"}}`, name]);
  if (result.status !== 0 || result.error) {
    if (!result.error && /no such (container|object)/i.test(result.stderr ?? "")) return null;
    throw new Error(`Cannot verify fixture ownership or absence: ${name}`);
  }
  const [id, tag] = result.stdout.trim().split(/\s+/);
  if (!/^[a-f0-9]{64}$/.test(id) || tag !== runId) throw new Error(`Fixture ownership mismatch: ${name}`);
  return id;
}
function checkInterrupt() {
  if (interrupted) throw new Error("Integration interrupted");
}
function makeRuntime(handler, executionTimeoutMs = 1000) {
  return createSchedulerRuntime({ pool, handlers: { "system.monitor": handler }, executionTimeoutMs, leaseMs: 90000 });
}
async function fixtureReady() {
  const until = Date.now() + 60000;
  while (Date.now() < until) {
    checkInterrupt();
    try {
      const result = await pool.query("SELECT current_database() AS db, current_setting('server_version_num')::int AS version");
      assert.equal(result.rows[0].db, database);
      assert.ok(result.rows[0].version >= 170000 && result.rows[0].version < 180000, "PostgreSQL 17 is required");
      return;
    } catch (error) {
      if (error.name === "AssertionError") throw error;
      await sleep(300);
    }
  }
  throw new Error("Isolated PostgreSQL did not become ready");
}
async function probe() {
  const result = await pool.query("SELECT value FROM p226_probe WHERE id=1");
  return result.rows[0].value;
}
async function job() {
  const result = await pool.query('SELECT * FROM scheduled_jobs WHERE "jobKey"=$1', ["system.monitor"]);
  return result.rows[0];
}
async function runRecord(token) {
  const result = await pool.query('SELECT * FROM scheduled_job_runs WHERE "jobKey"=$1 AND "fencingToken"=$2::bigint', ["system.monitor", token]);
  assert.equal(result.rowCount, 1);
  return result.rows[0];
}
async function makeDue() {
  await pool.query('UPDATE scheduled_jobs SET "nextRunAt"=clock_timestamp() WHERE "jobKey"=$1 AND "status"=\'IDLE\'', ["system.monitor"]);
}

try {
  required(["version", "--format", "{{.Server.Version}}"]);
  const candidates = ["postgres:17-bookworm", "postgres:17", "postgres:17-alpine"];
  let image;
  for (const candidate of candidates) {
    const result = docker(["image", "inspect", "--format", "{{.Id}}", candidate]);
    if (result.status === 0 && /^sha256:[a-f0-9]{64}$/.test(result.stdout.trim())) { image = result.stdout.trim(); break; }
  }
  if (!image) throw new Error("No local PostgreSQL 17 fixture image; run docker pull postgres:17-bookworm first");
  checkInterrupt();
  attempted = true;
  console.log(`FIXTURE START: ${name}; ownership label ${label}=${runId}`);
  required(["run", "--rm", "--detach", "--pull=never", "--name", name, "--label", `${label}=${runId}`,
    "--publish", "127.0.0.1::5432", "--env", "POSTGRES_PASSWORD", "--env", `POSTGRES_DB=${database}`, image],
  { ...process.env, POSTGRES_PASSWORD: password });
  assert.ok(inspectOwned(), "Fixture container missing");
  const binding = required(["port", name, "5432/tcp"]);
  const match = /^127\.0\.0\.1:(\d+)$/.exec(binding);
  assert.ok(match, "Expected an isolated loopback port");
  const port = Number(match[1]);
  assert.ok(port > 0 && port <= 65535);
  console.log(`ISOLATED FIXTURE: ${name}, loopback port ${port}`);
  pool = new Pool({ host: "127.0.0.1", port, database, user: "postgres", password,
    ssl: false, max: 3, connectionTimeoutMillis: 1500, statement_timeout: 8000, query_timeout: 10000 });
  pool.on("error", () => { console.error("Isolated fixture idle connection error"); });
  await fixtureReady();
  const migration = await readFile(new URL("../prisma/migrations/20261213000100_distributed_scheduler/migration.sql", import.meta.url), "utf8");
  await pool.query(migration);
  await pool.query("CREATE TABLE p226_probe (id integer PRIMARY KEY, value integer NOT NULL); INSERT INTO p226_probe VALUES (1, 0)");
  console.log("FIXTURE MIGRATION PASS");

  checkInterrupt();
  let wrote = false;
  const timeoutRuntime = makeRuntime(async context => {
    await context.withTransaction(async client => {
      await client.query("UPDATE p226_probe SET value=100 WHERE id=1");
      wrote = true;
      if (!context.signal.aborted) await new Promise(resolve => context.signal.addEventListener("abort", resolve, { once: true }));
      return { ignored: true };
    });
  });
  const [timeout] = await timeoutRuntime.runOnce();
  assert.equal(wrote, true, "Timeout probe must actually perform an uncommitted write");
  assert.equal(timeout.status, RuntimeOutcome.TIMED_OUT);
  assert.equal(timeout.errorCode, "EXECUTION_TIMEOUT");
  assert.equal(await probe(), 0);
  const timedRecord = await runRecord(timeout.fencingToken);
  assert.equal(timedRecord.status, "TIMED_OUT");
  assert.equal(timedRecord.errorCode, "EXECUTION_TIMEOUT");
  assert.equal(timedRecord.summaryJson, null);
  assert.ok(timedRecord.finishedAt);
  const failedJob = await job();
  assert.equal(failedJob.status, "IDLE");
  assert.equal(failedJob.leaseOwner, null);
  assert.equal(failedJob.leaseExpiresAt, null);
  assert.equal(failedJob.lastSuccessAt, null);
  assert.equal(failedJob.consecutiveFails, 1);
  assert.ok(failedJob.nextRunAt > failedJob.lastFinishedAt);
  console.log("REAL DATABASE TIMEOUT + ROLLBACK + AUDIT PASS");

  checkInterrupt();
  await makeDue();
  const guardLease = await claimOrTakeoverJob(pool, "system.monitor", randomUUID(), 90000);
  assert.ok(guardLease);
  await assert.rejects(withFencedTransaction(pool, guardLease, async client => {
    await client.query("UPDATE p226_probe SET value=200 WHERE id=1");
  }, { beforeCommit() { throw new Error("synthetic guard rejection"); } }), /synthetic guard rejection/);
  assert.equal(await probe(), 0);
  assert.equal((await failJobRun(pool, guardLease, "EXECUTION_FAILED")).outcome, "FAILED");
  console.log("REAL DATABASE PRE-COMMIT GUARD PASS");

  checkInterrupt();
  await makeDue();
  const successRuntime = makeRuntime(async context => {
    await context.withTransaction(client => client.query("UPDATE p226_probe SET value=1 WHERE id=1"));
    return { checked: true };
  }, 10000);
  const [success] = await successRuntime.runOnce();
  assert.equal(success.status, RuntimeOutcome.SUCCEEDED);
  assert.equal(await probe(), 1);
  assert.equal((await runRecord(success.fencingToken)).status, "SUCCEEDED");
  const recovered = await job();
  assert.equal(recovered.consecutiveFails, 0);
  assert.ok(recovered.lastSuccessAt);
  assert.equal(recovered.status, "IDLE");
  console.log("REAL DATABASE RECOVERY PASS");
  await runRuntimeIntegrationCases(pool, { port, database, password, marker: runId }, checkInterrupt);
  checkInterrupt();
} catch (error) {
  // Driver messages can include connection details; print only locally authored
  // assertion/error messages and generic driver codes, never credentials.
  console.error(error.name === "AssertionError" ? error.message :
    error.code ? `Integration error code: ${error.code}` : error.message);
  process.exitCode = 1;
} finally {
  if (pool) {
    try { await pool.end(); } catch { console.error("Fixture pool close failed"); process.exitCode = 1; }
  }
  if (attempted) {
    try {
      const id = inspectOwned();
      if (id) {
        const result = docker(["container", "rm", "--force", "--volumes", id]);
        if (result.status !== 0 && inspectOwned()) throw new Error(`Fixture cleanup failed: ${name}`);
      }
      if (inspectOwned()) throw new Error(`Fixture still exists: ${name}`);
      console.log("FIXTURE CLEANUP VERIFIED");
    } catch (error) { console.error(error.message); process.exitCode = 1; }
  }
  process.removeListener("SIGINT", onStop);
  process.removeListener("SIGTERM", onStop);
  if (interrupted) process.exitCode = 1;
}
if (!process.exitCode) console.log("P22.2.7–9 POSTGRESQL INTEGRATION PASSED");
