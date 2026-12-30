import { providerIdentity } from "../provider-identity.js";
import { providerMark } from "../provider-identity.js";
import { mountNewItem } from "../new-item.js";
import { icon } from "../icons.js";
import { API_BASE, S, apiRequest, content, escapeHtml, openAuth, providerTypesByKey, showToast, t } from "../core.js";

export function renderProjectGovernancePanel(projectId) {
  content.insertAdjacentHTML("beforeend", `<section class="panel tasks-panel" id="project-governance-panel"><div class="panel-heading"><div><div class="eyebrow">Orchestrator</div><h2>Plan from one goal</h2></div><span class="policy-tag">Free models only · creates tasks · executes nothing</span></div><form id="plan-form"><textarea name="goal" required minlength="10" maxlength="8000" rows="3" placeholder="Describe the goal in your own words"></textarea><button class="primary-button" type="submit">Create plan</button></form><div id="plan-result"></div><div class="panel-heading"><div><div class="eyebrow">Approvals</div><h2>Waiting for your decision</h2></div></div><div id="approval-list"><p>Loading…</p></div></section>`);
  const list = document.querySelector("#approval-list");
  const refresh = async () => {
    try {
      const result = await apiRequest(`/api/v1/approvals?projectId=${encodeURIComponent(projectId)}&status=PENDING`);
      if (!list.isConnected) return;
      list.innerHTML = result.items.length ? result.items.map((item) => `<article class="task-row"><span class="task-marker">⚑</span><span><strong>${escapeHtml(item.actionKey)} <code>${escapeHtml(item.risk)}</code></strong><small>${escapeHtml(item.roleKey)}${item.agentKey ? ` · ${escapeHtml(item.agentKey)}` : ""} · ${escapeHtml(item.summary)}</small></span><button class="text-button" data-approve="${escapeHtml(item.id)}" data-label="${escapeHtml(item.actionKey)}">Approve</button><button class="text-button" data-reject="${escapeHtml(item.id)}">Reject</button></article>`).join("") : `<p class="empty-task">Nothing is waiting for approval.</p>`;
    } catch (error) { if (list.isConnected) list.innerHTML = `<p class="error-state">${escapeHtml(error.message)}</p>`; }
  };
  list.addEventListener("click", async (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const approve = target?.getAttribute("data-approve"); const reject = target?.getAttribute("data-reject");
    const id = approve || reject;
    if (!id) return;
    if (approve && !window.confirm(`Approve '${target.getAttribute("data-label")}' once? It can be used a single time and expires in 24 hours.`)) return;
    try { await apiRequest(`/api/v1/approvals/${encodeURIComponent(id)}/decide`, { method: "POST", body: { decision: approve ? "APPROVED" : "REJECTED" } }); showToast(approve ? "Approved" : "Rejected"); await refresh(); }
    catch (error) { showToast(error.message); }
  });
  document.querySelector("#plan-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget; const button = form.querySelector("button[type=submit]"); const box = document.querySelector("#plan-result");
    button.disabled = true; box.innerHTML = "<p>Planning with a free model…</p>";
    try {
      const plan = await apiRequest(`/api/v1/projects/${encodeURIComponent(projectId)}/orchestrate`, { method: "POST", body: { goal: String(new FormData(form).get("goal") || "") } });
      box.innerHTML = `<p>${escapeHtml(plan.summary)}</p><ul>${plan.tasks.map((task) => `<li><strong>${escapeHtml(task.title)}</strong> — ${escapeHtml(task.role)}</li>`).join("")}</ul><p><small>${escapeHtml(plan.note)}</small></p>`;
      form.reset(); showToast("Plan created. Reload the task list to see the tasks.");
    } catch (error) { box.innerHTML = `<p class="error-state">${escapeHtml(error.message)}</p>`; }
    finally { button.disabled = false; }
  });
  void refresh();
}

export const SPECIALTIES = [["general", "General", "folder-kanban"], ["software", "Software and coding", "code"], ["web", "Websites and apps", "globe"], ["mobile", "Mobile apps", "smartphone"], ["data", "Data and analytics", "chart"], ["database", "Databases", "database"], ["ai", "AI and agents", "bot"], ["design", "Design and images", "image"], ["video", "Video and media", "film"], ["content", "Reports and writing", "file-text"], ["security", "Security", "shield"], ["infra", "Servers and cloud", "server"]];
const specialtyIcon = (id) => (SPECIALTIES.find((x) => x[0] === id) ?? SPECIALTIES[0])[2];

