// Single-round lifecycle controller. The caller owns the runtime and pool.
// A drain timeout is a report, not proof of termination or lease release.
export const WorkerState = Object.freeze({
  READY: "READY",
  RUNNING: "RUNNING",
  STOPPING: "STOPPING",
  STOPPED: "STOPPED",
});

export function createSchedulerWorker({ runtime } = {}) {
  if (typeof runtime?.runOnce !== "function") {
    throw new TypeError("Scheduler runtime is required");
  }
  const controller = new AbortController();
  let state = WorkerState.READY;
  let active = null;
  let resolveStopped;
  const whenStopped = new Promise((resolve) => {
    resolveStopped = resolve;
  });

  function markStopped() {
    state = WorkerState.STOPPED;
    resolveStopped();
  }

  function requestStop() {
    if (state === WorkerState.STOPPING || state === WorkerState.STOPPED) return;
    state = WorkerState.STOPPING;
    controller.abort(new Error("Scheduler worker stopping"));
    if (!active) markStopped();
  }

  function runOnce() {
    if (state !== WorkerState.READY) {
      return Promise.reject(new Error(`Scheduler worker is ${state}`));
    }
    state = WorkerState.RUNNING;
    // Assign active before invoking the runtime, even if it stops synchronously.
    active = Promise.resolve()
      .then(() => {
        if (controller.signal.aborted) return [];
        return runtime.runOnce({ signal: controller.signal });
      })
      .finally(() => {
        active = null;
        if (state === WorkerState.STOPPING) markStopped();
        else state = WorkerState.READY;
      });
    return active;
  }

  async function stop({ timeoutMs = 30000 } = {}) {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > 3600000) {
      throw new TypeError("Invalid worker drain timeout");
    }
    requestStop();
    if (state === WorkerState.STOPPED) return { status: "STOPPED" };
    // Independent waiters clean up their timers; no polling or forced exit.
    let timer;
    try {
      return await Promise.race([
        whenStopped.then(() => ({ status: "STOPPED" })),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve({ status: "DRAIN_TIMEOUT" }), timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  return Object.freeze({
    runOnce,
    requestStop,
    stop,
    whenStopped,
    get state() {
      return state;
    },
    get signal() {
      return controller.signal;
    },
  });
}

// Opt-in registration. Never register signals or start a worker at import time.
export function bindSchedulerShutdown(worker, { signals = process } = {}) {
  if (
    typeof worker?.requestStop !== "function" ||
    typeof signals?.on !== "function" ||
    typeof signals?.removeListener !== "function"
  ) {
    throw new TypeError("Invalid scheduler shutdown binding");
  }
  const stop = () => worker.requestStop();
  signals.on("SIGINT", stop);
  try {
    signals.on("SIGTERM", stop);
  } catch (error) {
    signals.removeListener("SIGINT", stop);
    throw error;
  }
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    signals.removeListener("SIGINT", stop);
    signals.removeListener("SIGTERM", stop);
  };
}
