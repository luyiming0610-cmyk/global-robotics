BEGIN;
CREATE TABLE cpq_admin_audits (
  id uuid PRIMARY KEY,
  "actorId" text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  entity varchar(24) NOT NULL CHECK(entity IN ('configuration','book','agreement')),
  "entityId" uuid NOT NULL,
  operation varchar(40) NOT NULL,
  "beforeJson" jsonb NOT NULL,
  "afterJson" jsonb NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (jsonb_typeof("beforeJson")='object' AND jsonb_typeof("afterJson")='object'),
  CHECK (octet_length("beforeJson"::text)<=262144 AND octet_length("afterJson"::text)<=262144)
);
CREATE INDEX cpq_admin_audits_createdAt_idx ON cpq_admin_audits ("createdAt" DESC);
CREATE INDEX cpq_admin_audits_actorId_idx ON cpq_admin_audits ("actorId");
CREATE TABLE cpq_inquiry_configurations (
  "inquiryItemId" uuid PRIMARY KEY REFERENCES inquiry_items(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  "configurationId" uuid NOT NULL REFERENCES cpq_configurations(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 1000000),
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object' AND octet_length(payload::text)<=65536),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX cpq_inquiry_configurations_configurationId_idx ON cpq_inquiry_configurations ("configurationId");
CREATE FUNCTION cpq_management_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'CPQ history is immutable' USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER cpq_admin_audit_immutable BEFORE UPDATE OR DELETE ON cpq_admin_audits FOR EACH ROW EXECUTE FUNCTION cpq_management_immutable();
CREATE TRIGGER cpq_admin_audit_no_truncate BEFORE TRUNCATE ON cpq_admin_audits FOR EACH STATEMENT EXECUTE FUNCTION cpq_management_immutable();
CREATE TRIGGER cpq_inquiry_configuration_immutable BEFORE UPDATE OR DELETE ON cpq_inquiry_configurations FOR EACH ROW EXECUTE FUNCTION cpq_management_immutable();
CREATE TRIGGER cpq_inquiry_configuration_no_truncate BEFORE TRUNCATE ON cpq_inquiry_configurations FOR EACH STATEMENT EXECUTE FUNCTION cpq_management_immutable();
CREATE FUNCTION cpq_inquiry_configuration_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM inquiry_items i JOIN cpq_configurations c ON c."productId"=i."productId" WHERE i.id=NEW."inquiryItemId" AND i.quantity=NEW.quantity AND c.id=NEW."configurationId" AND c.status='ACTIVE') THEN
    RAISE EXCEPTION 'Invalid inquiry configuration context' USING ERRCODE='23514';
  END IF;
  IF NEW.payload->>'configurationId' IS DISTINCT FROM NEW."configurationId"::text OR NEW.payload->>'quantity' IS DISTINCT FROM NEW.quantity::text THEN
    RAISE EXCEPTION 'Invalid inquiry configuration payload' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER cpq_inquiry_configuration_context BEFORE INSERT ON cpq_inquiry_configurations FOR EACH ROW EXECUTE FUNCTION cpq_inquiry_configuration_guard();
COMMIT;
