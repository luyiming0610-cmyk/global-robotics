CREATE TABLE "traffic_visitors" (
 "visitorHash" CHAR(64) NOT NULL PRIMARY KEY,
 "revoked" BOOLEAN NOT NULL DEFAULT false,
 "updatedAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "traffic_visitors_updatedAt_idx" ON "traffic_visitors"("updatedAt");
CREATE TABLE "traffic_events" (
 "id" UUID NOT NULL PRIMARY KEY,
 "visitorHash" CHAR(64) NOT NULL,
 "sessionId" UUID NOT NULL,
 "kind" VARCHAR(32) NOT NULL,
 "path" VARCHAR(300) NOT NULL,
 "source" VARCHAR(80) NOT NULL,
 "medium" VARCHAR(80) NOT NULL,
 "campaign" VARCHAR(80) NOT NULL,
 "device" VARCHAR(16) NOT NULL,
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "traffic_events_kind_check" CHECK ("kind" IN ('page_view','product_view','search','compare','selection','rfq_list','rfq_start','rfq_submit')),
 CONSTRAINT "traffic_events_device_check" CHECK ("device" IN ('desktop','mobile','tablet','unknown'))
);
CREATE INDEX "traffic_events_createdAt_kind_idx" ON "traffic_events"("createdAt", "kind");
CREATE INDEX "traffic_events_visitorHash_createdAt_idx" ON "traffic_events"("visitorHash", "createdAt");
CREATE INDEX "traffic_events_sessionId_createdAt_idx" ON "traffic_events"("sessionId", "createdAt");

CREATE TABLE "marketing_keywords" (
 "id" UUID NOT NULL PRIMARY KEY,
 "keyword" VARCHAR(160) NOT NULL,
 "category" VARCHAR(80) NOT NULL,
 "market" VARCHAR(80) NOT NULL,
 "intent" VARCHAR(24) NOT NULL,
 "target" VARCHAR(300) NOT NULL,
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMPTZ(3) NOT NULL,
 CONSTRAINT "marketing_keywords_intent_check" CHECK ("intent" IN ('INFORMATIONAL','COMMERCIAL','NAVIGATIONAL','TRANSACTIONAL'))
);
CREATE INDEX "marketing_keywords_keyword_idx" ON "marketing_keywords"("keyword");