export async function renderProjects() {
  if (!S.authState) {
    content.innerHTML = `<section class="page-heading"><div><div class="eyebrow">${escapeHtml(t("sections"))}</div><h1>${escapeHtml(t("projectTitle"))}</h1><p class="lead">${escapeHtml(t("projectDesc"))}</p></div></section><section class="panel section-status"><div class="empty-illustration">▦</div><h2>${escapeHtml(t("signInRequired"))}</h2><button class="primary-button" id="projects-sign-in">${escapeHtml(t("signIn"))}</button></section>`;
    document.querySelector("#projects-sign-in").addEventListener("click", () => openAuth("login"));
    return;
  }
  if (S.activeProjectId) { await renderProjectDetail(S.activeProjectId); return; }
  content.innerHTML = `<section class="page-heading"><div><div class="eyebrow">${escapeHtml(t("sections"))}</div><h1>${escapeHtml(t("projectTitle"))}</h1><p class="lead">${escapeHtml(t("projectDesc"))}</p></div><div id="np-slot"></div></section><form class="panel create-form hidden" id="project-create-form"><ol class="proj-steps"><li><strong>Name it.</strong> Give the project a name; the short code is filled for you.</li><li><strong>Pick a team and a framework</strong> (optional). Agents come from the Agents page.</li><li><strong>Create, then open it</strong> to add tasks, run them and see the files.</li></ol><div class="form-grid"><label>Project name<input name="name" required minlength="2" maxlength="160" placeholder="Online store redesign" /></label><label>Short code<input name="key" required pattern="[A-Z][A-Z0-9_\\-]{1,31}" maxlength="32" placeholder="STORE" /><small>A short ID for this project, like STORE. It is not a secret and not an API key. It is filled from the name; change it if you want.</small></label><label class="full-field">Folder on your computer (optional)<input name="localPath" maxlength="500" placeholder="/home/you/projects/my-project" /><small>Where the project files live. It is saved with the project as a note; open the project to get the terminal command that works in this folder.</small></label><label class="full-field">Project specialty<select name="specialty">${SPECIALTIES.map(([v, l]) => `<option value="${v}">${escapeHtml(l)}</option>`).join("")}</select><small>It sets the project icon.</small></label><label class="full-field">What is this project for?<textarea name="description" maxlength="10000" rows="2" placeholder="One or two sentences about the goal"></textarea></label><label class="full-field">Agent team (optional)<select name="agentKeys" id="project-agent" multiple size="4"></select><small>Pick the agents who work on this project (hold Ctrl or Cmd to pick several). Create agents first on the Agents page.</small></label><label class="full-field">Framework (optional)<select name="framework" id="project-framework"><option value="">No framework</option><option value="orchestrator">Orchestrator</option><option value="workflows">Workflows</option><option value="smart-routing">Smart routing</option></select><small id="project-framework-help">Choose how work is organized in this project.</small></label></div><div class="ag-actions"><button class="primary-button" type="submit">Create project</button><button class="text-button" type="button" id="project-cancel">Cancel</button></div></form><div class="project-grid" id="project-list"><section class="panel loading-state">${escapeHtml(t("loading"))}</section></div>`;
  { const openForm = () => { const f = document.querySelector("#project-create-form"); f.classList.remove("hidden"); f.scrollIntoView({ block: "center" }); f.elements.name.focus(); };
    mountNewItem(document.querySelector("#np-slot"), { label: t("newProject"), listLabel: "Open a project", items: [], onNew: openForm, onPick: (x) => { S.activeProjectId = x.id; void renderProjects(); } }); }
  document.querySelector("#project-create-form").addEventListener("submit", createProjectFromForm);
  { const f = document.querySelector("#project-create-form");
    document.querySelector("#project-cancel").addEventListener("click", () => f.classList.add("hidden"));
    f.elements.name.addEventListener("input", () => { if (!f.elements.key.dataset.touched) f.elements.key.value = f.elements.name.value.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^[^A-Z]+|-+$/g, "").slice(0, 32); });
    f.elements.key.addEventListener("input", () => { f.elements.key.dataset.touched = "1"; });
    apiRequest("/api/v1/agents").then((r) => { const sel = f.querySelector("#project-agent"); if (!r.items.length) sel.insertAdjacentHTML("beforeend", `<option value="" disabled>No agents yet. Create one on the Agents page.</option>`); for (const a of r.items) sel.insertAdjacentHTML("beforeend", `<option value="${escapeHtml(a.key)}">${escapeHtml(a.name)}</option>`); }).catch(() => {});
    const FW = { "": "Choose how work is organized in this project.", orchestrator: "Orchestrator: you write one goal and a free model turns it into tasks with roles. It plans only; nothing is executed without your approval.", workflows: "Workflows: ordered steps you define on the Workflows page.", "smart-routing": "Smart routing: each request picks the best enabled free model automatically." };
    f.querySelector("#project-framework").addEventListener("change", (e) => { f.querySelector("#project-framework-help").textContent = FW[e.target.value] || FW[""]; }); }
  const list = document.querySelector("#project-list");
  list.insertAdjacentHTML("beforebegin", `<form class="pv-filterbar pj-filter" id="pj-filter"><label class="pvf"><span>Show</span><select name="f" aria-label="Project filter"><option value="active">Projects</option><option value="archived">Archived projects</option><option value="all">All projects</option></select></label><div class="pvf-actions"><button type="submit" class="ico-btn" title="Apply filter" aria-label="Apply filter">${icon("check", 22)}</button></div></form>`);
  let all = [], filter = "active";
  const card = (p) => {
    const spec = SPECIALTIES.find((x) => x[0] === p.settings?.specialty) ?? SPECIALTIES[0], archived = p.status === "ARCHIVED";
    return `<article class="panel pj-card${archived ? " archived" : ""}" data-id="${escapeHtml(p.id)}"><header><span class="project-card-mark" title="${escapeHtml(spec[1])}">${icon(spec[2], 22)}</span><div><strong>${escapeHtml(p.name)}</strong><small>${escapeHtml(p.key)} · ${escapeHtml(spec[1])}${archived ? " · Archived" : ""}</small></div></header>
      <p>${escapeHtml(p.description || "No description yet.")}</p>
      <footer><button type="button" class="primary-button" data-act="open">${icon("arrow-up-right", 15)} Open project</button>
        <span class="pj-icons"><button type="button" class="ico-btn" data-act="edit" title="Edit" aria-label="Edit project">${icon("pencil", 19)}</button>
        <button type="button" class="ico-btn" data-act="archive" title="${archived ? "Restore" : "Archive"}" aria-label="${archived ? "Restore project" : "Archive project"}">${icon(archived ? "rotate-ccw" : "archive", 19)}</button>
        <button type="button" class="ico-btn danger" data-act="delete" title="Delete" aria-label="Delete project">${icon("trash", 19)}</button></span></footer>
      <form class="pj-edit hidden"><input name="name" required minlength="2" maxlength="160" value="${escapeHtml(p.name)}" aria-label="Project name"/><textarea name="description" rows="2" maxlength="10000" aria-label="Description">${escapeHtml(p.description || "")}</textarea>
        <select name="specialty" aria-label="Specialty">${SPECIALTIES.map(([v, l]) => `<option value="${v}"${v === spec[0] ? " selected" : ""}>${escapeHtml(l)}</option>`).join("")}</select>
        <div class="ag-actions"><button class="primary-button" type="submit">Save</button><button class="text-button" type="button" data-act="cancel">Cancel</button></div></form></article>`;
  };
  const draw = () => {
    const shown = all.filter((p) => filter === "all" || (filter === "archived") === (p.status === "ARCHIVED"));
    list.innerHTML = shown.length ? shown.map(card).join("") : `<section class="panel loading-state">${escapeHtml(filter === "archived" ? "No archived projects." : t("noProjects"))}</section>`;
  };
  document.querySelector("#pj-filter").addEventListener("submit", (event) => { event.preventDefault(); filter = event.currentTarget.elements.f.value; draw(); });
  list.addEventListener("click", async (event) => {
    const b = event.target.closest?.("[data-act]"); if (!b) return;
    const el = b.closest(".pj-card"), p = all.find((x) => x.id === el.dataset.id), act = b.dataset.act;
    if (act === "open") { S.activeProjectId = p.id; void renderProjects(); }
    else if (act === "edit") el.querySelector(".pj-edit").classList.remove("hidden");
    else if (act === "cancel") el.querySelector(".pj-edit").classList.add("hidden");
    else if (act === "archive") { try { Object.assign(p, await apiRequest(`/api/v1/projects/${encodeURIComponent(p.id)}`, { method: "PATCH", body: { status: p.status === "ARCHIVED" ? "ACTIVE" : "ARCHIVED" } })); showToast(p.status === "ARCHIVED" ? "Project archived" : "Project restored"); draw(); } catch (error) { showToast(error.message); } }
    else if (act === "delete") {
      if (!window.confirm(`Delete "${p.name}"? Its tasks and files are deleted too. This cannot be undone. Archive it instead to keep it.`)) return;
      try { await apiRequest(`/api/v1/projects/${encodeURIComponent(p.id)}`, { method: "DELETE" }); all = all.filter((x) => x.id !== p.id); showToast("Project deleted"); draw(); } catch (error) { showToast(error.message); }
    }
  });
  list.addEventListener("submit", async (event) => {
    event.preventDefault();
    const el = event.target.closest(".pj-card"), p = all.find((x) => x.id === el.dataset.id), f = event.target.elements;
    try { Object.assign(p, await apiRequest(`/api/v1/projects/${encodeURIComponent(p.id)}`, { method: "PATCH", body: { name: f.name.value.trim(), description: f.description.value, settings: { ...(p.settings || {}), specialty: f.specialty.value } } })); showToast("Project saved"); draw(); }
    catch (error) { showToast(error.message); }
  });
  try {
    all = (await apiRequest("/api/v1/projects")).items;
    if (!list.isConnected) return;
    draw();
  } catch (error) { if (list.isConnected) list.innerHTML = `<section class="panel loading-state error-state">${escapeHtml(error.message)}</section>`; }
}

