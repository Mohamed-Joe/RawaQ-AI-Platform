// Interactive terminal session: `rawaq` (chat with the free models through the platform gateway) and `rawaq -p "..."`.
// All model traffic goes to the local gateway (/v1/chat/completions, free models only). Nothing talks to a provider directly.
import { profileProject, describeProject } from "./project.js";
import { createLocalAgent, listLocalAgents } from "./local-agents.js";
import { generateMedia } from "./media.js";
import { createInterface } from "node:readline/promises";
import { chmod, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { join, dirname, resolve, sep } from "node:path";
import { execTool, toolName } from "./external-tools.js";
import { CliError, VERSION, apiUrl, ensureDirs, paths, requireConfig } from "./core.js";
import * as remote from "./remote.js";
import * as commands from "./commands.js";
import { readAttachment, readWebPage } from "./attach.js";
import { loadMemory, remember, saveMemory } from "./memory.js";
import { signature } from "./signature.js";
import { MarkdownStream, banner, bubble, c, color, fit, gradient, frameWidth, notice, panel, section, spinner, table } from "./ui.js";
import { compose } from "./composer.js";
import { applyUpdate, checkUpdate } from "./update.js";
import { FOLDERS, ensureUserDir, folder, listSkills, readSettings, readSkill, saveDownload, saveSettings } from "./userdir.js";
import { allAgents, modelFor, suggestAgent } from "./personas.js";
import { READ_ONLY_TOOLS, TOOL_DEFINITIONS, runTool } from "./tools.js";
import { T } from "./i18n.js";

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
    else throw new CliError(T("Unknown option '{0}'. Usage: rawaq [--model M] [--resume [id]] [--no-tools] | rawaq -p \"prompt\"", a), 2);
  }
  return opts;
}

// The Terminal and the Desktop app belong to the platform, not to a user project: their keys live in
// one reserved workspace that the console never lists as a project.
async function clientWorkspace() {
  const found = (await remote.sessionApi("GET", "/api/v1/projects?scope=clients&limit=1")).items?.[0];
  return found ?? remote.sessionApi("POST", "/api/v1/projects", { name: T("RawaQ clients"), key: "RAWAQ_CLIENTS", description: T("Access keys for the Terminal and the Desktop app.") });
}

// One-time setup: sign in and create a key for the terminal (shown once, stored privately).
async function setup(base) {
  if ((await remote.loadSession()) && !(await remote.sessionApi("GET", "/api/v1/projects?limit=1").then(() => true, () => false))) await remote.localSignIn();
  if (!(await remote.loadSession())) {
    if (await remote.localSignIn()) out(c.dim(T("Signed in automatically as this computer's owner. Creating a key for this terminal...")));
    else if (!process.stdin.isTTY) throw new CliError(T("Not set up yet. Run 'rawaq' once in an interactive terminal."), 2);
    else { out(`\n${c.bold(T("First run"))}: sign in once with your owner username and password so this terminal can get its own key.\n`); await remote.login([]); }
  }
  const project = await clientWorkspace();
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
    if (error instanceof TypeError) throw new CliError(T("The platform is not running. Start it with: rawaq start"), 2);
    throw error;
  }
}

// Used by the desktop chat: the same local sign-in, project and key as the terminal, with no prompts. Prints one JSON line.
export async function chatKey(args = []) { process.stdout.write(JSON.stringify(await gatewayKey(args)) + "\n"); }

export async function gatewayKey(args = []) {
  const client = args[0] === "desktop" ? "desktop" : "terminal";
  const file = client === "desktop" ? join(paths().root, "chat-desktop.json") : stateFile();
  const base = apiUrl(await requireConfig());
  const saved = await readJson(file);
  if (saved?.key && saved.base === base) return { base, key: saved.key, project: saved.projectName };
  let project;
  try { if (!(await remote.loadSession())) throw new CliError("no session", 2); project = await clientWorkspace(); } catch (error) {
    if (!(error instanceof CliError) || error.exitCode !== 2) throw error;
    if (!(await remote.localSignIn())) throw new CliError(T("Could not sign in on this computer. Open the web console once with 'rawaq open'."), 2);
    project = await clientWorkspace();
  }
  const created = await remote.sessionApi("POST", `/api/v1/projects/${project.id}/api-keys`, { name: `${client}-${hostname()}`.slice(0, 80) });
  const state = { base, projectId: project.id, projectName: project.name ?? project.id, key: created.key, model: "auto" };
  await writePrivate(file, JSON.stringify(state));
  return { base, key: state.key, project: state.projectName };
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
    throw new CliError(T("Cannot reach the platform. Start it with: rawaq start"), 2);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const detail = body.error?.message ?? body.message ?? "";
    if (res.status === 401) throw new CliError(T("The terminal key was rejected. Run /key to create a new one."), 2);
    throw new CliError(/NO_COMPATIBLE_MODEL/.test(detail ?? "") ? String(model).startsWith("paid:") ? T("No paid model is available. Paid models are off until they are enabled and priced under Settings, Paid models.") : T("No free model is ready. In the web console add a provider key under Providers and enable a free model under Models.") : T("Gateway error {0}{1}", res.status, detail ? `: ${detail}` : ""), 2);
  }
  const reader = res.body.getReader(); const decoder = new TextDecoder();
  let buffer = ""; let content = ""; let finish = null; let used = null; let usage = null; const calls = [];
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
        if (json.error) throw new CliError(T("Model error: {0}", json.error.message ?? json.error.code ?? "unknown"), 2);
        if (json.model) used = json.model;
        if (json.usage) usage = json.usage;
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
  return { content, calls: calls.filter(Boolean), finish, model: used, usage };
}

