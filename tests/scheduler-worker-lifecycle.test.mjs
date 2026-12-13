import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createSchedulerWorker, bindSchedulerShutdown, WorkerState } from "../lib/scheduler-worker-lifecycle.mjs";
import { createSchedulerRuntime, RuntimeOutcome } from "../lib/scheduler-runtime.mjs";

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}
function fixture(handler, overrides = {}) {
  const calls = [];
  const instanceId = "11111111-1111-4111-8111-111111111111";
  const repository = {
    async claimOrTakeoverJob(_pool, jobKey) {
      calls.push(`claim:${jobKey}`);
      return { jobKey, leaseOwner: instanceId, fencingToken: "1" };
    },
    async renewJobLease(_pool, lease) { calls.push("renew"); return lease; },
    async completeJobRun() { calls.push("complete"); return { outcome: "SUCCEEDED" }; },
    async failJobRun() { calls.push("fail"); return { outcome: "FAILED" }; },
    async withFencedTransaction(_pool, _lease, callback) { return callback({}); },
    ...overrides,
  };
  const runtime = createSchedulerRuntime({
    pool: {}, repository, instanceId,
    handlers: { "system.monitor": handler, "system.cleanup": async () => null },
  });
  return { worker: createSchedulerWorker({ runtime }), runtime, calls };
}

test("worker validates options and allows successive completed rounds", async () => {
  assert.throws(() => createSchedulerWorker(), /runtime/);
  let rounds = 0;
  const worker = createSchedulerWorker({ runtime: { async runOnce() { return ++rounds; } } });
  await assert.rejects(worker.stop({ timeoutMs: -1 }), /timeout/);
  assert.equal(worker.state, WorkerState.READY);
  assert.equal(await worker.runOnce(), 1);
  assert.equal(worker.state, WorkerState.READY);
  assert.equal(await worker.runOnce(), 2);
  assert.deepEqual(await worker.stop(), { status: "STOPPED" });
});

test("idle stop is irreversible and repeated stop is safe", async () => {
  const worker = createSchedulerWorker({ runtime: { runOnce() { assert.fail("unexpected round"); } } });
  worker.requestStop();
  await worker.whenStopped;
  assert.equal(worker.signal.aborted, true);
  assert.equal(worker.state, WorkerState.STOPPED);
  assert.deepEqual(await worker.stop(), { status: "STOPPED" });
  await assert.rejects(worker.runOnce(), /STOPPED/);
});

test("stop before queued round starts prevents any runtime invocation", async () => {
  const worker = createSchedulerWorker({ runtime: { runOnce() { assert.fail("unexpected round"); } } });
  const round = worker.runOnce();
  worker.requestStop();
  assert.deepEqual(await round, []);
  await worker.whenStopped;
  assert.equal(worker.state, WorkerState.STOPPED);
});

test("worker prevents overlapping rounds and drains active work", { timeout: 4000 }, async () => {
  const started = deferred(), release = deferred();
  const worker = createSchedulerWorker({ runtime: { async runOnce() { started.resolve(); await release.promise; return 1; } } });
  const round = worker.runOnce();
  try {
    await started.promise;
    await assert.rejects(worker.runOnce(), /RUNNING/);
    worker.requestStop();
    assert.equal(worker.state, WorkerState.STOPPING);
    await assert.rejects(worker.runOnce(), /STOPPING/);
  } finally { release.resolve(); await round; }
  await worker.whenStopped;
  assert.equal(worker.state, WorkerState.STOPPED);
});

test("drain timeout never claims the worker stopped and later drain succeeds", { timeout: 4000 }, async () => {
  const started = deferred(), release = deferred();
  const worker = createSchedulerWorker({ runtime: { async runOnce() { started.resolve(); await release.promise; } } });
  const round = worker.runOnce();
  try {
    await started.promise;
    const results = await Promise.all([worker.stop({ timeoutMs: 5 }), worker.stop({ timeoutMs: 10 })]);
    assert.deepEqual(results, [{ status: "DRAIN_TIMEOUT" }, { status: "DRAIN_TIMEOUT" }]);
    assert.equal(worker.state, WorkerState.STOPPING);
    await assert.rejects(worker.runOnce(), /STOPPING/);
  } finally { release.resolve(); await round; }
  assert.deepEqual(await worker.stop(), { status: "STOPPED" });
});

test("unexpected round rejection remains visible and lifecycle recovers", async () => {
  const worker = createSchedulerWorker({ runtime: { async runOnce() { throw new Error("synthetic round error"); } } });
  await assert.rejects(worker.runOnce(), /synthetic round error/);
  assert.equal(worker.state, WorkerState.READY);
  await worker.stop();
});

