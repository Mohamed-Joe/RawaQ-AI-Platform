// Paid providers: a section of its own. Everything here uses the owner's own paid keys; free requests never come here.
import { apiRequest, content, escapeHtml, renderSection, showToast, S, openAuth, t } from "../core.js";
import { renderPaidPanel } from "../paid-panel.js";

export const PAID_PROVIDERS = [
  { key: "anthropic", name: "Anthropic (Claude)", baseUrl: "https://api.anthropic.com/v1", logo: "anthropic.svg", url: "https://console.anthropic.com/settings/keys", note: "Claude models." },
  { key: "openai", name: "OpenAI (GPT and Codex)", baseUrl: "https://api.openai.com/v1", logo: "openai.svg", url: "https://platform.openai.com/api-keys", note: "GPT, Codex and image models." },
  { key: "google", name: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", logo: "gemini-color.svg", url: "https://aistudio.google.com/apikey", note: "Gemini models." },
  { key: "xai", name: "xAI (Grok)", baseUrl: "https://api.x.ai/v1", logo: "xai.svg", url: "https://console.x.ai/", note: "Grok chat and image models." },
  { key: "mistral", name: "Mistral", baseUrl: "https://api.mistral.ai/v1", logo: "mistral-color.svg", url: "https://console.mistral.ai/api-keys", note: "Mistral and Codestral." },
  { key: "deepseek", name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", logo: "deepseek-color.svg", url: "https://platform.deepseek.com/api_keys", note: "DeepSeek models." },
  { key: "together", name: "Together AI", baseUrl: "https://api.together.xyz/v1", logo: "together-color.svg", url: "https://api.together.ai/settings/api-keys", note: "Open models and image models." },
  { key: "openrouter", name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", logo: "openrouter-color.svg", url: "https://openrouter.ai/settings/keys", note: "Many companies behind one key." },
  { key: "replicate", name: "Replicate", baseUrl: "https://api.replicate.com/v1", logo: "replicate.svg", url: "https://replicate.com/account/api-tokens", note: "Image and video generation.", media: true },
  { key: "fal", name: "fal", baseUrl: "https://queue.fal.run", logo: "fal-color.svg", url: "https://fal.ai/dashboard/keys", note: "Image and video generation.", media: true },
];

const paidKey = (key) => `${key}-paid`;

/** Saves the key for a paid connection. Chat providers are also checked (model list only, nothing is billed). */
export async function connectPaidProvider(preset, apiKey, onStep = () => {}) {
  const policy = await apiRequest("/api/v1/platform/model-policies");
  if (!policy.paidModelsEnabled) throw new Error("Turn on paid models first (form above).");
  if (!policy.customProvidersEnabled) {
    const { paidSpentThisMonth: _spent, ...current } = policy;
    await apiRequest("/api/v1/platform/model-policies", { method: "PUT", body: { ...current, customProvidersEnabled: true } });
  }
  onStep("Saving key…");
  const key = paidKey(preset.key);
  let provider = (await apiRequest("/api/v1/providers")).items.find((item) => item.key === key);
  if (provider) await apiRequest(`/api/v1/providers/${encodeURIComponent(provider.id)}/rotate-key`, { method: "POST", body: { apiKey } });
  else provider = await apiRequest("/api/v1/providers", { method: "POST", body: {
    key, name: `${preset.name} — paid`, providerType: "OPENAI_COMPATIBLE", baseUrl: preset.baseUrl, apiKey,
    authenticationType: "BEARER", timeoutMs: 120000, maxRetries: 1, billingMode: "PAY_PER_TOKEN",
    freeTierStatus: "PAID", customHeaders: {}, metadata: {}, pricingMetadata: {}, privacyMetadata: {},
  } });
  if (preset.media) return { ok: true, models: 0 };
  onStep("Checking the key…");
  const base = `/api/v1/providers/${encodeURIComponent(provider.id)}`;
  const result = await apiRequest(`${base}/test-connection`, { method: "POST", body: {} });
  if (!result.available) return { ok: false, error: result.errorCode || "PROVIDER_CONNECTION_FAILED" };
  await apiRequest(`${base}/enable`, { method: "POST", body: {} });
  return { ok: true, models: result.discoveredModels ?? 0 };
}

export async function render() {
  renderSection("paid", t("paidTitle"), "$");
  content.querySelector(".info-panel")?.remove();
  const section = content.querySelector(".section-status");
  if (!S.authState) { section.innerHTML = `<button class="primary-button" id="paid-sign-in">${escapeHtml(t("signIn"))}</button>`; section.querySelector("button").addEventListener("click", () => openAuth("login")); return; }
  section.innerHTML = `<section class="panel"><h2>Spending</h2><div id="paid-spend"></div></section>
    <section class="panel"><h2>Paid providers</h2><p class="st-note">Each uses your own API key from that company. A ChatGPT or Claude subscription is not an API key.</p><div class="pv-grid" id="paid-cards"></div></section>
    <section class="panel"><h2>Image and video models</h2><p class="st-note">Enter the price of one run from the provider's pricing page. Every run is counted against the monthly limit.</p><div id="paid-media"></div></section>`;
  await renderPaidPanel(section.querySelector("#paid-spend"));
  await Promise.all([renderCards(section.querySelector("#paid-cards")), renderMedia(section.querySelector("#paid-media"))]);
}

async function renderCards(grid) {
  let saved = [];
  try { saved = (await apiRequest("/api/v1/providers")).items; } catch (error) { grid.innerHTML = `<p class="pd-empty">${escapeHtml(error.message)}</p>`; return; }
  const byKey = new Map(saved.map((p) => [p.key, p]));
  const card = (p) => {
    const has = byKey.has(paidKey(p.key));
    return `<article class="pv-card"><header><img class="paid-logo" src="/assets/providers/${p.logo}" alt="" width="28" height="28"/><div><strong>${escapeHtml(p.name)}</strong>
      <span class="pv-status ${has ? "ok" : "off"}"><i></i>${has ? "Key saved" : "No key"}</span></div></header>
      <p>${escapeHtml(p.note)}</p>
      <form data-key="${p.key}"><input type="password" name="apiKey" autocomplete="off" placeholder="API key" aria-label="API key for ${escapeHtml(p.name)}" required/>
      <button class="primary-button" type="submit">${has ? "Replace key" : "Connect"}</button><p class="pd-msg" role="status"></p></form>
      <footer><a class="pv-docs" href="${p.url}" target="_blank" rel="noopener noreferrer">Get an API key</a></footer></article>`;
  };
  grid.innerHTML = PAID_PROVIDERS.map(card).join("");
  grid.querySelectorAll("form").forEach((form) => form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const preset = PAID_PROVIDERS.find((p) => p.key === form.dataset.key);
    const button = form.querySelector("button"), msg = form.querySelector(".pd-msg"), apiKey = form.apiKey.value;
    button.disabled = true; msg.className = "pd-msg warn";
    try {
      const result = await connectPaidProvider(preset, apiKey, (step) => { msg.textContent = step; });
      form.reset();
      if (result.ok) { showToast(`${preset.name}: key saved`); await render(); return; }
      msg.className = "pd-msg bad"; msg.textContent = `The check failed: ${result.error}.`;
    } catch (error) { msg.className = "pd-msg bad"; msg.textContent = error.message; }
    button.disabled = false;
  }));
}

async function renderMedia(body) {
  let items, providers;
  try {
    items = (await apiRequest("/api/v1/media/models")).items;
    providers = (await apiRequest("/api/v1/providers")).items.filter((p) => p.key.endsWith("-paid"));
  } catch (error) { body.innerHTML = `<p class="pd-empty">${escapeHtml(error.message)}</p>`; return; }
  body.innerHTML = `${items.length ? `<ul class="st-list">${items.map((m) => `<li class="used-row"><div><strong>${escapeHtml(m.modelId)}</strong><small>${escapeHtml(m.kind)} · ${escapeHtml(m.provider)} · $${m.pricePerRequest} per run${m.enabled ? "" : " · off"}</small></div></li>`).join("")}</ul>` : `<p class="pd-empty">No image or video model yet.</p>`}
    <form class="st-form">
      <label class="af-field"><span>Provider</span><select name="providerId">${providers.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.displayName)}</option>`).join("")}</select></label>
      <label class="af-field"><span>Type</span><select name="kind"><option value="image">Image</option><option value="video">Video (Replicate or fal)</option></select></label>
      <label class="af-field"><span>Model ID</span><input name="modelId" required maxlength="160" placeholder="owner/model"/></label>
      <label class="af-field"><span>Price of one run (USD)</span><input name="price" type="number" min="0.0001" step="any" required/></label>
      <label><input type="checkbox" name="privacy" required/> I approve sending my prompts to this provider</label>
      <button class="primary-button" type="submit" ${providers.length ? "" : "disabled"}>Save model</button>
    </form>`;
  body.querySelector("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const f = event.currentTarget.elements;
    try {
      await apiRequest("/api/v1/media/models", { method: "PUT", body: { providerId: f.providerId.value, kind: f.kind.value, modelId: f.modelId.value.trim(), pricePerRequest: Number(f.price.value) } });
      showToast("Model saved"); await renderMedia(body);
    } catch (error) { showToast(error.message); }
  });
}
