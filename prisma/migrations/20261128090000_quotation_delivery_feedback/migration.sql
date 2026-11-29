ALTER TABLE quotation_customer_links
  ADD COLUMN "deliveredAt" timestamptz(3),
  ADD COLUMN "viewedAt" timestamptz(3),
  ADD COLUMN "confirmationHash" char(64),
  ADD COLUMN decision text,
  ADD COLUMN "decidedAt" timestamptz(3),
  ADD COLUMN reason text,
  ADD CONSTRAINT quotation_decision_check CHECK (
    (decision IS NULL AND "decidedAt" IS NULL AND reason IS NULL)
    OR (decision IS NOT NULL AND decision IN ('ACCEPTED','DECLINED') AND "decidedAt" IS NOT NULL
        AND (decision = 'DECLINED' OR reason IS NULL))
  );
CREATE TABLE quotation_delivery_events (
  id serial PRIMARY KEY,
  "revisionId" uuid NOT NULL REFERENCES quotation_customer_links ("revisionId") ON UPDATE CASCADE ON DELETE RESTRICT,
  action text NOT NULL, "actorId" text, detail text,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX "quotation_delivery_events_revisionId_id_idx" ON quotation_delivery_events ("revisionId", id);
