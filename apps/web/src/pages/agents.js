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
// Only the name is required. Anything left blank under "More options" is filled from it.
const SUBJECTS = [[/secur|audit|review|أمن|أمان|مراجعة/i, "SECURITY", ["ANALYSIS", "REASONING"]], [/code|dev|front|back|api|debug|برمج|مطور/i, "DEVELOPMENT", ["CODING", "REASONING"]], [/test|qa|اختبار/i, "DEVELOPMENT", ["TESTING", "CODING"]], [/deploy|ops|server|docker|cloud|نشر|خادم/i, "INFRASTRUCTURE", ["PLANNING", "REASONING"]], [/doc|write|content|وثا|كتاب|محتوى/i, "DOCUMENTATION", ["WRITING", "DOCUMENTATION"]], [/data|analy|report|بيانات|تحليل|تقرير/i, "CUSTOM", ["ANALYSIS", "DATA_PROCESSING"]], [/plan|manage|project|خطة|إدارة|مشروع/i, "ORCHESTRATION", ["PLANNING", "REASONING"]], [/research|بحث/i, "CUSTOM", ["RESEARCH", "REASONING"]]];
const subject = (text) => SUBJECTS.find(([words]) => words.test(text)) ?? [null, "CUSTOM", ["REASONING"]];
const keyFrom = (name, kind) => { const k = slug(name).replace(/^[^a-z]+/, ""); return k.length >= 3 ? k : `${kind}-${Math.random().toString(36).slice(2, 8)}`; };
const instructionsFor = (name, about) => `You are "${name}". ${about ? `${about} ` : ""}Work on what the user asks within this subject. Ask only for what is truly missing, give a concrete result, state assumptions, and never claim to have run or checked something you did not.`;
const more = (fields) => `<details class="ag-more"><summary>More options (filled automatically)</summary>${fields}</details>`;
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
      ${field("Name", `<input name="name" required minlength="2" maxlength="160" dir="auto"/>`, "That is all that is needed.")}
      ${more(field("Key", `<input name="key" pattern="[a-z0-9._-]{2,100}"/>`) + field("Description", `<textarea name="description" rows="2" maxlength="10000" dir="auto"></textarea>`)
        + field("Instructions", `<textarea name="systemInstructions" rows="4" dir="auto"></textarea>`, "What the agent should do and how.")
        + field("Capabilities", `<select name="capabilities" multiple size="5">${options(CAPABILITIES)}</select>`)
        + field("Roles", `<select name="roles" multiple size="5">${options(data.roles, (r) => `${r.name} (${r.key})`, (r) => r.key)}</select>`, "Roles decide which actions the agent may take. With none, it only answers."))}
      <div class="ag-actions"><button class="primary-button" type="submit">Create agent</button><button class="text-button" type="button" data-cancel>Cancel</button></div></form>`,
    skills: () => `<form class="panel ag-form hidden" id="ag-form-skills"><h3 data-title>New skill</h3>
      ${field("Name", `<input name="name" required minlength="2" maxlength="120" dir="auto"/>`, "That is all that is needed.")}
      <p><label class="text-button">Load from a SKILL.md file<input type="file" name="file" accept=".md,.txt" hidden></label></p>
      ${more(field("Key", `<input name="key" pattern="[a-z][a-z0-9._-]{2,63}"/>`) + field("Description", `<input name="description" maxlength="1000" dir="auto"/>`)
        + field("Category", `<select name="category"><option value="">Automatic</option>${options(CATEGORIES)}</select>`)
        + field("Instructions", `<textarea name="instructions" rows="8" maxlength="8000" dir="auto"></textarea>`)
        + field("Actions it may use", `<select name="actions" multiple size="6">${options(data.actions.filter((a) => a.risk !== "FORBIDDEN"), (a) => `${a.key} (${a.risk})`, (a) => a.key)}</select>`, "With none chosen, the skill may only read the project. EXTERNAL or IRREVERSIBLE actions always wait for your approval."))}
      <div class="ag-actions"><button class="primary-button" type="submit" data-submit>Create skill</button><button class="text-button" type="button" data-cancel>Cancel</button></div></form>`,
    roles: () => `<form class="panel ag-form hidden" id="ag-form-roles"><h3>New role</h3>
      ${field("Name", `<input name="name" required minlength="2" maxlength="120" dir="auto"/>`, "That is all that is needed.")}
      ${more(field("Key", `<input name="key" pattern="[a-z][a-z0-9._-]{2,63}"/>`) + field("Purpose", `<textarea name="purpose" rows="2" maxlength="2000" dir="auto"></textarea>`)
        + field("Skills", `<select name="skills" multiple size="6">${options(data.skills, (s) => `${s.name} (${s.key})`, (s) => s.key)}</select>`))}
      <div class="ag-actions"><button class="primary-button" type="submit">Create role</button><button class="text-button" type="button" data-cancel>Cancel</button></div></form>`,
    plugins: () => `<form class="panel ag-form hidden" id="ag-form-plugins"><h3>New plugin</h3>
      ${field("Name", `<input name="name" minlength="2" maxlength="120" dir="auto"/>`, "A name creates a plugin with one skill and one role. It installs turned off.")}
      ${more(field("Or a plugin manifest (JSON)", `<textarea name="manifest" rows="10" spellcheck="false"></textarea>`, "When filled, it is used instead of the name. Keys inside start with the plugin key and a dot."))}
      <div class="ag-actions"><button class="primary-button" type="submit">Install plugin</button><button class="text-button" type="button" data-cancel>Cancel</button></div></form>`,
  };
  const views = {
    agents: () => head("Agents", "An agent is a saved set of instructions, capabilities and roles. Create it, turn it on, then try it on a project.", "agents", "<strong>It does:</strong> answers a request using its instructions through a free model. Actions outside its roles are refused; external or irreversible ones wait for your approval.<br><strong>It does not:</strong> run by itself, change files, or use a paid model. A new agent starts as DRAFT and does nothing until you press Enable.") + forms.agents() +
      (agents.length ? `<div class="ag-grid">${agents.map((a) => card(a.name, `${a.key} · ${a.status} · v${a.currentVersion}`, `${escapeHtml(a.description || "")}<br><small>Capabilities: ${escapeHtml((a.capabilities ?? []).join(", ") || "none")}<br>Roles: ${escapeHtml((a.roles ?? []).join(", ") || "none")}</small>`, `<div class="ag-actions">${a.status === "ACTIVE" ? `<button class="text-button" data-agent-disable="${escapeHtml(a.id)}">Disable</button><button class="text-button" data-agent-try="${escapeHtml(a.key)}">Try</button>` : a.status === "ARCHIVED" ? "" : `<button class="text-button" data-agent-enable="${escapeHtml(a.id)}" data-version="${escapeHtml(a.currentVersion)}">Enable</button>`}</div><div class="ag-try hidden" data-try-box="${escapeHtml(a.key)}"></div>`)).join("")}</div>` : empty("No agents yet. Create the first one.")),
    skills: () => head("Skills", "A skill is a reusable ability made of allowed actions.", "skills", "<strong>It does:</strong> lists the exact actions a role may use. <strong>It does not:</strong> run anything on its own, and it cannot add an action the platform does not define.") + forms.skills() +
      `<div class="ag-grid">${data.skills.map((s) => card(s.name, `${s.key} · ${s.category} · ${s.source}${s.plugin ? ` · ${s.plugin}` : ""}`, `${s.description ? `${escapeHtml(s.description)}<br>` : ""}${chips(s.actions)}`, `<details><summary>Instructions</summary><p dir="auto">${escapeHtml(s.instructions || "")}</p></details>${s.source === "CUSTOM" ? `<div class="ag-actions"><button class="text-button" data-skill-edit="${escapeHtml(s.key)}">Update</button></div>` : ""}`)).join("")}</div>`,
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
    const file = form?.elements.file;
    file?.addEventListener("change", async () => {
      const chosen = file.files?.[0]; if (!chosen) return;
      const match = (await chosen.text()).match(/^(?:---\r?\n([\s\S]*?)\r?\n---\r?\n?)?([\s\S]*)$/);
      const pick = (k) => (match[1] || "").match(new RegExp(`^${k}:\\s*(.+)$`, "m"))?.[1].trim().replace(/^["']|["']$/g, "") || "";
      if (!form.elements.name.value) form.elements.name.value = (pick("name") || chosen.name.replace(/\.(md|txt)$/i, "")).slice(0, 120);
      form.elements.description.value = pick("description").slice(0, 1000);
      form.elements.instructions.value = match[2].trim().slice(0, 8000);
      form.querySelector("details").open = true;
    });
    form?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const f = event.currentTarget; const v = new FormData(f); const many = (n) => v.getAll(n).map(String);
      const name = String(v.get("name") || "").trim(), about = String(v.get("description") || v.get("purpose") || "").trim();
      const [, category, capabilities] = subject(`${name} ${about}`), text = (n) => String(v.get(n) || "").trim();
      try {
        const editing = f.dataset.editing;
        if (tab === "agents") await apiRequest("/api/v1/agents", { method: "POST", body: { key: text("key") || keyFrom(name, "agent"), name, description: about || name, systemInstructions: text("systemInstructions") || instructionsFor(name, about), capabilities: many("capabilities").length ? many("capabilities") : capabilities, roles: many("roles"), allowedTools: [], inputSchema: {}, outputSchema: {}, configuration: {} } });
        else if (tab === "skills") {
          const body = { key: editing || text("key") || keyFrom(name, "skill"), name, description: about, category: text("category") || category, instructions: text("instructions") || instructionsFor(name, about), actions: many("actions").length ? many("actions") : ["project.read"] };
          await apiRequest(`/api/v1/catalog/skills${editing ? `/${encodeURIComponent(editing)}` : ""}`, { method: editing ? "PUT" : "POST", body });
        } else if (tab === "roles") await apiRequest("/api/v1/catalog/roles", { method: "POST", body: { key: text("key") || keyFrom(name, "role"), name, purpose: about || `Work related to ${name}.`, skills: many("skills").length ? many("skills") : ["orch.planning"], deniedActions: [] } });
        else {
          let manifest;
          if (text("manifest")) manifest = JSON.parse(text("manifest"));
          else {
            if (!name) { showToast("Enter a name or a manifest"); return; }
            const key = keyFrom(name, "plugin").replace(/[._]/g, "-").slice(0, 40);
            manifest = { schemaVersion: 1, key, name, version: "1.0.0", description: `${name} plugin`, skills: [{ key: `${key}.main`, name, description: "", category, instructions: instructionsFor(name, ""), actions: ["project.read"] }], roles: [{ key: `${key}.helper`, name: `${name} helper`.slice(0, 120), purpose: `Work related to ${name}.`, skills: [`${key}.main`], deniedActions: [] }] };
          }
          await apiRequest("/api/v1/catalog/plugins", { method: "POST", body: manifest });
        }
        showToast(editing ? "Updated" : "Created"); await show(tab, true);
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
    const skillKey = target?.getAttribute("data-skill-edit");
    if (skillKey) {
      const skill = data.skills.find((s) => s.key === skillKey), f = panel.querySelector(".ag-form");
      f.reset(); f.dataset.editing = skill.key; f.classList.remove("hidden"); f.querySelector("details").open = true;
      f.querySelector("[data-title]").textContent = `Update ${skill.name}`; f.querySelector("[data-submit]").textContent = "Save changes";
      for (const k of ["name", "key", "description", "category", "instructions"]) f.elements[k].value = skill[k] || "";
      f.elements.key.readOnly = true;
      for (const o of f.elements.actions.options) o.selected = skill.actions.includes(o.value);
      f.scrollIntoView({ block: "center" }); return;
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
    if (f) { f.classList.remove("hidden"); f.querySelector("details").open = true; for (const k of ["name", "key", "description", "instructions"]) if (f.elements[k]) f.elements[k].value = d[k] || ""; f.scrollIntoView({ block: "center" }); }
  }
}

export { renderAgents as render };