export async function createProjectFromForm(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form));
  const button = form.querySelector("button[type=submit]"); button.disabled = true;
  const { localPath, agentKeys, framework, specialty, ...base } = values;
  const team = new FormData(form).getAll("agentKeys").map(String).filter(Boolean);
  const settings = { ...Object.fromEntries(Object.entries({ localPath, framework, specialty }).filter(([, v]) => v)), ...(team.length ? { agentKeys: team } : {}) };
  try { await apiRequest("/api/v1/projects", { method: "POST", body: { ...base, ...(Object.keys(settings).length ? { settings } : {}) } }); showToast(t("projectCreated")); S.activeProjectId = null; await renderProjects(); }
  catch (error) { showToast(error.message); button.disabled = false; }
}

export async function renderProjectDetail(projectId) {
  content.innerHTML = `<section class="page-heading"><button class="text-button" id="back-projects">${escapeHtml(t("backProjects"))}</button></section><section class="panel loading-state">${escapeHtml(t("loading"))}</section>`;
  document.querySelector("#back-projects").addEventListener("click", () => { S.activeProjectId = null; void renderProjects(); });
  try {
    const [project, taskResult] = await Promise.all([apiRequest(`/api/v1/projects/${encodeURIComponent(projectId)}`), apiRequest(`/api/v1/projects/${encodeURIComponent(projectId)}/tasks`)]);
    if (location.pathname !== "/projects" || S.activeProjectId !== projectId) return;
    content.innerHTML = `<section class="page-heading"><div><button class="text-button" id="back-projects">${escapeHtml(t("backProjects"))}</button><div class="eyebrow project-keyline">${escapeHtml(project.key)} · ${escapeHtml(project.status)}</div><h1>${escapeHtml(project.name)}</h1><p class="lead">${escapeHtml(project.description || t("projectDesc"))}</p>${(() => { const st = project.settings || {}; const bits = [st.framework ? `Framework: ${st.framework}` : "", Array.isArray(st.agentKeys) && st.agentKeys.length ? `Team: ${st.agentKeys.join(", ")}` : "", st.localPath ? `Folder: ${st.localPath}` : ""].filter(Boolean); return bits.length ? `<p class="lead"><small>${bits.map(escapeHtml).join(" · ")}</small></p>` : ""; })()}</div></section><section class="panel tasks-panel"><div class="panel-heading"><div><div class="eyebrow">${escapeHtml(t("operations"))}</div><h2>${escapeHtml(t("tasks"))}</h2></div><span class="policy-tag">${taskResult.items.length} ${escapeHtml(t("taskCount"))}</span></div><form class="inline-task-form" id="task-create-form"><input name="title" required minlength="3" maxlength="200" placeholder="${escapeHtml(t("taskTitle"))}" /><input name="description" maxlength="20000" placeholder="${escapeHtml(t("taskDescription"))}" /><button class="primary-button" type="submit">＋ ${escapeHtml(t("createTask"))}</button></form><div class="task-list">${taskResult.items.length ? taskResult.items.map((task) => `<article class="task-row"><span class="task-marker">${task.status === "DONE" ? "✓" : "·"}</span><span><strong>${escapeHtml(task.title)}</strong><small>${escapeHtml(task.status)} · ${escapeHtml(task.priority)}</small></span></article>`).join("") : `<p class="empty-task">${escapeHtml(t("noData"))}</p>`}</div></section><section class="panel tasks-panel project-ai-panel"><div class="panel-heading"><div><div class="eyebrow">${escapeHtml(t("models"))}</div><h2>Run a project request</h2></div><span class="policy-tag">Verified free or self-hosted only</span></div><p class="panel-description">Requests use the central provider gateway. Only enabled models with verified free pricing or self-hosted classification are eligible. Unknown and paid models remain blocked.</p><form class="project-ai-form" id="project-ai-form"><label for="project-ai-prompt">Prompt</label><textarea id="project-ai-prompt" name="prompt" required minlength="1" maxlength="12000" rows="4" placeholder="Describe the task for the selected model"></textarea><button class="primary-button" type="submit">Run request</button></form><p class="error-state hidden" id="project-ai-error" role="status"></p><section class="provider-card hidden" id="project-ai-result" aria-live="polite"><strong id="project-ai-model"></strong><pre id="project-ai-output"></pre><small id="project-ai-usage"></small></section></section>`;
    document.querySelector("#back-projects").addEventListener("click", () => { S.activeProjectId = null; void renderProjects(); });
    document.querySelector("#task-create-form").addEventListener("submit", (event) => createTaskFromForm(event, projectId));
    const aiForm = document.querySelector("#project-ai-form");
    aiForm.insertAdjacentHTML("afterbegin", `<label for="project-ai-model-select">Model</label><div class="project-model-select"><span id="project-model-icon"></span><select id="project-ai-model-select" name="modelKey" required disabled><option value="">Loading eligible models…</option></select></div><small id="project-ai-model-hint" role="status">Only available models with verified free or self-hosted pricing and approved privacy are listed.</small>`);
    aiForm.addEventListener("submit", (event) => executeProjectRequest(event, projectId));
    document.querySelector("#project-ai-model-select").addEventListener("change", updateProjectModelMark);
    void loadProjectExecutionModels();
    renderProjectConnectionPanel(project);
    renderProjectEditPanel(project);
    renderProjectApiKeysPanel(projectId);
    renderProjectGovernancePanel(projectId);
  } catch (error) { content.innerHTML = `<section class="panel loading-state error-state">${escapeHtml(error.message)}</section><button class="text-button" id="back-projects">${escapeHtml(t("backProjects"))}</button>`; document.querySelector("#back-projects").addEventListener("click", () => { S.activeProjectId = null; void renderProjects(); }); }
}

