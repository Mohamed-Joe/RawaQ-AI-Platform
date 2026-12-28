-- A separate paid tier. Everything defaults to "off": no model can spend until the platform owner
-- enables paid models, authorizes spending, sets a monthly limit and prices the model.
ALTER TABLE "global_model_policy"
  ADD COLUMN "paid_models_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "paid_spending_authorized" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "monthly_cost_limit" DECIMAL(12,4);
ALTER TABLE "provider_models"
  ADD COLUMN "inputPricePerMillion" DECIMAL(12,6),
  ADD COLUMN "outputPricePerMillion" DECIMAL(12,6);
ALTER TABLE "provider_usage"
  ADD COLUMN "tier" TEXT NOT NULL DEFAULT 'FREE',
  ADD COLUMN "cost" DECIMAL(14,8) NOT NULL DEFAULT 0;

-- Usage rows are isolated per project, but the monthly limit is one per workspace: a workspace-level
-- scope (no project selected) may read the paid rows of all its projects, and nothing else.
CREATE POLICY provider_usage_paid_spend ON "provider_usage" FOR SELECT
  USING ("tenantId"::text = current_setting('app.tenant_id', true) AND "tier" = 'PAID' AND current_setting('app.project_id', true) = '');
