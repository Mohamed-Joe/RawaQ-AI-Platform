import { icon } from "../icons.js";
import { mountLivePanel } from "../live-panel.js";
import { mountNewItem } from "../new-item.js";
import { S, apiRequest, bindRouteButtons, checkApiHealth, content, escapeHtml, navigate, t } from "../core.js";

async function mountProjectsButton() {
  let items = [];
  if (S.authState) { try { items = (await apiRequest("/api/v1/projects")).items.map((p) => ({ id: p.id, name: p.name })); } catch { items = []; } }
  mountNewItem(document.querySelector("#np-slot"), { label: t("newProject"), listLabel: "Open a project", items, onNew: () => navigate("/projects/new"), onPick: (p) => { S.activeProjectId = p.id; navigate("/projects"); } });
}

export function renderDashboard() {
  queueMicrotask(mountProjectsButton);
  content.innerHTML = `<section class="welcome-row"><div><div class="eyebrow"><span class="eyebrow-dot"></span>${escapeHtml(t("overview"))}</div><h1>${escapeHtml(t("welcome"))}<br /><span>${escapeHtml(t("welcomeAccent"))}</span></h1><p class="lead">${escapeHtml(t("overviewText"))}</p></div><div id="np-slot"></div></section>
    <section class="stats-grid"><article class="stat-card"><div class="stat-heading"><span>${escapeHtml(t("projects"))}</span><span class="stat-symbol">${icon("folder-kanban")}</span></div><div class="stat-number" id="project-total">—</div><div class="stat-caption" id="project-caption">${escapeHtml(t("noData"))}</div></article><article class="stat-card"><div class="stat-heading"><span>${escapeHtml(t("agents"))}</span><span class="stat-symbol">${icon("bot")}</span></div><div class="stat-number" id="agent-total">—</div><div class="stat-caption" id="agent-caption">${escapeHtml(t("noData"))}</div></article><article class="stat-card"><div class="stat-heading"><span>${escapeHtml(t("providers"))}</span><span class="stat-symbol">${icon("plug-zap")}</span></div><div class="stat-number" id="provider-total">—</div><div class="stat-caption" id="provider-caption">${escapeHtml(t("noServices"))}</div></article><article class="stat-card"><div class="stat-heading"><span>${escapeHtml(t("executions"))}</span><span class="stat-symbol">${icon("play")}</span></div><div class="stat-number" id="execution-total">—</div><div class="stat-caption" id="execution-caption">${escapeHtml(t("noData"))}</div></article></section>
    <section class="dashboard-columns"><article class="panel setup-panel"><div class="panel-heading"><div><div class="eyebrow">${escapeHtml(t("platform"))}</div><h2>${escapeHtml(t("setupTitle"))}</h2></div></div><p class="panel-description">${escapeHtml(t("setupText"))}</p><div class="setup-list"><button class="setup-item" data-route="providers"><span class="setup-index">01</span><span class="setup-text"><strong>${escapeHtml(t("stepProvider"))}</strong><small>${escapeHtml(t("disconnected"))}</small></span><span class="setup-arrow">${icon("arrow-up-right", 16)}</span></button><button class="setup-item" data-route="projects"><span class="setup-index">02</span><span class="setup-text"><strong>${escapeHtml(t("stepProject"))}</strong><small>${escapeHtml(t("apiNeeded"))}</small></span><span class="setup-arrow">${icon("arrow-up-right", 16)}</span></button><button class="setup-item" data-route="agents"><span class="setup-index">03</span><span class="setup-text"><strong>${escapeHtml(t("stepAgent"))}</strong><small>${escapeHtml(t("apiNeeded"))}</small></span><span class="setup-arrow">${icon("arrow-up-right", 16)}</span></button></div></article>
    <article class="panel status-panel"><div class="panel-heading"><div><div class="eyebrow">${escapeHtml(t("platform"))}</div><h2>${escapeHtml(t("liveConnection"))}</h2></div><span class="status-dot large"></span></div><div class="service-row"><span class="service-mark">${icon("server", 16)}</span><span class="service-label">${"API"}</span><span class="service-state${S.apiHealth ? " online" : ""}">${escapeHtml(t(S.apiHealth ? "connected" : "unavailableShort"))}</span></div><div class="service-row"><span class="service-mark">${icon("layers", 16)}</span><span class="service-label">${"Database"}</span><span class="service-state${S.apiHealth ? " online" : ""}">${escapeHtml(t(S.apiHealth ? "connected" : "unavailableShort"))}</span></div><div class="service-row"><span class="service-mark">${icon("plug-zap", 16)}</span><span class="service-label">${escapeHtml(t("providers"))}</span><span class="service-state">${escapeHtml(t("unavailableShort"))}</span></div><div class="status-note"><span>ⓘ</span>${escapeHtml(t("apiBoundaryText"))}</div></article></section>`;
  mountLivePanel(content);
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
  if (!document.querySelector("#project-total")) return;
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
  const counts = Object.fromEntries(results.map((r, i) => [metrics[i][0], r.status === "fulfilled" && Array.isArray(r.value.items) ? r.value.items.length : null]));
  const setStep = (route, key, none, some) => { const el = document.querySelector(`.setup-item[data-route="${route}"] small`); if (el && counts[key] !== null && counts[key] !== undefined) el.textContent = counts[key] ? some(counts[key]) : none; };
  setStep("providers", "provider", "Not connected yet", (n) => `${n} connected`);
  setStep("projects", "project", "No project yet", (n) => `${n} created`);
  setStep("agents", "agent", "No agent yet", (n) => `${n} created`);
  const rows = document.querySelectorAll(".status-panel .service-row .service-state");
  if (rows[2] && counts.provider !== null && counts.provider !== undefined) { rows[2].textContent = counts.provider ? "Connected" : "None connected"; rows[2].classList.toggle("online", counts.provider > 0); }
  if (apiConnected) document.querySelector(".status-panel .status-note")?.remove();
}

export { renderDashboard as render };

