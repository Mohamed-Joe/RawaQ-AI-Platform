// Interactive terminal session: `rawaq` (chat with the free models through the platform gateway) and `rawaq -p "..."`.
// All model traffic goes to the local gateway (/v1/chat/completions, free models only). Nothing talks to a provider directly.
import { createInterface } from "node:readline/promises";
import { chmod, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { join } from "node:path";
import { CliError, VERSION, apiUrl, ensureDirs, paths, requireConfig } from "./core.js";
import * as remote from "./remote.js";
import * as commands from "./commands.js";
import { MarkdownStream, banner, c, color, spinner } from "./ui.js";
import { READ_ONLY_TOOLS, TOOL_DEFINITIONS, runTool } from "./tools.js";

const out = (text = "") => process.stdout.write(`${text}\n`);
const MAX_CONTEXT_CHARS = 120_000;
const MAX_STEPS = 12;
const stateFile = () => join(paths().root, "chat.json");
const historyFile = () => join(paths().root, "chat-history.txt");
const sessionsDir = (projectId) => join(paths().root, "chats", String(projectId).replace(/[^a-zA-Z0-9_-]/g, "_"));

async function readJson(file) { try { return JSON.parse(await readFile(file, "utf8")); } catch { return null; } }
async function writePrivate(file, text) {
  await ensureDirs();
  await mkdir(join(file, ".."), { recursive: true, mode: 0o700 });
  await writeFile(file, text, { mode: 0o600 });
  if (process.platform !== "win32") await chmod(file, 0o600);
}

function parseChatArgs(args) {
  const opts = { print: null, model: null, resume: null, tools: true };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "-p" || a === "--print") { opts.print = args.slice(i + 1).join(" "); break; }
    if (a === "--model") opts.model = args[++i] ?? null;
    else if (a === "--resume") opts.resume = args[i + 1] && !args[i + 1].startsWith("-") ? args[++i] : "latest";
    else if (a === "--no-tools") opts.tools = false;
    else throw new CliError(`Unknown option '${a}'. Usage: rawaq [--model M] [--resume [id]] [--no-tools] | rawaq -p "prompt"`, 2);
  }
  return opts;
}

// One-time setup: sign in, choose a project and create a project key for the terminal (shown once, stored privately).
async function setup(base) {
  if ((await remote.loadSession()) && !(await remote.sessionApi("GET", "/api/v1/projects?limit=1").then(() => true, () => false))) await remote.localSignIn();
  if (!(await remote.loadSession())) {
    if (await remote.localSignIn()) out(c.dim("Signed in automatically as this computer's owner. Creating a key for this terminal..."));
    else if (!process.stdin.isTTY) throw new CliError("Not set up yet. Run 'rawaq' once in an interactive terminal.", 2);
    else { out(`\n${c.bold("First run")}: sign in once with your owner username and password so this terminal can get its own key.\n`); await remote.login([]); }
  }
  const projects = (await remote.sessionApi("GET", "/api/v1/projects?limit=100")).items ?? [];
  if (projects.length === 0) {
    out(c.dim("No project yet. Creating one called 'Terminal' for your chats (you can rename it in the web console)."));
    projects.push(await remote.sessionApi("POST", "/api/v1/projects", { name: "Terminal", key: "TERMINAL", description: "Created by the rawaq terminal for chat." }));
  }
  let project = projects[0];
  if (projects.length > 1 && process.stdin.isTTY) {
    projects.forEach((p, i) => out(`  ${i + 1}. ${p.name ?? p.id}`));
    project = projects[Number(await remote.askLine("Project number: ")) - 1];
    if (!project) throw new CliError("Cancelled.", 2);
  }
  const created = await remote.sessionApi("POST", `/api/v1/projects/${project.id}/api-keys`, { name: `terminal-${hostname()}`.slice(0, 80) });
  const state = { base, projectId: project.id, projectName: project.name ?? project.id, key: created.key, model: "auto" };
  await writePrivate(stateFile(), JSON.stringify(state));
  return state;
}

async function credentials() {
  const base = apiUrl(await requireConfig());
  const state = await readJson(stateFile());
  if (state?.key && state.base === base) return state;
  try { return await setup(base); } catch (error) {
    if (error instanceof TypeError) throw new CliError("The platform is not running. Start it with: rawaq start", 2);
    throw error;
  }
}

