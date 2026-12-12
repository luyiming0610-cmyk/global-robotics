// Scheduled retention: run with the application's database credentials, never log connection details.
import { utcDatabaseUrl } from "./db-utc.mjs";
import { Client } from "pg";
if (!process.env.DATABASE_URL) { console.error("Traffic cleanup: database configuration missing"); process.exitCode=1; }
else {
 const client=new Client({connectionString:utcDatabaseUrl(process.env.DATABASE_URL),connectionTimeoutMillis:10000,statement_timeout:30000});
 try {
  await client.connect();
  for(const [name,sql] of [
   ["events",'DELETE FROM traffic_events WHERE id IN (SELECT id FROM traffic_events WHERE "createdAt" < now() - interval \'90 days\' LIMIT 1000)'],
   ["jobs",'WITH old AS (DELETE FROM traffic_attribution_jobs WHERE "inquiryId" IN (SELECT "inquiryId" FROM traffic_attribution_jobs WHERE "createdAt" < now() - interval \'90 days\' LIMIT 1000) RETURNING "inquiryId",status) UPDATE inquiries i SET "attributionStatus"=CASE WHEN old.status IN (\'PENDING\',\'PROCESSING\') THEN \'FAILED\' ELSE i."attributionStatus" END FROM old WHERE i.id=old."inquiryId"'],
   ["conversions",'DELETE FROM traffic_conversions WHERE "inquiryId" IN (SELECT "inquiryId" FROM traffic_conversions WHERE "createdAt" < now() - interval \'90 days\' LIMIT 1000)'],
   ["visitors",'DELETE FROM traffic_visitors WHERE "visitorHash" IN (SELECT "visitorHash" FROM traffic_visitors WHERE (revoked = false AND "updatedAt" < now() - interval \'90 days\') OR (revoked = true AND COALESCE("revokedAt", "updatedAt") < now() - interval \'180 days\') LIMIT 1000)'],
  ]) {
   let total=0;for(let i=0;i<10;i++){const result=await client.query(sql);total+=result.rowCount;if(result.rowCount<1000)break;}
   console.log(`Traffic cleanup ${name}: ${total}`);
  }
 } catch { console.error("Traffic cleanup failed"); process.exitCode=1; }
 finally { await client.end().catch(()=>{}); }
}
