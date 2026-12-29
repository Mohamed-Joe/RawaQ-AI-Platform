// Dashboard "Live" panel: which providers are connected, which of them served requests, and what is running now.
// Model names and usage numbers are not shown here; they belong to Models > Usage and limits.
import { S, apiRequest, escapeHtml } from "./core.js";
import { providerLogo } from "./logo-chip.js";
import { flowPanelHtml } from "./flow.js";

const get = async (path, fallback) => { try { return await apiRequest(path); } catch { return fallback; } };

export function mountLivePanel(host) {
  host.insertAdjacentHTML("beforeend", `<section class="panel lv-panel" id="lv-panel"><div class="panel-heading"><div><div class="eyebrow">Live</div><h2>Live activity</h2></div><span class="lv-tick" id="lv-tick"></span></div>
    <div class="lv-grid"><div class="lv-card" id="lv-work"></div><div class="lv-card" id="lv-used"></div></div><div id="lv-flowpanel"></div><div class="lv-card lv-flowcard" id="lv-flow"></div></section>`);
  const root = host.querySelector("#lv-panel");
  const set = (id, html) => { root.querySelector(id).innerHTML = html; };
  const draw = async () => {
    if (!root.isConnected) return clearInterval(timer);
    if (!S.authState) { set("#lv-work", "<h3>Running now</h3><p class=\"lv-note\">Sign in to see what is running.</p>"); root.querySelector("#lv-tick").textContent = ""; return; }
    const [jobs, providers, warn] = await Promise.all([
      get("/api/v1/runtime/jobs", { items: [] }), get("/api/v1/providers", { items: [] }), get("/api/v1/models/warnings", { quotas: [] })]);
    const online = providers.items.filter((p) => p.enabled && p.lastSuccessfulTest && !p.lastErrorCode);
    const running = jobs.items.filter((j) => ["RUNNING", "QUEUED", "PENDING"].includes(String(j.status || "").toUpperCase()));
    set("#lv-work", `<h3>Running now</h3>${running.length ? `<ul class="lv-list">${running.map((j) => `<li><span>${escapeHtml(j.kind || j.id || "Job")}</span><em class="lv-pill">${escapeHtml(String(j.status).toLowerCase())}</em></li>`).join("")}</ul>` : "<p class=\"lv-note\">Nothing is running.</p>"}`);
    const usedProviders = [...new Set((warn.used || []).map((u) => u.provider))];
    set("#lv-used", `<h3>Providers that served requests</h3>${usedProviders.length ? `<div class="lv-logos">${usedProviders.map((n) => providerLogo(n, 36)).join("")}</div>` : "<p class=\"lv-note\">No requests yet. Usage per model is under Models.</p>"}`);
    const usedSet = new Set(usedProviders);
    set("#lv-flow", `<h3>Request path</h3><div class="lv-path"><span class="lv-step">Client</span><i></i><span class="lv-step">Gateway</span><i></i><span class="lv-step">Router</span><i></i><div class="lv-targets">${online.length ? online.map((p) => `<span class="lv-target ${usedSet.has((p.displayName || p.name || p.key)) ? "used" : ""}">${providerLogo((p.displayName || p.name || p.key), 32)}<small>${escapeHtml((p.displayName || p.name || p.key))}</small></span>`).join("") : "<span class=\"lv-note\">No provider connected</span>"}</div></div><p class="lv-note">Free models only. A request never moves to a paid model.</p>`);
    root.querySelector("#lv-flowpanel").innerHTML = flowPanelHtml(online);
    root.querySelector("#lv-tick").textContent = `${online.length ? "Live" : "Idle"} · ${new Date().toLocaleTimeString()}`;
  };
  const timer = setInterval(draw, 15000); void draw();
}
