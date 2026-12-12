ALTER TABLE "inquiry_follow_ups" ADD COLUMN "completedAt" TIMESTAMPTZ(3);
CREATE INDEX "inquiry_follow_ups_completedAt_nextFollowUpOn_idx" ON "inquiry_follow_ups"("completedAt", "nextFollowUpOn");
