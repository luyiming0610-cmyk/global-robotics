# Single-host Linux deployment

Use an approved release checkout and a fresh Debian 12 server. Run these commands from a root Bash shell. Restrict SSH to operator addresses and allow inbound TCP 80 and 443. Point the hostname's DNS A record at the server. Publish AAAA only with working IPv6. Project volumes hold PostgreSQL, private media and Caddy certificate state. Only Caddy publishes ports.

```bash
set -euo pipefail
apt-get update
apt-get install -y ca-certificates curl git openssl
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian bookworm stable" >/etc/apt/sources.list.d/docker.list
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker
git clone 'REPLACE_WITH_GITHUB_REPOSITORY_URL' /opt/global-robotics
cd /opt/global-robotics
git checkout --detach 'REPLACE_WITH_APPROVED_SHA'
```

## First installation

Keep secrets out of Git and terminal output. Use a fresh configuration directory. Set the public origin to the exact HTTPS origin for an indexable production release. Leave it empty for private acceptance. Changing it requires rebuilding Web.

```bash
umask 077
test ! -e /etc/global-robotics/prod.env
install -d -m 0700 /etc/global-robotics
install -m 0600 deploy/production.env.example /etc/global-robotics/prod.env
for key in APP_PASSWORD BACKUP_PASSWORD DB_OWNER_PASSWORD AUTH_SECRET; do
  sed -i "s/^$key=.*/$key=$(openssl rand -hex 32)/" /etc/global-robotics/prod.env
done
sed -i "s/REPLACE_WITH_RELEASE_SHA/$(git rev-parse HEAD)/" /etc/global-robotics/prod.env
editor /etc/global-robotics/prod.env
install -d -o 1000 -g 1000 -m 0700 /srv/global-robotics/{backup,offsite}
openssl rand -hex 32 >/etc/global-robotics/backup.key
chown 1000:1000 /etc/global-robotics/backup.key
cat >/etc/global-robotics/pg_service.conf <<'PG'
[robotics]
host=db
dbname=robotics
user=robotics_backup
PG
chmod 0444 /etc/global-robotics/pg_service.conf
```

Keep an offline copy of the encryption key. For off-host backups mount protected remote storage at OFFSITE_MOUNT, confirm it with `mountpoint`, then set OFFSITE_BACKUP_DIR=/offsite. A local directory provides no off-host protection. Retain read access to the encrypted archive and checksum on a separate account.

From the project directory define this function in each new operator shell. Keep env-file values shell-compatible and quote names containing spaces.

```bash
set -a
. /etc/global-robotics/prod.env
set +a
dc() { docker compose --env-file /etc/global-robotics/prod.env -p global-robotics -f deploy/compose.production.yaml -f deploy/compose.https.yaml --profile https "$@"; }
dc config --quiet
dc build web
dc build scheduler
dc up -d --wait db
dc exec -T -e APP_PASSWORD -e BACKUP_PASSWORD db psql -X -U postgres -d robotics <deploy/init-roles.sql
# First install only. For an existing database rehearse and back up first.
DATABASE_URL="postgresql://postgres:${DB_OWNER_PASSWORD}@db:5432/robotics" dc run --rm --no-deps -e DATABASE_URL web node node_modules/prisma/build/index.js migrate deploy
dc exec -T db psql -X -v ON_ERROR_STOP=1 -U postgres -d robotics -c 'REVOKE ALL ON _prisma_migrations FROM robotics_app; GRANT SELECT ON _prisma_migrations TO robotics_app'
read -rp 'Administrator email: ' admin_email
read -rsp 'Initial administrator password (16-128 characters): ' initial_password; echo
printf '%s' "$initial_password" | dc run -T --rm --no-deps web node scripts/init-first-admin.mjs "$admin_email"
unset initial_password
dc up -d --no-build --wait web attribution-worker scheduler https-proxy
curl -fsS "https://$SITE_DOMAIN/api/health"
dc ps
dc logs --tail 50 scheduler
```

Sign in at /admin and check worker and backup status. Review and publish approved products in the existing product administration screen. Populate product-images and product-datasheets in the private media volume using an operator-controlled import, and snapshot it together with each database release backup. Validate access using an authorized account and a second company. Keep genuine submissions closed during preproduction. The optional enterprise mail worker uses the Resend configuration in the optional production Compose mail profile. Verify the sender domain and configure MAIL_FROM, MAIL_ADMIN and RESEND_API_KEY in the protected environment only after delivery approval. After approval, set MAIL_NOTIFICATIONS_ENABLED=true, reload prod.env and run `dc --profile mail up -d --no-build --wait web scheduler mail-worker`. Enable genuine RFQs separately using PRODUCTION_RFQ_ENABLED and recreate Web.

## Updating and reverting

Record the current Git SHA and RELEASE_IMAGE. Keep both Web and scheduler image tags. Before upgrading, take and restore a paired backup, review migrations and verify compatibility. Build the new SHA under a new RELEASE_IMAGE using the commands above. Recreate all application services with the same project name and volumes. To revert a schema-compatible release, check out the old approved SHA, restore the old image tag in prod.env, reload the environment and run:

```bash
dc up -d --no-build --pull never --wait web attribution-worker scheduler https-proxy
curl -fsS "https://$SITE_DOMAIN/api/health"
dc logs --tail 80 web attribution-worker scheduler https-proxy
```

For incompatible schemas, close ingress and restore into a new database and media volume before switching. Use OPERATIONS.md for recovery and status diagnostics. Confirm HTTPS login, logout, origin rejection, consent withdrawal, restricted quotation PDFs and backup restore before opening ingress.
## Loading approved product assets

Create a local directory containing product-images and product-datasheets from the approved source. Review filenames against the product records and review datasheet access in a second session with the intended role. With the variables and dc function above, copy approved media through a single maintenance container:

```bash
ASSETS=/absolute/path/to/approved-assets
test -d "$ASSETS/product-images" && test -d "$ASSETS/product-datasheets"
dc run -T --rm --no-deps --user 0:0 -v "$ASSETS:/import:ro" -v global-robotics_media:/srv/media:rw --entrypoint sh web -ec 'cp -an /import/product-images /import/product-datasheets /srv/media/; chmod -R a+rX /srv/media/product-images /srv/media/product-datasheets'
```

Use the admin product editor to set category, model, units, visibility and media references. Review a draft and its datasheet before publishing. Inspect /products, product detail, the sitemap and each published resource through the public domain. Confirm a real off-host copy and a paired media restore before release.