export function renderProjectEditPanel(project) {
  const STATUS = ["DRAFT", "ACTIVE", "ON_HOLD", "COMPLETED", "ARCHIVED", "CANCELLED"];
  const anchor = document.querySelector("#project-connect-panel") || content.querySelector(".page-heading");
  anchor.insertAdjacentHTML("afterend", `<section class="panel tasks-panel" id="project-edit-panel"><div class="panel-heading"><div><div class="eyebrow">Settings</div><h2>Edit this project</h2></div></div>
    <form class="st-form" id="project-edit-form">
      <label class="af-field"><span>Name</span><input name="name" required minlength="2" maxlength="160" value="${escapeHtml(project.name)}"/></label>
      <label class="af-field"><span>Description</span><textarea name="description" rows="3" maxlength="10000">${escapeHtml(project.description || "")}</textarea></label>
      <label class="af-field"><span>Status</span><select name="status">${STATUS.map((x) => `<option value="${x}"${x === project.status ? " selected" : ""}>${x}</option>`).join("")}</select></label>
      <button class="primary-button" type="submit">Save changes</button>
    </form></section>`);
  document.querySelector("#project-edit-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const f = event.currentTarget;
    try {
      const updated = await apiRequest(`/api/v1/projects/${encodeURIComponent(project.id)}`, { method: "PATCH", body: { name: f.elements.name.value.trim(), description: f.elements.description.value, status: f.elements.status.value } });
      Object.assign(project, updated);
      const h1 = content.querySelector("h1"); if (h1) h1.textContent = project.name;
      const key = content.querySelector(".project-keyline"); if (key) key.textContent = `${project.key} · ${project.status}`;
      showToast("Project saved");
    } catch (error) { showToast(error.message); }
  });
}