function trim(messages) {
  const size = () => messages.reduce((n, m) => n + JSON.stringify(Array.isArray(m.content) ? { ...m, content: m.content.filter((part) => part.type === "text") } : m).length, 0);
  while (size() > MAX_CONTEXT_CHARS && messages.length > 2) {
    messages.splice(1, 1);
    while (messages.length > 2 && messages[1].role !== "user") messages.splice(1, 1); // never leave an orphan tool message
  }
}

// Built-in agents always; your own agents and skills when the platform answers.
let libraryCache = null;
async function library() {
  if (libraryCache) return libraryCache;
  const platform = await remote.library().catch(() => null);
  const found = { agents: allAgents(platform?.agents, await listLocalAgents()), skills: platform?.skills ?? [], offline: !platform };
  if (platform) libraryCache = found;
  return found;
}

const systemPrompt = (cwd, tools) => `You are the RawaQ AI Platform assistant running inside the user's terminal. Working directory: ${cwd}.${tools ? " You may use list_dir, read_file, write_file and run_command inside that directory; writes and commands need the user's approval each time. Never read or print secrets, keys or .env files. Prefer small, reversible changes and explain what you changed." : " No tools are available in this session."} Be concise and accurate. If you are unsure, say so.`;

async function runTurn(ctx, text) {
  const mark = ctx.messages.length;
  const files = ctx.attachments?.splice(0) ?? [];
  const full = [text, ...files.map((f) => f.note)].join("\n\n");
  const pictures = files.flatMap((f) => f.pictures).slice(0, 4);
  ctx.messages.push({ role: "user", content: pictures.length ? [{ type: "text", text: full }, ...pictures.map((url) => ({ type: "image_url", image_url: { url } }))] : full });
  const sent = ctx.messages[mark];
  if (pictures.length && !ctx.plain) out(c.dim("  Pictures attached: a free model that can see them is chosen for this message."));
  await remember(text).then((kept) => { if (kept && !ctx.plain) out(c.dim("  Saved to memory. /memory shows it.")); }).catch(() => {});
  const picked = ctx.agent === "off" ? null : ctx.agent === "auto" ? suggestAgent(text) : (await library()).agents.find((a) => a.key === ctx.agent) ?? null;
  if (picked && !ctx.plain) out(c.dim(`  Agent: ${picked.name}`));
  const project = picked && ctx.tools.length ? await profileProject(ctx.cwd).then(describeProject).catch(() => "") : "";
  const extra = [picked ? `You are working as the agent "${picked.name}".\n${picked.instructions}` : "", project, await recall(ctx).catch(() => "")].filter(Boolean).join("\n\n");
  const outgoing = () => (extra ? [{ ...ctx.messages[0], content: `${ctx.messages[0].content}\n\n${extra}` }, ...ctx.messages.slice(1)] : ctx.messages);
  const abort = new AbortController(); ctx.abort = abort; ctx.busy = true;
  try {
    for (let step = 0; step < MAX_STEPS; step += 1) {
      trim(ctx.messages);
      const wait = ctx.plain ? { stop() {} } : spinner(T("Thinking")); let first = true;
      const md = new MarkdownStream((w) => process.stdout.write(w), ctx.plain);
      let result;
      try {
        result = await streamChat({ state: ctx.state, model: pictures.length ? "auto" : modelFor(ctx.model, picked), messages: outgoing(), tools: ctx.tools, signal: abort.signal, onText: (t) => { if (first) { wait.stop(); first = false; } md.push(t); } });
      } finally { wait.stop(); md.end(); }
      if (ctx.stats) { const u = result.usage ?? {}; ctx.stats.in += u.prompt_tokens ?? 0; ctx.stats.out += u.completion_tokens ?? 0; ctx.stats.last = u.total_tokens ?? 0; ctx.stats.used = result.model ?? ctx.stats.used; }
      if (!result.calls.length) {
        ctx.messages.push({ role: "assistant", content: result.content });
        if (ctx.plain) { if (result.content && !result.content.endsWith("\n")) out(); } else out(c.dim(`  ${result.model ?? ctx.model} · ${new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}\n`));
        return;
      }
      const calls = result.calls.map((call) => ({ ...call, id: call.id || `call_${randomBytes(4).toString("hex")}` }));
      ctx.messages.push({ role: "assistant", content: result.content || null, tool_calls: calls.map((call) => ({ id: call.id, type: "function", function: { name: call.name, arguments: call.args || "{}" } })) });
      for (const call of calls) {
        let args; try { args = JSON.parse(call.args || "{}"); } catch { args = null; }
        if (!ctx.plain) out(`\n${fit(`${c.green("●")} ${c.bold(call.name)}${c.dim(`(${args ? String(args.path ?? args.command ?? "").replace(/\s+/g, " ") : ""})`)}`, frameWidth())}`);
        const reply = args ? await runTool(call.name, args, { root: ctx.cwd, approve: ctx.approve }) : T("Error: the tool arguments were not valid JSON.");
        if (!ctx.plain) { const got = reply.split("\n"); out(c.dim(fit(`  ⎿ ${got[0]}${got.length > 1 ? `  (+${got.length - 1} lines)` : ""}`, frameWidth()))); }
        ctx.messages.push({ role: "tool", tool_call_id: call.id, content: reply });
      }
    }
    out(c.yellow(T("Stopped after {0} tool steps in one turn. Send a message to continue.", MAX_STEPS)));
  } catch (error) {
    ctx.messages.length = mark; // drop the unfinished turn so the conversation stays valid
    if (abort.signal.aborted) { out(c.dim("\nCancelled. This turn was discarded.")); return; }
    throw error;
  } finally {
    ctx.busy = false; ctx.abort = null;
    if (Array.isArray(sent.content)) sent.content = sent.content[0].text; // pictures are sent once and not stored
  }
}

