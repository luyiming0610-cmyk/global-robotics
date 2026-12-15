import { LeaseLostError } from "./scheduler-repository.mjs";
import { performance } from "node:perf_hooks";

// The database remains the authority. A monotonic local deadline is only a
// conservative fail-closed guard; it never extends the database lease.
export function createLeaseHeartbeat({ renew, leaseMs, heartbeatMs, claimStartedAt, signal }) {
  if (
    typeof renew !== "function" ||
    !Number.isSafeInteger(leaseMs) ||
    leaseMs < 1000 ||
    leaseMs > 3600000 ||
    !Number.isSafeInteger(heartbeatMs) ||
    heartbeatMs < 1 ||
    heartbeatMs > Math.floor(leaseMs / 3) ||
    !Number.isFinite(claimStartedAt) ||
    claimStartedAt > performance.now()
  ) {
    throw new TypeError("Invalid scheduler heartbeat options");
  }
  const controller = new AbortController();
  let deadline = claimStartedAt + leaseMs;
  let renewTimer;
  let expiryTimer;
  let pending;
  let stopped = false;
  let lost = false;

  function clearTimers() {
    clearTimeout(renewTimer);
    clearTimeout(expiryTimer);
  }
  function lose() {
    if (lost) return;
    lost = true;
    clearTimers();
    controller.abort(new LeaseLostError());
  }
  function checkDeadline() {
    if (performance.now() >= deadline) lose();
    return lost;
  }
  function armExpiry() {
    clearTimeout(expiryTimer);
    if (stopped || checkDeadline()) return;
    expiryTimer = setTimeout(
      () => {
        if (!checkDeadline()) armExpiry();
      },
      Math.max(1, Math.ceil(deadline - performance.now())),
    );
  }
  function schedule() {
    if (stopped || checkDeadline()) return;
    renewTimer = setTimeout(
      () => {
        if (stopped || checkDeadline()) return;
        pending = renewOnce().finally(() => {
          pending = undefined;
          schedule();
        });
      },
      Math.min(heartbeatMs, Math.max(1, Math.floor((deadline - performance.now()) / 2))),
    );
  }
  async function renewOnce() {
    const started = performance.now();
    try {
      const renewed = await renew();
      // A late response cannot resurrect a locally expired lease.
      if (!renewed || checkDeadline()) {
        lose();
        return;
      }
      deadline = started + leaseMs;
      if (!checkDeadline()) armExpiry();
    } catch {
      // An ambiguous renewal is not permission to continue working.
      lose();
    }
  }
  function stopScheduling() {
    stopped = true;
    clearTimers();
    signal?.removeEventListener("abort", stopScheduling);
  }
  async function stop() {
    stopScheduling();
    await pending;
    checkDeadline();
  }
  if (signal?.aborted) stopScheduling();
  else signal?.addEventListener("abort", stopScheduling, { once: true });
  armExpiry();
  schedule();
  return Object.freeze({
    signal: controller.signal,
    lose,
    stop,
    get isLost() {
      return checkDeadline();
    },
  });
}
