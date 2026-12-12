import { utcDatabaseUrl } from "./db-utc.mjs";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { Pool } from "pg";
import { createWorkerHeartbeat } from "../lib/worker-heartbeat.mjs";

function runScript(scriptPath, signal) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptPath], { stdio: "inherit", env: process.env });
    const onAbort = () => child.kill("SIGTERM");
    signal.addEventListener("abort", onAbort, { once: true });
    child.once("close", (code) => {
      signal.removeEventListener("abort", onAbort);
      resolve(code ?? 1);
    });
    child.once("error", () => {
      signal.removeEventListener("abort", onAbort);
      resolve(1);
    });
  });
}

export async function runScheduler() {
  if (!process.env.DATABASE_URL) throw new Error("Database configuration missing");
  const pool = new Pool({ connectionString: utcDatabaseUrl(process.env.DATABASE_URL), max: 1, connectionTimeoutMillis: 5000, statement_timeout: 8000, query_timeout: 10000 });
  const heartbeat = createWorkerHeartbeat(pool, "scheduler", undefined, { strict: true });
  const controller = new AbortController();
  let stopping = false;
  const stop = () => {
    stopping = true;
    controller.abort();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);

  const monitorMs = Math.max(15_000, Number(process.env.OPS_MONITOR_INTERVAL_MS ?? 60_000));
  const cleanupMs = Math.max(60_000, Number(process.env.TRAFFIC_CLEANUP_INTERVAL_MS ?? 6 * 3600 * 1000));
  const backupMs = Math.max(300_000, Number(process.env.BACKUP_INTERVAL_MS ?? 24 * 3600 * 1000));
  let nextMonitor = 0;
  let nextCleanup = 0;
  let nextBackup = 0;
  const failures = { monitor: 0, cleanup: 0, backup: 0 };
  async function scheduled(kind, script, interval) {
    const code = await runScript(script, controller.signal);
    if (code === 0) failures[kind] = 0;
    else {
      failures[kind] = Math.min(failures[kind] + 1, 6);
      console.error(`${kind} exited with code ${code}; retry scheduled`);
    }
    const retry = Math.min(interval, 30_000 * 2 ** (failures[kind] - 1));
    return Date.now() + (code === 0 ? interval : Math.max(15_000, retry));
  }

  let beatPending = false;
  let heartbeatFailures = 0;
  async function safeBeat(meta) {
    if (beatPending || stopping) return;
    beatPending = true;
    try {
      await heartbeat.beat("RUNNING", meta);
      if (heartbeatFailures) console.info("Scheduler heartbeat recovered");
      heartbeatFailures = 0;
    } catch {
      heartbeatFailures++;
      if (heartbeatFailures === 1 || heartbeatFailures % 10 === 0) {
        console.error(`Scheduler heartbeat unavailable (${heartbeatFailures} consecutive attempts)`);
      }
    } finally {
      beatPending = false;
    }
  }
  const timer = setInterval(() => { void safeBeat(); }, 30000);
  try {
    await safeBeat();
    while (!stopping) {
      const now = Date.now();
      if (now >= nextMonitor && !stopping) {
        nextMonitor = await scheduled("monitor", "scripts/ops-monitor.mjs", monitorMs);
      }
      if (now >= nextCleanup && !stopping) {
        nextCleanup = await scheduled("cleanup", "scripts/traffic-cleanup.mjs", cleanupMs);
      }
      if (process.env.BACKUP_DIRECTORY && process.env.PGSERVICE && now >= nextBackup && !stopping) {
        nextBackup = await scheduled("backup", "scripts/backup-postgres.mjs", backupMs);
      }
      await safeBeat({ monitorMs, cleanupMs });
      if (!stopping) {
        try {
          await sleep(15_000, undefined, { signal: controller.signal });
        } catch (error) {
          if (error.name !== "AbortError") throw error;
        }
      }
    }
  } finally {
    clearInterval(timer);
    while (beatPending) await sleep(50);
    await heartbeat.stop().catch(() => console.error("Scheduler stop heartbeat unavailable"));
    process.removeListener("SIGTERM", stop);
    process.removeListener("SIGINT", stop);
    await pool.end().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runScheduler().catch(() => {
    console.error("Scheduler unavailable");
    process.exitCode = 1;
  });
}
