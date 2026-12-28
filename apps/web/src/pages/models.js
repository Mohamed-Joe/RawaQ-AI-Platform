import { renderModelStatus } from "../model-status.js";
import { providerLogo } from "../logo-chip.js";
import { generatedMark } from "../provider-identity.js";
import { S, apiRequest, brandMark, content, escapeHtml, openAuth, providerTypesByKey, renderSection, showToast, t } from "../core.js";

export async function renderModels() {
  renderSection("models", t("modelTitle"), "◈");
  const section = content.querySelector(".section-status");
  if (!S.authState) { section.insertAdjacentHTML("beforeend", `<button class="primary-button" id="models-sign-in">${escapeHtml(t("signIn"))}</button>`); document.querySelector("#models-sign-in").addEventListener("click", () => openAuth("login")); return; }
  try {
    const [result, policy] = await Promise.all([
      apiRequest("/api/v1/models"),
      apiRequest("/api/v1/model-policies"),
    ]);
    let warnings = null;
    try { warnings = await apiRequest("/api/v1/models/warnings"); } catch { /* shown to provider managers only */ }
    let platformPolicy = null;
    try { platformPolicy = await apiRequest("/api/v1/platform/model-policies"); } catch { /* workspace owners do not receive platform controls */ }
    if (!section.isConnected) return;
    const platformControls = platformPolicy ? `<form class="provider-create-form platform-policy-form" id="platform-model-policy-form"><h2>${escapeHtml(t("platformPolicy"))}</h2>${["freeModelsEnabled", "localModelsEnabled", "customProvidersEnabled", "automaticDiscovery", "automaticRefresh"].map((key) => `<label><input type="checkbox" name="${key}" ${platformPolicy[key] ? "checked" : ""}/> ${escapeHtml(t(key))}</label>`).join("")}<button class="primary-button" type="submit">${escapeHtml(t("save"))}</button></form>` : "";
    try { const providersResult = await apiRequest("/api/v1/providers"); for (const provider of providersResult.items) providerTypesByKey.set(provider.key, provider.providerType); } catch { /* model records remain useful with neutral provider labels */ }
    const connected = [];
    try { for (const provider of (await apiRequest("/api/v1/providers")).items) if (provider.lastSuccessfulTest && !provider.lastErrorCode) connected.push(provider); } catch { /* none */ }
    const cards = []; let hiddenPaid = 0, hiddenUnverified = 0;
    for (const provider of connected) {
      try {
        for (const m of (await apiRequest(`/api/v1/providers/${encodeURIComponent(provider.id)}/models`)).items) {
          if (m.freeTierStatus === "PAID" || m.billingMode === "PAY_PER_TOKEN") { hiddenPaid += 1; continue; }
          if (!["VERIFIED_FREE", "VERIFIED_LIMITED"].includes(m.freeTierStatus) && !["FREE", "FREE_LIMITED"].includes(m.billingMode)) { hiddenUnverified += 1; continue; }
          cards.push({ ...m, providerKey: provider.key, providerName: provider.displayName });
        }
      } catch { /* provider models unavailable */ }
    }
    const kind = (m) => { const out = (m.outputModalities || []).map(String).join(" ").toLowerCase(); return /image/.test(out) ? "Image" : /audio|speech/.test(out) ? "Audio" : /video/.test(out) ? "Video" : /embed/.test(m.modelId) ? "Embedding" : "Text"; };
    const free = (m) => ["VERIFIED_FREE", "VERIFIED_LIMITED"].includes(m.freeTierStatus) || ["FREE", "FREE_LIMITED"].includes(m.billingMode);
    const policyBox = `<details class="pd-dropdown mdl-policy"><summary>Model policy and platform controls</summary>${modelWarnings(warnings)}<form class="provider-create-form" id="model-policy-form"><h2>${escapeHtml(t("workspacePolicy"))}</h2><label><input type="checkbox" name="freeModelsEnabled" ${policy.freeModelsEnabled ? "checked" : ""}/> ${escapeHtml(t("enableFreeModels"))}</label><button class="primary-button" type="submit">${escapeHtml(t("save"))}</button></form>${platformControls}</details>`;
    section.innerHTML = `<div class="mdl-bar"><input id="model-search" class="pv-search" type="search" placeholder="Search models" aria-label="Search models" autocomplete="off"/><select id="mdl-provider" aria-label="Provider"><option value="">All providers</option>${connected.map((p) => `<option value="${escapeHtml(p.key)}">${escapeHtml(p.displayName)}</option>`).join("")}</select><select id="mdl-kind" aria-label="Model type"><option value="">All types</option>${["Text", "Image", "Audio", "Video", "Embedding"].map((k) => `<option>${k}</option>`).join("")}</select><span class="ecosystem-total" id="mdl-count"></span></div>
      ${cards.length ? `<div class="mdl-grid" id="mdl-grid"></div><button class="text-button hidden" id="mdl-more" type="button">Show more</button>` : `<div class="empty-illustration">◈</div><h2>No models yet</h2><p>Connect a provider with an API key. Its free models appear here as cards.</p><a class="primary-button" href="/providers">Open providers</a>`}
      ${hiddenPaid || hiddenUnverified ? `<p class="pd-note">${hiddenPaid} paid models are blocked, and ${hiddenUnverified} models with unverified pricing are hidden. Only free models are listed.</p>` : ""}${policyBox}`;
    {
      const names = { requestsPerMinute: "per minute", requestsPerDay: "per day", requestsPerMonth: "per month" };
      const used = new Map(); for (const q of warnings?.quotas || []) for (const l of q.limits || []) used.set(`${q.model}|${l.limit}`, l);
      const rows = cards.filter((x) => x.rateLimits?.quota).map((x) => `<li><strong>${escapeHtml(x.displayName || x.modelId)}</strong><small>${escapeHtml(x.providerName)} · ${x.enabled ? "On" : "Off"}</small><span>${Object.entries(x.rateLimits.quota).map(([k, v]) => { const u = used.get(`${x.modelId}|${k}`); return `${u ? u.used : 0} of ${v} requests ${names[k] || k}`; }).join(" · ")}</span></li>`).join("");
      const usedRows = (warnings?.used || []).length ? `<ul class="st-list used-list">${warnings.used.map((u) => `<li class="used-row">${providerLogo(u.provider, 32)}<div><strong>${escapeHtml(u.model)}</strong><small>${escapeHtml(u.provider)}</small></div><span>${u.requests} request${u.requests === 1 ? "" : "s"} · ${u.inputTokens + u.outputTokens} tokens · last ${escapeHtml(String(u.lastUsedAt || "").replace("T", " ").slice(0, 16))}</span></li>`).join("")}</ul>` : "<p class=\"lv-note\">No model has served a request yet.</p>";
      const tabs = document.createElement("div");
      tabs.innerHTML = `<nav class="ag-tabs" role="tablist"><button type="button" role="tab" class="ag-tab active" data-mt="free">Free models</button><button type="button" role="tab" class="ag-tab" data-mt="usage">Usage and limits</button><button type="button" role="tab" class="ag-tab" data-mt="status">Status and tests</button></nav><div id="mdl-usage" class="hidden"><h3>Models used</h3>${usedRows}<h3>Free limits</h3><ul class="st-list">${rows || "<li>No limits recorded yet.</li>"}</ul></div>`;
      section.prepend(tabs);
      const body = [...section.children].filter((el) => el !== tabs);
      tabs.querySelectorAll("[data-mt]").forEach((b) => b.addEventListener("click", () => {
        const usage = b.dataset.mt === "usage", status = b.dataset.mt === "status";
        let panel = section.querySelector("#mdl-status");
        if (status && !panel) { panel = document.createElement("div"); panel.id = "mdl-status"; section.append(panel); renderModelStatus(panel); }
        panel?.classList.toggle("hidden", !status);
        tabs.querySelectorAll("[data-mt]").forEach((x) => x.classList.toggle("active", x === b));
        body.forEach((el) => el.classList.toggle("hidden", usage || status)); tabs.querySelector("#mdl-usage").classList.toggle("hidden", !usage);
      }));
    }
    if (cards.length) {
      let shown = 60; const grid = section.querySelector("#mdl-grid"); const more = section.querySelector("#mdl-more");
      const draw = () => {
        const q = section.querySelector("#model-search").value.trim().toLowerCase(), pv = section.querySelector("#mdl-provider").value, kd = section.querySelector("#mdl-kind").value;
        const list = cards.filter((m) => (!pv || m.providerKey === pv) && (!kd || kind(m) === kd) && (!q || `${m.displayName} ${m.modelId} ${m.providerName}`.toLowerCase().includes(q)));
        section.querySelector("#mdl-count").textContent = `${list.length} models`;
        const cardHtml = (m) => `<article class="mdl-card"><header>${generatedMark(m.providerName, "cloud")}<div><strong>${escapeHtml(m.displayName || m.modelId)}</strong><small>${escapeHtml(m.providerName)}</small></div></header><div class="mdl-tags"><span>${kind(m)}</span><span class="${free(m) ? "tag-free" : "tag-unv"}">${free(m) ? "Free" : "Pricing not verified"}</span><span class="${m.enabled ? "tag-on" : ""}">${m.enabled ? "On" : "Off"}</span></div>${m.contextWindow ? `<small>${escapeHtml(m.contextWindow)} tokens context</small>` : ""}<small class="mdl-id">${escapeHtml(m.modelId)}</small></article>`;
        const groups = new Map(); for (const m of list.slice(0, shown)) { if (!groups.has(m.providerKey)) groups.set(m.providerKey, []); groups.get(m.providerKey).push(m); }
        grid.innerHTML = [...groups.values()].map((g) => `<section class="mdl-group"><h3 class="mdl-prov">${generatedMark(g[0].providerName, "cloud")}<span>${escapeHtml(g[0].providerName)}</span><em>${cards.filter((x) => x.providerKey === g[0].providerKey).length} free models</em></h3><div class="mdl-grid-in">${g.map(cardHtml).join("")}</div></section>`).join("");
        more.classList.toggle("hidden", list.length <= shown);
      };
      more.addEventListener("click", () => { shown += 60; draw(); });
      for (const id of ["#model-search", "#mdl-provider", "#mdl-kind"]) section.querySelector(id).addEventListener("input", () => { shown = 60; draw(); });
      draw();
    }
    section.querySelector("#model-policy-form").addEventListener("submit", saveModelPolicy);
    section.querySelector("#platform-model-policy-form")?.addEventListener("submit", savePlatformModelPolicy);
  } catch (error) { if (section.isConnected) section.insertAdjacentHTML("beforeend", `<p class="error-state">${escapeHtml(error.message)}</p>`); }
}

