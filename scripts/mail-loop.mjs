
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const INTERVAL_MS = 30_000;

const required = [
  "DATABASE_URL",
  "MAIL_ADMIN",
  "MAIL_FROM",
  "RESEND_API_KEY",
];

export function configured(env) {
  return env.NODE_ENV === "production" && env.MAIL_NOTIFICATIONS_ENABLED === "true" && required.every(name => env[name]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && !configured(process.env)) {
  console.error("Mail worker is disabled or not configured.");
  process.exit(1);
}

export async function runLoop({ start = spawn, delay = sleep, signals = process, log = console.error, interval = INTERVAL_MS } = {}) {
  let stopping = false;
  let currentChild = null;
  const shutdown = new AbortController();
  const handlers = new Map();

  for (const signal of ["SIGTERM", "SIGINT"]) {
    const handler = () => {
    stopping = true;
    shutdown.abort();
    currentChild?.kill(signal);
    };
    handlers.set(signal, handler);
    signals.on(signal, handler);
  }

function runBatch() {
  return new Promise((resolve) => {
    const child = start(
      process.execPath,
      ["scripts/mail-worker.mjs"],
      {
        stdio: "inherit",
        env: process.env,
      }
    );

    currentChild = child;

    child.once("error", () => {
      log("Unable to start mail batch.");
    });

    child.once("close", (code) => {
      currentChild = null;
      resolve(code ?? 1);
    });
  });
}

try {
while (!stopping) {
  const result = await runBatch();

  if (result !== 0 && !stopping) {
    log("Mail batch failed; next scheduled retry.");
  }

  if (!stopping) {
    try {
      await delay(interval, undefined, { signal: shutdown.signal });
    } catch (error) {
      if (error.name !== "AbortError") throw error;
    }
  }
}
} finally {
  for (const [signal, handler] of handlers) signals.removeListener(signal, handler);
}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runLoop();