export function renderProjectConnectionPanel(project) {
  const folder = project.settings?.localPath || "";
  const base = `${(API_BASE === "" ? location.origin : API_BASE).replace(/\/+$/, "")}/v1`;
  const command = () => { const path = form.elements.localPath.value.trim(); return path ? `cd "${path.replace(/(["\\$`])/g, "\\$1")}" && rawaq` : "rawaq"; };
  content.querySelector(".page-heading").insertAdjacentHTML("afterend", `<section class="panel tasks-panel" id="project-connect-panel"><div class="panel-heading"><div><div class="eyebrow">Connection</div><h2>How to work on this project</h2></div></div><div class="how-steps">
    <div><h3>Terminal</h3><p>Run this to let RawaQ AI work on the files of the project folder. It asks before it writes or runs anything.</p><form id="project-folder-form"><input name="localPath" maxlength="500" placeholder="/home/you/projects/my-project" aria-label="Project folder" value="${escapeHtml(folder)}"/><code></code><button class="primary-button" type="submit">Save folder</button> <button class="text-button" type="button" data-copy>Copy command</button></form></div>
    <div><h3>Desktop app</h3><p>Open Projects, create a project and choose the same folder. Desktop projects are stored on this computer, separately from this page.</p></div>
    <div><h3>Your apps and tools</h3><p>Use this address with a key from the API keys panel below.</p><code>${escapeHtml(base)}</code></div>
    <div><h3>Linked platforms</h3><p id="project-linked">Checking…</p><a class="text-button" href="/integrations">Open integrations</a></div></div></section>`);
  const form = document.querySelector("#project-folder-form");
  const show = () => { form.querySelector("code").textContent = command(); };
  show();
  form.elements.localPath.addEventListener("input", show);
  form.querySelector("[data-copy]").addEventListener("click", async () => { try { await navigator.clipboard.writeText(command()); showToast("Command copied"); } catch { showToast("Copy failed — select the command and copy it manually"); } });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const settings = { ...(project.settings || {}), localPath: form.elements.localPath.value.trim() };
    try { await apiRequest(`/api/v1/projects/${encodeURIComponent(project.id)}`, { method: "PATCH", body: { settings } }); project.settings = settings; showToast("Folder saved"); }
    catch (error) { showToast(error.message); }
  });
  apiRequest("/api/v1/integrations").then((r) => { const on = r.items.filter((i) => i.connected).map((i) => i.key); const el = document.querySelector("#project-linked"); if (el) el.textContent = on.length ? `Connected: ${on.join(", ")}` : "No platform is connected yet."; })
    .catch(() => { const el = document.querySelector("#project-linked"); if (el) el.textContent = "Connection state is not available."; });
}

