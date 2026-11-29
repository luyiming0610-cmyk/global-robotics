-- CreateEnum
CREATE TYPE "QuotationApprovalStatus" AS ENUM ('PENDING', 'INTERNAL_APPROVED', 'REJECTED', 'WITHDRAWN');

-- CreateTable
CREATE TABLE "quotation_approvals" (
    "id" UUID NOT NULL,
    "revisionId" UUID NOT NULL,
    "status" "QuotationApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT NOT NULL,
    "reviewedById" TEXT,
    "requestNote" TEXT,
    "decisionNote" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "quotation_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "quotation_approvals_revisionId_key" ON "quotation_approvals"("revisionId");

-- CreateIndex
CREATE INDEX "quotation_approvals_status_requestedAt_idx" ON "quotation_approvals"("status", "requestedAt");

-- CreateIndex
CREATE INDEX "quotation_approvals_requestedById_idx" ON "quotation_approvals"("requestedById");

-- CreateIndex
CREATE INDEX "quotation_approvals_reviewedById_idx" ON "quotation_approvals"("reviewedById");

-- AddForeignKey
ALTER TABLE "quotation_approvals" ADD CONSTRAINT "quotation_approvals_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "quotation_revisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotation_approvals" ADD CONSTRAINT "quotation_approvals_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotation_approvals" ADD CONSTRAINT "quotation_approvals_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
