import { setTimeout as sleep } from "node:timers/promises";
import { RuntimeOutcome } from "./scheduler-runtime.mjs";

const INFRA_FAILURES = new Set([
  RuntimeOutcome.CLAIM_ERROR,
  RuntimeOutcome.FINALIZE_ERROR,
  RuntimeOutcome.LEASE_LOST,
]);

// The poller exclusively owns the worker's rounds. It does not own the pool,
// install signal handlers, or start anything at module import time.
export function createSchedulerPoller({
  worker,
  pollIntervalMs = 15000,
  maxBackoffMs = 120000,
  jitterRatio = 0.2,
  random = Math.random,
  onRound = () => {},
} = {}) {
  if (
    typeof worker?.runOnce !== "function" ||
    typeof worker?.requestStop !== "function" ||
    !(worker.signal instanceof AbortSignal) ||
    typeof worker.whenStopped?.then !== "function"
  ) {
    throw new TypeError("Scheduler worker is required");
  }
  if (
    !Number.isSafeInteger(pollIntervalMs) ||
    pollIntervalMs < 1 ||
    pollIntervalMs > 3600000 ||
    !Number.isSafeInteger(maxBackoffMs) ||
    maxBackoffMs < pollIntervalMs ||
    maxBackoffMs > 3600000 ||
    !Number.isFinite(jitterRatio) ||
    jitterRatio < 0 ||
    jitterRatio > 0.5 ||
    typeof random !== "function" ||
    typeof onRound !== "function"
  ) {
    throw new TypeError("Invalid scheduler polling options");
  }
  let started = false;

  function delayFor(failures) {
    const base = Math.min(maxBackoffMs, pollIntervalMs * 2 ** failures);
    const sample = jitterRatio === 0 ? 0 : random();
    if (!Number.isFinite(sample) || sample < 0 || sample > 1) {
      throw new TypeError("Invalid scheduler jitter sample");
    }
    // Downward-only bounded jitter retains diversity at the backoff cap.
    return Math.max(1, Math.round(base * (1 - jitterRatio * sample)));
  }

  async function run() {
    if (started) throw new Error("Scheduler poller already started");
    started = true;
    let failures = 0;
    try {
      while (!worker.signal.aborted) {
        // Wait for the actual round, including transaction/heartbeat drain.
        const results = await worker.runOnce();
        if (!Array.isArray(results)) throw new TypeError("Invalid scheduler round result");
        if (worker.signal.aborted) break;
        failures = results.some((result) => INFRA_FAILURES.has(result.status))
          ? Math.min(failures + 1, 32)
          : 0;
        const delayMs = delayFor(failures);
        await onRound({ results, consecutiveInfrastructureFailures: failures, delayMs });
        if (worker.signal.aborted) break;
        try {
          await sleep(delayMs, undefined, { signal: worker.signal });
        } catch (error) {
          if (!worker.signal.aborted || error.name !== "AbortError") throw error;
        }
      }
    } finally {
      // Unexpected round exceptions remain visible to the owner. Never retry
      // an arbitrary programming error in an endless loop.
      worker.requestStop();
      await worker.whenStopped;
    }
  }

  return Object.freeze({ run, requestStop: () => worker.requestStop() });
}
