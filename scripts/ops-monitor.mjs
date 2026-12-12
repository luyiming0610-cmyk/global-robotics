import { utcDatabaseUrl } from "./db-utc.mjs";
import { Pool } from "pg";
import { pathToFileURL } from "node:url";
import { evaluateOperationalHealth } from "../lib/ops-monitor.mjs";

export async function runOnce() {
  if (!process.env.DATABASE_URL) throw new Error("Database configuration missing");
  const pool = new Pool({ connectionString: utcDatabaseUrl(process.env.DATABASE_URL), max: 2, connectionTimeoutMillis: 5000, statement_timeout: 15000 });
  try {
    const lock = await pool.connect();
    let results;
    try {
      const {rows} = await lock.query("SELECT pg_try_advisory_lock(47195012) AS acquired");
      if (!rows[0].acquired) return [];
      results = await evaluateOperationalHealth(pool);
    } finally {
      lock.release(true);
    }
    const opened = results.filter(r => r.action === "alert_opened" || r.action === "alert_renotified").length;
    const recovered = results.filter(r => r.action === "recovered").length;
    const dedup = results.filter(r => r.action === "deduplicated").length;
    console.log(`Ops monitor: ${opened} alerted, ${dedup} deduplicated, ${recovered} recovered`);
    return results;
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runOnce().catch(() => {
    console.error("Ops monitor unavailable");
    process.exitCode = 1;
  });
}
