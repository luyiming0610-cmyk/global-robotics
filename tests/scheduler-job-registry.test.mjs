import test from "node:test";
import assert from "node:assert/strict";
import { createSchedulerJobRegistry } from "../lib/scheduler-job-registry.mjs";

const handler = async () => null;

test("registry accepts explicitly enabled jobs in registration order", () => {
  const registry = createSchedulerJobRegistry({
    "system.cleanup": handler,
    "system.monitor": handler,
  });
  assert.equal(registry.size, 2);
  assert.deepEqual([...registry.keys()], ["system.cleanup", "system.monitor"]);
  assert.deepEqual([...registry], [["system.cleanup", handler], ["system.monitor", handler]]);
  assert.equal(registry.has("system.backup"), false);
  assert.equal(registry.get("system.backup"), undefined);
});

test("registry rejects invalid containers and empty registration", () => {
  for (const input of [null, undefined, [], new Map(), Object.create({ "system.monitor": handler })]) {
    assert.throws(() => createSchedulerJobRegistry(input), TypeError);
  }
  assert.throws(() => createSchedulerJobRegistry({}), /At least one/);
});

test("registry rejects unknown job keys including symbols", () => {
  assert.throws(() => createSchedulerJobRegistry({ unknown: handler }), /Unknown scheduler job/);
  assert.throws(() => createSchedulerJobRegistry({ [Symbol("job")]: handler }), /Unknown scheduler job/);
});

test("registry rejects non-function handlers", () => {
  for (const value of [null, 1, true, {}, "handler"]) {
    assert.throws(() => createSchedulerJobRegistry({ "system.monitor": value }), /Invalid handler/);
  }
});

test("registry rejects accessors without invoking them", () => {
  const input = { get "system.monitor"() { assert.fail("Getter must not run"); } };
  assert.throws(() => createSchedulerJobRegistry(input), /Invalid handler/);
});

test("registry rejects hidden registrations", () => {
  const input = Object.defineProperty({}, "system.monitor", { value: handler });
  assert.throws(() => createSchedulerJobRegistry(input), /Invalid handler/);
});

test("registry snapshots registrations and exposes no mutation interface", () => {
  const input = { "system.monitor": handler };
  const registry = createSchedulerJobRegistry(input);
  input["system.monitor"] = async () => 42;
  input["system.backup"] = handler;
  assert.equal(registry.get("system.monitor"), handler);
  assert.equal(registry.has("system.backup"), false);
  assert.equal(registry.set, undefined);
  assert.equal(Object.isFrozen(registry), true);
  const entry = [...registry][0];
  entry[1] = null;
  assert.equal(registry.get("system.monitor"), handler);
});

test("registration does not execute jobs and accepts a null-prototype object", () => {
  const input = Object.create(null);
  input["system.backup"] = () => assert.fail("Handler must not run at registration");
  const registry = createSchedulerJobRegistry(input);
  assert.equal(registry.size, 1);
  assert.equal(registry.has("system.backup"), true);
});
