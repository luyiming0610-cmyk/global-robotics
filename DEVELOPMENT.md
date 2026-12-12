# Global Robotics
**Full-stack B2B industrial commerce and sales management platform**
**Release: V1.0.0**
Global Robotics is an independently developed platform connecting
public industrial product discovery with internal sales operations,
customer management, quotation approval and order fulfillment.
## Core capabilities
| Module | Capabilities |
| --- | --- |
| Product Catalog | Search, structured filters, specifications and comparison |
| Product Selection | Rules-based industrial product recommendations |
| RFQ | Multi-item inquiries, validation and idempotent submission |
| CRM | Customers, contacts, ownership, sales teams and follow-ups |
| Quotations | Drafts, version history, review and independent approval |
| Customer Delivery | Protected quotation links, PDF and one-time confirmation |
| Orders | Confirmation, shipment, delivery and cancellation |
| Analytics | Dashboards, trends, forecasting and spreadsheet exports |
| Marketing | Campaigns, SEO, content and consent-based attribution |
| AI Assistant | Product assistance through a configured LLM API |
| Administration | Scoped permissions, account management and audit records |
| Operations | Monitoring, Docker deployment, encrypted backups and recovery |
## Technology stack
- Next.js 16 App Router, React, TypeScript and Tailwind CSS
- PostgreSQL 17 and Prisma ORM
- Better Auth and role-based authorization
- Server Actions and HTTP APIs
- Playwright and sandboxed Chromium
- Docker, Compose, Caddy and background workers
- GitHub Actions and automated regression testing
## Release validation
- 131 automated tests passed, zero failures and zero skips.
- Production build generated 70/70 pages.
- 34 database migrations verified.
- Full HTTPS RFQ-to-delivered-order workflow passed.
- Buyer rejection and sequential replay protection passed.
- Concurrent decision and transaction rollback regression passed.
- Encrypted backup, restore and restart checks passed.
See [Release Notes](RELEASE_NOTES.md) for acceptance evidence,
known limitations and deployment requirements.
This is a tested, self-hostable software release. A live commercial
deployment requires separate infrastructure and configuration.

Production Linux installation and release commands are in [deploy/PRODUCTION.md](deploy/PRODUCTION.md). See [operations and 31-to-34 upgrade rehearsal](deploy/OPERATIONS.md) and [V1.0.0 release notes](RELEASE_NOTES.md).

Next.js 16 application for an industrial product catalog, RFQs, quotation approvals and sales orders. PostgreSQL 17 stores business records and sessions. PDF rendering runs locally in sandboxed Chromium.

## Development

Use Node.js 24 LTS, npm and PostgreSQL 17. From the repository root:

1. Copy `.env.example` to `.env`. Set `DATABASE_URL` for a dedicated database. Generate `BETTER_AUTH_SECRET` with a password manager or a cryptographically secure generator (at least 32 random bytes). Keep both values private.
2. Run `npm ci` and `npx prisma generate`. The generated TypeScript client lives in `generated/prisma`. Review schema, generated client and migration SQL together.
3. For a **new, empty local database**, inspect `npx prisma migrate status`, then run `npx prisma migrate deploy`. For an existing database follow the migration procedure below.
4. Run `npm run dev`. Administrator accounts must be provisioned separately. Public registration is disabled.

## Verification

Provide PostgreSQL 17 command-line tools in `PG_BIN` and a Chrome or Chromium executable in `CHROMIUM_PATH`. For quotation PDF tests, use Python 3.12 on `PATH` and install the reader with `python -m pip install pypdf==6.14.2`. Tests create their own database cluster and browser fixture. Run as a non-root user. From a clean checkout generate Prisma Client first.

```sh
npm test
npx tsc --noEmit
npm run lint
npm run build:local
npm run test:production
```

The local build uses a loopback authentication origin, a temporary secret and a disconnected database URL. Leave `PUBLIC_SITE_ORIGIN` unset for this check. Production readiness and isolated Compose business acceptance are separate checks. The Compose business test uses a disposable PostgreSQL database and the candidate Web image. GitHub Actions runs these checks on a Windows hosted runner.

## Analytics

Forecasts use up to 180 completed UTC days, beginning with the first observed event in the selected market and product. Missing days after that event are treated as zero. The database does not record collection uptime or historical coverage, so missing records caused by outages or incomplete imports cannot be distinguished from zero activity. Review data coverage before relying on a forecast.

The XLSX export depends on `exceljs-community` and its `archiver` / `readdir-glob` / `minimatch` dependency chain. The current production dependency audit reports four moderate findings associated with [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249), concerning glob pattern amplification. Monitor the advisory and evaluate compatible upstream fixes before upgrading. The report generator does not accept user-supplied glob patterns.

An isolated trial of `readdir-glob` 4 and `minimatch` 11 passed a basic XLSX round trip and archive glob check. This exceeds `archiver`'s declared dependency range and is not a production upgrade; validate upstream compatibility and the full regression suite before adopting an override.

## Self-hosting

Use the included Dockerfile and Compose service with an independently managed PostgreSQL 17 database. Supply settings through your deployment secret store or a protected Compose environment file outside the repository. The database must be reachable **from the container**. Require authenticated TLS for a remote database and provision the provider's trusted CA. Use a separate migration role and a least-privilege application role.

