// PostgreSQL custom-format backup with SHA256 verification, optional encryption, off-host copy, DB registry and retention pruning.
import { spawnSync } from "node:child_process";
import { createCipheriv, createHash, randomBytes, randomUUID, scryptSync } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { copyFile, open, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { Client } from "pg";

export async function checksum(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

function run(program, args, extraEnv = {}) {
  const result = spawnSync(program, args, {
    stdio: "ignore",
    timeout: 30 * 60 * 1000,
    windowsHide: true,
    env: { ...process.env, ...extraEnv },
  });
  if (result.error || result.status !== 0) throw new Error(`${program} failed`);
}

export async function deriveEncryptionKey(keyFile) {
  const raw = (await readFile(keyFile, "utf8")).trim();
  if (!raw || raw.length < 16) throw new Error("Encryption key file must contain at least 16 characters");
  const salt = randomBytes(16);
  const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : scryptSync(raw, salt, 32);
  return { key, salt, rawHexKey: /^[0-9a-f]{64}$/i.test(raw) };
}

export async function encryptFile(sourcePath, targetPath, keyFile) {
  const { key, salt } = await deriveEncryptionKey(keyFile);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const out = createWriteStream(targetPath, { flags: "wx", mode: 0o600 });
  out.write(Buffer.from("GRENC1"));
  out.write(salt);
  out.write(iv);
  await pipeline(createReadStream(sourcePath), cipher, out, { end: false });
  const tag = cipher.getAuthTag();
  await new Promise((resolve, reject) => {
    out.end(tag, (err) => (err ? reject(err) : resolve()));
  });
}

async function dbConnect(env) {
  if (env.DATABASE_URL) {
    const client = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 10000 });
    await client.connect();
    return client;
  }
  if (env.PGSERVICE) {
    const client = new Client({ connectionString: `service=${env.PGSERVICE}`, connectionTimeoutMillis: 10000 });
    await client.connect();
    return client;
  }
  return null;
}

