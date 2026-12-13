# Operations & Disaster Recovery Runbook

For the bundled production stack use the Compose function, image variables and all-service rollout in [PRODUCTION.md](PRODUCTION.md). The standalone web service commands below apply to an externally managed database.

## 1. Application Update
1. Verify clean Git checkout on the target release SHA and build an immutable image tag:
   ```sh
   export RELEASE_IMAGE="global-robotics:$(git rev-parse HEAD)"
   docker compose --env-file /etc/global-robotics/prod.env build web
   ```
2. Retain the previous image tag locally (`docker image ls`) for fast rollback.
3. Verify any pending database migrations first (see Section 3). Never run migrations implicitly on container startup.
4. Roll out the new container:
   ```sh
   docker compose --env-file /etc/global-robotics/prod.env up -d --no-build --pull never --wait web
   ```
5. Verify readiness & security headers:
   - `GET /api/live` returns `200` (`no-store`)
   - `GET /api/health` returns `200`
   - Through the HTTPS reverse proxy (`deploy/compose.https.yaml` + `deploy/caddy/Caddyfile`), verify `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Content-Security-Policy`, and `Set-Cookie` carries `Secure; HttpOnly; SameSite=Lax`.
   - Confirm `/admin/system/status` shows active worker heartbeats, `0` open operational alerts, and recent verified backup.

## 2. Application Rollback
1. Restrict ingress at the reverse proxy if business integrity is impacted.
2. Inspect schema compatibility between the failed release and the previous retained SHA/image:
   - **Backward-compatible schema**: Keep database intact, start the retained previous image tag (`up -d --no-build --pull never --wait web`), and verify `/api/health`, login, and quotation PDF rendering.
   - **Incompatible schema**: Keep ingress closed, provision a **new** PostgreSQL database and media volume, execute the restore procedure (Section 4), validate row counts and hashes, switch connection configuration after approval, and preserve the failed database for root-cause analysis.

## 3. Database Migration Procedure
1. Inspect `npx prisma migrate status` and read every pending `migration.sql` for locks (`ALTER TABLE`, index creation, non-null defaults).
2. Run a verified pre-migration backup (`node scripts/backup-postgres.mjs`) and verify its SHA256 and `pg_restore --list`.
3. Use the Windows rehearsal below for migration comparisons. The automated restore drill creates and drops its own disposable database.
4. Only after explicit operator approval, execute `npx prisma migrate deploy` using the dedicated migration role during an appropriate maintenance window, then verify `npx prisma migrate status` and `/api/health`.

## 4. Backup, Offsite Encryption & Disaster Recovery
- **Automated Backup & Retention**:
  - Set `PGSERVICE`, `BACKUP_DIRECTORY`, optional `BACKUP_ENCRYPTION_KEY_FILE` (AES-256-GCM `.dump.enc`), optional `OFFSITE_BACKUP_DIR` or `OFFSITE_BACKUP_COMMAND`, `BACKUP_RETENTION_DAYS=14`, `BACKUP_ENCRYPTED_RETENTION_DAYS=30`, `BACKUP_MIN_KEEP=7`.
  - Run `node scripts/backup-postgres.mjs` (or enable `scripts/scheduler.mjs`). Every run validates `pg_restore --list`, calculates SHA256, and records verification. After the retention window, only recognized and checksum-verified local plaintext with a valid encrypted partner is removed. Local ciphertext is retained by default. When BACKUP_PRUNE_ENCRYPTED=true is explicitly authorized, local ciphertext is removed after its separate window only when the configured offsite directory contains the matching SHA256 archive. At least `BACKUP_MIN_KEEP` currently verified local recovery points remain. Unencrypted-only, unknown, manual, incomplete, and failed-verification archives are never automatically removed; a failed deletion is not marked pruned. Metadata stays for offsite recovery. `OFFSITE_BACKUP_COMMAND` alone does not qualify for local ciphertext deletion because upload acknowledgment is not file verification.
  - Set a separate retention/lifecycle policy on the offsite store; this script never removes offsite files. Monitor free space and backup directory growth on both local and offsite volumes with infrastructure alerts, and keep `backup.overdue` operational alerts enabled. If no verified offsite copy exists, local encrypted archives continue to accumulate by design.
- **Isolated Restore Drill**:
  - Periodically run `node scripts/restore-drill.mjs` against a disposable PostgreSQL target (`PG_RESTORE_DRILL_URL`) with `BACKUP_ARCHIVE_PATH` and `BACKUP_ENCRYPTION_KEY_FILE` (for `.dump.enc`). It verifies checksum, decrypts in a temporary directory, executes `pg_restore --exit-on-error --single-transaction`, checks table and `_prisma_migrations` counts, drops the disposable DB, and records `restoreVerifiedAt`.
