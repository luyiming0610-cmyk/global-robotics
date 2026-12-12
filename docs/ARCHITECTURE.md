# System Architecture

[Back to project overview](../README.md)

## Architectural approach

Global Robotics uses an integrated Next.js full-stack architecture
rather than independent microservices. Public pages, administrative
interfaces, HTTP APIs and Server Actions share a relational data model.
PostgreSQL provides durable business state. Prisma supplies typed
database access. Dedicated workers and an operations scheduler handle
background processing and maintenance.

## Repository organization

| Path | Responsibility |
| --- | --- |
| app/(site) | Public storefront and customer inquiry experience |
| app/admin | Administration, CRM, sales and analytics |
| app/api | HTTP APIs, authentication and operational endpoints |
| app/quotation | Protected buyer quotation and feedback |
| components | Reusable application interfaces |
| lib | Business rules, access checks and reporting |
| prisma | Schema and database migration history |
| scripts | Workers, maintenance, backup and recovery |
| deploy | Container deployment and operational configuration |
| tests | Automated regression and production acceptance |

## Core relational data model

```mermaid
erDiagram
    COMPANY ||--o{ CONTACT : contains
    COMPANY ||--o{ INQUIRY : submits
    CONTACT ||--o{ INQUIRY : represents
    INQUIRY ||--o{ INQUIRY_ITEM : contains
    PRODUCT o|--o{ INQUIRY_ITEM : referenced_by
    INQUIRY ||--o| QUOTATION : produces
    QUOTATION ||--o{ QUOTATION_LINE : contains
    QUOTATION ||--o{ QUOTATION_REVISION : versions
    QUOTATION_REVISION ||--o| QUOTATION_APPROVAL : reviewed_by
    QUOTATION_REVISION ||--o| QUOTATION_CUSTOMER_LINK : delivered_via
    QUOTATION_REVISION ||--o| SALES_ORDER : fulfills
    INQUIRY ||--o{ INQUIRY_FOLLOW_UP : tracks
```

The diagram is a simplified view of the principal business entities,
not a complete representation of every database table or constraint.

## Deployment boundaries

Caddy terminates HTTPS. Application services access PostgreSQL through
the deployment network. Private product media is served through
application-controlled routes.
The attribution worker and scheduler operate separately from the
public request lifecycle. Backup and restore operations use dedicated
database access and protected archive storage.
See [production deployment](../deploy/PRODUCTION.md).
