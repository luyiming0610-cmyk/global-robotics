CREATE TABLE "product_metric_values" (
 "productId" UUID NOT NULL, "key" VARCHAR(24) NOT NULL, "value" DECIMAL(18,6) NOT NULL,
 CONSTRAINT "product_metric_values_pkey" PRIMARY KEY ("productId", "key"),
 CONSTRAINT "product_metric_values_key_check" CHECK ("key" IN ('payloadKg','reachMm','repeatabilityMm')),
 CONSTRAINT "product_metric_values_value_check" CHECK ("value" > 0 AND "value" <= 1000000),
 CONSTRAINT "product_metric_values_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "product_metric_values_key_value_idx" ON "product_metric_values"("key", "value");
CREATE TABLE "product_markets" (
 "productId" UUID NOT NULL, "country" CHAR(2) NOT NULL,
 CONSTRAINT "product_markets_pkey" PRIMARY KEY ("productId", "country"),
 CONSTRAINT "product_markets_country_check" CHECK ("country" ~ '^[A-Z]{2}$'),
 CONSTRAINT "product_markets_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "product_markets_country_productId_idx" ON "product_markets"("country", "productId");