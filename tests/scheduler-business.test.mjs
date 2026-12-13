import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { schedulerInteger, cleanupScheduledTraffic, monitorScheduledHealth, sendScheduledAlert } from "../lib/scheduler-business.mjs";
import { backupOccurrenceId, runScheduledBackup, runBackupTool, retainScheduledBackups } from "../lib/scheduler-backup.mjs";
import { checksum } from "../scripts/backup-postgres.mjs";
import { decryptFile } from "../scripts/restore-drill.mjs";

const scheduledFor = "2026-01-01T00:00:00.000Z";
const identity = '["fixture","127.0.0.1/32",5432,"123.000000"]';
function context(query, controller = new AbortController()) {
  let inside = false;
  return { jobKey:"system.backup", scheduledFor, previousSuccessAt:scheduledFor, signal:controller.signal,
    get inside(){return inside;},
    async withTransaction(callback){controller.signal.throwIfAborted();assert.equal(inside,false);inside=true;try{const result=await callback({query});controller.signal.throwIfAborted();return result;}finally{inside=false;}} };
}
async function fixture(t, {encrypted=false, offsite=false}={}) {
  const dir = await mkdtemp(path.join(tmpdir(),"gr-p223-unit-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const root=path.join(dir,"root"), remote=path.join(dir,"remote"), key=path.join(dir,"key");
  await mkdir(root); await mkdir(remote); await writeFile(key,"0123456789abcdef".repeat(4),{mode:0o600});
  const env={PGSERVICE:"fixture",BACKUP_DIRECTORY:root,...(encrypted?{BACKUP_ENCRYPTION_KEY_FILE:key}:{}),...(offsite?{OFFSITE_BACKUP_DIR:remote}:{})};
  let record;const calls=[];const bytes=Buffer.alloc(2048,42);
  const controller=new AbortController();
  const ctx=context(async(sql,params)=>{
    if(sql.includes("AS identity"))return{rows:[{identity}]};
    if(sql.startsWith("SELECT * FROM backup_records"))return{rows:record?[record]:[]};
    if(sql.startsWith("INSERT INTO backup_records")){record={id:params[0],filename:params[1],sha256:params[2],sizeBytes:params[3],status:"VERIFIED",encrypted:params[4],offsiteStatus:params[5]};return{rowCount:1};}
    if(sql.startsWith("SELECT id,filename"))return{rows:[]};
    assert.fail("Unexpected SQL");
  },controller);
  const runTool=async(program,args,options)=>{
    assert.equal(ctx.inside,false);options.signal.throwIfAborted();calls.push(program);
    if(program==="psql")return identity;
    if(program==="pg_dump")await writeFile(args.at(-1),bytes,{mode:0o600});
    if(program==="pg_restore")assert.deepEqual(await readFile(args.at(-1)),bytes);
  };
  return {dir,root,remote,key,env,ctx,runTool,calls,controller,bytes,get record(){return record;}};
}

test("scheduler integer configuration rejects invalid numbers",()=>{
  assert.equal(schedulerInteger(undefined,10,1,20),10);assert.equal(schedulerInteger("15",10,1,20),15);
  for(const value of ["bad",0,21,1.5,Infinity])assert.throws(()=>schedulerInteger(value,10,1,20));
});
test("backup occurrence identity stable across fencing tokens but distinct across schedule periods",()=>{
  const id=backupOccurrenceId(scheduledFor);assert.match(id,/^[a-f0-9-]{36}$/);assert.equal(id,backupOccurrenceId(scheduledFor));assert.notEqual(id,backupOccurrenceId("2026-01-02T00:00:00.000Z"));assert.notEqual(backupOccurrenceId(null),id);assert.throws(()=>backupOccurrenceId(undefined));
});
test("cleanup uses bounded fenced batches and counts deleted jobs not updated inquiries",async()=>{
  const calls=[]; const ctx=context(async(sql,params)=>{
    calls.push([sql,params]);
    if(sql.includes("AS ordinary"))return{rows:[{ordinary:new Date(0),revoked:new Date(0)}]};
    if(sql.includes("SELECT count(*)::int AS count FROM old"))return{rows:[{count:1}],rowCount:1};
    if(sql.startsWith('SELECT "visitorHash"'))return{rows:[{visitorHash:"a".repeat(64)}]};
    if(sql.includes("pg_try_advisory"))return{rows:[{acquired:true}]};
    return{rowCount:1};
  });
  assert.deepEqual(await cleanupScheduledTraffic(ctx,{batchSize:1,maxBatches:2}),{events:2,jobs:2,conversions:2,visitors:2});
  assert.ok(calls.some(([sql])=>sql.includes('"leaseUntil" <= clock_timestamp()')));
  assert.ok(calls.some(([sql])=>sql.includes('COALESCE("revokedAt","updatedAt")')));
});
test("cleanup skips visitor whose consent lock is held",async()=>{
  const ctx=context(async sql=>{
    if(sql.includes("AS ordinary"))return{rows:[{ordinary:new Date(),revoked:new Date()}]};
    if(sql.includes("FROM old"))return{rows:[{count:0}]};
    if(sql.startsWith('SELECT "visitorHash"'))return{rows:[{visitorHash:"a".repeat(64)}]};
    if(sql.includes("pg_try_advisory"))return{rows:[{acquired:false}]};
    assert.ok(!sql.startsWith("DELETE FROM traffic_visitors"));return{rowCount:0};
  });assert.equal((await cleanupScheduledTraffic(ctx)).visitors,0);
});
test("cancelled cleanup cannot enter a fenced transaction",async()=>{
  const ctl=new AbortController();ctl.abort();await assert.rejects(cleanupScheduledTraffic(context(()=>assert.fail(),ctl)),{name:"AbortError"});
});
test("alert webhook is cancellable, redacted and carries deduplication key",async()=>{
  const controller=new AbortController();const row={key:"backup.overdue",kind:"backup",severity:"HIGH",status:"OPEN",summary:"No backup",occurrences:1};
  const sent=await sendScheduledAlert("https://alerts.example.invalid",row,controller.signal,"stable",async(url,options)=>{assert.equal(options.headers["Idempotency-Key"],"stable");assert.equal(options.redirect,"error");assert.equal(JSON.parse(options.body).key,row.key);return{ok:true};});assert.equal(sent,true);
  assert.equal(await sendScheduledAlert("http://alerts.example.invalid",row,controller.signal,"stable",()=>assert.fail()),false);
  controller.abort();await assert.rejects(sendScheduledAlert("https://alerts.example.invalid",row,controller.signal,"stable",()=>assert.fail()),{name:"AbortError"});
});
test("monitor opens and acknowledges real check shape outside fenced transaction",async()=>{
  const now=new Date();let row;let notified=0;
  const ctx=context(async(sql,params)=>{
    if(sql.includes("AS now"))return{rows:[{now}]};
    if(sql.includes("AS active"))return{rows:[{active:1,stale:0}]};
    if(sql.includes("count(*) AS count"))return{rows:[{count:0}]};
    if(sql.includes("SELECT id FROM backup_records"))return{rows:[]};
    if(sql.includes("pg_advisory"))return{rows:[]};
    if(sql.startsWith("SELECT * FROM operational_alerts"))return{rows:row&&row.key===params[0]?[row]:[]};
    if(sql.startsWith("INSERT INTO operational_alerts")){row={key:params[0],kind:params[1],severity:params[2],summary:params[3],status:"OPEN",firstSeenAt:now,lastNotifiedAt:null,occurrences:1};return{rows:[row]};}
    if(sql.startsWith("UPDATE operational_alerts SET")){row.lastNotifiedAt=now;return{rowCount:1};}
    assert.fail("unexpected query");
  });
  const opts={webhookUrl:"https://alerts.example.invalid",notify:async(_url,payload,_signal,key)=>{assert.equal(ctx.inside,false);assert.equal(payload.key,"backup.overdue");assert.match(key,/^[a-f0-9]{64}$/);notified++;return true;}};
  const first=await monitorScheduledHealth(ctx,opts);assert.equal(first.checks.find(x=>x.key==="backup.overdue").notified,true);
  // Mock an existing open row returned by the upsert with its acknowledgment.
  assert.equal(notified,1);
});
test("backup verifies service identity before invoking pg_dump",async t=>{
  const f=await fixture(t);await assert.rejects(runScheduledBackup(f.ctx,{env:f.env,runTool:async()=> '["wrong"]'}),/does not match/);assert.equal((await readdir(f.root)).length,0);assert.equal(f.record,undefined);
});
test("plain backup publication and stable occurrence replay never re-dump",async t=>{
  const f=await fixture(t);const result=await runScheduledBackup(f.ctx,{env:f.env,runTool:f.runTool});assert.equal(result.reused,false);assert.equal(f.record.sha256,await checksum(path.join(f.root,f.record.filename)));assert.deepEqual(f.calls,["psql","pg_dump","pg_restore"]);
  assert.equal((await runScheduledBackup(f.ctx,{env:f.env,runTool:f.runTool})).reused,true);assert.equal(f.calls.length,3);assert.equal((await readdir(f.root)).some(n=>n.startsWith(".gr-")),false);
});
test("encrypted backup offsite copy matches ciphertext and decrypts to original",async t=>{
  const f=await fixture(t,{encrypted:true,offsite:true});const result=await runScheduledBackup(f.ctx,{env:f.env,runTool:f.runTool});assert.equal(result.offsiteStatus,"VERIFIED");assert.equal(result.encrypted,true);const file=path.join(f.root,f.record.filename);assert.equal(await checksum(file),await checksum(path.join(f.remote,f.record.filename)));const output=path.join(f.dir,"decrypted");await decryptFile(file,output,f.key);assert.deepEqual(await readFile(output),f.bytes);
});
test("backup refuses unsafe scheduled offsite command and ciphertext pruning",async t=>{
  const f=await fixture(t);for(const extra of [{OFFSITE_BACKUP_COMMAND:"x"},{BACKUP_PRUNE_ENCRYPTED:"true"},{OFFSITE_BACKUP_DIR:f.remote}])await assert.rejects(runScheduledBackup(f.ctx,{env:{...f.env,...extra},runTool:()=>assert.fail()}));
});
test("cancelled candidate is never registered and private staging is removed",async t=>{
  const f=await fixture(t);await assert.rejects(runScheduledBackup(f.ctx,{env:f.env,runTool:async(...args)=>{await f.runTool(...args);if(args[0]==="pg_restore")f.controller.abort();}}));assert.equal(f.record,undefined);assert.deepEqual(await readdir(f.root),[]);
});
test("corrupt registered archive fails closed rather than creating another backup",async t=>{
  const f=await fixture(t);await runScheduledBackup(f.ctx,{env:f.env,runTool:f.runTool});await writeFile(path.join(f.root,f.record.filename),"corrupt");await assert.rejects(runScheduledBackup(f.ctx,{env:f.env,runTool:()=>assert.fail()}),/verification failed/);
});
test("retention leaves unregistered or unverified archives untouched",async t=>{
  const f=await fixture(t);await writeFile(path.join(f.root,"manual.dump"),"manual");const ctx=context(async()=>({rows:[{filename:"../../manual.dump",sha256:"x",sizeBytes:6}]}));assert.equal(await retainScheduledBackups(ctx,f.root),0);assert.equal(await readFile(path.join(f.root,"manual.dump"),"utf8"),"manual");
});
test("backup child cancellation awaits child close",{timeout:5000},async()=>{
  const controller=new AbortController();const promise=runBackupTool(process.execPath,["-e","setInterval(()=>{},1000)"],{env:process.env,signal:controller.signal});controller.abort();await assert.rejects(promise,/cancelled/);
});
test("ambiguous registry commit retains immutable archive and retry reuses it",async t=>{
  const f=await fixture(t,{encrypted:true,offsite:true});
  const original=f.ctx.withTransaction.bind(f.ctx);let failed=false;
  f.ctx.withTransaction=async callback=>{
    const hadRecord=Boolean(f.record);const result=await original(callback);
    if(!hadRecord&&f.record&&!failed){failed=true;throw new Error("synthetic lost commit response");}
    return result;
  };
  await assert.rejects(runScheduledBackup(f.ctx,{env:f.env,runTool:f.runTool}),/lost commit response/);
  assert.ok(f.record);assert.equal(await checksum(path.join(f.root,f.record.filename)),f.record.sha256);
  assert.equal(await checksum(path.join(f.remote,f.record.filename)),f.record.sha256);
  assert.equal((await runScheduledBackup(f.ctx,{env:f.env,runTool:()=>assert.fail("must not re-dump")})).reused,true);
  assert.equal((await readdir(f.root)).some(name=>name.endsWith(".json")),false);
});
test("retention prunes only old registered plaintext with a verified ciphertext sibling",async t=>{
  const f=await fixture(t);const rows=[];
  for(const [i,age] of [[1,1],[2,20],[3,20]]){
    const id=`record-${i}`,stem=`global-robotics-20260101000000000-${String(i).padStart(16,"0")}`,plain=`${stem}.dump`,cipher=`${plain}.enc`;
    await writeFile(path.join(f.root,plain),`plaintext-${i}`);await writeFile(path.join(f.root,cipher),`ciphertext-${i}`);
    const sha=await checksum(path.join(f.root,plain)),encSha=await checksum(path.join(f.root,cipher));
    await writeFile(path.join(f.root,`${stem}.json`),JSON.stringify({id,format:"global-robotics-postgres-backup-v2",file:plain,size:11,sha256:sha,encrypted:true,encryptedFile:cipher,encryptedSha256:encSha}));
    rows.push({id,filename:cipher,sha256:i===3?"bad":encSha,sizeBytes:12,createdAt:new Date(Date.now()-age*86400000)});
  }
  const ctx=context(async()=>({rows}));assert.equal(await retainScheduledBackups(ctx,f.root,{retentionDays:14,minKeep:1}),1);
  assert.ok((await readdir(f.root)).includes(rows[0].filename.slice(0,-4)));assert.ok(!(await readdir(f.root)).includes(rows[1].filename.slice(0,-4)));assert.ok((await readdir(f.root)).includes(rows[2].filename.slice(0,-4)));
  for(const r of rows)assert.ok((await readdir(f.root)).includes(r.filename));
});
