// How a request travels to each connected provider. The status is real; the moving dots are a diagram, not live traffic.
import { generatedMark } from "./provider-identity.js";
import { isConnected } from "./provider-connect-flow.js";
import { apiRequest, escapeHtml } from "./core.js";

export async function mountFlow(host) {
  let items = [];
  try { items = (await apiRequest("/api/v1/providers")).items.filter((p) => isConnected(p)); } catch { return; }
  if (!host?.isConnected || !items.length || host.querySelector(".flow-panel")) return;
  host.insertAdjacentHTML("afterbegin", `<section class="flow-panel" aria-label="Request path of connected providers">
    <div class="flow-grid">${items.map((p) => { const name = p.displayName || p.name || p.key; return `<article class="flow"><img class="flow-app" src="/assets/rawaq-ai-favicon.svg" alt="RawaQ AI"/>
      <span class="flow-wire" aria-hidden="true"><i></i><i></i></span>${generatedMark(name, "cloud")}<span class="flow-name"><strong>${escapeHtml(name)}</strong><small>Connected · ready to send and receive</small></span></article>`; }).join("")}</div>
    <p class="flow-note">Your request goes from RawaQ AI to the provider, and the reply comes back the same way. The moving dots illustrate that path; they are not live traffic.</p></section>`);
}
