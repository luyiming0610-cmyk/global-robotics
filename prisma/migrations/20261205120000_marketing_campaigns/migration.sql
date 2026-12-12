CREATE TABLE "marketing_campaigns" (
  "id" UUID NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "targetPath" VARCHAR(500) NOT NULL,
  "source" VARCHAR(100) NOT NULL,
  "medium" VARCHAR(100) NOT NULL,
  "content" VARCHAR(100) NOT NULL DEFAULT '',
  "term" VARCHAR(100) NOT NULL DEFAULT '',
  "status" VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "marketing_campaigns_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "marketing_campaigns_status_check" CHECK ("status" IN ('DRAFT', 'ACTIVE', 'PAUSED')),
  CONSTRAINT "marketing_campaigns_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "marketing_campaigns_status_createdAt_idx" ON "marketing_campaigns"("status", "createdAt");
