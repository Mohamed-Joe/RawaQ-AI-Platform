// Local models: model servers that run on this computer, kept apart from the API-key providers.
import { providerPresets } from "../provider-presets.js";
import { providerDirectory } from "../ecosystem-catalog.js";
import { ensureConnectionsAllowed, isConnected } from "../provider-connect-flow.js";
import { apiRequest, escapeHtml, showToast } from "../core.js";

const LOGOS = { "ollama-local": "ollama", "lm-studio-local": "lmstudio", "vllm-local": "vllm" };
const servers = () => providerPresets.filter((p) => p.providerType === "LOCAL_OPENAI_COMPATIBLE");

const mark = (p) => LOGOS[p.key]
  ? `<span class="ig-mark"><img src="/assets/local-models/${LOGOS[p.key]}.svg" alt="" width="28" height="28"/></span>`
  : `<span class="ig-mark ig-initials">${escapeHtml(p.name.slice(0, 2).toUpperCase())}</span>`;

// Shown as the "Local" tab of the Models page.
const HOWTO = `<section class="panel"><h2>How to download and use a local model</h2><ol class="lm-steps">
<li><strong>Ollama</strong>: install it from <a href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">ollama.com/download</a>, then run <code>ollama pull llama3.2</code>. It serves the model on this computer by itself.</li>
<li><strong>LM Studio</strong>: install it from <a href="https://lmstudio.ai" target="_blank" rel="noopener noreferrer">lmstudio.ai</a>, download a model inside the app, then start its local server.</li>
<li><strong>vLLM</strong> (Linux with a GPU): <code>pip install vllm</code>, then <code>vllm serve &lt;model&gt;</code>.</li></ol>
<p class="st-note">After the server is running, press Connect on its card. Models run on your computer and need no API key; a model needs enough memory and disk space.</p></section>`;

export async function renderLocal(body) {
  let saved = [];
  try { saved = (await apiRequest("/api/v1/providers")).items; } catch { /* cards still show */ }
  const byKey = new Map(saved.map((p) => [p.key, p]));
  const connected = saved.filter((p) => p.providerType?.startsWith("LOCAL_") && isConnected(p));
  const models = [];
  for (const p of connected) {
    try { for (const m of (await apiRequest(`/api/v1/providers/${encodeURIComponent(p.id)}/models`)).items) models.push({ ...m, server: p.displayName || p.name || p.key }); } catch { /* shown as none */ }
  }
  if (!body.isConnected) return;
  const card = (p) => {
    const ok = isConnected(byKey.get(p.key));
    const address = byKey.get(p.key)?.baseUrl || p.baseUrl;
    return `<article class="panel ig-card">${mark(p)}<div class="ig-body"><h3>${escapeHtml(p.name)}</h3><span class="pv-status ${ok ? "ok" : "off"}"><i></i>${ok ? "Connected" : "Not connected"}</span>
      <form data-key="${escapeHtml(p.key)}"><input type="url" name="baseUrl" value="${escapeHtml(address)}" aria-label="${escapeHtml(p.name)} address" required/>
      <div class="ig-actions"><button class="primary-button" type="submit">Connect</button><a class="text-button" href="${escapeHtml(p.documentationUrl)}" target="_blank" rel="noopener noreferrer">Setup guide ↗</a></div><p class="pd-msg" role="status"></p></form></div></article>`;
  };
  const others = providerDirectory.filter((e) => Object.values(e).includes("local") && !servers().some((p) => p.name.startsWith(e.name)));
  body.innerHTML = `${HOWTO}<div class="ig-grid">${[...servers()].sort((a, b) => Number(Boolean(LOGOS[b.key])) - Number(Boolean(LOGOS[a.key]))).map(card).join("")}</div>
    <section class="panel"><h2>Models on this computer</h2>${models.length ? `<ul class="st-list">${models.map((m) => `<li><strong>${escapeHtml(m.displayName || m.modelId)}</strong><small>${escapeHtml(m.server)}</small></li>`).join("")}</ul>` : `<p class="st-note">No local models found yet.</p>`}</section>
    <section class="panel"><h2>Other local runtimes</h2><p class="st-note">${others.map((e) => escapeHtml(e.name)).join(", ")}. Connect one as a custom provider with its local address.</p></section>`;
  body.querySelectorAll("form[data-key]").forEach((form) => form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const preset = servers().find((p) => p.key === form.dataset.key), button = form.querySelector("button"), msg = form.querySelector(".pd-msg");
    const baseUrl = form.elements.baseUrl.value;
    button.disabled = true; msg.className = "pd-msg warn"; msg.textContent = "Connecting…";
    try {
      await ensureConnectionsAllowed();
      let provider = byKey.get(preset.key);
      if (!provider) provider = await apiRequest("/api/v1/providers", { method: "POST", body: { key: preset.key, name: preset.name, providerType: preset.providerType, baseUrl, authenticationType: "NONE", timeoutMs: 60000, maxRetries: 1, billingMode: "SELF_HOSTED", freeTierStatus: "UNKNOWN", customHeaders: {}, metadata: {}, pricingMetadata: {}, privacyMetadata: {} } });
      const result = await apiRequest(`/api/v1/providers/${encodeURIComponent(provider.id)}/test-connection`, { method: "POST", body: {} });
      if (!result.available) throw new Error(result.errorCode || "The server did not answer. Is it running?");
      await apiRequest(`/api/v1/providers/${encodeURIComponent(provider.id)}/enable`, { method: "POST", body: {} });
      showToast(`${preset.name} connected`); await renderLocal(body); return;
    } catch (error) { msg.className = "pd-msg bad"; msg.textContent = error.message; }
    button.disabled = false;
  }));
}
