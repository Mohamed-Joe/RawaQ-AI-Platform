-- Tenant isolation for the runtime tables that had none at the database level.
BEGIN;
ALTER TABLE "device_pairings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "device_pairings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "device_pairing_tenant_isolation" ON "device_pairings"
  USING ("tenant_id"::text = current_setting('app.tenant_id', true))
  WITH CHECK ("tenant_id"::text = current_setting('app.tenant_id', true));
ALTER TABLE "device_project_grants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "device_project_grants" FORCE ROW LEVEL SECURITY;
CREATE POLICY "device_project_grant_tenant_isolation" ON "device_project_grants"
  USING ("tenant_id"::text = current_setting('app.tenant_id', true)
    AND (current_setting('app.project_id', true) = '' OR "project_id"::text = current_setting('app.project_id', true)))
  WITH CHECK ("tenant_id"::text = current_setting('app.tenant_id', true)
    AND (current_setting('app.project_id', true) = '' OR "project_id"::text = current_setting('app.project_id', true)));
ALTER TABLE "local_runtime_workspaces" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "local_runtime_workspaces" FORCE ROW LEVEL SECURITY;
CREATE POLICY "local_runtime_workspace_tenant_isolation" ON "local_runtime_workspaces"
  USING ("tenant_id"::text = current_setting('app.tenant_id', true)
    AND (current_setting('app.project_id', true) = '' OR "project_id"::text = current_setting('app.project_id', true)))
  WITH CHECK ("tenant_id"::text = current_setting('app.tenant_id', true)
    AND (current_setting('app.project_id', true) = '' OR "project_id"::text = current_setting('app.project_id', true)));
ALTER TABLE "runtime_devices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "runtime_devices" FORCE ROW LEVEL SECURITY;
CREATE POLICY "runtime_device_tenant_isolation" ON "runtime_devices"
  USING ("tenant_id"::text = current_setting('app.tenant_id', true))
  WITH CHECK ("tenant_id"::text = current_setting('app.tenant_id', true));
ALTER TABLE "runtime_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "runtime_jobs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "runtime_job_tenant_isolation" ON "runtime_jobs"
  USING ("tenant_id"::text = current_setting('app.tenant_id', true)
    AND (current_setting('app.project_id', true) = '' OR "project_id"::text = current_setting('app.project_id', true)))
  WITH CHECK ("tenant_id"::text = current_setting('app.tenant_id', true)
    AND (current_setting('app.project_id', true) = '' OR "project_id"::text = current_setting('app.project_id', true)));
ALTER TABLE "runtime_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "runtime_logs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "runtime_log_tenant_isolation" ON "runtime_logs"
  USING ("tenant_id"::text = current_setting('app.tenant_id', true))
  WITH CHECK ("tenant_id"::text = current_setting('app.tenant_id', true));
-- Enrolment and device authentication run before the tenant is known: they may read only the
-- single row whose secret hash they already hold.
CREATE POLICY "device_pairing_lookup" ON "device_pairings" FOR SELECT
  USING ("code_hash" = current_setting('app.lookup_hash', true));
CREATE POLICY "runtime_device_lookup" ON "runtime_devices" FOR SELECT
  USING ("token_hash" = current_setting('app.lookup_hash', true));
COMMIT;
