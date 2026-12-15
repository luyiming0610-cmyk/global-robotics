import { randomUUID } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { Pool } from "pg";
import { utcDatabaseUrl } from "../scripts/db-utc.mjs";

export const HEALTH_FILE = "/tmp/global-robotics-scheduler-health.json";
export function processStartTicks(stat) {
  const fields = stat
    .slice(stat.lastIndexOf(")") + 2)
    .trim()
    .split(/\s+/);
  const ticks = fields[19];
  if (!/^\d+$/.test(ticks ?? "")) throw new Error("Invalid process stat");
  return ticks;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validHealthIdentity(value) {
  return Boolean(
    value &&
      typeof value.workerId === "string" &&
      value.workerId.startsWith("scheduler:") &&
      value.workerId.length <= 120 &&
      uuid.test(value.instanceId) &&
      Number.isSafeInteger(value.pid) &&
      value.pid > 0 &&
      typeof value.host === "string" &&
      value.host === hostname() &&
      typeof value.startTicks === "string" &&
      /^\d+$/.test(value.startTicks),
  );
}
export async function publishHealthIdentity(env, { workerId, instanceId }) {
  if (!env.SCHEDULER_HEALTH_FILE) return async () => {};
  if (env.SCHEDULER_HEALTH_FILE !== HEALTH_FILE || process.platform !== "linux")
    throw new Error("Unsupported scheduler health marker path");
  const marker = {
    workerId,
    instanceId,
    pid: process.pid,
    host: hostname(),
    startTicks: processStartTicks(await readFile("/proc/self/stat", "utf8")),
  };
  if (!validHealthIdentity(marker)) throw new Error("Invalid scheduler health identity");
  const temp = `${HEALTH_FILE}.${randomUUID()}`;
  let owned = false;
  try {
    await writeFile(temp, JSON.stringify(marker), { flag: "wx", mode: 0o600 });
    owned = true;
    await rename(temp, HEALTH_FILE);
    owned = false;
  } finally {
    if (owned) await unlink(temp).catch(() => {});
  }
  return async () => {
    try {
      const current = JSON.parse(await readFile(HEALTH_FILE, "utf8"));
      if (current.instanceId === instanceId && current.workerId === workerId)
        await unlink(HEALTH_FILE);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  };
}
export async function checkSchedulerHealth({
  env = process.env,
  read = readFile,
  makePool = (opts) => new Pool(opts),
  probePid = async (pid) => {
    process.kill(pid, 0);
    return processStartTicks(await readFile(`/proc/${pid}/stat`, "utf8"));
  },
} = {}) {
  let pool;
  try {
    if (!env.DATABASE_URL || env.SCHEDULER_HEALTH_FILE !== HEALTH_FILE) return false;
    const marker = JSON.parse(await read(HEALTH_FILE, "utf8"));
    if (!validHealthIdentity(marker)) return false;
    if ((await probePid(marker.pid)) !== marker.startTicks) return false;
    pool = makePool({
      connectionString: utcDatabaseUrl(env.DATABASE_URL, env.PGOPTIONS),
      max: 1,
      connectionTimeoutMillis: 2000,
      statement_timeout: 2500,
      query_timeout: 4000,
    });
    const result = await pool.query(
      `SELECT 1 FROM worker_heartbeats WHERE "workerId"=$1 AND kind='scheduler' AND status='RUNNING' AND pid=$2 AND meta->>'instanceId'=$3 AND "lastBeatAt">=clock_timestamp()-interval '90 seconds'`,
      [marker.workerId, marker.pid, marker.instanceId],
    );
    return result.rowCount === 1;
  } catch {
    return false;
  } finally {
    if (pool) await pool.end().catch(() => {});
  }
}
