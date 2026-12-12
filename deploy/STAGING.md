# Staging

For the production-shaped isolated Docker acceptance use tests/compose-rc.py with RC_IMAGE set to the local acceptance image built with an empty PUBLIC_SITE_ORIGIN. It creates disposable project volumes and a local Caddy CA and verifies TLS without trusting that CA system-wide. Current scheduler and backup instructions are in PRODUCTION.md and OPERATIONS.md.

Use a dedicated Linux amd64 host with Docker Engine and Compose, a TLS reverse proxy, and a separate PostgreSQL 17 instance on a private network. An initial **4 vCPU, 8 GiB RAM and 60 GiB SSD** for the application host is a planning estimate for low traffic and on-host builds. Budget separately for media, database storage and off-host backups. Measure peak memory during builds and concurrent PDF rendering before reducing capacity.

## Provisioning inputs

- A staging hostname and certificate. Restrict ingress to the review team through a VPN or access gateway. Forward requests to the existing loopback listener on port 3000. Serve private media through the app.
- A database named `global_robotics_staging` on the staging instance, with a restricted application role, a separate migration role, authenticated TLS and trusted CA material. Use synthetic records. Block network access from staging to development and production databases.
- A staging-only secret file at `/etc/global-robotics/staging.env` readable only by the deployment operator. Set `DATABASE_URL` for the staging application role, `BETTER_AUTH_URL` to the exact staging HTTPS origin and `BETTER_AUTH_SECRET` to a new stable random secret. Leave `PUBLIC_SITE_ORIGIN` empty. Keep migration and backup credentials separate.
- Persistent storage for the Compose project's `private-media` volume. Populate it with approved staging assets under `product-images/` and `product-datasheets/`. The web container reads this volume at `/srv/media`. Keep the container's non-root user, Chromium sandbox profile and read-only media mount.

## Release procedure

Run these steps only after approval, from a clean checkout of the approved SHA on the staging host. Start in a clean shell with no exported application configuration. Use a unique image tag per release and record its image ID and Git SHA. Retain the previous image locally.

```sh
export STAGING_IMAGE="global-robotics-staging:$(git rev-parse HEAD)"
dc() {
  docker compose --env-file /etc/global-robotics/staging.env -p global-robotics-staging \
    -f compose.yaml -f deploy/compose.staging.yaml "$@"
}
dc config --quiet
dc build web
docker image inspect --format '{{.Id}}' "$STAGING_IMAGE"
```

Using a private PostgreSQL service definition for staging, verify `current_database()`, server address and the effective role against the provisioned target. Check pending SQL, backup integrity and restore rehearsal before separately authorizing migrations. Apply only reviewed migrations with `prisma migrate deploy` using the migration role. Confirm `prisma migrate status` and application-role grants. The current development baseline has 31 migrations; always verify the target state independently.

```sh
dc up -d --no-build --pull never --wait web
curl -fsS http://127.0.0.1:3000/api/health
curl -fsS http://127.0.0.1:3000/robots.txt
```

Require a 200 readiness response, `Disallow: /`, an empty sitemap and noindex metadata. Through the protected HTTPS origin, check admin sign-in, private image access and an approved fixture quotation PDF. Confirm production RFQ submissions and uploads still return 503. Keep the public listener behind the access gateway throughout acceptance.

## Backup and rollback

Before each release, pair a consistent media snapshot with a timestamped PostgreSQL custom-format dump. Use a protected backup role, check exit status, archive contents and SHA256, and keep encrypted copies outside the host. Periodically restore both into an independent database and volume and compare record counts, links and sample file hashes. See the [backup procedure](../README.md#backups-and-migrations).

If health or business checks fail, restrict ingress, retain the failing image and logs, and check the previous release's schema compatibility. For a compatible schema, select the previous checkout and its retained image tag, then use the same project name, volume and secret file with `dc up -d --no-build --pull never --wait web`. Repeat readiness and HTTPS checks. For an incompatible schema, keep ingress closed and restore the paired backup to a **new** database and volume. Validate and obtain approval before switching connections; preserve the failed environment for diagnosis.

## Isolated local preproduction

`deploy/compose.isolated.yaml` defines a separate PostgreSQL volume and private network, a loopback Web listener (default port 13000), read-only media, and optional attribution, disabled mail and maintenance profiles. Use a unique Compose project and protected env file. Set `STAGING_IMAGE`, `STAGING_POSTGRES_PASSWORD`, `STAGING_AUTH_ORIGIN` and `STAGING_AUTH_SECRET`. Use a staging-only alphanumeric database password so the connection URL is unambiguous. Keep `STAGING_AUTH_ORIGIN` HTTPS and `PUBLIC_SITE_ORIGIN` empty; terminate HTTPS using a separately configured local or private reverse proxy. No external mail credentials are required or accepted by this fixture.

Run reviewed `prisma migrate deploy` separately against the isolated database before starting Web; startup never performs migrations. The maintenance profile runs a bounded one-shot cleanup. The isolated scheduler profile runs monitoring and cleanup. For automatic backups use the production-shaped scheduler image and its protected mounts. The mail profile intentionally fails closed. Host port exposure and TLS must be tested on the actual host before acceptance. Do not point this stack at development or production databases.

For database backups on an operator host with PostgreSQL client tools, configure a protected libpq service and `BACKUP_DIRECTORY`, then run `node scripts/backup-postgres.mjs`. The script validates the custom archive with `pg_restore --list`, writes SHA256 metadata and retains the completed archive. The backup script applies local retention after each completed run. Review BACKUP_RETENTION_DAYS and BACKUP_MIN_KEEP and configure off-host retention separately.
