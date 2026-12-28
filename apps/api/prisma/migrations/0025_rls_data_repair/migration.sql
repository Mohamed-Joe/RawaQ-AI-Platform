-- Data updates in 0021-0024 ran as the application role without a tenant scope, so FORCE ROW LEVEL
-- SECURITY made them match no rows. Repeat them with FORCE lifted. One simple query is one
-- transaction: a failure leaves FORCE in place.
ALTER TABLE "provider_models" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "provider_connections" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "workflow_runs" NO FORCE ROW LEVEL SECURITY;
-- Only models never classified since: a newer test result must not be overwritten.
UPDATE "provider_models" SET "availabilityStatus"='available', "accessStatus"='granted', "pricingStatus"='free_verified',
  "freeEligibility"='eligible', "executionStatus"='ready', "verificationStatus"='live_verified'
  WHERE "verificationStatus"='not_tested' AND "lastTestedAt" IS NULL AND "enabled"
  AND "metadata"->'verification'->'checks' @> '[{"capability":"TEXT_GENERATION","status":"VERIFIED"}]'
  AND ("billingMode"='SELF_HOSTED' OR "freeTierStatus" IN ('VERIFIED_FREE','VERIFIED_LIMITED'));
UPDATE "provider_connections" SET "baseUrl" = 'https://api.mistral.ai/v1' WHERE "baseUrl" = 'https://api.mistral.ai/openai/v1';
UPDATE "provider_connections" SET "timeoutMs" = 60000 WHERE "timeoutMs" = 15000;
UPDATE "workflow_runs" SET "status" = 'WAITING_FOR_APPROVAL' WHERE "status" = 'WAITING_APPROVAL';
ALTER TABLE "provider_models" FORCE ROW LEVEL SECURITY;
ALTER TABLE "provider_connections" FORCE ROW LEVEL SECURITY;
ALTER TABLE "workflow_runs" FORCE ROW LEVEL SECURITY;
