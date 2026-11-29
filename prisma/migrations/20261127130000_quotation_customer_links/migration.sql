CREATE TABLE "quotation_customer_links" (
  "revisionId" UUID PRIMARY KEY REFERENCES "quotation_revisions" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "tokenHash" CHAR(64) NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "revokedAt" TIMESTAMPTZ(3)
);

CREATE UNIQUE INDEX "quotation_customer_links_tokenHash_key" ON "quotation_customer_links" ("tokenHash");
