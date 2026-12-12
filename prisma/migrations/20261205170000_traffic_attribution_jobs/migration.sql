ALTER TABLE "inquiries" ADD COLUMN "attributionStatus" VARCHAR(20) NOT NULL DEFAULT 'UNATTRIBUTED';
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_attributionStatus_check" CHECK ("attributionStatus" IN ('UNATTRIBUTED','UNAVAILABLE','PENDING','PROCESSING','COMPLETED','FAILED','CANCELLED'));
CREATE TABLE "traffic_attribution_jobs" (
 "inquiryId" UUID NOT NULL PRIMARY KEY, "visitorHash" CHAR(64), "sessionId" UUID,
 "status" VARCHAR(16) NOT NULL DEFAULT 'PENDING', "attempts" INTEGER NOT NULL DEFAULT 0,
 "dueAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "leaseUntil" TIMESTAMPTZ(3), "leaseToken" UUID,
 "lastError" VARCHAR(40), "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMPTZ(3) NOT NULL,
 CONSTRAINT "traffic_attribution_jobs_status_check" CHECK ("status" IN ('PENDING','PROCESSING','COMPLETED','FAILED','CANCELLED')),
 CONSTRAINT "traffic_attribution_jobs_attempts_check" CHECK ("attempts" >= 0),
 CONSTRAINT "traffic_attribution_jobs_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "inquiries"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "traffic_attribution_jobs_status_dueAt_idx" ON "traffic_attribution_jobs"("status", "dueAt");
CREATE INDEX "traffic_attribution_jobs_visitorHash_idx" ON "traffic_attribution_jobs"("visitorHash");