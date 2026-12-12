ALTER TABLE "traffic_visitors" ADD COLUMN "revokedAt" TIMESTAMPTZ(3);
CREATE INDEX "traffic_visitors_revoked_updatedAt_idx" ON "traffic_visitors"("revoked", "updatedAt");
