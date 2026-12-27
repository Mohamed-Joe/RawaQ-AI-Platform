-- The paid section was removed: the platform runs free models only.
-- Migrations run as the application role, which FORCE ROW LEVEL SECURITY also binds;
-- without a tenant scope these updates would match no rows. Lift FORCE for them only.
BEGIN;
ALTER TABLE "provider_models" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "provider_connections" NO FORCE ROW LEVEL SECURITY;
UPDATE "provider_models" SET "enabled" = false
  WHERE "billingMode" IN ('PAY_PER_TOKEN', 'PAY_PER_REQUEST', 'SUBSCRIPTION', 'CREDITS', 'FREE_TRIAL') OR "freeTierStatus" IN ('PAID', 'TRIAL');
UPDATE "provider_connections" SET "enabled" = false, "status" = 'DISABLED'
  WHERE "providerType" IN ('ANTHROPIC_MESSAGES', 'OPENAI_RESPONSES');
ALTER TABLE "provider_models" FORCE ROW LEVEL SECURITY;
ALTER TABLE "provider_connections" FORCE ROW LEVEL SECURITY;
ALTER TABLE "global_model_policy"
  DROP COLUMN "paid_models_enabled",
  DROP COLUMN "paid_spending_authorized",
  DROP COLUMN "monthly_cost_limit";
ALTER TABLE "provider_models" DROP COLUMN "inputPricePerMillion", DROP COLUMN "outputPricePerMillion";
ALTER TABLE "provider_usage" DROP COLUMN "cost";
COMMIT;
