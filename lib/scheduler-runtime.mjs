import * as defaultRepository from "./scheduler-repository.mjs";
import { performance } from "node:perf_hooks";
import { createLeaseHeartbeat } from "./scheduler-lease-heartbeat.mjs";

import {
  createSchedulerInstanceId,
  LeaseLostError,
} from "./scheduler-repository.mjs";

import { createSchedulerJobRegistry } from "./scheduler-job-registry.mjs";

const OWNER_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const REQUIRED_METHODS = [
  "claimOrTakeoverJob",
  "renewJobLease",
  "completeJobRun",
  "failJobRun",
  "withFencedTransaction",
];

export const RuntimeOutcome = Object.freeze({
  NOT_CLAIMED: "NOT_CLAIMED",
  CLAIM_ERROR: "CLAIM_ERROR",
  SUCCEEDED: "SUCCEEDED",
  FAILED: "FAILED",
  TIMED_OUT: "TIMED_OUT",
  LEASE_LOST: "LEASE_LOST",
  FINALIZE_ERROR: "FINALIZE_ERROR",
  ABANDONED: "ABANDONED",
});

function validateOptions({
  pool,
  repository,
  instanceId,
  leaseMs,
}) {
  if (!pool) {
    throw new TypeError("Database pool is required");
  }

  if (
    typeof instanceId !== "string" ||
    !OWNER_PATTERN.test(instanceId)
  ) {
    throw new TypeError("Invalid scheduler instance ID");
  }

  if (
    !Number.isSafeInteger(leaseMs) ||
    leaseMs < 1000 ||
    leaseMs > 3600000
  ) {
    throw new TypeError("Invalid lease duration");
  }

  for (const method of REQUIRED_METHODS) {
    if (typeof repository?.[method] !== "function") {
      throw new TypeError(`Missing repository method: ${method}`);
    }
  }
}

function outcome(jobKey, status, lease = null, errorCode = null) {
  return {
    jobKey,
    status,
    fencingToken: lease ? String(lease.fencingToken) : null,
    errorCode,
  };
}

// A timer delivers cancellation while asynchronous work is pending; the
// monotonic check also catches a deadline crossed while the event loop is busy.
function createExecutionDeadline(timeoutMs) {
  const controller = new AbortController();
  const deadline = performance.now() + timeoutMs;
  let timer;
  function check() {
    if (!controller.signal.aborted && performance.now() >= deadline) {
      controller.abort(new Error("Scheduler execution timeout"));
    }
    return controller.signal.aborted;
  }
  function arm() {
    if (!check()) timer = setTimeout(arm, Math.max(1, Math.ceil(deadline - performance.now())));
  }
  arm();
  return { signal: controller.signal, check, dispose: () => clearTimeout(timer) };
}

