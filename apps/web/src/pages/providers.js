// Providers: one card per API-key provider. Connected providers show a green status, the rest red.
import { catalog } from "../provider-catalog.js";
import { isConnected } from "../provider-connect-flow.js";
import { generatedMark } from "../provider-identity.js";
import { S, apiRequest, content, escapeHtml, navigate, openAuth, renderSection, t } from "../core.js";

export async function renderProviders() {
  renderSection("providers", t("providerTitle"), "⌘");
  content.querySelector(".info-panel")?.remove();
  const section = content.querySelector(".section-status");
  if (!S.authState) { section.insertAdjacentHTML("beforeend", `<button class="primary-button" id="providers-sign-in">${escapeHtml(t("signIn"))}</button>`); document.querySelector("#providers-sign-in").addEventListener("click", () => openAuth("login")); return; }
  const presets = catalog();
  let saved = [];
  try { saved = (await apiRequest("/api/v1/providers")).items; } catch { /* cards still open */ }
  if (!section.isConnected) return;
  const byKey = new Map(saved.map((p) => [p.key, p]));
  const ordered = [...presets].sort((a, b) => Number(isConnected(byKey.get(b.key))) - Number(isConnected(byKey.get(a.key))));
  const connectedCount = presets.filter((p) => isConnected(byKey.get(p.key))).length;
  const card = (p) => {
      const ok = isConnected(byKey.get(p.key));
      return `<article class="pv-card" data-name="${escapeHtml(p.name.toLowerCase())}">
        <header>${generatedMark(p.name, "cloud")}<div><strong>${escapeHtml(p.name)}</strong>
        <span class="pv-status ${ok ? "ok" : "off"}"><i></i>${ok ? "Connected" : "Not connected"}</span></div></header>
        <p>${escapeHtml(p.description)}</p>
        <footer><a class="pv-docs" href="${escapeHtml(p.documentationUrl)}" target="_blank" rel="noopener noreferrer">Documentation</a>
        <a class="primary-button pv-open" href="/providers/${escapeHtml(p.key)}">${ok ? "Manage" : "Connect"}</a></footer></article>`;
    };
    const on = ordered.filter((p) => isConnected(byKey.get(p.key))), off = ordered.filter((p) => !isConnected(byKey.get(p.key)));
    section.innerHTML = `<div class="pv-head"><h2>${escapeHtml(connectedCount)} of ${escapeHtml(presets.length)} connected</h2>
    <input class="pv-search" type="search" placeholder="Search providers" aria-label="Search providers"/></div>
    ${on.length ? `<h3 class="pv-group pv-group-on">Connected (${on.length})</h3><div class="pv-grid">${on.map(card).join("")}</div>` : ""}
    ${on.length && off.length ? `<hr class="pv-divider"/>` : ""}
    ${off.length ? `<h3 class="pv-group">Not connected (${off.length})</h3><div class="pv-grid">${off.map(card).join("")}</div>` : ""}`;
  section.querySelector(".pv-search").addEventListener("input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    section.querySelectorAll(".pv-card").forEach((c) => c.classList.toggle("hidden", !!q && !c.dataset.name.includes(q)));
  });
}

export async function finishProviderConnect() { /* account sign-in connections were removed; keys only */ }
export { renderProviders as render, navigate };
