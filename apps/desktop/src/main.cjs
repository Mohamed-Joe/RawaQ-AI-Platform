"use strict";

const { app, BrowserWindow, dialog, ipcMain, shell, session } = require("electron");
const os = require("node:os");
const { spawn } = require("node:child_process");
const { promisify } = require("node:util");
const { execFile } = require("node:child_process");
const execFileAsync = promisify(execFile);
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { access, mkdir, readFile, writeFile, rename } = require("node:fs/promises");

let serviceOrigin = null;
let mainWindow;
let cliCommand = process.platform === "win32" ? "rawaq.cmd" : "rawaq";
let operation = null;

// GUI apps on macOS/Linux start with a minimal PATH (no Homebrew, no ~/.local/bin).
function augmentPath() {
  const extra = process.platform === "darwin" ? ["/opt/homebrew/bin", "/usr/local/bin"]
    : process.platform === "linux" ? ["/usr/local/bin", path.join(os.homedir(), ".local", "bin")] : [];
  const current = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  process.env.PATH = [...current, ...extra.filter(dir => !current.includes(dir))].join(path.delimiter);
}
augmentPath();

// A path with spaces must be quoted when it goes through cmd.exe.
function commandFor(command) {
  return process.platform === "win32" && /[\s&()^]/.test(command) ? `"${command}"` : command;
}

function redact(text) {
  return String(text).replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, "postgresql://[redacted]");
}

function validateInstallOptions(options) {
  if (options == null) return { databaseUrl: "", admin: false };
  if (typeof options !== "object" || Array.isArray(options)) throw new Error("Invalid installation options.");
  const databaseUrl = typeof options.databaseUrl === "string" ? options.databaseUrl.trim() : "";
  if (databaseUrl) {
    if (databaseUrl.length > 2048) throw new Error("The database URL is too long.");
    let parsed;
    try { parsed = new URL(databaseUrl); } catch { throw new Error("The database URL is not valid."); }
    if (!["postgres:", "postgresql:"].includes(parsed.protocol) || !parsed.hostname) throw new Error("The database URL must start with postgresql:// and name a host.");
  }
  return { databaseUrl, admin: options.admin === true };
}

function runCli(args, timeout = 15 * 60 * 1000, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const isScript = /\.c?js$/.test(cliCommand);
    const child = spawn(isScript ? process.execPath : commandFor(cliCommand), isScript ? [cliCommand, ...args] : args, {
      shell: process.platform === "win32" && !isScript,
      windowsHide: true,
      env: { ...process.env, ...extraEnv, CI: "1", ...(isScript ? { ELECTRON_RUN_AS_NODE: "1" } : {}) },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill(), timeout);
    child.stdout.on("data", chunk => { stdout += chunk.toString(); });
    child.stderr.on("data", chunk => { stderr += chunk.toString(); });
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.once("close", code => {
      clearTimeout(timer);
      if (code === 0) resolve({ code, stdout, stderr });
      else reject(new Error(redact((stderr || stdout || `rawaq exited with code ${code}`).trim())));
    });
  });
}

async function npmAvailable() {
  try {
    const command = process.platform === "win32" ? "npm.cmd" : "npm";
    const [nodeVersion, npmVersion] = await Promise.all([
      execFileAsync(process.platform === "win32" ? "node.exe" : "node", ["--version"], { windowsHide: true }),
      execFileAsync(command, ["--version"], { windowsHide: true })
    ]);
    const nodeMajor = Number(nodeVersion.stdout.trim().replace(/^v/, "").split(".")[0]);
    return nodeMajor >= 22 && /^[0-9]+[.]/.test(npmVersion.stdout.trim());
  } catch { return false; }
}

async function findCli() {
  const checkoutCli = path.resolve(__dirname, "..", "..", "..", "packages", "cli", "bin", "rawaq.js");
  try { await access(checkoutCli); if (!process.env.RAWAQ_CLI_PATH) { cliCommand = checkoutCli; return checkoutCli; } } catch {}
  const userPrefix = path.join(app.getPath("userData"), "npm-global");
  const userCli = process.platform === "win32" ? path.join(userPrefix, "rawaq.cmd") : path.join(userPrefix, "bin", "rawaq");
  try { await access(userCli); cliCommand = userCli; return userCli; } catch {}
  if (process.env.RAWAQ_CLI_PATH) {
    cliCommand = process.env.RAWAQ_CLI_PATH;
    return cliCommand;
  }
  const candidates = process.platform === "win32"
    ? [["where.exe", ["rawaq.cmd"]], ["where.exe", ["rawaq"]]]
    : [["which", ["rawaq"]]];
  for (const [command, args] of candidates) {
    try {
      const result = await execFileAsync(command, args, { windowsHide: true });
      const found = result.stdout.trim().split(/\r?\n/)[0];
      if (found) { cliCommand = found; return found; }
    } catch { /* try next command name */ }
  }
  throw new Error("The rawaq CLI is not installed.");
}

