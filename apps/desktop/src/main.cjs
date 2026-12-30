"use strict";

const { app, BrowserWindow, Menu, WebContentsView, dialog, ipcMain, screen, shell, session } = require("electron");
const os = require("node:os");
const { spawn } = require("node:child_process");
const { promisify } = require("node:util");
const { execFile } = require("node:child_process");
const execFileAsync = promisify(execFile);
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { access, mkdir, readFile, writeFile, rename, readdir, stat } = require("node:fs/promises");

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

function runCli(args, timeout = 15 * 60 * 1000, extraEnv = {}, cwd = undefined) {
  return new Promise((resolve, reject) => {
    const isScript = /\.c?js$/.test(cliCommand);
    const child = spawn(isScript ? process.execPath : commandFor(cliCommand), isScript ? [cliCommand, ...args] : args, {
      shell: process.platform === "win32" && !isScript,
      windowsHide: true,
      env: { ...process.env, ...extraEnv, CI: "1", ...(isScript ? { ELECTRON_RUN_AS_NODE: "1" } : {}) },
      stdio: ["ignore", "pipe", "pipe"],
      ...(cwd ? { cwd } : {})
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
  const checkoutCli = path.resolve(__dirname, "..", "..", "terminal", "bin", "rawaq.js");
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
  // The window never exceeds the usable screen, and opens maximized so nothing starts off-screen.
  const area = screen.getPrimaryDisplay().workAreaSize;
  mainWindow = new BrowserWindow({
    width: Math.min(1440, area.width), height: Math.min(940, area.height), minWidth: Math.min(760, area.width), minHeight: Math.min(520, area.height),
    autoHideMenuBar: false,
    title: "RawaQ AI Platform", icon: path.join(__dirname, "icon.png"), backgroundColor: "#212121", show: false,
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
  mainWindow.once("ready-to-show", () => { mainWindow.maximize(); mainWindow.show(); });
  mainWindow.setMenuBarVisibility(false);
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

// ---- Interface language. The window and this process read the same JSON files in src/locales, so dialogs drawn here match.
const UI_LANGS = ["en", "zh", "hi", "es", "fr", "ar", "bn", "pt", "ru", "ur", "de", "ja"];
let uiDict = {};
async function loadLanguage(code) {
  code = UI_LANGS.includes(code) ? code : "en";
  uiDict = {};
  if (code !== "en") { try { uiDict = JSON.parse(await readFile(path.join(__dirname, "locales", `${code}.json`), "utf8")); } catch { uiDict = {}; } }
  return uiDict;
}
// Text with {0}, {1} for values; a text with no translation stays in English.
const tr = (text, ...values) => (uiDict[String(text).replace(/\s+/g, " ").trim()] ?? text).replace(/\{(\d+)\}/g, (_, n) => String(values[Number(n)] ?? ""));
const trustMessage = (folder) => tr("Do you trust this folder?\n{0}", folder).replace(` ${folder}`, `\n${folder}`);
ipcMain.handle("i18n:use", async (event, code) => { fromWindow(event); return loadLanguage(String(code)); });

ipcMain.handle("platform:install-and-start", async (event, options) => {
  if (operation) throw new Error("Another platform operation is already running.");
  if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error("Rejected: request did not come from the application window.");
  const input = validateInstallOptions(options);
  const hasCli = Boolean(await findCli().catch(() => null));
  // The approval dialog is drawn by the main process; page scripts cannot click it.
  const decision = await dialog.showMessageBox(mainWindow, {
    type: "question", buttons: [tr("Cancel"), tr("Approve and install")], defaultId: 0, cancelId: 0, noLink: true,
    title: tr("Approve installation"),
    message: tr("Install and start the local platform?"),
    detail: [
      hasCli ? tr("The rawaq command is already installed.") : tr("Runs: npm install --global rawaq-ai (into this app's own folder, not system-wide)."),
      input.databaseUrl ? (input.admin ? tr("Uses the admin database URL once to create a restricted application role. The URL is not stored.") : tr("Uses the restricted application database URL you entered.")) : tr("Uses the existing installation settings."),
      tr("Applies database migrations and starts local services on 127.0.0.1 only."),
      tr("No AI models are downloaded and no provider is activated.")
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
  return {};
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

// Text, or for a message with pictures: its text and up to four inline JPEG/PNG pictures.
function messageContent(content) {
  if (!Array.isArray(content)) return String(content ?? "").slice(0, 60000);
  let pictures = 0;
  return content.flatMap(part => {
    if (part?.type === "text") return [{ type: "text", text: String(part.text).slice(0, 60000) }];
    const url = part?.image_url?.url;
    return typeof url === "string" && /^data:image\/(jpeg|png);base64,/.test(url) && url.length < 300000 && ++pictures <= 4 ? [{ type: "image_url", image_url: { url } }] : [];
  });
}

ipcMain.handle("chat:send", async (event, payload) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error("Rejected: request did not come from the application window.");
  if (!chatState) await chatInit();
  const messages = Array.isArray(payload?.messages) ? payload.messages.slice(-40).map(m => ({ role: m.role === "assistant" ? "assistant" : "user", content: messageContent(m.content) })) : [];
  const model = typeof payload?.model === "string" && payload.model ? payload.model : "auto";
  let system = typeof payload?.system === "string" ? payload.system.trim().slice(0, 24000) : "";
  if (payload?.folder && (await trustedFolders()).includes(payload.folder)) {
    const project = await readFolder(payload.folder);
    const summary = await sharedModule("project.js").then(async (m) => m.describeProject(await m.profileProject(payload.folder))).catch(() => "");
    if (summary) system += `\n${summary}`;
    if (project.files) system += `\nFiles of the project folder ${project.name}:\n${project.text}`;
  }
  messages.unshift({ role: "system", content: `You are the RawaQ AI Platform assistant. Be concise and accurate. If you are unsure, say so.${system ? `\n${system}` : ""}` });
  chatAbort = new AbortController();
  const send = (channel, data) => { if (!event.sender.isDestroyed()) event.sender.send(channel, data); };
  try {
    const post = () => fetch(`${chatState.base}/v1/chat/completions`, {
      method: "POST", signal: chatAbort.signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${chatState.key}` },
      body: JSON.stringify({ model, messages, stream: true })
    });
    let res = await post();
    if (!res.ok && messages.some(m => Array.isArray(m.content))) {
      const why = await res.clone().json().catch(() => ({}));
      const detail = why.error?.message ?? why.message ?? "";
      if (/NO_COMPATIBLE_MODEL/.test(detail)) throw new Error("No free model that can see pictures is ready. In the console, open Models, test a model that accepts images and enable it.");
      if (/Non-text content/.test(detail)) throw new Error("The running platform is an older build and cannot take pictures. Run: rawaq restart");
    }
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

// The same official commands as the terminal, read-only listing ones only.
const CHAT_CLI = new Set(["status", "skills", "roles", "plugins", "agents", "approvals", "integrations"]);
ipcMain.handle("chat:cli", async (event, args) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error("Rejected: request did not come from the application window.");
  const list = Array.isArray(args) ? args.map(String) : [];
  if (!CHAT_CLI.has(list[0]) || list.length > 1) throw new Error("Use the command without extra words here. To change things, use the terminal or the web console.");
  const out = await runCli(list, 60000);
  return String(out.stdout ?? "").replace(/\x1b\[[0-9;]*m/g, "").trim().slice(0, 8000) || "Nothing to show.";
});


// Runs an installed open-source tool (OpenCode, Cline) on a task, inside a folder the user already trusts. Asks every time.
ipcMain.handle("tool:run", async (event, key, task, folder) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error("Rejected: request did not come from the application window.");
  if (!["opencode", "cline"].includes(key)) throw new Error(tr("Unknown tool. Choose opencode or cline."));
  const text = String(task ?? "").trim().slice(0, 4000);
  if (!text) throw new Error(tr("Write the task after the command."));
  if (!folder || !(await trustedFolders()).includes(folder)) throw new Error(tr("Choose and trust a project folder first."));
  const decision = await dialog.showMessageBox(mainWindow, { type: "question", buttons: [tr("Run"), tr("Cancel")], defaultId: 1, cancelId: 1, noLink: true,
    title: tr("Run a tool"), message: `${key === "cline" ? "Cline" : "OpenCode"}\n${folder}`, detail: text.slice(0, 600) });
  if (decision.response !== 0) return { ok: false, text: tr("Cancelled.") };
  const out = await runCli(["tool", key, text], 10 * 60 * 1000, key === "cline" ? { CLINE_TRUST_WORKSPACE: "1" } : {}, folder).catch((error) => ({ stdout: "", stderr: String(error?.message ?? error) }));
  return { ok: true, text: String(`${out.stdout ?? ""}${out.stderr ? "\n" + out.stderr : ""}`).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").trim().slice(0, 8000) || tr("Nothing to show.") };
});
ipcMain.handle("chat:stop", async () => { chatAbort?.abort(); return { ok: true }; });

// ---- Local chat history: one JSON file in the app's own data folder, restored on every start ----
const storeFile = () => path.join(app.getPath("userData"), "chats.json");
const DEFAULT_STORE = { chats: [], projects: [], activeId: null, settings: { system: "", model: "auto" } };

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

const CONSOLE_PATHS = new Set(["/dashboard", "/projects", "/agents", "/provider-directory", "/providers", "/models", "/local-models", "/connectors", "/integrations", "/routing", "/devices", "/workspaces", "/workflows", "/monitoring", "/users", "/roles", "/sessions", "/settings"]);
ipcMain.handle("console:open", async (event, target) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error("Rejected: request did not come from the application window.");
  await findCli();
  const where = typeof target === "string" && CONSOLE_PATHS.has(target) ? target : "/";
  // The desktop app is the local owner already: the single-use sign-in link opens in its own browser pane, so no sign-in page appears.
  const printed = await runCli(["open", `--path=${where}`, "--print-url"], 60000);
  const link = String(printed.stdout ?? printed).split(/\r?\n/).map((line) => line.trim()).find((line) => /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(line));
  if (!link) throw new Error("The console address could not be read. Run 'rawaq start' and try again.");
  ensurePane().webContents.loadURL(link).catch(() => {});
  return { ok: true, url: link.split("#")[0] };
});

// ---- Attachments: a folder the user picks and trusts, and the text of Word documents ----
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "target", "vendor", "__pycache__", "release"]);
const PRIVATE_FILE = /(^\.)|secret|credential|password|token|id_rsa|id_ed25519|\.(pem|key|p12|pfx|keystore|jks|env)$/i;
const TEXT_FILE = /\.(txt|md|markdown|csv|tsv|json|xml|html|css|js|cjs|mjs|ts|jsx|tsx|py|java|c|h|cpp|cs|go|rs|php|rb|sh|sql|ya?ml|toml|prisma)$|^(Dockerfile|Makefile|README|LICENSE)$/i;

async function readFolder(root) {
  const result = { name: path.basename(root), files: 0, skipped: 0, text: "" };
  const queue = [[root, 0]];
  let seen = 0;
  while (queue.length && seen < 2000) {
    const [dir, depth] = queue.shift();
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (++seen >= 2000) break;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < 4 && !entry.name.startsWith(".") && !SKIP_DIRS.has(entry.name)) queue.push([full, depth + 1]);
        continue;
      }
      // Symbolic links are never followed, so nothing outside the chosen folder is read.
      if (!entry.isFile() || PRIVATE_FILE.test(entry.name) || !TEXT_FILE.test(entry.name)) { result.skipped++; continue; }
      const info = await stat(full).catch(() => null);
      if (!info || info.size > 200 * 1024 || result.files >= 40 || result.text.length >= 45000) { result.skipped++; continue; }
      const body = await readFile(full, "utf8").catch(() => null);
      if (body === null || body.includes("\u0000")) { result.skipped++; continue; }
      result.text += `\n# ${path.relative(root, full)}\n${body.slice(0, 45000 - result.text.length)}\n`;
      result.files++;
    }
  }
  return result;
}

ipcMain.handle("files:folder", async (event) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error("Rejected: request did not come from the application window.");
  const picked = await dialog.showOpenDialog(mainWindow, { title: tr("Add a folder"), properties: ["openDirectory"] });
  if (picked.canceled || !picked.filePaths[0]) return null;
  const folder = picked.filePaths[0];
  const decision = await dialog.showMessageBox(mainWindow, {
    type: "question", buttons: [tr("Cancel"), tr("Trust and add")], defaultId: 0, cancelId: 0, noLink: true,
    title: tr("Trust this folder?"), message: trustMessage(folder),
    detail: tr("The text of its files is added to your message and sent to the model provider that answers it. Hidden files, keys and files that look private are skipped.")
  });
  return decision.response === 1 ? readFolder(folder) : null;
});

// ---- Documents and agents: the same readers and built-in agents the terminal uses.
async function sharedModule(name) {
  const places = [path.join(__dirname, "..", "..", "terminal", "lib", name)];
  if (/\.c?js$/.test(cliCommand)) places.push(path.join(path.dirname(cliCommand), "..", "lib", name));
  for (const place of places) { try { await access(place); return import(pathToFileURL(place).href); } catch { /* try the next place */ } }
  throw new Error("This needs the current RawaQ command line. Update it, then restart the app.");
}
ipcMain.handle("files:document", async (event, name, data) => {
  fromWindow(event);
  return (await sharedModule("documents.js")).extractDocument(path.basename(String(name)), data);
});
ipcMain.handle("chat:library", async (event) => {
  fromWindow(event);
  await findCli().catch(() => null);
  const personas = await sharedModule("personas.js");
  let platform = { agents: [], skills: [] }, error = "";
  try { const out = await runCli(["catalog-json"], 60000); platform = JSON.parse(String(out.stdout).trim().split("\n").pop()); }
  catch { error = "Your own agents and skills need the platform to be running."; }
  const local = await (await sharedModule("local-agents.js")).listLocalAgents();
  return { agents: personas.allAgents(platform.agents, local).map((a) => ({ ...a, words: a.words?.source ?? "" })), skills: platform.skills ?? [], error };
});
ipcMain.handle("agents:create", async (event, name) => {
  fromWindow(event);
  return (await (await sharedModule("local-agents.js")).createLocalAgent(String(name))).name;
});
ipcMain.handle("chat:media", async (event, kind, prompt) => {
  fromWindow(event);
  if (kind !== "image" && kind !== "video") throw new Error("Unknown kind.");
  if (!chatState) await chatInit();
  return (await sharedModule("media.js")).generateMedia(chatState, kind, String(prompt).slice(0, 4000));
});
ipcMain.handle("chat:save-file", async (event, title, text) => {
  fromWindow(event);
  const name = String(title).replace(/[^\p{L}\p{N} ._-]+/gu, " ").trim().slice(0, 60) || "chat";
  const target = await dialog.showSaveDialog(mainWindow, { title: tr("Save the chat"), defaultPath: `${name}.md`, filters: [{ name: "Markdown", extensions: ["md"] }] });
  if (target.canceled || !target.filePath) return false;
  await writeFile(target.filePath, String(text).slice(0, 5 * 1024 * 1024), { mode: 0o600 });
  return true;
});

// ---- Window and editing actions for the menu inside the window.
ipcMain.handle("win:action", async (event, action) => {
  fromWindow(event);
  const web = mainWindow.webContents;
  if (["undo", "redo", "cut", "copy", "paste", "selectAll"].includes(action)) web[action]();
  else if (action === "minimize") mainWindow.minimize();
  else if (action === "maximize") { if (mainWindow.isMaximized()) mainWindow.unmaximize(); else mainWindow.maximize(); }
  else if (action === "fullscreen") mainWindow.setFullScreen(!mainWindow.isFullScreen());
  else if (action === "zoomin") web.setZoomLevel(Math.min(4, web.getZoomLevel() + 0.5));
  else if (action === "zoomout") web.setZoomLevel(Math.max(-3, web.getZoomLevel() - 0.5));
  else if (action === "zoomreset") web.setZoomLevel(0);
  else if (action === "close") mainWindow.close();
  else if (action === "quit") app.quit();
});

// Keyboard shortcuts for the same menu. The visible menu is drawn inside the window.
function applicationMenu() {
  const send = (id, label, accelerator) => ({ label, accelerator, click: () => mainWindow?.webContents.send("menu:command", id) });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "File", submenu: [send("new", "New chat", "CmdOrCtrl+N"), send("attach", "Attach files", "CmdOrCtrl+O"), send("save", "Save chat", "CmdOrCtrl+S"), { role: "quit" }] },
    { label: "Edit", submenu: [{ role: "undo" }, { role: "redo" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },
    { label: "View", submenu: [send("sidebar", "Sidebar", "CmdOrCtrl+B"), send("browser", "Browser", "CmdOrCtrl+Shift+B"), { role: "zoomIn" }, { role: "zoomOut" }, { role: "resetZoom" }, { role: "togglefullscreen" }] },
    { label: "Go", submenu: [send("back", "Back", "Alt+Left"), send("forward", "Forward", "Alt+Right"), send("projects", "Projects", "CmdOrCtrl+P"), send("settings", "Settings", "CmdOrCtrl+,")] },
    { label: "Window", submenu: [{ role: "minimize" }, { role: "close" }] },
    { label: "Help", submenu: [send("help", "Commands", "F1")] }
  ]));
}

// ---- Memory (the same private file the terminal uses), project folders and export ----
const dataDir = () => process.env.RAWAQ_HOME ? path.resolve(process.env.RAWAQ_HOME)
  : process.platform === "win32" ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "RawaQ")
  : process.platform === "darwin" ? path.join(os.homedir(), "Library", "Application Support", "RawaQ")
  : path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "rawaq");
const MEMORY_CUE = /(remember|note that|my name is|call me|i prefer|i like|i work|افتكر|تذكر|خلي بالك|اسمي|[أا]نا (بحب|بفضل|بشتغل)|من دلوقتي|من الآن)/i;
const SECRET_TEXT = /(sk-|gsk_|ghp_|api[ _-]?key|password|passwd|token|secret|باسورد|كلمة (السر|المرور))|[A-Za-z0-9_-]{32,}/i;
const fromWindow = (event) => { if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error("Rejected: request did not come from the application window."); };
async function loadMemory() {
  try { const data = JSON.parse(await readFile(path.join(dataDir(), "memory.json"), "utf8")); return { enabled: data.enabled !== false, items: Array.isArray(data.items) ? data.items : [] }; }
  catch { return { enabled: true, items: [] }; }
}
async function saveMemory(memory) {
  await mkdir(dataDir(), { recursive: true, mode: 0o700 });
  await writeFile(path.join(dataDir(), "memory.json"), JSON.stringify(memory), { mode: 0o600 });
}
ipcMain.handle("memory:load", async (event) => { fromWindow(event); return loadMemory(); });
ipcMain.handle("memory:save", async (event, data) => {
  fromWindow(event);
  const items = (Array.isArray(data?.items) ? data.items : []).slice(-50).map((i) => ({ text: String(i.text).slice(0, 300), at: String(i.at) }));
  await saveMemory({ enabled: data?.enabled !== false, items });
  return { ok: true };
});
ipcMain.handle("memory:add", async (event, text, explicit) => {
  fromWindow(event);
  const line = String(text).replace(/\s+/g, " ").trim();
  const memory = await loadMemory();
  if (!memory.enabled || !line || line.length > 300 || SECRET_TEXT.test(line) || (!explicit && !MEMORY_CUE.test(line)) || memory.items.some((i) => i.text === line)) return false;
  await saveMemory({ ...memory, items: [...memory.items, { text: line, at: new Date().toISOString() }].slice(-50) });
  return true;
});

// Only folders the user picked and trusted here are ever read.
const trustFile = () => path.join(app.getPath("userData"), "trusted-folders.json");
const trustedFolders = async () => { try { return JSON.parse(await readFile(trustFile(), "utf8")); } catch { return []; } };
ipcMain.handle("files:project-folder", async (event) => {
  fromWindow(event);
  const picked = await dialog.showOpenDialog(mainWindow, { title: tr("Choose the project folder"), properties: ["openDirectory"] });
  if (picked.canceled || !picked.filePaths[0]) return null;
  const folder = picked.filePaths[0];
  const decision = await dialog.showMessageBox(mainWindow, {
    type: "question", buttons: [tr("Cancel"), tr("Trust this folder")], defaultId: 0, cancelId: 0, noLink: true,
    title: tr("Trust this folder?"), message: trustMessage(folder),
    detail: tr("In chats of this project, the text of its files is sent to the model provider that answers. Hidden files, keys and files that look private are skipped.")
  });
  if (decision.response !== 1) return null;
  await mkdir(app.getPath("userData"), { recursive: true });
  await writeFile(trustFile(), JSON.stringify([...new Set([...(await trustedFolders()), folder])]), { mode: 0o600 });
  return folder;
});

ipcMain.handle("store:export", async (event) => {
  fromWindow(event);
  const target = await dialog.showSaveDialog(mainWindow, { title: tr("Export chats and memory"), defaultPath: "rawaq-export.json", filters: [{ name: "JSON", extensions: ["json"] }] });
  if (target.canceled || !target.filePath) return false;
  let store = DEFAULT_STORE;
  try { store = JSON.parse(await readFile(storeFile(), "utf8")); } catch { /* nothing saved yet */ }
  await writeFile(target.filePath, JSON.stringify({ exportedAt: new Date().toISOString(), chats: store.chats, projects: store.projects, memory: await loadMemory() }, null, 2), { mode: 0o600 });
  return true;
});

// ---- Built-in browser: an isolated view beside the chat. No preload, no permissions, no downloads, http(s) only.
let pane = null;
function webAddress(input) {
  let text = String(input ?? "").trim();
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(text)) text = `http://${text}`;
    else if (/^[^\s\/]+\.[^\s]+$/.test(text)) text = `https://${text}`;
    else text = `https://duckduckgo.com/?q=${encodeURIComponent(text)}`;
  }
  try { const url = new URL(text); return url.protocol === "http:" || url.protocol === "https:" ? url.href : null; } catch { return null; }
}
function paneState(error = "") {
  if (!pane || !mainWindow || mainWindow.isDestroyed()) return;
  const web = pane.webContents, history = web.navigationHistory;
  mainWindow.webContents.send("browser:state", { url: web.getURL(), title: web.getTitle(), loading: web.isLoading(), back: history.canGoBack(), forward: history.canGoForward(), error });
}
function ensurePane() {
  if (pane) return pane;
  pane = new WebContentsView({ webPreferences: { partition: "persist:rawaq-browser", sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } });
  const web = pane.webContents;
  web.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  web.session.setPermissionCheckHandler(() => false);
  web.session.on("will-download", (event) => { event.preventDefault(); paneState("Downloads are off here. Use 'Open outside' to download."); });
  web.setWindowOpenHandler(({ url }) => { if (webAddress(url) === url) web.loadURL(url).catch(() => {}); return { action: "deny" }; });
  const guard = (event, url) => { if (!/^https?:/i.test(url)) event.preventDefault(); };
  web.on("will-navigate", guard);
  web.on("will-redirect", guard);
  for (const name of ["did-start-loading", "did-stop-loading", "did-navigate", "did-navigate-in-page", "page-title-updated"]) web.on(name, () => paneState());
  web.on("did-fail-load", (_event, code, description, _url, mainFrame) => { if (mainFrame && code !== -3) paneState(description || "The page did not load."); });
  pane.setVisible(false);
  mainWindow.contentView.addChildView(pane);
  mainWindow.once("closed", () => { pane = null; });
  return pane;
}
ipcMain.handle("browser:open", async (event, input) => {
  fromWindow(event);
  const url = webAddress(input);
  if (!url) throw new Error("Only web addresses (http or https) open here.");
  ensurePane().webContents.loadURL(url).catch(() => {});
  return url;
});
ipcMain.handle("browser:nav", async (event, action) => {
  fromWindow(event);
  if (!pane) return;
  const web = pane.webContents, history = web.navigationHistory;
  if (action === "back" && history.canGoBack()) history.goBack();
  else if (action === "forward" && history.canGoForward()) history.goForward();
  else if (action === "reload") web.reload();
  else if (action === "stop") web.stop();
  else if (action === "external" && /^https?:/i.test(web.getURL())) await shell.openExternal(web.getURL());
});
ipcMain.handle("browser:bounds", async (event, rect) => {
  fromWindow(event);
  if (!pane) return;
  if (!rect) return pane.setVisible(false);
  const n = (value) => Math.max(0, Math.round(Number(value) || 0));
  pane.setBounds({ x: n(rect.x), y: n(rect.y), width: n(rect.width), height: n(rect.height) });
  pane.setVisible(true);
});
// What the assistant gets to see, only when the user presses the button: the visible page and its text.
ipcMain.handle("browser:capture", async (event) => {
  fromWindow(event);
  if (!pane || !/^https?:/i.test(pane.webContents.getURL())) throw new Error("Open a page first.");
  const web = pane.webContents;
  const text = String(await web.executeJavaScript("document.body ? document.body.innerText : ''").catch(() => "")).slice(0, 12000);
  let shot = await web.capturePage().catch(() => null);
  if (shot && !shot.isEmpty() && shot.getSize().width > 1280) shot = shot.resize({ width: 1280 });
  return { url: web.getURL(), title: web.getTitle() || web.getURL(), text, image: shot && !shot.isEmpty() ? `data:image/jpeg;base64,${shot.toJPEG(75).toString("base64")}` : "" };
});

ipcMain.handle("chat:info", async () => ({
  api: chatState?.base ?? null,
  platform: process.platform, arch: process.arch, build: "2026-12-30.1"
}));

// Run as root, the desktop portal cancels its own file dialogs, so use the toolkit's dialog there.
if (process.platform === "linux" && process.getuid?.() === 0) app.commandLine.appendSwitch("xdg-portal-required-version", "999");
app.whenReady().then(() => {
  applicationMenu();
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
// Closing the UI intentionally leaves local services running to preserve active work.
