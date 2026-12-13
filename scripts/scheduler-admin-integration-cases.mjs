import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { changeSchedulerJob,jobVersion,getSchedulerJobs,getSchedulerWorkers,getSchedulerStats,getSchedulerTrend,getSchedulerRuns,getSchedulerAudits } from "../lib/scheduler-admin.mjs";
import { claimOrTakeoverJob,completeJobRun } from "../lib/scheduler-repository.mjs";

// Called only by the invocation-owned P22.3 fixture, after all business cases.
export async function verifySchedulerAdmin({pool,admin}){
  const key="system.monitor";
  const [identity]=(await pool.query("SELECT current_database() AS db,current_user AS role")).rows;
  assert.deepEqual(identity,{db:"p223_fixture",role:"fixture_app"});
  const actor={userId:randomUUID(),sessionId:randomUUID()},limited={userId:randomUUID(),sessionId:randomUUID()};
  for(const [who,role] of [[actor,"admin"],[limited,"sales"]]){
    await pool.query(`INSERT INTO "user" (id,name,email,"emailVerified",role,banned,"createdAt","updatedAt") VALUES ($1,'Scheduler test',$2,true,$3,false,now(),now())`,[who.userId,`${who.userId}@example.invalid`,role]);
    await pool.query(`INSERT INTO "session" (id,token,"userId","expiresAt","createdAt","updatedAt") VALUES ($1,$2,$3,now()+interval '1 hour',now(),now())`,[who.sessionId,randomUUID(),who.userId]);
  }
  const job=async()=>{const result=(await getSchedulerJobs(pool)).find(j=>j.jobKey===key);assert.ok(result);return result;};
  const count=async()=>Number((await pool.query('SELECT count(*) AS n FROM scheduler_job_audits')).rows[0].n);
  async function command(who,operation,version,intervalMs,rollback=false){
    const client=await pool.connect();try{await client.query('BEGIN');await client.query("SET LOCAL lock_timeout='5s'");const result=await changeSchedulerJob(client,who,{jobKey:key,operation,version,intervalMs});if(rollback)throw new Error('synthetic rollback');await client.query('COMMIT');return result;}catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }
  await admin.query(`UPDATE scheduled_jobs SET "nextRunAt"=clock_timestamp()+interval '1 hour',"updatedAt"=clock_timestamp() WHERE "jobKey"=$1 AND status='IDLE'`,[key]);
  let current=await job();assert.equal(current.status,"IDLE");assert.equal(await command(limited,"disable",jobVersion(current)),"FORBIDDEN");assert.equal(await command({...actor,sessionId:randomUUID()},"disable",jobVersion(current)),"FORBIDDEN");assert.equal(await command(actor,"run",jobVersion(current)),"NO_WORKER");assert.equal(await count(),0);
  // Real database-backed active-handler evidence, scoped to this disposable fixture.
  const runtimeId=randomUUID();await pool.query(`INSERT INTO worker_heartbeats ("workerId",kind,instance,pid,status,"startedAt","lastBeatAt",meta) VALUES ($1,'scheduler','admin-fixture',1,'RUNNING',now(),now(),$2::jsonb)`,[runtimeId,JSON.stringify({instanceId:runtimeId,mode:"distributed",jobKeys:[key]})]);
  assert.ok((await getSchedulerWorkers(pool)).some(w=>w.active&&w.instanceId===runtimeId&&w.jobKeys.includes(key)));
  const beforeToken=current.fencingToken,version=jobVersion(current);const outcomes=await Promise.all([command(actor,"run",version),command(actor,"run",version)]);assert.equal(outcomes.filter(v=>v==="APPLIED").length,1);assert.ok(outcomes.some(v=>v==="STALE"||v==="ALREADY_DUE"));assert.equal(await count(),1);current=await job();assert.equal(current.fencingToken,beforeToken);assert.equal(current.due,true);
  const lease=await claimOrTakeoverJob(pool,key,randomUUID(),90000);assert.ok(lease);current=await job();assert.equal(current.status,"RUNNING");assert.equal(await command(actor,"disable",jobVersion(current)),"BUSY");assert.equal(await command(actor,"run",jobVersion(current)),"BUSY");assert.equal(await count(),1);assert.ok(await completeJobRun(pool,lease,{adminFixture:true}));
  current=await job();assert.equal(await command(actor,"disable",jobVersion(current)),"APPLIED");current=await job();assert.equal(current.status,"DISABLED");assert.equal(await claimOrTakeoverJob(pool,key,randomUUID(),90000),null);assert.equal(await command(actor,"run",jobVersion(current)),"DISABLED");
  assert.equal(await command(actor,"interval",jobVersion(current),"120000"),"APPLIED");current=await job();assert.equal(current.intervalMs,120000);assert.equal(current.status,"DISABLED");assert.equal(await command(actor,"enable",jobVersion(current)),"APPLIED");current=await job();assert.equal(current.status,"IDLE");assert.equal(await count(),4);
  const beforeRollback=jobVersion(current);await assert.rejects(command(actor,"disable",beforeRollback,undefined,true),/synthetic rollback/);assert.equal(jobVersion(await job()),beforeRollback);assert.equal(await count(),4);
  await admin.query('UPDATE "user" SET role=\'sales\' WHERE id=$1',[actor.userId]);assert.equal(await command(actor,"disable",beforeRollback),"FORBIDDEN");assert.equal(await count(),4);
  const history=await getSchedulerRuns(pool,{jobKey:key,status:"SUCCEEDED",page:1});assert.ok(history.items.some(r=>r.fencingToken===String(lease.fencingToken)));assert.ok(history.items.every(r=>r.status==="SUCCEEDED"&&r.jobKey===key&&!Object.hasOwn(r,"summaryJson")));
  const stat=(await getSchedulerStats(pool)).find(s=>s.jobKey===key);assert.ok(Number(stat.succeeded)>=1);assert.ok(stat.averageMs!==null);
  const trend=await getSchedulerTrend(pool);assert.equal(trend.length,7);assert.ok(trend.some(r=>Number(r.succeeded)>0));
  const audit=await getSchedulerAudits(pool,key);assert.equal(audit.length,4);assert.ok(audit.every(a=>a.actorId===actor.userId&&a.jobKey===key));assert.ok(audit.some(a=>a.operation==="run"&&a.beforeJson.fencingToken===a.afterJson.fencingToken));
  console.log("P22.4 ADMIN CONTROLS + CONCURRENT QUEUE + PERMISSION + AUDIT ROLLBACK + REAL HISTORY AND STATISTICS PASS");
}