async function ensureCli() {
  try { await findCli(); return; } catch {}
  if (!(await npmAvailable())) throw new Error("Install Node.js 22 or newer (npm is included), then reopen this desktop application.");
  const command = process.platform === "win32" ? "npm.cmd" : "npm";
  const userPrefix = path.join(app.getPath("userData"), "npm-global");
  const binaryDirectory = process.platform === "win32" ? userPrefix : path.join(userPrefix, "bin");
  const installEnv = { ...process.env, npm_config_prefix: userPrefix, PATH: binaryDirectory + path.delimiter + process.env.PATH };
  await new Promise((resolve, reject) => {
    const child = spawn(commandFor(command), ["install", "--global", "rawaq-ai"], {
      shell: process.platform === "win32", windowsHide: true, stdio: "inherit", env: installEnv
    });
    child.once("error", reject);
    child.once("close", code => code === 0 ? resolve() : reject(new Error("Could not install the rawaq command from npm. Check network access and npm registry permissions.")));
  });
  await findCli();
}

async function health(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1200) });
    return response.ok;
  } catch { return false; }
}

// A platform already running on this computer (for example started from a source checkout) is used as is.
async function runningUrls() {
  const urls = { web: "http://127.0.0.1:4173", api: "http://127.0.0.1:3000" };
  return (await health(urls.web + "/health")) && (await health(urls.api + "/api/v1/health")) ? urls : null;
}

async function getServiceUrls() {
  const web = (await runCli(["url"], 30000)).stdout.trim();
  const api = (await runCli(["api-url"], 30000)).stdout.trim();
  const webUrl = new URL(web);
  const apiUrl = new URL(api);
  if (webUrl.protocol !== "http:" || webUrl.hostname !== "127.0.0.1" ||
      apiUrl.protocol !== "http:" || apiUrl.hostname !== "127.0.0.1") {
    throw new Error("The CLI returned a non-loopback service URL; refusing to open it in the desktop app.");
  }
  return { web: webUrl.origin, api: apiUrl.origin };
}

async function waitForPlatform() {
  const started = Date.now();
  while (Date.now() - started < 180000) {
    const urls = await getServiceUrls();
    if (await health(urls.web + "/health") && await health(urls.api + "/api/v1/health")) {
      serviceOrigin = urls.web;
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
  throw new Error("The platform did not become healthy within 3 minutes. Run 'rawaq status' and 'rawaq logs' in a terminal.");
}

function createWindow() {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === "media"));
  mainWindow = new BrowserWindow({
    width: 1440, height: 940, minWidth: 960, minHeight: 640,
    title: "RawaQ AI Platform", icon: path.join(__dirname, "icon.png"), backgroundColor: "#0b1020", show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      webSecurity: true, allowRunningInsecureContent: false
    }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });
  const onboardingUrl = pathToFileURL(path.join(__dirname, "onboarding.html")).href;
  mainWindow.webContents.on("will-navigate", (event, url) => {
    let allowed = url === onboardingUrl;
    try { allowed = allowed || (serviceOrigin !== null && new URL(url).origin === serviceOrigin); } catch {}
    if (!allowed) event.preventDefault();
  });
  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.loadFile(path.join(__dirname, "onboarding.html"));
  mainWindow.on("closed", () => { mainWindow = null; });
}

ipcMain.handle("platform:status", async () => {
  const hasCli = Boolean(await findCli().catch(() => null));
  const urls = hasCli ? await getServiceUrls().catch(() => null) : await runningUrls();
  const cli = hasCli || Boolean(urls);
  return {
    cli,
    bootstrapAvailable: await npmAvailable(),
    web: urls ? await health(urls.web + "/health") : false,
    api: urls ? await health(urls.api + "/api/v1/health") : false,
    platform: process.platform, arch: process.arch
  };
});

