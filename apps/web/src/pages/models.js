import { renderModelStatus } from "../model-status.js";
import { providerLogo } from "../logo-chip.js";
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
    try { for (const provider of (await apiRequest("/api/v1/providers")).items) if (!provider.providerType?.startsWith("LOCAL_") && provider.lastSuccessfulTest && !provider.lastErrorCode) connected.push(provider); } catch { /* none */ }
    const ready = new Set((result.items || []).filter((m) => m.availability === "AVAILABLE").map((m) => `${m.providerKey}|${m.key}`));
    const cards = [], paidModels = [], unknownModels = []; let hiddenPaid = 0, hiddenUnverified = 0;
    for (const provider of connected) {
      try {
        for (const m of (await apiRequest(`/api/v1/providers/${encodeURIComponent(provider.id)}/models`)).items) {
          if (m.freeTierStatus === "PAID" || m.billingMode === "PAY_PER_TOKEN") { hiddenPaid += 1; paidModels.push({ ...m, providerName: provider.displayName }); continue; }
          if (!["VERIFIED_FREE", "VERIFIED_LIMITED"].includes(m.freeTierStatus) && !["FREE", "FREE_LIMITED"].includes(m.billingMode)) { hiddenUnverified += 1; unknownModels.push({ ...m, providerName: provider.displayName }); continue; }
          cards.push({ ...m, providerKey: provider.key, providerName: provider.displayName });
        }
      } catch { /* provider models unavailable */ }
    }
    const kind = (m) => { const out = (m.outputModalities || []).map(String).join(" ").toLowerCase(); return /image/.test(out) ? "Image" : /audio|speech/.test(out) ? "Audio" : /video/.test(out) ? "Video" : /embed/.test(m.modelId) ? "Embedding" : "Text"; };
    const free = (m) => ["VERIFIED_FREE", "VERIFIED_LIMITED"].includes(m.freeTierStatus) || ["FREE", "FREE_LIMITED"].includes(m.billingMode);
    const limited = (m) => m.freeTierStatus === "VERIFIED_LIMITED" || m.billingMode === "FREE_LIMITED";
    let tier = "free", redraw = () => {};
    const policyBox = `<details class="pd-dropdown mdl-policy"><summary>Model policy and platform controls</summary>${modelWarnings(warnings)}<form class="provider-create-form" id="model-policy-form"><h2>${escapeHtml(t("workspacePolicy"))}</h2><label><input type="checkbox" name="freeModelsEnabled" ${policy.freeModelsEnabled ? "checked" : ""}/> ${escapeHtml(t("enableFreeModels"))}</label><button class="primary-button" type="submit">${escapeHtml(t("save"))}</button></form>${platformControls}</details>`;
    section.innerHTML = `<div class="mdl-bar"><input id="model-search" class="pv-search" type="search" placeholder="Search models" aria-label="Search models" autocomplete="off"/><select id="mdl-provider" aria-label="Provider"><option value="">All providers</option>${connected.map((p) => `<option value="${escapeHtml(p.key)}">${escapeHtml(p.displayName)}</option>`).join("")}</select><select id="mdl-kind" aria-label="Model type"><option value="">All types</option>${["Text", "Image", "Audio", "Video", "Embedding"].map((k) => `<option>${k}</option>`).join("")}</select><span class="ecosystem-total" id="mdl-count"></span></div>
      ${cards.length ? `<div class="mdl-grid" id="mdl-grid"></div>` : `<div class="empty-illustration">◈</div><h2>No models yet</h2><p>Connect a provider with an API key. Its free models appear here as cards.</p><a class="primary-button" href="/providers">Open providers</a>`}
      ${hiddenPaid || hiddenUnverified ? `<p class="pd-note">${hiddenPaid} paid models are blocked, and ${hiddenUnverified} models with unverified pricing are hidden. Only free models are listed.</p>` : ""}${policyBox}`;
    {
      const used = new Map(); for (const q of warnings?.quotas || []) for (const l of q.limits || []) used.set(`${q.provider}|${q.model}|${l.limit}`, l);
      const rows = cards.filter((x) => x.rateLimits?.quota).map((x) => `<li><strong>${escapeHtml(x.displayName || x.modelId)}</strong><small>${escapeHtml(x.providerName)} · ${x.enabled ? "On" : "Off"}</small><span>${Object.entries(x.rateLimits.quota).map(([k, v]) => { const u = used.get(`${x.providerName}|${x.modelId}|${k}`); const unit = k.startsWith("tokens") ? "tokens" : "requests"; const per = k.endsWith("Minute") ? "per minute" : k.endsWith("Day") ? "per day" : "per month"; return u ? `${u.used} of ${u.allowed} ${unit} ${per}, ${u.remaining} left` : `limit ${v} ${unit} ${per}${x.enabled ? "" : " (model is off)"}`; }).join(" · ")}</span></li>`).join("");
      const usedRows = (warnings?.used || []).length ? `<ul class="st-list used-list">${warnings.used.map((u) => `<li class="used-row">${providerLogo(u.provider, 32)}<div><strong>${escapeHtml(u.model)}</strong><small>${escapeHtml(u.provider)}</small></div><span>${u.requests} request${u.requests === 1 ? "" : "s"} · ${u.inputTokens + u.outputTokens} tokens · last ${escapeHtml(String(u.lastUsedAt || "").replace("T", " ").slice(0, 16))}</span></li>`).join("")}</ul>` : "<p class=\"lv-note\">No model has served a request yet.</p>";
      const tabs = document.createElement("div");
      tabs.innerHTML = `<nav class="ag-tabs" role="tablist"><button type="button" role="tab" class="ag-tab active" data-mt="free">Free</button><button type="button" role="tab" class="ag-tab" data-mt="quota">Free quota, then paid</button><button type="button" role="tab" class="ag-tab" data-mt="byprov">By provider</button><button type="button" role="tab" class="ag-tab" data-mt="paid">Paid</button><button type="button" role="tab" class="ag-tab" data-mt="gateways">Third-party gateways</button><button type="button" role="tab" class="ag-tab" data-mt="unknown">Price not confirmed</button><button type="button" role="tab" class="ag-tab" data-mt="usage">Usage and limits</button><button type="button" role="tab" class="ag-tab" data-mt="status">Status and tests</button></nav><div id="mdl-usage" class="hidden"><h3>Models used</h3>${usedRows}<h3>Free limits</h3><ul class="st-list">${rows || "<li>No limits recorded yet.</li>"}</ul></div>`;
      section.prepend(tabs);
      const body = [...section.children].filter((el) => el !== tabs);
      for (const id of ["mdl-byprov", "mdl-paid", "mdl-gateways", "mdl-unknown", "mdl-status"]) { const panel = document.createElement("div"); panel.id = id; panel.className = "hidden"; section.append(panel); }
      section.querySelector("#mdl-byprov").innerHTML = byProviderSection(connected, cards, paidModels, unknownModels);
      section.querySelector("#mdl-paid").innerHTML = paidSection(paidModels);
      section.querySelector("#mdl-gateways").innerHTML = gatewaySection(connected);
      section.querySelector("#mdl-unknown").innerHTML = `<section class="panel"><h2>Price not confirmed</h2><p class="st-note">The provider does not publish a price for these models, so they are not called until they are confirmed free.</p>${modelGroups(unknownModels)}</section>`;
      const loaded = new Set();
      tabs.querySelectorAll("[data-mt]").forEach((b) => b.addEventListener("click", () => {
        const name = b.dataset.mt, catalog = name === "free" || name === "quota";
        tabs.querySelectorAll("[data-mt]").forEach((x) => x.classList.toggle("active", x === b));
        body.forEach((el) => el.classList.toggle("hidden", !catalog));
        tabs.querySelector("#mdl-usage").classList.toggle("hidden", name !== "usage");
        for (const key of ["byprov", "paid", "gateways", "unknown", "status"]) section.querySelector(`#mdl-${key}`).classList.toggle("hidden", name !== key);
        if (name === "status" && !loaded.has(name)) { loaded.add(name); renderModelStatus(section.querySelector("#mdl-status")); }
        if (catalog) { tier = name; redraw(); }
      }));
    }
    if (cards.length) {
      const grid = section.querySelector("#mdl-grid");
      // The maker is the part before "/" in ids such as "meta-llama/llama-3"; a provider's own ids have none.
      const maker = (m) => (m.modelId.includes("/") ? m.modelId.split("/")[0].replace(/^@/, "") : "");
      const draw = () => {
        const q = section.querySelector("#model-search").value.trim().toLowerCase(), pv = section.querySelector("#mdl-provider").value, kd = section.querySelector("#mdl-kind").value;
        const list = cards.filter((m) => limited(m) === (tier === "quota") && (!pv || m.providerKey === pv) && (!kd || kind(m) === kd) && (!q || `${m.displayName} ${m.modelId} ${m.providerName}`.toLowerCase().includes(q)));
        section.querySelector("#mdl-count").textContent = `${list.length} models`;
        const cardHtml = (m) => `<article class="mdl-card"><header>${providerLogo(m.providerName, 28)}<div><strong>${escapeHtml(m.displayName || m.modelId)}</strong><small>${escapeHtml(m.providerName)}</small></div></header><div class="mdl-tags"><span>${kind(m)}</span><span class="${free(m) ? "tag-free" : "tag-unv"}">${free(m) ? "Free" : "Pricing not verified"}</span><span class="${ready.has(`${m.providerKey}|${m.modelId}`) ? "tag-on" : ""}">${ready.has(`${m.providerKey}|${m.modelId}`) ? "Ready" : m.enabled ? "Not verified yet" : "Off"}</span></div>${m.contextWindow ? `<small>${escapeHtml(m.contextWindow)} tokens context</small>` : ""}<small class="mdl-id">${escapeHtml(m.modelId)}</small></article>`;
        const by = (items, key) => { const map = new Map(); for (const m of items) { const k = key(m); if (!map.has(k)) map.set(k, []); map.get(k).push(m); } return map; };
        const open = q || kd ? " open" : "";
        const cardsGrid = (items) => `<div class="mdl-grid-in">${items.map(cardHtml).join("")}</div>`;
        grid.innerHTML = list.length ? [...by(list, (m) => m.providerKey).values()].map((g) => {
          const makers = by(g, maker), own = makers.get("") ?? [];
          makers.delete("");
          const shared = [...makers].sort(([x], [y]) => x.localeCompare(y));
          return `<details class="mdl-group"${open}><summary class="mdl-prov">${providerLogo(g[0].providerName, 24)}<span>${escapeHtml(g[0].providerName)}</span><em>${g.length} models</em></summary>${own.length ? cardsGrid(own) : ""}${shared.length ? `<p class="mdl-shared">Models from other makers, served by ${escapeHtml(g[0].providerName)}</p>${shared.map(([name, items]) => `<details class="mdl-maker"${open}><summary><span>${escapeHtml(name)}</span><em>${items.length}</em></summary>${cardsGrid(items)}</details>`).join("")}` : ""}</details>`;
        }).join("") : `<p class="pd-empty">No model matches this search.</p>`;
      };
      redraw = draw;
      for (const id of ["#model-search", "#mdl-provider", "#mdl-kind"]) section.querySelector(id).addEventListener("input", draw);
      section.querySelector("#model-search").value = new URLSearchParams(location.search).get("q") ?? "";
      draw();
    }
    section.querySelector("#model-policy-form").addEventListener("submit", saveModelPolicy);
    section.querySelector("#platform-model-policy-form")?.addEventListener("submit", savePlatformModelPolicy);
  } catch (error) { if (section.isConnected) section.insertAdjacentHTML("beforeend", `<p class="error-state">${escapeHtml(error.message)}</p>`); }
}

