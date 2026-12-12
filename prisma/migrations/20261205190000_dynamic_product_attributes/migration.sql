CREATE TABLE "product_attribute_definitions" (
 "id" UUID NOT NULL PRIMARY KEY, "category" VARCHAR(80) NOT NULL, "key" VARCHAR(40) NOT NULL,
 "label" VARCHAR(100) NOT NULL, "kind" VARCHAR(8) NOT NULL, "standardUnit" VARCHAR(12) NOT NULL DEFAULT '',
 "allowedUnits" JSONB NOT NULL, "options" JSONB NOT NULL, "required" BOOLEAN NOT NULL DEFAULT false, "filterable" BOOLEAN NOT NULL DEFAULT false,
 CONSTRAINT "product_attribute_definitions_kind_check" CHECK ("kind" IN ('NUMBER','TEXT','ENUM','BOOLEAN')),
 CONSTRAINT "product_attribute_definitions_category_key_key" UNIQUE ("category", "key")
);
CREATE INDEX "product_attribute_definitions_category_filterable_idx" ON "product_attribute_definitions"("category", "filterable");
CREATE TABLE "product_attribute_values" (
 "productId" UUID NOT NULL, "attributeId" UUID NOT NULL, "numberValue" DECIMAL(20,6), "textValue" VARCHAR(200), "boolValue" BOOLEAN,
 CONSTRAINT "product_attribute_values_pkey" PRIMARY KEY ("productId", "attributeId"),
 CONSTRAINT "product_attribute_values_value_check" CHECK (num_nonnulls("numberValue","textValue","boolValue")=1),
 CONSTRAINT "product_attribute_values_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 CONSTRAINT "product_attribute_values_attributeId_fkey" FOREIGN KEY ("attributeId") REFERENCES "product_attribute_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "product_attribute_values_attributeId_numberValue_idx" ON "product_attribute_values"("attributeId", "numberValue");
CREATE INDEX "product_attribute_values_attributeId_textValue_idx" ON "product_attribute_values"("attributeId", "textValue");
CREATE INDEX "product_attribute_values_attributeId_boolValue_idx" ON "product_attribute_values"("attributeId", "boolValue");