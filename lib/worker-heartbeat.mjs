import { randomUUID } from "node:crypto";
import { hostname } from "node:os";

export function createWorkerHeartbeat(pool, kind, instanceName, { strict = false } = {}) {
  const host = (instanceName || process.env.WORKER_INSTANCE || hostname() || "worker").slice(
    0,
    120,
  );
  const workerId = `${kind}:${host}:${process.pid}:${randomUUID().slice(0, 8)}`.slice(0, 120);
  const startedAt = new Date();

  async function beat(status = "RUNNING", meta = null) {
    try {
      await pool.query(
        `INSERT INTO worker_heartbeats ("workerId", kind, instance, pid, status, "startedAt", "lastBeatAt", meta)
         VALUES ($1, $2, $3, $4, $5, $6, now(), $7::jsonb)
         ON CONFLICT ("workerId") DO UPDATE
         SET status = EXCLUDED.status, "lastBeatAt" = now(), meta = EXCLUDED.meta`,
        [workerId, kind, host, process.pid, status, startedAt, meta ? JSON.stringify(meta) : null],
      );
    } catch (error) {
      // Most workers tolerate a missed heartbeat. The scheduler opts into
      // strict mode so it can report and retry a database outage explicitly.
      if (strict) throw error;
    }
  }

  return {
    workerId,
    beat,
    stop: (meta = null) => beat("STOPPED", meta),
  };
}
