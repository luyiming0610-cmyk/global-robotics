# Business Workflow

[Back to project overview](../README.md)

## 1. Product discovery and RFQ

A customer searches the catalog, reviews technical information,
compares products and submits project requirements.
The RFQ workflow validates inputs and associates inquiry items with
customer and contact records. Submission keys protect against duplicate
creation caused by repeated requests.

## 2. Quotation preparation

Sales staff prepare commercial terms and pricing.
Drafts can contain unfinished information. Review validates the
required information before creating a reviewed version snapshot.

## 3. Independent approval

A requester submits a reviewed quotation version.
A separate authorized reviewer checks the submitted version and records
an approval or rejection. The approval and reviewed version are
preserved independently of the editable draft.

## 4. Customer delivery

An approved version can be delivered through a protected customer link.
The customer can view the quotation, download a PDF and submit a
decision using a separate confirmation code.
A consumed confirmation code cannot overwrite an existing decision.

## 5. Order fulfillment

An eligible accepted quotation can become a confirmed sales order
referencing the approved version.

```mermaid
stateDiagram-v2
    [*] --> CONFIRMED
    CONFIRMED --> SHIPPED
    CONFIRMED --> CANCELLED
    SHIPPED --> DELIVERED
    DELIVERED --> [*]
    CANCELLED --> [*]
```

## 6. Business intelligence

The analytics workspace aggregates business records by time period,
market and product. Historical daily counts feed the forecasting
engine. Marketing attribution provides additional conversion context.
[View application screenshots](SHOWCASE.md).
