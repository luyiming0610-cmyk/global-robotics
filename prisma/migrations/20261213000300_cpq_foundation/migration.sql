-- P23.1: additive CPQ foundation; no alteration of historical business rows.

BEGIN;

CREATE TABLE "cpq_configurations" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" VARCHAR(8) NOT NULL DEFAULT 'DRAFT',
    "minQuantity" INTEGER NOT NULL,
    "maxQuantity" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "cpq_configurations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "cpq_configurations_product_fk" FOREIGN KEY ("productId") REFERENCES "products" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "cpq_configurations_u1" UNIQUE ("productId", "version"),
    CONSTRAINT "cpq_configurations_check1" CHECK ("status" IN ('DRAFT','ACTIVE','RETIRED')),
    CONSTRAINT "cpq_configurations_check2" CHECK (version > 0),
    CONSTRAINT "cpq_configurations_check3" CHECK ("minQuantity" BETWEEN 1 AND 1000000 AND "maxQuantity" BETWEEN "minQuantity" AND 1000000)
);

CREATE INDEX "cpq_configurations_i1" ON "cpq_configurations" ("productId", "status");

CREATE TABLE "cpq_option_groups" (
    "configurationId" UUID NOT NULL,
    "key" VARCHAR(40) NOT NULL,
    "label" VARCHAR(100) NOT NULL,
    "minSelections" INTEGER NOT NULL,
    "maxSelections" INTEGER NOT NULL,
    CONSTRAINT "cpq_option_groups_pkey" PRIMARY KEY ("configurationId", "key"),
    CONSTRAINT "cpq_option_groups_configuration_fk" FOREIGN KEY ("configurationId") REFERENCES "cpq_configurations" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "cpq_option_groups_check1" CHECK ("key" ~ '^[a-z][a-z0-9-]{0,39}$'),
    CONSTRAINT "cpq_option_groups_check2" CHECK (length(trim(label)) > 0),
    CONSTRAINT "cpq_option_groups_check3" CHECK ("minSelections" BETWEEN 0 AND 30 AND "maxSelections" BETWEEN "minSelections" AND 30)
);

CREATE TABLE "cpq_options" (
    "configurationId" UUID NOT NULL,
    "key" VARCHAR(40) NOT NULL,
    "groupKey" VARCHAR(40) NOT NULL,
    "label" VARCHAR(100) NOT NULL,
    "minUnits" INTEGER NOT NULL,
    "maxUnits" INTEGER NOT NULL,
    CONSTRAINT "cpq_options_pkey" PRIMARY KEY ("configurationId", "key"),
    CONSTRAINT "cpq_options_configuration_fk" FOREIGN KEY ("configurationId") REFERENCES "cpq_configurations" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "cpq_options_group_fk" FOREIGN KEY ("configurationId", "groupKey") REFERENCES "cpq_option_groups" ("configurationId", "key") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "cpq_options_check1" CHECK ("key" ~ '^[a-z][a-z0-9-]{0,39}$'),
    CONSTRAINT "cpq_options_check2" CHECK (length(trim(label)) > 0),
    CONSTRAINT "cpq_options_check3" CHECK ("minUnits" BETWEEN 1 AND 1000 AND "maxUnits" BETWEEN "minUnits" AND 1000)
);

CREATE INDEX "cpq_options_i1" ON "cpq_options" ("configurationId", "groupKey");

