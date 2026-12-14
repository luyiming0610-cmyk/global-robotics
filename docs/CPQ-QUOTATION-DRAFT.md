# P23.6A — Configured RFQ to transactional quotation draft

## Scope and checkpoint

- Baseline: `7af7ff1beb418c6521e33ee355d182b0ba79b1b8` on `feat/v2-core-engineering` (P23.4–5, 308 passing regression tests, 38 migrations).
- Implements the RFQ/CRM to internal configured quotation **draft** slice of P23.6. It does not implement or claim formal CPQ revision approval, buyer delivery, PDF, order conversion, or the P23.7 production release gate. The remaining version/approval/customer/order/analytics readers must be upgraded together. This is an explicit intermediate safety gate, not a completed P23 release.
- Ordinary non-configured inquiries retain the original quotation editor and business workflow. Existing configured legacy drafts are not silently replaced. A database with previously reviewed configured quotations requires a specific migration review instead of automatic conversion.

## Actual implementation

| File | Responsibility |
|---|---|
| `lib/cpq-quotation-contract.ts` | `readFrozenConfiguration`, `parseConfiguredDraft`, `checkedAmount`, `manualAmount`, `quoteAmounts`, `assertQuoteValidity`; strict field allowlists, exact integer cents, explicit half-open validity |
| `lib/cpq-server.ts` | `createInquiryPricingSnapshotInTransaction`; existing independent API delegates to it, preserving old scope and hash; optional shared database calculation timestamp |
| `lib/cpq-quotation-draft.ts` | `saveConfiguredQuotationDraft`, `boundDraftAmount`, `hasConfiguredInquiry`; scoped transaction, locked RFQ rows, price calculation, quote/line/binding/audit writes, optimistic edit token |
| `app/admin/inquiries/[id]/quote/cpq-actions.ts` | Authenticated form action; validated inputs; bounded ordinary line prices; safe notices; revalidation |
| `components/admin/CpqQuotationDraft.tsx` | Internal configured draft workspace, read-only submitted selection/quantity, manual ordinary line prices, separate merchandise/shipping/tax/total |
| `app/admin/inquiries/[id]/quote/page.tsx` | Scoped query and validated stored draft presentation; existing editor for ordinary RFQs |
| `app/admin/inquiries/[id]/quote/actions.ts` | Reject old manual editor mutation of configured inquiries |
| `app/admin/inquiries/[id]/quote/review-actions.ts`, `review/page.tsx` | Prevent old READY flow and misleading merchandise-only review/print for configured inquiries |
| `prisma/schema.prisma`, `prisma/migrations/20261213000500_cpq_quotation_draft/migration.sql` | Two additive binding tables, context checks, draft edit protection, temporary formal publication gates |
| `tests/cpq-quotation-draft.test.mjs` | 34 pure contract cases: exact fees, mixed lines, overflow, tampering, input scope and validity |
| `scripts/test-cpq-foundation-integration.mjs` | Real isolated 38→39 upgrade, pre-upgrade restore, historical fingerprints, actual server draft, cross-scope/forgery/concurrency/rollback/fee tests |
| `tests/product-browser.mjs` | Existing full legacy and CPQ authoring flow plus configured RFQ→staff draft persistence, review gate, guest denial |

## Decisions and invariants

1. `assertSalesAccess` is repeated in the owning transaction. Acquire the existing shared advisory lock before inquiry/item locks, use one database timestamp for every configured line, and derive customer/product/quantity/configuration from persisted RFQ records. No request can supply a customer ID, selected price book, CPQ price, quantity, or pricing snapshot ID.
2. Every RFQ item appears exactly once. Mixed configured/ordinary RFQ supported; ordinary lines accept only a manual positive two-decimal unit price or blank/pending, with no invented fees. No arbitrary extra rows or quantity changes in this intermediate configured workspace. All configured items must share a single currency; no implicit FX. This is a deliberate conservative business rule.
3. Configured total = net unit price × quantity + per-line policy shipping + tax. Shipping and tax apply only as configured by that line's price policy, not again at the quote level. BigInt cents preserve exactness. Missing ordinary price makes the overall total pending, never zero. Example from original engine: 269.10 + 8.00 + 27.71 = 304.81 USD.
4. Existing price book, customer agreement and active definition resolution remains server-side. A retired/changed definition cannot be silently substituted. Saving recalculates using current effective prices. Old immutable pricing snapshots remain stored; editable lines/bindings are atomically replaced. Each save rotates a random UUID edit token; stale/concurrent saves are rejected.
5. The validity date is inclusive UTC in the legacy system. If entered, the next UTC midnight must be <= each exclusive price expiry. A blank date is permitted only for a draft; it is not approval-ready. No formal quote issue is allowed by this batch.
6. Read projection verifies the pricing snapshot content hash, company, inquiry item, currency, quantity and amounts. No private agreement ID, discount or internal pricing payload reaches the configured draft component. The page shows saved calculation, not a promise of current price.
7. Migration adds `cpq_quotation_drafts` (one edit token per quote) and `cpq_quotation_draft_lines` (one snapshot per configured draft line). Existing rows are not rewritten. FK/trigger guards reject cross-context bindings and in-place bound line changes. Temporary DB and action guards refuse configured READY/revision creation until downstream amount/approval contract is implemented. No old business data is deleted. The migration's lock timeout is 5 seconds; its precondition and trigger installation take write-conflicting table locks. Apply to a real database only with backup, review, downtime/lock plan and explicit approval.

## Validation and remaining work

Before delivery, pure contract modules compiled with TypeScript strict mode and all 101 CPQ pure tests (48+19+34) passed using Node 22 with a CommonJS TypeScript transpile hook. JS/TS/TSX syntax and JSX-in-try AST checks passed. The actual draft service and actual pricing/hash functions also passed a synthetic in-memory transaction-adapter probe (scope, mixed fees, bound read, injected audit rollback orchestration and stale edit token). This is not PostgreSQL concurrency or rollback evidence. Reconstructed 72/73 exact original source/instruction hashes; the remaining P1 original hash is retained from the prior successful installer because its snapshot was redacted. Windows CRLF Git working-tree and staged diff checks passed for all 15 files; simulated clean/dirty preflight passed. The user's real Prisma, ESLint, DB, Chromium and Next.js build are required and not represented as passed before the installer succeeds. The installer runs every original regression plus the added contract tests (expected 342 tests across 18 files); P1 uses its validated portless origin. Only the disposable fixture is migrated. No existing database migration, Git push, deployment, external send, or formal quote release.

P23.6B must freeze the versioned amounts and configuration alongside revision references, integrate the approval/reopen/link lifecycle, customer preview/PDF, order snapshot and analytics, and remove the temporary guards only after those readers and writers agree. Then P23.7 executes full isolated production HTTPS, security, concurrency and business-chain validation. Keep P25.0 full frontend redesign and release acceptance as already recorded.
