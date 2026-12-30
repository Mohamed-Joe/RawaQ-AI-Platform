import { createServer } from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { existsSync } from "node:fs";
import { readFile, rm, stat, writeFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { join } from "node:path";
import {
  APP_DIR, APP_NAME, CliError, EDITABLE_KEYS, PACKAGE_NAME, SECRET_KEYS, VERSION, apiUrl, dataDir, ensureDirs,
  newConfig, paths, probe, readConfig, redact, requireBundledApp, requireConfig, requireNode, semverGreater, webUrl, writeConfig, configDir } from "./core.js";
import { assertSafeApplicationRole, clientGenerated, createBackup, generateClient, inspectRole, migrateDeploy, provisionApplicationRole, restoreBackup, toolExists } from "./db.js";
import { runSupervisor, startSupervisor, stopSupervisor, supervisorStatus } from "./supervisor.js";
import { banner, steps, c } from "./ui.js";
import { backupEmbedded, rootClusterHome, provisionEmbedded, restoreEmbedded, startEmbedded, stopEmbedded } from "./embedded-db.js";
import { T, translateHelp, LANGUAGES, currentLanguage, setLanguage, languageInfo } from "./i18n.js";

const out = (text = "") => process.stdout.write(`${text}\n`);

function flags(args) {
  const values = {}; const rest = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg.startsWith("--")) {
      const [key, inline] = arg.slice(2).split("=");
      if (inline !== undefined) values[key] = inline;
      else if (args[i + 1] !== undefined && !args[i + 1].startsWith("--") && ["database-url", "admin-database-url", "api-port", "web-port", "lines"].includes(key)) values[key] = args[++i];
      else values[key] = true;
    } else rest.push(arg);
  }
  return { flags: values, rest };
}

async function prompt(question) {
  if (!process.stdin.isTTY) return "";
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return (await rl.question(question)).trim(); } finally { rl.close(); }
}

// Final or hard-to-undo operations never run without an explicit human decision.
// Interactive: the user must type "yes". Non-interactive: --yes is mandatory.
async function confirmAction(description, f) {
  if (f.yes === true) return;
  if (!process.stdin.isTTY) throw new CliError(`${description}\nThis needs your approval. Re-run with --yes to approve (non-interactive session).`, 2);
  if ((await prompt(`${description}\nType "yes" to approve: `)).toLowerCase() !== "yes") throw new CliError(T("Cancelled. Nothing was changed."), 2);
}

function validPort(value, name) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new CliError(T("{0} must be an integer between 1024 and 65535.", name), 2);
  return String(port);
}

function npm(args, options = {}) {
  return spawnSync("npm", args, { stdio: "inherit", windowsHide: true, shell: process.platform === "win32", ...options });
}

function npmCapture(args) {
  return spawnSync("npm", args, { encoding: "utf8", windowsHide: true, shell: process.platform === "win32" });
}

export async function install(args) {
  const { flags: f } = flags(args);
  requireNode();
  requireBundledApp();
  if (!npmCapture(["--version"]).stdout) throw new CliError(T("npm was not found on PATH."), 2);
  await ensureDirs();
  const existing = await readConfig();
  const overrides = { ...(existing || {}) };
  if (f["api-port"]) { overrides.API_PORT = validPort(f["api-port"], "--api-port"); delete overrides.API_BASE_URL; }
  if (f["web-port"]) { overrides.WEB_PORT = validPort(f["web-port"], "--web-port"); delete overrides.WEB_ORIGIN; }
  const config = newConfig(overrides);

  let adminUrl = f["admin-database-url"] || process.env.RAWAQ_ADMIN_DATABASE_URL || "";
  let appUrl = f["database-url"] || process.env.RAWAQ_DATABASE_URL || config.DATABASE_URL || "";
  const embedded = !adminUrl && !f["database-url"] && !process.env.RAWAQ_DATABASE_URL && (config.DB_MODE === "embedded" || !appUrl);
  if (!embedded) delete config.DB_MODE;

  if (!clientGenerated()) { out(T("Generating the database client...")); generateClient(); }
  if (embedded) { out(T("Setting up the local database...")); appUrl = await provisionEmbedded(config); config.DB_MODE = "embedded"; }
  else if (adminUrl) { out(T("Creating restricted application role...")); appUrl = await provisionApplicationRole(adminUrl, config.DATABASE_URL); }
  assertSafeApplicationRole(appUrl);
  config.DATABASE_URL = appUrl;
  out(T("Applying database migrations..."));
  await migrateDeploy(appUrl);
  await writeConfig(config);
  out("");
  process.stdout.write(banner({ version: VERSION, lines: ["installed"] }));
  process.stdout.write(steps(T("Installed. Next steps"), [["rawaq start", T("create the local administrator and open the console")], ["rawaq", T("chat in the terminal")], ["rawaq help", T("all commands")]]));
  out(c.dim(T("Configuration: {0} (private, includes secrets)", paths().config)));
  out(c.dim(T("Database: {0}", redact(appUrl))));
}

