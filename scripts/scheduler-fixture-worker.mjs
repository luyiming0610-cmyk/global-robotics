// Isolated integration child: credentials received only through parent IPC.
import { Pool } from "pg";
import { createSchedulerRuntime } from "../lib/scheduler-runtime.mjs";
import { createSchedulerWorker } from "../lib/scheduler-worker-lifecycle.mjs";
import { fixtureEffect } from "./scheduler-fixture-effect.mjs";

if (process.argv[2] !== "--isolated-p229" || typeof process.send !== "function") {
  throw new Error("Fixture worker requires its isolated test parent");
}
let pool, worker, initialized = false, started = false;
const send = message => { if (process.connected) process.send(message); };
process.on("disconnect", () => {
  worker?.requestStop();
  if (!started && pool) void pool.end().catch(() => {});
});
process.on("message", async message => {
  try {
    if (message?.type === "init" && !initialized) {
      initialized = true;
      const { port, database, password, marker } = message;
      if (!Number.isInteger(port) || port < 1 || port > 65535 || database !== "p229_fixture" ||
          !/^[a-f0-9]{48}$/.test(password) || !/^[a-f0-9-]{36}$/.test(marker)) throw new Error("Invalid fixture parameters");
      pool = new Pool({ host: "127.0.0.1", port, database, user: "postgres", password,
        ssl: false, max: 2, connectionTimeoutMillis: 1500, statement_timeout: 8000, query_timeout: 10000 });
      pool.on("error", () => {});
      const check = await pool.query("SELECT current_database() AS db, marker FROM p229_identity");
      if (check.rowCount !== 1 || check.rows[0].db !== database || check.rows[0].marker !== marker) throw new Error("Fixture identity mismatch");
      const runtime = createSchedulerRuntime({ pool, handlers: { "system.monitor": context => fixtureEffect(context, "process-competition") } });
      worker = createSchedulerWorker({ runtime });
      send({ type: "ready", instanceId: runtime.instanceId, pid: process.pid });
    } else if (message?.type === "start" && worker && !started) {
      started = true;
      const results = await worker.runOnce();
      await worker.stop();
      await pool.end(); pool = undefined;
      send({ type: "result", results });
      if (process.connected) process.disconnect();
    } else throw new Error("Invalid fixture message");
  } catch {
    worker?.requestStop();
    if (worker) await worker.whenStopped;
    if (pool) await pool.end().catch(() => {});
    send({ type: "error" });
    process.exitCode = 1;
    if (process.connected) process.disconnect();
  }
});
