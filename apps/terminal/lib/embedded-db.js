// Private PostgreSQL cluster that ships with the package, so a first install needs no database setup.
import { spawnSync } from "node:child_process";
import { chownSync, cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { chmod, copyFile, cp, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { CliError, ensureDirs, paths } from "./core.js";
import { createDatabase, provisionApplicationRole } from "./db.js";

export const EMBEDDED_PORT = "54329";
const ADMIN_USER = "rawaq_admin";

function platformPackage() {
  const os = { linux: "linux", darwin: "darwin", win32: "windows" }[process.platform];
  return `@embedded-postgres/${os}-${process.arch}`;
}

// PostgreSQL refuses to run as root. On Linux, root installs run it as a dedicated system account
// with no login shell, in /var/lib (that account cannot traverse /root).
const SERVICE_USER = "rawaq-pg";
const asRoot = () => process.platform === "linux" && process.getuid?.() === 0;

function rootHome() {
  return join(process.env.RAWAQ_PG_HOME || "/var/lib/rawaq-pg", createHash("sha256").update(paths().root).digest("hex").slice(0, 12));
}

let account;
function serviceAccount() {
  if (account) return account;
  const id = (flag) => spawnSync("id", [flag, SERVICE_USER], { encoding: "utf8" });
  if (id("-u").status !== 0) {
    spawnSync("useradd", ["--system", "--user-group", "--no-create-home", "--shell", "/usr/sbin/nologin", SERVICE_USER], { stdio: "ignore" });
    if (id("-u").status !== 0) throw new CliError(`Could not create the unprivileged '${SERVICE_USER}' account for the database. Run RawaQ as a normal user, or use --database-url.`, 2);
  }
  account = { uid: Number(id("-u").stdout), gid: Number(id("-g").stdout) };
  return account;
}

async function binaries() {
  let found;
  try { found = await import(platformPackage()); } catch {
    throw new CliError(`No bundled database for ${process.platform}/${process.arch}. Use: rawaq install --database-url <PostgreSQL URL>`, 2);
  }
  if (!asRoot()) return found;
  // The package may live somewhere the service account cannot read, so root keeps a root-owned copy.
  const runtime = join(rootHome(), "runtime");
  if (!existsSync(join(runtime, "bin", "postgres"))) {
    mkdirSync(rootHome(), { recursive: true, mode: 0o755 });
    cpSync(dirname(dirname(found.postgres)), runtime, { recursive: true, dereference: true });
    spawnSync("chmod", ["-R", "a+rX,go-w", runtime], { stdio: "ignore" });
    spawnSync("chmod", ["a+rx", dirname(rootHome()), rootHome()], { stdio: "ignore" });
  }
  const bin = (name) => join(runtime, "bin", name);
  return { pg_ctl: bin("pg_ctl"), initdb: bin("initdb"), postgres: bin("postgres") };
}

export function clusterDir() { return asRoot() ? join(rootHome(), "data") : join(paths().root, "postgres"); }
export function rootClusterHome() { return asRoot() ? rootHome() : null; }

function own(target, recursive) {
  if (!asRoot()) return;
  const { uid, gid } = serviceAccount();
  if (recursive) spawnSync("chown", ["-R", `${uid}:${gid}`, target], { stdio: "ignore" });
  else chownSync(target, uid, gid);
}

function run(file, args) {
  // stdio is ignored on purpose: the server started by pg_ctl would otherwise keep the pipes open.
  const identity = asRoot() ? { ...serviceAccount(), cwd: "/" } : {};
  const result = spawnSync(file, args, { stdio: "ignore", windowsHide: true, ...identity });
  if (result.error) throw new CliError(`Could not run the bundled database: ${result.error.message}`, 2);
  return result.status;
}

export async function embeddedRunning() {
  const { pg_ctl } = await binaries();
  return existsSync(clusterDir()) && run(pg_ctl, ["status", "-D", clusterDir()]) === 0;
}

export async function startEmbedded(config) {
  if (await embeddedRunning()) return;
  const { pg_ctl } = await binaries();
  const options = `-p ${config.EMBEDDED_PG_PORT || EMBEDDED_PORT} -h 127.0.0.1` + (process.platform === "win32" ? "" : " -c unix_socket_directories=");
  let log = join((await ensureDirs()).logs, "postgres.log");
  if (asRoot()) { log = join(rootHome(), "postgres.log"); if (!existsSync(log)) writeFileSync(log, "", { mode: 0o600 }); own(log); }
  if (run(pg_ctl, ["start", "-D", clusterDir(), "-l", log, "-o", options, "-w", "-t", "60"]) !== 0) {
    throw new CliError(`The bundled database did not start. See ${log}`, 3);
  }
}

export async function stopEmbedded() {
  if (!(await embeddedRunning())) return false;
  const { pg_ctl } = await binaries();
  if (run(pg_ctl, ["stop", "-D", clusterDir(), "-m", "fast", "-w", "-t", "60"]) !== 0) throw new CliError("The bundled database did not stop cleanly.", 3);
  return true;
}

// Creates the cluster once, then the database and the restricted application role. Returns the application URL.
export async function provisionEmbedded(config) {
  const { initdb } = await binaries();
  config.EMBEDDED_PG_PORT ||= EMBEDDED_PORT;
  if (!existsSync(join(clusterDir(), "PG_VERSION"))) {
    const root = (await ensureDirs()).root;
    config.EMBEDDED_PG_PASSWORD = randomBytes(24).toString("hex");
    let passwordFile = join(root, ".initdb-password");
    if (asRoot()) {
      mkdirSync(clusterDir(), { recursive: true, mode: 0o700 });
      own(clusterDir());
      passwordFile = join(rootHome(), ".initdb-password");
    }
    await writeFile(passwordFile, config.EMBEDDED_PG_PASSWORD, { mode: 0o600 });
    own(passwordFile);
    try {
      if (run(initdb, ["-D", clusterDir(), "-U", ADMIN_USER, `--pwfile=${passwordFile}`, "--auth=scram-sha-256", "-E", "UTF8", "--locale=C"]) !== 0) {
        throw new CliError("Could not initialise the bundled database.", 3);
      }
    } finally { await rm(passwordFile, { force: true }); }
  }
  if (!config.EMBEDDED_PG_PASSWORD) throw new CliError(`A database exists in ${clusterDir()} but its password is missing from the configuration.`, 2);
  await startEmbedded(config);
  const base = `postgresql://${ADMIN_USER}:${config.EMBEDDED_PG_PASSWORD}@127.0.0.1:${config.EMBEDDED_PG_PORT}`;
  await createDatabase(`${base}/postgres`, "rawaq");
  return provisionApplicationRole(`${base}/rawaq`, config.DATABASE_URL);
}

// Cold copy of the stopped cluster plus the configuration (needed to decrypt stored secrets).
export async function backupEmbedded(label) {
  const wasRunning = await embeddedRunning();
  if (wasRunning) await stopEmbedded();
  const destination = join((await ensureDirs()).backups, `rawaq-${new Date().toISOString().replace(/[:.]/g, "-")}-v${label}.cluster`);
  try {
    await cp(clusterDir(), join(destination, "postgres"), { recursive: true, preserveTimestamps: true });
    await copyFile(paths().config, join(destination, "config.env"));
    if (process.platform !== "win32") await chmod(destination, 0o700);
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw new CliError(`Backup failed: ${error.message}`, 3);
  }
  return { destination, wasRunning };
}

// The current cluster is renamed aside, never deleted.
export async function restoreEmbedded(backup) {
  if (!existsSync(join(backup, "postgres", "PG_VERSION")) || !existsSync(join(backup, "config.env"))) throw new CliError(`${backup} is not a RawaQ database backup.`, 2);
  await stopEmbedded();
  const aside = existsSync(clusterDir()) ? `${clusterDir()}.replaced-${Date.now()}` : null;
  if (aside) await rename(clusterDir(), aside);
  await cp(join(backup, "postgres"), clusterDir(), { recursive: true, preserveTimestamps: true });
  if (process.platform !== "win32") await chmod(clusterDir(), 0o700);
  own(clusterDir(), true);
  await copyFile(join(backup, "config.env"), paths().config);
  return aside;
}