// Used by the desktop chat: the same local sign-in, project and key as the terminal, with no prompts. Prints one JSON line.
export async function chatKey(args = []) {
  const client = args[0] === "desktop" ? "desktop" : "terminal";
  const file = client === "desktop" ? join(paths().root, "chat-desktop.json") : stateFile();
  const base = apiUrl(await requireConfig());
  const saved = await readJson(file);
  if (saved?.key && saved.base === base) { process.stdout.write(JSON.stringify({ base, key: saved.key, project: saved.projectName }) + "\n"); return; }
  let projects;
  const list = async () => (await remote.sessionApi("GET", "/api/v1/projects?limit=100")).items ?? [];
  try { if (!(await remote.loadSession())) throw new CliError("no session", 2); projects = await list(); } catch (error) {
    if (!(error instanceof CliError) || error.exitCode !== 2) throw error;
    if (!(await remote.localSignIn())) throw new CliError("Could not sign in on this computer. Open the web console once with 'rawaq open'.", 2);
    projects = await list();
  }
  const project = projects[0] ?? await remote.sessionApi("POST", "/api/v1/projects", { name: "Terminal", key: "TERMINAL", description: "Created by the rawaq terminal for chat." });
  const created = await remote.sessionApi("POST", `/api/v1/projects/${project.id}/api-keys`, { name: `${client}-${hostname()}`.slice(0, 80) });
  const state = { base, projectId: project.id, projectName: project.name ?? project.id, key: created.key, model: "auto" };
  await writePrivate(file, JSON.stringify(state));
  process.stdout.write(JSON.stringify({ base, key: state.key, project: state.projectName }) + "\n");
}

// A connection test is only trusted for 5 minutes by the gateway, so providers that are
// switched on are re-tested right before a chat that finds no ready model.
export async function refreshProviders() {
  if (!(await remote.loadSession()) && !(await remote.localSignIn())) return [];
  let items;
  try { items = (await remote.sessionApi("GET", "/api/v1/providers")).items ?? []; }
  catch (error) { if (!(await remote.localSignIn())) return []; items = (await remote.sessionApi("GET", "/api/v1/providers")).items ?? []; }
  const active = items.filter((x) => x.enabled === true || x.status === "ACTIVE");
  const results = await Promise.all(active.map(async (p) => {
    const name = p.displayName ?? p.name ?? p.key ?? p.id;
    let timer;
    try {
      const r = await Promise.race([remote.sessionApi("POST", `/api/v1/providers/${encodeURIComponent(p.id)}/test-connection`, {}), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("TIMEOUT")), 30000); })]);
      clearTimeout(timer);
      return { name, available: r?.available !== false, error: r?.errorCode ?? r?.error ?? null, models: r?.discoveredModels ?? null };
    } catch (error) { clearTimeout(timer); return { name, available: false, error: String(error?.message ?? error).slice(0, 120), models: null }; }
  }));
  return results;
}
export async function providersCheck() { const providers = await refreshProviders(); process.stdout.write(JSON.stringify({ refreshed: providers.filter((x) => x.available).length, total: providers.length, providers }) + "\n"); }

