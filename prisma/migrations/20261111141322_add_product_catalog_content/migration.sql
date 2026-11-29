-- AlterTable
ALTER TABLE "products" ADD COLUMN     "applications" JSONB,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "featured" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "highlights" JSONB,
ADD COLUMN     "imageUrl" TEXT,
ADD COLUMN     "isDemo" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "specifications" JSONB,
ADD COLUMN     "technicalAttributes" JSONB,
ADD COLUMN     "visual" TEXT;
