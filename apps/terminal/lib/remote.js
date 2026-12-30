// Terminal access to the governed catalog: skills, roles, plugins, agents, approvals and planning.
// All calls go to the local API with a user session; nothing here executes agent actions.
import { createInterface } from "node:readline/promises";
import { randomUUID } from "node:crypto";
import { chmod, readFile, rm, writeFile } from "node:fs/promises";
import { Writable } from "node:stream";
import { CliError, apiUrl, ensureDirs, paths, requireConfig } from "./core.js";
import { T } from "./i18n.js";

const out = (text = "") => process.stdout.write(`${text}\n`);
const sessionFile = () => `${paths().root}/session.json`;

function parseArgs(args) {
  const flags = {}; const rest = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg.startsWith("--")) {
      const [key, inline] = arg.slice(2).split("=");
      if (inline !== undefined) flags[key] = inline;
      else if (args[i + 1] !== undefined && !args[i + 1].startsWith("--")) flags[key] = args[++i];
      else flags[key] = true;
    } else rest.push(arg);
  }
  return { flags, rest };
}

async function ask(question, { hidden = false } = {}) {
  if (!process.stdin.isTTY) throw new CliError(T("This step needs an interactive terminal."), 2);
  const sink = hidden ? new Writable({ write(_c, _e, cb) { cb(); } }) : process.stdout;
  const rl = createInterface({ input: process.stdin, output: sink, terminal: true });
  if (hidden) process.stdout.write(question);
  try { return (await rl.question(hidden ? "" : question)).trim(); } finally { rl.close(); if (hidden) process.stdout.write("\n"); }
}

async function confirm(description, flags) {
  if (flags.yes === true) return;
  if (!process.stdin.isTTY) throw new CliError(`${description}\nThis needs your approval. Re-run with --yes to approve.`, 2);
  if ((await ask(`${description}\nType "yes" to approve: `)).toLowerCase() !== "yes") throw new CliError(T("Cancelled. Nothing was changed."), 2);
}

async function loadSession() {
  try { return JSON.parse(await readFile(sessionFile(), "utf8")); } catch { return null; }
}

export async function login(args) {
  const { flags } = parseArgs(args);
  const config = await requireConfig();
  const base = apiUrl(config);
  let local = null;
  try { local = JSON.parse(await readFile(paths().localOwner, "utf8")); } catch { /* not created here */ }
  const tenantId = flags.tenant && flags.tenant !== true ? flags.tenant : local?.tenantId || await ask("Workspace (tenant) ID: ");
  const username = flags.user && flags.user !== true ? flags.user : local?.username || await ask("Username: ");
  const password = await ask("Password (not shown): ", { hidden: true });
  const response = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tenantId, username, password }), signal: AbortSignal.timeout(20000)
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new CliError(T("Login failed ({0}{1}).", response.status, body.code ? ` ${body.code}` : ""), 2);
  const cookie = (response.headers.getSetCookie?.() ?? []).map((c) => c.split(";", 1)[0]).find((c) => c.startsWith("rawaq_session="));
  if (!cookie || !body.csrfToken) throw new CliError(T("The server did not return a session."), 2);
  await ensureDirs();
  await writeFile(sessionFile(), JSON.stringify({ base, session: cookie, csrf: body.csrfToken, expiresAt: body.expiresAt, user: body.user?.username ?? username }), { mode: 0o600 });
  if (process.platform !== "win32") await chmod(sessionFile(), 0o600);
  out(T("Signed in as {0}. The session is stored privately and expires {1}.", body.user?.username ?? username, body.expiresAt));
  if (body.mustChangePassword) out(T("Your password must be changed in the web console before most commands work."));
}