async function streamChat({ state, model, messages, tools, signal, onText }) {
  let res;
  let offered = tools;
  const post = () => fetch(`${state.base}/v1/chat/completions`, {
    method: "POST", signal, headers: { "content-type": "application/json", authorization: `Bearer ${state.key}` },
    body: JSON.stringify({ model, messages, stream: true, ...(offered.length ? { tools: offered } : {}) })
  });
  try {
    res = await post();
    if (res.status === 404 || res.status === 409) {
      const peek = await res.clone().json().catch(() => ({}));
      if (/NO_COMPATIBLE_MODEL/.test(peek.error?.message ?? peek.message ?? "") && (await refreshProviders()).some((x) => x.available)) res = await post();
    }
    // A free model without tool support can still answer in text. Say so instead of failing.
    if ((res.status === 404 || res.status === 409) && offered.length) {
      const peek = await res.clone().json().catch(() => ({}));
      if (/NO_COMPATIBLE_MODEL/.test(peek.error?.message ?? peek.message ?? "")) {
        offered = [];
        res = await post();
        if (res.ok) process.stderr.write("This model cannot use tools, so it answers in text only (no file or command actions).\n");
      }
    }
  } catch (error) {
    if (signal.aborted) throw error;
    throw new CliError("Cannot reach the platform. Start it with: rawaq start", 2);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const detail = body.error?.message ?? body.message ?? "";
    if (res.status === 401) throw new CliError("The terminal key was rejected. Run /key to create a new one.", 2);
    throw new CliError(/NO_COMPATIBLE_MODEL/.test(detail ?? "") ? String(model).startsWith("paid:") ? "No paid model is available. Paid models are off until they are enabled and priced under Settings, Paid models." : "No free model is ready. In the web console open Providers, press Test connection, then enable a model in Models. A connection test stays valid for 5 minutes." : `Gateway error ${res.status}${detail ? `: ${detail}` : ""}`, 2);
  }
  const reader = res.body.getReader(); const decoder = new TextDecoder();
  let buffer = ""; let content = ""; let finish = null; let used = null; const calls = [];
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
        if (json.error) throw new CliError(`Model error: ${json.error.message ?? json.error.code ?? "unknown"}`, 2);
        if (json.model) used = json.model;
        const choice = json.choices?.[0]; if (!choice) continue;
        const delta = choice.delta ?? {};
        if (delta.content) { content += delta.content; onText(delta.content); }
        for (const part of delta.tool_calls ?? []) {
          const index = part.index ?? 0;
          if (!calls[index]) calls[index] = { id: "", name: "", args: "" };
          if (part.id) calls[index].id = part.id;
          if (part.function?.name) calls[index].name += part.function.name;
          if (part.function?.arguments) calls[index].args += part.function.arguments;
        }
        if (choice.finish_reason) finish = choice.finish_reason;
      }
    }
  }
  return { content, calls: calls.filter(Boolean), finish, model: used };
}

function trim(messages) {
  const size = () => messages.reduce((n, m) => n + JSON.stringify(m).length, 0);
  while (size() > MAX_CONTEXT_CHARS && messages.length > 2) {
    messages.splice(1, 1);
    while (messages.length > 2 && messages[1].role !== "user") messages.splice(1, 1); // never leave an orphan tool message
  }
}

const systemPrompt = (cwd, tools) => `You are the RawaQ AI Platform assistant running inside the user's terminal. Working directory: ${cwd}.${tools ? " You may use list_dir, read_file, write_file and run_command inside that directory; writes and commands need the user's approval each time. Never read or print secrets, keys or .env files. Prefer small, reversible changes and explain what you changed." : " No tools are available in this session."} Be concise and accurate. If you are unsure, say so.`;

async function runTurn(ctx, text) {
  const mark = ctx.messages.length;
  ctx.messages.push({ role: "user", content: text });
  const abort = new AbortController(); ctx.abort = abort; ctx.busy = true;
  try {
    for (let step = 0; step < MAX_STEPS; step += 1) {
      trim(ctx.messages);
      const wait = ctx.plain ? { stop() {} } : spinner("thinking"); let first = true;
      const md = new MarkdownStream((w) => process.stdout.write(w), ctx.plain);
      let result;
      try {
        result = await streamChat({ state: ctx.state, model: ctx.model, messages: ctx.messages, tools: ctx.tools, signal: abort.signal, onText: (t) => { if (first) { wait.stop(); first = false; } md.push(t); } });
      } finally { wait.stop(); md.end(); }
      if (!result.calls.length) {
        ctx.messages.push({ role: "assistant", content: result.content });
        if (ctx.plain) { if (result.content && !result.content.endsWith("\n")) out(); } else out(c.dim(`  ${result.model ?? ctx.model}`));
        return;
      }
      const calls = result.calls.map((call) => ({ ...call, id: call.id || `call_${randomBytes(4).toString("hex")}` }));
      ctx.messages.push({ role: "assistant", content: result.content || null, tool_calls: calls.map((call) => ({ id: call.id, type: "function", function: { name: call.name, arguments: call.args || "{}" } })) });
      for (const call of calls) {
        let args; try { args = JSON.parse(call.args || "{}"); } catch { args = null; }
        if (!ctx.plain) out(`${c.accent("●")} ${c.bold(call.name)} ${c.dim(args ? String(args.path ?? args.command ?? "").slice(0, 80) : "")}`);
        const reply = args ? await runTool(call.name, args, { root: ctx.cwd, approve: ctx.approve }) : "Error: the tool arguments were not valid JSON.";
        if (!ctx.plain) out(c.dim(`  ${reply.split("\n")[0].slice(0, 100)}`));
        ctx.messages.push({ role: "tool", tool_call_id: call.id, content: reply });
      }
    }
    out(c.yellow(`Stopped after ${MAX_STEPS} tool steps in one turn. Send a message to continue.`));
  } catch (error) {
    ctx.messages.length = mark; // drop the unfinished turn so the conversation stays valid
    if (abort.signal.aborted) { out(c.dim("\nCancelled. This turn was discarded.")); return; }
    throw error;
  } finally { ctx.busy = false; ctx.abort = null; }
}

