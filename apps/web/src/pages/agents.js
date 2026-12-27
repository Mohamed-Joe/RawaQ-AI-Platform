// Agents page: one tab per kind of thing (agents, skills, roles, plugins, integrations), each with its own list and its own create form.
import { mountNewItem } from "../new-item.js";
import { S, apiRequest, content, escapeHtml, openAuth, renderSection, showToast, t } from "../core.js";

const slug = (value) => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
const CAPABILITIES = ["REASONING", "CODING", "RESEARCH", "PLANNING", "WRITING", "ANALYSIS", "DATA_PROCESSING", "TESTING", "DOCUMENTATION", "IMAGE", "AUDIO", "VIDEO", "BROWSER", "TOOL_USE"];
const CATEGORIES = ["DEVELOPMENT", "ORCHESTRATION", "INFRASTRUCTURE", "SECURITY", "DOCUMENTATION", "CUSTOM"];
const TABS = [["agents", "Agents"], ["skills", "Skills"], ["roles", "Roles"], ["plugins", "Plugins"], ["integrations", "Integrations"]];
const options = (items, label = (x) => x, value = (x) => x) => items.map((x) => `<option value="${escapeHtml(value(x))}">${escapeHtml(label(x))}</option>`).join("");
const field = (label, control, hint = "") => `<label class="af-field"><span>${escapeHtml(label)}</span>${control}${hint ? `<small>${escapeHtml(hint)}</small>` : ""}</label>`;
const card = (title, meta, body = "", extra = "") => `<article class="ag-card"><strong>${escapeHtml(title)}</strong><small>${escapeHtml(meta)}</small>${body ? `<p>${body}</p>` : ""}${extra}</article>`;
const empty = (text) => `<p class="pd-empty">${escapeHtml(text)}</p>`;

