ALTER TABLE "quotation_lines" ADD COLUMN "inquiryItemId" UUID;
ALTER TABLE "quotation_lines" ADD CONSTRAINT "quotation_lines_inquiryItemId_fkey" FOREIGN KEY ("inquiryItemId") REFERENCES "inquiry_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "quotation_lines_inquiryItemId_idx" ON "quotation_lines"("inquiryItemId");