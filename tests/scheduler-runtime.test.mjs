import test from "node:test";
import assert from "node:assert/strict";

import {
  createSchedulerRuntime,
  RuntimeOutcome,
} from "../lib/scheduler-runtime.mjs";

import {
  LeaseLostError,
} from "../lib/scheduler-repository.mjs";

const INSTANCE_ID =
  "11111111-1111-4111-8111-111111111111";

function makeFixture(overrides = {}) {
  const calls = [];
  const pool = {};
  const client = {};

  const repository = {
    async claimOrTakeoverJob(
      receivedPool,
      jobKey,
      ownerId,
      leaseMs
    ) {
      assert.equal(receivedPool, pool);
      assert.equal(ownerId, INSTANCE_ID);
      assert.equal(leaseMs, 90000);

      calls.push(["claim", jobKey]);

      return {
        jobKey,
        leaseOwner: ownerId,
        fencingToken: "1",
      };
    },

    async renewJobLease(receivedPool, lease, leaseMs) {
      assert.equal(receivedPool, pool);
      assert.equal(leaseMs, 90000);
      return lease;
    },

    async completeJobRun(
      receivedPool,
      lease,
      summary
    ) {
      assert.equal(receivedPool, pool);

      calls.push([
        "complete",
        lease.jobKey,
        summary,
      ]);

      return {
        outcome: "SUCCEEDED",
      };
    },

    async failJobRun(
      receivedPool,
      lease,
      errorCode
    ) {
      assert.equal(receivedPool, pool);

      calls.push([
        "fail",
        lease.jobKey,
        errorCode,
      ]);

      return {
        outcome: "FAILED",
      };
    },

    async withFencedTransaction(
      receivedPool,
      lease,
      callback
    ) {
      assert.equal(receivedPool, pool);

      calls.push([
        "transaction",
        lease.jobKey,
      ]);

      return callback(client);
    },

    ...overrides,
  };

  function create(handlers) {
    return createSchedulerRuntime({
      pool,
      handlers,
      repository,
      instanceId: INSTANCE_ID,
    });
  }

  return {
    calls,
    pool,
    client,
    create,
  };
}

test("runtime rejects invalid or unknown handlers", () => {
  const fixture = makeFixture();

  assert.throws(
    () => fixture.create({}),
    /At least one/
  );

  assert.throws(
    () => fixture.create({
      unknown: async () => {},
    }),
    /Unknown scheduler job/
  );

  assert.throws(
    () => fixture.create({
      "system.monitor": true,
    }),
    /Invalid handler/
  );
});

test("runtime executes a claimed job successfully", async () => {
  const fixture = makeFixture();

  const runtime = fixture.create({
    "system.monitor": async (context) => {
      assert.equal(
        context.jobKey,
        "system.monitor"
      );

      assert.equal(
        context.instanceId,
        INSTANCE_ID
      );

      assert.equal(
        context.fencingToken,
        "1"
      );

      return {
        checked: 5,
      };
    },
  });

  const results = await runtime.runOnce();

  assert.equal(
    results[0].status,
    RuntimeOutcome.SUCCEEDED
  );

  assert.deepEqual(fixture.calls, [
    ["claim", "system.monitor"],
    ["complete", "system.monitor", { checked: 5 }],
  ]);

  assert.equal(runtime.isRunning, false);
});

test("runtime does not execute an unclaimed job", async () => {
  const fixture = makeFixture({
    async claimOrTakeoverJob() {
      return null;
    },
  });

  let executed = false;

  const runtime = fixture.create({
    "system.monitor": async () => {
      executed = true;
    },
  });

  const results = await runtime.runOnce();

  assert.equal(executed, false);

  assert.equal(
    results[0].status,
    RuntimeOutcome.NOT_CLAIMED
  );

  assert.deepEqual(fixture.calls, []);
});

test("runtime records handler failure", async () => {
  const fixture = makeFixture();

  const runtime = fixture.create({
    "system.monitor": async () => {
      throw new Error("Synthetic failure");
    },
  });

  const results = await runtime.runOnce();

  assert.equal(
    results[0].status,
    RuntimeOutcome.FAILED
  );

  assert.deepEqual(fixture.calls, [
    ["claim", "system.monitor"],
    ["fail", "system.monitor", "EXECUTION_FAILED"],
  ]);
});

test("runtime uses the fenced transaction context", async () => {
  const fixture = makeFixture();

  const runtime = fixture.create({
    "system.monitor": async (context) => {
      const value = await context.withTransaction(
        async (client) => {
          assert.equal(client, fixture.client);
          return 42;
        }
      );

      return { value };
    },
  });

  const results = await runtime.runOnce();

  assert.equal(
    results[0].status,
    RuntimeOutcome.SUCCEEDED
  );

  assert.deepEqual(fixture.calls, [
    ["claim", "system.monitor"],
    ["transaction", "system.monitor"],
    ["complete", "system.monitor", { value: 42 }],
  ]);
});

