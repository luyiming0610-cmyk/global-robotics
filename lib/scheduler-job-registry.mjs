const JOB_KEYS = new Set([
  "system.monitor",
  "system.cleanup",
  "system.backup",
]);

// Snapshot trusted, explicitly registered handlers. Importing this module
// never starts a job, reads an environment variable, or opens a connection.
export function createSchedulerJobRegistry(handlers) {
  if (!handlers || typeof handlers !== "object" || Array.isArray(handlers)) {
    throw new TypeError("Scheduler handlers must be an object");
  }
  const prototype = Object.getPrototypeOf(handlers);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("Scheduler handlers must be a plain object");
  }

  const keys = Reflect.ownKeys(handlers);
  if (keys.length === 0) {
    throw new TypeError("At least one scheduler handler is required");
  }

  const entries = new Map();
  for (const jobKey of keys) {
    if (typeof jobKey !== "string" || !JOB_KEYS.has(jobKey)) {
      throw new TypeError(`Unknown scheduler job: ${String(jobKey)}`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(handlers, jobKey);
    if (!descriptor.enumerable || typeof descriptor.value !== "function") {
      throw new TypeError(`Invalid handler: ${jobKey}`);
    }
    entries.set(jobKey, descriptor.value);
  }

  return Object.freeze({
    size: entries.size,
    has: (jobKey) => entries.has(jobKey),
    get: (jobKey) => entries.get(jobKey),
    keys: () => entries.keys(),
    [Symbol.iterator]: () => entries.entries(),
  });
}
