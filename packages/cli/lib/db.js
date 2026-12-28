import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { chmod, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { applyMigrations, execute } from "./migrate.js";
import { PKG_ROOT, SCHEMA_PATH, VERSION, CliError, ensureDirs, redact } from "./core.js";

const require = createRequire(import.meta.url);

function prismaBin() {
  return join(require.resolve("prisma/package.json").replace(/package\.json$/, ""), "build", "index.js");
}

function runPrisma(args, { databaseUrl, input, inherit = true } = {}) {
  const result = spawnSync(process.execPath, [prismaBin(), ...args], {
    cwd: PKG_ROOT,
    input,
    encoding: "utf8",
    windowsHide: true,
    stdio: inherit ? (input ? ["pipe", "inherit", "inherit"] : "inherit") : "pipe",
    env: { ...process.env, ...(databaseUrl ? { DATABASE_URL: databaseUrl } : {}), PRISMA_HIDE_UPDATE_MESSAGE: "1" }
  });
  if (result.error) throw new CliError(`Could not run Prisma: ${result.error.message}`);
  return result;
}

// The generated client must match the schema of this version, not merely exist.
const CLIENT_MARKER = join(PKG_ROOT, "prisma", ".client-schema");
const schemaHash = () => createHash("sha256").update(readFileSync(SCHEMA_PATH)).digest("hex");

export function clientGenerated() {
  try { if (readFileSync(CLIENT_MARKER, "utf8") !== schemaHash()) return false; } catch { return false; }
  const result = spawnSync(process.execPath, ["-e", "const {PrismaClient}=require('@prisma/client');new PrismaClient()"], {
    cwd: PKG_ROOT, stdio: "ignore", windowsHide: true, env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL || "postgresql://x:x@127.0.0.1:5432/x" }
  });
  return result.status === 0;
}

export function generateClient() {
  // Captured, so it never mixes with the answer of a print-mode chat.
  const result = runPrisma(["generate", "--schema", SCHEMA_PATH], { inherit: false });
  if (result.status !== 0) throw new CliError(`Prisma client generation failed. Check network access to Prisma engine downloads and write access to the package directory.\n${String(result.stderr).trim().slice(-600)}`);
  try { writeFileSync(CLIENT_MARKER, schemaHash()); } catch { /* read-only install: regenerates next start */ }
}

export async function migrateDeploy(databaseUrl) {
  try { await applyMigrations(databaseUrl, join(PKG_ROOT, "prisma", "migrations")); }
  catch (error) { throw new CliError(`Database migration failed: ${error.message}. Already applied migrations are unchanged.`, 2); }
}

// Returns { ok, rolsuper, rolbypassrls } for the role in the URL, or { ok:false, error }.
export function inspectRole(databaseUrl) {
  const script = "const {PrismaClient}=require('@prisma/client');const p=new PrismaClient();" +
    "p.$queryRawUnsafe('select rolsuper, rolbypassrls from pg_roles where rolname = current_user')" +
    ".then(r=>{console.log(JSON.stringify(r[0]));return p.$disconnect()}).catch(e=>{console.error(e.message.split('\\n').pop());process.exit(1)})";
  const result = spawnSync(process.execPath, ["-e", script], { cwd: PKG_ROOT, encoding: "utf8", windowsHide: true, timeout: 30000, env: { ...process.env, DATABASE_URL: databaseUrl } });
  if (result.status !== 0) return { ok: false, error: (result.stderr || "connection failed").trim() };
  try { return { ok: true, ...JSON.parse(result.stdout.trim()) }; } catch { return { ok: false, error: "unexpected response" }; }
}

// Tenant isolation relies on PostgreSQL row-level security, which a superuser or
// BYPASSRLS role silently skips. The application must not run as such a role.
export function assertSafeApplicationRole(databaseUrl) {
  const role = inspectRole(databaseUrl);
  if (!role.ok) throw new CliError(`Cannot connect to the database (${role.error}). URL: ${redact(databaseUrl)}`, 2);
  if (role.rolsuper || role.rolbypassrls) {
    throw new CliError("DATABASE_URL uses a superuser or BYPASSRLS role, which disables tenant isolation. Use a dedicated role: re-run 'rawaq install --admin-database-url <admin URL>' to create one.", 2);
  }
}

const quote = (identifier) => `"${identifier.replaceAll('"', '""')}"`;

export async function createDatabase(adminUrl, name) {
  try { await execute(adminUrl, (db) => db.query(`CREATE DATABASE ${quote(name)}`)); }
  catch (error) { if (error.code !== "42P04") throw new CliError(`Could not create the database: ${error.message}`, 2); }
}

