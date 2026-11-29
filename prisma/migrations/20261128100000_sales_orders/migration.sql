CREATE TYPE "OrderStatus" AS ENUM ('CONFIRMED','SHIPPED','DELIVERED','CANCELLED');

CREATE TABLE sales_orders (
  id serial PRIMARY KEY,
  "quotationId" uuid NOT NULL UNIQUE,
  version integer NOT NULL,
  "purchaseReference" varchar(120) NOT NULL CHECK (btrim("purchaseReference") <> ''),
  status "OrderStatus" NOT NULL DEFAULT 'CONFIRMED',
  "shipmentReference" varchar(120),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "shippedAt" timestamptz(3),
  "deliveredAt" timestamptz(3),
  FOREIGN KEY ("quotationId", version) REFERENCES quotation_revisions ("quotationId", version)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CHECK ((status IN ('SHIPPED','DELIVERED')) = ("shippedAt" IS NOT NULL)),
  CHECK ((status = 'DELIVERED') = ("deliveredAt" IS NOT NULL)),
  CHECK (("shippedAt" IS NULL) = ("shipmentReference" IS NULL)),
  CHECK ("shipmentReference" IS NULL OR btrim("shipmentReference") <> '')
);
