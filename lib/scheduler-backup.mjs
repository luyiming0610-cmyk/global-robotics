import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import {
  chmod,
  copyFile,
  link,
  lstat,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { checksum, encryptFile } from "../scripts/backup-postgres.mjs";
import { schedulerInteger } from "./scheduler-business.mjs";

// Never print child output or credentials. Await close, including after abort.
export function runBackupTool(
  program,
  args,
  { env, signal, capture = false, timeoutMs = 1800000 } = {},
) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    let output = "",
      failure = false,
      escalation;
    const child = spawn(program, args, {
      env,
      windowsHide: true,
      stdio: ["ignore", capture ? "pipe" : "ignore", "ignore"],
    });
    const stop = () => {
      failure = true;
      child.kill("SIGTERM");
      if (!escalation) escalation = setTimeout(() => child.kill("SIGKILL"), 2000);
    };
    const timer = setTimeout(stop, timeoutMs);
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
    child.stdout?.on("data", (chunk) => {
      if (output.length + chunk.length > 65536) stop();
      else output += chunk;
    });
    child.once("error", () => {
      failure = true;
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      clearTimeout(escalation);
      signal.removeEventListener("abort", stop);
      if (failure || signal.aborted || code !== 0)
        reject(new Error("Backup utility failed or was cancelled"));
      else resolve(output.trim());
    });
  });
}

export function backupOccurrenceId(previousSuccessAt) {
  // nextRunAt changes on failure. Anchor an occurrence to the previous
  // successful finalization instead; this is stable across retries and takeover.
  if (
    previousSuccessAt !== null &&
    (typeof previousSuccessAt !== "string" ||
      !Number.isFinite(Date.parse(previousSuccessAt)) ||
      new Date(previousSuccessAt).toISOString() !== previousSuccessAt)
  )
    throw new Error("Backup occurrence missing");
  const hex = createHash("sha256")
    .update(`global-robotics:system.backup:${previousSuccessAt ?? "initial"}`)
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const archivePattern = /^global-robotics-\d+-[0-9a-f]{16}\.dump(?:\.enc)?$/;
async function regular(file) {
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error("Backup is not a regular file");
  return info;
}
async function verify(file, sha, size) {
  const info = await regular(file);
  if ((size != null && BigInt(info.size) !== BigInt(size)) || (await checksum(file)) !== sha)
    throw new Error("Backup verification failed");
}
async function directory(value) {
  if (!value || !path.isAbsolute(value)) throw new Error("Invalid backup directory");
  const root = await realpath(value);
  if (!(await stat(root)).isDirectory()) throw new Error("Backup directory unavailable");
  return root;
}
function inside(parent, child) {
  const relative = path.relative(parent, child);
  return (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))
  );
}
function backupEnv(env) {
  // libpq service configuration is explicitly trusted, not inherited from the
  // ambient host; never allow PGDATABASE/HOST/USER to override the service.
  const cleaned = { ...env };
  for (const key of Object.keys(cleaned))
    if (
      key.startsWith("PG") &&
      ![
        "PGSERVICE",
        "PGSERVICEFILE",
        "PGSYSCONFDIR",
        "PGPASSFILE",
        "PGPASSWORD",
        "PGSSLROOTCERT",
        "PGSSLCERT",
        "PGSSLKEY",
        "PGSSLMODE",
        "PGSSLCRL",
        "PGSSLCRLDIR",
        "PGCHANNELBINDING",
        "PGREQUIRESSL",
        "PGSSLNEGOTIATION",
        "PGCONNECT_TIMEOUT",
      ].includes(key)
    )
      delete cleaned[key];
  return cleaned;
}
const identitySql = `SELECT json_build_array(current_database(),inet_server_addr()::text,inet_server_port(),extract(epoch from pg_postmaster_start_time())::text)::text AS identity`;
async function guard(context) {
  await context.withTransaction(async () => {});
  context.signal.throwIfAborted();
}

