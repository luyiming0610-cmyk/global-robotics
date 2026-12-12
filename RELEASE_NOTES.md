# Global Robotics V1.0.0

## Overview

Initial major release of an independently developed full-stack B2B
industrial commerce and sales management platform.

## Features

- Industrial product catalog, search and structured filtering.
- Multi-item RFQ and customer relationship management.
- Versioned quotations and independent internal approval.
- Protected quotation delivery and PDF generation.
- Buyer acceptance, rejection and replay protection.
- Sales order confirmation, shipment and delivery.
- Analytics, forecasting and spreadsheet exports.
- Marketing attribution, SEO and content management.
- Configurable AI product assistant.
- Bilingual public and administration interfaces.
- Scoped permissions, operational monitoring and audit records.
- Docker deployment, encrypted backups and recovery.

## Acceptance results

| Verification | Result |
| --- | --- |
| TypeScript | Passed |
| ESLint | Passed |
| Prisma validation | Passed |
| Full regression | 131 passed, 0 failed, 0 skipped |
| Database migrations | 34 |
| Production page generation | 70/70 |
| HTTPS business workflow | Passed |
| Buyer rejection and sequential replay protection | Passed |
| Concurrent decision regression | Passed |
| Transaction rollback regression | Passed |
| Encrypted backup and restore | Passed |

## Tested production candidate

- Image: global-robotics-rc:p17-34e7b85a3985
- Image ID: sha256:e019f01e55b2820de1b54d5b4ecae8b1bc0fd3cef5c445effb78bb971480021f
- Build source hash: 34e7b85a39852e53d64c0eec2622187c57547e40913810b169703caa76c7813d
- Acceptance origin: https://localhost:18443

Only two acceptance test files were revised after the image build.
Application source and database migrations remained unchanged.
Release documentation was subsequently updated.

## Known limitations

- A prior intermittent buyer feedback HTTP 500 was not reproduced

  during final acceptance. Its root cause remains unconfirmed.

- Sequential replay protection passed in the production candidate.

  Concurrent decisions passed in the separate regression suite.

- Real external email delivery was not enabled during acceptance.
- Dependency advisories recorded in DEVELOPMENT.md require ongoing review.
- Forecast reliability depends on business data completeness.
- Public deployment requires infrastructure, an actual domain, TLS,

  credentials, monitoring and a deployment-specific image.

- No external penetration test or live customer deployment is claimed.

## Deployment

See deploy/PRODUCTION.md and deploy/OPERATIONS.md.
Database records, private media, credentials and encryption keys
must be backed up separately from the source repository.