export async function renderAgents() {
  renderSection("agents", t("agentTitle"), "✳");
  content.querySelector(".info-panel")?.remove();
  const section = content.querySelector(".section-status");
  if (!S.authState) { section.innerHTML = `<h2>Sign in to manage agents</h2><button class="primary-button" id="agent-sign-in">${escapeHtml(t("signIn"))}</button>`; section.querySelector("#agent-sign-in").addEventListener("click", () => openAuth("login")); return; }
  section.innerHTML = `<div class="ag-top"><div id="np-slot"></div></div><nav class="ag-tabs" role="tablist">${TABS.map(([k, l], i) => `<button type="button" role="tab" class="ag-tab${i ? "" : " active"}" data-tab="${k}">${l}</button>`).join("")}</nav><div id="ag-panel"></div>`;
  const panel = section.querySelector("#ag-panel");
  let data = { roles: [], skills: [], plugins: [], actions: [] }, agents = [];
  const load = async () => {
    try { data = await apiRequest("/api/v1/catalog"); } catch (error) { showToast(error.message); }
    try { agents = (await apiRequest("/api/v1/agents")).items; } catch { agents = []; }
  };
  const chips = (actions) => { const risk = new Map(data.actions.map((a) => [a.key, a.risk])); return actions.map((k) => `<code title="${escapeHtml(risk.get(k) || "")}">${escapeHtml(k)}${["EXTERNAL", "IRREVERSIBLE"].includes(risk.get(k)) ? " ⚑" : ""}</code>`).join(" "); };
  const head = (title, text, button, limits = "") => `<div class="ag-head"><div><h2>${title}</h2><p>${text}</p>${limits ? `<p class="ag-limits">${limits}</p>` : ""}</div>${button ? `<button class="primary-button" data-create="${button}">＋ Create</button>` : ""}</div>`;
  const forms = {
    agents: () => `<form class="panel ag-form hidden" id="ag-form-agents"><h3>New agent</h3>
      ${field("Name", `<input name="name" required minlength="2" maxlength="160"/>`)}
      ${field("Key", `<input name="key" required pattern="[a-z0-9._-]{2,100}"/>`, "Lowercase letters, digits, dot, dash. Filled from the name.")}
      ${field("Description", `<textarea name="description" rows="2" maxlength="10000"></textarea>`)}
      ${field("Instructions", `<textarea name="systemInstructions" rows="4" required></textarea>`, "What the agent should do and how.")}
      ${field("Capabilities", `<select name="capabilities" multiple size="5" required>${options(CAPABILITIES)}</select>`, "Choose one or more.")}
      ${field("Roles", `<select name="roles" multiple size="5" required>${options(data.roles, (r) => `${r.name} (${r.key})`, (r) => r.key)}</select>`, "Roles decide which actions the agent may take.")}
      <div class="ag-actions"><button class="primary-button" type="submit">Create agent</button><button class="text-button" type="button" data-cancel>Cancel</button></div></form>`,
    skills: () => `<form class="panel ag-form hidden" id="ag-form-skills"><h3>New skill</h3>
      ${field("Name", `<input name="name" required minlength="2" maxlength="120"/>`)}
      ${field("Key", `<input name="key" required pattern="[a-z][a-z0-9._-]{2,63}"/>`)}
      ${field("Description", `<input name="description" maxlength="1000"/>`)}
      ${field("Category", `<select name="category">${options(CATEGORIES)}</select>`)}
      ${field("Instructions", `<textarea name="instructions" rows="4" required minlength="10" maxlength="8000"></textarea>`)}
      ${field("Actions it may use", `<select name="actions" multiple size="6" required>${options(data.actions.filter((a) => a.risk !== "FORBIDDEN"), (a) => `${a.key} (${a.risk})`, (a) => a.key)}</select>`, "Actions marked EXTERNAL or IRREVERSIBLE always wait for your approval.")}
      <div class="ag-actions"><button class="primary-button" type="submit">Create skill</button><button class="text-button" type="button" data-cancel>Cancel</button></div></form>`,
    roles: () => `<form class="panel ag-form hidden" id="ag-form-roles"><h3>New role</h3>
      ${field("Name", `<input name="name" required minlength="2" maxlength="120"/>`)}
      ${field("Key", `<input name="key" required pattern="[a-z][a-z0-9._-]{2,63}"/>`)}
      ${field("Purpose", `<textarea name="purpose" rows="2" required minlength="5" maxlength="2000"></textarea>`)}
      ${field("Skills", `<select name="skills" multiple size="6" required>${options(data.skills, (s) => `${s.name} (${s.key})`, (s) => s.key)}</select>`)}
      <div class="ag-actions"><button class="primary-button" type="submit">Create role</button><button class="text-button" type="button" data-cancel>Cancel</button></div></form>`,
    plugins: () => `<form class="panel ag-form hidden" id="ag-form-plugins"><h3>Install a plugin</h3>
      ${field("Plugin manifest (JSON)", `<textarea name="manifest" rows="10" required spellcheck="false">${escapeHtml(JSON.stringify({ schemaVersion: 1, key: "my-plugin", name: "My plugin", version: "1.0.0", description: "", skills: [], roles: [] }, null, 2))}</textarea>`, "Skill and role keys inside must start with the plugin key and a dot. Plugins install turned off.")}
      <div class="ag-actions"><button class="primary-button" type="submit">Install plugin</button><button class="text-button" type="button" data-cancel>Cancel</button></div></form>`,
  };
  const views = {
    agents: () => head("Agents", "An agent is a saved set of instructions, capabilities and roles. Create it, turn it on, then try it on a project.", "agents", "<strong>It does:</strong> answers a request using its instructions through a free model. Actions outside its roles are refused; external or irreversible ones wait for your approval.<br><strong>It does not:</strong> run by itself, change files, or use a paid model. A new agent starts as DRAFT and does nothing until you press Enable.") + forms.agents() +
      (agents.length ? `<div class="ag-grid">${agents.map((a) => card(a.name, `${a.key} · ${a.status} · v${a.currentVersion}`, `${escapeHtml(a.description || "")}<br><small>Capabilities: ${escapeHtml((a.capabilities ?? []).join(", ") || "none")}<br>Roles: ${escapeHtml((a.roles ?? []).join(", ") || "none")}</small>`, `<div class="ag-actions">${a.status === "ACTIVE" ? `<button class="text-button" data-agent-disable="${escapeHtml(a.id)}">Disable</button><button class="text-button" data-agent-try="${escapeHtml(a.key)}">Try</button>` : a.status === "ARCHIVED" ? "" : `<button class="text-button" data-agent-enable="${escapeHtml(a.id)}" data-version="${escapeHtml(a.currentVersion)}">Enable</button>`}</div><div class="ag-try hidden" data-try-box="${escapeHtml(a.key)}"></div>`)).join("")}</div>` : empty("No agents yet. Create the first one.")),
    skills: () => head("Skills", "A skill is a reusable ability made of allowed actions.", "skills", "<strong>It does:</strong> lists the exact actions a role may use. <strong>It does not:</strong> run anything on its own, and it cannot add an action the platform does not define.") + forms.skills() +
      `<div class="ag-grid">${data.skills.map((s) => card(s.name, `${s.key} · ${s.category} · ${s.source}`, chips(s.actions))).join("")}</div>`,
    roles: () => head("Roles", "A role bundles skills and sets what an agent is allowed to do.", "roles", "<strong>It does:</strong> decides which actions an agent holding it may take. <strong>It does not:</strong> give permissions to people; user permissions are on the Roles and permissions page.") + forms.roles() +
      `<div class="ag-grid">${data.roles.map((r) => card(r.name, `${r.key} · ${r.source}${r.plugin ? ` · ${r.plugin}` : ""}`, escapeHtml(r.purpose), `<p>${chips(r.actions)}</p>`)).join("")}</div>`,
    plugins: () => head("Plugins", "A plugin adds skills and roles together. It starts turned off.", "plugins", "<strong>It does:</strong> adds skills and roles from a JSON manifest. <strong>It does not:</strong> run code. A plugin is a description, not a program.") + forms.plugins() +
      (data.plugins.length ? `<div class="ag-grid">${data.plugins.map((p) => card(p.name || p.key, `${p.key} · ${p.status}${p.valid ? ` · v${p.version}` : " · invalid manifest"}`, escapeHtml(p.description || ""),
        `<p>Needs approval each time: ${(p.approvalRequiredActions || []).map((k) => `<code>${escapeHtml(k)}</code>`).join(" ") || "nothing"}</p><div class="ag-actions"><button class="text-button" data-plugin-toggle="${escapeHtml(p.key)}" data-state="${escapeHtml(p.status)}">${p.status === "ENABLED" ? "Disable" : "Enable"}</button><button class="text-button" data-plugin-remove="${escapeHtml(p.key)}">Remove</button></div>`)).join("")}</div>` : empty("No plugins installed.")),
    integrations: () => head("Integrations", "Connect outside services and tools. These have their own pages.") +
      `<div class="ag-grid"><a class="ag-card ag-link" href="/integrations"><strong>Integrations</strong><small>Services your agents can work with</small></a><a class="ag-card ag-link" href="/connectors"><strong>Connectors</strong><small>Ways to reach tools and data</small></a><a class="ag-card ag-link" href="/providers"><strong>AI providers</strong><small>Connect a model provider with an API key</small></a></div>`,
  };
  let current = "agents";
  const show = async (tab, reload = false) => {
    current = tab;
    if (reload) await load();
    section.querySelectorAll(".ag-tab").forEach((b) => { const on = b.dataset.tab === tab; b.classList.toggle("active", on); b.setAttribute("aria-selected", String(on)); });
    panel.innerHTML = views[tab]();
    const form = panel.querySelector(".ag-form");
    panel.querySelector("[data-create]")?.addEventListener("click", () => form?.classList.toggle("hidden"));
    panel.querySelector("[data-cancel]")?.addEventListener("click", () => form?.classList.add("hidden"));
    if (tab === "agents") form.elements.name.addEventListener("input", () => { if (!form.elements.key.dataset.touched) form.elements.key.value = slug(form.elements.name.value); });
    if (tab === "agents") form.elements.key.addEventListener("input", () => { form.elements.key.dataset.touched = "1"; });
    form?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const f = event.currentTarget; const v = new FormData(f); const many = (n) => v.getAll(n).map(String);
      try {
        if (tab === "agents") await apiRequest("/api/v1/agents", { method: "POST", body: { key: v.get("key"), name: v.get("name"), description: v.get("description") || "", systemInstructions: v.get("systemInstructions"), capabilities: many("capabilities"), roles: many("roles"), allowedTools: [], inputSchema: {}, outputSchema: {}, configuration: {} } });
        else if (tab === "skills") await apiRequest("/api/v1/catalog/skills", { method: "POST", body: { key: v.get("key"), name: v.get("name"), description: v.get("description") || "", category: v.get("category"), instructions: v.get("instructions"), actions: many("actions") } });
        else if (tab === "roles") await apiRequest("/api/v1/catalog/roles", { method: "POST", body: { key: v.get("key"), name: v.get("name"), purpose: v.get("purpose"), skills: many("skills"), deniedActions: [] } });
        else await apiRequest("/api/v1/catalog/plugins", { method: "POST", body: JSON.parse(String(v.get("manifest"))) });
        showToast("Created"); await show(tab, true);
      } catch (error) { showToast(error instanceof SyntaxError ? "The manifest is not valid JSON" : error.message); }
    });
  };
  panel.addEventListener("click", async (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const enableId = target?.getAttribute("data-agent-enable"); const disableId = target?.getAttribute("data-agent-disable"); const tryKey = target?.getAttribute("data-agent-try");
    if (enableId || disableId) {
      try {
        if (enableId) await apiRequest(`/api/v1/agents/${encodeURIComponent(enableId)}/activate`, { method: "POST", body: { version: target.getAttribute("data-version") } });
        else await apiRequest(`/api/v1/agents/${encodeURIComponent(disableId)}/disable`, { method: "POST", body: {} });
        showToast(enableId ? "Agent enabled" : "Agent disabled"); await show(current, true);
      } catch (error) {
        if (enableId && String(error.message).includes("EVALUATION_REQUIRED")) {
          const box = target.closest(".ag-card").querySelector("[data-try-box]"); box.classList.remove("hidden");
          box.innerHTML = `<form class="ag-try-form" data-eval="${escapeHtml(enableId)}" data-version="${escapeHtml(target.getAttribute("data-version"))}"><p><small>An agent needs one passing test before it can be enabled. Try it first, then record the result: a score from 0 to 100, at least 80 to pass.</small></p><input name="score" type="number" min="0" max="100" required placeholder="Score (0-100)" /><input name="notes" maxlength="500" placeholder="What did you check?" /><button class="primary-button" type="submit">Record result and enable</button></form>`;
          box.querySelector("form").addEventListener("submit", async (e) => {
            e.preventDefault(); const v = new FormData(e.currentTarget); const score = Number(v.get("score"));
            try {
              await apiRequest(`/api/v1/agents/${encodeURIComponent(enableId)}/evaluations`, { method: "POST", body: { version: target.getAttribute("data-version"), testCaseId: "manual-check", score, passed: score >= 80, durationMs: 0, ...(v.get("notes") ? { notes: String(v.get("notes")) } : {}) } });
              await apiRequest(`/api/v1/agents/${encodeURIComponent(enableId)}/activate`, { method: "POST", body: { version: target.getAttribute("data-version") } });
              showToast("Agent enabled"); await show(current, true);
            } catch (err) { showToast(String(err.message).includes("EVALUATION_REQUIRED") ? "Score must be 80 or more to enable" : err.message); }
          });
        } else showToast(error.message);
      }
      return;
    }
    if (tryKey) {
      const box = panel.querySelector(`[data-try-box="${CSS.escape(tryKey)}"]`);
      if (!box.innerHTML) {
        let projects = []; try { projects = (await apiRequest("/api/v1/projects")).items; } catch { /* shown below */ }
        box.innerHTML = projects.length ? `<form class="ag-try-form"><select name="project">${options(projects, (x) => x.name, (x) => x.id)}</select><textarea name="prompt" rows="3" required placeholder="Ask this agent something"></textarea><button class="primary-button" type="submit">Run</button><pre class="ag-try-out"></pre></form>` : `<p class="pd-empty">Create a project first. An agent runs inside a project.</p>`;
        box.querySelector("form")?.addEventListener("submit", async (e) => {
          e.preventDefault(); const f = e.currentTarget; const v = new FormData(f); const out = f.querySelector(".ag-try-out"); const btn = f.querySelector("button"); btn.disabled = true; out.textContent = "Running…";
          const agent = agents.find((a) => a.key === tryKey);
          try {
            const r = await apiRequest(`/api/v1/projects/${encodeURIComponent(String(v.get("project")))}/ai/execute`, { method: "POST", body: { selection: {}, operation: "CHAT", messages: [{ role: "system", content: agent?.systemInstructions || "" }, { role: "user", content: String(v.get("prompt")) }], parameters: {}, requestId: `agent-${crypto.randomUUID()}`, maxFallbacks: 2 } });
            out.textContent = `${typeof r.output === "string" ? r.output : JSON.stringify(r.output, null, 2)}\n\nAnswered by ${r.modelKey}`;
          } catch (err) { out.textContent = err.message; }
          finally { btn.disabled = false; }
        });
      }
      box.classList.toggle("hidden"); return;
    }
    const toggle = target?.getAttribute("data-plugin-toggle"); const remove = target?.getAttribute("data-plugin-remove");
    try {
      if (toggle) {
        const enabling = target.getAttribute("data-state") !== "ENABLED";
        if (enabling && !window.confirm(`Enable plugin '${toggle}'? It adds its skills and roles. Actions that need approval still wait for you every time.`)) return;
        await apiRequest(`/api/v1/catalog/plugins/${encodeURIComponent(toggle)}/${enabling ? "enable" : "disable"}`, { method: "POST", body: enabling ? { confirm: true } : {} });
        showToast(enabling ? "Plugin enabled" : "Plugin disabled"); await show(current, true);
      } else if (remove) {
        if (!window.confirm(`Remove plugin '${remove}' from this workspace?`)) return;
        await apiRequest(`/api/v1/catalog/plugins/${encodeURIComponent(remove)}`, { method: "DELETE" }); showToast("Plugin removed"); await show(current, true);
      }
    } catch (error) { showToast(error.message); }
  });
  section.querySelectorAll(".ag-tab").forEach((b) => b.addEventListener("click", () => show(b.dataset.tab)));
  await load();
  if (section.isConnected) await show("agents");
  const mountAgents = () => mountNewItem(section.querySelector("#np-slot"), { label: "New agent", listLabel: "Your agents", items: agents.map((x) => ({ name: x.name })), onNew: async () => { await show("agents"); panel.querySelector(".ag-form")?.classList.remove("hidden"); panel.querySelector(".ag-form")?.scrollIntoView({ block: "center" }); }, onPick: async () => { await show("agents"); panel.querySelector("ul, .ag-list, .panel:not(.ag-form)")?.scrollIntoView({ block: "center" }); } });
  if (section.isConnected) mountAgents();
  const draft = sessionStorage.getItem("rawaq-skill-draft");
  if (draft && section.isConnected) {
    sessionStorage.removeItem("rawaq-skill-draft");
    await show("skills"); const f = panel.querySelector(".ag-form"); const d = JSON.parse(draft);
    if (f) { f.classList.remove("hidden"); for (const k of ["name", "key", "description", "instructions"]) if (f.elements[k]) f.elements[k].value = d[k] || ""; f.scrollIntoView({ block: "center" }); }
  }
}

export { renderAgents as render };
