import test from "node:test";
import assert from "node:assert/strict";
import { withIdempotentEffect, EffectOutcome } from "../lib/scheduler-idempotency.mjs";

function fixture() {
  const controller = new AbortController();
  const client = {};
  const calls = [];
  const context = { jobKey: "system.monitor", signal: controller.signal,
    async withTransaction(fn) { calls.push("begin"); return fn(client); } };
  const options = { operationKey: "batch:2026-12-13", async reserve(c, identity) {
    assert.equal(c, client);
    assert.deepEqual(identity, { jobKey: "system.monitor", operationKey: "batch:2026-12-13" });
    assert.ok(Object.isFrozen(identity)); calls.push("reserve"); return true;
  }, async apply(c) { assert.equal(c, client); calls.push("apply"); } };
  return { controller, calls, context, options };
}

test("effect uses one fenced transaction and stable domain identity", async () => {
  const f = fixture();
  assert.deepEqual(await withIdempotentEffect(f.context, f.options), { status: EffectOutcome.APPLIED });
  assert.deepEqual(f.calls, ["begin", "reserve", "apply"]);
});
test("duplicate reservation skips effect", async () => {
  const f = fixture();
  assert.deepEqual(await withIdempotentEffect(f.context, { ...f.options, reserve: async () => false }), { status: EffectOutcome.ALREADY_APPLIED });
  assert.deepEqual(f.calls, ["begin"]);
});
test("invalid context, key or callbacks fail before entering transaction", async () => {
  const f = fixture();
  for (const key of [null, 1, "", " a", "x\n", "x".repeat(161)]) {
    await assert.rejects(withIdempotentEffect(f.context, { ...f.options, operationKey: key }), /key/);
  }
  await assert.rejects(withIdempotentEffect({ ...f.context, jobKey: "unknown" }, f.options), /context/);
  await assert.rejects(withIdempotentEffect(f.context, { ...f.options, apply: null }), /callbacks/);
  assert.deepEqual(f.calls, []);
});
test("invalid reservation response fails closed", async () => {
  const f = fixture();
  await assert.rejects(withIdempotentEffect(f.context, { ...f.options, reserve: async () => ({ rowCount: 1 }) }), /boolean/);
  assert.deepEqual(f.calls, ["begin"]);
});
test("reservation rejection propagates without effect", async () => {
  const f = fixture();
  await assert.rejects(withIdempotentEffect(f.context, { ...f.options, reserve: async () => { throw new Error("reserve failed"); } }), /reserve failed/);
  assert.deepEqual(f.calls, ["begin"]);
});
test("effect rejection propagates for transaction rollback", async () => {
  const f = fixture();
  await assert.rejects(withIdempotentEffect(f.context, { ...f.options, apply: async () => { throw new Error("apply failed"); } }), /apply failed/);
  assert.deepEqual(f.calls, ["begin", "reserve"]);
});
test("cancelled context does not enter transaction", async () => {
  const f = fixture(); f.controller.abort(new Error("cancelled"));
  await assert.rejects(withIdempotentEffect(f.context, f.options), /cancelled/);
  assert.deepEqual(f.calls, []);
});
test("cancellation after reservation prevents application", async () => {
  const f = fixture();
  await assert.rejects(withIdempotentEffect(f.context, { ...f.options, reserve: async () => { f.controller.abort(new Error("cancelled")); return true; } }), /cancelled/);
  assert.deepEqual(f.calls, ["begin"]);
});
test("cancellation during application propagates for rollback", async () => {
  const f = fixture();
  await assert.rejects(withIdempotentEffect(f.context, { ...f.options, apply: async () => { f.controller.abort(new Error("cancelled")); } }), /cancelled/);
  assert.deepEqual(f.calls, ["begin", "reserve"]);
});