CREATE TABLE "cpq_rules" (
    "id" UUID NOT NULL,
    "configurationId" UUID NOT NULL,
    "kind" VARCHAR(8) NOT NULL,
    "sourceKey" VARCHAR(40) NOT NULL,
    "targetKey" VARCHAR(40) NOT NULL,
    CONSTRAINT "cpq_rules_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "cpq_rules_configuration_fk" FOREIGN KEY ("configurationId") REFERENCES "cpq_configurations" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "cpq_rules_source_fk" FOREIGN KEY ("configurationId", "sourceKey") REFERENCES "cpq_options" ("configurationId", "key") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "cpq_rules_target_fk" FOREIGN KEY ("configurationId", "targetKey") REFERENCES "cpq_options" ("configurationId", "key") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "cpq_rules_u1" UNIQUE ("configurationId", "kind", "sourceKey", "targetKey"),
    CONSTRAINT "cpq_rules_check1" CHECK (kind IN ('REQUIRES','EXCLUDES')),
    CONSTRAINT "cpq_rules_check2" CHECK ("sourceKey" <> "targetKey"),
    CONSTRAINT "cpq_rules_check3" CHECK (kind <> 'EXCLUDES' OR "sourceKey" < "targetKey" COLLATE "C")
);

CREATE INDEX "cpq_rules_i1" ON "cpq_rules" ("configurationId", "targetKey");

CREATE TABLE "cpq_price_books" (
    "id" UUID NOT NULL,
    "configurationId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "status" VARCHAR(8) NOT NULL DEFAULT 'DRAFT',
    "isPublic" BOOLEAN NOT NULL DEFAULT FALSE,
    "basePrice" DECIMAL(14,2) NOT NULL,
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL,
    "effectiveUntil" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "cpq_price_books_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "cpq_price_books_configuration_fk" FOREIGN KEY ("configurationId") REFERENCES "cpq_configurations" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "cpq_price_books_u1" UNIQUE ("id", "configurationId"),
    CONSTRAINT "cpq_price_books_u2" UNIQUE ("configurationId", "currency", "version"),
    CONSTRAINT "cpq_price_books_check1" CHECK ("status" IN ('DRAFT','ACTIVE','RETIRED')),
    CONSTRAINT "cpq_price_books_check2" CHECK (version > 0),
    CONSTRAINT "cpq_price_books_check3" CHECK (currency IN ('USD','EUR','GBP','CNY')),
    CONSTRAINT "cpq_price_books_check4" CHECK ("basePrice" >= 0 AND "basePrice" <= 99999999.99 AND "basePrice" > 0),
    CONSTRAINT "cpq_price_books_check5" CHECK ("effectiveUntil" IS NULL OR "effectiveUntil" > "effectiveFrom")
);

CREATE INDEX "cpq_price_books_i1" ON "cpq_price_books" ("configurationId", "currency", "status", "effectiveFrom");

CREATE TABLE "cpq_option_prices" (
    "bookId" UUID NOT NULL,
    "configurationId" UUID NOT NULL,
    "optionKey" VARCHAR(40) NOT NULL,
    "unitPrice" DECIMAL(14,2) NOT NULL,
    CONSTRAINT "cpq_option_prices_pkey" PRIMARY KEY ("bookId", "optionKey"),
    CONSTRAINT "cpq_option_prices_book_fk" FOREIGN KEY ("bookId", "configurationId") REFERENCES "cpq_price_books" ("id", "configurationId") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "cpq_option_prices_option_fk" FOREIGN KEY ("configurationId", "optionKey") REFERENCES "cpq_options" ("configurationId", "key") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "cpq_option_prices_check1" CHECK ("unitPrice" >= 0 AND "unitPrice" <= 99999999.99)
);

CREATE INDEX "cpq_option_prices_i1" ON "cpq_option_prices" ("configurationId", "optionKey");

CREATE TABLE "cpq_tier_prices" (
    "bookId" UUID NOT NULL,
    "minQuantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(14,2) NOT NULL,
    CONSTRAINT "cpq_tier_prices_pkey" PRIMARY KEY ("bookId", "minQuantity"),
    CONSTRAINT "cpq_tier_prices_book_fk" FOREIGN KEY ("bookId") REFERENCES "cpq_price_books" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "cpq_tier_prices_check1" CHECK ("minQuantity" BETWEEN 2 AND 1000000),
    CONSTRAINT "cpq_tier_prices_check2" CHECK ("unitPrice" >= 0 AND "unitPrice" <= 99999999.99 AND "unitPrice" > 0)
);

