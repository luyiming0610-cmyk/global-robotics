CREATE TABLE "traffic_conversions" (
 "inquiryId" UUID NOT NULL PRIMARY KEY,
 "visitorHash" CHAR(64) NOT NULL,
 "sessionId" UUID NOT NULL,
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "traffic_conversions_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "inquiries"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "traffic_conversions_visitorHash_createdAt_idx" ON "traffic_conversions"("visitorHash", "createdAt");
CREATE INDEX "traffic_conversions_sessionId_idx" ON "traffic_conversions"("sessionId");
