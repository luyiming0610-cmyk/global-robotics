# P15 Progress — 2026-12-06

## Current RC verification (supersedes historical scope below)

Local suite 127/127 including Chrome and the populated 31-to-34 upgrade rehearsal. TypeScript, lint, Prisma validate and local optimized build passed. Development remains at the operator-reported 31. The release includes persistent heartbeats, alert registry, scheduler, encrypted backup, restore drill, Caddy and separate app/backup roles. System Status aggregates over all instances and all open alerts. Failed operations queries leave the affected summaries Unknown. See deploy/PRODUCTION.md for the single-host procedure.

## Implemented
- `GET /api/live` is a no-store liveness response. Existing `/api/health` remains database-backed readiness.
- System → System Status requires `users.manage` and reports process uptime, version, environment, measured database response, migration history and aggregate mail/attribution queue, retry and expired-lease counts. Worker process health, pending migrations and last verified backup are explicitly Unknown because no trusted heartbeat/backup registry exists. No database URL, keys, customer data or filesystem paths are displayed.
- `scripts/backup-postgres.mjs` takes a PostgreSQL custom archive using a protected libpq service, checks exit status, `pg_restore --list`, size and SHA256, and writes metadata. It does not delete historical backups. Automatic scheduling and configurable retention pruning remain unimplemented; manual retention is required.
- `deploy/compose.isolated.yaml` defines separate PostgreSQL and media volumes, an internal DB network, a separate frontend network, loopback listener defaulting to 13000, Web, opt-in attribution, disabled mail and one-shot traffic cleanup. The env example is `deploy/staging.env.example`; reviewed migrations are a separate explicit command. No HTTPS proxy or scheduler is bundled.

## Verification
- Full isolated suite: 126/126 passed. The status authorization test passed again after the lint-only startup timestamp change. TypeScript, ESLint, Prisma validate and build:local passed.
- The backup script produced an archive in isolated PostgreSQL; SHA256 was independently checked and restored into a separate test database with 31 migrations. No development database backup or test data were created.
- A dedicated Compose project passed container readiness, 31 isolated migrations, noindex, disabled production RFQ, disabled mail, attribution worker startup, traffic cleanup and PostgreSQL restart readiness. Initial published-port test failed on an internal-only network; after adding a separate frontend network, a new isolated project passed host loopback port and readiness. The later network retest used the same image, but the final SEO/lint-only source changes postdate the image; the next deployment build must be tested as a complete release artifact. Test projects, volumes and the test image tag were removed. The PostgreSQL base image was preserved because ownership could not be conclusively established.
- npm production audit: zero critical, four moderate findings in the XLSX dependency chain. Full git diff --check still reports generator-produced whitespace.

## Open before production
- Isolated environment is not yet a complete preproduction system: real HTTPS proxy, production-origin browser tests, off-host encrypted backups, verified backup status registry, alerting, automatic scheduler/retention, Worker heartbeats and process health, secrets management and tested production-host rollback are outstanding.
- Mail remains disabled; attribution is opt-in. Production RFQ and uploads remain closed. No P15 deployment, commit or push was performed.
- P11/P12 still have incomplete full SEO/GEO semantics, per-link diagnostics, the unexplained development Issue indicator and pg adapter concurrent-query warning. The authorization and security implications of any future pg major upgrade must be evaluated.
## Suggested review and delivery

The existing workspace combines uncommitted P10 ownership/RBAC work, P11 customer experience, P12 analytics/content and the P15 files listed above. Do not stage the whole tree. Review dependencies together, especially `schema.prisma`, generated Prisma client, migration chain, shared Admin shell, inquiry and analytics code. Prepare a coherent P10–P12 baseline first, then a P15 operations commit only after the baseline and P15 acceptance are complete. Keep local AGENTS.md, environment files, backups, `B2B platform` and the historical test backup outside commits. Screenshots are synthetic acceptance artifacts and should be included only if the repository's artifact policy permits.

Required operator inputs before protected staging: unique hostname and certificate, reverse proxy and access policy, host sizing and DNS, staging-only database and auth secrets, private media source and backup destination, monitoring/alerting provider, backup retention and restore schedule, and separately approved mail and RFQ enablement. No real domain or customer email is configured by these files.
- Final focused Chrome run after the status-page timestamp adjustment passed, including authenticated System Status rendering and no horizontal overflow at 390, 768, 1440 and 1920px.