// Listing only: the platform never calls a paid model from here.
const PAID_PLATFORMS = [
  ["OpenAI (ChatGPT, Codex)", "https://platform.openai.com/"],
  ["Anthropic (Claude)", "https://console.anthropic.com/"],
  ["xAI (Grok)", "https://console.x.ai/"],
  ["DeepSeek", "https://platform.deepseek.com/"],
];

// Third parties that serve other makers' models through one key.
const GATEWAYS = [
  ["OpenRouter", "https://openrouter.ai/keys"],
  ["Hugging Face Inference Providers", "https://huggingface.co/settings/tokens"],
  ["Vercel AI Gateway", "https://vercel.com/ai-gateway"],
  ["AIHubMix", "https://aihubmix.com/"],
  ["Kilo Gateway", "https://kilo.ai/"],
  ["AI/ML API", "https://aimlapi.com/"],
];

function gatewaySection(connected) {
  const on = new Set(connected.map((p) => p.displayName.toLowerCase()));
  return `<section class="panel"><h2>Third-party gateways</h2><p class="st-note">One key gives access to models made by other companies. Free and paid models stay separated by the price the gateway publishes.</p><ul class="st-list">${GATEWAYS.map(([name, url]) => `<li class="used-row">${providerLogo(name, 28)}<div><strong>${escapeHtml(name)}</strong><small>${on.has(name.toLowerCase()) ? "Connected" : "Not connected"}</small></div><a class="text-button" href="${url}" target="_blank" rel="noopener noreferrer">Get an API key ↗</a></li>`).join("")}</ul></section>`;
}