export function renderProjectApiKeysPanel(projectId) {
  const base = `${(API_BASE === "" ? location.origin : API_BASE).replace(/\/+$/, "")}/v1`;
  content.insertAdjacentHTML("beforeend", `<section class="panel tasks-panel" id="project-keys-panel"><div class="panel-heading"><div><div class="eyebrow">Gateway</div><h2>API keys</h2></div><span class="policy-tag">Free models only</span></div><p class="panel-description">Use a key to call this project's free models from OpenAI-compatible and Anthropic-compatible tools. Base URL: <code>${escapeHtml(base)}</code>. Endpoints: <code>/chat/completions</code>, <code>/responses</code>, <code>/messages</code>, <code>/models</code>. A key is shown once, when it is created.</p><form class="inline-task-form" id="project-key-form"><input name="name" required minlength="1" maxlength="80" placeholder="Key name" /><input name="expiresInDays" type="number" min="1" max="365" step="1" placeholder="Expires in days (optional)" /><button class="primary-button" type="submit">＋ Create key</button></form><section class="provider-card hidden" id="project-key-secret" aria-live="polite"><strong>Copy this key now — it will not be shown again</strong><pre id="project-key-value"></pre><button class="text-button" type="button" id="project-key-copy">Copy</button></section><div class="task-list" id="project-key-list"></div></section>`);
  const list = document.querySelector("#project-key-list");
  const secretBox = document.querySelector("#project-key-secret");
  const refresh = async () => {
    try {
      const result = await apiRequest(`/api/v1/projects/${encodeURIComponent(projectId)}/api-keys`);
      if (!list.isConnected) return;
      const now = Date.now();
      list.innerHTML = result.items.length ? result.items.map((item) => {
        const state = item.revokedAt ? "Revoked" : item.expiresAt && new Date(item.expiresAt).getTime() <= now ? "Expired" : "Active";
        const detail = `${state} · created ${new Date(item.createdAt).toLocaleDateString()}${item.expiresAt ? ` · expires ${new Date(item.expiresAt).toLocaleDateString()}` : ""}${item.lastUsedAt ? ` · last used ${new Date(item.lastUsedAt).toLocaleDateString()}` : ""}`;
        return `<article class="task-row"><span class="task-marker">${state === "Active" ? "✓" : "·"}</span><span><strong>${escapeHtml(item.name)} <code>fai_…${escapeHtml(item.keyPrefix)}</code></strong><small>${escapeHtml(detail)}</small></span>${state === "Active" ? `<button class="text-button" type="button" data-revoke="${escapeHtml(item.id)}">Revoke</button>` : ""}</article>`;
      }).join("") : `<p class="empty-task">No API keys yet.</p>`;
    } catch (error) { if (list.isConnected) list.innerHTML = `<p class="error-state">${escapeHtml(error.message)}</p>`; }
  };
  list.addEventListener("click", async (event) => {
    const id = event.target instanceof Element ? event.target.getAttribute("data-revoke") : null;
    if (!id || !window.confirm("Revoke this key? Tools using it will stop working immediately.")) return;
    try { await apiRequest(`/api/v1/projects/${encodeURIComponent(projectId)}/api-keys/${encodeURIComponent(id)}`, { method: "DELETE" }); showToast("Key revoked"); await refresh(); }
    catch (error) { showToast(error.message); }
  });
  document.querySelector("#project-key-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const body = { name: String(values.get("name") || "").trim() };
    const days = String(values.get("expiresInDays") || "").trim();
    if (days) body.expiresInDays = Number(days);
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      const created = await apiRequest(`/api/v1/projects/${encodeURIComponent(projectId)}/api-keys`, { method: "POST", body });
      document.querySelector("#project-key-value").textContent = created.key;
      secretBox.classList.remove("hidden");
      form.reset();
      await refresh();
    } catch (error) { showToast(error.message); }
    finally { button.disabled = false; }
  });
  document.querySelector("#project-key-copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(document.querySelector("#project-key-value").textContent || ""); showToast("Key copied"); }
    catch { showToast("Copy failed — select the key and copy it manually"); }
  });
  void refresh();
}