async function saveSession(ctx) {
  if (ctx.messages.length < 2) return;
  const dir = sessionsDir(ctx.state.projectId);
  await writePrivate(join(dir, `${ctx.id}.json`), JSON.stringify({ id: ctx.id, cwd: ctx.cwd, model: ctx.model, updatedAt: new Date().toISOString(), messages: ctx.messages.slice(1) }));
}

async function listSessions(projectId) {
  const dir = sessionsDir(projectId);
  let names = []; try { names = (await readdir(dir)).filter((n) => n.endsWith(".json")); } catch { return []; }
  const items = (await Promise.all(names.map((n) => readJson(join(dir, n))))).filter(Boolean);
  return items.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

const HELP = `Commands
  /help                 this list
  /model [name|list]    show, set or list models (auto = best free model)
  /tools [on|off]       file and command tools (writes and commands ask you first)
  /clear                start a new conversation
  /sessions             recent conversations of this project
  /resume [id]          continue a saved conversation
  /status               platform services
  /start  /stop         start or stop the local platform
  /login  /key          sign in again / create a new terminal key
  /skills /roles /plugins /agents /approvals   same as the rawaq commands
  /exit                 leave (Ctrl+D also works)
End a line with \\ to continue on the next line. Ctrl+C cancels a reply.`;

const PASSTHROUGH = {
  status: () => commands.status(), start: () => commands.start([]), stop: () => commands.stop(),
  skills: (a) => remote.skills(a), roles: (a) => remote.roles(a), plugins: (a) => remote.plugins(a), agents: (a) => remote.agents(a), approvals: (a) => remote.approvals(a)
};

export async function chat(args) {
  const opts = parseChatArgs(args);
  if (!(await commands.isRunning())) {
    // Start-up messages go to stderr in print mode so scripts only receive the reply.
    const write = process.stdout.write.bind(process.stdout);
    if (opts.print !== null) process.stdout.write = process.stderr.write.bind(process.stderr);
    try { out(c.dim("Starting the platform...")); await commands.start(["--no-open"]); }
    finally { process.stdout.write = write; }
  }
  const state = await credentials();
  const model = opts.model ?? state.model ?? "auto";
  const cwd = process.cwd();

  if (opts.print !== null) { // non-interactive: read-only tools, nobody can approve writes
    let prompt = opts.print;
    if (!process.stdin.isTTY) prompt = `${prompt}\n${await new Promise((done) => { let t = ""; process.stdin.on("data", (d) => { t += d; }).on("end", () => done(t)); })}`.trim();
    if (!prompt) throw new CliError('Usage: rawaq -p "your question"', 2);
    const ctx = { state, model, cwd, plain: true, tools: opts.tools ? READ_ONLY_TOOLS : [], approve: async () => false, messages: [{ role: "system", content: systemPrompt(cwd, opts.tools) }] };
    ctx.id = randomBytes(5).toString("hex");
    if (opts.resume) {
      const saved = (await listSessions(state.projectId)).find((s) => opts.resume === "latest" || s.id === opts.resume);
      if (!saved) throw new CliError("No saved conversation found.", 2);
      ctx.id = saved.id; ctx.messages.push(...saved.messages);
    }
    await runTurn(ctx, prompt);
    await saveSession(ctx);
    return;
  }

  if (!process.stdin.isTTY) throw new CliError("The interactive session needs a terminal. Use: rawaq -p \"question\"", 2);
  const history = (await readFile(historyFile(), "utf8").catch(() => "")).split("\n").filter(Boolean).reverse().slice(0, 500);
  const COMMANDS = [
    ["/help", "Show all commands"], ["/models", "List the free models you can use"], ["/model", "Show or set the model, e.g. /model auto"],
    ["/tools", "Turn file and command tools on or off"], ["/clear", "Start a new conversation"], ["/sessions", "Saved conversations"],
    ["/resume", "Continue a saved conversation"], ["/status", "Platform and service status"], ["/start", "Start the platform"], ["/stop", "Stop the platform"],
    ["/skills", "Skills"], ["/roles", "Roles"], ["/plugins", "Plugins"], ["/agents", "Agents"], ["/approvals", "Actions waiting for approval"],
    ["/login", "Sign in again"], ["/key", "Create a new key for this terminal"], ["/exit", "Leave"]
  ];
  const slash = COMMANDS.map(([n]) => n);
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true, history, historySize: 500, completer: (line) => [line.startsWith("/") ? slash.filter((s) => s.startsWith(line)) : [], line] });
  const MENU_ROWS = Math.min(COMMANDS.length, 8) + 1;
  const width = () => Math.max(Math.min((process.stdout.columns ?? 80) - 2, 100), 20);
  const rule = () => c.dim("─".repeat(width()));
  let sel = 0; let lastTyped = "";
  const hitsFor = (typed) => (typed.startsWith("/") && !typed.includes(" ") ? COMMANDS.filter(([n]) => n.startsWith(typed)) : []);
  const drawMenu = () => {
    const typed = rl.line ?? "";
    if (typed !== lastTyped) { sel = 0; lastTyped = typed; }
    const hits = hitsFor(typed);
    sel = Math.min(sel, Math.max(hits.length - 1, 0));
    const first = Math.max(0, Math.min(sel - (MENU_ROWS - 2), hits.length - (MENU_ROWS - 1)));
    const body = hits.slice(first, first + MENU_ROWS - 1).map(([n, d], i) => (first + i === sel ? `${c.accent("›")} ${c.bold(c.accent(n.padEnd(11)))} ${d}` : `  ${n.padEnd(11)} ${c.dim(d)}`)).join("\n");
    process.stdout.write(`\x1b7\x1b[2B\r\x1b[J${body}\x1b8`);
  };
  const member = (name) => { for (let p = rl; p; p = Object.getPrototypeOf(p)) { if (name in Object(p) && Object.prototype.hasOwnProperty.call(p, name)) return name; const sym = Object.getOwnPropertySymbols(p).find((k) => k.description === name); if (sym) return sym; } return null; };
  const TTY = member("_ttyWrite"); const REFRESH = member("_refreshLine");
  const baseWrite = TTY ? rl[TTY].bind(rl) : null;
  if (baseWrite) rl[TTY] = (chunk, key) => {
    const hits = hitsFor(rl.line ?? "");
    if (hits.length && key) {
      if (key.name === "up" || key.name === "down") { sel = (sel + (key.name === "down" ? 1 : hits.length - 1)) % hits.length; drawMenu(); return; }
      if (key.name === "tab" || (key.name === "return" && rl.line !== hits[sel][0])) {
        rl.line = hits[sel][0]; rl.cursor = rl.line.length; lastTyped = rl.line;
        if (key.name === "tab") { rl[REFRESH](); drawMenu(); return; }
      }
    }
    baseWrite(chunk, key);
  };
  process.stdin.on("keypress", () => setImmediate(drawMenu));
  const closed = new Promise((done) => rl.once("close", done));
  let allowWrites = false; let armed = false;

  const ctx = {
    state, model, cwd, plain: false, id: randomBytes(5).toString("hex"), tools: opts.tools ? TOOL_DEFINITIONS : [], busy: false, abort: null,
    messages: [{ role: "system", content: systemPrompt(cwd, opts.tools) }],
    approve: async ({ title, detail }) => {
      const isWrite = title.startsWith("Write");
      if (isWrite && allowWrites) return true;
      out(`\n${c.yellow("Approval needed")} ${c.bold(title)}\n${detail.split("\n").map((l) => c.dim(`  ${l}`)).join("\n")}`);
      const answer = (await rl.question(`${isWrite ? "Allow? [y]es / [n]o / [a]lways for writes this session: " : "Allow? [y]es / [n]o: "}`)).trim().toLowerCase();
      if (isWrite && answer === "a") { allowWrites = true; return true; }
      return answer === "y" || answer === "yes";
    }
  };

  if (opts.resume) {
    const saved = (await listSessions(state.projectId)).find((s) => opts.resume === "latest" || s.id === opts.resume);
    if (!saved) throw new CliError("No saved conversation found. See /sessions.", 2);
    Object.assign(ctx, { id: saved.id, model: saved.model ?? model }); ctx.messages.push(...saved.messages);
  }

  out(banner({ version: VERSION, lines: [`${c.green("FREE")} models · ${c.bold(ctx.model)} · ${state.projectName}`, c.dim(`${cwd}`), c.dim("© 2027 RawaQ AI Platform · by Mr. Joe · Apache-2.0")] }));
  out(c.dim("Type / to see the commands. Replies appear under your message; files and commands need your OK first."));

  const bye = async () => {
    await saveSession(ctx).catch(() => {});
    await writePrivate(historyFile(), [...(rl.history ?? [])].reverse().join("\n")).catch(() => {});
    rl.close();
  };
  rl.on("SIGINT", () => {
    if (ctx.busy) { ctx.abort?.abort(); return; }
    if (rl.line) { rl.write(null, { ctrl: true, name: "u" }); return; }
    if (armed) { void bye(); return; }
    armed = true; out(c.dim("\nPress Ctrl+C again or type /exit to leave."));
    rl.prompt(true);
  });

  for (;;) {
    let line;
    try {
      // The input sits between two rules; room is reserved below for the command list.
      process.stdout.write(`${rule()}\n\n${rule()}${"\n".repeat(MENU_ROWS)}\x1b[${MENU_ROWS + 1}A`);
      line = await Promise.race([rl.question(`${c.accent("›")} `), closed.then(() => null)]);
    } catch { break; }
    process.stdout.write("\x1b[1B\r\x1b[J");
    if (line === null) break;
    armed = false;
    while (line.endsWith("\\")) { const more = await Promise.race([rl.question(c.dim("… ")), closed.then(() => null)]); if (more === null) break; line = `${line.slice(0, -1)}\n${more}`; }
    line = line.trim();
    if (!line) continue;
    try {
      if (line.startsWith("/")) {
        const [name, ...rest] = line.slice(1).split(/\s+/);
        if (name === "exit" || name === "quit") break;
        else if (name === "help") out(HELP);
        else if (name === "clear") { await saveSession(ctx); ctx.messages = [ctx.messages[0]]; ctx.id = randomBytes(5).toString("hex"); out(c.dim("New conversation.")); }
        else if (name === "tools") {
          if (rest[0] === "off") ctx.tools = []; else if (rest[0] === "on") ctx.tools = TOOL_DEFINITIONS; else if (rest[0]) throw new CliError("Usage: /tools [on|off]", 2);
          ctx.messages[0] = { role: "system", content: systemPrompt(cwd, ctx.tools.length > 0) };
          out(`Tools ${ctx.tools.length ? "on" : "off"}.`);
        } else if (name === "model" || name === "models") {
          if (name === "models" || rest[0] === "list") {
            const res = await fetch(`${state.base}/v1/models`, { headers: { authorization: `Bearer ${state.key}` }, signal: AbortSignal.timeout(20000) });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) throw new CliError(`Cannot list models (${res.status}).`, 2);
            (body.data ?? []).forEach((m) => out(`  ${m.id}`));
          } else if (rest[0]) { ctx.model = rest[0]; await writePrivate(stateFile(), JSON.stringify({ ...state, model: ctx.model })); out(`Model: ${ctx.model}`); } else out(`Model: ${ctx.model}`);
        } else if (name === "sessions") {
          const items = await listSessions(state.projectId);
          if (!items.length) out(c.dim("No saved conversations yet.")); else items.slice(0, 15).forEach((s) => out(`  ${s.id}  ${String(s.updatedAt).slice(0, 16)}  ${(s.messages.find((m) => m.role === "user")?.content ?? "").toString().slice(0, 60)}`));
        } else if (name === "resume") {
          const saved = (await listSessions(state.projectId)).find((s) => !rest[0] || s.id === rest[0]);
          if (!saved) throw new CliError("No such conversation. See /sessions.", 2);
          await saveSession(ctx); ctx.id = saved.id; ctx.model = saved.model ?? ctx.model; ctx.messages = [ctx.messages[0], ...saved.messages];
          out(c.dim(`Resumed ${saved.id} (${saved.messages.length} messages).`));
        } else if (name === "login") await remote.login([]);
        else if (name === "key") {
          await rm(stateFile(), { force: true });
          const fresh = await setup(state.base); Object.assign(state, fresh); out("New terminal key created and stored privately.");
        } else if (PASSTHROUGH[name]) await PASSTHROUGH[name](rest);
        else out(c.yellow(`Unknown command /${name}. Type /help.`));
      } else {
        await runTurn(ctx, line);
        await saveSession(ctx).catch(() => {});
      }
    } catch (error) {
      out(c.red(error instanceof CliError || error?.message ? error.message : String(error)));
    }
  }
  await bye();
}
