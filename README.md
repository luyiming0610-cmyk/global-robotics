# GLOBAL ROBOTICS

[![Release](https://img.shields.io/badge/release-v1.0.0-blue)](https://github.com/luyiming0610-cmyk/global-robotics/releases/tag/v1.0.0)
[![CI](https://github.com/luyiming0610-cmyk/global-robotics/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/luyiming0610-cmyk/global-robotics/actions/workflows/checks.yml)
![Tests](https://img.shields.io/badge/V1.0.0_tests-131%2F131-brightgreen)
![Next.js](https://img.shields.io/badge/Next.js-16-black)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-336791)

### End-to-End B2B Industrial Commerce & Sales Management Platform

An independently developed full-stack enterprise application connecting
industrial product discovery, customer acquisition, quotation governance,
order fulfillment and data-driven business operations.
**Next.js 16 / React / TypeScript / PostgreSQL / Prisma / Docker**
[Product Showcase](#product-showcase) |
[Architecture](#system-architecture) |
[Engineering](#engineering-highlights) |
[Documentation](#documentation) |
[Release](https://github.com/luyiming0610-cmyk/global-robotics/releases/tag/v1.0.0)

![Global Robotics project cover](docs/project-cover.png)

> **Release V1.0.0** - Tested, self-hostable software.
> All customer records, product specifications, prices and business metrics
> shown in the screenshots are synthetic demonstration data.
> Product artwork is illustrative concept visualization.

## Project Overview

Global Robotics addresses the operational gap between a traditional
industrial product website and an internal sales management system.
Industrial procurement often requires technical product selection,
multi-item inquiries, commercial negotiations, independent approval,
quotation delivery and long-running customer follow-up.
Instead of treating these activities as disconnected tools, Global Robotics
connects them through a shared relational database and structured
business workflows.

### Design objectives

- Provide a bilingual industrial product discovery and RFQ experience.
- Connect customer inquiries directly to internal sales operations.
- Preserve quotation history and enforce independent approval.
- Protect customer-facing commercial documents and decisions.
- Maintain traceable order fulfillment and operational records.
- Convert business activity into actionable analytics and forecasts.
- Support reproducible, self-hosted deployment.

## Release at a Glance

| Engineering metric | Verified result |
| --- | --- |
| Automated regression tests | **131 passed / 0 failed / 0 skipped** |
| Production page generation | **70/70** |
| Database migrations | **34** |
| HTTPS RFQ-to-delivery acceptance | Passed |
| Buyer rejection and sequential replay protection | Passed |
| Concurrent decisions and transaction rollback regression | Passed |
| Encrypted backup and restore drill | Passed |

See [release evidence and limitations](RELEASE_NOTES.md).

## Product Showcase

### 01. Industrial Storefront

![Global Robotics storefront](docs/showcase/01-homepage.png)

Product discovery across five industrial categories, structured catalog
filters, comparison, technical product information and inquiry collection.

| Searchable product catalog | Technical product detail |
| --- | --- |
| ![Product catalog](docs/showcase/02-product-catalog.png) | ![Product details](docs/showcase/03-product-detail.png) |

### 02. Enterprise Operations Workspace

A centralized administration workspace connects products, customer
relationships, sales operations, analytics and marketing.

![Operations Dashboard](docs/showcase/05-dashboard.png)

| CRM and customer ownership | Sales order lifecycle |
| --- | --- |
| ![Customer management](docs/showcase/06-crm.png) | ![Sales orders](docs/showcase/10-orders.png) |

### 03. Quotation Governance

Commercial quotation drafts, reviewed snapshots, version history and
independent approval are separate stages of the sales workflow.

| Commercial quotation editor | Independent reviewer workspace |
| --- | --- |
| ![Quotation workspace](docs/showcase/07-quotation.png) | ![Independent approval](docs/showcase/08-approval.png) |

After internal approval, a protected customer delivery workflow supports
PDF downloads and one-time confirmation for buyer feedback.
[View the customer quotation](docs/showcase/09-customer-quotation.png)

### 04. Business Intelligence & Forecasting

Analytics are computed from relational business records rather than
hard-coded dashboard values.
The system supports RFQ and order trends, quotation conversion,
market distribution, product demand, order status and spreadsheet exports.

![Business forecasting](docs/showcase/13-forecast.png)

The forecasting engine evaluates four statistical models using rolling
backtesting and reports MAE and RMSE. It supports 7, 14 and 30-day horizons
and up to 180 completed UTC days of historical activity.
[View the full analytics dashboard](docs/showcase/11-analytics.png)

### 05. Digital Marketing Operations

Campaign management, UTM links, consent-based traffic attribution,
SEO inventory and content management connect marketing activity
with business conversion analysis.
[View campaign management](docs/showcase/12-marketing.png)
[Explore all 13 application screenshots](docs/SHOWCASE.md)

## End-to-End Business Workflow

```mermaid
flowchart TD
    A[Industrial Product Discovery] --> B[RFQ Submission]
    B --> C[Customer and Contact Records]
    C --> D[Quotation Draft]
    D --> E[Reviewed Version Snapshot]
    E --> F[Independent Approval]
    F -->|Rejected| D
    F -->|Approved| G[Protected Customer Delivery]
    G --> H[PDF and Buyer Feedback]
    H -->|Declined| I[Record Decision]
    H -->|Accepted| J[Confirm Sales Order]
    J --> K[Shipment]
    K --> L[Delivery]
    C --> M[Business Analytics]
    L --> M
    M --> N[Forecasting]
```

The approval requester and reviewer are separated.
Approval applies to a specific quotation version, and customer feedback
is protected against repeated confirmation-code use.

## System Architecture

```mermaid
flowchart TB
    subgraph Presentation
        Store[Public Storefront]
        Admin[Admin Workspace]
        Buyer[Customer Quotation Portal]
    end
    Proxy[Caddy HTTPS Reverse Proxy]
    App[Next.js App Router]
    API[HTTP APIs and Server Actions]
    Auth[Better Auth and Permission Checks]
    Service[Business Rules and Workflows]
    ORM[Prisma ORM]
    DB[(PostgreSQL 17)]
    Media[Private Media Storage]
    PDF[Sandboxed Chromium PDF]
    AI[Configured LLM API]
    Worker[Attribution Worker]
    Scheduler[Operations Scheduler]
    Backup[Encrypted Backup and Restore]
    Store --> Proxy
    Admin --> Proxy
    Buyer --> Proxy
    Proxy --> App
    App --> API
    API --> Auth
    API --> Service
    Service --> ORM
    ORM --> DB
    Service --> Media
    Service --> PDF
    Service --> AI
    Worker --> DB
    Scheduler --> DB
    Scheduler --> Backup
```

The application uses an integrated full-stack architecture.
A shared database maintains business relationships and transactional
consistency across public and administrative modules.

## Engineering Highlights

| Engineering area | Implementation |
| --- | --- |
| Idempotent RFQ | Submission keys and payload consistency validation |
| Relational CRM | Companies, contacts, inquiries and scoped access |
| Quotation versions | Stored commercial snapshots and version-specific approval |
| Separation of duties | Distinct approval requester and reviewer roles |
| Customer security | Protected links, expiry and one-time confirmation |
| Concurrency | Transactional feedback and duplicate decision protection |
| Order integrity | Orders reference a specific approved quotation revision |
| Analytics | Database aggregation, UTC time boundaries and CSV/XLSX exports |
| Forecasting | Statistical model comparison and rolling backtesting |
| AI assistance | Configurable LLM-backed public product assistance |
| Privacy | Consent-aware traffic collection and withdrawal |
| Reliability | Health checks, worker heartbeats, backups and restore drills |

## Technology Stack

| Layer | Technology |
| --- | --- |
| Frontend | Next.js App Router, React, TypeScript, Tailwind CSS |
| Backend | Next.js Server Actions and HTTP APIs |
| Database | PostgreSQL 17 |
| ORM | Prisma |
| Authentication | Better Auth |
| PDF | Sandboxed Chromium |
| Testing | Node.js test runner, Playwright, isolated PostgreSQL |
| Deployment | Docker Compose and Caddy |
| Automation | Background workers, scheduler and GitHub Actions |
| AI | Separately configured LLM API |

## Quick Start

Prerequisites: Node.js 24, PostgreSQL 17 and npm.

```bash
git clone https://github.com/luyiming0610-cmyk/global-robotics.git
cd global-robotics
npm ci
npx prisma generate
```

Configure a dedicated local database and authentication secret using
`.env.example`. Follow the development guide before applying migrations.
For a new empty development database:

```bash
npx prisma migrate deploy
npm run dev
```

Administrator accounts must be provisioned separately.
Public administrator registration is disabled.

## Documentation

| Document | Description |
| --- | --- |
| [Product Showcase](docs/SHOWCASE.md) | Complete visual application walkthrough |
| [Architecture](docs/ARCHITECTURE.md) | System components and relational data model |
| [Business Workflow](docs/BUSINESS_WORKFLOW.md) | RFQ, quotation, approval and order lifecycle |
| [Engineering](docs/ENGINEERING.md) | Technical implementation and reliability |
| [Development](DEVELOPMENT.md) | Installation, testing and configuration |
| [Production](deploy/PRODUCTION.md) | Linux deployment procedure |
| [Operations](deploy/OPERATIONS.md) | Backup, restore and operational procedures |
| [Release Notes](RELEASE_NOTES.md) | V1.0.0 acceptance and limitations |

## Project Status

V1.0.0 has completed local regression and isolated production-candidate
acceptance. Public deployment, live commercial operation and external
penetration testing are not claimed.
Real email delivery and external AI services require separate
configuration and validation.
A future direction is extracting reusable enterprise application
capabilities from the B2B implementation, including authorization,
business workflows, data access and configurable AI integration.
This future framework is not part of the current V1.0.0 release.
