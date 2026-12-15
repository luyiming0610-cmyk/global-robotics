// Transactional business effects only. The domain adapter must atomically
// reserve a durable unique (jobKey, operationKey) on the provided SQL client.
// Do not use a fencing token, random UUID, or a retry timestamp as operationKey.
// No external I/O, transaction control, or detached work in either callback.
const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9:._/-]{0,159}$/;
const JOB_KEYS = new Set(["system.monitor", "system.cleanup", "system.backup"]);

export const EffectOutcome = Object.freeze({
  APPLIED: "APPLIED",
  ALREADY_APPLIED: "ALREADY_APPLIED",
});

export async function withIdempotentEffect(context, { operationKey, reserve, apply } = {}) {
  if (
    !JOB_KEYS.has(context?.jobKey) ||
    typeof context?.withTransaction !== "function" ||
    !(context?.signal instanceof AbortSignal)
  ) {
    throw new TypeError("Active scheduler context is required");
  }
  if (typeof operationKey !== "string" || !KEY_PATTERN.test(operationKey)) {
    throw new TypeError("Invalid durable operation key");
  }
  if (typeof reserve !== "function" || typeof apply !== "function") {
    throw new TypeError("Reservation and application callbacks are required");
  }
  const identity = Object.freeze({ jobKey: context.jobKey, operationKey });
  context.signal.throwIfAborted();
  return context.withTransaction(async (client) => {
    context.signal.throwIfAborted();
    const reserved = await reserve(client, identity);
    context.signal.throwIfAborted();
    if (typeof reserved !== "boolean") throw new TypeError("Reservation must return a boolean");
    if (!reserved) return { status: EffectOutcome.ALREADY_APPLIED };
    await apply(client, identity);
    context.signal.throwIfAborted();
    return { status: EffectOutcome.APPLIED };
  });
}
