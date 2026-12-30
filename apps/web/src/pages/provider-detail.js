// One provider's own page: how connecting works, the key form, and the models its key unlocks.
import { findInCatalog } from "../provider-catalog.js";
import { connectProvider, customPreset, ensureConnectionsAllowed, isConnected } from "../provider-connect-flow.js";
import { generatedMark } from "../provider-identity.js";
import { MEDIA_ONLY, PAID_PROVIDERS, connectPaidProvider } from "./paid.js";
import { aboutHtml, providerInfo } from "../provider-info.js";
import { providerLogo } from "../logo-chip.js";
import { S, apiRequest, content, escapeHtml, openAuth, renderSection, showToast } from "../core.js";

export async function renderProviderDetail(key) {
  let preset = findInCatalog(key);
  if (!preset && S.authState) {
    const own = (await apiRequest("/api/v1/providers").catch(() => ({ items: [] }))).items.find((p) => p.key === key);
    if (own) preset = customPreset({ key, name: own.displayName || own.name || key, baseUrl: own.baseUrl });
  }
  if (!preset && key.endsWith("-paid")) { const pp = PAID_PROVIDERS.find((x) => `${x.key}-paid` === key && !x.linkOnly); if (pp) preset = { ...customPreset({ key, name: pp.name, baseUrl: pp.baseUrl }), description: pp.note, documentationUrl: pp.url, custom: false }; }
  const linkOnly = key.startsWith("paid-") ? MEDIA_ONLY.find((x) => `paid-${x.key}` === key) : null;
  if (linkOnly) {
    renderSection("providers", linkOnly.name, "⌘"); content.querySelector(".info-panel")?.remove();
    const info = providerInfo(key), box = content.querySelector(".section-status");
    box.innerHTML = `<div class="pd-top"><img class="paid-logo" src="/assets/providers/${escapeHtml(linkOnly.logo)}" alt="" width="40" height="40"/><div><h2>${escapeHtml(linkOnly.name)}</h2><span class="pv-status off"><i></i><b>Not routed yet</b></span></div><a class="primary-button" href="${escapeHtml(linkOnly.url)}" target="_blank" rel="noopener noreferrer">Open the official site</a></div>${aboutHtml(info, escapeHtml)}`;
    return;
  }
  renderSection("providers", preset ? preset.name : "Provider", "⌘");
  content.querySelector(".info-panel")?.remove();
  const section = content.querySelector(".section-status");
  if (!preset) { section.innerHTML = `<p class="error-state">Unknown provider.</p><a class="primary-button" href="/providers">Back to providers</a>`; return; }
  if (!S.authState) { section.innerHTML = `<button class="primary-button" id="pd-sign-in">Sign in</button>`; section.querySelector("#pd-sign-in").addEventListener("click", () => openAuth("login")); return; }
  const paidPreset = key.endsWith("-paid") ? PAID_PROVIDERS.find((p) => `${p.key}-paid` === key) : null;
  const policy = await ensureConnectionsAllowed();
  let saved = null;
  try { saved = (await apiRequest("/api/v1/providers")).items.find((p) => p.key === key) ?? null; } catch { /* page still usable */ }
  if (!section.isConnected) return;
  const ok = isConnected(saved);
  section.innerHTML = `<div class="pd-top">${providerLogo(preset.name, 40)}<div><h2>${escapeHtml(preset.name)}</h2>
      <span class="pv-status ${ok ? "ok" : "off"}" id="pd-status"><i></i><b>${ok ? "Connected" : "Not connected"}</b></span></div>
      ${preset.documentationUrl ? `<a class="pv-docs" href="${escapeHtml(preset.documentationUrl)}" target="_blank" rel="noopener noreferrer">Documentation</a>` : ""}</div>
    <p class="pd-lead">${escapeHtml(preset.description)}</p>
    ${(() => { const info = providerInfo(key); return info ? aboutHtml(info, escapeHtml) : ""; })()}
    <div class="pd-grid"><div class="pd-col">
      <section class="panel pd-how"><h3>How connecting works</h3><ol>
        <li>Create an API key in your ${escapeHtml(preset.name)} account (see the documentation).</li>
        <li>Paste it below and press Connect. The key is stored encrypted and is never shown again.</li>
        <li>The platform checks the key and lists the models it can use. It does not run any model while checking.</li>
        <li>If the check passes, the provider is turned on. If it fails, nothing is turned on.</li>
        <li>Models stay off until you turn them on. Paid models are a separate tier, set up under Settings.</li></ol></section>
      ${policy ? `<p class="pc-policy">Connecting providers is turned off in the platform settings. <button type="button" class="primary-button" id="pd-allow">Turn on</button></p>` : ""}
      <form class="panel pd-form" id="pd-form"><h3>${saved ? "Replace the API key" : "API key"}</h3>
        <input type="password" name="apiKey" autocomplete="off" spellcheck="false" placeholder="Paste your ${escapeHtml(preset.name)} API key" aria-label="${escapeHtml(preset.name)} API key" required/>
        <button class="primary-button" type="submit">Connect</button><p class="pd-msg" id="pd-msg" role="status"></p></form>
      ${preset.custom && saved ? `<form class="panel pd-form" id="pd-url"><h3>API address</h3><input type="url" name="baseUrl" value="${escapeHtml(saved.baseUrl)}" aria-label="API address" required/><button class="primary-button" type="submit">Save</button></form>` : ""}
      ${saved ? `<button type="button" class="text-button" id="pd-remove">Remove this provider</button>` : ""}
      <section class="panel pd-models"><div class="pd-models-head"><h3>Models</h3><button class="text-button hidden" id="pd-refresh" type="button">Refresh</button><button class="text-button" id="pd-verify" type="button">Run live test</button></div><div id="pd-verify-result" role="status"></div><div id="pd-model-list"></div></section>
    </div><aside class="pd-col"><section class="panel pd-plan"><h3>Plan and usage</h3><div id="pd-plan"></div></section><section class="panel pd-usage"><h3>Usage per model</h3><div id="pd-usage"></div></section></aside></div>`;
  const msg = section.querySelector("#pd-msg");
  const status = section.querySelector("#pd-status");
  const list = section.querySelector("#pd-model-list");
  const usage = section.querySelector("#pd-usage");
  const refresh = section.querySelector("#pd-refresh");
  const isFree = (m) => ["VERIFIED_FREE", "VERIFIED_LIMITED"].includes(m.freeTierStatus) || ["FREE", "FREE_LIMITED"].includes(m.billingMode);
  const isPaid = (m) => m.freeTierStatus === "PAID" || m.billingMode === "PAY_PER_TOKEN";
  const row = (m) => `<li><strong>${escapeHtml(m.displayName || m.modelId)}</strong><small>${escapeHtml(m.modelId)}${m.contextWindow ? ` · ${escapeHtml(m.contextWindow)} tokens` : ""}</small>${m.enabled ? `<span class="pv-status ok"><i></i>On</span>` : `<button type="button" class="text-button" data-enable="${escapeHtml(m.modelId)}">Verify and enable</button>`}</li>`;
  const loadModels = async (provider, connected) => {
    refresh.classList.toggle("hidden", !connected);
    if (!connected) {
      list.innerHTML = `<p class="pd-empty">Models appear here after a key passes the check.</p>`;
      usage.innerHTML = `<p class="pd-empty">Connect a key to see usage for its models.</p>`;
      return;
    }
    list.textContent = "Loading…";
    try {
      const { items } = await apiRequest(`/api/v1/providers/${encodeURIComponent(provider.id)}/models`);
      const free = items.filter(isFree), paid = items.filter(isPaid), unknown = items.filter((m) => !isFree(m) && !isPaid(m));
      const group = (title, models) => models.length ? `<details class="pd-dropdown"><summary>${escapeHtml(title)} <b>${models.length}</b></summary><ul class="pd-model-grid">${models.map(row).join("")}</ul></details>` : "";
      list.innerHTML = (group("Free models", free) + (paidPreset ? group("Paid models", paid) : "") + group("Pricing not verified", unknown)) || `<p class="pd-empty">No free models found for this key.</p>`;
      // Listed is not the same as usable: say why nothing here can run yet.
      if (!free.length && unknown.length) list.insertAdjacentHTML("afterbegin", `<p class="pd-note">The key works and ${unknown.length} models were found, but none is proven free, so none can run.${preset.freeTier?.summary ? ` ${escapeHtml(preset.freeTier.summary)}` : ""}</p>`);
      if (paid.length && !paidPreset) list.insertAdjacentHTML("beforeend", `<p class="pd-note">${paid.length} paid models are not part of the free tier. Set their prices under Settings, Paid models.</p>`);
      list.querySelectorAll("[data-enable]").forEach((b) => b.addEventListener("click", async () => { const { openEnableDialog } = await import("../model-enable.js"); openEnableDialog(provider, items.find((m) => m.modelId === b.dataset.enable), () => loadModels(provider, true)); }));
      const shown = [...free, ...unknown];
      usage.innerHTML = `<p class="pd-empty">Usage is recorded when requests run through the gateway. None recorded yet, and ${escapeHtml(preset.name)} does not report usage through its API.</p>
        <details class="pd-dropdown"><summary>Limits per model <b>${shown.length}</b></summary><ul class="pd-usage-list">${shown.map((m) => `<li><strong>${escapeHtml(m.displayName || m.modelId)}</strong><small>Requests: 0 · Limit: ${Object.keys(m.rateLimits || {}).length ? escapeHtml(JSON.stringify(m.rateLimits)) : "not published"}</small></li>`).join("")}</ul></details>`;
    } catch (error) { list.innerHTML = `<p class="error-state">${escapeHtml(error.message)}</p>`; }
  };
  await loadModels(saved, ok);
  const planBox = section.querySelector("#pd-plan");
  const loadPlan = async () => {
    if (!saved) { planBox.innerHTML = `<p class="pd-empty">Connect a key to see its plan and usage.</p>`; return; }
    try {
      const d = await apiRequest(`/api/v1/providers/${encodeURIComponent(saved.id)}/plan`);
      const n = (v) => Number(v || 0).toLocaleString();
      const line = (label, u, cap) => `<li><strong>${label}</strong><span>${n(u.requests)} requests · ${n(u.inputTokens + u.outputTokens)} tokens${cap ? ` of ${n(cap)}` : ""}${u.costUsd ? ` · $${u.costUsd.toFixed(4)}` : ""}${u.unknownTokenRequests ? ` · ${n(u.unknownTokenRequests)} without a token count` : ""}</span></li>`;
      const pl = d.plan || {};
      planBox.innerHTML = `<ul class="pd-usage-list">${line("Today", d.today, pl.dailyTokens)}${line("This month", d.month, pl.monthlyTokens)}</ul>
        <p class="pd-note">Counted from the requests that went through RawaQ. Your provider's own dashboard may show more if the key is used elsewhere.</p>
        <details class="pd-dropdown"><summary>Subscribed plan ${pl.name ? `<b>${escapeHtml(pl.name)}</b>` : ""}</summary><form id="pd-plan-form" class="pd-form">
          <input name="name" placeholder="Plan name (for example Pro)" value="${escapeHtml(pl.name || "")}" aria-label="Plan name"/>
          <input name="monthlyTokens" type="number" min="0" placeholder="Tokens per month" value="${pl.monthlyTokens ?? ""}" aria-label="Tokens per month"/>
          <input name="dailyTokens" type="number" min="0" placeholder="Tokens per day" value="${pl.dailyTokens ?? ""}" aria-label="Tokens per day"/>
          <input name="monthlyBudgetUsd" type="number" min="0" step="0.01" placeholder="Monthly budget in USD" value="${pl.monthlyBudgetUsd ?? ""}" aria-label="Monthly budget in USD"/>
          <button class="primary-button" type="submit">Save plan</button><p class="pd-msg" role="status"></p></form></details>`;
      planBox.querySelector("#pd-plan-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const f = event.currentTarget.elements, num = (x) => (x.value === "" ? null : Number(x.value));
        try { await apiRequest(`/api/v1/providers/${encodeURIComponent(saved.id)}/plan`, { method: "PUT", body: { name: f.name.value.trim(), monthlyTokens: num(f.monthlyTokens), dailyTokens: num(f.dailyTokens), monthlyBudgetUsd: num(f.monthlyBudgetUsd) } }); showToast("Plan saved"); await loadPlan(); }
        catch (error) { showToast(error.message); }
      });
    } catch (error) { planBox.innerHTML = `<p class="error-state">${escapeHtml(error.message)}</p>`; }
  };
  await loadPlan();
  section.querySelector("#pd-url")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    try { await apiRequest(`/api/v1/providers/${encodeURIComponent(saved.id)}`, { method: "PATCH", body: { baseUrl: event.currentTarget.elements.baseUrl.value.trim() } }); showToast("Address saved. Press Refresh or enter the key again to check it."); }
    catch (error) { showToast(error.message); }
  });
  section.querySelector("#pd-remove")?.addEventListener("click", async () => {
    if (!window.confirm(`Remove ${preset.name}? Its stored key is deleted.`)) return;
    try { await apiRequest(`/api/v1/providers/${encodeURIComponent(saved.id)}`, { method: "DELETE" }); showToast("Provider removed"); section.querySelector("#pd-remove").remove(); await loadModels(saved, false); section.querySelector("#pd-status b").textContent = "Not connected"; }
    catch (error) { showToast(error.message); }
  });
  section.querySelector("#pd-allow")?.addEventListener("click", async (e) => {
    try { await apiRequest("/api/v1/platform/model-policies", { method: "PUT", body: { ...policy, customProvidersEnabled: true } }); e.target.closest(".pc-policy").remove(); showToast("Provider connections turned on"); }
    catch (error) { showToast(error.message); }
  });
  // Real calls to the provider with free models only; the stored key never reaches the browser.
  section.querySelector("#pd-verify").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const result = section.querySelector("#pd-verify-result");
    button.disabled = true; result.textContent = "Testing the provider…";
    try {
      const current = (await apiRequest("/api/v1/providers")).items.find((p) => p.key === preset.key);
      if (!current) throw new Error("Connect a key first.");
      const report = await apiRequest(`/api/v1/providers/${encodeURIComponent(current.id)}/verify`, { method: "POST", body: {} });
      result.innerHTML = `<p class="pd-note">${escapeHtml(report.status)} · ${escapeHtml(report.discovered)} models, ${escapeHtml(report.free)} free${report.connection.errorCode ? ` · ${escapeHtml(report.connection.errorCode)}` : ""}</p><ul>${report.tested.map((t) => `<li><strong>${escapeHtml(t.model)}</strong> ${t.checks.map((c) => `${escapeHtml(c.capability)}: ${escapeHtml(c.status)}`).join(", ")}</li>`).join("")}</ul>`;
    } catch (error) { result.textContent = error.message; }
    button.disabled = false;
  });
  refresh.addEventListener("click", async () => {
    try { await apiRequest(`/api/v1/providers/${encodeURIComponent(saved.id)}/test-connection`, { method: "POST", body: {} }); } catch (error) { showToast(error.message); }
    await loadModels(saved, true);
  });
  section.querySelector("#pd-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = event.currentTarget.elements.apiKey;
    const button = event.currentTarget.querySelector("button");
    const apiKey = input.value.trim();
    if (!apiKey) return;
    button.disabled = true; msg.className = "pd-msg warn";
    try {
      const result = await (paidPreset ? connectPaidProvider(paidPreset, apiKey, (step) => { msg.textContent = step; }) : connectProvider(preset, apiKey, (step) => { msg.textContent = step; }));
      input.value = "";
      saved = result.provider;
      if (result.ok) { status.className = "pv-status ok"; status.querySelector("b").textContent = "Connected"; msg.className = "pd-msg ok"; msg.textContent = "Key verified."; await loadModels(saved, true); }
      else { status.className = "pv-status off"; status.querySelector("b").textContent = "Not connected"; msg.className = "pd-msg bad"; msg.textContent = `The key did not pass the check: ${result.error}`; await loadModels(saved, false); }
    } catch (error) { msg.className = "pd-msg bad"; msg.textContent = error.message; }
    finally { button.disabled = false; }
  });
}
