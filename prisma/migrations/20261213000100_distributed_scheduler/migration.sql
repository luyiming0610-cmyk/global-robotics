CREATE TYPE "ScheduledJobStatus"
AS ENUM ('IDLE', 'RUNNING', 'DISABLED');
CREATE TYPE "ScheduledJobRunStatus"
AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED', 'TIMED_OUT');
CREATE TABLE "scheduled_jobs" (
    "jobKey" VARCHAR(64) NOT NULL,
    "intervalMs" INTEGER NOT NULL,
    "status" "ScheduledJobStatus" NOT NULL DEFAULT 'IDLE',
    "nextRunAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastRunAt" TIMESTAMPTZ(3),
    "lastFinishedAt" TIMESTAMPTZ(3),
    "lastSuccessAt" TIMESTAMPTZ(3),
    "leaseOwner" UUID,
    "leaseExpiresAt" TIMESTAMPTZ(3),
    "fencingToken" BIGINT NOT NULL DEFAULT 0,
    "consecutiveFails" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "scheduled_jobs_pkey"
        PRIMARY KEY ("jobKey"),
    CONSTRAINT "scheduled_jobs_interval_check"
        CHECK ("intervalMs" >= 1000),
    CONSTRAINT "scheduled_jobs_counter_check"
        CHECK (
            "fencingToken" >= 0
            AND "consecutiveFails" >= 0
        ),
    CONSTRAINT "scheduled_jobs_lease_check"
        CHECK (
            (
                "status" = 'RUNNING'
                AND "leaseOwner" IS NOT NULL
                AND "leaseExpiresAt" IS NOT NULL
                AND "fencingToken" > 0
            )
            OR
            (
                "status" IN ('IDLE', 'DISABLED')
                AND "leaseOwner" IS NULL
                AND "leaseExpiresAt" IS NULL
            )
        )
);
CREATE TABLE "scheduled_job_runs" (
    "jobKey" VARCHAR(64) NOT NULL,
    "fencingToken" BIGINT NOT NULL,
    "instanceId" UUID NOT NULL,
    "status" "ScheduledJobRunStatus" NOT NULL DEFAULT 'RUNNING',
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(3),
    "durationMs" BIGINT,
    "summaryJson" JSONB,
    "errorCode" VARCHAR(64),
    CONSTRAINT "scheduled_job_runs_pkey"
        PRIMARY KEY ("jobKey", "fencingToken"),
    CONSTRAINT "scheduled_job_runs_jobKey_fkey"
        FOREIGN KEY ("jobKey")
        REFERENCES "scheduled_jobs"("jobKey")
        ON DELETE RESTRICT
        ON UPDATE CASCADE,
    CONSTRAINT "scheduled_job_runs_token_check"
        CHECK ("fencingToken" > 0),
    CONSTRAINT "scheduled_job_runs_status_check"
        CHECK (
            (
                "status" = 'RUNNING'
                AND "finishedAt" IS NULL
                AND "durationMs" IS NULL
                AND "errorCode" IS NULL
            )
            OR
            (
                "status" = 'SUCCEEDED'
                AND "finishedAt" IS NOT NULL
                AND "durationMs" IS NOT NULL
                AND "durationMs" >= 0
                AND "errorCode" IS NULL
            )
            OR
            (
                "status" IN ('FAILED', 'TIMED_OUT')
                AND "finishedAt" IS NOT NULL
                AND "durationMs" IS NOT NULL
                AND "durationMs" >= 0
                AND "errorCode" IS NOT NULL
            )
        )
);
CREATE INDEX "scheduled_jobs_status_nextRunAt_idx"
ON "scheduled_jobs"("status", "nextRunAt");
CREATE INDEX "scheduled_jobs_status_leaseExpiresAt_idx"
ON "scheduled_jobs"("status", "leaseExpiresAt");
CREATE INDEX "scheduled_job_runs_jobKey_startedAt_idx"
ON "scheduled_job_runs"("jobKey", "startedAt" DESC);
-- Enforce at most one active execution per scheduled job.
CREATE UNIQUE INDEX "scheduled_job_runs_one_running_idx"
ON "scheduled_job_runs"("jobKey")
WHERE "status" = 'RUNNING';
-- Initial scheduling configuration.
INSERT INTO "scheduled_jobs" (
    "jobKey", "intervalMs", "status"
)
VALUES
    ('system.monitor', 60000, 'IDLE'),
    ('system.cleanup', 21600000, 'IDLE'),
    ('system.backup', 86400000, 'IDLE')
ON CONFLICT ("jobKey") DO NOTHING;