// Local sign-in for this computer: the platform trusts its own owner account here, so no password is needed.
export async function localSignIn() {
  const config = await requireConfig();
  const base = apiUrl(config);
  let owner = null;
  try { owner = JSON.parse(await readFile(paths().localOwner, "utf8")); } catch { /* not created here */ }
  if (!owner?.tenantId || !config.LOCAL_ADMIN_TOKEN) return false;
  const mint = await fetch(`${base}/api/v1/local/ticket`, { method: "POST", headers: { "content-type": "application/json", "x-local-admin-token": String(config.LOCAL_ADMIN_TOKEN).replace(/^"|"$/g, "") }, body: JSON.stringify({ tenantId: owner.tenantId }), signal: AbortSignal.timeout(20000) });
  if (!mint.ok) return false;
  const { ticket } = await mint.json();
  const response = await fetch(`${base}/api/v1/auth/ticket`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ticket }), signal: AbortSignal.timeout(20000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) return false;
  const cookie = (response.headers.getSetCookie?.() ?? []).map((c) => c.split(";", 1)[0]).find((c) => c.startsWith("rawaq_session="));
  if (!cookie || !body.csrfToken) return false;
  await ensureDirs();
  await writeFile(sessionFile(), JSON.stringify({ base, session: cookie, csrf: body.csrfToken, expiresAt: body.expiresAt, user: body.user?.username ?? owner.username }), { mode: 0o600 });
  if (process.platform !== "win32") await chmod(sessionFile(), 0o600);
  return true;
}

export async function logout() {
  const session = await loadSession();
  if (session) {
    await fetch(`${session.base}/api/v1/auth/logout`, { method: "POST", headers: { cookie: `${session.session}; rawaq_csrf=${encodeURIComponent(session.csrf)}`, "x-csrf-token": session.csrf }, signal: AbortSignal.timeout(10000) }).catch(() => {});
    await rm(sessionFile(), { force: true });
  }
  out(T("Signed out."));
}

