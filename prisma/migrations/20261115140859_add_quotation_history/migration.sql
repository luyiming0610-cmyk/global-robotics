-- CreateTable
CREATE TABLE "quotation_revisions" (
    "id" UUID NOT NULL,
    "quotationId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "reviewedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quotation_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quotation_activities" (
    "id" UUID NOT NULL,
    "quotationId" UUID NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "details" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quotation_activities_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "quotation_revisions_reviewedById_idx" ON "quotation_revisions"("reviewedById");

-- CreateIndex
CREATE UNIQUE INDEX "quotation_revisions_quotationId_version_key" ON "quotation_revisions"("quotationId", "version");

-- CreateIndex
CREATE INDEX "quotation_activities_quotationId_createdAt_idx" ON "quotation_activities"("quotationId", "createdAt");

-- CreateIndex
CREATE INDEX "quotation_activities_actorId_idx" ON "quotation_activities"("actorId");

-- AddForeignKey
ALTER TABLE "quotation_revisions" ADD CONSTRAINT "quotation_revisions_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "quotations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotation_revisions" ADD CONSTRAINT "quotation_revisions_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotation_activities" ADD CONSTRAINT "quotation_activities_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "quotations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotation_activities" ADD CONSTRAINT "quotation_activities_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