// ---- Local sign-in: the administrator is created on this machine; its password is never shown or stored. ----
async function waitForApi(config, seconds = 40) {
  for (let i = 0; i < seconds * 2; i += 1) {
    if (await probe(`${apiUrl(config)}/health`)) return;
    await new Promise((resolveWait) => setTimeout(resolveWait, 500));
  }
  throw new CliError(T("The API did not become healthy in time. Check 'rawaq logs api'."), 3);
}

async function localApi(config, path, { method = "POST", body, headers = {} } = {}) {
  const response = await fetch(`${apiUrl(config)}${path}`, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15_000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new CliError(T("The platform refused the request ({0} {1}).", response.status, data.code || "").trim(), 3);
  return data;
}

async function ensureLocalOwner(config) {
  const file = paths().localOwner;
  if (existsSync(file)) {
    try { const saved = JSON.parse(await readFile(file, "utf8")); if (saved.tenantId) return saved; } catch { /* recreate below */ }
  }
  const status = await localApi(config, "/api/v1/auth/bootstrap/status", { method: "GET" });
  if (!status.available) throw new CliError(T("This platform already has an administrator that was not created by this command line. Sign in with that account's credentials."), 3);
  // The generated password is dropped on purpose: sign-in happens through single-use local tickets.
  const created = await localApi(config, "/api/v1/auth/bootstrap", { body: { bootstrapToken: config.BOOTSTRAP_TOKEN, tenantName: T("Local platform"), tenantSlug: "local-platform", localOwner: true } });
  const owner = { tenantId: created.tenant.id, username: created.user.username };
  await writeFile(file, JSON.stringify(owner), { mode: 0o600 });
  return owner;
}

function openInBrowser(url) {
  const graphical = process.platform === "win32" || process.platform === "darwin" || Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
  if (!graphical) return false;
  const [command, args] = process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
    : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  try {
    const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
    child.on("error", () => {});
    child.unref();
    return true;
  } catch { return false; }
}

function readHidden(prompt) {
  return new Promise((resolveRead, rejectRead) => {
    if (!process.stdin.isTTY) { rejectRead(new CliError(T("This command needs an interactive terminal."), 2)); return; }
    process.stdout.write(prompt);
    let value = "";
    process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding("utf8");
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") { done(); resolveRead(value); return; }
        if (ch === "\u0003") { done(); rejectRead(new CliError("Cancelled.", 130)); return; }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else if (ch >= " ") value += ch;
      }
    };
    const done = () => { process.stdin.removeListener("data", onData); process.stdin.setRawMode(false); process.stdin.pause(); process.stdout.write("\n"); };
    process.stdin.on("data", onData);
  });
}

