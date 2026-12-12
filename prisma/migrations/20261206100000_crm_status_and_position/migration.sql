CREATE TYPE "CompanyStatus" AS ENUM ('PROSPECT', 'ACTIVE', 'INACTIVE');

ALTER TABLE "companies" ADD COLUMN "status" "CompanyStatus" NOT NULL DEFAULT 'ACTIVE';
CREATE INDEX "companies_status_idx" ON "companies"("status");

ALTER TABLE "contacts" ADD COLUMN "position" VARCHAR(120);