export function modelWarnings(warnings) {
  if (!warnings) return "";
  const list = (items) => `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
  const paid = warnings.excludedPaid.map((item) => `${item.provider}: ${item.model}`);
  const limits = warnings.quotas.flatMap((quota) => quota.limits.map((limit) =>
    `${limit.state === "EXHAUSTED" ? "Used up" : limit.state === "LOW" ? "Almost used up" : "Available"} · ${quota.provider}: ${quota.model} · ${limit.limit} ${limit.used}/${limit.allowed}, ${limit.remaining} left`));
  const blocks = [
    paid.length ? `<p><strong>${paid.length} paid model(s) excluded. They are never used.</strong></p>${list(paid.slice(0, 50))}${paid.length > 50 ? `<p>And ${paid.length - 50} more.</p>` : ""}` : "",
    warnings.unverified ? `<p>${warnings.unverified} model(s) are not proven free, so they are not used.</p>` : "",
    limits.length ? `<p><strong>Free limits</strong></p>${list(limits)}` : "",
  ].join("");
  return blocks ? `<div class="panel model-warnings" role="status">${blocks}</div>` : "";
}

export async function saveModelPolicy(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const body = {
    freeModelsEnabled: form.elements.freeModelsEnabled.checked,
  };
  try {
    await apiRequest("/api/v1/model-policies", { method: "PUT", body });
    showToast(t("modelPolicySaved"));
    await renderModels();
  } catch (error) { showToast(error.message); }
}

export async function savePlatformModelPolicy(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const body = Object.fromEntries(["freeModelsEnabled", "localModelsEnabled", "customProvidersEnabled", "automaticDiscovery", "automaticRefresh"].map((key) => [key, form.elements[key].checked]));
  try {
    await apiRequest("/api/v1/platform/model-policies", { method: "PUT", body });
    showToast(t("platformPolicySaved"));
    await renderModels();
  } catch (error) { showToast(error.message); }
}

export async function saveModelMetadata(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form));
  const quotaFromValues = (v) => { const quota = {}; for (const key of ["requestsPerMinute", "requestsPerDay", "requestsPerMonth", "tokensPerDay", "tokensPerMonth"]) { if (v[`quota_${key}`]) quota[key] = Number(v[`quota_${key}`]); } return Object.keys(quota).length ? { quota } : {}; };
  const body = { modelId: values.modelId, displayName: values.displayName, capabilities: values.capabilities.split(",").map((value) => value.trim().toUpperCase()).filter(Boolean), billingMode: values.billingMode, freeTierStatus: values.freeTierStatus, privacyApproved: values.privacyApproved === "on", ...(values.contextWindow ? { contextWindow: Number(values.contextWindow) } : {}), ...(values.maxOutputTokens ? { maxOutputTokens: Number(values.maxOutputTokens) } : {}), ...(values.officialDocumentationUrl ? { officialDocumentationUrl: values.officialDocumentationUrl } : {}), ...quotaFromValues(values) };
  try { await apiRequest(`/api/v1/providers/${encodeURIComponent(form.dataset.providerId)}/models`, { method: "POST", body }); showToast(t("modelMetadataSaved")); form.reset(); }
  catch (error) { showToast(error.message); }
}

export { renderModels as render };