export async function passwd() {
  const config = await requireConfig();
  if (!config.LOCAL_ADMIN_TOKEN || config.LOCAL_ADMIN_TOKEN.length < 32) throw new CliError(T("Run 'rawaq open' once, then 'rawaq restart', and try again."), 3);
  const { running } = await supervisorStatus();
  if (!running) throw new CliError(T("The platform is not running. Run 'rawaq start' first."), 3);
  await waitForApi(config);
  const owner = await ensureLocalOwner(config);
  const first = await readHidden("New administrator password (min 12 characters): ");
  if (first.length < 12) throw new CliError(T("The password must be at least 12 characters."), 2);
  const second = await readHidden("Repeat the password: ");
  if (first !== second) throw new CliError(T("The passwords do not match. Nothing was changed."), 2);
  const result = await localApi(config, "/api/v1/local/password", { body: { tenantId: owner.tenantId, password: first }, headers: { "x-local-admin-token": config.LOCAL_ADMIN_TOKEN } });
  out(T("Administrator password updated."));
  out(T("Platform ID: {0}", owner.tenantId));
  out(T("Username: {0}", result.username));
}

export async function openConsole(args = []) {
  const config = await requireConfig();
  if (!config.LOCAL_ADMIN_TOKEN || config.LOCAL_ADMIN_TOKEN.length < 32) {
    config.LOCAL_ADMIN_TOKEN = newConfig({}).LOCAL_ADMIN_TOKEN;
    await writeConfig(config);
    throw new CliError(T("A local sign-in key was added to the configuration. Run 'rawaq restart', then 'rawaq open'."), 3);
  }
  const { running } = await supervisorStatus();
  if (!running) throw new CliError(T("The platform is not running. Run 'rawaq start' first."), 3);
  await waitForApi(config);
  const owner = await ensureLocalOwner(config);
  const ticket = await localApi(config, "/api/v1/local/ticket", { body: { tenantId: owner.tenantId }, headers: { "x-local-admin-token": config.LOCAL_ADMIN_TOKEN } });
  const pathArg = args.find((a) => a.startsWith("--path="))?.slice(7) ?? "";
  const where = /^\/[a-z-]{1,40}$/.test(pathArg) ? pathArg : "/";
  const url = `${webUrl(config)}${where}#ticket=${encodeURIComponent(ticket.ticket)}&user=${encodeURIComponent(ticket.username)}`;
  if (args.includes("--print-url")) { out(url); return; } // for the desktop app, which opens it in its own browser
  if (args.includes("--no-open") || !openInBrowser(url)) {
    out(T("Console: {0}", webUrl(config)));
    out(T("No browser was opened. Run 'rawaq open' on a machine with a graphical session to sign in."));
  } else {
    out(T("Opened {0} in your browser. The sign-in link works once and expires in one minute; run 'rawaq open' for a new one.", webUrl(config)));
  }
}

// Refuse to start over another program: its answers must never be mistaken for ours, nor receive the local sign-in key.
async function assertPortsFree(config) {
  for (const [name, host, port] of [["API", config.API_HOST, config.API_PORT], [T("Web"), config.WEB_HOST, config.WEB_PORT]]) {
    const free = await new Promise((done) => {
      const server = createServer().once("error", () => done(false));
      server.listen(Number(port), host || "127.0.0.1", () => server.close(() => done(true)));
    });
    if (!free) throw new CliError(T("{0} port {1} is already used by another program. Close it, or choose another: rawaq install --{2}-port <number>", name, port, name.toLowerCase()), 3);
  }
}

export async function start(args = []) {
  requireNode();
  if (!(await readConfig())) await install([]);
  const config = await requireConfig();
  // Reinstalling packages can drop the generated database client; rebuild it instead of failing to connect.
  if (!clientGenerated()) { process.stderr.write("Generating the database client...\n"); generateClient(); }
  if (config.DB_MODE === "embedded") await startEmbedded(config);
  assertSafeApplicationRole(config.DATABASE_URL);
  // The code may be newer than the database (git pull, package update): apply what is missing before serving.
  await migrateDeploy(config.DATABASE_URL);
  if (!(await supervisorStatus()).running) await assertPortsFree(config);
  const result = await startSupervisor();
  out(result.alreadyRunning ? T("Already running.") : T("Started."));
  out(T("Web: {0}", webUrl(config)));
  out(T("API: {0}", apiUrl(config)));
  await waitForApi(config);
  const owner = await ensureLocalOwner(config);
  out(T("Administrator account ready: {0}  (run 'rawaq account' for sign-in options)", owner.username));
  if (!args.includes("--no-open")) await openConsole(args);
}