export function createSchedulerRuntime({
  pool,
  handlers,
  repository = defaultRepository,
  instanceId = createSchedulerInstanceId(),
  leaseMs = 90000,
  heartbeatMs = Math.floor(leaseMs / 3),
  executionTimeoutMs = 300000,
} = {}) {
  validateOptions({
    pool,
    repository,
    instanceId,
    leaseMs,
  });

  if (!Number.isSafeInteger(heartbeatMs) || heartbeatMs < 1 ||
      heartbeatMs > Math.floor(leaseMs / 3)) {
    throw new TypeError("Invalid scheduler heartbeat interval");
  }

  if (!Number.isSafeInteger(executionTimeoutMs) || executionTimeoutMs < 1 ||
      executionTimeoutMs > 3600000) {
    throw new TypeError("Invalid scheduler execution timeout");
  }
  const registry = createSchedulerJobRegistry(handlers);

  let running = false;

  async function finalize(jobKey, lease, success, summary, errorCode = "EXECUTION_FAILED") {
    try {
      const result = success
        ? await repository.completeJobRun(
            pool,
            lease,
            summary
          )
        : await repository.failJobRun(
            pool,
            lease,
            errorCode,
            null
          );

      if (!result) {
        return outcome(
          jobKey,
          RuntimeOutcome.LEASE_LOST,
          lease,
          "LEASE_LOST"
        );
      }

      return outcome(
        jobKey,
        success
          ? RuntimeOutcome.SUCCEEDED
          : errorCode === "EXECUTION_TIMEOUT" ? RuntimeOutcome.TIMED_OUT : RuntimeOutcome.FAILED,
        lease,
        success ? null : errorCode
      );

    } catch (error) {
      if (error instanceof LeaseLostError) {
        return outcome(
          jobKey,
          RuntimeOutcome.LEASE_LOST,
          lease,
          "LEASE_LOST"
        );
      }

      // A finalization error may mean the database committed
      // but the client did not receive confirmation.
      // Never issue a contradictory failure update.

      return outcome(
        jobKey,
        RuntimeOutcome.FINALIZE_ERROR,
        lease,
        "FINALIZE_ERROR"
      );
    }
  }

  async function executeJob(jobKey, handler, signal) {
    let lease;
    const claimStartedAt = performance.now();

    try {
      lease = await repository.claimOrTakeoverJob(
        pool,
        jobKey,
        instanceId,
        leaseMs
      );

    } catch {
      return outcome(
        jobKey,
        RuntimeOutcome.CLAIM_ERROR,
        null,
        "CLAIM_ERROR"
      );
    }

    if (!lease) {
      return outcome(
        jobKey,
        RuntimeOutcome.NOT_CLAIMED
      );
    }

    if (signal?.aborted) {
      return outcome(
        jobKey,
        RuntimeOutcome.ABANDONED,
        lease,
        "WORKER_STOPPING"
      );
    }

    const execution = createExecutionDeadline(executionTimeoutMs);
    const workSignal = signal ? AbortSignal.any([signal, execution.signal]) : execution.signal;
    const heartbeat = createLeaseHeartbeat({
      renew: () => repository.renewJobLease(pool, lease, leaseMs),
      leaseMs,
      heartbeatMs,
      claimStartedAt,
      signal: workSignal,
    });
    const handlerSignal = AbortSignal.any([workSignal, heartbeat.signal]);

    if (heartbeat.isLost) {
      execution.dispose();
      await heartbeat.stop();
      return outcome(jobKey, RuntimeOutcome.LEASE_LOST, lease, "LEASE_LOST");
    }

    let handlerOpen = true;
    const pendingTransactions = new Set();

    function assertActive() {
      if (!handlerOpen) {
        throw new Error("Scheduler handler context is closed");
      }

      if (heartbeat.isLost) throw new LeaseLostError();
      execution.check();
      handlerSignal.throwIfAborted();
    }

    const context = Object.freeze({
      jobKey,
      instanceId,
      fencingToken: String(lease.fencingToken),
      scheduledFor: lease.nextRunAt == null ? null : new Date(lease.nextRunAt).toISOString(),
      previousSuccessAt: lease.lastSuccessAt == null ? null : new Date(lease.lastSuccessAt).toISOString(),
      signal: handlerSignal,

      withTransaction(callback) {
        const operation = (async () => {
          if (typeof callback !== "function") {
            throw new TypeError("Transaction callback required");
          }
          assertActive();
          try {
            return await repository.withFencedTransaction(
              pool,
              lease,
              async (client) => {
                assertActive();
                const result = await callback(client);
                assertActive();
                return result;
              },
              { beforeCommit: assertActive }
            );
          } catch (error) {
            if (error instanceof LeaseLostError) heartbeat.lose();
            throw error;
          }
        })();
        pendingTransactions.add(operation);
        const remove = () => { pendingTransactions.delete(operation); };
        // Track both outcomes without creating an unhandled rejection.
        void operation.then(remove, remove);
        return operation;
      },
    });

    let summary;
    let handlerError;
    let failed = false;

    try {
      assertActive();
      summary = await handler(context);

    } catch (error) {
      failed = true;
      handlerError = error;

    } finally {
      handlerOpen = false;
      // A handler must await its transactions. Never report the round as
      // drained or successful while a detached transaction is still active.
      if (pendingTransactions.size) {
        failed = true;
        await Promise.allSettled([...pendingTransactions]);
      }
      // Drain an outstanding renewal before any completion/failure update.
      try {
        await heartbeat.stop();
      } finally {
        execution.check();
        execution.dispose();
      }
    }

    if (heartbeat.isLost || handlerError instanceof LeaseLostError) {
      return outcome(
        jobKey,
        RuntimeOutcome.LEASE_LOST,
        lease,
        "LEASE_LOST"
      );
    }

    if (signal?.aborted) {
      return outcome(
        jobKey,
        RuntimeOutcome.ABANDONED,
        lease,
        "WORKER_STOPPING"
      );
    }

    if (execution.signal.aborted) {
      return finalize(jobKey, lease, false, null, "EXECUTION_TIMEOUT");
    }

    if (failed) {
      return finalize(
        jobKey,
        lease,
        false,
        null
      );
    }

    return finalize(
      jobKey,
      lease,
      true,
      summary ?? null
    );
  }

  async function runOnce({ signal } = {}) {
    if (signal != null && !(signal instanceof AbortSignal)) {
      throw new TypeError("Invalid scheduler cancellation signal");
    }
    if (running) {
      throw new Error("Scheduler runtime already running");
    }

    running = true;

    try {
      const results = [];

      for (const [jobKey, handler] of registry) {
        if (signal?.aborted) break;

        const result = await executeJob(
          jobKey,
          handler,
          signal
        );

        results.push(result);
      }

      return results;

    } finally {
      running = false;
    }
  }

  return Object.freeze({
    instanceId,
    jobKeys: Object.freeze([...registry.keys()]),
    runOnce,

    get isRunning() {
      return running;
    },
  });
}