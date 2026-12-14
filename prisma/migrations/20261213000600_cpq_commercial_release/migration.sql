BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE cpq_quotation_drafts ADD COLUMN "commercialOverride" jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE cpq_quotation_drafts ADD CONSTRAINT cpq_override_object CHECK (jsonb_typeof("commercialOverride")='object');
-- Revision is inserted in DRAFT, then READY is committed in the same transaction.
CREATE OR REPLACE FUNCTION cpq_draft_revision_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM quotations q JOIN inquiry_items i ON i."inquiryId"=q."inquiryId" JOIN cpq_inquiry_configurations c ON c."inquiryItemId"=i.id WHERE q.id=NEW."quotationId") THEN
   IF NOT EXISTS (SELECT 1 FROM quotations q JOIN cpq_quotation_drafts d ON d."quotationId"=q.id WHERE q.id=NEW."quotationId" AND q.status='DRAFT'
       AND NEW.snapshot->'cpqCommercial'->>'editToken'=d."editToken"::text AND NEW.snapshot->>'version'=NEW.version::text
       AND NEW.snapshot->>'currency'=q.currency AND NEW.snapshot->'cpqCommercial'->>'schemaVersion'='1'
       AND jsonb_typeof(NEW.snapshot->'lines')='array' AND jsonb_array_length(NEW.snapshot->'lines') BETWEEN 1 AND 12)
   THEN RAISE EXCEPTION 'Configured revision requires frozen commercial evidence' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION cpq_draft_ready_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status <> 'DRAFT' AND EXISTS (SELECT 1 FROM inquiry_items i JOIN cpq_inquiry_configurations c ON c."inquiryItemId"=i.id WHERE i."inquiryId"=NEW."inquiryId") THEN
   IF NOT EXISTS (SELECT 1 FROM cpq_quotation_drafts d JOIN quotation_revisions r ON r."quotationId"=d."quotationId" WHERE d."quotationId"=NEW.id
      AND r.version=(SELECT max(v.version) FROM quotation_revisions v WHERE v."quotationId"=NEW.id)
      AND r.snapshot->'cpqCommercial'->>'editToken'=d."editToken"::text)
   THEN RAISE EXCEPTION 'Configured READY requires frozen current revision' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END;
$$;
-- Protect only configured revisions. Legacy revision fixtures and behavior remain compatible.
CREATE FUNCTION cpq_commercial_revision_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.snapshot ? 'cpqCommercial' THEN RAISE EXCEPTION 'Configured revision is immutable' USING ERRCODE='23514'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER cpq_commercial_revision_no_edit BEFORE UPDATE OR DELETE ON quotation_revisions FOR EACH ROW EXECUTE FUNCTION cpq_commercial_revision_immutable();
COMMIT;
