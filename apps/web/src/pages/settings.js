// Settings: your name, platform and connection details, provider management, extension install, and usage rules.
import { S, apiRequest, applyPreferences, content, displayName, escapeHtml, navigate, showToast, t, updateAccountButton } from "../core.js";
import { catalog } from "../provider-catalog.js";
import { icon } from "../icons.js";

const isLocalHost = (host) => /^(localhost|127\.|\[?::1\]?$|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
const osName = () => navigator.userAgentData?.platform || (/Windows/.test(navigator.userAgent) ? "Windows" : /Android/.test(navigator.userAgent) ? "Android" : /iPhone|iPad/.test(navigator.userAgent) ? "iOS" : /Mac/.test(navigator.userAgent) ? "macOS" : /Linux/.test(navigator.userAgent) ? "Linux" : "Unknown");
const kv = (rows) => `<dl class="st-kv">${rows.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;
const dot = (ok) => `<span class="pv-status ${ok ? "ok" : "off"}"><i></i>${ok ? "OK" : "Problem"}</span>`;

export async function renderSettings() {
  content.innerHTML = `<section class="page-heading"><div><div class="eyebrow">${escapeHtml(t("sections"))}</div><h1>${escapeHtml(t("settingsTitle"))}</h1><p class="lead">Your name, this platform, your providers and the usage rules.</p></div></section><div class="st-grid" id="st-grid"></div>`;
  const grid = content.querySelector("#st-grid");
  const card = (id, iconName, title, body) => `<section class="panel st-card" id="${id}"><h2><span class="st-ic">${icon(iconName, 18)}</span>${escapeHtml(title)}</h2>${body}</section>`;
  const theme = S.theme;
  const group = (t2) => `<h2 class="st-group">${escapeHtml(t2)}</h2>`;
  grid.innerHTML = [
    group("Account"),
    card("st-profile", "users", "Profile", `<form id="st-name-form" class="st-form"><label class="af-field"><span>Your name</span><input name="name" maxlength="40" value="${escapeHtml(displayName())}" placeholder="One name, for example Mohamed" autocomplete="off"/><small>Shown in the sidebar and the header. Stored on this computer only.</small></label><button class="primary-button" type="submit">Save name</button></form>
      <div class="st-row"><span>Appearance</span><div class="seg"><button type="button" data-theme-choice="dark" class="${theme === "dark" ? "on" : ""}">Dark</button><button type="button" data-theme-choice="light" class="${theme === "light" ? "on" : ""}">Light</button></div></div>`),
    group("Platform"),
    card("st-platform", "network", "Platform and connection", `<div id="st-platform-body"><p class="pd-empty">Checking…</p></div><button class="primary-button" id="st-refresh" type="button">${icon("refresh-cw", 16)} Refresh</button>`),
    group("Providers and models"),
    card("st-providers", "plug-zap", "Providers", `<div id="st-provider-body"><p class="pd-empty">Loading…</p></div><a class="primary-button" href="/providers">Open providers</a>`),
    group("Extensions"),
    card("st-ext", "blocks", "Add skills and plugins", `<p class="st-note">Add a skill from a SKILL.md file, or a plugin from its JSON manifest. Plugins install turned off until you enable them.</p>
      <label class="st-file">Skill file (.md)<input type="file" id="st-skill-file" accept=".md,text/markdown,text/plain"/></label>
      <label class="st-file">Plugin manifest (.json)<input type="file" id="st-plugin-file" accept=".json,application/json"/></label>`),
    group("Usage and spending"),
    card("st-usage", "shield-check", "Usage rules", `<div id="st-usage-body"><p class="pd-empty">Loading…</p></div>`),
    card("st-paid", "shield-check", "Paid models", `<div id="st-paid-body"><p class="pd-empty">Loading…</p></div>`),
  ].join("");

  grid.querySelector("#st-name-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("name") || "").trim().replace(/\s+/g, " ");
    try { value ? localStorage.setItem("rawaq-display-name", value) : localStorage.removeItem("rawaq-display-name"); } catch { /* storage blocked */ }
    updateAccountButton(); showToast(value ? "Name saved" : "Name cleared");
  });
  grid.querySelectorAll("[data-theme-choice]").forEach((b) => b.addEventListener("click", () => { S.theme = b.dataset.themeChoice; localStorage.setItem("rawaq-theme", S.theme); applyPreferences(); grid.querySelectorAll("[data-theme-choice]").forEach((x) => x.classList.toggle("on", x === b)); }));

  const loadPlatform = async () => {
    const body = grid.querySelector("#st-platform-body");
    let health = null, devices = null;
    try { health = await apiRequest("/api/v1/health"); } catch { /* shown as a problem */ }
    try { devices = (await apiRequest("/api/v1/runtime/devices")).items; } catch { /* needs sign-in */ }
    if (!body.isConnected) return;
    const host = location.hostname;
    body.innerHTML = kv([
      ["Platform ID", S.authState ? `<code>${escapeHtml(S.authState.tenantId)}</code> <button class="text-button" id="st-copy" type="button">Copy</button>` : "Sign in to see it"],
      ["Backend", health ? dot(health.status === "healthy") : dot(false)],
      ["API", health ? dot(health.checks?.api) : dot(false)],
      ["Database", health ? dot(health.checks?.database) : dot(false)],
      ["Last check", health ? escapeHtml(new Date(health.timestamp).toLocaleTimeString()) : "No answer from the backend"],
      ["Connection", isLocalHost(host) ? "Local, this computer only" : "Public, reachable over the network"],
      ["Address", escapeHtml(location.origin)],
      ["This device", `${escapeHtml(osName())} · ${/Mobi|Android|iPhone/.test(navigator.userAgent) ? "Phone or tablet" : "Computer"} · ${escapeHtml(innerWidth)}×${escapeHtml(innerHeight)}`],
      ["Paired devices", devices ? String(devices.length) : "Sign in to see them"],
    ]);
    body.querySelector("#st-copy")?.addEventListener("click", async () => { try { await navigator.clipboard.writeText(S.authState.tenantId); showToast(t("copied")); } catch { showToast(S.authState.tenantId); } });
  };
  const loadProviders = async () => {
    const body = grid.querySelector("#st-provider-body");
    let items = [];
    try { items = (await apiRequest("/api/v1/providers")).items; } catch { body.innerHTML = `<p class="pd-empty">Sign in to manage providers.</p>`; return; }
    const names = new Map(catalog().map((p) => [p.key, p.name]));
    body.innerHTML = items.length ? `<ul class="st-list">${items.map((p) => `<li><span><strong>${escapeHtml(names.get(p.key) || p.displayName)}</strong> ${dot(Boolean(p.lastSuccessfulTest) && !p.lastErrorCode)}</span><span class="st-actions"><button class="text-button" data-retest="${escapeHtml(p.id)}" type="button">Re-check</button><a class="text-button" href="/providers/${escapeHtml(p.key)}">Manage</a></span></li>`).join("")}</ul>` : `<p class="pd-empty">No provider connected yet.</p>`;
    body.querySelectorAll("[data-retest]").forEach((b) => b.addEventListener("click", async () => {
      b.disabled = true;
      try { const r = await apiRequest(`/api/v1/providers/${encodeURIComponent(b.dataset.retest)}/test-connection`, { method: "POST", body: {} }); showToast(r.available ? "Provider is working" : `Check failed: ${r.errorCode || "unknown"}`); } catch (e) { showToast(e.message); }
      await loadProviders();
    }));
  };
  const loadUsage = async () => {
    const body = grid.querySelector("#st-usage-body");
    let policy = null, warnings = null;
    try { policy = await apiRequest("/api/v1/model-policies"); } catch { /* sign-in needed */ }
    try { warnings = await apiRequest("/api/v1/models/warnings"); } catch { /* manager only */ }
    body.innerHTML = kv([
      ["Free models", policy ? (policy.freeModelsEnabled ? "Allowed" : "Turned off. Turn on in Models, then choose which ones to use.") : "Sign in to see it"],
      ["Paid models", "A separate tier, off by default. Used only when a request names it."],
      ["Models with unknown pricing", warnings ? `${warnings.unverified} not used until proven free` : "—"],
      ["Paid models hidden", warnings ? String(warnings.excludedPaid.length) : "—"],
      ["Limits", "A model needs a request limit before it can run. Without one, requests are refused."],
      ["Warnings", "A message appears when a model's free limit is almost used up or used up."],
    ]) + `<p class="st-note">OpenRouter's documented limits for its free models: 20 requests per minute, and 50 per day (1,000 per day if you have bought at least 10 credits). Check OpenRouter's limits page for changes.</p><a class="text-button" href="/models">Open models</a>`;
  };
  const loadPaid = async () => {
    const body = grid.querySelector("#st-paid-body");
    const { renderPaidPanel } = await import("../paid-panel.js");
    await renderPaidPanel(body);
  };
  const refreshAll = async () => { await Promise.all([loadPlatform(), loadProviders(), loadUsage(), loadPaid()]); };
  grid.querySelector("#st-refresh").addEventListener("click", async (e) => { const b = e.currentTarget; b.disabled = true; await refreshAll(); b.disabled = false; showToast("Updated"); });
  await refreshAll();

  const { importSkillFile, importPluginFile } = await import("../extensions.js");
  grid.querySelector("#st-skill-file").addEventListener("change", (e) => importSkillFile(e.target.files[0], navigate));
  grid.querySelector("#st-plugin-file").addEventListener("change", (e) => importPluginFile(e.target.files[0]));
}

export { renderSettings as render };