export async function stop() {
  const stopped = await stopSupervisor();
  const database = (await readConfig())?.DB_MODE === "embedded" && await stopEmbedded();
  out(stopped || database ? T("Stopped. Database data is untouched.") : T("Not running."));
}

export async function restart() {
  await stopSupervisor();
  await start(["--no-open"]);
}

export async function status() {
  const config = await requireConfig();
  const { running, state } = await supervisorStatus();
  const [api, web] = await Promise.all([probe(`${apiUrl(config)}/health`), probe(`${webUrl(config)}/health`)]);
  out(`${APP_NAME} ${VERSION}`);
  out(T("Supervisor: {0}", running ? T("running (pid {0}, since {1})", state.pid, new Date(state.startedAt).toISOString()) : T("stopped")));
  out(`${T("API: {0}", api ? T("healthy") : T("down"))}  ${apiUrl(config)}`);
  out(`${T("Web: {0}", web ? T("healthy") : T("down"))}  ${webUrl(config)}`);
  if (!(running && api && web)) process.exitCode = 3;
}

export async function logs(args) {
  const { flags: f, rest } = flags(args);
  const name = rest[0] || "api";
  if (!["api", "web"].includes(name)) throw new CliError("Usage: rawaq logs [api|web] [--lines N] [--follow]", 2);
  const file = join(paths().logs, `${name}.log`);
  if (!existsSync(file)) throw new CliError(T("No log yet: {0}", file), 2);
  const show = async () => (await readFile(file, "utf8")).split("\n").slice(-Number(f.lines || 100)).join("\n");
  out(await show());
  if (f.follow) {
    let size = (await stat(file)).size;
    await new Promise(() => setInterval(async () => {
      const now = (await stat(file)).size;
      if (now > size) { createReadStream(file, { start: size, end: now }).pipe(process.stdout, { end: false }); }
      size = now;
    }, 1000));
  }
}

export async function config(args) {
  const { flags: f, rest } = flags(args);
  const [action = "show", key, ...valueParts] = rest;
  const current = await requireConfig();
  if (action === "path") return out(paths().config);
  if (action === "show") {
    for (const [name, value] of Object.entries(current)) out(`${name}=${SECRET_KEYS.includes(name) ? (name.endsWith("_URL") ? redact(value) : "****") : value}`);
    return;
  }
  if (action === "get") {
    if (!key || !(key in current)) throw new CliError(T("Unknown key."), 2);
    if (SECRET_KEYS.includes(key) && key !== "BOOTSTRAP_TOKEN" && !f.reveal) return out(key.endsWith("_URL") ? redact(current[key]) : "****");
    if (SECRET_KEYS.includes(key) && !f.reveal) throw new CliError(T("{0} is secret; add --reveal to print it.", key), 2);
    return out(current[key]);
  }
  if (action === "set") {
    if (!EDITABLE_KEYS.includes(key) || valueParts.length === 0) throw new CliError(`Usage: rawaq config set <${EDITABLE_KEYS.join("|")}> <value>`, 2);
    const before = { api: apiUrl(current), web: webUrl(current) };
    current[key] = valueParts.join(" ");
    if (["API_HOST", "API_PORT"].includes(key) && current.API_BASE_URL === before.api) current.API_BASE_URL = apiUrl(current);
    if (["WEB_HOST", "WEB_PORT"].includes(key) && current.WEB_ORIGIN === before.web) current.WEB_ORIGIN = webUrl(current);
    await writeConfig(current);
    return out(T("{0} updated. Run 'rawaq restart' to apply.", key));
  }
  throw new CliError("Usage: rawaq config [show|get KEY|set KEY VALUE|path]", 2);
}