ipcMain.handle("platform:install-and-start", async (event, options) => {
  if (operation) throw new Error("Another platform operation is already running.");
  if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error("Rejected: request did not come from the application window.");
  const input = validateInstallOptions(options);
  const hasCli = Boolean(await findCli().catch(() => null));
  // The approval dialog is drawn by the main process; page scripts cannot click it.
  const decision = await dialog.showMessageBox(mainWindow, {
    type: "question", buttons: ["Cancel", "Approve and install"], defaultId: 0, cancelId: 0, noLink: true,
    title: "Approve installation",
    message: "Install and start the local platform?",
    detail: [
      hasCli ? "The rawaq command is already installed." : "Runs: npm install --global rawaq-ai (into this app's own folder, not system-wide).",
      input.databaseUrl ? (input.admin ? "Uses the admin database URL once to create a restricted application role. The URL is not stored." : "Uses the restricted application database URL you entered.") : "Uses the existing installation settings.",
      "Applies database migrations and starts local services on 127.0.0.1 only.",
      "No AI models are downloaded and no provider is activated."
    ].join("\n")
  });
  if (decision.response !== 1) throw new Error("Installation cancelled. Nothing was changed.");
  const dbEnv = input.databaseUrl ? (input.admin ? { RAWAQ_ADMIN_DATABASE_URL: input.databaseUrl } : { RAWAQ_DATABASE_URL: input.databaseUrl }) : {};
  operation = (async () => {
    await ensureCli();
    await runCli(["install", "--no-start"], 15 * 60 * 1000, dbEnv);
    await runCli(["start"]);
    await waitForPlatform();
    return { ok: true };
  })();
  try { return await operation; } finally { operation = null; }
});

ipcMain.handle("platform:start", async () => {
  if (operation) throw new Error("Another platform operation is already running.");
  operation = (async () => {
    await findCli();
    await runCli(["start"]);
    await waitForPlatform();
    return { ok: true };
  })();
  try { return await operation; } finally { operation = null; }
});

ipcMain.handle("platform:stop", async () => { await findCli(); return runCli(["stop"], 120000); });
ipcMain.handle("platform:diagnostics", async () => { await findCli(); return runCli(["doctor"], 120000); });
ipcMain.handle("platform:open-web", async () => {
  const urls = (await findCli().then(getServiceUrls).catch(() => null)) || (await runningUrls());
  if (!urls) throw new Error("The local web console is not running. Start the platform first.");
  if (!(await health(urls.web + "/health"))) throw new Error("The local web console is not running. Start the platform first.");
  serviceOrigin = urls.web;
  await mainWindow.loadURL(urls.web);
  return { ok: true };
});

// ---- Chat (the desktop app is a chat window; the admin console stays in the browser) ----
let chatState = null;
let chatAbort = null;

async function chatInit() {
  await findCli();
  const urls = await runningUrls();
  if (!urls) {
    await runCli(["start"]);
    await waitForPlatform();
  }
  const lines = (await runCli(["chat-key", "desktop"], 60000)).stdout.trim().split(/\r?\n/);
  chatState = JSON.parse(lines[lines.length - 1]);
  const base = new URL(chatState.base);
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1") { chatState = null; throw new Error("Refusing a non-local platform address."); }
  return { project: chatState.project };
}

ipcMain.handle("chat:init", async (event) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error("Rejected: request did not come from the application window.");
  return chatInit();
});

ipcMain.handle("chat:models", async () => {
  if (!chatState) return [];
  try {
    const res = await fetch(`${chatState.base}/v1/models`, { headers: { authorization: `Bearer ${chatState.key}` }, signal: AbortSignal.timeout(20000) });
    const body = await res.json();
    return (body.data ?? []).map(m => m.id).filter(id => id && id !== "auto").slice(0, 200);
  } catch { return []; }
});