export async function loadProjectExecutionModels() {
  const select = document.querySelector("#project-ai-model-select");
  const hint = document.querySelector("#project-ai-model-hint");
  const runButton = document.querySelector("#project-ai-form button[type=submit]");
  if (!select || !hint || !runButton) return;
  try {
    const models = await apiRequest("/api/v1/models");
    try { const providers = await apiRequest("/api/v1/providers"); for (const provider of providers.items) providerTypesByKey.set(provider.key, provider.providerType); } catch { /* labels fall back to neutral provider identity */ }
    if (!select.isConnected) return;
    const eligible = models.items.filter((model) => model.availability === "AVAILABLE" && model.privacyApproved === true && model.capabilities.includes("TEXT_GENERATION") && (model.billingMode === "SELF_HOSTED" || (model.billingMode === "FREE" && model.freeTierStatus === "VERIFIED_FREE") || (model.billingMode === "FREE_LIMITED" && model.freeTierStatus === "VERIFIED_LIMITED" && model.quotaPolicy)));
    select.innerHTML = eligible.length ? `<option value="">Select an eligible model</option>${eligible.map((model) => `<option value="${escapeHtml(model.key)}">${escapeHtml(providerIdentity(providerTypesByKey.get(model.providerKey)).name)} · ${escapeHtml(model.displayName)} · ${escapeHtml(model.billingMode === "SELF_HOSTED" ? "Self-hosted" : "Verified free")}</option>`).join("")}` : `<option value="">No eligible model available</option>`;
    select.disabled = eligible.length === 0;
    runButton.disabled = true;
    hint.textContent = eligible.length ? `${eligible.length} currently available model${eligible.length === 1 ? "" : "s"} meet the free-only and privacy policy. Select one before running.` : "No model currently meets the required availability, pricing, text-generation, and privacy policy.";
    select.dataset.modelTypes = JSON.stringify(Object.fromEntries(eligible.map((model) => [model.key, providerTypesByKey.get(model.providerKey) || "UNKNOWN"])));
  } catch (error) {
    select.innerHTML = `<option value="">Models could not be loaded</option>`;
    select.disabled = true;
    runButton.disabled = true;
    hint.textContent = `Model list unavailable: ${error.message}`;
  }
}

