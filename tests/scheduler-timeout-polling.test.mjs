import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { createSchedulerRuntime, RuntimeOutcome } from "../lib/scheduler-runtime.mjs";
import { createSchedulerWorker, WorkerState } from "../lib/scheduler-worker-lifecycle.mjs";
import { createSchedulerPoller } from "../lib/scheduler-polling.mjs";
import { failJobRun, withFencedTransaction } from "../lib/scheduler-repository.mjs";

const owner = "11111111-1111-4111-8111-111111111111";
const lease = { jobKey: "system.monitor", leaseOwner: owner, fencingToken: "1" };
const bounded = { timeout: 5000 };
function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}
function aborted(signal) {
  if (signal.aborted) return Promise.resolve();
  return new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
}
function fixture(handler, options = {}, overrides = {}, secondHandler) {
  const calls = [];
  const repository = {
    async claimOrTakeoverJob(_pool, jobKey) { calls.push(`claim:${jobKey}`); return { ...lease, jobKey }; },
    async renewJobLease() { calls.push("renew"); return lease; },
    async completeJobRun() { calls.push("complete"); return { outcome: "SUCCEEDED" }; },
    async failJobRun(_pool, _lease, code) { calls.push(code); return { outcome: code === "EXECUTION_TIMEOUT" ? "TIMED_OUT" : "FAILED" }; },
    async withFencedTransaction(_pool, _lease, callback, { beforeCommit }) {
      try { const result = await callback({}); beforeCommit(); calls.push("commit"); return result; }
      catch (error) { calls.push("rollback"); throw error; }
    },
    ...overrides,
  };
  const handlers = { "system.monitor": handler };
  if (secondHandler) handlers["system.cleanup"] = secondHandler;
  const runtime = createSchedulerRuntime({ pool: {}, instanceId: owner, repository, handlers, ...options });
  return { calls, runtime, worker: createSchedulerWorker({ runtime }) };
}

test("execution timeout validates configuration", () => {
  for (const executionTimeoutMs of [0, -1, NaN, Infinity, 1.5, 3600001, "10"]) {
    assert.throws(() => fixture(async () => null, { executionTimeoutMs }), /execution timeout/);
  }
});

test("cooperative cancellation records timeout even when handler catches abort and returns success", bounded, async () => {
  const { runtime, calls } = fixture(async context => {
    await aborted(context.signal);
    assert.match(context.signal.reason.message, /execution timeout/);
    await assert.rejects(context.withTransaction(async () => assert.fail("unexpected write")), /execution timeout/);
    return { misleading: true };
  }, { executionTimeoutMs: 30 });
  const [result] = await runtime.runOnce();
  assert.equal(result.status, RuntimeOutcome.TIMED_OUT);
  assert.equal(result.errorCode, "EXECUTION_TIMEOUT");
  assert.deepEqual(calls, ["claim:system.monitor", "EXECUTION_TIMEOUT"]);
});

test("deadline is checked even when a synchronous handler blocks the timer", bounded, async () => {
  const { runtime, calls } = fixture(() => {
    const until = performance.now() + 45;
    while (performance.now() < until) { /* synthetic event-loop blocking */ }
    return null;
  }, { executionTimeoutMs: 20 });
  assert.equal((await runtime.runOnce())[0].status, RuntimeOutcome.TIMED_OUT);
  assert.deepEqual(calls, ["claim:system.monitor", "EXECUTION_TIMEOUT"]);
});

test("timeout drains noncooperative handler before finalizing or starting next job", bounded, async () => {
  const expired = deferred(), release = deferred();
  const { worker, runtime, calls } = fixture(async context => {
    await aborted(context.signal); expired.resolve(); await release.promise;
    return null;
  }, { executionTimeoutMs: 30 }, {}, async () => null);
  const round = worker.runOnce();
  try {
    await expired.promise;
    assert.equal(worker.state, WorkerState.RUNNING);
    await assert.rejects(runtime.runOnce(), /already running/);
    assert.deepEqual(calls, ["claim:system.monitor"]);
  } finally { release.resolve(); await round; }
  assert.deepEqual((await round).map(r => r.status), [RuntimeOutcome.TIMED_OUT, RuntimeOutcome.SUCCEEDED]);
  assert.deepEqual(calls, ["claim:system.monitor", "EXECUTION_TIMEOUT", "claim:system.cleanup", "complete"]);
  await worker.stop();
});