export async function doctor() {
  const checks = [];
  const add = (ok, name, detail = "") => checks.push({ ok, name, detail });
  add(Number(process.versions.node.split(".")[0]) >= 22, T("Node.js >= 22"), process.versions.node);
  const npmVersion = npmCapture(["--version"]);
  add(npmVersion.status === 0, T("npm available"), (npmVersion.stdout || "").trim());
  add(existsSync(join(APP_DIR, "api.cjs")), T("Application files bundled"));
  add(clientGenerated(), T("Database client generated"));
  add(toolExists("pg_dump") && toolExists("pg_restore"), T("PostgreSQL client tools (backup/restore)"), T("optional but required for update and backup"));
  const config = await readConfig();
  add(Boolean(config), T("Installed (configuration present)"), paths().config);
  if (config) {
    const role = inspectRole(config.DATABASE_URL || "");
    add(role.ok, T("Database reachable"), role.ok ? "" : role.error);
    if (role.ok) add(!(role.rolsuper || role.rolbypassrls), T("Application role is restricted (RLS enforced)"));
    add(Boolean(config.BACKUP_DATABASE_URL), T("BACKUP_DATABASE_URL configured"), T("required for 'update' and 'backup'"));
    const { running } = await supervisorStatus();
    add(true, T("Services"), running ? T("running") : T("stopped"));
  }
  const latest = npmCapture(["view", PACKAGE_NAME, "version"]);
  if (latest.status === 0) add(!semverGreater(latest.stdout.trim(), VERSION), T("Up to date"), T("installed {0}, latest {1}", VERSION, latest.stdout.trim()));
  for (const check of checks) out(`[${check.ok ? "OK" : "FAIL"}] ${check.name}${check.detail ? ` - ${check.detail}` : ""}`);
  if (checks.some((c) => !c.ok && !c.name.startsWith(T("Up to date")) && !c.name.startsWith(T("PostgreSQL client tools (backup/restore)")) && !c.name.includes("BACKUP_DATABASE_URL"))) process.exitCode = 1;
}

export async function backup(args) {
  if ((await requireConfig()).DB_MODE === "embedded") {
    const running = (await supervisorStatus()).running;
    if (running) await stopSupervisor();
    const { destination, wasRunning } = await backupEmbedded(VERSION);
    out(T("Backup created: {0} (contains secrets, keep private)", destination));
    if (running) await start(["--no-open"]); else if (wasRunning) await startEmbedded(await requireConfig());
    return;
  }
  const { rest } = flags(args);
  const config = await requireConfig();
  if (!config.BACKUP_DATABASE_URL) throw new CliError(T("Set BACKUP_DATABASE_URL to a backup role with BYPASSRLS first: rawaq config set BACKUP_DATABASE_URL <url>"), 2);
  const file = await createBackup(config.BACKUP_DATABASE_URL);
  out(T("Backup created: {0}", rest[0] ? T("{0} (ignore custom path: backups are kept in the data directory)", file) : file));
}

export async function restore(args) {
  const { flags: f, rest } = flags(args);
  if (!rest[0]) throw new CliError("Usage: rawaq restore <backup> --yes  (external PostgreSQL restores into the EMPTY database in RESTORE_DATABASE_URL)", 2);
  if ((await requireConfig()).DB_MODE === "embedded") {
    await confirmAction(T("Restore {0}: stops the services and replaces the local database (the current one is kept aside).", rest[0]), f);
    await stopSupervisor();
    const aside = await restoreEmbedded(rest[0]);
    out(T("Restore succeeded.{0} Run 'rawaq start'.", aside ? ` Previous database kept in ${aside}` : ""));
    return;
  }
  if ((await supervisorStatus()).running) throw new CliError(T("Stop services first: rawaq stop"), 2);
  const target = process.env.RESTORE_DATABASE_URL;
  if (!target) throw new CliError(T("Set RESTORE_DATABASE_URL to a BYPASSRLS/admin URL of a new, empty database."), 2);
  if (!f.yes) throw new CliError(T("Add --yes to confirm the restore target is a new, empty database."), 2);
  restoreBackup(target, rest[0]);
  out(T("Restore succeeded. Point DATABASE_URL at the restored database (rawaq config set DATABASE_URL ...) and run 'rawaq doctor'."));
}

