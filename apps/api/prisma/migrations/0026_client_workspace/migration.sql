-- The workspace the terminal created for its chat keys is not a user project: move it to the
-- reserved key so the console stops listing it. FORCE is lifted because migrations run unscoped.
ALTER TABLE "project_workspaces" NO FORCE ROW LEVEL SECURITY;
UPDATE "project_workspaces" SET "key" = 'RAWAQ_CLIENTS', "name" = 'RawaQ clients', "description" = 'Access keys for the Terminal and the Desktop app.'
  WHERE "key" = 'TERMINAL' AND "description" = 'Created by the rawaq terminal for chat.';
ALTER TABLE "project_workspaces" FORCE ROW LEVEL SECURITY;
