// Isolated restore verification drill for PostgreSQL custom backups (.dump or encrypted .dump.enc).
import { spawnSync } from "node:child_process";
import { createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, open, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { Client } from "pg";

async function checksum(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

export async function decryptFile(sourcePath, targetPath, keyFile) {
  const raw = (await readFile(keyFile, "utf8")).trim();
  const file = await open(sourcePath, "r");
  const header = Buffer.alloc(34);
  const tag = Buffer.alloc(16);
  let size;
  try {
    size = (await file.stat()).size;
    if (size < 50 || (await file.read(header, 0, 34, 0)).bytesRead !== 34 ||
        (await file.read(tag, 0, 16, size - 16)).bytesRead !== 16 ||
        header.subarray(0, 6).toString("utf8") !== "GRENC1") {
      throw new Error("Invalid encrypted backup header");
    }
  } finally {
    await file.close();
  }
  const salt = header.subarray(6, 22);
  const iv = header.subarray(22, 34);
  const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : scryptSync(raw, salt, 32);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  // Exclusive creation occurs outside the cleanup block. If the target
  // already exists, opening fails without deleting the existing file.
  const target = await open(targetPath, "wx", 0o600);
  try {
    await pipeline(
      createReadStream(sourcePath, { start: 34, end: size - 17 }),
      decipher,
      target.createWriteStream()
    );
  } catch (error) {
    await target.close().catch(() => {});
    await rm(targetPath, { force: true }).catch(() => {});
    throw error;
  } finally {
    await target.close().catch(() => {});
  }
}

export async function runRestoreDrill({
  archivePath,
  expectedSha256,
  encryptionKeyFile,
  adminConnectionString,
  registryConnectionString,
  backupId,
  verifyRestored,
}) {
  if (verifyRestored !== undefined && typeof verifyRestored !== "function") throw new TypeError("Invalid restore verifier");
  if (!archivePath || !adminConnectionString) throw new Error("Restore drill configuration missing");
  const info = await stat(archivePath);
  if (!info.isFile()) throw new Error("Backup archive not found");
  const actualSha = await checksum(archivePath);
  if (expectedSha256 && actualSha !== expectedSha256) throw new Error("Backup checksum mismatch before restore");

  const tempDir = await mkdtemp(path.join(tmpdir(), "gr-restore-drill-"));
  const drillDb = `gr_drill_${randomBytes(6).toString("hex")}`;
  let dumpFile = archivePath;
  const admin = new Client({ connectionString: adminConnectionString, connectionTimeoutMillis: 10000 });
  let dbCreated = false;

  try {
    if (archivePath.endsWith(".enc")) {
      if (!encryptionKeyFile) throw new Error("Encryption key required for encrypted backup");
      dumpFile = path.join(tempDir, "decrypted.dump");
      await decryptFile(archivePath, dumpFile, encryptionKeyFile);
    }

    const listResult = spawnSync("pg_restore", ["--list", dumpFile], { stdio: "ignore", timeout: 60000, windowsHide: true });
    if (listResult.error || listResult.status !== 0) throw new Error("pg_restore --list failed");

    await admin.connect();
    await admin.query(`CREATE DATABASE "${drillDb}"`);
    dbCreated = true;

    const targetUrl = new URL(adminConnectionString);
    targetUrl.pathname = `/${drillDb}`;
    const restoreEnv = { ...process.env };
    delete restoreEnv.PGSERVICE;
    delete restoreEnv.PGSERVICEFILE;
    delete restoreEnv.PGHOSTADDR;
    const restoreResult = spawnSync(
      "pg_restore",
      ["--exit-on-error", "--single-transaction", "--no-password", "--dbname", drillDb, dumpFile],
      { stdio: "pipe", encoding: "utf8", timeout: 120000, windowsHide: true,
        env: { ...restoreEnv, PGHOST: targetUrl.hostname, PGPORT: targetUrl.port || "5432",
          PGUSER: decodeURIComponent(targetUrl.username), PGPASSWORD: decodeURIComponent(targetUrl.password),
          PGDATABASE: drillDb,
          ...(targetUrl.searchParams.has("sslmode") ? { PGSSLMODE: targetUrl.searchParams.get("sslmode") } : {}) } },
    );
    if (restoreResult.error || restoreResult.status !== 0) {
      const stderr = restoreResult.stderr || "";
      const reason =
        restoreResult.error?.code === "ETIMEDOUT" ? "timeout" :
        /service/i.test(stderr) ? "service-configuration" :
        /password authentication|no password supplied/i.test(stderr) ? "authentication" :
        /permission denied/i.test(stderr) ? "permission" :
        /could not connect|connection refused/i.test(stderr) ? "connection" :
        "restore-sql-or-archive-error";
      throw new Error("pg_restore failed: " + reason);
    }

    const verify = new Client({ connectionString: targetUrl.toString(), connectionTimeoutMillis: 10000 });
    await verify.connect();
    let migrations = 0;
    let tables = 0;
    try {
      const mRes = await verify.query(
        `SELECT count(*) AS count FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`,
      );
      migrations = Number(mRes.rows[0]?.count ?? 0);
      const tRes = await verify.query(
        `SELECT count(*) AS count FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
      );
      tables = Number(tRes.rows[0]?.count ?? 0);
      await verifyRestored?.(verify);
    } finally {
      await verify.end().catch(() => {});
    }

    if (registryConnectionString && backupId) {
      const reg = new Client({ connectionString: registryConnectionString, connectionTimeoutMillis: 10000 });
      await reg.connect();
      try {
        const result = await reg.query(
          `UPDATE backup_records SET "restoreVerifiedAt" = now() WHERE id=$1::uuid AND sha256=$2 AND status='VERIFIED'`,
          [backupId, actualSha]);
        if (!result.rowCount) throw new Error("Archive does not match the backup registry");
      } finally {
        await reg.end().catch(() => {});
      }
    }

    return { ok: true, sha256: actualSha, migrations, tables };
  } finally {
    try {
      if (dbCreated) await admin.query(`DROP DATABASE IF EXISTS "${drillDb}" WITH (FORCE)`);
    } finally {
      try { await admin.end(); } finally { await rm(tempDir, { recursive: true, force: true }); }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runRestoreDrill({
    archivePath: process.env.BACKUP_ARCHIVE_PATH,
    expectedSha256: process.env.BACKUP_EXPECTED_SHA256,
    encryptionKeyFile: process.env.BACKUP_ENCRYPTION_KEY_FILE,
    adminConnectionString: process.env.PG_RESTORE_DRILL_URL,
    registryConnectionString: process.env.DATABASE_URL,
    backupId: process.env.BACKUP_RECORD_ID,
  })
    .then((res) => console.log(`Restore drill passed: ${res.tables} tables, ${res.migrations} migrations`))
    .catch((err) => {
      console.error(`Restore drill failed: ${err.message}`);
      process.exitCode = 1;
    });
}