export function updateProjectModelMark(event) {
  const select = event.currentTarget;
  const types = JSON.parse(select.dataset.modelTypes || "{}");
  const type = types[select.value];
  const mark = document.querySelector("#project-model-icon");
  const runButton = document.querySelector("#project-ai-form button[type=submit]");
  if (mark) mark.innerHTML = type ? providerMark(type, `${providerIdentity(type).name} provider`) : "";
  if (runButton) runButton.disabled = !select.value;
}

export async function executeProjectRequest(event, projectId) {
  event.preventDefault();
  const form = event.currentTarget;
  const prompt = new FormData(form).get("prompt");
  const button = form.querySelector("button[type=submit]");
  const error = document.querySelector("#project-ai-error");
  const resultPanel = document.querySelector("#project-ai-result");
  button.disabled = true;
  error.classList.add("hidden");
  resultPanel.classList.add("hidden");
  try {
    const result = await apiRequest(`/api/v1/projects/${encodeURIComponent(projectId)}/ai/execute`, {
      method: "POST",
      body: {
        selection: { capabilities: ["TEXT_GENERATION"], modelKey: new FormData(form).get("modelKey"), requireFree: true, requirePrivacyApproved: true },
        operation: "CHAT",
        messages: [{ role: "user", content: prompt }],
        parameters: {},
        requestId: `web-${crypto.randomUUID()}`,
        maxFallbacks: 0,
      },
    });
    if (!resultPanel.isConnected) return;
    document.querySelector("#project-ai-model").innerHTML = `${providerMark(providerTypesByKey.get(result.providerKey), `${result.providerKey} provider`)} ${escapeHtml(result.providerKey)} · ${escapeHtml(result.modelKey)}`;
    document.querySelector("#project-ai-output").textContent = typeof result.output === "string" ? result.output : JSON.stringify(result.output, null, 2);
    document.querySelector("#project-ai-usage").textContent = result.usage ? `Usage: ${result.usage.totalTokens ?? "unknown"} tokens` : "Usage was not returned by the provider";
    resultPanel.classList.remove("hidden");
  } catch (requestError) {
    if (error.isConnected) { error.textContent = requestError.message; error.classList.remove("hidden"); }
  } finally {
    if (button.isConnected) button.disabled = false;
  }
}

export async function createTaskFromForm(event, projectId) {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(event.currentTarget));
  try { await apiRequest(`/api/v1/projects/${encodeURIComponent(projectId)}/tasks`, { method: "POST", body: values }); showToast(t("taskCreated")); await renderProjectDetail(projectId); }
  catch (error) { showToast(error.message); }
}

export { renderProjects as render };
