import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { runLoop } from "../scripts/mail-loop.mjs";
import { processNext, sendProvider } from "../scripts/mail-worker.mjs";

test("all notification templates preserve the reference and redact provider errors", async () => {
  const kinds = ["rfq-receipt", "rfq-admin", "quote-accepted", "quote-declined", "order-confirmed", "order-shipped", "order-delivered", "order-cancelled"];
  const messages = [];
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(" "));
  try {
    for (const kind of kinds) {
      let call = 0;
      const pool = { query: async () => ++call === 2 ? { rows: [{ key: `${kind}:fixture`, kind, reference: "QA-123", recipient: "buyer@example.invalid", attempts: 1 }] } : { rows: [] } };
      await processNext(pool, { live: true, admin: "admin@example.invalid", from: "from@example.invalid", send: async (_key, message) => {
        messages.push(message);
        throw new Error("Bearer fixture-secret buyer@example.invalid postgres://sensitive");
      } });
    }
  } finally { console.error = original; }
  assert.equal(messages.length, kinds.length);
  for (const message of messages) {
    assert.match(message.subject, /QA-123/);
    assert.match(message.text, /QA-123/);
    assert.doesNotMatch(message.subject + message.text, /\uFFFD|Ã|â€/);
  }
  assert.equal(errors.length, kinds.length);
  assert.doesNotMatch(errors.join(" "), /fixture-secret|buyer@example|postgres:|Bearer/);
});

test("provider request preserves headers, payload and idempotency on retry", async () => {
  const calls = [];
  const fetcher = async (url, options) => { calls.push({ url, options }); return { ok: true, json: async () => ({ id: "mock" }) }; };
  const message = { from: "from@example.invalid", to: ["buyer@example.invalid"], subject: "Enquiry received", text: "Thank you." };
  for (let i = 0; i < 2; i++) await sendProvider("fixture-key", message, "fixture-secret", new AbortController().signal, fetcher);
  for (const { url, options } of calls) {
    assert.equal(url, "https://api.resend.com/emails");
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, "Bearer fixture-secret");
    assert.equal(options.headers["Idempotency-Key"], "fixture-key");
    assert.deepEqual(JSON.parse(options.body), message);
  }
});

test("provider rejects failures, malformed receipts and timeout", async () => {
  const signal = new AbortController().signal;
  for (const status of [429, 503]) {
    await assert.rejects(sendProvider("key", {}, "secret", signal, async () => ({ ok: false, status })), new RegExp(`provider-${status}`));
  }
  await assert.rejects(sendProvider("key", {}, "secret", signal, async () => ({ ok: true, json: async () => ({}) })), /invalid-provider-receipt/);
  await assert.rejects(sendProvider("key", {}, "secret", signal, async () => { throw new DOMException("timeout", "TimeoutError"); }), { name: "TimeoutError" });
});

test("mail loop rejects disabled and incomplete configuration", () => {
  for (const env of [{ NODE_ENV: "production", MAIL_NOTIFICATIONS_ENABLED: "false" },
    { NODE_ENV: "production", MAIL_NOTIFICATIONS_ENABLED: "true" }]) {
    const result = spawnSync(process.execPath, ["scripts/mail-loop.mjs"], {
      env: { PATH: process.env.PATH, ...env }, encoding: "utf8", timeout: 5000,
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /disabled or not configured/);
  }
});

test("mail loop retries sequentially and reports only failed batches", async () => {
  const signals = new EventEmitter();
  const logs = [];
  const delays = [];
  let batches = 0;
  let active = 0;
  await runLoop({ signals, log: message => logs.push(message), start: () => {
    assert.equal(active++, 0);
    const child = new EventEmitter();
    const code = batches++ === 0 ? 1 : 0;
    queueMicrotask(() => { active--; child.emit("close", code); });
    return child;
  }, delay: async ms => { delays.push(ms); if (batches === 2) signals.emit("SIGTERM"); } });
  assert.deepEqual(delays, [30000, 30000]);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /batch failed/);
  assert.equal(active, 0);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  test(`mail loop forwards ${signal} to the active child`, async () => {
    const signals = new EventEmitter();
    let forwarded;
    await runLoop({ signals, start: () => {
      const child = new EventEmitter();
      child.kill = received => { forwarded = received; queueMicrotask(() => child.emit("close", null)); };
      queueMicrotask(() => signals.emit(signal));
      return child;
    } });
    assert.equal(forwarded, signal);
    assert.equal(signals.listenerCount(signal), 0);
  });
  test(`mail loop interrupts the wait on ${signal}`, async () => {
    const signals = new EventEmitter();
    let starts = 0;
    await runLoop({ signals, start: () => {
      starts++;
      const child = new EventEmitter();
      queueMicrotask(() => child.emit("close", 0));
      return child;
    }, delay: async (_ms, _value, { signal: abort }) => {
      signals.emit(signal);
      assert.equal(abort.aborted, true);
    } });
    assert.equal(starts, 1);
  });
}

test("mail loop handles child start errors", async () => {
  const signals = new EventEmitter();
  const logs = [];
  await runLoop({ signals, log: message => logs.push(message), start: () => {
    const child = new EventEmitter();
    queueMicrotask(() => { child.emit("error", new Error("spawn")); child.emit("close", null); });
    return child;
  }, delay: async () => signals.emit("SIGTERM") });
  assert.equal(logs.length, 2);
});

test("mail deployment disables web healthcheck and includes worker scripts", () => {
  const compose = readFileSync("deploy/compose.mail.yaml", "utf8");
  const ignore = readFileSync(".dockerignore", "utf8");
  assert.match(compose, /healthcheck:\s*\n\s*disable: true/);
  for (const file of ["mail-loop.mjs", "mail-worker.mjs", "build-local.mjs", "check-runtime.mjs"]) {
    assert.ok(ignore.includes(`!scripts/${file}`));
  }
});
