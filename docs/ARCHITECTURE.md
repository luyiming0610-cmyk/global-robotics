# Architecture

Global Robotics is an integrated Next.js App Router application with PostgreSQL and Prisma. The application has a public catalogue and technical selection workflow, a CPQ configurator, RFQ submission, a protected sales and administration workspace, and background workers. No Redis dependency is required for this implementation.

```mermaid
flowchart LR
  Buyer[Buyer / catalog] --> Config[Rule-validated CPQ]
  Config --> RFQ[Idempotent RFQ]
  RFQ --> Draft[Server-priced quotation draft]
  Draft --> Ready[Versioned frozen quotation]
  Ready --> Approve[Independent approval]
  Approve --> Link[Tokenized buyer quotation / PDF]
  Link --> Order[Accepted sales order]
  Order --> Fulfill[Fulfillment]
  RFQ --> PG[(PostgreSQL)]
  Ready --> PG
  Order --> PG
  PG --> Jobs[Leased scheduler / outbox]
  PG --> Analytics[Scoped analytics]
```

- **Catalog and CPQ:** `app/(site)/products`, `app/api/cpq`, `lib/cpq-configuration.ts`, `lib/cpq-pricing.ts`. Public responses expose only published records and approved public pricing. Rules validate required groups, dependencies, exclusions and quantity; exact integer-cent arithmetic avoids floating point price drift.
- **Commercial quotation:** `lib/cpq-commercial.ts`, `lib/cpq-quotation-draft.ts`, `lib/cpq-quotation-contract.ts`. Quotation readiness freezes the calculated snapshot and hash; price-book edits do not alter earlier approved revisions. Manual price changes require an audited reason and independent approval. The hash provides integrity evidence, not a digital signature or standalone security guarantee.
- **Access and delivery:** `lib/quotation-delivery.ts`, `lib/quotation-review.ts`, `lib/company-scope.ts`, `lib/sales-access.ts`. Requester/reviewer separation, scoped access, revocable buyer tokens, atomic order conversion, and event-based notification processing.
- **Operations:** scheduler repository/runtime use database leases and fencing; workers and outbox recover bounded failures. `prisma/migrations` contains 40 migrations. `lib/analytics.ts` and related modules aggregate scoped business records.
- **UI:** English-first and Simplified Chinese controls, responsive catalog and CPQ, separate admin layout. Product content is not automatically translated. Demo images and product specs are illustrative only.

Tests run with disposable databases and synthetic records. Real supplier data, production credentials, domain, HTTPS, email delivery and operational monitoring are external deployment requirements.
