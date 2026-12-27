import { providerDirectory } from "../ecosystem-catalog.js";
import { icon } from "../icons.js";
import { mountLivePanel } from "../live-panel.js";
import { mountNewItem } from "../new-item.js";
import { S, apiRequest, bindRouteButtons, checkApiHealth, content, escapeHtml, navigate, t } from "../core.js";

async function mountProjectsButton() {
  let items = [];
  if (S.authState) { try { items = (await apiRequest("/api/v1/projects")).items.map((p) => ({ id: p.id, name: p.name })); } catch { items = []; } }
  mountNewItem(document.querySelector("#np-slot"), { label: t("newProject"), listLabel: "Your projects", items, onNew: () => navigate("/projects/new"), onPick: (p) => { S.activeProjectId = p.id; navigate("/projects"); } });
}

export function renderDashboard() {
  queueMicrotask(mountProjectsButton);
  content.innerHTML = `<section class="welcome-row"><div><div class="eyebrow"><span class="eyebrow-dot"></span>${escapeHtml(t("overview"))}</div><h1>${escapeHtml(t("welcome"))}<br /><span>${escapeHtml(t("welcomeAccent"))}</span></h1><p class="lead">${escapeHtml(t("overviewText"))}</p></div><div id="np-slot"></div></section>
    <section class="connect-banner"><div class="connect-icon">${icon("network", 22)}</div><div class="connect-copy"><h2>${escapeHtml(S.authState ? t("workspaceReady") : t("connectionTitle"))}</h2><p>${escapeHtml(S.authState ? t("workspaceReadyText") : t("connectionText"))}</p></div><span class="status-pill offline" id="dashboard-api-status"><i></i>${escapeHtml(S.authState ? t("loading") : t("connectionCta"))}</span></section>
    <section class="stats-grid"><article class="stat-card"><div class="stat-heading"><span>${escapeHtml(t("projects"))}</span><span class="stat-symbol">${icon("folder-kanban")}</span></div><div class="stat-number" id="project-total">—</div><div class="stat-caption" id="project-caption">${escapeHtml(t("noData"))}</div></article><article class="stat-card"><div class="stat-heading"><span>${escapeHtml(t("agents"))}</span><span class="stat-symbol">${icon("bot")}</span></div><div class="stat-number" id="agent-total">—</div><div class="stat-caption" id="agent-caption">${escapeHtml(t("noData"))}</div></article><article class="stat-card"><div class="stat-heading"><span>${escapeHtml(t("providers"))}</span><span class="stat-symbol">${icon("plug-zap")}</span></div><div class="stat-number" id="provider-total">—</div><div class="stat-caption" id="provider-caption">${escapeHtml(t("noServices"))}</div></article><article class="stat-card"><div class="stat-heading"><span>${escapeHtml(t("executions"))}</span><span class="stat-symbol">${icon("play")}</span></div><div class="stat-number" id="execution-total">—</div><div class="stat-caption" id="execution-caption">${escapeHtml(t("noData"))}</div></article></section>
    <section class="dashboard-columns"><article class="panel setup-panel"><div class="panel-heading"><div><div class="eyebrow">${escapeHtml(t("platform"))}</div><h2>${escapeHtml(t("setupTitle"))}</h2></div></div><p class="panel-description">${escapeHtml(t("setupText"))}</p><div class="setup-list"><button class="setup-item" data-route="providers"><span class="setup-index">01</span><span class="setup-text"><strong>${escapeHtml(t("stepProvider"))}</strong><small>${escapeHtml(t("disconnected"))}</small></span><span class="setup-arrow">${icon("arrow-up-right", 16)}</span></button><button class="setup-item" data-route="projects"><span class="setup-index">02</span><span class="setup-text"><strong>${escapeHtml(t("stepProject"))}</strong><small>${escapeHtml(t("apiNeeded"))}</small></span><span class="setup-arrow">${icon("arrow-up-right", 16)}</span></button><button class="setup-item" data-route="agents"><span class="setup-index">03</span><span class="setup-text"><strong>${escapeHtml(t("stepAgent"))}</strong><small>${escapeHtml(t("apiNeeded"))}</small></span><span class="setup-arrow">${icon("arrow-up-right", 16)}</span></button></div></article>
    <article class="panel status-panel"><div class="panel-heading"><div><div class="eyebrow">${escapeHtml(t("platform"))}</div><h2>${escapeHtml(t("liveConnection"))}</h2></div><span class="status-dot large"></span></div><div class="service-row"><span class="service-mark">${icon("server", 16)}</span><span class="service-label">${"API"}</span><span class="service-state${S.apiHealth ? " online" : ""}">${escapeHtml(t(S.apiHealth ? "connected" : "unavailableShort"))}</span></div><div class="service-row"><span class="service-mark">${icon("layers", 16)}</span><span class="service-label">${"Database"}</span><span class="service-state${S.apiHealth ? " online" : ""}">${escapeHtml(t(S.apiHealth ? "connected" : "unavailableShort"))}</span></div><div class="service-row"><span class="service-mark">${icon("plug-zap", 16)}</span><span class="service-label">${escapeHtml(t("providers"))}</span><span class="service-state">${escapeHtml(t("unavailableShort"))}</span></div><div class="status-note"><span>ⓘ</span>${escapeHtml(t("apiBoundaryText"))}</div></article></section>
    <section class="panel pipeline-panel"><div class="panel-heading"><div><div class="eyebrow">${escapeHtml(t("pipeline"))}</div><h2>${escapeHtml(t("flowTitle"))}</h2></div></div><p class="panel-description">${escapeHtml(t("flowText"))}</p><div class="pipeline">${["intake", "planning", "execution", "delivery"].map((key, i) => `<div class="pipeline-step"><span class="pipeline-icon">${[icon("sparkles"), icon("workflow"), icon("play"), icon("shield-check")][i]}</span><span>${escapeHtml(t(key))}</span></div>${i < 3 ? '<span class="pipeline-line"></span>' : ""}`).join("")}</div></section>`;
  mountLivePanel(content);
  content.insertAdjacentHTML("beforeend", renderSystems());
  content.insertAdjacentHTML("beforeend", renderScope());
  bindRouteButtons();
  void refreshDashboardMetrics();
  void checkApiHealth();
}

