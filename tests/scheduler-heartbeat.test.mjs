import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { performance } from "node:perf_hooks";
import { createSchedulerRuntime, RuntimeOutcome } from "../lib/scheduler-runtime.mjs";
import { createLeaseHeartbeat } from "../lib/scheduler-lease-heartbeat.mjs";
import { LeaseLostError } from "../lib/scheduler-repository.mjs";

const instanceId = "11111111-1111-4111-8111-111111111111";
const lease = { jobKey: "system.monitor", leaseOwner: instanceId, fencingToken: "1" };
function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}
function abortObserved(signal) {
  if (signal.aborted) return Promise.resolve();
  return new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
}
function fixture(handler, overrides = {}, options = {}) {
  const calls = [];
  const pool = {};
  const repository = {
    async claimOrTakeoverJob() { calls.push("claim"); return lease; },
    async renewJobLease(receivedPool, receivedLease, ms) {
      assert.equal(receivedPool, pool);
      assert.equal(receivedLease, lease);
      assert.equal(ms, 1000);
      calls.push("renew");
      return lease;
    },
    async completeJobRun() { calls.push("complete"); return { outcome: "SUCCEEDED" }; },
    async failJobRun() { calls.push("fail"); return { outcome: "FAILED" }; },
    async withFencedTransaction(_pool, _lease, callback) { return callback({}); },
    ...overrides,
  };
  const runtime = createSchedulerRuntime({
    pool, repository, instanceId, leaseMs: 1000, heartbeatMs: 10,
    handlers: { "system.monitor": handler }, ...options,
  });
  return { runtime, calls };
}

test("heartbeat rejects invalid interval and missing renew method", () => {
  assert.throws(() => fixture(async () => null, {}, { heartbeatMs: 334 }), /heartbeat/i);
  assert.throws(() => fixture(async () => null, { renewJobLease: undefined }), /renewJobLease/);
});

test("heartbeat renews a running handler and stops before completion", { timeout: 4000 }, async () => {
  const renewed = deferred();
  let renewCount = 0;
  const { runtime, calls } = fixture(async () => { await renewed.promise; return null; }, {
    async renewJobLease(_pool, receivedLease, ms) {
      assert.equal(receivedLease, lease);
      assert.equal(ms, 1000);
      renewCount++;
      if (renewCount === 2) renewed.resolve();
      return lease;
    },
  });
  const [result] = await runtime.runOnce();
  assert.equal(result.status, RuntimeOutcome.SUCCEEDED);
  assert.equal(renewCount, 2);
  await sleep(40);
  assert.equal(renewCount, 2);
  assert.deepEqual(calls, ["claim", "complete"]);
});

test("renewal rejection aborts the handler and prevents finalization", { timeout: 4000 }, async () => {
  const { runtime, calls } = fixture(async context => {
    await abortObserved(context.signal);
    assert.ok(context.signal.reason instanceof LeaseLostError);
    await assert.rejects(context.withTransaction(async () => assert.fail("stale write")), LeaseLostError);
  }, { async renewJobLease() { return null; } });
  const [result] = await runtime.runOnce();
  assert.equal(result.status, RuntimeOutcome.LEASE_LOST);
  assert.deepEqual(calls, ["claim"]);
});

test("ambiguous renewal error fails closed even if handler returns success", { timeout: 4000 }, async () => {
  const { runtime, calls } = fixture(async context => {
    await abortObserved(context.signal);
    return { ignored: true };
  }, { async renewJobLease() { throw new Error("database unavailable"); } });
  const [result] = await runtime.runOnce();
  assert.equal(result.status, RuntimeOutcome.LEASE_LOST);
  assert.deepEqual(calls, ["claim"]);
});

test("renewals never overlap and finalization waits for in-flight renewal", { timeout: 4000 }, async () => {
  const started = deferred();
  const release = deferred();
  const finished = deferred();
  let attempts = 0;
  const { runtime, calls } = fixture(async () => {
    await started.promise;
    await finished.promise;
  }, { async renewJobLease() { attempts++; started.resolve(); await release.promise; return lease; } });
  const run = runtime.runOnce();
  try {
    await started.promise;
    await sleep(40);
    assert.equal(attempts, 1);
    finished.resolve();
    await sleep(20);
    assert.deepEqual(calls, ["claim"]);
  } finally { finished.resolve(); release.resolve(); await run; }
  assert.equal((await run)[0].status, RuntimeOutcome.SUCCEEDED);
  assert.equal(attempts, 1);
  assert.deepEqual(calls, ["claim", "complete"]);
});

test("lost renewal while draining prevents success update", { timeout: 4000 }, async () => {
  const started = deferred();
  const release = deferred();
  const { runtime, calls } = fixture(async () => { await started.promise; }, {
    async renewJobLease() { started.resolve(); await release.promise; return null; },
  });
  const run = runtime.runOnce();
  await started.promise;
  release.resolve();
  assert.equal((await run)[0].status, RuntimeOutcome.LEASE_LOST);
  assert.deepEqual(calls, ["claim"]);
});

test("parent cancellation stops renewal and abandons job", { timeout: 4000 }, async () => {
  const controller = new AbortController();
  let attempts = 0;
  const { runtime, calls } = fixture(async context => {
    controller.abort();
    assert.equal(context.signal.aborted, true);
    await sleep(35);
  }, { async renewJobLease() { attempts++; return lease; } });
  const [result] = await runtime.runOnce({ signal: controller.signal });
  assert.equal(result.status, RuntimeOutcome.ABANDONED);
  assert.equal(attempts, 0);
  assert.deepEqual(calls, ["claim"]);
});

test("caught fenced transaction lease loss still prevents finalization", async () => {
  const { runtime, calls } = fixture(async context => {
    await assert.rejects(context.withTransaction(async () => null), LeaseLostError);
    assert.equal(context.signal.aborted, true);
    return { ignored: true };
  }, { async withFencedTransaction() { throw new LeaseLostError(); } });
  assert.equal((await runtime.runOnce())[0].status, RuntimeOutcome.LEASE_LOST);
  assert.deepEqual(calls, ["claim"]);
});

test("already expired conservative deadline does not renew", async () => {
  let attempts = 0;
  const heartbeat = createLeaseHeartbeat({
    leaseMs: 1000, heartbeatMs: 10, claimStartedAt: performance.now() - 1001,
    renew: async () => { attempts++; return lease; },
  });
  try {
    assert.equal(heartbeat.isLost, true);
    assert.equal(heartbeat.signal.aborted, true);
    assert.equal(attempts, 0);
  } finally { await heartbeat.stop(); }
});

test("late successful renewal cannot revive expired heartbeat", { timeout: 4000 }, async () => {
  const started = deferred();
  const release = deferred();
  const heartbeat = createLeaseHeartbeat({
    leaseMs: 1000, heartbeatMs: 10, claimStartedAt: performance.now(),
    renew: async () => { started.resolve(); await release.promise; return lease; },
  });
  try {
    await started.promise;
    await abortObserved(heartbeat.signal);
    assert.equal(heartbeat.isLost, true);
  } finally { release.resolve(); await heartbeat.stop(); }
  assert.equal(heartbeat.isLost, true);
});
