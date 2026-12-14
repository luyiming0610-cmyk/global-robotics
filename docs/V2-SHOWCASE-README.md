# Historical showcase draft (superseded)

The copyright holder chose full public source visibility under the [Commercial Evaluation License](../LICENSE), not a separate showcase repository. See the current [English README](../README.md), [简体中文 README](../README.zh-CN.md) and [Benchmarks](BENCHMARKS.md) for current verified results, commercial contact and local demonstration instructions. This draft is retained for development history.

# ForgeCPQ — Global Robotics flagship demo

End-to-end B2B industrial commerce and rule-based Configure, Price & Quote (CPQ).

Industrial equipment purchasing often involves incompatible options, spreadsheet pricing, repeated revisions and disconnected RFQ-to-order workflows. This project unifies product selection, rule validation, quantity-based indicative pricing, RFQ, independent approval, frozen buyer quotation, PDF and sales-order processing.

## Demonstrated capabilities
- Product catalog and technical selection; mandatory options, dependencies and exclusions.
- Exact integer-cent arithmetic, server-derived customer pricing and immutable pricing snapshots with SHA-256 hashes.
- Versioned quotation and independently approved buyer delivery; previous unaccepted links revoked on reopening. Audited manual commercial override and whole-quote freight/tax.
- Order and analytics pipeline; bounded task scheduler, mail outbox, backup/restore and Docker packaging.

## Verified local engineering baseline
P24: PostgreSQL 17 and one production-mode Docker web container; synthetic 1,001 products, 1,000 RFQs, 500 orders. Each scenario: 12 samples. Not an external hosting, scale or availability certification.

| Operation | P95, concurrency 1 | P95, concurrency 4 | SQL sample |
|---|---:|---:|---:|
| Catalog page | 14.3 ms | 50.1 ms | 1.417 ms |
| Catalog search | 8.8 ms | 17.7 ms | 1.380 ms |
| CPQ definition | 12.4 ms | 68.6 ms | 0.015 ms |
| Public CPQ price | 23.6 ms | 43.7 ms | Not measured |
| Analytics (500 orders) | 47.9 ms | Not measured | Inquiry-period query only: 0.315 ms |

P23 local full regression: 355/355. P25 pre-polish targeted suite: 115/115. Final release results must be inserted after actual verification. No public deployment or live demo URL yet. Demo product records and original illustrative renders are not real manufacturer specifications.

## Commercial deployment
Private deployment and integration discussions are welcome. Contact details, demo links and licensing terms will be published only when the owner confirms them. No permission to commercialize the private implementation is granted by this draft.

## Local isolated demo
With the existing project dependencies, Docker Desktop and the locally available `postgres:17-bookworm` image, run `node --require tsx/cjs scripts/demo-local.mjs`. It creates a separate disposable PostgreSQL database, applies the 40 migrations, seeds five illustrative products and an example configuration, prints temporary local requester/reviewer credentials, and opens the demo on `http://127.0.0.1:3010/products`. Ctrl+C removes the owned demo resources; no existing `.env` or business database is used. This launcher must pass local acceptance before it is advertised in a public README.