test("runtime does not finalize a lost lease", async () => {
  const fixture = makeFixture({
    async withFencedTransaction() {
      throw new LeaseLostError();
    },
  });

  const runtime = fixture.create({
    "system.monitor": async (context) => {
      await context.withTransaction(
        async () => 42
      );
    },
  });

  const results = await runtime.runOnce();

  assert.equal(
    results[0].status,
    RuntimeOutcome.LEASE_LOST
  );

  assert.deepEqual(fixture.calls, [
    ["claim", "system.monitor"],
  ]);
});

test("runtime recognizes a rejected completion", async () => {
  const fixture = makeFixture({
    async completeJobRun() {
      return null;
    },
  });

  const runtime = fixture.create({
    "system.monitor": async () => ({
      checked: 1,
    }),
  });

  const results = await runtime.runOnce();

  assert.equal(
    results[0].status,
    RuntimeOutcome.LEASE_LOST
  );
});

test("runtime never reports failure after ambiguous completion", async () => {
  const fixture = makeFixture({
    async completeJobRun() {
      throw new Error(
        "Synthetic lost database response"
      );
    },
  });

  const runtime = fixture.create({
    "system.monitor": async () => ({
      checked: 1,
    }),
  });

  const results = await runtime.runOnce();

  assert.equal(
    results[0].status,
    RuntimeOutcome.FINALIZE_ERROR
  );

  assert.deepEqual(fixture.calls, [
    ["claim", "system.monitor"],
  ]);
});

test("runtime continues after a claim error", async () => {
  const fixture = makeFixture({
    async claimOrTakeoverJob(
      pool,
      jobKey,
      ownerId
    ) {
      if (jobKey === "system.monitor") {
        throw new Error(
          "Synthetic connection error"
        );
      }

      return {
        jobKey,
        leaseOwner: ownerId,
        fencingToken: "2",
      };
    },
  });

  const runtime = fixture.create({
    "system.monitor": async () => ({
      checked: 1,
    }),

    "system.cleanup": async () => ({
      synthetic: true,
    }),
  });

  const results = await runtime.runOnce();

  assert.deepEqual(
    results.map(result => result.status),
    [
      RuntimeOutcome.CLAIM_ERROR,
      RuntimeOutcome.SUCCEEDED,
    ]
  );
});

test("runtime prevents overlapping execution rounds", async () => {
  const fixture = makeFixture();

  let release;
  let markStarted;

  const gate = new Promise(resolve => {
    release = resolve;
  });

  const started = new Promise(resolve => {
    markStarted = resolve;
  });

  const runtime = fixture.create({
    "system.monitor": async () => {
      markStarted();
      await gate;
      return null;
    },
  });

  const first = runtime.runOnce();

  await started;

  try {
    assert.equal(runtime.isRunning, true);

    await assert.rejects(
      runtime.runOnce(),
      /already running/
    );

  } finally {
    release();
    await first;
  }

  assert.equal(runtime.isRunning, false);
});

test("runtime does not claim jobs after cancellation", async () => {
  const fixture = makeFixture();

  const controller = new AbortController();

  controller.abort();

  const runtime = fixture.create({
    "system.monitor": async () => {
      assert.fail("Handler must not execute");
    },
  });

  const results = await runtime.runOnce({
    signal: controller.signal,
  });

  assert.deepEqual(results, []);
  assert.deepEqual(fixture.calls, []);
});

test("runtime abandons an interrupted job without finalization", async () => {
  const fixture = makeFixture();

  const controller = new AbortController();

  const runtime = fixture.create({
    "system.monitor": async () => {
      controller.abort();
      return { synthetic: true };
    },

    "system.cleanup": async () => {
      assert.fail("Next job must not execute");
    },
  });

  const results = await runtime.runOnce({
    signal: controller.signal,
  });

  assert.equal(results.length, 1);

  assert.equal(
    results[0].status,
    RuntimeOutcome.ABANDONED
  );

  assert.deepEqual(fixture.calls, [
    ["claim", "system.monitor"],
  ]);
});

test("runtime rejects transaction use after handler completion", async () => {
  const fixture = makeFixture();

  let savedContext;

  const runtime = fixture.create({
    "system.monitor": async (context) => {
      savedContext = context;
      return null;
    },
  });

  await runtime.runOnce();

  await assert.rejects(
    savedContext.withTransaction(
      async () => 42
    ),
    /context is closed/
  );
});