// Creates (or resets the password of) the restricted application role using an
// admin connection that is used once and never stored.
export async function provisionApplicationRole(adminUrl, previousUrl) {
  const admin = new URL(adminUrl);
  const database = decodeURIComponent(admin.pathname.slice(1));
  if (!database) throw new CliError("The admin database URL must include a database name.", 2);
  // Installing again keeps the password, so services that are already running stay connected.
  const kept = /^postgres(?:ql)?:\/\/rawaq_app:([0-9a-f]{48})@/.exec(previousUrl ?? "")?.[1];
  const password = kept ?? randomBytes(24).toString("hex");
  const sql = `DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'rawaq_app') THEN
    CREATE ROLE rawaq_app LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS;
  ELSE
    ALTER ROLE rawaq_app WITH LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;
GRANT CONNECT ON DATABASE ${quote(database)} TO rawaq_app;
ALTER DATABASE ${quote(database)} OWNER TO rawaq_app;
ALTER SCHEMA public OWNER TO rawaq_app;
`;
  try { await execute(adminUrl, (db) => db.query(sql)); }
  catch (error) { throw new CliError(`Could not create the application database role with the admin URL: ${error.message}`, 2); }
  const app = new URL(adminUrl);
  app.username = "rawaq_app";
  app.password = password;
  app.search = "?schema=public";
  return app.toString();
}

function pgEnv(databaseUrl) {
  const url = new URL(databaseUrl);
  return {
    ...process.env,
    PGHOST: url.hostname, PGPORT: url.port || "5432", PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGSSLMODE: url.searchParams.get("sslmode") || process.env.PGSSLMODE || ""
  };
}

export function toolExists(name) {
  return spawnSync(name, ["--version"], { stdio: "ignore", windowsHide: true }).status === 0;
}

function requireBypassRole(databaseUrl, what) {
  const role = inspectRole(databaseUrl);
  if (!role.ok) throw new CliError(`Cannot connect for ${what}: ${role.error}`, 2);
  if (!(role.rolsuper || role.rolbypassrls)) {
    throw new CliError(`${what} needs a role with BYPASSRLS or superuser because tenant tables use FORCE ROW LEVEL SECURITY. Set BACKUP_DATABASE_URL (rawaq config set BACKUP_DATABASE_URL <url>) to a dedicated backup role. The application role must not be used.`, 3);
  }
}

export async function createBackup(backupUrl, label) {
  for (const tool of ["pg_dump", "pg_restore"]) if (!toolExists(tool)) throw new CliError(`${tool} was not found on PATH. Install the PostgreSQL client tools.`, 2);
  requireBypassRole(backupUrl, "Backup");
  const p = await ensureDirs();
  const name = `rawaq-${new Date().toISOString().replace(/[:.]/g, "-")}-v${label || VERSION}.dump`;
  const temporary = join(p.backups, `.${name}.tmp`);
  const env = pgEnv(backupUrl);
  const dump = spawnSync("pg_dump", ["--format=custom", "--no-owner", "--no-acl", `--file=${temporary}`], { env, stdio: "inherit", windowsHide: true });
  if (dump.status !== 0) { await rm(temporary, { force: true }); throw new CliError("pg_dump failed; no backup was created.", 3); }
  const verify = spawnSync("pg_restore", ["--list", temporary], { stdio: "ignore", windowsHide: true });
  if (verify.status !== 0) { await rm(temporary, { force: true }); throw new CliError("The backup could not be verified; it was discarded.", 3); }
  const destination = join(p.backups, name);
  await rename(temporary, destination);
  if (process.platform !== "win32") await chmod(destination, 0o600);
  return destination;
}

export function restoreBackup(restoreUrl, file) {
  for (const tool of ["pg_restore", "psql"]) if (!toolExists(tool)) throw new CliError(`${tool} was not found on PATH. Install the PostgreSQL client tools.`, 2);
  requireBypassRole(restoreUrl, "Restore");
  const env = pgEnv(restoreUrl);
  const count = spawnSync("psql", ["--no-psqlrc", "-tA", "-c",
    "SELECT (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public') + (SELECT count(*) FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typtype='e')"],
    { env, encoding: "utf8", windowsHide: true });
  if (count.status !== 0) throw new CliError("Could not inspect the restore target.", 2);
  if (count.stdout.trim() !== "0") throw new CliError("Restore target is not empty. Restore only into a new, empty database.", 2);
  const result = spawnSync("pg_restore", ["--exit-on-error", "--no-owner", "--no-acl", `--dbname=${env.PGDATABASE}`, file], { env, stdio: "inherit", windowsHide: true });
  if (result.status !== 0) throw new CliError("pg_restore failed.", 3);
}
