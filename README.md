# Global Robotics | ForgeCPQ

[//]: # (V2_VISUAL_START)

![Global Robotics V2.0.0](./docs/project-cover.png)

*The cover is an illustrative UI mockup, not a live application screenshot. The screenshots below come from running isolated V2 demo environments; all business records are synthetic and product renders are illustrative.*

[//]: # (V2_VISUAL_END)

[English](README.md) | [简体中文](README.zh-CN.md)

**End-to-end industrial B2B commerce and rule-based Configure, Price & Quote (CPQ).**

A full-stack application for evaluating industrial equipment export workflows, from engineering selection and configuration to RFQ, independent approval, buyer acceptance and sales-order fulfillment. It replaces disconnected spreadsheet quoting with versioned, server-validated commercial records.

[Architecture](docs/ARCHITECTURE.md) · [Benchmarks](docs/BENCHMARKS.md) · [Local evaluation & deployment](docs/DEPLOYMENT.md) · [License](LICENSE)

## Product walkthrough

The screenshots show isolated synthetic evaluation fixtures, not real customers, manufacturer certifications, or a live public storefront.

| Storefront | Product catalog |
| --- | --- |
| ![Industrial storefront](./docs/showcase/01-homepage.png) | ![Five synthetic catalog products](./docs/showcase/02-product-catalog.png) |
| **Rule-validated CPQ** | **Operations workspace** |
| ![CPQ configuration and indicative price](./docs/showcase/14-cpq.png) | ![Operations dashboard](./docs/showcase/05-dashboard.png) |

## Core capabilities

- **Industrial product discovery:** searchable technical specifications, category filters, comparison, rule-based product selection and an inquiry list.
- **CPQ engine:** required groups, dependencies, exclusions, quantity ranges, tiered and customer-specific pricing; exact-cent arithmetic, explicit currency and freight/tax policies. Public estimates are not binding quotations.
- **Commercial integrity:** immutable versioned pricing snapshots with SHA-256 fingerprints, independent requester/reviewer approval, audited manual overrides, expiring/revocable buyer links and PDF generation.
- **Business operations:** idempotent multi-line RFQs, scoped CRM, lead follow-up, orders, analytics, forecasting and consent-based attribution.
- **Operational reliability:** PostgreSQL-backed scheduler leases and fencing, bounded retries, transactional notification outbox, backup/restore and role-scoped audit records.
- **Industrial interface:** responsive storefront and admin workspace, English-first UI and Simplified Chinese interface labels. Stored product descriptions may remain in their original language.

## Architecture

```mermaid
flowchart LR
  Buyer[Buyer storefront] --> Web[Next.js App Router]
  Staff[Authorized staff] --> Web
  Web --> Auth[Authentication and permissions]
  Web --> CPQ[CPQ validation and pricing]
  Web --> RFQ[RFQ and CRM]
  RFQ --> Quote[Versioned quotation and approval]
  CPQ --> Quote
  Quote --> Order[Buyer acceptance and orders]
  Auth --> DB[(PostgreSQL via Prisma)]
  CPQ --> DB
  RFQ --> DB
  Quote --> DB
  Order --> DB
  Worker[Lease-fenced scheduler and outbox] <--> DB
  BI[Analytics and reports] --> DB
```

```mermaid
flowchart LR
  A[Select product] --> B[Validate configuration]
  B --> C[Submit RFQ]
  C --> D[Price and freeze revision]
  D --> E[Independent approval]
  E --> F[Buyer PDF and acceptance]
  F --> G[Sales order and delivery]
  E -->|Revision required| D
```

**Stack:** Next.js App Router, React, TypeScript, Tailwind CSS, Radix UI, PostgreSQL 17, Prisma, Better Auth, Docker and Node.js test runner with Chromium integration checks. See [architecture details](docs/ARCHITECTURE.md).

## Verified engineering results

P24 local production Docker baseline (1,001 synthetic products, 1,000 RFQs, 500 orders; 12 HTTP samples per scenario):

| Operation | P95 / 1 concurrency | P95 / 4 concurrency |
| --- | ---: | ---: |
| Catalog page | 14.3 ms | 50.1 ms |
| Catalog search | 8.8 ms | 17.7 ms |
| CPQ definition | 12.4 ms | 68.6 ms |
| Public CPQ price | 23.6 ms | 43.7 ms |
| Analytics service | 47.9 ms | Not measured |

P26–P28 local engineering candidate, 2026-12-14: **363/363 regression tests across 20 files**, full lint and TypeScript checks, **40 database migrations**, successful production build (75/75 prerender generation steps), isolated demo login and CPQ validation. Eighteen local browser observations across six pages and three widths produced LCP 120–440 ms with zero recorded runtime/resource issues. The final targeted regression passed 115/115 tests. Three repeated production-mode product-detail visits per width measured CLS 0 at 390/768px and 0.006765 at 1440px (9/9 below 0.1); see [Benchmarks](docs/BENCHMARKS.md).

These are controlled local laboratory results, not public network measurements, customer traffic, an uptime guarantee or a GitHub CI run. The security and owner approval gates are separate from the engineering candidate.

## Quick start (authorized source checkout)

Prerequisites: Node.js 26.x, npm, Docker Desktop or Docker Engine, and a local Chrome/Edge for optional browser verification. From the source directory:

```sh
npm ci
docker pull postgres:17-bookworm
node --require tsx/cjs scripts/demo-local.mjs
```

Visit `http://127.0.0.1:3010/products` or `/admin/login`. The launcher creates an invocation-owned PostgreSQL instance, applies migrations and seeds five synthetic products and temporary requester/reviewer accounts. Credentials are printed locally. Ctrl+C stops the demo and cleans up its owned resources. It does not read the existing business database or send external email. Do not publish the temporary credentials. No Redis service is required.

## Repository structure

```text
app/             Storefront, admin, API routes
components/      UI, localization, product and admin components
lib/             Domain rules, permissions, pricing and scheduling
prisma/          Schema, migrations and isolated demo seed
scripts/         Local demo, verification and release checks
tests/           Unit, integration and browser regression tests
docs/            Architecture, benchmarks and deployment guidance
public/demo-assets/  Synthetic visuals and evaluation screenshots
.github/workflows/   CI configuration
```

## Commercial evaluation and private deployment

Original project code is available only under the [Commercial Evaluation License](LICENSE). Non-commercial personal evaluation and interview review are permitted under its terms; commercial deployment, resale and hosted services require separate written permission. Third-party dependencies retain their respective licenses. Contact: `lu1mingming@163.com`.

The local candidate is not yet a publicly deployed service. No live demo URL, video, commercial customer result, certification or green remote CI badge is asserted. The copyright holder has approved public access to the full project source and deployment documentation. This is a source-available project, not an OSI-approved open-source project. Commercial use requires separate written authorization.

## V2 Transaction Workflow

| CPQ configuration and pricing | Approved quotation |
| --- | --- |
| ![CPQ configuration and pricing](./docs/showcase/14-cpq.png) | ![Approved quotation](./docs/showcase/17-approved-quotation.png) |

| Customer quotation | Delivered order |
| --- | --- |
| ![Customer quotation](./docs/showcase/09-customer-quotation.png) | ![Delivered order](./docs/showcase/18-order-delivered.png) |

| Business analytics | Scheduler operations |
| --- | --- |
| ![Business analytics](./docs/showcase/11-analytics.png) | ![Scheduler operations](./docs/showcase/15-scheduler.png) |

[View all 18 live application captures](./docs/SHOWCASE.md)