test("timeout stops renewals while an uncooperative handler is still draining", bounded, async () => {
  const expired = deferred(), release = deferred();
  const { runtime, calls } = fixture(async context => {
    await aborted(context.signal); expired.resolve(); await release.promise;
  }, { executionTimeoutMs: 80, heartbeatMs: 10 });
  const round = runtime.runOnce();
  try {
    await expired.promise;
    const before = calls.filter(c => c === "renew").length;
    assert.ok(before > 0);
    await sleep(60);
    assert.equal(calls.filter(c => c === "renew").length, before);
    assert.equal(runtime.isRunning, true);
  } finally { release.resolve(); await round; }
  assert.equal((await round)[0].status, RuntimeOutcome.TIMED_OUT);
});

test("timeout inside transaction rolls back before recording timeout", bounded, async () => {
  const { runtime, calls } = fixture(async context => {
    await context.withTransaction(async () => { await aborted(context.signal); return 1; });
  }, { executionTimeoutMs: 30 });
  assert.equal((await runtime.runOnce())[0].status, RuntimeOutcome.TIMED_OUT);
  assert.deepEqual(calls, ["claim:system.monitor", "rollback", "EXECUTION_TIMEOUT"]);
});

test("timeout while repository is between callback and commit rejects pre-commit guard", bounded, async () => {
  let signal, guardRejected = false;
  const { runtime, calls } = fixture(async context => {
    signal = context.signal;
    await context.withTransaction(async () => 42);
  }, { executionTimeoutMs: 30 }, {
    async withFencedTransaction(_pool, _lease, callback, { beforeCommit }) {
      await callback({});
      await aborted(signal);
      assert.throws(beforeCommit, /execution timeout/);
      guardRejected = true;
      throw signal.reason;
    },
  });
  assert.equal((await runtime.runOnce())[0].status, RuntimeOutcome.TIMED_OUT);
  assert.equal(guardRejected, true);
  assert.deepEqual(calls, ["claim:system.monitor", "EXECUTION_TIMEOUT"]);
});

test("timeout with lost lease or ambiguous timeout finalization never reports a confirmed timeout", bounded, async () => {
  for (const [finalize, expected] of [
    [async () => null, RuntimeOutcome.LEASE_LOST],
    [async () => { throw new Error("unknown commit response"); }, RuntimeOutcome.FINALIZE_ERROR],
  ]) {
    let attempts = 0;
    const { runtime, calls } = fixture(async context => aborted(context.signal), { executionTimeoutMs: 20 }, {
      async failJobRun(...args) { attempts++; return finalize(...args); },
    });
    assert.equal((await runtime.runOnce())[0].status, expected);
    assert.equal(attempts, 1);
    assert.deepEqual(calls, ["claim:system.monitor"]);
  }
});

test("worker stop while timed-out handler drains wins over timeout finalization", bounded, async () => {
  const expired = deferred(), release = deferred();
  const { worker, calls } = fixture(async context => {
    await aborted(context.signal); expired.resolve(); await release.promise;
  }, { executionTimeoutMs: 20 });
  const round = worker.runOnce();
  try {
    await expired.promise;
    assert.deepEqual(await worker.stop({ timeoutMs: 5 }), { status: "DRAIN_TIMEOUT" });
  } finally { release.resolve(); await round; }
  assert.equal((await round)[0].status, RuntimeOutcome.ABANDONED);
  assert.deepEqual(calls, ["claim:system.monitor"]);
});

