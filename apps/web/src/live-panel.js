// Overview "Live providers": the providers that passed their last test, with the path a request takes to each one.
// The status is real (from the last connection test); the moving dots are a diagram, not live traffic.
import { S, apiRequest } from "./core.js";
import { flowPanelHtml } from "./flow.js";

export function mountLivePanel(host) {
  host.insertAdjacentHTML("beforeend", `<section class="panel lv-panel" id="lv-panel"><div class="panel-heading"><div><div class="eyebrow">Live</div><h2>Live providers</h2></div><span class="lv-tick" id="lv-tick"></span></div><div id="lv-body"></div></section>`);
  const root = host.querySelector("#lv-panel"), body = root.querySelector("#lv-body"), tick = root.querySelector("#lv-tick");
  const draw = async () => {
    if (!root.isConnected) return clearInterval(timer);
    if (!S.authState) { body.innerHTML = `<p class="lv-note">Sign in to see your live providers.</p>`; tick.textContent = ""; return; }
    let items = [];
    try { items = (await apiRequest("/api/v1/providers")).items; } catch { return; }
    const online = items.filter((p) => p.enabled && p.lastSuccessfulTest && !p.lastErrorCode);
    body.innerHTML = online.length ? `${flowPanelHtml(online)}<p class="lv-note">Free models only. A request never moves to a paid model.</p>` : `<p class="lv-note">No provider is live yet. Connect one under Providers and run its live test.</p>`;
    tick.textContent = `${online.length ? "Live" : "Idle"} · ${new Date().toLocaleTimeString()}`;
  };
  const timer = setInterval(draw, 15000); void draw();
}
