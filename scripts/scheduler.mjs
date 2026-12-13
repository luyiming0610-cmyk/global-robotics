import { utcDatabaseUrl } from "./db-utc.mjs";
import { pathToFileURL } from "node:url";
import { Pool } from "pg";
import { createWorkerHeartbeat } from "../lib/worker-heartbeat.mjs";
import { publishHealthIdentity } from "../lib/scheduler-health.mjs";
import { createSchedulerRuntime } from "../lib/scheduler-runtime.mjs";
import { createSchedulerWorker, bindSchedulerShutdown } from "../lib/scheduler-worker-lifecycle.mjs";
import { createSchedulerPoller } from "../lib/scheduler-polling.mjs";
import { schedulerInteger, cleanupScheduledTraffic, monitorScheduledHealth } from "../lib/scheduler-business.mjs";
import { runScheduledBackup } from "../lib/scheduler-backup.mjs";

export function schedulerOptions(env = process.env) {
  const leaseMs = schedulerInteger(env.SCHEDULER_LEASE_MS,90000,15000,3600000);
  const heartbeatMs = schedulerInteger(env.SCHEDULER_HEARTBEAT_MS,Math.floor(leaseMs/3),1000,Math.floor(leaseMs/3));
  const executionTimeoutMs = schedulerInteger(env.SCHEDULER_EXECUTION_TIMEOUT_MS,1800000,1000,3600000);
  const pollIntervalMs = schedulerInteger(env.SCHEDULER_POLL_INTERVAL_MS,15000,100,3600000);
  const maxBackoffMs = schedulerInteger(env.SCHEDULER_MAX_BACKOFF_MS,Math.max(120000,pollIntervalMs),pollIntervalMs,3600000);
  if (Boolean(env.BACKUP_DIRECTORY) !== Boolean(env.PGSERVICE)) throw new Error("Incomplete scheduled backup configuration");
  return { leaseMs,heartbeatMs,executionTimeoutMs,pollIntervalMs,maxBackoffMs, backupEnabled:Boolean(env.BACKUP_DIRECTORY && env.PGSERVICE) };
}

export async function runScheduler({ env = process.env, signals = process } = {}) {
  if (!env.DATABASE_URL) throw new Error("Database configuration missing");
  const options = schedulerOptions(env);
  const pool = new Pool({ connectionString:utcDatabaseUrl(env.DATABASE_URL,env.PGOPTIONS), max:4, connectionTimeoutMillis:5000, statement_timeout:8000, query_timeout:15000 });
  pool.on("error", () => console.error("Scheduler idle connection unavailable"));
  let worker, dispose, timer, pending, removeHealthIdentity;
  let heartbeatFailures = 0;
  const heartbeat = createWorkerHeartbeat(pool,"scheduler",env.WORKER_INSTANCE,{strict:true});
  async function safeBeat(meta) {
    if (pending || worker?.signal.aborted) return;
    pending = (async () => {
      try { await heartbeat.beat("RUNNING",meta); if (heartbeatFailures) console.info("Scheduler heartbeat recovered"); heartbeatFailures=0; }
      catch { heartbeatFailures++; if (heartbeatFailures===1 || heartbeatFailures%10===0) console.error("Scheduler heartbeat unavailable"); }
    })();
    try { await pending; } finally { pending=undefined; }
  }
  try {
    const handlers = {
      "system.monitor": context => monitorScheduledHealth(context,{
        mailEnabled:env.MAIL_NOTIFICATIONS_ENABLED==="true",backupMaxAgeHours:schedulerInteger(env.BACKUP_MAX_AGE_HOURS,26,1,8760),
        cooldownMs:schedulerInteger(env.ALERT_COOLDOWN_MS,21600000,1000,604800000),webhookUrl:env.OPS_ALERT_WEBHOOK_URL??"",
      }),
      "system.cleanup": context => cleanupScheduledTraffic(context),
    };
    if (options.backupEnabled) handlers["system.backup"] = context => runScheduledBackup(context,{env});
    const runtime = createSchedulerRuntime({pool,handlers,leaseMs:options.leaseMs,heartbeatMs:options.heartbeatMs,executionTimeoutMs:options.executionTimeoutMs});
    worker = createSchedulerWorker({runtime});
    dispose = bindSchedulerShutdown(worker,{signals});
    const config = await pool.query('SELECT "jobKey","intervalMs",status FROM scheduled_jobs');
    for (const key of runtime.jobKeys) if (!config.rows.some(row=>row.jobKey===key)) throw new Error("Required scheduler configuration missing");
    if (["OPS_MONITOR_INTERVAL_MS","TRAFFIC_CLEANUP_INTERVAL_MS","BACKUP_INTERVAL_MS"].some(key=>env[key])) console.warn("Legacy interval variables ignored; scheduled_jobs is authoritative");
    const meta = {instanceId:runtime.instanceId,jobKeys:runtime.jobKeys,mode:"distributed"};
    removeHealthIdentity=await publishHealthIdentity(env,{workerId:heartbeat.workerId,instanceId:runtime.instanceId});
    await safeBeat(meta);
    timer = setInterval(()=>{void safeBeat(meta);},30000);
    const poller = createSchedulerPoller({worker,pollIntervalMs:options.pollIntervalMs,maxBackoffMs:options.maxBackoffMs,
      onRound:({results,consecutiveInfrastructureFailures})=>{
        for (const result of results) if (!["NOT_CLAIMED","SUCCEEDED"].includes(result.status)) console.error(`Scheduler ${result.jobKey}: ${result.status}`);
        if (consecutiveInfrastructureFailures===1) console.error("Scheduler infrastructure retry scheduled");
      },
    });
    await poller.run();
  } finally {
    clearInterval(timer);
    worker?.requestStop();
    await worker?.whenStopped;
    await pending;
    await heartbeat.stop().catch(()=>console.error("Scheduler stop heartbeat unavailable"));
    await removeHealthIdentity?.().catch(()=>console.error("Scheduler health marker cleanup failed"));
    dispose?.();
    await pool.end();
  }
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  runScheduler().catch(()=>{console.error("Scheduler unavailable");process.exitCode=1;});
}