test("a completion already submitted before deadline is drained, not contradicted", bounded, async () => {
  const submitted = deferred(), release = deferred();
  let signal;
  const { runtime, calls } = fixture(async context => { signal = context.signal; }, { executionTimeoutMs: 50 }, {
    async completeJobRun() { submitted.resolve(); await release.promise; return { outcome: "SUCCEEDED" }; },
  });
  const round = runtime.runOnce();
  try { await submitted.promise; await sleep(70); assert.equal(signal.aborted, false); }
  finally { release.resolve(); await round; }
  assert.equal((await round)[0].status, RuntimeOutcome.SUCCEEDED);
  assert.deepEqual(calls, ["claim:system.monitor"]);
});

// Exercise the real repository control flow against a synthetic pg client.
function sqlFixture() {
  const queries = [];
  let released = false;
  const pool = { async connect() { return {
    async query(sql, params) {
      queries.push({ sql, params });
      return { rowCount: 1, rows: [{ jobKey: lease.jobKey, fencingToken: "1" }] };
    },
    release() { released = true; },
  }; } };
  return { pool, queries, get released() { return released; } };
}

test("repository persists TIMED_OUT and uses existing failure retry path", async () => {
  const f = sqlFixture();
  const result = await failJobRun(f.pool, lease, "EXECUTION_TIMEOUT");
  assert.equal(result.outcome, "TIMED_OUT");
  const stateUpdate = f.queries.find(q => q.sql.includes("UPDATE scheduled_jobs"));
  assert.equal(stateUpdate.params[3], false);
  const audit = f.queries.find(q => q.sql.includes("UPDATE scheduled_job_runs"));
  assert.equal(audit.params[2], "TIMED_OUT");
  assert.equal(audit.params[4], "EXECUTION_TIMEOUT");
  assert.equal(f.queries.at(-1).sql, "COMMIT");
  assert.equal(f.released, true);
});

test("repository pre-commit rejection rolls back after final lease query", async () => {
  const f = sqlFixture();
  await assert.rejects(withFencedTransaction(f.pool, lease, async () => 1, {
    beforeCommit() { assert.match(f.queries.at(-1).sql, /leaseExpiresAt/); throw new Error("synthetic guard rejection"); },
  }), /synthetic guard rejection/);
  assert.equal(f.queries.some(q => q.sql === "COMMIT"), false);
  assert.equal(f.queries.at(-1).sql, "ROLLBACK");
  assert.equal(f.released, true);
});

function pollingFixture(round) {
  return createSchedulerWorker({ runtime: { runOnce: round } });
}

test("polling validates settings without starting worker", () => {
  const worker = pollingFixture(async () => []);
  assert.throws(() => createSchedulerPoller(), /worker/);
  for (const options of [{ pollIntervalMs: 0 }, { maxBackoffMs: 1 }, { jitterRatio: 0.6 }, { random: 1 }]) {
    assert.throws(() => createSchedulerPoller({ worker, ...options }), /polling options/);
  }
  assert.equal(worker.state, WorkerState.READY);
  worker.requestStop();
});

test("polling backs off on infrastructure errors, caps delay, resets on healthy round", bounded, async () => {
  const statuses = ["CLAIM_ERROR", "FINALIZE_ERROR", "LEASE_LOST", "CLAIM_ERROR", "FAILED", "NOT_CLAIMED", "TIMED_OUT"];
  let count = 0;
  const worker = pollingFixture(async () => [{ status: statuses[count++] }]);
  const delays = [];
  const poller = createSchedulerPoller({ worker, pollIntervalMs: 5, maxBackoffMs: 20, jitterRatio: 0,
    onRound({ delayMs, consecutiveInfrastructureFailures }) {
      delays.push([delayMs, consecutiveInfrastructureFailures]);
      if (count === statuses.length) worker.requestStop();
    },
  });
  await poller.run();
  assert.deepEqual(delays, [[10, 1], [20, 2], [20, 3], [20, 4], [5, 0], [5, 0], [5, 0]]);
  assert.equal(worker.state, WorkerState.STOPPED);
  await assert.rejects(poller.run(), /already started/);
});

