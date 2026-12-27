// Dashboard "Live" panel: what is running now, how models are routed, and the platform flow drawn from real state.
import { S, apiRequest, escapeHtml } from "./core.js";

const get = async (path, fallback) => { try { return await apiRequest(path); } catch { return fallback; } };
const bar = (l) => { const pct = l.allowed ? Math.min(100, Math.round((l.used / l.allowed) * 100)) : 0; return `<i class="lv-bar ${l.state === "EXHAUSTED" ? "bad" : l.state === "LOW" ? "warn" : ""}"><b style="width:${pct}%"></b></i>`; };

export function mountLivePanel(host) {
  host.insertAdjacentHTML("beforeend", `<section class="panel lv-panel" id="lv-panel"><div class="panel-heading"><div><div class="eyebrow">Live</div><h2>Platform at a glance</h2></div><span class="lv-tick" id="lv-tick">Updating…</span></div>
    <div class="lv-grid"><div class="lv-card" id="lv-work"></div><div class="lv-card" id="lv-route"></div></div><div class="lv-flow" id="lv-flow"></div></section>`);
  const root = host.querySelector("#lv-panel");
  const draw = async () => {
    if (!root.isConnected) return clearInterval(timer);
    if (!S.authState) { root.querySelector("#lv-work").innerHTML = "<h3>Live work</h3><p>Sign in to see what is running.</p>"; root.querySelector("#lv-tick").textContent = "Signed out"; return; }
    const [projects, agents, jobs, providers, warn] = await Promise.all([
      get("/api/v1/projects", { items: [] }), get("/api/v1/agents", { items: [] }), get("/api/v1/runtime/jobs", { items: [] }),
      get("/api/v1/providers", { items: [] }), get("/api/v1/models/warnings", { quotas: [] })]);
    const live = providers.items.filter((p) => p.enabled && p.lastSuccessfulTest && !p.lastErrorCode);
    const running = jobs.items.filter((j) => ["RUNNING", "QUEUED", "PENDING"].includes(String(j.status || "").toUpperCase()));
    root.querySelector("#lv-work").innerHTML = `<h3>Live work</h3><ul class="lv-list"><li><span>Running jobs</span><strong>${running.length}</strong></li><li><span>Jobs stored</span><strong>${jobs.items.length}</strong></li><li><span>Projects</span><strong>${projects.items.length}</strong></li><li><span>Agents</span><strong>${agents.items.length}</strong></li></ul>`;
    const rows = (warn.quotas || []).map((q) => `<li><div><strong>${escapeHtml(q.model)}</strong><small>${escapeHtml(q.provider)}</small></div>${(q.limits || []).map((l) => `<div class="lv-lim"><span>${escapeHtml(l.limit.replace("requests", "").replace(/([A-Z])/g, " $1").trim().toLowerCase())}</span>${bar(l)}<em>${l.used}/${l.allowed}</em></div>`).join("")}</li>`).join("");
    root.querySelector("#lv-route").innerHTML = `<h3>Model routing</h3><p class="lv-note">Free models only. A request never moves to a paid model.</p><ul class="lv-routes">${rows || "<li><small>No free model is enabled yet.</small></li>"}</ul>`;
    const nodes = [["Client", true], ["Gateway", true], ["Router", true]];
    const provs = live.slice(0, 4);
    const W = 640, H = 50 + Math.max(1, provs.length) * 46;
    const y = (i, n) => 30 + (H - 60) * (n < 2 ? 0.5 : i / (n - 1));
    const prov = provs.map((p, i) => ({ x: 500, y: y(i, provs.length), n: p.key }));
    const lines = prov.map((p) => `<path class="lv-link" d="M410 ${H / 2} C 450 ${H / 2}, 450 ${p.y}, ${p.x - 70} ${p.y}"/>`).join("");
    root.querySelector("#lv-flow").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Request flow from client to connected providers"><path class="lv-link" d="M100 ${H / 2} H150"/><path class="lv-link" d="M230 ${H / 2} H295"/><path class="lv-link" d="M375 ${H / 2} H410"/>${lines}
      ${[["Client", 60], ["Gateway", 190], ["Router", 335]].map(([n, x]) => `<g class="lv-node"><rect x="${x - 40}" y="${H / 2 - 18}" width="80" height="36" rx="8"/><text x="${x}" y="${H / 2 + 4}" text-anchor="middle">${n}</text></g>`).join("")}
      ${prov.map((p) => `<g class="lv-node on"><rect x="${p.x - 70}" y="${p.y - 16}" width="140" height="32" rx="8"/><text x="${p.x}" y="${p.y + 4}" text-anchor="middle">${escapeHtml(p.n)}</text></g>`).join("")}
      ${provs.length ? "" : `<text x="500" y="${H / 2 + 4}" text-anchor="middle" class="lv-empty">No provider connected</text>`}</svg>`;
    root.querySelector("#lv-tick").textContent = `Live · ${live.length} provider${live.length === 1 ? "" : "s"} online · ${new Date().toLocaleTimeString()}`;
  };
  const timer = setInterval(draw, 15000); void draw();
}
