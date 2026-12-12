CREATE TABLE "worker_heartbeats" (
  "workerId" VARCHAR(120) NOT NULL,
  "kind" VARCHAR(32) NOT NULL,
  "instance" VARCHAR(120) NOT NULL,
  "pid" INTEGER NOT NULL,
  "status" VARCHAR(16) NOT NULL,
  "startedAt" TIMESTAMPTZ(3) NOT NULL,
  "lastBeatAt" TIMESTAMPTZ(3) NOT NULL,
  "meta" JSONB,

  CONSTRAINT "worker_heartbeats_pkey" PRIMARY KEY ("workerId")
);

CREATE INDEX "worker_heartbeats_kind_lastBeatAt_idx" ON "worker_heartbeats"("kind", "lastBeatAt");

CREATE TABLE "operational_alerts" (
  "key" VARCHAR(120) NOT NULL,
  "kind" VARCHAR(32) NOT NULL,
  "severity" VARCHAR(16) NOT NULL,
  "status" VARCHAR(16) NOT NULL,
  "summary" VARCHAR(300) NOT NULL,
  "occurrences" INTEGER NOT NULL DEFAULT 1,
  "firstSeenAt" TIMESTAMPTZ(3) NOT NULL,
  "lastSeenAt" TIMESTAMPTZ(3) NOT NULL,
  "lastNotifiedAt" TIMESTAMPTZ(3),
  "resolvedAt" TIMESTAMPTZ(3),
  "recoveryNotifiedAt" TIMESTAMPTZ(3),

  CONSTRAINT "operational_alerts_pkey" PRIMARY KEY ("key")
);

CREATE INDEX "operational_alerts_status_lastSeenAt_idx" ON "operational_alerts"("status", "lastSeenAt");

CREATE TABLE "backup_records" (
  "id" UUID NOT NULL,
  "kind" VARCHAR(24) NOT NULL,
  "filename" VARCHAR(255) NOT NULL,
  "sha256" CHAR(64) NOT NULL,
  "sizeBytes" BIGINT NOT NULL,
  "status" VARCHAR(24) NOT NULL,
  "encrypted" BOOLEAN NOT NULL DEFAULT false,
  "offsiteStatus" VARCHAR(24) NOT NULL DEFAULT 'NOT_CONFIGURED',
  "offsiteTarget" VARCHAR(200),
  "verifiedAt" TIMESTAMPTZ(3),
  "restoreVerifiedAt" TIMESTAMPTZ(3),
  "prunedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "backup_records_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "backup_records_status_createdAt_idx" ON "backup_records"("status", "createdAt");