export async function refreshDashboardMetrics() {
  const metrics = [
    ["project", "/api/v1/projects", "projects"],
    ["agent", "/api/v1/agents", "agents"],
    ["provider", "/api/v1/providers", "providers"],
    ["execution", "/api/v1/runtime/jobs", "executions"],
  ];
  const status = document.querySelector("#dashboard-api-status");
  if (!status) return;
  if (!S.authState) {
    for (const [key] of metrics) {
      const target = document.querySelector(`#${key}-total`);
      const caption = document.querySelector(`#${key}-caption`);
      if (target) target.textContent = "—";
      if (caption) caption.textContent = t("signInRequired");
    }
    return;
  }
  const results = await Promise.allSettled(metrics.map(([, endpoint]) => apiRequest(endpoint)));
  const apiConnected = results.some((result) => result.status === "fulfilled");
  status.classList.toggle("offline", !apiConnected);
  status.classList.toggle("online", apiConnected);
  status.innerHTML = `<i></i>${escapeHtml(t(apiConnected ? "apiOnline" : "apiOffline"))}`;
  results.forEach((result, index) => {
    const [key] = metrics[index];
    const target = document.querySelector(`#${key}-total`);
    const caption = document.querySelector(`#${key}-caption`);
    if (!target?.isConnected || !caption?.isConnected) return;
    if (result.status === "fulfilled" && Array.isArray(result.value.items)) {
      const count = result.value.items.length;
      target.textContent = String(count);
      caption.textContent = key === "provider" ? t("configuredProviders") : count ? t("liveRecords") : t("emptyRecords");
    } else {
      target.textContent = "—";
      caption.textContent = t("metricUnavailable");
    }
  });
}

export { renderDashboard as render };


