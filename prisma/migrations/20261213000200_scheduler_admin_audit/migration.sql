-- Additive only; no rewrite or update of existing business tables.
CREATE TABLE "scheduler_job_audits" (
    "id" UUID NOT NULL,
    "jobKey" VARCHAR(64) NOT NULL,
    "actorId" TEXT NOT NULL,
    "operation" VARCHAR(16) NOT NULL,
    "beforeJson" JSONB NOT NULL,
    "afterJson" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "scheduler_job_audits_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "scheduler_job_audits_operation_check" CHECK ("operation" IN ('enable','disable','run','interval')),
    CONSTRAINT "scheduler_job_audits_jobKey_fkey" FOREIGN KEY ("jobKey") REFERENCES "scheduled_jobs"("jobKey") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "scheduler_job_audits_jobKey_createdAt_idx" ON "scheduler_job_audits"("jobKey", "createdAt" DESC);
CREATE INDEX "scheduler_job_audits_createdAt_idx" ON "scheduler_job_audits"("createdAt" DESC);