async function saveSession(ctx) {
  if (ctx.messages.length < 2) return;
  const dir = sessionsDir(ctx.state.projectId);
  const { title, hidden } = (await readJson(join(dir, `${ctx.id}.json`))) ?? {};
  await writePrivate(join(dir, `${ctx.id}.json`), JSON.stringify({ title, hidden, id: ctx.id, cwd: ctx.cwd, model: ctx.model, updatedAt: new Date().toISOString(), messages: ctx.messages.slice(1) }));
}

async function listSessions(projectId) {
  const dir = sessionsDir(projectId);
  let names = []; try { names = (await readdir(dir)).filter((n) => n.endsWith(".json")); } catch { return []; }
  const items = (await Promise.all(names.map((n) => readJson(join(dir, n))))).filter(Boolean);
  return items.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

// What the model is told besides the conversation: saved memory and earlier topics from this folder.
async function recall(ctx) {
  const memory = await loadMemory();
  if (!memory.enabled || !ctx.state.projectId) return "";
  const earlier = (await listSessions(ctx.state.projectId)).filter((s) => s.cwd === ctx.cwd && s.id !== ctx.id && !s.archived && !s.hidden).slice(0, 5)
    .map((s) => String(s.messages.find((m) => m.role === "user")?.content ?? "").replace(/\s+/g, " ").slice(0, 120)).filter(Boolean);
  return [memory.items.length ? `Things the user asked you to remember:\n${memory.items.map((i) => `- ${i.text}`).join("\n")}` : "",
    earlier.length ? `Topics of earlier conversations in this folder:\n${earlier.map((t) => `- ${t}`).join("\n")}` : ""].filter(Boolean).join("\n\n");
}

const HELP = [
  [T("Conversation"), [["/new, /clear", T("start a new conversation")], ["/sessions [archived|hidden]", T("saved conversations")], ["/resume [id]", T("continue a saved conversation")], ["/history", T("read the whole conversation")], ["/rename <title>", T("rename this conversation")], ["/archive [id|all]", T("move this, one or all to the archive")], ["/hide [id]", T("hide this or one conversation")], ["/restore <id>", T("bring back an archived or hidden one")], ["/delete <id>", T("delete a saved conversation")], ["/save [name]", T("save the last answer to downloads")]]],
  [T("Model and input"), [["/model [name|list]", T("show, set or list models (auto = best free model)")], ["/agent [name|auto|off]", T("choose the agent for this folder")], ["/agent new <name>", T("create an agent from its name")], ["/project [path]", T("what a project is made of and what it needs")], ["/image <text>, /video <text>", T("make one with your paid models")], ["/retry", T("send your last message again")], ["/mode auto|fast|quality", T("choose speed or the best answer")], ["/attach <file>", T("add a file, picture or video to the next message")], ["/web <address>", T("read a web page into the next message")], ["/tools [on|off]", T("file and command tools (writes and commands ask first)")], ["/memory [add|forget|on|off|clear]", T("what RawaQ AI remembers")]]],
  [T("Workspace"), [["/folders", T("your RawaQ folder")], ["/skill [name]", T("list your skills, or use one")], ["/skills /roles /plugins /agents /approvals", T("same as the rawaq commands")]]],
  [T("Platform"), [["/status", T("platform services")], ["/start /stop", T("start or stop the local platform")], ["/console /settings", T("open the web console")], ["/login /key", T("sign in again, or a new terminal key")], ["/update", T("check for a new version")], ["/exit", T("leave (Ctrl+D also works)")]]]
];
const helpText = () => `${HELP.map(([title, rows]) => `${section(title)}\n${table(rows.map(([n, d]) => [c.accent(n), d]))}`).join("\n")}\n\n${c.dim(T("End a line with \\ to continue on the next line. Ctrl+C cancels a reply."))}`;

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
    try { out(c.dim(T("Starting the platform..."))); await commands.start(["--no-open"]); }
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
      if (!saved) throw new CliError(T("No saved conversation found."), 2);
      ctx.id = saved.id; ctx.messages.push(...saved.messages);
    }
    await runTurn(ctx, prompt);
    await saveSession(ctx);
    return;
  }

  if (!process.stdin.isTTY) throw new CliError(T("The interactive session needs a terminal. Use: rawaq -p \"question\""), 2);
  const history = (await readFile(historyFile(), "utf8").catch(() => "")).split("\n").filter(Boolean).reverse().slice(0, 500);
  const COMMANDS = [
    ["/help", T("Show all commands")], ["/lang", T("Show or change the language")], ["/models", T("List the free models you can use")], ["/model", T("Show or set the model, e.g. /model auto")],
    ["/mode", T("Speed or quality: /mode auto, fast or quality")], ["/agent", T("Choose the agent for this folder")], ["/retry", T("Send your last message again")], ["/project", T("What this project is made of and needs")], ["/image", T("Make an image (paid)")], ["/video", T("Make a video (paid)")], ["/new", T("Start a new conversation")], ["/console", T("Open the web console")], ["/settings", T("Open the settings in the web console")],
    ["/tools", T("Turn file and command tools on or off")], ["/clear", T("Start a new conversation")], ["/sessions", T("Saved conversations")],
    ["/resume", T("Continue a saved conversation")], ["/archive", T("Archive conversations")], ["/delete", T("Delete a saved conversation")], ["/attach", T("Add a file, picture or video")], ["/web", T("Read a web page: /web <address>")], ["/update", T("Check for a new version")], ["/history", T("Read the whole conversation")], ["/folders", T("Your RawaQ folder")], ["/skill", T("Use a skill from your folder")], ["/save", T("Save the last answer to downloads")], ["/rename", T("Rename this conversation")], ["/hide", T("Hide a conversation")], ["/restore", T("Bring back a hidden or archived one")], ["/memory", T("What RawaQ AI remembers")], ["/status", T("Platform and service status")], ["/start", T("Start the platform")], ["/stop", T("Stop the platform")],
    ["/skills", T("Skills")], ["/roles", T("Roles")], ["/plugins", T("Plugins")], ["/agents", T("Agents")], ["/opencode", T("Run OpenCode on a task (installed from the web console)")], ["/cline", T("Run Cline on a task (installed from the web console)")], ["/approvals", T("Actions waiting for approval")],
    ["/login", T("Sign in again")], ["/key", T("Create a new key for this terminal")], ["/exit", T("Leave")]
  ];
  const slash = COMMANDS.map(([n]) => n);
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true, history, historySize: 500, completer: (line) => [line.startsWith("/") ? slash.filter((s) => s.startsWith(line)) : [], line] });
  const MENU_ROWS = Math.min(COMMANDS.length, 8) + 1;
  const width = () => Math.max((process.stdout.columns ?? 80) - 2, 20);
  const rule = () => c.dim("─".repeat(width()));
  let sel = 0; let lastTyped = "";
  // Search by name first, then by any word of the description.
  const hitsFor = (typed) => {
    if (!typed.startsWith("/") || typed.includes(" ")) return [];
    const q = typed.slice(1).toLowerCase();
    const byName = COMMANDS.filter(([n]) => n.startsWith(typed)).sort(([a], [b]) => Number(b === typed) - Number(a === typed));
    return [...byName, ...COMMANDS.filter(([n, d]) => !byName.some(([b]) => b === n) && q.length > 1 && `${n} ${d}`.toLowerCase().includes(q))];
  };
  let picking = null; let atPrompt = false;
  // The bar under the input: chosen model, the model that answered, tokens, tools and the time.
  const statusBar = () => {
    const { in: sent, out: got, last, used } = ctx.stats;
    const parts = [T("model {0}", ctx.model), used && used !== ctx.model ? T("answered by {0}", used) : "", T("tokens {0} (in {1}, out {2}, last {3})", (sent + got).toLocaleString("en-US"), sent.toLocaleString("en-US"), got.toLocaleString("en-US"), last.toLocaleString("en-US")), T("tools {0}", ctx.tools.length ? "on" : "off"), new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })];
    const lines = [""];
    for (const part of parts.filter(Boolean)) {
      const now = lines[lines.length - 1];
      if (now && now.length + part.length + 3 > width()) lines.push(part); else lines[lines.length - 1] = now ? `${now} │ ${part}` : part;
    }
    return lines.map((line) => c.dim(line.slice(0, width()))).join("\n");
  };
  const drawMenu = () => {
    if (picking || !atPrompt) return;
    const typed = rl.line ?? "";
    if (typed !== lastTyped) { sel = 0; lastTyped = typed; }
    const hits = hitsFor(typed);
    sel = Math.min(sel, Math.max(hits.length - 1, 0));
    const first = Math.max(0, Math.min(sel - (MENU_ROWS - 2), hits.length - (MENU_ROWS - 1)));
    const body = hits.slice(first, first + MENU_ROWS - 1).map(([n, d], i) => (first + i === sel ? `${c.accent("›")} ${c.bold(c.accent(n.padEnd(11)))} ${d}` : `  ${n.padEnd(11)} ${c.dim(d)}`)).join("\n");
    process.stdout.write(`\x1b7\x1b[2B\r\x1b[J${body || statusBar()}\x1b8`);
  };
  const member = (name) => { for (let p = rl; p; p = Object.getPrototypeOf(p)) { if (name in Object(p) && Object.prototype.hasOwnProperty.call(p, name)) return name; const sym = Object.getOwnPropertySymbols(p).find((k) => k.description === name); if (sym) return sym; } return null; };
  const TTY = member("_ttyWrite"); const REFRESH = member("_refreshLine");
  const baseWrite = TTY ? rl[TTY].bind(rl) : null;
  if (baseWrite) rl[TTY] = (chunk, key) => {
    if (picking) { picking(key ?? {}, chunk); return; }
    if (ctx.busy && key?.name === "escape") { ctx.abort?.abort(); return; }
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
  // A list chosen with the arrows and Enter. Esc or Ctrl+C returns null; a shortcut letter picks at once.
  async function choose(title, options) {
    if (!baseWrite) {
      options.forEach(([label], i) => out(`  ${i + 1}) ${label}`));
      return options[Number(await rl.question(`${title} `)) - 1]?.[1] ?? null;
    }
    const rows = Math.min(options.length, 10);
    let at = 0;
    const draw = (again) => {
      const first = Math.max(0, Math.min(at - rows + 1, options.length - rows));
      const body = options.slice(first, first + rows).map(([label], i) => (first + i === at ? fit(`${c.accent("❯")} ${c.bold(c.accent(label))}`, frameWidth()) : fit(`  ${label}`, frameWidth())));
      process.stdout.write(`${again ? `\x1b[${rows + 2}A\r\x1b[J` : ""}${fit(c.bold(title), frameWidth())}\n${body.join("\n")}\n${c.dim(fit("  " + T("{0}/{1} · ↑↓ choose · Enter select · Esc cancel", at + 1, options.length), frameWidth()))}\n`);
    };
    draw(false);
    rl.resume();
    return new Promise((done) => {
      const finish = (value) => { picking = null; rl.line = ""; rl.cursor = 0; done(value); };
      picking = (key, chunk) => {
        if (key.name === "up" || key.name === "down") { at = (at + (key.name === "down" ? 1 : options.length - 1)) % options.length; draw(true); return; }
        if (key.name === "return" || key.name === "enter") return finish(options[at][1]);
        if (key.name === "escape" || (key.ctrl && key.name === "c")) return finish(null);
        const hit = options.find((option) => option[2] && option[2] === String(chunk ?? "").toLowerCase());
        if (hit) finish(hit[1]);
      };
    });
  }
  const useModel = async (id) => { ctx.model = id; await writePrivate(stateFile(), JSON.stringify({ ...state, model: id })); out(notice(T("Model: {0}", id), "ok")); };
  const closed = new Promise((done) => rl.once("close", done));
  let allowWrites = false; let armed = false;
  const clock = setInterval(() => drawMenu(), 30_000); clock.unref(); rl.once("close", () => clearInterval(clock));

  const ctx = {
    state, model, cwd, agent: state.agents?.[cwd] ?? "auto", stats: { in: 0, out: 0, last: 0, used: "" }, plain: false, id: randomBytes(5).toString("hex"), tools: opts.tools ? TOOL_DEFINITIONS : [], busy: false, abort: null,
    messages: [{ role: "system", content: systemPrompt(cwd, opts.tools) }],
    approve: async ({ title, detail }) => {
      const isWrite = title.startsWith("Write");
      if (isWrite && allowWrites) return true;
      out(`\n${panel([c.bold(title), "", ...detail.split("\n")], { title: T("Approval needed") })}`);
      const answer = await choose("Allow?", [[T("Yes"), "y", "y"], ["No", "n", "n"], ...(isWrite ? [[T("Always, for writes this session"), "a", "a"]] : [])]);
      if (isWrite && answer === "a") { allowWrites = true; return true; }
      return answer === "y";
    }
  };

  // File and command tools work only in folders the user has said they trust.
  const trustFile = join(dirname(stateFile()), "trusted-folders.json");
  async function confirmTrust() {
    const trusted = (await readJson(trustFile)) ?? [];
    if (trusted.includes(cwd)) return true;
    out(`\n${panel([c.bold(cwd), "", T("Trust this folder? RawaQ AI can read its files, and asks you before changing files or running commands."), T("Continue only if you trust these files. Your decision is saved.")], { title: T("Folder access") })}`);
    const answer = await choose(T("Trust it?"), [[T("Trust and continue"), true, "y"], [T("Chat only, without the files"), false, "n"], [T("Exit"), "exit", "e"]]);
    if (answer === "exit") { rl.close(); process.exit(0); }
    if (answer !== true) return false;
    await writePrivate(trustFile, JSON.stringify([...trusted, cwd]));
    return true;
  }

  if (opts.resume) {
    const saved = (await listSessions(state.projectId)).find((s) => opts.resume === "latest" || s.id === opts.resume);
    if (!saved) throw new CliError(T("No saved conversation found. See /sessions."), 2);
    Object.assign(ctx, { id: saved.id, model: saved.model ?? model }); ctx.messages.push(...saved.messages);
  }

  await ensureUserDir().catch(() => {});
  const latest = (await listSessions(state.projectId).catch(() => [])).filter((s) => !s.archived && !s.hidden).map((s) => String(s.title ?? s.messages.find((m) => m.role === "user")?.content ?? "")).filter(Boolean);
  const showStart = () => {
    const home = process.env.HOME && cwd.startsWith(process.env.HOME) ? `~${cwd.slice(process.env.HOME.length)}` : cwd;
    const recent = latest.slice(0, 3).map((t) => c.dim(`• ${t.replace(/\s+/g, " ").slice(0, 60)}`));
    out(banner({ version: VERSION, lines: [`${c.dim("model     ")} ${c.bold(ctx.model)}`, `${c.dim("directory ")} ${home}`, `${c.dim("access    ")} ${c.green(T("free models only"))}`], tips: [c.bold(T("Start here")), T("Type a message, or / for every command."), `${c.accent("/model")}   ${T("choose a model")}`, `${c.accent("/resume")}  ${T("continue a conversation")}`, `${c.accent("/attach")}  ${T("add a file or picture")}`, "", c.bold(T("Recent")), ...(recent.length ? recent : [c.dim(T("No saved conversations yet."))])] }));
    out(signature());
  };
  showStart();

  // A newer version is shown first, with where it comes from, and runs only if the user trusts it.
  async function offerUpdate(asked) {
    let update;
    try { update = await checkUpdate(); } catch (error) { if (asked) out(c.yellow(T("Cannot check for updates: {0}", error.message.split("\n")[0]))); return false; }
    if (!update) { if (asked) out(c.dim(T("You have the latest version."))); return false; }
    if (!asked && (await readSettings()).skippedUpdate === update.commit) return false;
    out(`\n${c.bold(T("Update available"))} · v${VERSION} → v${update.version} (${update.count} changes)\n${c.dim(T("Source: {0}", update.source))}\n${update.notes.map((n) => c.dim(`  ${n}`)).join("\n")}\n\nDo you trust these files? They will be downloaded and run on this computer.`);
    const answer = await choose("Update?", [[T("Trust and update now"), "now", "y"], [T("Skip"), "skip", "s"], [T("Skip until next version"), "never", "n"]]);
    if (answer === "never") await saveSettings({ skippedUpdate: update.commit });
    if (answer !== "now") return false;
    rl.close(); process.stdin.setRawMode?.(false);
    applyUpdate(update.commit);
    out(c.green(T("Updated. Run rawaq again.")));
    return true;
  }
  const welcomed = join(dirname(stateFile()), "welcomed");
  if ((await readFile(welcomed, "utf8").catch(() => "")) !== VERSION) {
    out(`\n${panel([T("A free-models AI assistant in your terminal and desktop, on your own computer."), "", T("{0} answers can be wrong, check the important ones. Text and files you share are sent to the model provider that answers. Never type keys or passwords into the chat.", c.bold("RawaQ AI"))], { title: T("Welcome · v{0}", VERSION) })}`);
    await writePrivate(welcomed, VERSION);
  }

  if (await offerUpdate(false)) return;

  if (ctx.tools.length && !(await confirmTrust())) {
    ctx.tools = []; ctx.messages[0] = { role: "system", content: systemPrompt(cwd, false) };
    out(c.dim(T("Folder not trusted: chat only, no file or command tools.")));
  }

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
    if (color() && baseWrite) {
      const home = process.env.HOME && cwd.startsWith(process.env.HOME) ? `~${cwd.slice(process.env.HOME.length)}` : cwd;
      line = await compose({
        history: rl.history ?? [], hits: hitsFor,
        status: () => [ctx.model, ctx.stats.used && ctx.stats.used !== ctx.model ? ctx.stats.used : "", home, T("tools {0}", ctx.tools.length ? "on" : "off"), T("{0} tokens", (ctx.stats.in + ctx.stats.out).toLocaleString("en-US"))].filter(Boolean).join(" · ")
      });
      if (line === null) break;
      if (rl.history && rl.history[0] !== line) rl.history.unshift(line.replace(/\n/g, " "));
      rl.line = ""; rl.cursor = 0;
      out(`${bubble(line)}`);
    } else try {
      // The input sits between two rules; room is reserved below for the command list.
      process.stdout.write(`${rule()}\n\n${rule()}${"\n".repeat(MENU_ROWS)}\x1b[${MENU_ROWS + 1}A`);
      const asked = rl.question(`${c.accent("›")} `);
      atPrompt = true; drawMenu();
      line = await Promise.race([asked, closed.then(() => null)]).finally(() => { atPrompt = false; });
    } catch { break; }
    if (color() && baseWrite) { /* the message box already cleared itself */ } else if (line !== null && color() && line.trim() && !line.endsWith("\\")) {
      const above = Math.max(Math.ceil((line.length + 2) / (process.stdout.columns || 80)), 1) + 1;
      process.stdout.write(`\x1b[${above}A\r\x1b[J${bubble(line)}\n`);
    } else process.stdout.write("\x1b[1B\r\x1b[J");
    if (line === null) break;
    armed = false;
    while (!(color() && baseWrite) && line.endsWith("\\")) { const more = await Promise.race([rl.question(c.dim("… ")), closed.then(() => null)]); if (more === null) break; line = `${line.slice(0, -1)}\n${more}`; }
    line = line.trim();
    if (!line) continue;
    try {
      if (line.startsWith("/")) {
        const [name, ...rest] = line.slice(1).split(/\s+/);
        if (name === "exit" || name === "quit") break;
        else if (name === "help") out(helpText());
        else if (name === "lang" || name === "language") await commands.lang(rest, { chat: true });
        else if ((name === "opencode" || name === "cline") && toolName(name)) {
          const task = rest.join(" ").trim();
          if (!task) { out(c.dim(T("Usage: /{0} <task>. It runs in this folder and asks before it writes or runs anything.", name))); continue; }
          const ok = await choose(T("Run {0} on this task in {1}?", toolName(name), cwd), [[T("Yes, run it"), "y"], [T("No"), "n"]]);
          if (ok !== "y") continue;
          rl.pause();
          const code = await execTool(name, task).catch((error) => { out(notice(error.message, "bad")); return 1; });
          rl.resume();
          out(c.dim(code === 0 ? T("{0} finished.", toolName(name)) : T("{0} stopped with an error.", toolName(name))));
        }
        else if (name === "agent") {
          const { agents, offline } = await library();
          if (rest[0] === "new") {
            const made = await createLocalAgent(rest.slice(1).join(" ")).catch((error) => { throw new CliError(error.message, 2); });
            libraryCache = null; ctx.agent = made.key; state.agents = { ...state.agents, [cwd]: made.key };
            await writePrivate(stateFile(), JSON.stringify({ ...state, model: ctx.model }));
            out(notice(T("Agent \"{0}\" is created and chosen for this folder.", made.name), "ok"));
            continue;
          }
          let key = rest.join(" ").trim().toLowerCase();
          if (!key) {
            if (offline) out(c.dim("  Your own agents appear when the platform answers."));
            key = await choose(T("Agent"), [[T("Auto — picked from what you ask"), "auto"], [T("No agent"), "off"], ...agents.map((a) => [`${a.name} — ${a.description} (${a.source})`, a.key])]);
            if (!key) continue;
          }
          const found = ["auto", "off"].includes(key) ? { key, name: key } : (agents.find((a) => a.key === key || a.name.toLowerCase() === key) ?? agents.find((a) => a.name.toLowerCase().includes(key)));
          if (!found) throw new CliError(T("No agent called {0}. Type /agent to choose.", key), 2);
          ctx.agent = found.key; state.agents = { ...state.agents, [cwd]: found.key };
          await writePrivate(stateFile(), JSON.stringify({ ...state, model: ctx.model }));
          out(notice(T("Agent: {0}. It is kept for this folder.", found.name), "ok"));
        }
        else if (name === "project") {
          out(describeProject(await profileProject(resolve(cwd, rest.join(" ") || "."))));
        }
        else if (name === "image" || name === "video") {
          const prompt = rest.join(" ").trim();
          if (!prompt) throw new CliError(`Usage: /${name} <what to make>`, 2);
          if ((await choose(T("Make this {0}? It is a paid run.", name), [["No", false, "n"], [T("Yes"), true, "y"]])) !== true) continue;
          out(c.dim("  Working…"));
          const made = await generateMedia(state, name, prompt).catch((error) => { throw new CliError(error.message, 2); });
          out(notice(T("Done with {0} · ${1}", made.model, made.cost), "ok"));
          for (const item of made.outputs) out(`  ${item}`);
        }
        else if (name === "retry") {
          const last = [...ctx.messages].reverse().find((m) => m.role === "user");
          if (!last) throw new CliError(T("There is no message to send again yet."), 2);
          await runTurn(ctx, typeof last.content === "string" ? last.content.trim() : last.content.filter((p) => p.type === "text").map((p) => p.text).join("\n").trim());
          await saveSession(ctx).catch(() => {});
        }
        else if (name === "console" || name === "settings") await commands.openConsole([]);
        else if (name === "mode") {
          const modes = { auto: "auto", fast: "auto:fast", quality: "auto:quality" };
          if (!rest[0]) { const picked = await choose(T("Mode"), [[T("auto — picks by the request"), "auto"], [T("fast — quickest answer"), "fast"], [T("quality — best answer"), "quality"]]); if (!picked) continue; rest[0] = picked; }
          if (!modes[rest[0]]) throw new CliError("Usage: /mode auto|fast|quality", 2);
          ctx.model = modes[rest[0]]; await writePrivate(stateFile(), JSON.stringify({ ...state, model: ctx.model })); out(notice(T("Mode: {0}", rest[0]), "ok"));
        }
        else if (name === "clear" || name === "new") { await saveSession(ctx); ctx.messages = [ctx.messages[0]]; ctx.id = randomBytes(5).toString("hex"); showStart(); out(notice(T("New conversation."), "ok")); }
        else if (name === "tools") {
          if (rest[0] === "on" && !(await confirmTrust())) throw new CliError(T("Tools stay off: this folder is not trusted."), 2);
          if (rest[0] === "off") ctx.tools = []; else if (rest[0] === "on") ctx.tools = TOOL_DEFINITIONS; else if (rest[0]) throw new CliError("Usage: /tools [on|off]", 2);
          ctx.messages[0] = { role: "system", content: systemPrompt(cwd, ctx.tools.length > 0) };
          out(notice(T("Tools {0}.", ctx.tools.length ? "on" : "off"), "ok"));
        } else if (name === "model" || name === "models") {
          if (name === "models" || !rest[0] || rest[0] === "list") {
            const res = await fetch(`${state.base}/v1/models`, { headers: { authorization: `Bearer ${state.key}` }, signal: AbortSignal.timeout(20000) });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) throw new CliError(T("Cannot list models ({0}).", res.status), 2);
            const ids = ["auto", ...(body.data ?? []).map((m) => m.id).filter((id) => id !== "auto")];
            const picked = await choose(T("Model (now {0})", ctx.model), ids.map((id) => [id, id]));
            if (picked) await useModel(picked);
          } else if (rest[0]) await useModel(rest[0]);
        } else if (name === "memory") {
          const memory = await loadMemory(); const [action, ...words] = rest;
          if (action === "add") out((await remember(words.join(" "), true)) ? "Saved." : T("Not saved: empty, repeated, memory off, or it looks like a secret."));
          else if (action === "forget") { const item = memory.items[Number(words[0]) - 1]; if (!item) throw new CliError("Usage: /memory forget <number>", 2); if ((await choose(T("Forget \"{0}\"?", item.text), [["No", false, "n"], [T("Yes"), true, "y"]])) !== true) continue; memory.items.splice(Number(words[0]) - 1, 1); await saveMemory(memory); out(notice("Forgotten.", "ok")); }
          else if (action === "on" || action === "off") { memory.enabled = action === "on"; await saveMemory(memory); out(notice(T("Memory is {0}.", action), "ok")); }
          else if (action === "clear") { if ((await choose(T("Forget everything?"), [["No", false, "n"], [T("Yes"), true, "y"]])) === true) { await saveMemory({ ...memory, items: [] }); out(notice(T("Memory is empty."), "ok")); } }
          else { out(c.dim(T("Memory is {0}.", memory.enabled ? "on" : "off"))); if (!memory.items.length) out(c.dim(T("Nothing saved yet."))); if (memory.items.length) out(table(memory.items.map((item, i) => [c.accent(`${i + 1}.`), item.text]))); }
        } else if (name === "archive" || name === "delete") {
          const items = await listSessions(state.projectId);
          if (name === "archive") await saveSession(ctx);
          const all = await listSessions(state.projectId);
          const targets = rest[0] === "all" && name === "archive" ? all : all.filter((s) => s.id === (rest[0] ?? (name === "archive" ? ctx.id : "")));
          if (!targets.length) throw new CliError(name === "delete" ? "Usage: /delete <id> (see /sessions)" : T("No such conversation."), 2);
          if (name === "delete") { if ((await choose(T("Delete {0}?", targets[0].id), [["No", false, "n"], [T("Yes"), true, "y"]])) !== true) continue; }
          if (name === "archive" && targets.length > 1 && (await choose(T("Archive {0} conversations?", targets.length), [["No", false, "n"], [T("Yes"), true, "y"]])) !== true) continue;
          for (const s of targets) {
            const path = join(sessionsDir(state.projectId), `${s.id}.json`);
            if (name === "delete") await rm(path, { force: true }); else await writePrivate(path, JSON.stringify({ ...s, archived: true }));
          }
          if (targets.some((s) => s.id === ctx.id)) { ctx.messages = [ctx.messages[0]]; ctx.id = randomBytes(5).toString("hex"); }
          out(notice(`${name === "delete" ? T("Deleted") : T("Archived")}: ${targets.length}.`, "ok"));
        } else if (name === "update") {
          if (await offerUpdate(true)) break;
        } else if (name === "history") {
          for (const m of ctx.messages.slice(1)) out(m.role === "user" ? bubble(String(m.content)) : String(m.content ?? ""));
          await rl.question(c.dim("\nScroll up to read. Press Enter to return. "));
          showStart();
        } else if (name === "folders") {
          out(`${section(T("Your RawaQ folder"))}\n${table(FOLDERS.map((f) => [c.accent(f), folder(f)]))}`);
        } else if (name === "skill") {
          const local = await listSkills();
          let wanted = rest.join(" ").trim();
          if (!wanted) {
            const platform = (await library()).skills;
            if (!local.length && !platform.length) { out(c.dim(T("No skills yet. Put a .md file in {0}", folder("skills")))); continue; }
            wanted = await choose("Skill", [...local.map((n) => [T("{0} (your folder)", n), n]), ...platform.map((k) => [`${k.name} — ${k.description || k.key}`, k.key])]);
            if (!wanted) continue;
          }
          let text = await readSkill(wanted).catch(() => null);
          if (text === null) text = (await library()).skills.find((k) => k.key === wanted || k.name.toLowerCase() === wanted.toLowerCase())?.instructions ?? null;
          if (text === null) throw new CliError(T("No skill called {0}.", wanted), 2);
          ctx.messages.push({ role: "system", content: `Follow this skill from the user:\n${text}` });
          out(notice(T("Skill {0} is on for this conversation.", wanted), "ok"));
        } else if (name === "save") {
          const last = [...ctx.messages].reverse().find((m) => m.role === "assistant" && m.content);
          if (!last) throw new CliError(T("No answer to save yet."), 2);
          out(T("Saved: {0}", await saveDownload(rest[0] ?? `answer-${Date.now()}.md`, String(last.content))));
        } else if (name === "web") {
          if (!rest[0]) throw new CliError("Usage: /web <address>", 2);
          if ((ctx.attachments ??= []).length >= 10) throw new CliError(T("Up to 10 attachments per message."), 2);
          const page = await readWebPage(rest[0]); ctx.attachments.push(page);
          out(notice(T("Read \"{0}\". It goes with your next message.", page.name), "ok"));
        } else if (name === "attach") {
          if (!rest.length) throw new CliError("Usage: /attach <file>", 2);
          const file = resolve(cwd, rest.join(" ").replace(/^["']|["']$/g, ""));
          if (!file.startsWith(cwd + sep) && (await choose(T("This file is outside the folder: {0}", file), [[T("Cancel"), false, "n"], [T("Attach it"), true, "y"]])) !== true) continue;
          if ((ctx.attachments ??= []).length >= 10) throw new CliError(T("Up to 10 attachments per message."), 2);
          const attached = await readAttachment(file); ctx.attachments.push(attached);
          out(notice(T("Attached {0}. It goes with your next message.", attached.name), "ok"));
        } else if (name === "rename" || name === "hide" || name === "restore") {
          await saveSession(ctx);
          const id = name === "rename" ? ctx.id : rest[0] ?? (name === "hide" ? ctx.id : "");
          const found = (await listSessions(state.projectId)).find((s) => s.id === id);
          if (!found) throw new CliError(name === "restore" ? "Usage: /restore <id> (see /sessions archived or /sessions hidden)" : T("Send a message first."), 2);
          if (name === "rename" && !rest.length) throw new CliError("Usage: /rename <title>", 2);
          const change = name === "rename" ? { title: rest.join(" ").slice(0, 60) } : name === "hide" ? { hidden: true } : { hidden: false, archived: false };
          await writePrivate(join(sessionsDir(state.projectId), `${id}.json`), JSON.stringify({ ...found, ...change }));
          if (name === "hide" && id === ctx.id) { ctx.messages = [ctx.messages[0]]; ctx.id = randomBytes(5).toString("hex"); }
          out(c.dim(`${{ rename: T("Renamed"), hide: T("Hidden"), restore: T("Restored") }[name]}.`));
        } else if (name === "sessions") {
          const items = (await listSessions(state.projectId)).filter((s) => (rest[0] === "hidden" ? Boolean(s.hidden) : !s.hidden && Boolean(s.archived) === (rest[0] === "archived")));
          if (!items.length) out(notice(T("No saved conversations yet."))); else out(`${section(T("Conversations"))}\n${table(items.slice(0, 15).map((s) => [c.accent(s.id), c.dim(String(s.updatedAt).slice(0, 16).replace("T", " ")), fit(String(s.title ?? s.messages.find((m) => m.role === "user")?.content ?? "").replace(/\s+/g, " "), 60)]))}`);
        } else if (name === "resume") {
          const items = await listSessions(state.projectId);
          const id = rest[0] ?? (items.length ? await choose("Resume", items.slice(0, 30).map((s) => [`${String(s.updatedAt).slice(0, 16)}  ${(s.messages.find((m) => m.role === "user")?.content ?? "").toString().slice(0, 50)}`, s.id])) : "");
          if (id === null) continue;
          const saved = items.find((s) => s.id === id);
          if (!saved) throw new CliError(T("No such conversation. See /sessions."), 2);
          await saveSession(ctx); ctx.id = saved.id; ctx.model = saved.model ?? ctx.model; ctx.messages = [ctx.messages[0], ...saved.messages];
          out(notice(T("Resumed {0} ({1} messages).", saved.id, saved.messages.length), "ok"));
        } else if (name === "login") await remote.login([]);
        else if (name === "key") {
          await rm(stateFile(), { force: true });
          const fresh = await setup(state.base); Object.assign(state, fresh); out(notice(T("New terminal key created and stored privately."), "ok"));
        } else if (PASSTHROUGH[name]) await PASSTHROUGH[name](rest);
        else out(notice(T("Unknown command /{0}. Type /help.", name), "warn"));
      } else {
        await runTurn(ctx, line);
        await saveSession(ctx).catch(() => {});
      }
    } catch (error) {
      out(notice(error instanceof CliError || error?.message ? error.message : String(error), "error"));
    }
  }
  await bye();
}