CREATE TABLE "cpq_customer_agreements" (
    "id" UUID NOT NULL,
    "bookId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" VARCHAR(8) NOT NULL DEFAULT 'DRAFT',
    "basePrice" DECIMAL(14,2),
    "discountBps" INTEGER,
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL,
    "effectiveUntil" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "cpq_customer_agreements_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "cpq_customer_agreements_book_fk" FOREIGN KEY ("bookId") REFERENCES "cpq_price_books" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "cpq_customer_agreements_company_fk" FOREIGN KEY ("companyId") REFERENCES "companies" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "cpq_customer_agreements_u1" UNIQUE ("bookId", "companyId", "version"),
    CONSTRAINT "cpq_customer_agreements_check1" CHECK ("status" IN ('DRAFT','ACTIVE','RETIRED')),
    CONSTRAINT "cpq_customer_agreements_check2" CHECK (version > 0),
    CONSTRAINT "cpq_customer_agreements_check3" CHECK (("basePrice" IS NOT NULL OR "discountBps" IS NOT NULL)),
    CONSTRAINT "cpq_customer_agreements_check4" CHECK ("basePrice" >= 0 AND "basePrice" <= 99999999.99 AND "basePrice" > 0),
    CONSTRAINT "cpq_customer_agreements_check5" CHECK ("discountBps" BETWEEN 0 AND 10000),
    CONSTRAINT "cpq_customer_agreements_check6" CHECK ("effectiveUntil" IS NULL OR "effectiveUntil" > "effectiveFrom")
);

CREATE INDEX "cpq_customer_agreements_i1" ON "cpq_customer_agreements" ("bookId", "companyId", "status", "effectiveFrom");

CREATE INDEX "cpq_customer_agreements_i2" ON "cpq_customer_agreements" ("companyId");

CREATE TABLE "cpq_pricing_policies" (
    "bookId" UUID NOT NULL,
    "productDiscountBps" INTEGER NOT NULL,
    "taxBps" INTEGER NOT NULL,
    "shippingFlat" DECIMAL(14,2) NOT NULL,
    "shippingPerUnit" DECIMAL(14,2) NOT NULL,
    "shippingTaxable" BOOLEAN NOT NULL DEFAULT FALSE,
    CONSTRAINT "cpq_pricing_policies_pkey" PRIMARY KEY ("bookId"),
    CONSTRAINT "cpq_pricing_policies_book_fk" FOREIGN KEY ("bookId") REFERENCES "cpq_price_books" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "cpq_pricing_policies_check1" CHECK ("productDiscountBps" BETWEEN 0 AND 10000),
    CONSTRAINT "cpq_pricing_policies_check2" CHECK ("taxBps" BETWEEN 0 AND 10000),
    CONSTRAINT "cpq_pricing_policies_check3" CHECK ("shippingFlat" >= 0 AND "shippingFlat" <= 99999999.99),
    CONSTRAINT "cpq_pricing_policies_check4" CHECK ("shippingPerUnit" >= 0 AND "shippingPerUnit" <= 99999999.99)
);

