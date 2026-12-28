-- Model classification: price, access and operation are separate facts, each proven by a real test.
ALTER TABLE "provider_models"
  ADD COLUMN "availabilityStatus" TEXT NOT NULL DEFAULT 'unverified',
  ADD COLUMN "accessStatus" TEXT NOT NULL DEFAULT 'unknown',
  ADD COLUMN "pricingStatus" TEXT NOT NULL DEFAULT 'unverified',
  ADD COLUMN "freeEligibility" TEXT NOT NULL DEFAULT 'not_eligible_until_verified',
  ADD COLUMN "executionStatus" TEXT NOT NULL DEFAULT 'blocked',
  ADD COLUMN "verificationStatus" TEXT NOT NULL DEFAULT 'not_tested',
  ADD COLUMN "capabilityStatus" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "lastTestedAt" TIMESTAMP(3),
  ADD COLUMN "lastFailureCode" TEXT,
  ADD COLUMN "failureCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "nextTestAt" TIMESTAMP(3);

-- Models that already answered a live test keep working.
UPDATE "provider_models" SET "availabilityStatus"='available', "accessStatus"='granted', "pricingStatus"='free_verified',
  "freeEligibility"='eligible', "executionStatus"='ready', "verificationStatus"='live_verified'
  WHERE "metadata"->'verification'->'checks' @> '[{"capability":"TEXT_GENERATION","status":"VERIFIED"}]'
  AND ("billingMode"='SELF_HOSTED' OR "freeTierStatus" IN ('VERIFIED_FREE','VERIFIED_LIMITED'));

CREATE TABLE "model_test_results" (
  "id" TEXT NOT NULL,
  "tenant_id" UUID NOT NULL,
  "provider_model_id" TEXT NOT NULL,
  "tested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "success" BOOLEAN NOT NULL,
  "category" TEXT,
  "error_code" TEXT,
  "http_status" INTEGER,
  "latency_ms" INTEGER,
  "retryable" BOOLEAN NOT NULL DEFAULT false,
  "pricing_status" TEXT NOT NULL,
  "previous_pricing_status" TEXT NOT NULL,
  "checks" JSONB NOT NULL DEFAULT '[]',
  CONSTRAINT "model_test_results_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "model_test_results_model_fkey" FOREIGN KEY ("provider_model_id") REFERENCES "provider_models"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "model_test_results_model_idx" ON "model_test_results"("tenant_id","provider_model_id","tested_at");
ALTER TABLE "model_test_results" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "model_test_results" FORCE ROW LEVEL SECURITY;
CREATE POLICY "model_test_result_tenant_isolation" ON "model_test_results"
  USING ("tenant_id"::text = current_setting('app.tenant_id', true))
  WITH CHECK ("tenant_id"::text = current_setting('app.tenant_id', true));
