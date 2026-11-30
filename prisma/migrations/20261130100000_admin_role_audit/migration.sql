-- Append-only record of administrator role assignments.
CREATE TABLE "admin_role_audits" (
    "id" UUID NOT NULL,
    "actorId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "oldRole" TEXT NOT NULL,
    "newRole" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "admin_role_audits_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "admin_role_audits_targetId_createdAt_idx" ON "admin_role_audits"("targetId", "createdAt");