- **Disaster Recovery**:
  1. Provision a clean PostgreSQL 17 host and private media volume (`/srv/media`).
  2. Decrypt the verified offsite `.dump.enc` archive using the offline backup key and verify its SHA256 matches the recorded `.sha256` sidecar.
  3. Restore with `pg_restore --exit-on-error --single-transaction --dbname=<target>` and restore the paired private media snapshot (`product-images/`, `product-datasheets/`).
  4. Re-verify `prisma migrate status`, media file paths against `product_media`, `/api/health`, authenticated sign-in, and sandboxed Chromium PDF rendering before opening HTTPS ingress.

## 5. Monitoring, Alerts & Scheduled Maintenance
- `scripts/scheduler.mjs` periodically triggers `scripts/ops-monitor.mjs` (worker heartbeat staleness, queue expired leases/failures, backup freshness), `scripts/traffic-cleanup.mjs` (90-day event/conversion cleanup & 180-day revoked visitor tombstone retention), and `scripts/backup-postgres.mjs`.
- `operational_alerts` deduplicates repeated alerts within the cooldown window (`ALERT_COOLDOWN_MS`, default 6h) and emits a single recovery notification when an `OPEN` condition resolves (`OPS_ALERT_WEBHOOK_URL` over HTTPS).

## Development 31 to 34 on Windows

Use PowerShell from the checkout with PG17 client binaries on PATH, a private libpq service named robotics_dev_read for the intended development database and a separate pre-provisioned **empty isolated PG17 cluster** with a privileged service named robotics_drill. Set the drill service database to a newly created database named rc_restore. Use protected pgpass and service files. Stop application writes for a consistent before/after comparison. The operator supplies DRILL_MIGRATION_URL through a protected environment. Keep it separate from development credentials.

```powershell
$ErrorActionPreference = 'Stop'
function pgcheck { if ($LASTEXITCODE -ne 0) { throw "PostgreSQL command failed" } }
$source = 'service=robotics_dev_read'
$drill = 'service=robotics_drill'
if ((psql -XAt $source -c 'select current_database()') -ne 'global_robotics_dev') { throw 'Source mismatch' }
if ((psql -XAt $drill -c 'select current_database()') -ne 'rc_restore') { throw 'Drill mismatch' }
if ((psql -XAt $drill -c "select count(*) from pg_tables where schemaname='public'") -ne '0') { throw 'Drill must be empty' }
$pgid = 'select system_identifier from pg_control_system()'
# Requires permission to read system identity on both clusters.
$sourceId = psql -XAt $source -c $pgid; pgcheck
$drillId = psql -XAt $drill -c $pgid; pgcheck
if (!$sourceId -or $sourceId -eq $drillId) { throw 'Use separate clusters' }
$archive = Join-Path 'D:\Global Robotics\database-backups' ("pre34-" + (Get-Date -Format yyyyMMddHHmmssfff) + '.dump')
pg_dump --dbname=$source -Fc --file=$archive; pgcheck
pg_restore --list $archive | Out-Null; pgcheck
Get-FileHash -Algorithm SHA256 -LiteralPath $archive
pg_restore --exit-on-error --single-transaction --no-owner --no-acl --dbname=$drill $archive; pgcheck
function fingerprint($target) { psql -XqAt -v ON_ERROR_STOP=1 $target -f deploy/upgrade-fingerprints.sql; pgcheck }
$expected = fingerprint $source
if (Compare-Object $expected (fingerprint $drill)) { throw 'Restore mismatch' }
if (!$env:DRILL_MIGRATION_URL) { throw 'Supply the drill migration URL' }
$env:DATABASE_URL = $env:DRILL_MIGRATION_URL
$actualId = psql -XAt $env:DATABASE_URL -c $pgid; pgcheck
if ($actualId -ne $drillId -or (psql -XAt $env:DATABASE_URL -c 'select current_database()') -ne 'rc_restore') { throw 'Migration target mismatch' }
node node_modules/prisma/build/index.js migrate deploy; pgcheck
node node_modules/prisma/build/index.js migrate status; pgcheck
if (Compare-Object $expected (fingerprint $drill)) { throw 'Upgrade changed historical data' }
Remove-Item Env:DATABASE_URL
```

For the real upgrade, obtain explicit approval for global_robotics_dev, the verified archive hash, maintenance window and the three exact migration names first. Preserve the original cluster and archive. With the development migration URL loaded in a fresh protected shell, verify database identity and the 31 successful migration names using psql. Run `node node_modules/prisma/build/index.js migrate status`, then `node node_modules/prisma/build/index.js migrate deploy` and `node node_modules/prisma/build/index.js migrate status`. Repeat the fingerprint and health checks before reopening writes. The new enum, table alterations, constraints and ordinary index builds can acquire locks. If a step fails, preserve the failed state and recover to a separate cluster from the verified archive.

## Distributed scheduler (V2)

See [Scheduler release acceptance](../docs/SCHEDULER-RELEASE.md). Stop all legacy scheduler instances before applying the reviewed V2 migrations or starting the V2 scheduler. The database is authoritative for task intervals. Production scheduler health checks match a local process instance to a fresh database heartbeat; a 45-second stop grace period is configured. Do not infer successful task execution from container health alone.
