# Deployment and local evaluation

## Local evaluation
Prerequisites: Node.js matching the validated local toolchain (26.x), npm, Docker Engine/Desktop, and an available local Chrome/Edge for browser tests. The package registry and container image must be reachable for a fresh setup. From the cloned **authorized source checkout**:

```sh
npm ci
docker pull postgres:17-bookworm
node --require tsx/cjs scripts/demo-local.mjs
```

Open http://127.0.0.1:3010/products. The launcher creates a disposable PostgreSQL 17 container, applies 40 migrations and seeds five synthetic products, a sample CPQ definition and two temporary accounts. Keep the printed credentials private. Ctrl+C stops the launcher; confirm owned database and source-copy cleanup messages. Do not seed a production database with these records. No existing .env is required by this launcher. A port conflict stops startup rather than replacing another service.

## Production
Use the existing deployment assets and review [production operations](../deploy/PRODUCTION.md), [staging](../deploy/STAGING.md), and [operations](../deploy/OPERATIONS.md). The local lab is not an internet deployment. Configure a real domain, HTTPS, dedicated database/roles, strong secrets, approved mail provider, backups and restore drill, operational monitoring and explicit production RFQ enablement. Obtain owner approval for migrations against any existing business database. Never expose a demo account or use illustrative products as verified manufacturer inventory. Build the deployment package from the exact accepted release commit.

### Request budgets and trusted ingress

The included production Compose configuration enables `TRUST_PROXY_REAL_IP` behind Caddy, which overwrites `X-Real-IP` using the connecting peer address. Keep the application port inaccessible to external clients and restrict access to the trusted proxy network. For a custom proxy, enable this setting only after verifying that it overwrites the header and that requests cannot bypass the proxy. Do not trust a caller-supplied IP header.

Without trusted ingress, the application intentionally uses a conservative shared source bucket for the affected APIs. Current limits include CPQ price estimates (30/minute), CPQ definition reads (120/minute), RFQ source requests (90/minute), analytics traffic requests (90/minute), and assistant source requests (12/hour, when enabled). Independent global and buyer limits apply where implemented. The shared fallback is appropriate for isolated evaluation, not multi-user public traffic. Configure trusted ingress before public deployment; do not raise quotas or disable safeguards to bypass the fallback.
