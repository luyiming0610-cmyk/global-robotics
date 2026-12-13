import test from "node:test";
import assert from "node:assert/strict";
import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import { HEALTH_FILE,checkSchedulerHealth,validHealthIdentity,processStartTicks } from "../lib/scheduler-health.mjs";
const marker={workerId:"scheduler:test:10:abc",instanceId:randomUUID(),pid:10,host:hostname(),startTicks:"123"};
const env={SCHEDULER_HEALTH_FILE:HEALTH_FILE,DATABASE_URL:"postgresql://fixture:fixture@127.0.0.1:1/fixture"};
function fixture({record=marker,rowCount=1,queryError=false,probeError=false,wrongStart=false}={}){
  const calls=[];
  return {calls,options:{env,read:async()=>JSON.stringify(record),probePid:pid=>{calls.push(["probe",pid]);if(probeError)throw new Error("not running");return wrongStart?"124":"123";},makePool:opts=>{calls.push(["pool",opts.max]);return {query:async(sql,params)=>{calls.push(["query",sql,params]);if(queryError)throw new Error("unavailable");return{rowCount};},end:async()=>{calls.push(["end"]);}};}}};
}
test("health identity is bound to this host and a valid worker instance",()=>{assert.ok(validHealthIdentity(marker));for(const bad of [{...marker,host:"other"},{...marker,workerId:"mail:test"},{...marker,instanceId:"bad"},{...marker,pid:0},null])assert.equal(validHealthIdentity(bad),false);});
test("health requires exact local live process and fresh database heartbeat",async()=>{const f=fixture();assert.equal(await checkSchedulerHealth(f.options),true);assert.deepEqual(f.calls[2][2],[marker.workerId,marker.pid,marker.instanceId]);assert.match(f.calls[2][1],/90 seconds/);assert.match(f.calls[2][1],/status='RUNNING'/);assert.deepEqual(f.calls.at(-1),["end"]);});
test("missing or stale heartbeat is unhealthy",async()=>{const f=fixture({rowCount:0});assert.equal(await checkSchedulerHealth(f.options),false);assert.deepEqual(f.calls.at(-1),["end"]);});
test("database outage is unhealthy and connection closes",async()=>{const f=fixture({queryError:true});assert.equal(await checkSchedulerHealth(f.options),false);assert.deepEqual(f.calls.at(-1),["end"]);});
test("dead PID and malformed marker never query database",async()=>{for(const opts of [{probeError:true},{wrongStart:true},{record:{...marker,host:"wrong"}}]){const f=fixture(opts);assert.equal(await checkSchedulerHealth(f.options),false);assert.ok(!f.calls.some(c=>c[0]==="pool"));}});
test("missing configuration or arbitrary marker path fails closed",async()=>{for(const value of [{},{...env,SCHEDULER_HEALTH_FILE:"/another/file"}]){const f=fixture();assert.equal(await checkSchedulerHealth({...f.options,env:value}),false);assert.equal(f.calls.length,0);}});

test("proc stat handles a process name containing spaces and parentheses",()=>{assert.equal(processStartTicks("10 (a b)c) S "+Array.from({length:18},()=>"0").join(" ")+" 123 0"),"123");assert.throws(()=>processStartTicks("bad"));});
