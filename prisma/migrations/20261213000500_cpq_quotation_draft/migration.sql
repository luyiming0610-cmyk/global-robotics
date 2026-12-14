BEGIN;
SET LOCAL lock_timeout = '5s';
-- Serialize the legacy-state check with the installation of the publication gates.
LOCK TABLE quotations, quotation_revisions, inquiry_items, cpq_inquiry_configurations IN SHARE ROW EXCLUSIVE MODE;
-- Abort rather than invalidate a previously reviewed configured quotation.
-- Old ordinary quotes, revisions, approvals and orders are untouched.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM quotations q JOIN inquiry_items i ON i."inquiryId"=q."inquiryId"
    JOIN cpq_inquiry_configurations c ON c."inquiryItemId"=i.id
    WHERE q.status<>'DRAFT' OR EXISTS (SELECT 1 FROM quotation_revisions r WHERE r."quotationId"=q.id))
  THEN RAISE EXCEPTION 'Existing reviewed configured quotations require manual migration review' USING ERRCODE='23514'; END IF;
END $$;
-- Additive only. Existing quotation lines, revisions and orders are untouched.
CREATE TABLE cpq_quotation_drafts (
  "quotationId" uuid PRIMARY KEY REFERENCES quotations(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  "editToken" uuid NOT NULL CONSTRAINT "cpq_quotation_drafts_editToken_key" UNIQUE,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE cpq_quotation_draft_lines (
  "quotationLineId" uuid PRIMARY KEY REFERENCES quotation_lines(id) ON DELETE CASCADE ON UPDATE RESTRICT,
  "pricingSnapshotId" uuid NOT NULL CONSTRAINT "cpq_quotation_draft_lines_pricingSnapshotId_key" UNIQUE REFERENCES cpq_pricing_snapshots(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE FUNCTION cpq_draft_header_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM quotations q JOIN inquiry_items i ON i."inquiryId"=q."inquiryId"
    JOIN cpq_inquiry_configurations c ON c."inquiryItemId"=i.id WHERE q.id=NEW."quotationId" AND q.status='DRAFT')
  THEN RAISE EXCEPTION 'Configured draft requires a configured inquiry' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER cpq_draft_header_context BEFORE INSERT OR UPDATE ON cpq_quotation_drafts FOR EACH ROW EXECUTE FUNCTION cpq_draft_header_guard();
-- The binding cannot be transplanted across inquiry, customer, product,
-- configuration, currency or quantity. The price snapshot itself is immutable.
CREATE FUNCTION cpq_draft_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM quotation_lines l
    JOIN quotations q ON q.id=l."quotationId"
    JOIN cpq_quotation_drafts d ON d."quotationId"=q.id
    JOIN inquiries i ON i.id=q."inquiryId"
    JOIN inquiry_items ii ON ii.id=l."inquiryItemId" AND ii."inquiryId"=i.id
    JOIN cpq_inquiry_configurations c ON c."inquiryItemId"=ii.id
    JOIN cpq_pricing_snapshots s ON s.id=NEW."pricingSnapshotId"
    WHERE l.id=NEW."quotationLineId" AND q.status='DRAFT'
      AND s."inquiryItemId"=ii.id AND s."companyId"=i."companyId"
      AND s."productId"=ii."productId" AND s."configurationId"=c."configurationId"
      AND s.quantity=l.quantity AND l.quantity=ii.quantity AND c.quantity=ii.quantity
      AND s.currency=q.currency AND s.currency=(c.payload->>'currency')
      AND (s.payload->>'configurationVersion')=(c.payload->>'version')
      AND COALESCE((SELECT jsonb_agg(jsonb_build_object('key',x->'key','units',x->'units','label',x->'label','groupKey',x->'groupKey') ORDER BY x->>'key') FROM jsonb_array_elements(s.payload->'selectedOptions') AS x),'[]'::jsonb)
        = COALESCE((SELECT jsonb_agg(jsonb_build_object('key',x->'key','units',x->'units','label',x->'label','groupKey',x->'groupKey') ORDER BY x->>'key') FROM jsonb_array_elements(c.payload->'selections') AS x),'[]'::jsonb)
      AND l."unitPrice"=(s.payload->>'netUnitPrice')::numeric
  ) THEN RAISE EXCEPTION 'Invalid CPQ quotation draft binding' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER cpq_draft_line_context BEFORE INSERT OR UPDATE ON cpq_quotation_draft_lines FOR EACH ROW EXECUTE FUNCTION cpq_draft_line_guard();
CREATE FUNCTION cpq_bound_line_edit_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM cpq_quotation_draft_lines b WHERE b."quotationLineId"=OLD.id)
  THEN RAISE EXCEPTION 'Reprice a bound line in the owning draft transaction' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER cpq_bound_line_no_edit BEFORE UPDATE ON quotation_lines FOR EACH ROW EXECUTE FUNCTION cpq_bound_line_edit_guard();
-- Until the version/approval/financial-output contract is installed, fail closed
-- even if a caller bypasses the Server Action. Ordinary RFQs are not affected.
CREATE FUNCTION cpq_draft_ready_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'DRAFT' AND EXISTS (
    SELECT 1 FROM inquiry_items i JOIN cpq_inquiry_configurations c ON c."inquiryItemId"=i.id
    WHERE i."inquiryId"=NEW."inquiryId"
  ) THEN RAISE EXCEPTION 'Configured quotation requires the versioned commercial workflow' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER cpq_draft_ready_only BEFORE INSERT OR UPDATE OF status,"inquiryId" ON quotations FOR EACH ROW EXECUTE FUNCTION cpq_draft_ready_guard();
CREATE FUNCTION cpq_draft_revision_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM quotations q JOIN inquiry_items i ON i."inquiryId"=q."inquiryId"
    JOIN cpq_inquiry_configurations c ON c."inquiryItemId"=i.id WHERE q.id=NEW."quotationId")
  THEN RAISE EXCEPTION 'Configured quotation revision publishing is not enabled' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER cpq_draft_revision_only BEFORE INSERT ON quotation_revisions FOR EACH ROW EXECUTE FUNCTION cpq_draft_revision_guard();
COMMIT;