// Only remove registered plaintext siblings of intact encrypted archives.
// Never automatically delete ciphertext in distributed mode. No offsite
// deletion, no deletion of unknown/unregistered files, no external commands.
export async function retainScheduledBackups(
  context,
  root,
  { retentionDays = 14, minKeep = 7, now = Date.now() } = {},
) {
  retentionDays = schedulerInteger(retentionDays, 14, 1, 3650);
  minKeep = schedulerInteger(minKeep, 7, 1, 10000);
  const rows = await context.withTransaction(
    async (client) =>
      (
        await client.query(
          `SELECT id,filename,sha256,"sizeBytes","createdAt" FROM backup_records WHERE status='VERIFIED' AND encrypted=true AND "prunedAt" IS NULL ORDER BY "createdAt" DESC,id DESC`,
        )
      ).rows,
  );
  const valid = [];
  const names = new Set();
  for (const row of rows) {
    context.signal.throwIfAborted();
    if (
      !archivePattern.test(row.filename) ||
      !row.filename.endsWith(".enc") ||
      names.has(row.filename)
    )
      continue;
    try {
      await verify(path.join(root, row.filename), row.sha256, row.sizeBytes);
    } catch {
      continue;
    }
    names.add(row.filename);
    valid.push(row);
  }
  let pruned = 0;
  for (const row of valid.slice(minKeep)) {
    const createdAt = new Date(row.createdAt).getTime();
    if (!Number.isFinite(createdAt) || createdAt >= now - retentionDays * 86400000) continue;
    const plain = row.filename.slice(0, -4);
    const stem = plain.slice(0, -5);
    const metaPath = path.join(root, `${stem}.json`);
    try {
      await regular(metaPath);
      const meta = JSON.parse(await readFile(metaPath, "utf8"));
      if (
        meta.id !== row.id ||
        meta.encrypted !== true ||
        meta.format !== "global-robotics-postgres-backup-v2" ||
        meta.file !== plain ||
        meta.encryptedFile !== row.filename ||
        meta.encryptedSha256 !== row.sha256
      )
        continue;
      await verify(path.join(root, plain), meta.sha256, meta.size);
    } catch {
      continue;
    }
    await guard(context);
    // The verified ciphertext is immutable and is NEVER removed by this mode.
    // Thus even an interrupted or repeated plaintext deletion is safe.
    try {
      await rm(path.join(root, plain));
      pruned++;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return pruned;
}

export async function runScheduledBackup(
  context,
  { env = process.env, runTool = runBackupTool } = {},
) {
  if (
    context?.jobKey !== "system.backup" ||
    !(context.signal instanceof AbortSignal) ||
    typeof context.withTransaction !== "function"
  )
    throw new Error("Active backup context required");
  const id = backupOccurrenceId(context.previousSuccessAt);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(env.PGSERVICE ?? "")) throw new Error("Invalid backup service");
  if (env.OFFSITE_BACKUP_COMMAND || env.BACKUP_PRUNE_ENCRYPTED === "true")
    throw new Error(
      "External upload and ciphertext pruning require manual maintenance in distributed mode",
    );
  if (env.OFFSITE_BACKUP_DIR && !env.BACKUP_ENCRYPTION_KEY_FILE)
    throw new Error("Offsite backup requires encryption");
  const retentionDays = schedulerInteger(env.BACKUP_RETENTION_DAYS, 14, 1, 3650);
  const minKeep = schedulerInteger(env.BACKUP_MIN_KEEP, 7, 1, 10000);
  const root = await directory(env.BACKUP_DIRECTORY);
  const offsite = env.OFFSITE_BACKUP_DIR ? await directory(env.OFFSITE_BACKUP_DIR) : null;
  if (offsite && (inside(root, offsite) || inside(offsite, root)))
    throw new Error("Backup and offsite directories must be separate");
  const existing = await context.withTransaction(
    async (client) =>
      (await client.query("SELECT * FROM backup_records WHERE id=$1::uuid", [id])).rows[0],
  );
  if (existing) {
    if (
      existing.status !== "VERIFIED" ||
      existing.prunedAt ||
      (env.BACKUP_ENCRYPTION_KEY_FILE && !existing.encrypted) ||
      !archivePattern.test(existing.filename)
    )
      throw new Error("Existing backup occurrence is not usable");
    await verify(path.join(root, existing.filename), existing.sha256, existing.sizeBytes);
    if (offsite) {
      if (existing.offsiteStatus !== "VERIFIED")
        throw new Error("Existing occurrence has no verified offsite copy");
      await verify(path.join(offsite, existing.filename), existing.sha256, existing.sizeBytes);
    }
    const pruned = await retainScheduledBackups(context, root, { retentionDays, minKeep });
    return {
      backupId: id,
      reused: true,
      encrypted: existing.encrypted,
      offsiteStatus: existing.offsiteStatus,
      pruned,
    };
  }
  const toolEnv = backupEnv(env);
  const toolOptions = { env: toolEnv, signal: context.signal };
  const dbIdentity = await context.withTransaction(
    async (client) => (await client.query(identitySql)).rows[0].identity,
  );
  const service = `service=${env.PGSERVICE}`;
  const observed = await runTool(
    "psql",
    ["-X", "-qAt", "--no-password", "--dbname", service, "-c", identitySql],
    { ...toolOptions, capture: true, timeoutMs: 15000 },
  );
  if (JSON.stringify(JSON.parse(observed)) !== JSON.stringify(JSON.parse(dbIdentity)))
    throw new Error("Backup service does not match scheduler database");
  const stage = await mkdtemp(path.join(root, ".gr-scheduled-"));
  let remoteStage;
  try {
    const stem = `global-robotics-${new Date().toISOString().replace(/[-:.TZ]/g, "")}-${randomBytes(8).toString("hex")}`;
    const plain = `${stem}.dump`;
    const dump = path.join(stage, plain);
    await runTool(
      "pg_dump",
      ["--no-password", "--dbname", service, "--format=custom", "--file", dump],
      toolOptions,
    );
    await chmod(dump, 0o600);
    const info = await regular(dump);
    if (info.size < 1024) throw new Error("Backup archive incomplete");
    await runTool("pg_restore", ["--list", dump], { ...toolOptions, timeoutMs: 60000 });
    const sha = await checksum(dump);
    const encrypted = Boolean(env.BACKUP_ENCRYPTION_KEY_FILE);
    const filename = encrypted ? `${plain}.enc` : plain;
    const source = path.join(stage, filename);
    if (encrypted) await encryptFile(dump, source, env.BACKUP_ENCRYPTION_KEY_FILE);
    const publishedSha = await checksum(source);
    const publishedSize = (await regular(source)).size;
    context.signal.throwIfAborted();
    if (offsite) {
      remoteStage = await mkdtemp(path.join(offsite, ".gr-scheduled-"));
      await copyFile(source, path.join(remoteStage, filename), constants.COPYFILE_EXCL);
      await verify(path.join(remoteStage, filename), publishedSha, publishedSize);
    }
    // Immutable unique filenames: no stale worker can overwrite another run.
    // Files may become unregistered orphans on a crash. The fenced database
    // registry, NOT directory enumeration, defines a verified backup.
    await guard(context);
    await link(dump, path.join(root, plain));
    if (encrypted) await link(source, path.join(root, filename));
    if (offsite) {
      await guard(context);
      await link(path.join(remoteStage, filename), path.join(offsite, filename));
      await writeFile(path.join(offsite, `${filename}.sha256`), `${publishedSha}  ${filename}\n`, {
        flag: "wx",
        mode: 0o600,
      });
      await verify(path.join(offsite, filename), publishedSha, publishedSize);
    }
    await verify(path.join(root, filename), publishedSha, publishedSize);
    const meta = {
      id,
      format: "global-robotics-postgres-backup-v2",
      createdAt: new Date().toISOString(),
      size: info.size,
      sha256: sha,
      file: plain,
      encrypted,
      encryptedFile: encrypted ? filename : null,
      encryptedSha256: encrypted ? publishedSha : null,
      offsiteStatus: offsite ? "VERIFIED" : "NOT_CONFIGURED",
      offsiteTarget: offsite ? path.basename(offsite) : null,
    };
    // Commit only while the job still owns its lease. Stable occurrence UUID
    // prevents duplicate records across takeover and ambiguous finalization.
    await context.withTransaction(async (client) => {
      await client.query(
        `INSERT INTO backup_records (id,kind,filename,sha256,"sizeBytes",status,encrypted,"offsiteStatus","offsiteTarget","verifiedAt","createdAt") VALUES ($1,'FULL',$2,$3,$4,'VERIFIED',$5,$6,$7,clock_timestamp(),clock_timestamp())`,
        [
          id,
          filename,
          publishedSha,
          String(publishedSize),
          encrypted,
          meta.offsiteStatus,
          meta.offsiteTarget,
        ],
      );
    });
    await writeFile(path.join(root, `${stem}.sha256`), `${sha}  ${plain}\n`, {
      flag: "wx",
      mode: 0o600,
    });
    await writeFile(path.join(root, `${stem}.json`), JSON.stringify(meta) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    const pruned = await retainScheduledBackups(context, root, { retentionDays, minKeep });
    return { backupId: id, reused: false, encrypted, offsiteStatus: meta.offsiteStatus, pruned };
  } finally {
    // Only remove invocation-owned private staging directories. Never delete
    // published candidates: registry commit could have succeeded ambiguously.
    await rm(stage, { recursive: true, force: true });
    if (remoteStage) await rm(remoteStage, { recursive: true, force: true });
  }
}
