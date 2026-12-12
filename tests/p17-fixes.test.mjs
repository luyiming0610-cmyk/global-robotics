import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { checksum, encryptFile, pruneBackups } from "../scripts/backup-postgres.mjs";
import { decryptFile } from "../scripts/restore-drill.mjs";
import { createWorkerHeartbeat } from "../lib/worker-heartbeat.mjs";
import { isPublicSameOrigin } from "../lib/request-origin.ts";

test("assistant requires an exact browser Origin", () => {
  const url = "http://web:3000/api/assistant/chat";
  const site = "https://robotics.example";
  assert.equal(isPublicSameOrigin(site, site, url), true);
  for (const value of [null, "http://robotics.example", "https://other.example", "bad", "https://robotics.example/path", "https://robotics.example:444"]) {
    assert.equal(isPublicSameOrigin(value, site, url), false);
  }
});

test("scheduler strict heartbeat reports failure and other workers retain tolerant mode", async () => {
  const pool = { query: async () => { throw new Error("database unavailable"); } };
  await assert.rejects(createWorkerHeartbeat(pool, "scheduler", "test", { strict: true }).beat(), /database unavailable/);
  await createWorkerHeartbeat(pool, "worker", "test").beat();
});

test("encrypted restore is compatible and rejects a modified authentication tag", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "gr-p17-crypto-"));
  try {
    const key = path.join(root, "key");
    const source = path.join(root, "archive.dump");
    const encrypted = path.join(root, "archive.dump.enc");
    const decoded = path.join(root, "decoded.dump");
    await writeFile(key, "a".repeat(64));
    await writeFile(source, Buffer.alloc(1024 * 1024, 42));
    await encryptFile(source, encrypted, key);
    await decryptFile(encrypted, decoded, key);
    assert.equal(await checksum(source), await checksum(decoded));
    // Exclusive creation must preserve an already existing target.
    const existing = path.join(root, "existing.dump");
    await writeFile(existing, "preserve-existing-file");
    await assert.rejects(decryptFile(encrypted, existing, key));
    assert.equal(await readFile(existing, "utf8"), "preserve-existing-file");
    const changed = await readFile(encrypted);
    changed[changed.length - 1] ^= 1;
    await writeFile(path.join(root, "changed.enc"), changed);
    await assert.rejects(decryptFile(path.join(root, "changed.enc"), path.join(root, "invalid.dump"), key));
    await assert.rejects(readFile(path.join(root, "invalid.dump")));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("retention preserves manual files, local minimum and unverified offsite copies", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "gr-p17-retention-"));
  const offsite = await mkdtemp(path.join(tmpdir(), "gr-p17-offsite-"));
  const now = Date.now();
  try {
    for (let index = 0; index < 3; index++) {
      const stem = `global-robotics-${1000 + index}-abcdef`;
      const file = `${stem}.dump`;
      const plain = Buffer.from(`plain-${index}`);
      const cipher = Buffer.from(`encrypted-${index}`);
      await writeFile(path.join(root, file), plain);
      await writeFile(path.join(root, `${file}.enc`), cipher);
      await writeFile(path.join(root, `${stem}.sha256`), "sidecar");
      const sha256 = await checksum(path.join(root, file));
      const encryptedSha256 = await checksum(path.join(root, `${file}.enc`));
      await writeFile(path.join(root, `${stem}.json`), JSON.stringify({
        format: "global-robotics-postgres-backup-v2", file, size: plain.length, sha256,
        encrypted: true, encryptedFile: `${file}.enc`, encryptedSha256,
        offsiteStatus: "VERIFIED", createdAt: new Date(now - (40 - index) * 86400000).toISOString(),
      }));
      if (index === 1) await writeFile(path.join(offsite, `${file}.enc`), cipher);
    }
    await writeFile(path.join(root, "manual.dump"), "manual");
    const policy = {
      now, retentionDays: 14, encryptedRetentionDays: 30,
      minKeep: 1, offsiteRoot: offsite
    };
    const defaultChanges = await pruneBackups(root, policy);
    assert.equal(defaultChanges, 2);
    assert.ok(await readFile(path.join(root, "global-robotics-1001-abcdef.dump.enc")));
    const authorizedChanges = await pruneBackups(root, {
      ...policy, allowEncryptedPrune: true
    });
    assert.equal(authorizedChanges, 1);
    assert.equal(await readFile(path.join(root, "manual.dump"), "utf8"), "manual");
    await assert.rejects(readFile(path.join(root, "global-robotics-1001-abcdef.dump.enc")));
    assert.ok(await readFile(path.join(root, "global-robotics-1000-abcdef.dump.enc")));
    assert.ok(await readFile(path.join(root, "global-robotics-1002-abcdef.dump.enc")));
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(offsite, { recursive: true, force: true });
  }
});
