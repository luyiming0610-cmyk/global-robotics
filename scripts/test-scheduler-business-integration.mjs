// Full business SQL in an invocation-owned PostgreSQL 17 container. No project
// database URL, .env, production volume, provider, or production backup path.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Pool } from "pg";
import * as repository from "../lib/scheduler-repository.mjs";
import { createSchedulerRuntime, RuntimeOutcome } from "../lib/scheduler-runtime.mjs";
import { cleanupScheduledTraffic, monitorScheduledHealth } from "../lib/scheduler-business.mjs";
import { runScheduledBackup, runBackupTool } from "../lib/scheduler-backup.mjs";
import { runRestoreDrill } from "./restore-drill.mjs";
import { processNext as attribute } from "./attribution-worker.mjs";
import { processNext as mail } from "./mail-worker.mjs";
import { runScheduler } from "./scheduler.mjs";
import { verifySchedulerAdmin } from "./scheduler-admin-integration-cases.mjs";
import { verifySchedulerFaults } from "./scheduler-fault-integration-cases.mjs";

const runId=process.env.GR_P223_FIXTURE_ID??randomUUID();
if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(runId))throw new Error("Invalid fixture ID");
const name=`gr-p223-${runId}`, label="global-robotics.p223-fixture", database="p223_fixture";
const password=randomBytes(24).toString("hex"), appPassword=randomBytes(24).toString("hex"), backupPassword=randomBytes(24).toString("hex");
let attempted=false, interrupted=false, admin, pool, dir;
let phase="fixture initialization";
function step(name){phase=name;console.log(`BUSINESS STEP: ${name}`);}
function safeSqlCode(error){return typeof error?.code==="string"&&/^[0-9A-Z]{5}$/.test(error.code)?error.code:null;}
const onStop=()=>{interrupted=true;};process.on("SIGINT",onStop);process.on("SIGTERM",onStop);
function check(){if(interrupted)throw new Error("Business integration interrupted");}
function docker(args,{env=process.env,input,timeout=30000}={}){return spawnSync("docker",args,{encoding:"utf8",env,input,timeout,windowsHide:true,maxBuffer:4*1024*1024});}
function required(args,options){const result=docker(args,options);if(result.status!==0||result.error)throw new Error(`Fixture Docker ${args[0]} failed`);return result.stdout.trim();}
function inspectOwned(){
  const result=docker(["container","inspect","--format",`{{.Id}} {{index .Config.Labels "${label}"}}`,name]);
  if(result.status!==0||result.error){if(!result.error&&/no such (container|object)/i.test(result.stderr??""))return null;throw new Error(`Cannot inspect fixture ${name}`);}
  const [id,tag]=result.stdout.trim().split(/\s+/);if(!/^[a-f0-9]{64}$/.test(id)||tag!==runId)throw new Error(`Fixture ownership mismatch ${name}`);return id;
}
function connect(port,user,pwd){const p=new Pool({host:"127.0.0.1",port,database,user,password:pwd,max:5,ssl:false,options:"-c TimeZone=UTC",connectionTimeoutMillis:1500,statement_timeout:15000,query_timeout:20000});p.on("error",()=>console.error("Fixture idle connection error"));return p;}
function url(port,user,pwd){return `postgresql://${user}:${pwd}@127.0.0.1:${port}/${database}`;}
async function until(fn,ms=15000){const end=Date.now()+ms;while(Date.now()<end){check();if(await fn())return;await sleep(100);}throw new Error("Fixture condition timed out");}
async function due(jobKey){await admin.query(`UPDATE scheduled_jobs SET "nextRunAt"=clock_timestamp()-interval '1 second',"updatedAt"=clock_timestamp() WHERE "jobKey"=$1 AND status='IDLE'`,[jobKey]);}
async function expire(jobKey){await admin.query(`UPDATE scheduled_jobs SET "leaseExpiresAt"=clock_timestamp()-interval '1 second' WHERE "jobKey"=$1 AND status='RUNNING'`,[jobKey]);}
async function runJob(jobKey,handler,repo=repository){check();const runtime=createSchedulerRuntime({pool,repository:repo,handlers:{[jobKey]:async ctx=>{try{return await handler(ctx);}catch(error){const code=safeSqlCode(error);if(code)console.error(`BUSINESS HANDLER SQLSTATE: ${phase} / ${jobKey} / ${code}`);throw error;}}},leaseMs:90000,executionTimeoutMs:180000});return (await runtime.runOnce())[0];}
function succeeded(result){assert.equal(result.status,RuntimeOutcome.SUCCEEDED,`${result.jobKey} must succeed`);}
async function row(sql,args=[]){return (await pool.query(sql,args)).rows[0];}
async function seedInquiry(company,contact,status){const id=randomUUID();await pool.query(`INSERT INTO inquiries (id,"companyId","contactId",application,"attributionStatus","createdAt","updatedAt") VALUES ($1,$2,$3,'Synthetic scheduler fixture',$4,now(),now())`,[id,company,contact,status]);return id;}
async function visitor(hash,age,revoked=false){await pool.query(`INSERT INTO traffic_visitors ("visitorHash",revoked,"revokedAt","updatedAt") VALUES ($1,$2::boolean,CASE WHEN $2::boolean THEN now()-$3::int*interval '1 day' ELSE NULL END,now()-$3::int*interval '1 day')`,[hash,revoked,age]);}
async function event(hash,session,days){const id=randomUUID();await pool.query(`INSERT INTO traffic_events (id,"visitorHash","sessionId",kind,path,source,medium,campaign,device,"createdAt") VALUES ($1,$2,$3,'page_view','/products','','','','desktop',now()-$4::int*interval '1 day'-interval '1 hour')`,[id,hash,session,days]);return id;}
async function attributionJob(id,hash,session,days,status="PENDING"){
  await pool.query(`INSERT INTO traffic_attribution_jobs ("inquiryId","visitorHash","sessionId",status,"createdAt","updatedAt","leaseUntil","leaseToken") VALUES ($1::uuid,$2,$3::uuid,$4::varchar,now()-$5::int*interval '1 day',now(),CASE WHEN $4::varchar='PROCESSING' THEN now()+interval '1 hour' ELSE NULL END,CASE WHEN $4::varchar='PROCESSING' THEN $6::uuid ELSE NULL END)`,[id,hash,session,status,days,randomUUID()]);
}

