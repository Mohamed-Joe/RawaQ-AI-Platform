// Connect-by-key cards: one card per API-key provider. The user pastes a key and presses Connect;
// the app saves it, runs the provider's health/model-discovery check, and enables it only if the check passes.
import { providerPresets } from "./provider-presets.js";
import { generatedMark } from "./provider-identity.js";
import { providerAccess } from "./provider-access.js";
import { apiRequest, escapeHtml, showToast } from "./core.js";

const keyPresets = () => providerPresets.filter((p) => p.providerType === "OPENAI_COMPATIBLE" && p.requiresApiKey && !/ACCOUNT_ID/.test(p.baseUrl));
const stateOf = (p) => !p ? ["idle", "Not connected"] : p.lastErrorCode ? ["bad", `Failed: ${p.lastErrorCode}`] : p.lastSuccessfulTest ? [(p.enabled ?? p.isEnabled) === false ? "warn" : "ok", (p.enabled ?? p.isEnabled) === false ? "Key verified, disabled" : "Connected"] : ["warn", "Saved, not verified"];

function setState(card, kind, text) {
  const el = card.querySelector(".pc-state");
  el.className = `pc-state ${kind}`;
  el.textContent = text;
}

async function connect(card, preset) {
  const input = card.querySelector("input");
  const button = card.querySelector("button");
  const apiKey = input.value.trim();
  if (!apiKey) { setState(card, "bad", "Paste your API key first"); return; }
  button.disabled = true;
  try {
    setState(card, "warn", "Saving key…");
    const { items } = await apiRequest("/api/v1/providers");
    let provider = items.find((item) => item.key === preset.key);
    if (provider) await apiRequest(`/api/v1/providers/${encodeURIComponent(provider.id)}/rotate-key`, { method: "POST", body: { apiKey } });
    else provider = await apiRequest("/api/v1/providers", { method: "POST", body: {
      key: preset.key, name: preset.name, providerType: preset.providerType, baseUrl: preset.baseUrl, apiKey,
      authenticationType: "BEARER", timeoutMs: 15000, maxRetries: 1, billingMode: preset.pricingMode || "UNKNOWN",
      freeTierStatus: preset.freeTierStatus || "UNKNOWN", customHeaders: {}, metadata: {}, pricingMetadata: {}, privacyMetadata: {},
    } });
    input.value = "";
    setState(card, "warn", "Verifying key and models…");
    const result = await apiRequest(`/api/v1/providers/${encodeURIComponent(provider.id)}/test-connection`, { method: "POST", body: {} });
    if (!result.available) { setState(card, "bad", `Failed: ${result.errorCode || "PROVIDER_CONNECTION_FAILED"}`); return; }
    await apiRequest(`/api/v1/providers/${encodeURIComponent(provider.id)}/enable`, { method: "POST", body: {} }).catch(() => {});
    setState(card, "ok", `Connected · ${result.discoveredModels ?? 0} models found`);
  } catch (error) {
    setState(card, "bad", `Failed: ${error.message}`);
  } finally { button.disabled = false; }
}

export async function renderProviderCards(content) {
  content.querySelector("#provider-cards")?.remove();
  const wrap = document.createElement("section");
  wrap.className = "panel provider-cards-wrap";
  wrap.id = "provider-cards";
  const presets = keyPresets();
  wrap.innerHTML = `<h2>Connect a provider</h2><p>Paste your API key and press Connect. The key is checked automatically.</p>
    <input class="pc-search" type="search" placeholder="Search providers" aria-label="Search providers"/>
    <div class="provider-cards">${presets.map((p) => `<article class="pc-card" data-key="${escapeHtml(p.key)}" data-name="${escapeHtml(p.name.toLowerCase())}">
      <header>${generatedMark(p.name, "cloud")}<strong>${escapeHtml(p.name)}</strong></header>
      <span class="pc-state idle">Not connected</span>
      <input type="password" autocomplete="off" spellcheck="false" placeholder="API key" aria-label="${escapeHtml(p.name)} API key"/>
      <button type="button" class="primary-button">Connect</button></article>`).join("")}</div>`;
  const anchor = content.querySelector(".section-status");
  anchor ? anchor.before(wrap) : content.append(wrap);
  wrap.querySelector(".pc-search").addEventListener("input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    wrap.querySelectorAll(".pc-card").forEach((c) => c.classList.toggle("hidden", !!q && !c.dataset.name.includes(q)));
  });
  for (const card of wrap.querySelectorAll(".pc-card")) {
    const preset = presets.find((p) => p.key === card.dataset.key);
    card.querySelector("button").addEventListener("click", () => connect(card, preset));
    card.querySelector("input").addEventListener("keydown", (e) => { if (e.key === "Enter") connect(card, preset); });
  }
  try {
    const policy = await apiRequest("/api/v1/platform/model-policies");
    if (!policy.customProvidersEnabled) {
      const bar = document.createElement("p");
      bar.className = "pc-policy";
      bar.innerHTML = `Connecting providers is turned off in the platform settings. <button type="button" class="primary-button">Turn on</button>`;
      bar.querySelector("button").addEventListener("click", async () => {
        try {
          await apiRequest("/api/v1/platform/model-policies", { method: "PUT", body: { ...policy, customProvidersEnabled: true } });
          bar.remove(); showToast("Provider connections turned on");
        } catch (error) { showToast(error.message); }
      });
      wrap.querySelector("h2").after(bar);
    }
  } catch { /* only the platform owner can read this */ }
  try {
    const { items } = await apiRequest("/api/v1/providers");
    for (const p of items) { const card = wrap.querySelector(`[data-key="${CSS.escape(p.key)}"]`); if (card) setState(card, ...stateOf(p)); }
  } catch { /* cards stay usable */ }
}
