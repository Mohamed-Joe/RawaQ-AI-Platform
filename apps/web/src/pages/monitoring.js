import { S, apiRequest, content, escapeHtml, runtimePageHeader } from "../core.js";
import { providerLogo } from "../logo-chip.js";

const dot = (ok) => `<i class="mon-dot ${ok ? "ok" : "bad"}"></i>`;

export async function render() {
  content.innerHTML = `${runtimePageHeader("monitoringTitle", "Health of the platform and of every connected provider.")}<section class="panel"><h2>Platform</h2><ul class="lv-list" id="mon-core"><li>Checking...</li></ul></section>
    <section class="panel" style="margin-top:16px"><h2>Providers</h2><div id="mon-providers" class="mon-grid"></div></section>
    <section class="panel" style="margin-top:16px"><h2>Paired device events</h2><p class="lv-note">What your paired computers reported. Heartbeats are summarized.</p><div id="mon-logs"></div></section>`;
  const core = content.querySelector("#mon-core");
  try { const h = await apiRequest("/api/v1/health"); core.innerHTML = `<li><span>API</span><strong>${dot(h.checks?.api)} ${h.checks?.api ? "Running" : "Down"}</strong></li><li><span>Database</span><strong>${dot(h.checks?.database)} ${h.checks?.database ? "Connected" : "Unreachable"}</strong></li>`; }
  catch { core.innerHTML = `<li><span>API</span><strong>${dot(false)} Not reachable</strong></li>`; }
  if (!S.authState) { content.querySelector("#mon-providers").innerHTML = `<p class="lv-note">Sign in to see providers and logs.</p>`; return; }
  try {
    const items = (await apiRequest("/api/v1/providers")).items;
    content.querySelector("#mon-providers").innerHTML = items.length ? items.map((p) => { const name = p.displayName || p.name || p.key; const ok = p.enabled && p.lastSuccessfulTest && !p.lastErrorCode; return `<article class="provider-card mon-card">${providerLogo(name, 36)}<div><strong>${escapeHtml(name)}</strong><small>${dot(ok)} ${ok ? "Connected" : p.lastErrorCode ? "Needs attention" : p.enabled ? "Not tested yet" : "Disabled"}</small></div></article>`; }).join("") : `<p class="lv-note">No provider connected yet.</p>`;
  } catch (e) { content.querySelector("#mon-providers").textContent = e.message; }
  try {
    const logs = (await apiRequest("/api/v1/runtime/logs")).items;
    const beats = logs.filter((l) => l.event === "HEARTBEAT"); const events = logs.filter((l) => l.event !== "HEARTBEAT").slice(0, 30);
    const when = (l) => escapeHtml(String(l.createdAt || "").replace("T", " ").slice(0, 19));
    content.querySelector("#mon-logs").innerHTML = logs.length ? `<ul class="lv-list">${beats.length ? `<li><span>Last heartbeat from a paired device</span><small>${when(beats[0])}</small></li>` : ""}${events.map((l) => `<li><span>${escapeHtml(String(l.event).replace(/_/g, " ").toLowerCase())}${l.detail ? ` · ${escapeHtml(typeof l.detail === "string" ? l.detail : JSON.stringify(l.detail)).slice(0, 120)}` : ""}</span><small>${when(l)}</small></li>`).join("")}</ul>` : `<p class="lv-note">No paired device has reported yet. Pair one on the Connected devices page.</p>`;
  } catch (e) { content.querySelector("#mon-logs").textContent = e.message; }
}