export async function migrate() {
  const config = await requireConfig();
  assertSafeApplicationRole(config.DATABASE_URL);
  await migrateDeploy(config.DATABASE_URL);
}

function installVersion(version) {
  return npm(["install", "--global", `${PACKAGE_NAME}@${version}`]).status === 0;
}

function globalCli() {
  const root = npmCapture(["root", "--global"]).stdout.trim();
  return join(root, PACKAGE_NAME, "bin", "rawaq.js");
}

export async function update(args) {
  const { flags: f } = flags(args);
  const config = await requireConfig();
  const latestResult = npmCapture(["view", PACKAGE_NAME, "version"]);
  if (latestResult.status !== 0) throw new CliError(T("Could not read the latest version from the npm registry."), 2);
  const latest = latestResult.stdout.trim();
  out(T("Installed {0}; latest {1}.", VERSION, latest));
  if (!semverGreater(latest, VERSION)) return out(T("Already up to date."));
  if (f.check) { process.exitCode = 10; return out(T("Update available.")); }
  await confirmAction(T("Update {0} -> {1}: stops the services, runs 'npm install --global {2}@{3}', applies database migrations{4}.", VERSION, latest, PACKAGE_NAME, latest, f["no-backup"] ? " WITHOUT a backup" : " after a verified backup"), f);

  let backupFile = null;
  if (!f["no-backup"]) {
    if (!config.BACKUP_DATABASE_URL) throw new CliError(T("Refusing to update without a backup. Configure BACKUP_DATABASE_URL, or pass --no-backup to accept the risk."), 2);
    out(T("Creating pre-update backup..."));
    backupFile = await createBackup(config.BACKUP_DATABASE_URL, VERSION);
    out(T("Backup: {0}", backupFile));
  }
  const wasRunning = (await supervisorStatus()).running;
  if (wasRunning) await stopSupervisor();
  await writeFile(paths().rollback, JSON.stringify({ from: VERSION, to: latest, backup: backupFile, at: new Date().toISOString() }));

  out(T("Installing {0}@{1}...", PACKAGE_NAME, latest));
  let ok = installVersion(latest);
  let migrated = false;
  if (ok) {
    const post = spawnSync(process.execPath, [globalCli(), "__post-update", ...(wasRunning ? ["--start"] : [])], { stdio: "inherit", windowsHide: true });
    ok = post.status === 0;
    migrated = post.status === 3; // migrated, but services did not become healthy
  }
  if (ok) return out(T("Updated to {0}. Configuration, provider keys and project data were preserved.", latest));

  out(T("Update failed. Rolling back the application files..."));
  const restored = installVersion(VERSION);
  if (restored && wasRunning) spawnSync(process.execPath, [globalCli(), "start"], { stdio: "inherit", windowsHide: true });
  out(restored ? T("Application files restored to {0}.", VERSION) : T("Automatic rollback FAILED. Run: npm install --global {0}@{1}", PACKAGE_NAME, VERSION));
  if (migrated || !backupFile) out(T("Database migrations may already be applied. If the old version misbehaves, restore the pre-update backup into a new empty database (rawaq restore)."));
  if (backupFile) out(T("Pre-update backup: {0}", backupFile));
  throw new CliError(T("Update failed."), 4);
}

export async function postUpdate(args) {
  requireBundledApp();
  const config = await requireConfig();
  try { assertSafeApplicationRole(config.DATABASE_URL); await migrateDeploy(config.DATABASE_URL); }
  catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 2; return; }
  if (args.includes("--start")) {
    try { await startSupervisor(); } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 3; }
  }
}

