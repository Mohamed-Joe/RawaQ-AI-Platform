// Private PostgreSQL cluster that ships with the package, so a first install needs no database setup.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, copyFile, cp, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { CliError, ensureDirs, paths } from "./core.js";
import { createDatabase, provisionApplicationRole } from "./db.js";

export const EMBEDDED_PORT = "54329";
const ADMIN_USER = "rawaq_admin";

function platformPackage() {
  const os = { linux: "linux", darwin: "darwin", win32: "windows" }[process.platform];
  return `@embedded-postgres/${os}-${process.arch}`;
}

async function binaries() {
  try { return await import(platformPackage()); } catch {
    throw new CliError(`No bundled database for ${process.platform}/${process.arch}. Use: rawaq install --database-url <PostgreSQL URL>`, 2);
  }
}

export function clusterDir() { return join(paths().root, "postgres"); }

function run(file, args) {
  // stdio is ignored on purpose: the server started by pg_ctl would otherwise keep the pipes open.
  const result = spawnSync(file, args, { stdio: "ignore", windowsHide: true });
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
  const log = join((await ensureDirs()).logs, "postgres.log");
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
  if (process.getuid?.() === 0) throw new CliError("The bundled database cannot run as root. Run RawaQ as a normal user, or use --database-url.", 2);
  const { initdb } = await binaries();
  config.EMBEDDED_PG_PORT ||= EMBEDDED_PORT;
  if (!existsSync(join(clusterDir(), "PG_VERSION"))) {
    const root = (await ensureDirs()).root;
    config.EMBEDDED_PG_PASSWORD = randomBytes(24).toString("hex");
    const passwordFile = join(root, ".initdb-password");
    await writeFile(passwordFile, config.EMBEDDED_PG_PASSWORD, { mode: 0o600 });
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
  return provisionApplicationRole(`${base}/rawaq`);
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
  await copyFile(join(backup, "config.env"), paths().config);
  return aside;
}