try{
  required(["version","--format","{{.Server.Version}}"]);
  let image;for(const candidate of ["postgres:17-bookworm","postgres:17","postgres:17-alpine"]){const r=docker(["image","inspect","--format","{{.Id}}",candidate]);if(r.status===0&&/^sha256:[a-f0-9]{64}$/.test(r.stdout.trim())){image=r.stdout.trim();break;}}
  if(!image)throw new Error("Local PostgreSQL 17 image is required");
  for(const program of ["psql","pg_dump","pg_restore"]){const r=spawnSync(program,["--version"],{encoding:"utf8",windowsHide:true,timeout:10000});if(r.status!==0||! /\b17\.\d+/.test(r.stdout??""))throw new Error(`PostgreSQL 17 client tool required: ${program}`);}
  check();attempted=true;console.log(`FIXTURE START ${name}; ownership ${label}=${runId}`);
  const listener=createServer();
  const reservedPort=await new Promise((resolve,reject)=>{listener.once("error",reject);listener.listen(0,"127.0.0.1",()=>{const port=listener.address().port;listener.close(error=>error?reject(error):resolve(port));});});
  required(["run","--detach","--pull=never","--name",name,"--label",`${label}=${runId}`,"--publish",`127.0.0.1:${reservedPort}:5432`,"--env","POSTGRES_PASSWORD","--env",`POSTGRES_DB=${database}`,image],{env:{...process.env,POSTGRES_PASSWORD:password}});
  assert.ok(inspectOwned());const binding=required(["port",name,"5432/tcp"]);const match=/^127\.0\.0\.1:(\d+)$/.exec(binding);assert.ok(match);const port=Number(match[1]);assert.equal(port,reservedPort);
  console.log(`ISOLATED FIXTURE ${name}, loopback port ${port}`);admin=connect(port,"postgres",password);
  await until(async()=>{try{const r=(await admin.query("SELECT current_database() AS db,current_setting('server_version_num')::int AS version")).rows[0];assert.equal(r.db,database);assert.ok(r.version>=170000&&r.version<180000);return true;}catch(error){if(error.name==="AssertionError")throw error;return false;}},60000);
  // Apply all actual migration SQL to the disposable cluster with psql. The
  // fixture records executed names/hashes in a Prisma-shaped history table;
  // this is NOT a test of the Prisma CLI or a migration of any existing DB.
  const migrationsRoot=new URL("../prisma/migrations/",import.meta.url);
  const migrations=(await readdir(migrationsRoot,{withFileTypes:true})).filter(entry=>entry.isDirectory()&&/^\d{14}_/.test(entry.name)).map(entry=>entry.name).sort();
  assert.ok(migrations.includes("20261213000100_distributed_scheduler"));
  await admin.query(`CREATE TABLE _prisma_migrations (id varchar(36) PRIMARY KEY,checksum varchar(64) NOT NULL,finished_at timestamptz,migration_name varchar(255) NOT NULL,logs text,rolled_back_at timestamptz,started_at timestamptz NOT NULL DEFAULT now(),applied_steps_count integer NOT NULL DEFAULT 0)`);
  for(const migration of migrations){check();const sql=await readFile(new URL(`${migration}/migration.sql`,migrationsRoot),"utf8");required(["exec","-i",name,"psql","-X","-q","-v","ON_ERROR_STOP=1","-U","postgres","-d",database],{input:sql,timeout:60000});await admin.query(`INSERT INTO _prisma_migrations (id,checksum,finished_at,migration_name,applied_steps_count) VALUES ($1,$2,now(),$3,1)`,[randomUUID(),createHash("sha256").update(sql).digest("hex"),migration]);}
  // Same privilege pattern as production (application DML, read-only backup).
  await admin.query(`CREATE ROLE fixture_app LOGIN PASSWORD '${appPassword}'; CREATE ROLE fixture_backup LOGIN PASSWORD '${backupPassword}'; GRANT CONNECT ON DATABASE ${database} TO fixture_app,fixture_backup; GRANT USAGE ON SCHEMA public TO fixture_app,fixture_backup; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO fixture_app; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO fixture_app; GRANT pg_read_all_data TO fixture_backup; REVOKE ALL ON _prisma_migrations FROM fixture_app; GRANT SELECT ON _prisma_migrations TO fixture_app`);
  pool=connect(port,"fixture_app",appPassword);assert.equal((await row("SELECT current_database() AS db")).db,database);
  console.log(`FULL FIXTURE SQL MIGRATIONS PASS (${migrations.length}); restricted application and backup roles`);
  dir=await mkdtemp(path.join(tmpdir(),"gr-p223-business-"));console.log(`FIXTURE DIRECTORY ${dir}`);
  const root=path.join(dir,"backup"),remote=path.join(dir,"offsite"),key=path.join(dir,"key"),serviceFile=path.join(dir,"service.conf");
  await mkdir(root);await mkdir(remote);await writeFile(key,randomBytes(32).toString("hex"),{mode:0o600});
  await writeFile(serviceFile,`[fixture]\nhost=127.0.0.1\nport=${port}\ndbname=${database}\nuser=fixture_backup\n`,{mode:0o600});
  const env={PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,TEMP:process.env.TEMP,TMP:process.env.TMP,PGSERVICE:"fixture",PGSERVICEFILE:serviceFile,PGPASSWORD:backupPassword,BACKUP_DIRECTORY:root,BACKUP_ENCRYPTION_KEY_FILE:key,OFFSITE_BACKUP_DIR:remote,BACKUP_MIN_KEEP:"1",BACKUP_RETENTION_DAYS:"1"};
  for(const k of Object.keys(env))if(env[k]===undefined)delete env[k];
  step("seed company and contact");
  const company=randomUUID(),contact=randomUUID();await pool.query(`INSERT INTO companies (id,name,country,"createdAt","updatedAt") VALUES ($1,'Scheduler fixture','DE',now(),now())`,[company]);await pool.query(`INSERT INTO contacts (id,"companyId","fullName",email,"createdAt","updatedAt") VALUES ($1,$2,'Fixture','fixture@example.invalid',now(),now())`,[contact,company]);
  step("seed inquiries");
  const old=await seedInquiry(company,contact,"PENDING"),live=await seedInquiry(company,contact,"PENDING"),busy=await seedInquiry(company,contact,"PROCESSING");
  const oldHash="a".repeat(64),liveHash="b".repeat(64),revoked="c".repeat(64),expired="d".repeat(64),busyHash="e".repeat(64);
  step("seed visitors");
  await visitor(oldHash,100);await visitor(liveHash,1);await visitor(revoked,100,true);await visitor(expired,190,true);await visitor(busyHash,1);
  step("seed events");
  const oldSession=randomUUID(),liveSession=randomUUID(),busySession=randomUUID();const oldEvent=await event(oldHash,oldSession,100),liveEvent=await event(liveHash,liveSession,0);
  step("seed attribution jobs (explicit varchar parameter)");
  await attributionJob(old,oldHash,oldSession,100);await attributionJob(live,liveHash,liveSession,0);await attributionJob(busy,busyHash,busySession,100,"PROCESSING");
  step("seed conversions and mail");
  await pool.query(`INSERT INTO traffic_conversions ("inquiryId","visitorHash","sessionId","createdAt") VALUES ($1,$2,$3,now()-interval '100 days')`,[old,oldHash,oldSession]);
  await pool.query(`INSERT INTO mail_events (key,kind,reference,recipient,live) VALUES ('p223-mail','rfq-receipt','P223-001','fixture@example.invalid',true)`);
  step("fenced traffic cleanup");
  await due("system.cleanup");succeeded(await runJob("system.cleanup",ctx=>cleanupScheduledTraffic(ctx,{batchSize:2,maxBatches:10})));
  assert.equal((await row("SELECT count(*)::int AS n FROM traffic_events WHERE id=$1",[oldEvent])).n,0);assert.equal((await row("SELECT count(*)::int AS n FROM traffic_events WHERE id=$1",[liveEvent])).n,1);
  assert.equal((await row('SELECT "attributionStatus" FROM inquiries WHERE id=$1',[old])).attributionStatus,"FAILED");assert.equal((await row('SELECT count(*)::int AS n FROM inquiries WHERE "companyId"=$1',[company])).n,3);
  assert.equal((await row('SELECT status FROM traffic_attribution_jobs WHERE "inquiryId"=$1',[busy])).status,"PROCESSING");assert.equal((await row('SELECT count(*)::int AS n FROM traffic_conversions WHERE "inquiryId"=$1',[old])).n,0);
  assert.equal((await row('SELECT revoked FROM traffic_visitors WHERE "visitorHash"=$1',[revoked])).revoked,true);assert.equal((await row('SELECT count(*)::int AS n FROM traffic_visitors WHERE "visitorHash"=$1',[expired])).n,0);
  await due("system.cleanup");succeeded(await runJob("system.cleanup",cleanupScheduledTraffic));
  console.log("P22.3.2 FENCED TRAFFIC RETENTION + TOMBSTONES + ACTIVE LEASE + REPLAY PASS");
  step("operational monitor");
  check();const notifications=[];const monitor=ctx=>monitorScheduledHealth(ctx,{mailEnabled:true,webhookUrl:"https://fixture.example.invalid",notify:async(_url,payload,signal,key)=>{signal.throwIfAborted();notifications.push({key,status:payload.status,alert:payload.key});return true;}});
  await due("system.monitor");succeeded(await runJob("system.monitor",monitor));assert.equal((await row("SELECT status FROM operational_alerts WHERE key='backup.overdue'")).status,"OPEN");assert.ok(notifications.length>0);const firstCount=notifications.length;
  await due("system.monitor");succeeded(await runJob("system.monitor",monitor));assert.equal(notifications.length,firstCount);console.log("P22.3.1 REAL MONITOR ALERT + COOLDOWN + SYNTHETIC WEBHOOK PASS");
  step("independent attribution worker");
  assert.equal(await attribute(pool),true);assert.equal((await row('SELECT "attributionStatus" FROM inquiries WHERE id=$1',[live])).attributionStatus,"COMPLETED");assert.equal((await row('SELECT count(*)::int AS n FROM traffic_conversions WHERE "inquiryId"=$1',[live])).n,1);
  step("independent mail worker");
  let sends=0;const mailOptions={live:true,admin:"admin@example.invalid",from:"from@example.invalid",signal:new AbortController().signal,send:async(key,message)=>{assert.equal(key,"p223-mail");assert.match(message.subject,/P223-001/);sends++;}};
  assert.equal(await mail(pool,mailOptions),true);assert.equal(await mail(pool,mailOptions),false);assert.equal(sends,1);assert.equal((await row("SELECT status FROM mail_events WHERE key='p223-mail'")).status,"accepted");console.log("P22.3.7–8 INDEPENDENT MAIL AND ATTRIBUTION REAL DATABASE COMPATIBILITY PASS (NO EXTERNAL SEND)");
  step("encrypted backup and replay");
  check();await due("system.backup");const backup=ctx=>runScheduledBackup(ctx,{env});
  // Simulate an unacknowledged finalization AFTER the real archive registry
  // committed. Reclaim the same nextRunAt with a new fencing token.
  const uncertain=await runJob("system.backup",backup,{...repository,async completeJobRun(){throw new Error("synthetic lost finalization response");}});
  assert.equal(uncertain.status,RuntimeOutcome.FINALIZE_ERROR);const first=await row("SELECT * FROM backup_records WHERE status='VERIFIED'");assert.ok(first?.encrypted);assert.equal(first.offsiteStatus,"VERIFIED");
  const beforeFiles=(await readdir(root)).sort();await expire("system.backup");const failedReplay=await runJob("system.backup",async ctx=>{assert.equal((await backup(ctx)).reused,true);throw new Error("synthetic post-registry failure");});assert.equal(failedReplay.status,RuntimeOutcome.FAILED);await due("system.backup");const replay=await runJob("system.backup",backup);succeeded(replay);assert.ok(BigInt(replay.fencingToken)>BigInt(uncertain.fencingToken));assert.equal((await row("SELECT count(*)::int AS n FROM backup_records")).n,1);assert.deepEqual((await readdir(root)).sort(),beforeFiles);
  console.log("P22.3.3–4 REAL ENCRYPTED BACKUP + OFFSITE CHECKSUM + CROSS-TOKEN REPLAY PASS");
  // Verify real restoration of business data, not just archive listing.
  step("restore drill");
  const restored=await runRestoreDrill({archivePath:path.join(remote,first.filename),expectedSha256:first.sha256,encryptionKeyFile:key,adminConnectionString:url(port,"postgres",password),registryConnectionString:url(port,"fixture_app",appPassword),backupId:first.id,verifyRestored:async client=>{
    assert.equal((await client.query('SELECT count(*)::int AS n FROM inquiries WHERE "companyId"=$1',[company])).rows[0].n,3);
    assert.equal((await client.query('SELECT "attributionStatus" FROM inquiries WHERE id=$1',[live])).rows[0].attributionStatus,"COMPLETED");
    assert.equal((await client.query("SELECT status FROM mail_events WHERE key='p223-mail'")).rows[0].status,"accepted");
  }});assert.equal(restored.migrations,migrations.length);assert.ok(restored.tables>20);assert.ok((await row("SELECT \"restoreVerifiedAt\" FROM backup_records WHERE id=$1",[first.id])).restoreVerifiedAt);assert.equal((await admin.query("SELECT count(*)::int AS n FROM pg_database WHERE datname LIKE 'gr_drill_%'")).rows[0].n,0);console.log("P22.3.6 ENCRYPTED OFFSITE RESTORE + MIGRATION AND BUSINESS DATA VERIFICATION PASS");
  await due("system.monitor");succeeded(await runJob("system.monitor",monitor));assert.equal((await row("SELECT status FROM operational_alerts WHERE key='backup.overdue'")).status,"RESOLVED");assert.ok(notifications.some(n=>n.alert==="backup.overdue"&&n.status==="RESOLVED"));
  // Stale candidate after successful pg_dump/list is not registered/published.
  step("stale backup and retention");
  await due("system.backup");const stale=await runJob("system.backup",ctx=>runScheduledBackup(ctx,{env,runTool:async(program,args,opts)=>{const output=await runBackupTool(program,args,opts);if(program==="pg_restore")await expire("system.backup");return output;}}));assert.equal(stale.status,RuntimeOutcome.LEASE_LOST);assert.equal((await row("SELECT count(*)::int AS n FROM backup_records")).n,1);assert.deepEqual((await readdir(root)).sort(),beforeFiles);
  // Second occurrence creates a newer recovery point; only old verified
  // plaintext is removed, never the local or offsite ciphertext.
  await admin.query(`UPDATE backup_records SET "createdAt"=now()-interval '10 days' WHERE id=$1`,[first.id]);await writeFile(path.join(root,"manual.dump"),"unmanaged");succeeded(await runJob("system.backup",backup));assert.equal((await row("SELECT count(*)::int AS n FROM backup_records")).n,2);assert.ok(!existsSync(path.join(root,first.filename.slice(0,-4))));assert.ok(existsSync(path.join(root,first.filename)));assert.ok(existsSync(path.join(remote,first.filename)));assert.ok(existsSync(path.join(root,"manual.dump")));console.log("P22.3.4–5 STALE PUBLICATION REJECTED + SAFE REGISTERED PLAINTEXT RETENTION PASS");
  step("scheduler entry and shutdown");
  check();await admin.query(`UPDATE scheduled_jobs SET "intervalMs"=12000,"nextRunAt"=clock_timestamp()-interval '1 second' WHERE "jobKey"='system.monitor'`);await due("system.cleanup");
  const signals=new EventEmitter();const beforeMonitor=BigInt((await row(`SELECT "fencingToken" FROM scheduled_jobs WHERE "jobKey"='system.monitor'`)).fencingToken);const beforeCleanup=BigInt((await row(`SELECT "fencingToken" FROM scheduled_jobs WHERE "jobKey"='system.cleanup'`)).fencingToken);const entry=runScheduler({env:{DATABASE_URL:url(port,"fixture_app",appPassword),SCHEDULER_POLL_INTERVAL_MS:"100",SCHEDULER_MAX_BACKOFF_MS:"1000"},signals});
  // Keep rejection observed while polling the database. Always request stop.
  let entryError;void entry.catch(error=>{entryError=error;});
  try{await until(async()=>{if(entryError)throw entryError;const j=await row(`SELECT "fencingToken",status,"intervalMs",extract(epoch from "nextRunAt"-"lastFinishedAt")::int AS gap FROM scheduled_jobs WHERE "jobKey"='system.monitor'`);const c=await row(`SELECT "fencingToken",status FROM scheduled_jobs WHERE "jobKey"='system.cleanup'`);return BigInt(j.fencingToken)>beforeMonitor&&j.status==="IDLE"&&j.intervalMs===12000&&j.gap===12&&BigInt(c.fencingToken)>beforeCleanup&&c.status==="IDLE";});}finally{signals.emit("SIGTERM");await entry;}
  assert.equal((await row("SELECT status FROM worker_heartbeats WHERE kind='scheduler' ORDER BY \"lastBeatAt\" DESC LIMIT 1")).status,"STOPPED");assert.equal(signals.listenerCount("SIGTERM"),0);console.log("P22.3.9–10 NEW SCHEDULER ENTRY + DATABASE INTERVAL + SHUTDOWN PASS");
  assert.equal((await row(`SELECT count(*)::int AS n FROM scheduled_job_runs WHERE status='RUNNING'`)).n,0);assert.equal((await row(`SELECT count(*)::int AS n FROM inquiries WHERE "companyId"=$1`,[company])).n,3);check();console.log("P22.3.11 BUSINESS AND AUDIT INTEGRITY PASS");
  step("P22.4 scheduler administration"); await verifySchedulerAdmin({pool,admin});
  step("P22.5 real process and database faults");await verifySchedulerFaults({pool,admin,port,appPassword,inspectOwned,required,check});
}catch(error){console.error(`BUSINESS FAILED STEP: ${phase}`);const code=safeSqlCode(error);if(code){console.error(`Business integration SQLSTATE: ${code}`);if(/^\d+$/.test(String(error.position??"")))console.error(`SQL error position: ${error.position}`);const match=/parameter \$(\d+)/i.exec(error.message??"");if(match)console.error(`SQL parameter: $${match[1]}`);}else console.error(error.name==="AssertionError"?error.message:error.message);process.exitCode=1;}
finally{
  for(const p of [pool,admin])if(p)try{await p.end();}catch{console.error("Fixture connection cleanup failed");process.exitCode=1;}
  if(attempted)try{const id=inspectOwned();if(id){const result=docker(["container","rm","--force","--volumes",id]);if(result.status!==0&&inspectOwned())throw new Error(`Fixture cleanup failed: ${name}`);}if(inspectOwned())throw new Error(`Fixture remains: ${name}`);console.log("FIXTURE CONTAINER ABSENCE VERIFIED");}catch(error){console.error(error.message);process.exitCode=1;}
  if(dir)try{await rm(dir,{recursive:true,force:true});if(existsSync(dir))throw new Error("Fixture directory remains");console.log("FIXTURE DIRECTORY ABSENCE VERIFIED");}catch{console.error(`Fixture directory cleanup failed: ${dir}`);process.exitCode=1;}
  process.removeListener("SIGINT",onStop);process.removeListener("SIGTERM",onStop);if(interrupted)process.exitCode=1;
}
if(!process.exitCode)console.log("P22.3 ISOLATED BUSINESS INTEGRATION PASSED");
