CREATE TABLE "resource_articles" (
 "id" UUID NOT NULL PRIMARY KEY, "slug" VARCHAR(120) NOT NULL UNIQUE,
 "title" VARCHAR(160) NOT NULL, "kind" VARCHAR(32) NOT NULL,
 "summary" VARCHAR(300) NOT NULL, "body" TEXT NOT NULL,
 "author" VARCHAR(120) NOT NULL, "source" VARCHAR(300) NOT NULL,
 "seoTitle" VARCHAR(160) NOT NULL, "seoDescription" VARCHAR(300) NOT NULL,
 "status" VARCHAR(16) NOT NULL DEFAULT 'DRAFT', "productId" UUID, "keywordId" UUID,
 "publishedAt" TIMESTAMPTZ(3), "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMPTZ(3) NOT NULL,
 CONSTRAINT "resource_articles_kind_check" CHECK ("kind" IN ('ARTICLE','GUIDE','CASE','SELECTION','FAQ')),
 CONSTRAINT "resource_articles_status_check" CHECK ("status" IN ('DRAFT','PUBLISHED','WITHDRAWN')),
 CONSTRAINT "resource_articles_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE,
 CONSTRAINT "resource_articles_keywordId_fkey" FOREIGN KEY ("keywordId") REFERENCES "marketing_keywords"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "resource_articles_status_publishedAt_idx" ON "resource_articles"("status", "publishedAt");
