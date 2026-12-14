# Deployment and local evaluation

## Local evaluation
Prerequisites: Node.js matching the validated local toolchain (26.x), npm, Docker Engine/Desktop, and an available local Chrome/Edge for browser tests. The package registry and container image must be reachable for a fresh setup. From the cloned **authorized private repository**:

```sh
npm ci
docker pull postgres:17-bookworm
node --require tsx/cjs scripts/demo-local.mjs
```

Open http://127.0.0.1:3010/products. The launcher creates a disposable PostgreSQL 17 container, applies 40 migrations and seeds five synthetic products, a sample CPQ definition and two temporary accounts. Keep the printed credentials private. Ctrl+C stops the launcher; confirm owned database and source-copy cleanup messages. Do not seed a production database with these records. No existing .env is required by this launcher. A port conflict stops startup rather than replacing another service.

## Production
Use the existing deployment assets and review [production operations](../deploy/PRODUCTION.md), [staging](../deploy/STAGING.md), and [operations](../deploy/OPERATIONS.md). The local lab is not an internet deployment. Configure a real domain, HTTPS, dedicated database/roles, strong secrets, approved mail provider, backups and restore drill, operational monitoring and explicit production RFQ enablement. Obtain owner approval for migrations against any existing business database. Never expose a demo account or use illustrative products as verified manufacturer inventory. Regenerate deployment package from the final accepted commit; the P24 preview archive is not the final V2 package.