| Setting | Deployment value |
| --- | --- |
| BETTER_AUTH_URL | Exact external HTTPS origin |
| BETTER_AUTH_SECRET | Stable random secret shared by all instances |
| PUBLIC_SITE_ORIGIN | Same HTTPS origin at build and runtime for an indexable site. Leave empty on staging |
| DATABASE_URL | PostgreSQL connection for the intended environment |
| PRIVATE_MEDIA_ROOT | Absolute private mount outside the application. Compose mounts `/srv/media` read-only |
| CHROMIUM_PATH | Executable path. The image supplies `/usr/bin/chromium` |
| TRUST_PROXY_REAL_IP | Leave false unless ingress overwrites X-Real-IP and clients cannot bypass ingress |

`docker compose --env-file <protected-file> config --quiet` validates interpolation without printing resolved secrets. After deployment approval, build with `docker compose --env-file <protected-file> build` and start with `docker compose --env-file <protected-file> up -d`. A server outside Docker uses `npm run build` followed by `npm start` with the same configuration. Neither startup path applies migrations.

Terminate TLS at a reverse proxy in front of the loopback listener. Send image and datasheet requests through the application, including `/product-images/*`. Populate the private volume from verified media backups using a trusted operator account. Keep the PDFs and image files readable by the unprivileged service user. Compose runs Chromium as the service user with no new privileges. The checked-in [Playwright seccomp profile](https://github.com/microsoft/playwright/blob/v1.64.1/utils/docker/seccomp_profile.json) permits the user namespaces required by its browser sandbox. Keep the profile and its license with the Compose file. Validate an authorized quotation PDF on the actual host with Chromium sandboxing enabled. Do not disable the sandbox to make a host pass validation.

Poll `GET /api/health` from monitoring. It checks PostgreSQL connectivity, returning 200 for ready and 503 for unavailable. Alert on failures, restart loops, disk usage and backup age. Compose rotates container logs. Exclude request bodies, cookies, authorization headers, query strings and personal data from proxy and collector logs.

Production RFQ submission and media uploads remain disabled. No mail transport is configured. The assistant requires separate credentials and explicit production enablement.

## Isolated container acceptance

With a local Linux Docker engine, run `docker build -t robotics-ci .`, then `node tests/docker-smoke.mjs robotics-ci`. The check uses PostgreSQL 17, a private network, ephemeral credentials and separate named volumes. It verifies authentication, private media, restart persistence and an approved quotation PDF. It removes its labeled test resources when it finishes. GitHub Actions runs the same check on Linux.

## Backups and migrations

Use PostgreSQL 17 tools with an operator-managed service definition and password file. Never put passwords on the command line. Protect the archive as customer data.

```sh
pg_dump --dbname=service=source -Fc -f <new-timestamped-archive>
pg_restore --list <new-timestamped-archive>
```

Check exit status, size and SHA256 (`Get-FileHash -Algorithm SHA256` or `sha256sum`). Restore with `pg_restore --exit-on-error --single-transaction --dbname=service=disposable_restore <archive>` into a new empty database in an independent PostgreSQL 17 cluster with the required roles. Compare table counts, data fingerprints and business relationships. Rehearse the reviewed migration chain against that restored copy and verify its final migration status. Back up private media separately and check restored files against their database references.

Before changing an existing database, verify the exact target, backup hash, changes since backup, pending SQL and blocking locks. Obtain explicit approval, run `npx prisma migrate deploy` with the migration role, then verify `npx prisma migrate status` and historical data. Use a maintenance window if the reviewed changes require one.

## Operational audit notes

The SEO inventory is administrator-only and enumerates published products and resources in bounded batches. The browser audit is limited to same-origin public routes; links outside its allowlist are reported as unverified. A configured public HTTPS origin is required for meaningful canonical and sitemap checks. Results are an operational aid, not an external search-engine ranking.

The XLSX export uses `exceljs-community` ? `archiver` ? `readdir-glob` ? `minimatch`. Current production audit findings include GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4. The export constructs spreadsheets in memory and does not accept user-supplied glob patterns; this limits the observed exposure but is not a proof that the dependency is unreachable. Track a compatible upstream fix rather than forcing a major upgrade.

## System operations

`/api/live` checks Web process liveness; `/api/health` checks database readiness. Administrators can inspect queue aggregates in System ? System Status. Worker liveness and backup recency remain Unknown until a trusted monitoring source is configured.

For an isolated local stack, see [staging operations](deploy/STAGING.md) and [P15 progress](P15_PROGRESS.md). `scripts/backup-postgres.mjs` uses a protected libpq service and `BACKUP_DIRECTORY`; it verifies its archive and writes SHA256 metadata. The scheduler supports automated backups and maintenance. Retention protects minimum recovery points. Encrypted archive deletion requires explicit authorization and a verified offsite copy. See deploy/OPERATIONS.md.

## Production business acceptance
Build the candidate with a matching local HTTPS origin.
~~~sh
docker build --build-arg PUBLIC_SITE_ORIGIN=https://localhost:18443 -t robotics-ci .
~~~
From PowerShell:
~~~powershell
$env:RC_IMAGE = "robotics-ci"
npm.cmd run test:production:business
$env:GR_TEST_BUYER_DECISION = "DECLINED"
python tests/compose-rc.py --business-stage feedback
Remove-Item Env:GR_TEST_BUYER_DECISION
~~~
These tests use isolated Compose projects and synthetic records.
They do not deploy to a customer database or enable real email delivery.
For public deployment, follow deploy/PRODUCTION.md and
deploy/OPERATIONS.md and configure the intended HTTPS domain.
