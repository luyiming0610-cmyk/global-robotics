// Test-only child. All credentials arrive through IPC; refuse non-fixture DBs.
import { Pool } from "pg";
import { createSchedulerRuntime } from "../lib/scheduler-runtime.mjs";
import { createSchedulerWorker } from "../lib/scheduler-worker-lifecycle.mjs";
import { withIdempotentEffect } from "../lib/scheduler-idempotency.mjs";

if (process.argv[2] !== "--p225-isolated" || typeof process.send !== "function") throw new Error("Isolated parent required");
let pool, worker, release, started = false;
const gate = new Promise(resolve => { release = resolve; });
const send = message => { if (process.connected) process.send(message); };
process.on("disconnect", () => { worker?.requestStop(); release(); if (!started) void pool?.end().catch(() => {}); });
async function main(message) {
  if (message.type === "release") { release(); return; }
  if (message.type === "stop") { worker?.requestStop(); return; }
  if (message.type === "start" && worker && !started) {
    started = true;
    const results = await worker.runOnce();
    await worker.stop(); await pool.end(); pool = undefined;
    send({type:"result", result:results[0]});
    if (process.connected) process.disconnect();
    return;
  }
  if (message.type !== "init" || pool) throw new Error("Unexpected fixture message");
  const {port,password,marker,operationKey,hold,timeoutMs} = message;
  if (!Number.isInteger(port) || port<1 || port>65535 || !/^[a-f0-9]{48}$/.test(password) ||
      !/^[a-f0-9-]{36}$/.test(marker) || !/^[a-z0-9-]{1,80}$/.test(operationKey) || typeof hold!=="boolean") throw new Error("Invalid fixture options");
  pool = new Pool({host:"127.0.0.1",port,database:"p223_fixture",user:"fixture_app",password,ssl:false,max:3,connectionTimeoutMillis:1500,statement_timeout:5000,query_timeout:7000});
  pool.on("error",()=>{});
  const identity=await pool.query("SELECT current_database() AS db,current_user AS role,marker FROM p225_identity");
  if(identity.rowCount!==1||identity.rows[0].db!=="p223_fixture"||identity.rows[0].role!=="fixture_app"||identity.rows[0].marker!==marker)throw new Error("Fixture identity mismatch");
  const runtime=createSchedulerRuntime({pool,leaseMs:6000,heartbeatMs:500,executionTimeoutMs:timeoutMs??60000,handlers:{"system.monitor":async context=>{
    const onAbort=()=>send({type:"aborted"});
    context.signal.addEventListener("abort",onAbort,{once:true});
    try {
      const effect=await withIdempotentEffect(context,{operationKey,
        reserve:async(client,identity)=> (await client.query("INSERT INTO p225_receipts (operation_key) VALUES ($1) ON CONFLICT DO NOTHING",[identity.operationKey])).rowCount===1,
        apply:async client=>{if((await client.query("UPDATE p225_counter SET value=value+1 WHERE id=1")).rowCount!==1)throw new Error("Missing counter");}});
      send({type:"effect",effect:effect.status,instanceId:context.instanceId,token:context.fencingToken});
      if(hold)await gate;
      if(context.signal.aborted){
        try{await context.withTransaction(client=>client.query("UPDATE p225_counter SET value=value+1000 WHERE id=1"));send({type:"stale-write-unexpected"});}
        catch{send({type:"stale-write-rejected"});}
      }
      return {effect:effect.status};
    }finally{context.signal.removeEventListener("abort",onAbort);}
  }}});
  worker=createSchedulerWorker({runtime});send({type:"ready",instanceId:runtime.instanceId});
}
process.on("message",message=>{void main(message).catch(async()=>{
  worker?.requestStop();release();await worker?.whenStopped;await pool?.end().catch(()=>{});send({type:"error"});process.exitCode=1;if(process.connected)process.disconnect();
});});