ipcMain.handle("chat:send", async (event, payload) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error("Rejected: request did not come from the application window.");
  if (!chatState) await chatInit();
  const messages = Array.isArray(payload?.messages) ? payload.messages.slice(-40).map(m => ({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content ?? "").slice(0, 60000) })) : [];
  const model = typeof payload?.model === "string" && payload.model ? payload.model : "auto";
  const system = typeof payload?.system === "string" ? payload.system.trim().slice(0, 8000) : "";
  if (system) messages.unshift({ role: "system", content: system });
  chatAbort = new AbortController();
  const send = (channel, data) => { if (!event.sender.isDestroyed()) event.sender.send(channel, data); };
  try {
    const post = () => fetch(`${chatState.base}/v1/chat/completions`, {
      method: "POST", signal: chatAbort.signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${chatState.key}` },
      body: JSON.stringify({ model, messages, stream: true })
    });
    let res = await post();
    if (!res.ok) {
      const peek = await res.clone().json().catch(() => ({}));
      if (/NO_COMPATIBLE_MODEL/.test(peek.error?.message ?? peek.message ?? "")) {
        send("chat:status", "Checking your providers…");
        const out = await runCli(["providers-check"], 120000).catch(() => null);
        let info = null; try { info = JSON.parse(String(out?.stdout ?? "").trim().split("\n").pop()); } catch {}
        if (info?.refreshed > 0) { send("chat:status", "Providers are ready. Asking the model…"); res = await post(); }
        else {
          const why = info?.total ? info.providers.map(p => `• ${p.name}: ${p.available ? "connected, but no free model is enabled" : "connection failed" + (p.error ? ` (${p.error})` : "")}`).join("\n") : "No provider is switched on yet.";
          throw new Error(`No free model is ready.\n${why}\nOpen the console (Settings → Models and providers) to fix it.`);
        }
      }
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const detail = body.error?.message ?? body.message ?? "";
      if (/NO_COMPATIBLE_MODEL/.test(detail)) throw new Error("No free model is ready. Open the web console, go to Providers, press Test connection, then enable a model in Models.");
      if (res.status === 401) { chatState = null; throw new Error("The chat key was rejected. Try again."); }
      throw new Error(detail || `The platform answered with status ${res.status}.`);
    }
    const reader = res.body.getReader(); const decoder = new TextDecoder(); let buffer = ""; let used = null;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let end;
      while ((end = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        for (const line of block.split("\n")) {
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (!data || data === "[DONE]") continue;
          let json; try { json = JSON.parse(data); } catch { continue; }
          if (json.error) throw new Error(`Model error: ${json.error.message ?? json.error.code ?? "unknown"}`);
          if (json.model) used = json.model;
          const text = json.choices?.[0]?.delta?.content;
          if (text) send("chat:delta", text);
        }
      }
    }
    return { model: used };
  } catch (error) {
    if (chatAbort?.signal.aborted) return { stopped: true };
    throw error;
  } finally { chatAbort = null; }
});

ipcMain.handle("chat:stop", async () => { chatAbort?.abort(); return { ok: true }; });

// ---- Local chat history: one JSON file in the app's own data folder, restored on every start ----
const storeFile = () => path.join(app.getPath("userData"), "chats.json");
const DEFAULT_STORE = { chats: [], activeId: null, settings: { system: "", model: "auto" } };

ipcMain.handle("store:load", async (event) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error("Rejected: request did not come from the application window.");
  try {
    const data = JSON.parse(await readFile(storeFile(), "utf8"));
    return { ...DEFAULT_STORE, ...data, settings: { ...DEFAULT_STORE.settings, ...(data.settings ?? {}) } };
  } catch { return DEFAULT_STORE; }
});

ipcMain.handle("store:save", async (event, data) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error("Rejected: request did not come from the application window.");
  const text = JSON.stringify(data);
  if (text.length > 20 * 1024 * 1024) throw new Error("The chat history is too large to save.");
  const file = storeFile();
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file + ".tmp", text, { mode: 0o600 });
  for (let attempt = 0; ; attempt++) {
    try { await rename(file + ".tmp", file); break; }
    catch (error) { if (attempt >= 5 || !["EPERM", "EBUSY", "EACCES"].includes(error.code)) throw error; await new Promise(r => setTimeout(r, 80 * (attempt + 1))); }
  }
  return { ok: true };
});

const CONSOLE_PATHS = new Set(["/dashboard", "/projects", "/agents", "/provider-directory", "/providers", "/models", "/connectors", "/integrations", "/routing", "/devices", "/workspaces", "/workflows", "/monitoring", "/users", "/roles", "/sessions", "/settings"]);
ipcMain.handle("console:open", async (event, target) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error("Rejected: request did not come from the application window.");
  await findCli();
  const where = typeof target === "string" && CONSOLE_PATHS.has(target) ? target : "/";
  await runCli(["open", `--path=${where}`], 60000);
  return { ok: true };
});

ipcMain.handle("chat:info", async () => ({
  project: chatState?.project ?? null,
  api: chatState?.base ?? null,
  platform: process.platform, arch: process.arch, build: "2026-12-28.1"
}));

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
// Closing the UI intentionally leaves local services running to preserve active work.
