import { utcDatabaseUrl } from "./db-utc.mjs";
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { Client } from "pg";

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Supply an administrator email");
let password = "";
for await (const chunk of process.stdin) password += chunk;
password = password.replace(/\r?\n$/, "");
if (password.length < 16 || password.length > 128) throw new Error("Use a 16 to 128 character password");
const hash = await hashPassword(password);
const db = new Client({ connectionString: utcDatabaseUrl(process.env.DATABASE_URL) });
await db.connect();
try {
  await db.query("BEGIN");
  await db.query('LOCK TABLE "user" IN SHARE ROW EXCLUSIVE MODE');
  if ((await db.query("SELECT 1 FROM \"user\" WHERE role = 'admin' LIMIT 1")).rowCount) throw new Error("Administrator already exists");
  const id = randomUUID();
  await db.query('INSERT INTO "user"(id,name,email,role,"updatedAt") VALUES ($1,$2,$2,\'admin\',now())', [id,email]);
  await db.query('INSERT INTO account(id,"accountId","providerId","userId",password,"updatedAt") VALUES ($1,$2,\'credential\',$2,$3,now())',[randomUUID(),id,hash]);
  await db.query("COMMIT");
  console.log("Administrator created");
} finally {
  await db.end();
}
