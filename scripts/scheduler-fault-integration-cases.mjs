import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { LeaseLostError,withFencedTransaction,completeJobRun } from "../lib/scheduler-repository.mjs";

const job="system.monitor";
function cleanEnv(){return Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(path|systemroot|windir|temp|tmp|tmpdir|home|userprofile|pathext|comspec)$/i.test(k)));}
export async function verifySchedulerFaults({pool,admin,port,appPassword,inspectOwned,required,check}) {
  assert.ok(inspectOwned(),"Owned PostgreSQL fixture required");
  assert.equal((await admin.query("SELECT current_database() AS db")).rows[0].db,"p223_fixture");
  const marker=randomUUID();
  await admin.query("CREATE TABLE p225_identity(marker text PRIMARY KEY); CREATE TABLE p225_receipts(operation_key text PRIMARY KEY); CREATE TABLE p225_counter(id int PRIMARY KEY,value int NOT NULL); INSERT INTO p225_counter VALUES (1,0); GRANT SELECT ON p225_identity TO fixture_app; GRANT SELECT,INSERT ON p225_receipts TO fixture_app; GRANT SELECT,UPDATE ON p225_counter TO fixture_app");
  await admin.query("INSERT INTO p225_identity VALUES ($1)",[marker]);
  const children=new Set();
  function spawnWorker(operationKey,{hold=false,timeoutMs=60000}={}){
    const child=fork(fileURLToPath(new URL("./scheduler-fault-worker.mjs",import.meta.url)),["--p225-isolated"],{env:cleanEnv(),stdio:["ignore","ignore","ignore","ipc"],execArgv:[],windowsHide:true});
    const messages=[];let exited=false,exitInfo,error;
    const closed=new Promise(resolve=>child.once("close",(code,signal)=>{exited=true;exitInfo={code,signal};resolve(exitInfo);}));
    child.on("message",message=>messages.push(message));child.on("error",err=>{error=err;});
    const handle={child,closed,messages,send:type=>{assert.ok(child.connected);child.send({type});},async wait(type,ms=20000){const end=Date.now()+ms;while(Date.now()<end){check();const found=messages.find(m=>m.type===type);if(found)return found;if(error||exited||messages.some(m=>m.type==="error"))throw new Error(`Fault worker stopped before ${type}`);await sleep(50);}throw new Error(`Fault worker event timed out: ${type}`);},async kill(){if(!exited)child.kill("SIGKILL");const info=await Promise.race([closed,sleep(10000,undefined,{ref:false}).then(()=>null)]);assert.ok(info,"Fault child did not terminate");return info;}};
    children.add(handle);child.send({type:"init",port,password:appPassword,marker,operationKey,hold,timeoutMs});return handle;
  }
  async function row(){return (await admin.query('SELECT * FROM scheduled_jobs WHERE "jobKey"=$1',[job])).rows[0];}
  async function count(){return (await admin.query("SELECT value FROM p225_counter WHERE id=1")).rows[0].value;}
  async function due(){assert.equal((await admin.query(`UPDATE scheduled_jobs SET "nextRunAt"=clock_timestamp()-interval '1 second' WHERE "jobKey"=$1 AND status='IDLE'`,[job])).rowCount,1);}
  async function until(fn,ms=25000){const end=Date.now()+ms;while(Date.now()<end){check();if(await fn())return;await sleep(100);}throw new Error("Fault fixture condition timed out");}
  async function expireNaturally(){await until(async()=> (await admin.query('SELECT "leaseExpiresAt"<=clock_timestamp() AS expired FROM scheduled_jobs WHERE "jobKey"=$1 AND status=\'RUNNING\'',[job])).rows[0]?.expired===true);}
  async function start(key,opts){const w=spawnWorker(key,opts);await w.wait("ready");w.send("start");return w;}
  async function result(w,status){const {result:r}=await w.wait("result");assert.equal(r.status,status);assert.equal((await w.closed).code,0);assert.ok(!w.messages.some(m=>m.type==="stale-write-unexpected"));return r;}
  async function replay(key){const w=await start(key);const effect=await w.wait("effect");assert.equal(effect.effect,"ALREADY_APPLIED");return result(w,"SUCCEEDED");}
  async function assertStale(old){const lease={jobKey:job,leaseOwner:old.instanceId,fencingToken:old.token};await assert.rejects(withFencedTransaction(pool,lease,c=>c.query("UPDATE p225_counter SET value=value+1000 WHERE id=1")),LeaseLostError);assert.equal(await completeJobRun(pool,lease,{}),null);}
  let dbStopped=false;
  try{
    console.log("FAULT STEP: four independent competing workers");await due();const before=BigInt((await row()).fencingToken);
    const workers=Array.from({length:4},()=>spawnWorker("competition"));await Promise.all(workers.map(w=>w.wait("ready")));workers.forEach(w=>w.send("start"));
    const outcomes=await Promise.all(workers.map(async w=>(await w.wait("result")).result));await Promise.all(workers.map(w=>w.closed));
    assert.equal(outcomes.filter(r=>r.status==="SUCCEEDED").length,1);assert.equal(outcomes.filter(r=>r.status==="NOT_CLAIMED").length,3);assert.equal(await count(),1);assert.equal(BigInt((await row()).fencingToken),before+1n);console.log("P22.5.1–2 FOUR PROCESS COMPETITION PASS");
    console.log("FAULT STEP: long handler renewal");await due();const long=await start("long-renewal",{hold:true});const le=await long.wait("effect");const initial=(await row()).leaseExpiresAt.getTime();
    await until(async()=> (await row()).leaseExpiresAt.getTime()>initial+5000 && Date.now()>initial);const rival=await start("long-rival");await result(rival,"NOT_CLAIMED");long.send("release");await result(long,"SUCCEEDED");assert.equal(await count(),2);console.log("P22.5.8 LONG HANDLER RENEWAL BEYOND ORIGINAL LEASE PASS");
    console.log("FAULT STEP: hard kill after durable effect");await due();const killed=await start("crash-replay",{hold:true});const old=await killed.wait("effect");assert.equal(old.effect,"APPLIED");const terminated=await killed.kill();assert.notEqual(terminated.code,0);await expireNaturally();const recovered=await replay("crash-replay");assert.ok(BigInt(recovered.fencingToken)>BigInt(old.token));await assertStale(old);assert.equal(await count(),3);console.log("P22.5.3–4 FORCED PROCESS TERMINATION + NATURAL LEASE TAKEOVER PASS");
    console.log("FAULT STEP: actual PostgreSQL stop and restart");await due();const stranded=await start("db-restart",{hold:true});const stale=await stranded.wait("effect");const id=inspectOwned();assert.ok(id);dbStopped=true;required(["stop","--time","1",id]);await stranded.wait("aborted");assert.equal(inspectOwned(),id);required(["start",id]);dbStopped=false;
    await until(async()=>{try{return (await admin.query("SELECT current_database() AS db")).rows[0].db==="p223_fixture";}catch{return false;}},60000);await expireNaturally();const afterRestart=await replay("db-restart");assert.ok(BigInt(afterRestart.fencingToken)>BigInt(stale.token));await assertStale(stale);stranded.send("release");await stranded.wait("stale-write-rejected");await result(stranded,"LEASE_LOST");assert.equal(await count(),4);console.log("P22.5.5–7 REAL DATABASE RESTART + OLD WORKER FENCING PASS");
    console.log("FAULT STEP: execution timeout and graceful stop");await due();const timed=await start("timeout",{hold:true,timeoutMs:1800});await timed.wait("effect");await timed.wait("aborted");timed.send("release");await timed.wait("stale-write-rejected");await result(timed,"TIMED_OUT");await due();await replay("timeout");assert.equal(await count(),5);
    await due();const stopped=await start("shutdown",{hold:true});await stopped.wait("effect");stopped.send("stop");await stopped.wait("aborted");stopped.send("release");await stopped.wait("stale-write-rejected");await result(stopped,"ABANDONED");await expireNaturally();await replay("shutdown");assert.equal(await count(),6);console.log("P22.5.9–10 TIMEOUT + SHUTDOWN + DURABLE EFFECT REPLAY PASS");
    const audit=(await admin.query(`SELECT count(*) FILTER (WHERE status='RUNNING')::int AS running,count(*) FILTER (WHERE status='TIMED_OUT')::int AS timed FROM scheduled_job_runs WHERE "jobKey"=$1`,[job])).rows[0];assert.equal(audit.running,0);assert.ok(audit.timed>=4);assert.equal((await admin.query("SELECT count(*)::int AS n FROM p225_receipts")).rows[0].n,6);assert.equal((await row()).status,"IDLE");assert.ok(le.token);console.log("P22.5.11 FAULT DATA AND AUDIT INTEGRITY PASS");
  }finally{
    if(dbStopped){const id=inspectOwned();if(id)required(["start",id]);}
    await Promise.all([...children].map(w=>w.kill()));console.log("P22.5 CHILD PROCESS CLEANUP VERIFIED");
  }
}