test("signal adapter requests cancellation and removes only its listeners", async () => {
  const signals = new EventEmitter();
  const other = () => {};
  signals.on("SIGTERM", other);
  const worker = createSchedulerWorker({ runtime: { runOnce() { assert.fail("unexpected round"); } } });
  const dispose = bindSchedulerShutdown(worker, { signals });
  try {
    assert.equal(signals.listenerCount("SIGINT"), 1);
    signals.emit("SIGTERM");
    signals.emit("SIGINT");
    await worker.whenStopped;
    assert.equal(worker.state, WorkerState.STOPPED);
  } finally { dispose(); dispose(); }
  assert.equal(signals.listenerCount("SIGINT"), 0);
  assert.deepEqual(signals.listeners("SIGTERM"), [other]);
});

test("stop during claim prevents handler and next claim after late response", { timeout: 4000 }, async () => {
  const started = deferred(), release = deferred();
  const { worker, calls } = fixture(async () => assert.fail("unexpected handler"), {
    async claimOrTakeoverJob(_pool, jobKey, leaseOwner) { started.resolve(); await release.promise; return { jobKey, leaseOwner, fencingToken: "1" }; },
  });
  const round = worker.runOnce();
  await started.promise;
  worker.requestStop();
  release.resolve();
  const results = await round;
  assert.equal(results.length, 1);
  assert.equal(results[0].status, RuntimeOutcome.ABANDONED);
  assert.deepEqual(calls, []);
  assert.equal(worker.state, WorkerState.STOPPED);
});

test("stop signals active handler and prohibits new transactions and next job", { timeout: 4000 }, async () => {
  const started = deferred();
  const { worker, calls } = fixture(async context => {
    started.resolve();
    if (!context.signal.aborted) await new Promise(resolve => context.signal.addEventListener("abort", resolve, { once: true }));
    await assert.rejects(context.withTransaction(async () => assert.fail("unexpected write")), /stopping/);
  });
  const round = worker.runOnce();
  await started.promise;
  assert.deepEqual(await worker.stop(), { status: "STOPPED" });
  assert.equal((await round)[0].status, RuntimeOutcome.ABANDONED);
  assert.deepEqual(calls, ["claim:system.monitor"]);
});

test("stop during protected transaction drains rollback before STOPPED", { timeout: 4000 }, async () => {
  const started = deferred(), release = deferred();
  let committed = false, rolledBack = false;
  const { worker, calls } = fixture(async context => {
    await context.withTransaction(async () => { started.resolve(); await release.promise; return 1; });
  }, { async withFencedTransaction(_pool, _lease, callback) {
    try { const result = await callback({}); committed = true; return result; }
    catch (error) { rolledBack = true; throw error; }
  } });
  const round = worker.runOnce();
  try {
    await started.promise;
    assert.deepEqual(await worker.stop({ timeoutMs: 5 }), { status: "DRAIN_TIMEOUT" });
    assert.equal(rolledBack, false);
  } finally { release.resolve(); await round; }
  assert.equal((await round)[0].status, RuntimeOutcome.ABANDONED);
  assert.equal(committed, false);
  assert.equal(rolledBack, true);
  assert.deepEqual(calls, ["claim:system.monitor"]);
  assert.equal(worker.state, WorkerState.STOPPED);
});

test("stop during finalization waits for real result and does not overwrite success", { timeout: 4000 }, async () => {
  const started = deferred(), release = deferred();
  const { worker, calls } = fixture(async () => null, {
    async completeJobRun() { started.resolve(); await release.promise; return { outcome: "SUCCEEDED" }; },
  });
  const round = worker.runOnce();
  try {
    await started.promise;
    assert.deepEqual(await worker.stop({ timeoutMs: 5 }), { status: "DRAIN_TIMEOUT" });
  } finally { release.resolve(); await round; }
  assert.equal((await round)[0].status, RuntimeOutcome.SUCCEEDED);
  assert.deepEqual(calls, ["claim:system.monitor"]);
  assert.equal(worker.state, WorkerState.STOPPED);
});

test("runtime drains detached transaction and never finalizes it as success", { timeout: 4000 }, async () => {
  const started = deferred(), release = deferred(), handlerReturned = deferred();
  let committed = false, rolledBack = false;
  const { worker, calls } = fixture(async context => {
    if (context.jobKey !== "system.monitor") return null;
    void context.withTransaction(async () => { started.resolve(); await release.promise; });
    await started.promise;
    handlerReturned.resolve();
    return null;
  }, { async withFencedTransaction(_pool, _lease, callback) {
    try { await callback({}); committed = true; }
    catch (error) { rolledBack = true; throw error; }
  } });
  const round = worker.runOnce();
  try {
    await handlerReturned.promise;
    // Let the handler return, then confirm no finalization while its transaction is pending.
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, ["claim:system.monitor"]);
    assert.equal(worker.state, WorkerState.RUNNING);
  } finally { release.resolve(); await round; }
  const results = await round;
  assert.equal(results[0].status, RuntimeOutcome.FAILED);
  assert.equal(committed, false);
  assert.equal(rolledBack, true);
  assert.deepEqual(calls, ["claim:system.monitor", "fail", "claim:system.cleanup", "complete"]);
  await worker.stop();
});
