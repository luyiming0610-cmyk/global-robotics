/*
  Warnings:

  - A unique constraint covering the columns `[referenceSeq]` on the table `inquiries` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "inquiries" ADD COLUMN     "referenceSeq" SERIAL NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "inquiries_referenceSeq_key" ON "inquiries"("referenceSeq");
