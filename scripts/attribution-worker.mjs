import { utcDatabaseUrl } from "./db-utc.mjs";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { createWorkerHeartbeat } from "../lib/worker-heartbeat.mjs";

// Each claim is bounded and has a fencing token; the visitor lock is shared with withdrawal.
export async function processNext(pool) {
 await pool.query(`WITH expired AS (UPDATE traffic_attribution_jobs SET status='FAILED',"lastError"='expired',"leaseUntil"=NULL,"leaseToken"=NULL,"updatedAt"=now() WHERE status IN ('PENDING','PROCESSING') AND (attempts >= 8 OR "createdAt" < now()-interval '24 hours') AND (status='PENDING' OR "leaseUntil" <= now()) RETURNING "inquiryId") UPDATE inquiries i SET "attributionStatus"='FAILED' FROM expired e WHERE i.id=e."inquiryId" AND i."attributionStatus" IN ('PENDING','PROCESSING')`);
 const token=randomUUID();
 const {rows:[job]}=await pool.query(`WITH candidate AS (SELECT "inquiryId" FROM traffic_attribution_jobs WHERE ((status='PENDING' AND "dueAt"<=now()) OR (status='PROCESSING' AND "leaseUntil"<=now())) AND attempts<8 AND "createdAt">=now()-interval '24 hours' ORDER BY "dueAt","inquiryId" LIMIT 1 FOR UPDATE SKIP LOCKED) UPDATE traffic_attribution_jobs j SET status='PROCESSING',attempts=j.attempts+1,"leaseToken"=$1::uuid,"leaseUntil"=now()+interval '1 minute',"updatedAt"=now() FROM candidate c WHERE j."inquiryId"=c."inquiryId" RETURNING j."inquiryId",j."visitorHash",j.attempts`,[token]);
 if(!job)return false;
 const client=await pool.connect();
 try {
  await client.query("BEGIN");
  if(job.visitorHash)await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",[job.visitorHash]);
  const {rows:[current]}=await client.query('SELECT * FROM traffic_attribution_jobs WHERE "inquiryId"=$1 AND status=\'PROCESSING\' AND "leaseToken"=$2::uuid FOR UPDATE',[job.inquiryId,token]);
  if(!current){await client.query("COMMIT");return true;}
  const {rows:[visitor]}=await client.query('SELECT revoked FROM traffic_visitors WHERE "visitorHash"=$1',[current.visitorHash]);
  let status="PENDING", error="session-unavailable";
  if(!visitor || visitor.revoked || !current.sessionId){status="CANCELLED";error=null;}
  else {
   const {rows:[event]}=await client.query('SELECT 1 FROM traffic_events e JOIN inquiries i ON i.id=$3 WHERE e."visitorHash"=$1 AND e."sessionId"=$2::uuid AND e.kind=\'page_view\' AND e."createdAt"<=(i."createdAt" AT TIME ZONE \'UTC\') LIMIT 1',[current.visitorHash,current.sessionId,current.inquiryId]);
   if(event){
    await client.query('INSERT INTO traffic_conversions ("inquiryId","visitorHash","sessionId","createdAt") VALUES ($1,$2,$3,now()) ON CONFLICT ("inquiryId") DO NOTHING',[current.inquiryId,current.visitorHash,current.sessionId]);
    const {rows:[saved]}=await client.query('SELECT "visitorHash","sessionId" FROM traffic_conversions WHERE "inquiryId"=$1',[current.inquiryId]);
    if(saved?.visitorHash===current.visitorHash && saved.sessionId===current.sessionId){status="COMPLETED";error=null;}else{status="FAILED";error="association-conflict";}
   } else if(current.attempts>=8){status="FAILED";}
  }
  await client.query(`UPDATE traffic_attribution_jobs SET status=$3::varchar,"lastError"=$4,"dueAt"=now()+make_interval(secs=>$5::int),"leaseUntil"=NULL,"leaseToken"=NULL,"visitorHash"=CASE WHEN $3::varchar='CANCELLED' THEN NULL ELSE "visitorHash" END,"sessionId"=CASE WHEN $3::varchar='CANCELLED' THEN NULL ELSE "sessionId" END,"updatedAt"=now() WHERE "inquiryId"=$1 AND "leaseToken"=$2::uuid`,[current.inquiryId,token,status,error,Math.min(3600,30*2**current.attempts)]);
  await client.query('UPDATE inquiries SET "attributionStatus"=$2 WHERE id=$1 AND "attributionStatus" IN (\'PENDING\',\'PROCESSING\')',[current.inquiryId,status]);
  await client.query("COMMIT");
 } catch (error) {
  await client.query("ROLLBACK").catch(()=>{});
  if (typeof error?.code === "string" && /^[0-9A-Z]{5}$/.test(error.code)) console.error("Attribution processing error",error.code);
  // If the database itself is unavailable the lease expires for another worker.
  await pool.query(`WITH changed AS (UPDATE traffic_attribution_jobs SET status=CASE WHEN attempts>=8 THEN 'FAILED' ELSE 'PENDING' END,"lastError"='processing-error',"dueAt"=now()+make_interval(secs=>LEAST(3600,30*(2^LEAST(attempts,6)))::int),"leaseUntil"=NULL,"leaseToken"=NULL,"updatedAt"=now() WHERE "inquiryId"=$1 AND status='PROCESSING' AND "leaseToken"=$2::uuid RETURNING "inquiryId",status) UPDATE inquiries i SET "attributionStatus"=c.status FROM changed c WHERE i.id=c."inquiryId" AND i."attributionStatus" IN ('PENDING','PROCESSING')`,[job.inquiryId,token]).catch(()=>{});
 } finally {client.release();}
 return true;
}
export async function run() {
 if(!process.env.DATABASE_URL)throw new Error("Database configuration missing");
 const pool=new Pool({connectionString:utcDatabaseUrl(process.env.DATABASE_URL),max:2,connectionTimeoutMillis:5000,statement_timeout:30000});
 const heartbeat=createWorkerHeartbeat(pool,"attribution");
 let stopping=false;let wake;
 const stop=()=>{stopping=true;wake?.();};process.once("SIGTERM",stop);process.once("SIGINT",stop);
 try {
  await heartbeat.beat("RUNNING");
  do {
   let processed=0;
   try {
    for(let i=0;i<50&&!stopping&&await processNext(pool);i++)processed++;
    await heartbeat.beat("RUNNING",{processed});
   }catch(error){
    if(!process.argv.includes("--loop"))throw error;
    console.error("Attribution worker temporarily unavailable");
   }
   if(!process.argv.includes("--loop")||stopping)break;
   await new Promise(resolve=>{const timer=setTimeout(resolve,30000);wake=()=>{clearTimeout(timer);resolve();};});
   wake=undefined;
  }while(!stopping);
 }finally{
  await heartbeat.stop();
  process.removeListener("SIGTERM",stop);process.removeListener("SIGINT",stop);await pool.end();
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)run().catch(()=>{console.error("Attribution worker unavailable");process.exitCode=1;});