async function api(method, path, body, timeoutMs = 120000, retried = false) {
  let session = await loadSession();
  // On this computer the owner never has to type a password for terminal commands.
  if (!session && await localSignIn()) session = await loadSession();
  if (!session) throw new CliError(T("Not signed in. Run 'rawaq login'."), 2);
  const config = await requireConfig();
  if (session.base !== apiUrl(config)) throw new CliError(T("The saved session belongs to a different API address. Run 'rawaq login'."), 2);
  const response = await fetch(`${session.base}${path}`, {
    method, signal: AbortSignal.timeout(timeoutMs),
    headers: { cookie: `${session.session}; rawaq_csrf=${encodeURIComponent(session.csrf)}`, "x-csrf-token": session.csrf, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  // An expired session on this computer is renewed once without asking for a password.
  if (response.status === 401 && !retried && await localSignIn()) return api(method, path, body, timeoutMs, true);
  if (response.status === 401) throw new CliError(T("Session expired. Run 'rawaq login'."), 2);
  if (!response.ok && response.status !== 202) throw new CliError(`${data.code ?? "ERROR"} (${response.status})${data.message ? `: ${data.message}` : ""}${data.problems ? `\n - ${data.problems.join("\n - ")}` : ""}`, 1);
  return data;
}

async function readJsonFile(file) {
  if (!file || file === true) throw new CliError(T("Pass --file <path to a JSON file>."), 2);
  let text; try { text = await readFile(file, "utf8"); } catch { throw new CliError(T("Cannot read {0}.", file), 2); }
  if (text.length > 1_000_000) throw new CliError(T("The file is too large."), 2);
  try { return JSON.parse(text); } catch { throw new CliError(T("{0} is not valid JSON.", file), 2); }
}

const table = (rows, cols) => rows.forEach((r) => out(cols.map(([key, width]) => String(r[key] ?? "").padEnd(width)).join("  ").trimEnd()));
const KIND = { skills: "skills", roles: "roles", plugins: "plugins" };

function catalogCommand(kind) {
  return async (args) => {
    const [sub = "list", ...rest] = args;
    const { flags, rest: positional } = parseArgs(rest);
    if (sub === "list") {
      const data = await api("GET", "/api/v1/catalog");
      if (kind === "skills") table(data.skills.map((s) => ({ ...s, actions: s.actions.length })), [["key", 26], ["category", 15], ["source", 8], ["actions", 8], ["name", 30]]);
      else if (kind === "roles") table(data.roles.map((r) => ({ ...r, skills: r.skills.join(","), actions: r.actions.length })), [["key", 26], ["source", 8], ["actions", 8], ["skills", 50]]);
      else table(data.plugins.map((p) => ({ ...p, approvals: (p.approvalRequiredActions ?? []).length })), [["key", 20], ["status", 10], ["version", 9], ["approvals", 10], ["name", 30]]);
      return;
    }
    if (sub === "actions" && kind === "skills") { const data = await api("GET", "/api/v1/catalog"); table(data.actions, [["key", 22], ["risk", 18], ["description", 60]]); return; }
    if (sub === "add" || sub === "install") {
      const definition = await readJsonFile(flags.file);
      const created = await api("POST", `/api/v1/catalog/${KIND[kind]}`, definition);
      out(T("{0} '{1}' added ({2}).", created.kind, created.key, created.status));
      if (kind === "plugins") out(T("Review it, then enable it: rawaq plugins enable {0}", created.key));
      return;
    }
    const key = positional[0];
    if (!key) throw new CliError(`Usage: rawaq ${kind} ${sub} <key>`, 2);
    if (sub === "enable" || sub === "disable") {
      if (sub === "enable" && kind === "plugins") {
        const data = await api("GET", "/api/v1/catalog");
        const p = data.plugins.find((x) => x.key === key);
        if (!p) throw new CliError(T("Plugin not found."), 2);
        await confirm(`Enable plugin '${key}' v${p.version}: adds skills [${p.skills.join(", ")}] and roles [${p.roles.join(", ")}].\nActions that will need your approval each time: ${p.approvalRequiredActions.join(", ") || "none"}.`, flags);
      }
      out(JSON.stringify(await api("POST", `/api/v1/catalog/${KIND[kind]}/${key}/${sub}`, sub === "enable" && kind === "plugins" ? { confirm: true } : {})));
      return;
    }
    if (sub === "remove") { await confirm(T("Remove {0} '{1}' from this workspace.", kind.slice(0, -1), key), flags); await api("DELETE", `/api/v1/catalog/${KIND[kind]}/${key}`); out("Removed."); return; }
    throw new CliError(T("Unknown subcommand '{0}'.", sub), 2);
  };
}
export const skills = catalogCommand("skills");
export const roles = catalogCommand("roles");
export const plugins = catalogCommand("plugins");

/** Runs one active agent as a one-step workflow, so the run is recorded, limited and resumable like any other. */
async function runAgent(ref, task, projectArg) {
  const agent = (await api("GET", "/api/v1/agents")).items.find((item) => item.id === ref || item.key === ref);
  if (!agent) throw new CliError(T("No agent '{0}'. See: rawaq agents list", ref), 2);
  if (agent.status !== "ACTIVE") throw new CliError(T("Agent '{0}' is {1}. Activate it: rawaq agents activate {2} {3}", agent.key, agent.status, agent.id, agent.currentVersion), 2);
  const projectId = projectArg ?? (await api("GET", "/api/v1/projects")).items?.[0]?.id;
  if (!projectId) throw new CliError(T("No project yet. Send one message with: rawaq -p \"hello\""), 2);
  const base = `/api/v1/projects/${encodeURIComponent(projectId)}`;
  const key = `run-agent-${agent.id}`;
  let workflow = (await api("GET", `${base}/workflows`)).items.find((item) => item.key === key);
  if (!workflow) {
    workflow = await api("POST", `${base}/workflows`, { key, name: `Run ${agent.key}`.slice(0, 160), version: "1.0.0", steps: [{ id: "agent", name: T("Agent"), type: "AGENT", config: { agentId: agent.id }, timeoutMs: 300000 }] });
  }
  if (workflow.status !== "ACTIVE") await api("POST", `${base}/workflows/${workflow.id}/activate`, {});
  const run = await api("POST", `${base}/workflow-runs`, { workflowId: workflow.id, input: task, idempotencyKey: randomUUID() });
  const result = findContent(run);
  if (run.status !== "SUCCEEDED" || result === undefined) throw new CliError(T("The run {0} ended as {1}{2}.", run.id, run.status, run.errorCode ? ` (${run.errorCode})` : ""), 3);
  out(typeof result === "string" ? result : JSON.stringify(result, null, 2));
}

/** The agent step reports its answer as `content`, wherever the run record nests step output. */
function findContent(value) {
  if (!value || typeof value !== "object") return undefined;
  if ("agentKey" in value && "content" in value) return value.content;
  for (const child of Object.values(value)) { const found = findContent(child); if (found !== undefined) return found; }
  return undefined;
}

/** Agents and skills as data, for the pickers in the terminal chat and the desktop app. */
export async function library() {
  const [agents, catalog] = await Promise.all([api("GET", "/api/v1/agents"), api("GET", "/api/v1/catalog")]);
  return {
    agents: agents.items.map(({ key, name, description, status, capabilities, systemInstructions }) => ({ key, name, description, status, capabilities, systemInstructions })),
    skills: catalog.skills.map(({ key, name, description, category, source, instructions }) => ({ key, name, description, category, source, instructions }))
  };
}
export const catalogJson = async () => out(JSON.stringify(await library()));

export async function agents(args) {
  const [sub = "list", ...rest] = args;
  const { flags, rest: positional } = parseArgs(rest);
  if (sub === "list") { table((await api("GET", "/api/v1/agents")).items, [["id", 28], ["key", 26], ["status", 10], ["currentVersion", 9], ["name", 30]]); return; }
  if (sub === "add") {
    let definition;
    if (flags.file) definition = await readJsonFile(flags.file);
    else {
      if (!flags.key || !flags.name || !flags.role || !flags.instructions) throw new CliError("Usage: rawaq agents add --key K --name N --role r1,r2 --instructions TEXT [--capability CODING,PLANNING] [--tool file.read,...] [--description D]  (or --file agent.json)", 2);
      definition = { key: flags.key, name: flags.name, description: flags.description && flags.description !== true ? flags.description : flags.name, systemInstructions: flags.instructions,
        roles: String(flags.role).split(",").filter(Boolean), capabilities: String(flags.capability && flags.capability !== true ? flags.capability : "REASONING").split(",").filter(Boolean), allowedTools: flags.tool && flags.tool !== true ? String(flags.tool).split(",").filter(Boolean) : [] };
    }
    const created = await api("POST", "/api/v1/agents", definition);
    out(T("Agent '{0}' created as {1}. Roles: {2}. Next: test it, then record the result: rawaq agents evaluate {3} {4} --score <0..100> --case <name>, then: rawaq agents activate {5} {6}", created.key, created.status, (definition.roles ?? []).join(", "), created.id, created.currentVersion, created.id, created.currentVersion));
    return;
  }
  if (sub === "evaluate") {
    const [id, version] = positional;
    const score = Number(flags.score);
    if (!id || !version || !Number.isFinite(score) || score < 0 || score > 100 || typeof flags.case !== "string") throw new CliError("Usage: rawaq agents evaluate <id> <version> --score 0..100 --case <what you tested> [--notes TEXT]  (80 or more allows activation)", 2);
    await api("POST", `/api/v1/agents/${id}/evaluations`, { version, testCaseId: flags.case, score, passed: score >= 80, durationMs: 0, ...(typeof flags.notes === "string" ? { notes: flags.notes } : {}) });
    out(T("Recorded your evaluation: {0} ({1}).", score, score >= 80 ? "passed" : T("not passed"))); return;
  }
  if (sub === "activate") {
    const [id, version] = positional;
    if (!id || !version) throw new CliError("Usage: rawaq agents activate <id> <version>", 2);
    out(JSON.stringify(await api("POST", `/api/v1/agents/${id}/activate`, { version }))); return;
  }
  if (sub === "run") {
    const [ref, ...words] = positional;
    const task = words.join(" ").trim();
    if (!ref || !task) throw new CliError('Usage: rawaq agents run <id|key> "<task>" [--project <id>]  (free models only)', 2);
    return runAgent(ref, task, typeof flags.project === "string" ? flags.project : null);
  }
  if (sub === "disable") { if (!positional[0]) throw new CliError("Usage: rawaq agents disable <id>", 2); out(JSON.stringify(await api("POST", `/api/v1/agents/${positional[0]}/disable`, {}))); return; }
  throw new CliError(T("Unknown subcommand '{0}'.", sub), 2);
}

export async function approvals(args) {
  const [sub = "list", ...rest] = args;
  const { flags, rest: positional } = parseArgs(rest);
  if (sub === "list") {
    const q = new URLSearchParams(); if (flags.project && flags.project !== true) q.set("projectId", flags.project); q.set("status", flags.status && flags.status !== true ? String(flags.status).toUpperCase() : "PENDING");
    table((await api("GET", `/api/v1/approvals?${q}`)).items.map((a) => ({ ...a, summary: a.summary.slice(0, 60) })), [["id", 28], ["risk", 13], ["roleKey", 22], ["actionKey", 18], ["summary", 60]]); return;
  }
  const id = positional[0];
  if (!id || !["approve", "reject"].includes(sub)) throw new CliError("Usage: rawaq approvals list [--project ID] [--status S] | approve <id> | reject <id> [--comment TEXT]", 2);
  if (sub === "approve") {
    // Approving is a human decision: never possible from a script or pipe, and --yes does not bypass it.
    if (!process.stdin.isTTY) throw new CliError(T("Approvals must be given by a person in an interactive terminal."), 2);
    const all = (await api("GET", "/api/v1/approvals?status=PENDING")).items;
    const item = all.find((a) => a.id === id);
    if (!item) throw new CliError(T("No pending approval with that id."), 2);
    if ((await ask(`Approve ${item.risk} action '${item.actionKey}' by role '${item.roleKey}' in project ${item.projectId}?\n  ${item.summary}\nType "approve" to confirm: `)) !== "approve") throw new CliError(T("Cancelled. Nothing was approved."), 2);
  }
  out(JSON.stringify(await api("POST", `/api/v1/approvals/${id}/decide`, { decision: sub === "approve" ? "APPROVED" : "REJECTED", ...(flags.comment && flags.comment !== true ? { comment: flags.comment } : {}) })));
}

export async function plan(args) {
  const { rest } = parseArgs(args);
  const [projectId, ...goal] = rest;
  if (!projectId || goal.length === 0) throw new CliError('Usage: rawaq plan <projectId> "<goal>"  (free models only; creates tasks, executes nothing)', 2);
  const result = await api("POST", `/api/v1/projects/${projectId}/orchestrate`, { goal: goal.join(" ") });
  out(`${result.summary}\nModel: ${result.providerKey}/${result.modelKey}`);
  table(result.tasks, [["ref", 5], ["role", 24], ["id", 28], ["title", 50]]);
  if (result.approvalsRequiredLater.length) out(`\nWill need your approval later: ${result.approvalsRequiredLater.map((a) => `${a.task}:${a.action}`).join(", ")}`);
  out(`\n${result.note}`);
}

// Used by the interactive terminal session (chat.js).
/** rawaq verify [provider-key] [--models N] [--json]: live checks of the providers already configured. */
export async function verify(args) {
  const flag = args.indexOf("--models");
  const models = flag >= 0 ? Number(args[flag + 1]) : 3;
  if (!Number.isInteger(models) || models < 1 || models > 20) throw new CliError("--models takes a number from 1 to 20.", 2);
  const key = args.find((a, i) => !a.startsWith("-") && !(flag >= 0 && i === flag + 1));
  const providers = (await api("GET", "/api/v1/providers")).items.filter((p) => !key || p.key === key);
  if (!providers.length) throw new CliError(key ? T("No provider with key '{0}'.", key) : T("No providers are configured yet."), 2);
  const reports = [];
  for (const p of providers) {
    try { reports.push(await api("POST", `/api/v1/providers/${encodeURIComponent(p.id)}/verify`, { models }, 900000)); }
    catch (error) { reports.push({ key: p.key, status: "FAILED", error: error.message, tested: [] }); }
  }
  if (args.includes("--json")) { out(JSON.stringify(reports, null, 2)); return; }
  for (const r of reports) {
    out(`${r.key}: ${r.status}${r.host ? ` (${r.host}, ${r.discovered} models, ${r.free} free)` : ""}${r.connection?.errorCode ? ` ${r.connection.errorCode}` : ""}${r.error ? ` ${r.error}` : ""}`);
    for (const t of r.tested) out(`  ${t.model}: ${t.checks.map((c) => `${c.capability}=${c.status}${c.detail && c.status === "FAILED" ? `(${c.detail})` : ""}`).join(" ")}`);
  }
}

const providerList = async () => (await api("GET", "/api/v1/providers")).items;
async function providerByKey(key) {
  const found = (await providerList()).find((p) => p.key === key);
  if (!found) throw new CliError(key ? T("No provider with key '{0}'.", key) : T("Name a provider key (see: rawaq providers list)."), 2);
  return found;
}
const modelsOf = async (p) => (await api("GET", `/api/v1/providers/${encodeURIComponent(p.id)}/models`)).items;
const modelLine = (p, m) => `${p.key}  ${m.modelId}  ${m.enabled ? "enabled" : "disabled"}  ${m.freeTierStatus}  ${m.availability ?? "UNKNOWN"}`;

/** rawaq providers list|show|add|key|test|discover|enable|disable|remove. A key is prompted for or read from RAWAQ_PROVIDER_API_KEY, never an argument. */
export async function providers(args) {
  const json = args.includes("--json");
  const [action = "list", key] = args.filter((a) => a !== "--json" && a !== "--yes");
  const print = (value, lines) => out(json ? JSON.stringify(value, null, 2) : lines.join("\n"));
  const line = (p) => `${p.key}  ${p.displayName}  ${p.status}  ${p.baseUrl}`;
  if (action === "list") { const items = await providerList(); return print(items, items.length ? items.map(line) : [T("No providers are configured yet.")]); }
  const secret = async () => process.env.RAWAQ_PROVIDER_API_KEY || await ask("API key: ", { hidden: true });
  if (action === "add") {
    const baseUrl = args.filter((a) => a !== "--json" && a !== "--yes")[2];
    if (!key || !baseUrl) throw new CliError("Usage: rawaq providers add <id> <base-url>", 2);
    const local = /^https?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])([:/]|$)/i.test(baseUrl);
    const created = await api("POST", "/api/v1/providers", { key, name: key, providerType: local ? "LOCAL_OPENAI_COMPATIBLE" : "OPENAI_COMPATIBLE", baseUrl, apiKey: await secret(), authenticationType: "BEARER", billingMode: local ? "SELF_HOSTED" : "UNKNOWN" });
    const check = await api("POST", `/api/v1/providers/${encodeURIComponent(created.id)}/test-connection`, {});
    if (check.available) await api("POST", `/api/v1/providers/${encodeURIComponent(created.id)}/enable`, {});
    else process.exitCode = 1;
    return print(check, [`${key}: ${check.available ? T("added and connected") : T("added, but the check failed {0}", check.errorCode ?? "")}`]);
  }
  if (!["key", "show", "test", "discover", "enable", "disable", "remove"].includes(action)) throw new CliError("Usage: rawaq providers list|show|add|key|test|discover|enable|disable|remove [provider] [--yes] [--json]", 2);
  const p = await providerByKey(key);
  if (action === "key") {
    await api("POST", `/api/v1/providers/${encodeURIComponent(p.id)}/rotate-key`, { apiKey: await secret() });
    return print({ replaced: true }, [T("{0}: key replaced. Run: rawaq providers test {1}", p.key, p.key)]);
  }
  if (action === "show") { const models = await modelsOf(p); return print({ ...p, models }, [line(p), ...models.map((m) => modelLine(p, m))]); }
  if (action === "remove") {
    if (!args.includes("--yes")) throw new CliError(T("This deletes the stored key of {0}. Add --yes to confirm.", p.key), 2);
    const result = await api("DELETE", `/api/v1/providers/${encodeURIComponent(p.id)}`);
    return print(result, [T("{0}: removed{1}", p.key, result.historyKept ? " (usage history kept)" : "")]);
  }
  if (action === "enable" || action === "disable") {
    // Enabling requires a connection test from the last five minutes.
    if (action === "enable") await api("POST", `/api/v1/providers/${encodeURIComponent(p.id)}/test-connection`, {});
    const updated = await api("POST", `/api/v1/providers/${encodeURIComponent(p.id)}/${action}`, {});
    return print(updated, [`${p.key}: ${updated.status}`]);
  }
  // The connection test is also the discovery: it lists the provider's models and records them.
  const result = await api("POST", `/api/v1/providers/${encodeURIComponent(p.id)}/test-connection`, {});
  if (!result.available) process.exitCode = 1;
  if (action === "test") return print(result, [`${p.key}: ${result.available ? "reachable" : T("failed {0}", result.errorCode ?? "")}`]);
  const models = await modelsOf(p);
  return print(models, result.available ? [T("{0}: {1} model(s)", p.key, models.length), ...models.map((m) => modelLine(p, m))] : [T("{0}: discovery failed {1}", p.key, result.errorCode ?? "")]);
}

/** rawaq models list|show|enable|disable|test|history|status. */
export async function models(args) {
  const json = args.includes("--json");
  const [action = "list", key, modelId] = args.filter((a) => a !== "--json");
  const usage = "Usage: rawaq models list [provider] | status | show|enable|disable|test|history <provider> <model> [--json]";
  const print = (value, lines) => out(json ? JSON.stringify(value, null, 2) : lines.join("\n"));
  if (action === "list") {
    const rows = [];
    for (const p of key ? [await providerByKey(key)] : await providerList()) for (const m of await modelsOf(p)) rows.push({ provider: p.key, ...m });
    return print(rows, rows.length ? rows.map((m) => modelLine({ key: m.provider }, m)) : [T("No models recorded yet. Run: rawaq providers discover <provider>")]);
  }
  if (action === "status") {
    const items = (await api("GET", "/api/v1/models/classification")).items;
    return print(items, items.length ? items.map((p) => `${p.key}  ${p.discovered} models  ${p.freeVerified} free verified  ${p.paidVerified} paid verified  ${p.unavailable} unavailable`) : [T("No providers are configured yet.")]);
  }
  if (!["show", "enable", "disable", "test", "history"].includes(action) || !modelId) throw new CliError(usage, 2);
  const p = await providerByKey(key);
  const model = (await modelsOf(p)).find((m) => m.modelId === modelId);
  if (!model) throw new CliError(T("No model '{0}' on {1}.", modelId, p.key), 2);
  const path = `/api/v1/providers/${encodeURIComponent(p.id)}/models/${encodeURIComponent(modelId)}`;
  if (action === "test") {
    const result = await api("POST", `${path}/test`, {});
    if (result.verificationStatus !== "live_verified") process.exitCode = 1;
    return print(result, [T("{0} {1}: {2}, price {3}, free use {4}", p.key, modelId, result.verificationStatus, result.pricingStatus, result.freeEligibility)]);
  }
  if (action === "history") {
    const items = (await api("GET", `${path}/tests`)).items;
    return print(items, items.length ? items.map((t) => `${t.testedAt}  ${t.success ? "success" : t.category}${t.httpStatus ? ` HTTP ${t.httpStatus}` : ""}  price ${t.pricingStatus}`) : [T("No tests recorded yet.")]);
  }
  if (action === "show") return print({ provider: p.key, ...model }, [modelLine(p, model), T("capabilities: {0}", (model.capabilities ?? []).join(", ") || T("none recorded"))]);
  await api("POST", `/api/v1/providers/${encodeURIComponent(p.id)}/models/${encodeURIComponent(modelId)}/${action}`, {});
  return print({ provider: p.key, modelId, enabled: action === "enable" }, [`${p.key} ${modelId}: ${action}d`]);
}

export { api as sessionApi, ask as askLine, loadSession };

export async function integrations() {
  const { items } = await api("GET", "/api/v1/integrations");
  for (const item of items) out(`${item.connected ? "●" : "○"} ${item.key.padEnd(10)}  ${item.connected ? `Connected${item.login ? ` as ${item.login}` : ""}` : T("Not connected")}`);
}