export async function rollback(args = []) {
  const { flags: f } = flags(args);
  let info;
  try { info = JSON.parse(await readFile(paths().rollback, "utf8")); } catch { throw new CliError(T("No recorded update to roll back."), 2); }
  if (info.from === VERSION) throw new CliError(T("Already on {0}.", VERSION), 2);
  await confirmAction(T("Roll back {0} -> {1}: stops the services and reinstalls the older package. Database migrations are NOT reverted.", VERSION, info.from), f);
  const wasRunning = (await supervisorStatus()).running;
  if (wasRunning) await stopSupervisor();
  if (!installVersion(info.from)) throw new CliError(T("Could not install {0}.", info.from), 4);
  if (wasRunning) spawnSync(process.execPath, [globalCli(), "start"], { stdio: "inherit", windowsHide: true });
  out(T("Application files rolled back to {0}. Database migrations from {1} are not reverted.", info.from, info.to));
  if (info.backup) out(T("Pre-update backup: {0}", info.backup));
}

export async function uninstall(args) {
  const { flags: f } = flags(args);
  await confirmAction(T("Uninstall: stops the services and removes the global npm package{0}.", f.purge ? ` AND deletes ALL local data in ${dataDir()}` : " (local data is kept)"), f);
  await stopSupervisor();
  if ((await readConfig())?.DB_MODE === "embedded") await stopEmbedded();
  if (f.purge) {
    if (f.yes !== true && (await prompt(`Delete ALL local data in ${dataDir()} (config, keys, logs, backups)? Type DELETE: `)) !== "DELETE") throw new CliError("Cancelled.", 2);
    const clusterHome = rootClusterHome();
    if (clusterHome) await rm(clusterHome, { recursive: true, force: true });
    await rm(dataDir(), { recursive: true, force: true });
    for (const name of ["config.env", "config.json"]) await rm(join(configDir(), name), { force: true }); // skills and other files of the user stay
    out(T("Local data deleted, including the bundled database if one was used. External PostgreSQL databases were not touched."));
  } else out(T("Configuration, backups and logs kept in {0} (use --purge to delete). The PostgreSQL database is never dropped.", dataDir()));
  out(T("Removing the npm package..."));
  npm(["uninstall", "--global", PACKAGE_NAME]);
}

export async function urls(kind) {
  const config = await requireConfig();
  out(kind === "api" ? apiUrl(config) : webUrl(config));
}

export async function account() {
  const config = await requireConfig();
  const file = paths().localOwner;
  let owner = null;
  try { owner = JSON.parse(await readFile(file, "utf8")); } catch { /* none yet */ }
  const { running } = await supervisorStatus();
  out(T("Account"));
  if (!owner) {
    out("  No local administrator yet. It is created automatically the first time you run 'rawaq start'.");
    out("  You do not type a username or password to create it.");
    return;
  }
  out(`  Username:    ${owner.username}`);
  out(`  Platform ID: ${owner.tenantId}`);
  out(`  Console:     ${webUrl(config)}  (${running ? "running" : T("stopped, run 'rawaq start'")})`);
  out("");
  out(T("Sign in"));
  out("  rawaq open      opens the console already signed in (one-time link, expires in 1 minute)");
  out("  rawaq passwd    sets a password if you also want to sign in by typing it");
  out("  rawaq login     signs the terminal in for skills, roles, plugins, agents, approvals and plan");
  out(T("Add other people from the console, Users page."));
}

/** rawaq lang [code]: list the languages (flag, code, name, tick on the current one) or save a new one for every later run. */
export async function lang(args, { chat = false } = {}) {
  const code = args[0];
  const list = () => LANGUAGES.map(([c, name, flag]) => `  ${c === currentLanguage() ? "✓" : " "} ${flag}  ${c.padEnd(3)} ${name}`).join("\n");
  if (code && !setLanguage(code)) throw new CliError(T("Unknown language '{0}'. Choose one of: {1}", code, LANGUAGES.map(([c]) => c).join(", ")), 2);
  const [, name, flag] = languageInfo();
  if (code) out(`${flag} ✓ ${T("Language set: {0}", name)}`);
  else out(`${T("Language")}: ${flag} ${name}`);
  out(`\n${list()}\n\n${T("Change it with: rawaq lang <code> (or /lang in chat)")}`);
  if (chat && code) out(T("Menus and the help list switch fully the next time you start rawaq."));
}

