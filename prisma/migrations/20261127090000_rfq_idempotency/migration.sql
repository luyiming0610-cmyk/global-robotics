ALTER TABLE "inquiries"
  ADD COLUMN "submissionKey" UUID,
  ADD COLUMN "submissionHash" CHAR(64),
  ADD CONSTRAINT "inquiries_submission_pair" CHECK (("submissionKey" IS NULL) = ("submissionHash" IS NULL));

CREATE UNIQUE INDEX "inquiries_submissionKey_key" ON "inquiries" ("submissionKey");