CREATE TABLE "cpq_pricing_snapshots" (
    "id" UUID NOT NULL,
    "configurationId" UUID NOT NULL,
    "bookId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "inquiryItemId" UUID NOT NULL,
    "actorId" TEXT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "total" DECIMAL(24,2) NOT NULL,
    "payload" JSONB NOT NULL,
    "contentHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "cpq_pricing_snapshots_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "cpq_pricing_snapshots_configuration_fk" FOREIGN KEY ("configurationId") REFERENCES "cpq_configurations" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "cpq_pricing_snapshots_book_fk" FOREIGN KEY ("bookId") REFERENCES "cpq_price_books" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "cpq_pricing_snapshots_product_fk" FOREIGN KEY ("productId") REFERENCES "products" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "cpq_pricing_snapshots_company_fk" FOREIGN KEY ("companyId") REFERENCES "companies" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "cpq_pricing_snapshots_inquiryItem_fk" FOREIGN KEY ("inquiryItemId") REFERENCES "inquiry_items" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "cpq_pricing_snapshots_actor_fk" FOREIGN KEY ("actorId") REFERENCES "user" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "cpq_pricing_snapshots_check1" CHECK (currency IN ('USD','EUR','GBP','CNY')),
    CONSTRAINT "cpq_pricing_snapshots_check2" CHECK (quantity BETWEEN 1 AND 1000000),
    CONSTRAINT "cpq_pricing_snapshots_check3" CHECK (total > 0 AND total <= 500000000000000.00),
    CONSTRAINT "cpq_pricing_snapshots_check4" CHECK ("contentHash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "cpq_pricing_snapshots_check5" CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 65536)
);

CREATE INDEX "cpq_pricing_snapshots_i1" ON "cpq_pricing_snapshots" ("inquiryItemId", "createdAt");

CREATE INDEX "cpq_pricing_snapshots_i2" ON "cpq_pricing_snapshots" ("companyId", "createdAt");

CREATE INDEX "cpq_pricing_snapshots_i3" ON "cpq_pricing_snapshots" ("configurationId");

CREATE INDEX "cpq_pricing_snapshots_i4" ON "cpq_pricing_snapshots" ("bookId");

CREATE INDEX "cpq_pricing_snapshots_i5" ON "cpq_pricing_snapshots" ("productId");

CREATE INDEX "cpq_pricing_snapshots_i6" ON "cpq_pricing_snapshots" ("actorId");

-- A published configuration is unique per product; books and agreements may be
-- scheduled by currency and time. Overlapping effective entries fail closed in the engine.
CREATE UNIQUE INDEX cpq_one_active_configuration ON cpq_configurations ("productId") WHERE status='ACTIVE';
CREATE FUNCTION cpq_snapshot_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'CPQ snapshots are immutable' USING ERRCODE='23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM inquiry_items ii JOIN inquiries i ON i.id=ii."inquiryId"
    JOIN cpq_configurations c ON c.id=NEW."configurationId" AND c."productId"=ii."productId"
    JOIN cpq_price_books b ON b.id=NEW."bookId" AND b."configurationId"=c.id AND b.currency=NEW.currency
    WHERE ii.id=NEW."inquiryItemId" AND ii."productId"=NEW."productId" AND i.id::text=(NEW.payload->>'inquiryId')
      AND i."companyId"=NEW."companyId" AND ii.quantity=NEW.quantity
  ) THEN RAISE EXCEPTION 'CPQ snapshot context mismatch' USING ERRCODE='23514'; END IF;
  IF (NEW.payload->>'currency') IS DISTINCT FROM NEW.currency OR
     (NEW.payload->>'quantity') IS DISTINCT FROM NEW.quantity::text OR
     (NEW.payload->>'total') IS DISTINCT FROM NEW.total::text OR
     (NEW.payload->>'configurationId') IS DISTINCT FROM NEW."configurationId"::text OR
     (NEW.payload->>'bookId') IS DISTINCT FROM NEW."bookId"::text OR
     (NEW.payload->'product'->>'id') IS DISTINCT FROM NEW."productId"::text OR
     (NEW.payload->>'companyId') IS DISTINCT FROM NEW."companyId"::text OR
     (NEW.payload->>'inquiryItemId') IS DISTINCT FROM NEW."inquiryItemId"::text OR
     (NEW.payload->>'actorId') IS DISTINCT FROM NEW."actorId" THEN
    RAISE EXCEPTION 'CPQ snapshot payload mismatch' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER cpq_snapshot_row_guard BEFORE INSERT OR UPDATE OR DELETE ON cpq_pricing_snapshots FOR EACH ROW EXECUTE FUNCTION cpq_snapshot_guard();
CREATE TRIGGER cpq_snapshot_truncate_guard BEFORE TRUNCATE ON cpq_pricing_snapshots FOR EACH STATEMENT EXECUTE FUNCTION cpq_snapshot_guard();
COMMIT;
