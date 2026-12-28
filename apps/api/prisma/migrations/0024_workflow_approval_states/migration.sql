UPDATE "workflow_runs" SET "status" = 'WAITING_FOR_APPROVAL' WHERE "status" = 'WAITING_APPROVAL';
ALTER TABLE "action_approvals" DROP CONSTRAINT "action_approvals_status_check";
ALTER TABLE "action_approvals" ADD CONSTRAINT "action_approvals_status_check" CHECK ("status" IN ('PENDING','APPROVED','REJECTED','CONSUMED','CANCELLED'));
ALTER TABLE "action_approvals" DROP CONSTRAINT "action_approvals_decided_check";
ALTER TABLE "action_approvals" ADD CONSTRAINT "action_approvals_decided_check" CHECK ("status" IN ('PENDING','CANCELLED') OR "decidedById" IS NOT NULL);
