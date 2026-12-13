// Called only by the isolated fixture runner. No project DB configuration.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import * as repository from "../lib/scheduler-repository.mjs";
import { createSchedulerRuntime, RuntimeOutcome } from "../lib/scheduler-runtime.mjs";
import { createSchedulerWorker } from "../lib/scheduler-worker-lifecycle.mjs";
import { createSchedulerPoller } from "../lib/scheduler-polling.mjs";
import { fixtureEffect } from "./scheduler-fixture-effect.mjs";

function deferred() {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  void promise.catch(() => {});
  return { promise, resolve, reject };
}
async function bounded(promise, ms, label) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} exceeded deadline`)), ms);
    })]);
  } finally { clearTimeout(timer); }
}
function spawnFixtureWorker(config) {
  const child = fork(fileURLToPath(new URL("./scheduler-fixture-worker.mjs", import.meta.url)),
    ["--isolated-p229"], { stdio: ["ignore", "ignore", "ignore", "ipc"], execArgv: [], windowsHide: true });
  const ready = deferred(), result = deferred(), exited = deferred();
  const fail = () => { const err = new Error("Isolated worker failed"); ready.reject(err); result.reject(err); };
  child.on("message", message => {
    if (message?.type === "ready") ready.resolve(message);
    else if (message?.type === "result") result.resolve(message.results);
    else fail();
  });
  child.once("error", fail);
  child.once("close", (code, signal) => { fail(); exited.resolve({ code, signal }); });
  child.send({ type: "init", ...config }, err => { if (err) fail(); });
  return { child, ready: ready.promise, result: result.promise, exited: exited.promise,
    start() { child.send({ type: "start" }, err => { if (err) fail(); }); },
    async cleanup() {
      if (child.exitCode === null && child.signalCode === null && child.pid) child.kill();
      await bounded(exited.promise, 5000, "Fixture worker cleanup");
    },
  };
}

export async function runRuntimeIntegrationCases(pool, config, checkInterrupt) {
  assert.equal(config.database, "p229_fixture");
  const verified = await pool.query("SELECT current_database() AS db");
  assert.equal(verified.rows[0].db, config.database);
  await pool.query(`CREATE TABLE p229_identity (marker text PRIMARY KEY);
    CREATE TABLE p229_effects (job_key text NOT NULL, operation_key text NOT NULL, PRIMARY KEY(job_key, operation_key));
    CREATE TABLE p229_counter (id int PRIMARY KEY, value int NOT NULL);
    INSERT INTO p229_counter VALUES (1, 0)`);
  await pool.query("INSERT INTO p229_identity VALUES ($1)", [config.marker]);
  const key = "system.monitor";
  const due = async () => {
    const r = await pool.query(`UPDATE scheduled_jobs SET "nextRunAt"=clock_timestamp() WHERE "jobKey"=$1 AND status='IDLE'`, [key]);
    assert.equal(r.rowCount, 1);
  };
  const count = async () => (await pool.query("SELECT value FROM p229_counter WHERE id=1")).rows[0].value;
  const receipts = async () => (await pool.query("SELECT count(*)::int AS n FROM p229_effects")).rows[0].n;
  const record = async token => (await pool.query('SELECT * FROM scheduled_job_runs WHERE "jobKey"=$1 AND "fencingToken"=$2::bigint', [key, token])).rows[0];
  const runtime = (handler, options = {}) => createSchedulerRuntime({ pool, handlers: { [key]: handler }, executionTimeoutMs: 10000, ...options });
  const execute = async (handler, options) => {
    const worker = createSchedulerWorker({ runtime: runtime(handler, options) });
    try { return (await worker.runOnce())[0]; } finally { await worker.stop(); }
  };

  checkInterrupt();
  await due();
  const children = [];
  try {
    children.push(spawnFixtureWorker(config));
    children.push(spawnFixtureWorker(config));
    const ready = await bounded(Promise.all(children.map(c => c.ready)), 15000, "Worker readiness");
    assert.notEqual(ready[0].pid, ready[1].pid);
    assert.notEqual(ready[0].instanceId, ready[1].instanceId);
    for (const c of children) c.start();
    const results = (await bounded(Promise.all(children.map(c => c.result)), 20000, "Worker competition")).flat();
    assert.deepEqual(results.map(r => r.status).sort(), [RuntimeOutcome.NOT_CLAIMED, RuntimeOutcome.SUCCEEDED].sort());
    const winner = results.find(r => r.status === RuntimeOutcome.SUCCEEDED);
    assert.equal((await record(winner.fencingToken)).status, "SUCCEEDED");
    assert.equal(await count(), 1); assert.equal(await receipts(), 1);
    const exit = await bounded(Promise.all(children.map(c => c.exited)), 5000, "Worker exit");
    assert.ok(exit.every(r => r.code === 0 && r.signal === null));
    console.log("P22.2.7 TWO INDEPENDENT WORKER PROCESSES + SINGLE EFFECT PASS");
  } finally {
    const cleanup = await Promise.allSettled(children.map(c => c.cleanup()));
    if (cleanup.some(r => r.status === "rejected")) throw new Error("Fixture worker cleanup not verified");
  }

  checkInterrupt();
  await due();
  const started = deferred(), release = deferred();
  let oldContext;
  const old = createSchedulerWorker({ runtime: runtime(async context => {
    oldContext = context; started.resolve(); await release.promise;
    await assert.rejects(context.withTransaction(async () => assert.fail("Stale write")));
  }, { leaseMs: 1500, heartbeatMs: 200 }) });
  const oldRound = old.runOnce();
  void oldRound.catch(() => {});
  try {
    await bounded(started.promise, 5000, "Old handler start");
    const prior = { jobKey: key, leaseOwner: oldContext.instanceId, fencingToken: oldContext.fencingToken };
    old.requestStop();
    assert.deepEqual(await old.stop({ timeoutMs: 5 }), { status: "DRAIN_TIMEOUT" });
    // No artificial lease update: wait for the database's real expiry.
    let expired = false;
    for (let i = 0; i < 100 && !expired; i++) {
      checkInterrupt();
      const r = await pool.query('SELECT "leaseExpiresAt" <= clock_timestamp() AS expired FROM scheduled_jobs WHERE "jobKey"=$1', [key]);
      expired = r.rows[0].expired;
      if (!expired) await sleep(50);
    }
    assert.equal(expired, true);
    const fresh = await execute(context => fixtureEffect(context, "process-competition"));
    assert.equal(fresh.status, RuntimeOutcome.SUCCEEDED);
    assert.ok(BigInt(fresh.fencingToken) > BigInt(prior.fencingToken));
    const oldAudit = await record(prior.fencingToken);
    assert.equal(oldAudit.status, "TIMED_OUT"); assert.equal(oldAudit.errorCode, "LEASE_EXPIRED");
    await assert.rejects(repository.withFencedTransaction(pool, prior, async () => assert.fail("Stale transaction executed")), repository.LeaseLostError);
    assert.equal(await repository.completeJobRun(pool, prior), null);
    assert.equal(await count(), 1); assert.equal(await receipts(), 1);
  } finally { release.resolve(); await oldRound; await old.stop(); }
  assert.equal((await oldRound)[0].status, RuntimeOutcome.LEASE_LOST);
  console.log("P22.2.7 REAL LEASE TAKEOVER + STALE FENCING + CROSS-TOKEN DEDUP PASS");

  checkInterrupt();
  await due();
  const failed = await execute(context => fixtureEffect(context, "rollback-retry", { fail: true }));
  assert.equal(failed.status, RuntimeOutcome.FAILED);
  assert.equal(await count(), 1); assert.equal(await receipts(), 1);
  await due();
  const retry = await execute(context => fixtureEffect(context, "rollback-retry"));
  assert.equal(retry.status, RuntimeOutcome.SUCCEEDED);
  assert.equal(await count(), 2); assert.equal(await receipts(), 2);
  console.log("P22.2.8 RECEIPT AND EFFECT ROLLBACK + RETRY PASS");

  checkInterrupt();
  await due();
  const uncertain = await execute(context => fixtureEffect(context, "ambiguous-commit"), {
    repository: { ...repository, async completeJobRun(...args) {
      const result = await repository.completeJobRun(...args);
      assert.ok(result); throw new Error("Synthetic lost completion response after real commit");
    } },
  });
  assert.equal(uncertain.status, RuntimeOutcome.FINALIZE_ERROR);
  assert.equal((await record(uncertain.fencingToken)).status, "SUCCEEDED");
  assert.equal(await count(), 3); assert.equal(await receipts(), 3);
  await due();
  assert.equal((await execute(context => fixtureEffect(context, "ambiguous-commit"))).status, RuntimeOutcome.SUCCEEDED);
  assert.equal(await count(), 3); assert.equal(await receipts(), 3);
  console.log("P22.2.8 AMBIGUOUS COMPLETION + SAME-KEY REPLAY PASS");

  checkInterrupt();
  await due();
  const lostCommit = await execute(context => fixtureEffect(context, "ambiguous-effect"), {
    repository: { ...repository, async withFencedTransaction(...args) {
      await repository.withFencedTransaction(...args);
      throw new Error("Synthetic lost effect response after real commit");
    } },
  });
  assert.equal(lostCommit.status, RuntimeOutcome.FAILED);
  assert.equal(await count(), 4); assert.equal(await receipts(), 4);
  await due();
  assert.equal((await execute(context => fixtureEffect(context, "ambiguous-effect"))).status, RuntimeOutcome.SUCCEEDED);
  assert.equal(await count(), 4); assert.equal(await receipts(), 4);
  console.log("P22.2.8 AMBIGUOUS EFFECT COMMIT + SAME-KEY REPLAY PASS");

  checkInterrupt();
  await due();
  const polled = createSchedulerWorker({ runtime: runtime(context => fixtureEffect(context, "poller")) });
  const rounds = [];
  const poller = createSchedulerPoller({ worker: polled, pollIntervalMs: 10, maxBackoffMs: 50, jitterRatio: 0,
    onRound({ results }) { rounds.push(results[0].status); if (rounds.length >= 2) polled.requestStop(); } });
  // Timeout requests cancellation, then waits for actual drain, not fake success.
  const polling = poller.run();
  try { await bounded(polling, 10000, "Real polling"); }
  finally { polled.requestStop(); await polling; }
  assert.deepEqual(rounds, [RuntimeOutcome.SUCCEEDED, RuntimeOutcome.NOT_CLAIMED]);
  assert.equal(await count(), 5); assert.equal(await receipts(), 5);
  const running = await pool.query("SELECT count(*)::int AS n FROM scheduled_job_runs WHERE status='RUNNING'");
  assert.equal(running.rows[0].n, 0);
  console.log("P22.2.9 REAL POLLING + DRAIN + AUDIT INTEGRITY PASS");
}
