// How a request travels to each working provider (shown in Overview > Live activity). The status is real; the moving dots are a diagram, not live traffic.
import { generatedMark } from "./provider-identity.js";
import { escapeHtml } from "./core.js";

export function flowPanelHtml(items) {
  if (!items.length) return "";
  return `<section class="flow-panel" aria-label="Request path of working providers"><div class="flow-grid">${items.map((p) => { const name = p.displayName || p.name || p.key; return `<article class="flow"><img class="flow-app" src="/assets/rawaq-ai-favicon.svg" alt="RawaQ AI"/>
      <span class="flow-wire" aria-hidden="true"><i></i><i></i></span>${generatedMark(name, "cloud")}<span class="flow-name"><strong>${escapeHtml(name)}</strong><small>Working · last test passed</small></span></article>`; }).join("")}</div>
    <p class="flow-note">Your request goes from RawaQ AI to the provider, and the reply comes back the same way. The moving dots illustrate that path; they are not live traffic.</p></section>`;
}
