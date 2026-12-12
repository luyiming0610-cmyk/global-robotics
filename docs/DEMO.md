# Reproducible Demonstration
[Back to project overview](../README.md)
## Overview
The showcase tool creates an isolated Docker demonstration environment
using synthetic business records and the actual application.
The demonstration includes:
- 24 illustrative industrial products
- 31 customer companies
- 121 RFQs
- 81 quotations
- 51 sales orders
- 8 marketing campaigns
- Historical activity for statistical forecasting
- 13 real application screenshots
The historical records are synthetic fixtures. One additional transaction
is processed through the actual browser-based RFQ, quotation approval,
buyer feedback and order fulfillment workflow.
These figures are not commercial performance claims.
## Prerequisites
- Docker with Compose
- Python 3.12
- Node.js 24 and npm
- Supported Chrome or Chromium installation
- Git checkout containing the V1.0.0 tag
- Installed project dependencies
See [development instructions](../DEVELOPMENT.md).
## Verified candidate
The demonstration was successfully tested using:
- Image: global-robotics-rc:p17-34e7b85a3985
- Image ID: sha256:e019f01e55b2820de1b54d5b4ecae8b1bc0fd3cef5c445effb78bb971480021f
- HTTPS origin: https://localhost:18443
## Running the demonstration
From the repository root, with the verified image available:
~~~powershell
python scripts/demo-showcase.py --check
python scripts/demo-showcase.py
~~~
The preflight checks source compatibility and image availability.
It does not start the demonstration containers.
The complete demonstration creates an isolated environment, processes
a synthetic transaction and captures application screenshots.
## Rebuilding the candidate
If the original local image is unavailable, build a new candidate
from the reviewed repository source:
~~~powershell
npm.cmd ci
npx.cmd prisma generate
docker build --build-arg PUBLIC_SITE_ORIGIN=https://localhost:18443 -t global-robotics-demo:local .
$env:RC_IMAGE = "global-robotics-demo:local"
python scripts/demo-showcase.py --check
python scripts/demo-showcase.py
Remove-Item Env:RC_IMAGE
~~~
Only use a trusted, compatible image built from reviewed project source.
The replacement-image procedure must be validated on the target host.
The recorded demonstration acceptance used the original verified image.
## Isolation and limitations
- No customer database is required.
- Real email delivery is disabled.
- All product specifications and business activity are synthetic.
- The demonstration is intended for evaluation, not public deployment.
- The current runner is validated on Windows with Docker Desktop.
- A complete application recovery also requires separately protected
  database archives, private media and deployment credentials.
## Visual results
See [the application showcase](SHOWCASE.md).
## Implementation
[Demo runner](../scripts/demo-showcase.py)
[Production browser acceptance](../tests/production-business.mjs)
[Isolated Compose acceptance](../tests/compose-rc.py)