test("polling jitter varies delay within configured bound", bounded, async () => {
  const worker = pollingFixture(async () => [{ status: "CLAIM_ERROR" }]);
  const samples = [0, 1, 0.5], delays = [];
  const poller = createSchedulerPoller({ worker, pollIntervalMs: 10, maxBackoffMs: 20, jitterRatio: 0.2,
    random: () => samples.shift(), onRound({ delayMs }) { delays.push(delayMs); if (delays.length === 3) worker.requestStop(); },
  });
  await poller.run();
  assert.deepEqual(delays, [20, 16, 18]);
});

test("polling sleep is interruptible without an additional claim", bounded, async () => {
  const entered = deferred();
  let count = 0;
  const worker = pollingFixture(async () => { count++; return []; });
  const poller = createSchedulerPoller({ worker, pollIntervalMs: 60000, onRound: () => entered.resolve() });
  const loop = poller.run();
  await entered.promise;
  await new Promise(resolve => setImmediate(resolve));
  poller.requestStop();
  await loop;
  assert.equal(count, 1);
  assert.equal(worker.state, WorkerState.STOPPED);
});

test("poller never overlaps rounds and shutdown drains active round", bounded, async () => {
  const started = deferred(), release = deferred();
  let count = 0;
  const worker = pollingFixture(async () => { count++; started.resolve(); await release.promise; return []; });
  const poller = createSchedulerPoller({ worker, pollIntervalMs: 1 });
  const loop = poller.run();
  try {
    await started.promise;
    await assert.rejects(poller.run(), /already started/);
    assert.deepEqual(await worker.stop({ timeoutMs: 5 }), { status: "DRAIN_TIMEOUT" });
    assert.equal(count, 1);
  } finally { release.resolve(); await loop; }
  assert.equal(count, 1);
  assert.equal(worker.state, WorkerState.STOPPED);
});

test("unexpected round rejection is surfaced and stops polling", bounded, async () => {
  const worker = pollingFixture(async () => { throw new Error("synthetic unexpected error"); });
  const poller = createSchedulerPoller({ worker });
  await assert.rejects(poller.run(), /synthetic unexpected error/);
  assert.equal(worker.state, WorkerState.STOPPED);
});

test("invalid cancellation signal is rejected before acquiring a lease", async () => {
  const { runtime, calls } = fixture(async () => assert.fail("unexpected handler"));
  await assert.rejects(runtime.runOnce({ signal: {} }), /cancellation signal/);
  assert.deepEqual(calls, []);
});

test("timeout drains pending renewal and a rejected renewal takes precedence", bounded, async () => {
  const renewing = deferred(), releaseRenewal = deferred(), expired = deferred();
  const { runtime, calls } = fixture(async context => {
    await aborted(context.signal);
    expired.resolve();
  }, { executionTimeoutMs: 100, heartbeatMs: 10 }, {
    async renewJobLease() { renewing.resolve(); await releaseRenewal.promise; return null; },
  });
  const round = runtime.runOnce();
  try {
    await renewing.promise;
    await expired.promise;
    assert.equal(runtime.isRunning, true);
    assert.deepEqual(calls, ["claim:system.monitor"]);
  } finally { releaseRenewal.resolve(); await round; }
  assert.equal((await round)[0].status, RuntimeOutcome.LEASE_LOST);
  assert.deepEqual(calls, ["claim:system.monitor"]);
});

test("uncooperative timed-out work cannot finalize after lease expiration", bounded, async () => {
  const { runtime, calls } = fixture(async context => {
    await aborted(context.signal);
    await sleep(1050);
  }, { executionTimeoutMs: 30, leaseMs: 1000 });
  assert.equal((await runtime.runOnce())[0].status, RuntimeOutcome.LEASE_LOST);
  assert.deepEqual(calls, ["claim:system.monitor"]);
});
