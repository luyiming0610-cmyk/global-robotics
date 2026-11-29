-- CreateEnum
CREATE TYPE "FollowUpChannel" AS ENUM ('EMAIL', 'PHONE', 'WHATSAPP', 'MEETING', 'OTHER');

-- CreateTable
CREATE TABLE "inquiry_follow_ups" (
    "id" UUID NOT NULL,
    "inquiryId" UUID NOT NULL,
    "authorId" TEXT NOT NULL,
    "channel" "FollowUpChannel" NOT NULL DEFAULT 'OTHER',
    "note" TEXT NOT NULL,
    "nextFollowUpOn" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inquiry_follow_ups_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inquiry_follow_ups_inquiryId_createdAt_idx" ON "inquiry_follow_ups"("inquiryId", "createdAt");

-- CreateIndex
CREATE INDEX "inquiry_follow_ups_authorId_idx" ON "inquiry_follow_ups"("authorId");

-- CreateIndex
CREATE INDEX "inquiry_follow_ups_nextFollowUpOn_idx" ON "inquiry_follow_ups"("nextFollowUpOn");

-- AddForeignKey
ALTER TABLE "inquiry_follow_ups" ADD CONSTRAINT "inquiry_follow_ups_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "inquiries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiry_follow_ups" ADD CONSTRAINT "inquiry_follow_ups_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