export async function pruneBackups(root, { retentionDays = 14, encryptedRetentionDays = 30, minKeep = 7,
  now = Date.now(), db = null, offsiteRoot = null, allowEncryptedPrune = false } = {}) {
  if (![retentionDays, encryptedRetentionDays, minKeep].every(Number.isInteger) ||
      retentionDays < 1 || encryptedRetentionDays < retentionDays || minKeep < 1 ||
      (offsiteRoot && path.resolve(offsiteRoot) === path.resolve(root))) {
    throw new Error("Invalid backup retention configuration");
  }
  const entries = await readdir(root);
  const dumps = [];
  for (const metadataName of entries) {
    if (!/^global-robotics-\d+-[0-9a-f]+\.json$/.test(metadataName)) continue;
    const stem = metadataName.replace(/\.json$/, "");
    const name = `${stem}.dump`;
    const full = path.join(root, name);
    let meta;
    try {
      meta = JSON.parse(await readFile(path.join(root, metadataName), "utf8"));
      if (meta.format !== "global-robotics-postgres-backup-v2" || meta.file !== name) continue;
      const plainExists = entries.includes(name);
      const encryptedExists = meta.encrypted && meta.encryptedFile === `${name}.enc` && entries.includes(meta.encryptedFile);
      if (!plainExists && !encryptedExists) continue;
      if (plainExists && (meta.sha256 !== await checksum(full) || (await stat(full)).size !== meta.size)) continue;
      if (encryptedExists && meta.encryptedSha256 !== await checksum(path.join(root, meta.encryptedFile))) continue;
      if (meta.encrypted && !encryptedExists) continue;
      const createdAt = Date.parse(meta.createdAt);
      if (!Number.isFinite(createdAt) || createdAt > now) continue;
      dumps.push({ name, full, stem, mtimeMs: createdAt, encrypted: meta.encrypted, plainExists,
        encryptedExists, encryptedSha256: meta.encryptedSha256, offsiteStatus: meta.offsiteStatus });
    } catch { continue; }
  }
  dumps.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const cutoff = now - retentionDays * 86400 * 1000;
  const encryptedCutoff = now - encryptedRetentionDays * 86400 * 1000;
  let pruned = 0;
  for (let i = Math.max(0, minKeep); i < dumps.length; i++) {
    const entry = dumps[i];
    // Plain-only archives have no verified offsite recovery point: retain them.
    if (!entry.encrypted) continue;
    if (entry.plainExists && entry.mtimeMs < cutoff) {
      await rm(entry.full);
      await rm(path.join(root, `${entry.stem}.sha256`), { force: true });
      pruned++;
    }
    // Remove local ciphertext only after checking the actual offsite file.
    // The metadata stays to identify the offsite recovery point.
    if (allowEncryptedPrune && entry.encryptedExists && entry.mtimeMs < encryptedCutoff && offsiteRoot &&
        entry.offsiteStatus === "VERIFIED") {
      const remote = path.join(offsiteRoot, `${entry.name}.enc`);
      try {
        if ((await stat(remote)).isFile() && await checksum(remote) === entry.encryptedSha256) {
          await rm(path.join(root, `${entry.name}.enc`));
          if (db) await db.query(
            `UPDATE backup_records SET "prunedAt" = now() WHERE filename = $1 AND status = 'VERIFIED'`,
            [`${entry.name}.enc`],
          );
          pruned++;
        }
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
    }
  }
  return pruned;
}

export async function runBackup(env = process.env) {
  const directory = env.BACKUP_DIRECTORY;
  const service = env.PGSERVICE;
  if (!directory || !path.isAbsolute(directory) || !service || !/^[a-zA-Z0-9_-]{1,64}$/.test(service)) {
    throw new Error("Backup configuration missing or invalid");
  }
  if ((env.OFFSITE_BACKUP_DIR || env.OFFSITE_BACKUP_COMMAND) && !env.BACKUP_ENCRYPTION_KEY_FILE) {
    throw new Error("Offsite backup requires an encryption key file");
  }
  const root = await realpath(directory);
  if (!(await stat(root)).isDirectory()) throw new Error("Backup directory unavailable");

  const name = `global-robotics-${new Date().toISOString().replace(/[-:.TZ]/g, "")}-${randomBytes(8).toString("hex")}`;
  const tmp = path.join(root, `${name}.partial`);
  const final = path.join(root, `${name}.dump`);
  const encryptedPath = path.join(root, `${name}.dump.enc`);
  const metadata = path.join(root, `${name}.json`);
  const shaFile = path.join(root, `${name}.sha256`);

  let created = false;
  let completed = false;
  let db = null;
  try {
    const reservation = await open(tmp, "wx", 0o600);
    created = true;
    await reservation.close();

    run("pg_dump", ["--dbname", `service=${service}`, "--format=custom", "--file", tmp]);
    const dumpStat = await stat(tmp);
    if (dumpStat.size < 1024) throw new Error("Backup archive is incomplete");
    run("pg_restore", ["--list", tmp]);

    const dumpSha = await checksum(tmp);
    if (existsSync(final) || existsSync(metadata)) throw new Error("Backup filename already exists");
    await rename(tmp, final);
    completed = true;

    let encrypted = false;
    let uploadSource = final;
    let uploadSha = dumpSha;
    let uploadSize = dumpStat.size;
    if (env.BACKUP_ENCRYPTION_KEY_FILE) {
      await encryptFile(final, encryptedPath, env.BACKUP_ENCRYPTION_KEY_FILE);
      encrypted = true;
      uploadSource = encryptedPath;
      uploadSha = await checksum(encryptedPath);
      uploadSize = (await stat(encryptedPath)).size;
    }

    let offsiteStatus = "NOT_CONFIGURED";
    let offsiteTarget = null;
    if (env.OFFSITE_BACKUP_DIR && path.isAbsolute(env.OFFSITE_BACKUP_DIR)) {
      const offsiteRoot = await realpath(env.OFFSITE_BACKUP_DIR);
      const destFile = path.join(offsiteRoot, path.basename(uploadSource));
      const destTmp = `${destFile}.partial`;
      await copyFile(uploadSource, destTmp);
      const copiedSha = await checksum(destTmp);
      if (copiedSha !== uploadSha) {
        await rm(destTmp, { force: true }).catch(() => {});
        throw new Error("Offsite copy checksum mismatch");
      }
      await rename(destTmp, destFile);
      await writeFile(path.join(offsiteRoot, `${path.basename(uploadSource)}.sha256`), `${uploadSha}  ${path.basename(uploadSource)}\n`, { mode: 0o600 });
      offsiteStatus = "VERIFIED";
      offsiteTarget = path.basename(offsiteRoot);
    } else if (env.OFFSITE_BACKUP_COMMAND && path.isAbsolute(env.OFFSITE_BACKUP_COMMAND)) {
      run(env.OFFSITE_BACKUP_COMMAND, [], {
        BACKUP_FILE: uploadSource,
        BACKUP_SHA256: uploadSha,
        BACKUP_ENCRYPTED: String(encrypted),
      });
      offsiteStatus = "UPLOADED";
      offsiteTarget = path.basename(env.OFFSITE_BACKUP_COMMAND);
    }

    const info = {
      id: randomUUID(),
      format: "global-robotics-postgres-backup-v2",
      createdAt: new Date().toISOString(),
      size: dumpStat.size,
      sha256: dumpSha,
      file: path.basename(final),
      encrypted,
      encryptedFile: encrypted ? path.basename(encryptedPath) : null,
      encryptedSha256: encrypted ? uploadSha : null,
      offsiteStatus,
      offsiteTarget,
    };

    await writeFile(shaFile, `${dumpSha}  ${path.basename(final)}\n`, { flag: "wx", mode: 0o600 });
    await writeFile(metadata, JSON.stringify(info) + "\n", { flag: "wx", mode: 0o600 });

    db = env.DATABASE_URL ? await dbConnect(env) : null;
    if (db) {
      await db.query(
        `INSERT INTO backup_records (id, kind, filename, sha256, "sizeBytes", status, encrypted, "offsiteStatus", "offsiteTarget", "verifiedAt", "createdAt")
         VALUES ($1, 'FULL', $2, $3, $4, 'VERIFIED', $5, $6, $7, now(), now())`,
        [info.id, path.basename(uploadSource), uploadSha, BigInt(uploadSize), encrypted, offsiteStatus, offsiteTarget],
      );
    }

    const retentionDays = Number(env.BACKUP_RETENTION_DAYS ?? 14);
    const minKeep = Number(env.BACKUP_MIN_KEEP ?? 7);
    const encryptedRetentionDays = Number(env.BACKUP_ENCRYPTED_RETENTION_DAYS ?? 30);
    const allowEncryptedPrune = env.BACKUP_PRUNE_ENCRYPTED === "true";
    const offsiteRoot = allowEncryptedPrune && env.OFFSITE_BACKUP_DIR && path.isAbsolute(env.OFFSITE_BACKUP_DIR)
      ? await realpath(env.OFFSITE_BACKUP_DIR).catch(() => null) : null;
    const pruned = await pruneBackups(root, {
      retentionDays, encryptedRetentionDays, minKeep, db,
      offsiteRoot, allowEncryptedPrune
    });

    console.log(`Backup verified: ${info.file} ${info.size} bytes sha256 ${info.sha256} encrypted=${encrypted} offsite=${offsiteStatus} pruned=${pruned}`);
    return info;
  } finally {
    if (created && !completed) await rm(tmp, { force: true }).catch(() => {});
    await db?.end().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runBackup().catch((error) => {
    console.error(`Backup failed: ${error.message}`);
    process.exitCode = 1;
  });
}