export const HELP = translateHelp(`${APP_NAME} CLI (rawaq) ${VERSION}

Usage: rawaq [command] [options]        rawaq help = this list

START HERE (first time)
  1. rawaq install --admin-database-url URL   Prepare the platform (the database is set up automatically)
  2. rawaq start                              Start it. The administrator account is created for you, no sign-up form
  3. rawaq open                               Open the web console already signed in

CHAT IN THE TERMINAL
  rawaq                    Interactive session with the free models, with file and command tools
                             --model M   --resume [id]   --no-tools
  rawaq -p "question"      Print one answer (read-only tools) and exit
  rawaq tool login|sync opencode   Link your OpenCode account and list its models in RawaQ
  rawaq tool opencode|cline [task]   Run an installed tool (web console: Third-party platforms) on the free models through RawaQ; it asks before it writes or runs anything

ACCOUNT
  account                  Show your username, platform ID and every way to sign in
  open [--no-open]         Open the console signed in (one-time link, valid 1 minute, used once)
  passwd                   Set the administrator password (hidden prompt, min 12 characters)
  login [--user U]         Sign the terminal in (asks the password; it is never stored). Needed for catalog commands
  logout                   Sign the terminal out

PLATFORM CONTROL
  start [--no-open]        Start the API and the web console, then open it
  stop | restart | status  Control and inspect the running platform
  url | api-url            Print the console address | the API address
  logs [api|web] [--lines N] [--follow]
  doctor                   Check Node, PostgreSQL, ports and installation health
  config [show | get KEY [--reveal] | set KEY VALUE | path]

DATA AND VERSIONS
  install [--database-url URL] [--api-port N] [--web-port N]   Re-run setup or change ports
  migrate                  Apply pending database migrations
  backup                   Verified PostgreSQL backup (needs BACKUP_DATABASE_URL)
  restore <file> --yes     Restore into a new, empty database (needs RESTORE_DATABASE_URL)
  update [--check] [--no-backup] [--yes]   Update from npm with backup and rollback (asks first)
  rollback [--yes]         Go back to the version saved before the last update (asks first)
  uninstall [--purge] [--yes]   Remove the package; --purge also deletes local data
  version | about          Version | logo and copyright
  lang [code]              Show or change the language

CATALOG (platform running and 'rawaq login' done)
  skills    list | actions | add --file F | enable|disable|remove KEY
  roles     list | add --file F | enable|disable|remove KEY
  integrations   linked platforms and their connection state
  plugins   list | install --file F | enable|disable|remove KEY   (declarative JSON only, installed disabled)
  agents    list | add --key K --name N --role R[,R] --instructions T | activate ID VERSION | disable ID
  providers list|show|add|key|test|discover|enable|disable|remove [provider] [--json]
  models list [provider] | status | show|enable|disable|test|history <provider> <model> [--json]
  verify [provider] [--models N] [--json]   live test of the configured providers (free models only)
  approvals list [--project ID] [--status S] | approve ID | reject ID   (approve needs an interactive terminal)
  plan      <projectId> "<goal>"   Free-model plan turned into tasks. Nothing is executed

HOW THE WEB CONSOLE WORKS
  Opens:      'rawaq start' serves the console on this machine only (default http://127.0.0.1:4173) and opens your browser.
              Over SSH or without a screen it prints the address; run 'rawaq open' on a machine with a browser.
  Connects:   the console talks to the local API (default port 3000). Nothing is sent to a RawaQ server.
              Models are reached only through the gateway, using the provider keys you paste in the console.
  Happens:    free models only; a model is checked before use; quota use and warnings show in the console.
  Never:      no paid model is used, no model weights are downloaded, no provider is activated without your key,
              keys are never printed or logged, external databases are never dropped.
`);

export { runSupervisor };

export async function isRunning() { return (await supervisorStatus()).running; }
