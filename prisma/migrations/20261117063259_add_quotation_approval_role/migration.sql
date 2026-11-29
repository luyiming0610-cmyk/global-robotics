-- CreateEnum
CREATE TYPE "QuotationApprovalRole" AS ENUM ('REQUESTER', 'REVIEWER');

-- AlterTable
ALTER TABLE "user" ADD COLUMN     "quotationApprovalRole" "QuotationApprovalRole";