function modelGroups(models) {
  const groups = new Map();
  for (const m of models) { if (!groups.has(m.providerName)) groups.set(m.providerName, []); groups.get(m.providerName).push(m); }
  return models.length ? [...groups].map(([name, items]) => `<details class="mdl-group"><summary class="mdl-prov">${providerLogo(name, 24)}<span>${escapeHtml(name)}</span><em>${items.length} models</em></summary><ul class="st-list">${items.map((m) => `<li><strong>${escapeHtml(m.displayName || m.modelId)}</strong><small>${escapeHtml(m.modelId)}</small></li>`).join("")}</ul></details>`).join("") : `<p class="st-note">None found.</p>`;
}

function paidSection(models) {
  return `<section class="panel"><h2>Paid platforms</h2><p class="st-note">These need a paid API key or credit from the company. A ChatGPT or Claude subscription is not an API key. Paid models are called only after you turn them on in <a href="/paid">Paid providers</a>, and only when a request asks for them.</p><ul class="st-list">${PAID_PLATFORMS.map(([name, url]) => `<li class="used-row">${providerLogo(name.split(" (")[0], 28)}<div><strong>${escapeHtml(name)}</strong></div><a class="text-button" href="${url}" target="_blank" rel="noopener noreferrer">Get an API key ↗</a></li>`).join("")}</ul></section>
    <section class="panel"><h2>Paid models at your connected providers</h2>${modelGroups(models)}</section>`;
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

// Each connected provider is one dropdown; inside it free models (the ones in use first) and paid models are kept apart.
function byProviderSection(connected, free, paid, unknown) {
  if (!connected.length) return `<section class="panel"><p class="pd-empty">No provider is connected yet.</p><a class="primary-button" href="/providers">Open providers</a></section>`;
  const row = (m, tier) => `<li class="mdl-row"><strong>${escapeHtml(m.displayName || m.modelId)}</strong><small>${escapeHtml(m.modelId)}</small><span class="pv-tier ${tier}">${tier === "free" ? "Free" : tier === "paid" ? "Paid" : "Price not confirmed"}</span><span class="pv-status ${m.enabled ? "ok" : "off"}"><i></i>${m.enabled ? "In use" : "Not in use"}</span></li>`;
  const group = (title, items, tier) => items.length ? `<details class="pd-dropdown" ${tier === "free" ? "open" : ""}><summary>${escapeHtml(title)} <b>${items.length}</b></summary><ul class="mdl-rows">${[...items].sort((a, b) => Number(Boolean(b.enabled)) - Number(Boolean(a.enabled))).map((m) => row(m, tier)).join("")}</ul></details>` : "";
  return `<div class="mdl-prov">${connected.map((p) => {
    const f = free.filter((m) => m.providerName === p.displayName), pd = paid.filter((m) => m.providerName === p.displayName), u = unknown.filter((m) => m.providerName === p.displayName);
    const inUse = [...f, ...pd, ...u].filter((m) => m.enabled).length;
    return `<details class="panel mdl-provider"><summary>${providerLogo(p.displayName, 28)}<strong>${escapeHtml(p.displayName)}</strong><span class="pv-tier free">${f.length} free</span><span class="pv-tier paid">${pd.length} paid</span><span class="pv-status ${inUse ? "ok" : "off"}"><i></i>${inUse} in use</span></summary>
      ${group("Free models", f, "free")}${group("Paid models", pd, "paid")}${group("Price not confirmed", u, "unknown")}${f.length + pd.length + u.length ? "" : `<p class="pd-empty">No models listed for this provider.</p>`}</details>`;
  }).join("")}</div>`;
}
