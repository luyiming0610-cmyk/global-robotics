# Engineering Implementation

[Back to project overview](../README.md)

## Authentication and authorization

Better Auth manages authenticated sessions. Server-side permission
checks and customer-scope rules restrict business data access.
Administrative navigation alone is not the authorization boundary.
See `lib/auth.ts`, `lib/require-admin.ts`,
`lib/admin-permissions.ts` and `lib/company-scope.ts`.

## Transactional business operations

RFQ submission uses idempotency keys and payload checks.
Quotation approval, customer feedback and order operations preserve
relationships between business records.
Automated regression tests cover concurrent decisions and transaction
rollback, including failures during mail-event persistence.
See `app/api/inquiries`, `app/admin/inquiries` and `app/quotation`.

## Versioned quotation delivery

Quotation revisions contain reviewed commercial snapshots.
Approval is associated with a particular revision.
Buyer-facing rendering uses an allowlisted snapshot representation,
separating customer-facing content from internal notes.
See `lib/quotation-snapshot.ts` and `app/api/quotation/pdf`.

## Statistical forecasting

Source: `lib/forecast.ts` and `lib/analytics.ts`.
The forecasting engine builds daily RFQ and order-count series from
recorded business events. Up to 180 completed UTC days are considered.

### Forecasting pipeline

```mermaid
flowchart TD
    DB[(PostgreSQL)] --> A[Daily UTC aggregation]
    A --> B[Historical activity series]
    B --> C{Sufficient data}
    C -->|No| X[Insufficient data]
    C -->|Yes| N[Naive baseline]
    C -->|Yes| M[Moving average]
    C -->|Yes| S[Exponential smoothing]
    C -->|Yes| L[Linear regression]
    N --> V[Three-fold rolling backtest]
    M --> V
    S --> V
    L --> V
    V --> E[Compare MAE and RMSE]
    E --> G{MAE improves on baseline}
    G -->|Yes| H[Select best candidate]
    G -->|No| I[Retain naive baseline]
    H --> P[7 / 14 / 30-day forecast]
    I --> P
```

### Historical data requirements

The minimum series length is the greater of 60 days and
28 + forecast horizon + 14 days.
At least 10 observations must be non-zero.
Each candidate is evaluated across three rolling backtest folds,
with forecast origins separated by seven days.

### Forecast implementation

- [Statistical models](../lib/forecast.ts)
- [Analytics and historical aggregation](../lib/analytics.ts)

![Statistical forecast results](showcase/13-forecast.png)
Actual application output calculated from synthetic business records.

Candidate models:

| Model | Method |
| --- | --- |
| Naive Baseline | Repeat the last observed count |
| Moving Average | Average the most recent seven observations |
| Simple Exponential Smoothing | Recursive smoothing with alpha 0.3 |
| Linear Regression | Fit a linear trend and constrain predictions to non-negative values |

Three rolling backtest folds evaluate candidate predictions.

- MAE: mean absolute prediction error.
- RMSE: root mean squared prediction error.

Models are compared using MAE and RMSE. A candidate must improve MAE
over the naive baseline to replace it.
The application rejects insufficient historical samples rather than
manufacturing forecast values.
The showcase results are calculated from synthetic data and do not
establish forecasting accuracy for real commercial operations.

## AI application boundary

The public product assistant uses a separately configured LLM API.
It is distinct from the rules-based product selection engine and
statistical forecasting module.
The application is not a general autonomous AI agent platform.

## Operational reliability

The deployment includes liveness and readiness endpoints, worker
heartbeats, operational alerting and encrypted PostgreSQL backups.
Restore drills and migration rehearsals help verify recoverability.
Backup retention protects minimum recovery points. Encrypted archive
deletion is subject to explicit authorization and verified offsite copies.

## Verification evidence

The V1.0.0 regression suite completed 131 tests with no failures or
skips. The isolated HTTPS production candidate completed both the
accepted-order workflow and the buyer rejection/replay workflow.
The historical intermittent buyer-feedback HTTP 500 root cause was
not established. Later acceptance did not reproduce the failure.
No external security audit, live customer deployment or commercial
performance claim is made.

## Source Code Navigation

| Module | Source |
| --- | --- |
| Authentication | [lib/auth.ts](../lib/auth.ts) |
| Customer data scope | [lib/company-scope.ts](../lib/company-scope.ts) |
| RFQ API | [app/api/inquiries/route.ts](../app/api/inquiries/route.ts) |
| Buyer feedback | [app/quotation/actions.ts](../app/quotation/actions.ts) |
| Forecast models | [lib/forecast.ts](../lib/forecast.ts) |
| Analytics | [lib/analytics.ts](../lib/analytics.ts) |
| Backup implementation | [scripts/backup-postgres.mjs](../scripts/backup-postgres.mjs) |
| Restore drill | [scripts/restore-drill.mjs](../scripts/restore-drill.mjs) |
| Operations scheduler | [scripts/scheduler.mjs](../scripts/scheduler.mjs) |
| Production acceptance | [tests/production-business.mjs](../tests/production-business.mjs) |
| Relational schema | [prisma/schema.prisma](../prisma/schema.prisma) |