// Every system in the platform: what it is for and how it works, each linking to its own page.
const SYSTEM_GROUPS = [
  ["Connect AI services", [
    ["providers", "plug-zap", "Providers", "Connect an AI service. Most providers need an API key, which is stored encrypted."],
    ["models", "cpu", "Models", "Models found on your connected providers. Only free models can be enabled, and a model that is paid or not proven free is never called."],
    ["routing", "route", "Smart routing", "Picks a free model for each request by capability and availability, and tries another provider when one fails or reaches its limit. A free request never falls back to a paid model."],
    ["provider-directory", "library", "Provider directory", `A reference list of ${providerDirectory.length} AI providers and gateways. Entries are for discovery and do not mean a connector exists.`],
    ["connectors", "cable", "Connectors", "The protocols and adapters the platform speaks, such as OpenAI-compatible endpoints and local model servers."],
    ["integrations", "blocks", "Integrations", "Tools and services that can work with the platform."],
  ]],
  ["Build and run work", [
    ["projects", "folder-kanban", "Projects", "Isolated workspaces with their own tasks, model access and gateway API keys. Files and context stay inside the project."],
    ["agents", "bot", "Agents", "Specialists with instructions, roles and permissions. An agent can only do what its permissions allow, and it reaches models only through the gateway."],
    ["workflows", "workflow", "Workflows", "Coordinated steps with approvals, retries and resumable state, so a long task can stop and continue safely."],
    ["executions", "play", "Executions", "Runtime jobs and their results, run in a sandbox rather than with host privileges."],
    ["devices", "laptop", "Connected devices", "Local runtimes paired with this platform using a one-time code, where execution can run."],
    ["workspaces", "folder-open", "Workspaces", "Folders on a paired device that a project may use, controlled by server-side permissions."],
  ]],
  ["Gateway for your tools", [
    ["projects", "terminal", "OpenAI and Anthropic compatible API", "Point any compatible tool at this platform's /v1 address with a project key. Endpoints: chat/completions, responses, messages and models. A key is shown once, when it is created."],
  ]],
  ["Access and operation", [
    ["users", "users", "Users", "Create accounts with temporary credentials, and require a password change at first sign-in."],
    ["roles", "shield-check", "Roles and permissions", "Decide who can manage providers, projects, agents and users."],
    ["sessions", "history", "Sessions", "See active sign-ins and end any of them."],
    ["monitoring", "activity", "Monitoring", "Service health, usage, limits and recent errors."],
    ["settings", "settings", "Settings", "Appearance and platform policies."],
  ]],
];
function renderSystems() {
  const groups = SYSTEM_GROUPS.map(([title, items]) => `<div class="system-group"><h3>${escapeHtml(title)}</h3><div class="system-grid">${items.map(([route, name, label, text], index) => `<a class="panel system-card ic-${(index % 6) + 1}" href="/${route}"><span class="system-icon">${icon(name, 20)}</span><span class="system-copy"><strong>${escapeHtml(label)}</strong><small>${escapeHtml(text)}</small></span></a>`).join("")}</div></div>`).join("");
  return `<section class="systems"><div class="systems-heading"><div class="eyebrow">Platform systems</div><h2>What each part does</h2></div>${groups}</section>`;
}

// What exists today and what has not been started, so nobody has to guess.
function renderScope() {
  const rows = [
    ["ok", "Web console", "Working. This site, with a page for every sidebar entry."],
    ["ok", "Gateway API and database", "Working. Providers, keys, models, projects, agents, skills, roles and plugins are saved here."],
    ["ok", "Connecting providers with API keys", "Working. Paste a key, it is checked, and the provider's free models are listed. Models stay off until you turn them on."],
    ["ok", "Free-only rule", "Working. Paid models are hidden and never used."],
    ["warn", "Running instructions through models and agents", "Not tested end to end. The pieces exist, but no model has been asked to do work yet."],
    ["warn", "Usage per model", "Starts counting only once requests run through the gateway. Nothing is counted yet."],
    ["warn", "Terminal (rawaq command)", "Exists: install, start, stop, update, backup, doctor and a chat session. Not published to npm yet. Installing skills or plugins from it is not built."],
    ["warn", "Desktop app", "A Windows, macOS and Linux shell exists in the code, but no installer has been built or tested. It cannot finish first-run setup yet because the database step is missing."],
  ];
  const label = { ok: "Ready", warn: "Partly", off: "Not started" };
  return `<section class="panel scope-panel"><div class="panel-heading"><div><div class="eyebrow">Scope</div><h2>What is built and what is not</h2></div></div><ul class="scope-list">${rows.map(([k, title, text]) => `<li><span class="scope-tag ${k}">${label[k]}</span><div><strong>${title}</strong><p>${text}</p></div></li>`).join("")}</ul></section>`;
}
