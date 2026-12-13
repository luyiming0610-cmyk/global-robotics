# P22.3 — Business scheduler integration

## Scope and rollout

`node scripts/scheduler.mjs` now runs the database-backed Runtime, Registry, Lease Heartbeat, Worker Lifecycle and Poller. The three existing `scheduled_jobs` rows control intervals, next execution and enabled/disabled status. No new migration is introduced here. A scheduler process refuses to start if a required registered job row is missing. The current distributed scheduler migration must be applied through the approved release procedure before switching the production entrypoint. Stop **all legacy scheduler processes** and do not run the old one-shot maintenance commands concurrently with distributed maintenance. Do not activate the new production entry until P22.6 verifies the release image contains the new imports, the configured volumes and the deployment procedure.

The existing standalone `ops-monitor.mjs`, `traffic-cleanup.mjs`, `backup-postgres.mjs`, `mail-worker.mjs`, `mail-loop.mjs` and `attribution-worker.mjs` commands remain available. Mail and attribution remain independent workers. The new scheduler does not send customer mail.

## Configuration

| Setting | Default / semantics |
| --- | --- |
| SCHEDULER_LEASE_MS | 90000 (15000–3600000) |
| SCHEDULER_HEARTBEAT_MS | floor(lease / 3) |
| SCHEDULER_EXECUTION_TIMEOUT_MS | 1800000; cooperative deadline, not forced termination of arbitrary JavaScript |
| SCHEDULER_POLL_INTERVAL_MS | 15000 |
| SCHEDULER_MAX_BACKOFF_MS | 120000 or polling interval, whichever is larger |
| OPS_MONITOR_INTERVAL_MS, TRAFFIC_CLEANUP_INTERVAL_MS, BACKUP_INTERVAL_MS | legacy settings, ignored with a warning; database intervals are authoritative |
| BACKUP_DIRECTORY, PGSERVICE | both required to register backup; both absent means no backup handler on this instance |
| BACKUP_ENCRYPTION_KEY_FILE | existing protected GRENC1 AES-256-GCM key format |
| OFFSITE_BACKUP_DIR | separate protected directory, requires encryption; use actual off-host storage for disaster recovery |
| BACKUP_RETENTION_DAYS, BACKUP_MIN_KEEP | 14 days, 7 local verified recovery points |
| OFFSITE_BACKUP_COMMAND, BACKUP_PRUNE_ENCRYPTED=true | deliberately rejected in distributed mode; use approved standalone maintenance, with scheduler stopped |
| BACKUP_ENCRYPTED_RETENTION_DAYS | applies to existing standalone maintenance only |

Backup instances must use the same protected shared archive directory and compatible offsite/key configuration. Local/offsite filesystems must support no-overwrite hard links within each filesystem. Configure separate libpq backup credentials and the application database URL for the same PostgreSQL target. The scheduled handler verifies the target identity before dumping; this is not a substitute for operator review of service files. The startup timeout is longer than the old Runtime default to accommodate actual dumps. The child utility is cancelled on lease loss, timeout or stop and drained before the handler returns. Local file/encryption operations are cooperative between operations; they are not forcibly terminated mid-I/O.

## Correctness boundaries

- Monitoring reads the existing checks. Alert state and acknowledgement use fenced transactions; external HTTPS notification is outside the transaction. The request includes a stable idempotency key for an alert generation. A receiver must implement deduplication; network delivery/acknowledgement is not exactly-once and may be repeated after ambiguous delivery. Failed notification is retried on a later monitor round, matching the previous behavior. No network calls are made in fixture tests.
- Cleanup uses bounded fenced SQL batches. The existing 90-day event/job/conversion and 180-day revoked tombstone policies remain. Active attribution leases are skipped. Visitor deletion uses the same advisory lock as withdrawal and attribution; retention eligibility is checked again under the lock. Deletion is naturally idempotent. Inquiry records are retained; only eligible pending/processing attribution status is changed. Previously committed batches are not undone by a later task failure.
- Backup occurrence identity is derived from the previous successful finalization timestamp in `scheduled_jobs`, not from `nextRunAt` (which changes on ordinary failure) or the fencing token. The initial occurrence has a stable UUID. An already-registered occurrence is reused only after verifying the actual archive, size, checksum and configured offsite copy. Do not manually alter `lastSuccessAt` or reset job history during operation.
- Backups use invocation-owned private staging, actual custom-format dump, `pg_restore --list`, checksums and optional encryption. Immutable unique candidate filenames cannot overwrite another archive. Only a successfully fenced insert into `backup_records` marks a backup VERIFIED. The filesystem and PostgreSQL are not one transaction: a crash/ambiguous response may leave unregistered candidate files or a registered archive without optional metadata. These are never silently deleted. An archive with a confirmed registry row can be restored using that row and the encrypted key; a missing manifest is an operational issue to investigate. Publication is not claimed to be atomic across filesystems and the DB. Retention does not infer verification from names alone.
- Distributed retention verifies registered ciphertext and metadata before deleting an old matching plaintext sibling. It never deletes local ciphertext or remote files, never automatically deletes plain-only, unknown or unregistered archives, and leaves checksum metadata for audit. This conservative policy avoids cross-system destructive races and preserves recovery points; monitor disk capacity and arrange separately authorized encrypted-archive retention. An arbitrary external upload command cannot be fenced by PostgreSQL; the existing standalone command remains an operator-only option.
- Restore drill remains an operator/test operation, not an automatic production job. The integration uses a disposable PostgreSQL 17 container, a temporary restore database, real encrypted archive decryption, actual pg_restore, and verifies migration history count and synthetic business records. An independent off-host production recovery test and full release deployment are required in P22.6/P25.

## Acceptance

Run the provided P22.3 installer from the existing checkout. It verifies captured source hashes, preserves existing changes and saves originals before replacing files, runs 73 existing scheduler tests and 17 new tests, the existing mail-loop suite, the P22.2 PostgreSQL integration, the P22.3 business SQL/backup/restore integration using restricted roles, TypeScript and changed-file ESLint. Its fixture executes the actual SQL migration files in order and records names/hashes in a fixture history table; it does not claim Prisma CLI migration validation. It does not migrate an existing database, activate a production scheduler, send mail or webhooks, or perform a Git commit. Full Web/Docker build and production deployment, actual independent off-host restore and whole-site regression remain separate release gates.
