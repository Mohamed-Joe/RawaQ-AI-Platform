// Providers: every provider of the platform on one page (free, paid, free-then-paid, on this computer, installed tools),
// with filters. Models of a connected provider are sorted into free and paid on the Models page.
import { catalog, findInCatalog } from "../provider-catalog.js";
import { freeTier } from "../approved-free-list.js";
import { providerPresets } from "../provider-presets.js";
import { isConnected } from "../provider-connect-flow.js";
import { providerLogo } from "../logo-chip.js";
import { ALL_PAID, PAID_PROVIDERS, connectPaidProvider, paidKey, renderMedia } from "./paid.js";
import { renderLocal } from "./local-models.js";
import { renderPaidPanel } from "../paid-panel.js";
import { S, apiRequest, content, escapeHtml, navigate, openAuth, renderSection, showToast, t } from "../core.js";

// A paid key and a free key of the same company are one provider with both ways of paying.
const SAME = { google: "google-ai-studio", xai: "xai-grok", mistral: "mistral", deepseek: "deepseek", together: "together", openrouter: "openrouter" };
const TIERS = [["all", "All"], ["free", "Free"], ["paid", "Paid"], ["both", "Free, then paid"]];
const KINDS = [["all", "All types"], ["chat", "Chat and text"], ["code", "Coding"], ["docs", "Reports and files"], ["image", "Images"], ["video", "Video"], ["audio", "Audio"], ["edit", "Editing"], ["3d", "3D"]];
const PLACES = [["all", "Everywhere"], ["cloud", "Cloud"], ["local", "On this computer"], ["tool", "Installed tools"]];
const TIER_TEXT = { free: "Free", paid: "Paid", both: "Free, then paid" };

// Providers known for code models and for long reports and files. This is a short list kept by hand; the models a key really unlocks are shown on its own page.
const CODE = new Set(["anthropic", "openai", "google", "mistral", "deepseek", "xai", "together", "openrouter", "fireworks", "nvidia", "groq", "cerebras", "tool-opencode"]);
const DOCS = new Set(["anthropic", "openai", "google", "mistral", "deepseek", "xai"]);
const extra = (id) => { const k = id.replace(/^(paid-|own-)/, "").replace(/-ai-studio$|-grok$|-nim$|-ai$/, "").replace(/^google$/, "google"); return [...(CODE.has(k) ? ["code"] : []), ...(DOCS.has(k) ? ["docs"] : [])]; };

function entries(saved) {
  const byKey = new Map(saved.map((p) => [p.key, p]));
  const list = new Map();
  for (const p of catalog()) {
    const tier = freeTier(p.name, p.key)?.tier === "ongoing" ? "free" : "both";
    list.set(p.key, { id: p.key, name: p.name, tier, kinds: ["chat", ...(p.category === "Coding Agent Gateways" ? ["code"] : [])], where: "cloud", note: p.description, freeKey: p.key, docs: p.documentationUrl });
  }
  for (const p of ALL_PAID()) {
    const free = list.get(SAME[p.key]);
    const kinds = p.kinds.split(",");
    if (free) { free.tier = "both"; free.paid = p; free.kinds = [...new Set([...free.kinds, ...kinds])]; continue; }
    list.set(`paid-${p.key}`, { id: `paid-${p.key}`, name: p.name.replace(/\s*\(.*\)/, ""), tier: "paid", kinds, where: "cloud", note: p.note, paid: p, docs: p.url });
  }
  for (const p of saved) {
    if ([...list.values()].some((e) => e.freeKey === p.key || (e.paid && paidKey(e.paid.key) === p.key)) || p.providerType?.startsWith("LOCAL_")) continue;
    const tool = p.providerType === "TOOL_CLI";
    list.set(`own-${p.key}`, { id: `own-${p.key}`, name: (p.displayName || p.key).replace(/ — paid$/, ""), tier: tool ? "both" : p.billingMode === "PAY_PER_TOKEN" ? "paid" : p.billingMode === "FREE" ? "free" : "both",
      kinds: tool ? ["chat", "code"] : ["chat"], where: tool ? "tool" : "cloud", note: tool ? "An installed tool whose models are listed here. Free and paid models are told apart on the Models page." : "A provider you added yourself.", freeKey: p.key });
  }
  for (const e of list.values()) e.kinds = [...new Set([...e.kinds, ...extra(e.freeKey ?? e.paid?.key ?? e.id)])];
  return { items: [...list.values()], byKey };
}

function card(e, byKey) {
  const free = e.freeKey ? byKey.get(e.freeKey) : null, paid = e.paid && !e.paid.linkOnly ? byKey.get(paidKey(e.paid.key)) : null;
  const connected = isConnected(free) || Boolean(paid);
  const actions = [];
  if (e.freeKey) actions.push(`<a class="primary-button pv-open" href="/providers/${escapeHtml(e.freeKey)}">${isConnected(free) ? "Manage" : e.tier === "free" ? "Connect" : "Connect free key"}</a>`);
  const paidForm = e.paid ? (e.paid.linkOnly
    ? `<a class="pv-docs" href="${escapeHtml(e.paid.url)}" target="_blank" rel="noopener noreferrer">Register or get an API key</a>`
    : `<details class="pv-paid"><summary>${paid ? "Replace the paid key" : "Add a paid key"}</summary><form data-key="${escapeHtml(e.paid.key)}">
        <input type="password" name="apiKey" autocomplete="off" placeholder="API key" aria-label="Paid API key for ${escapeHtml(e.name)}" required/>
        <button class="primary-button" type="submit">${paid ? "Replace key" : "Connect"}</button><p class="pd-msg" role="status"></p></form>
        <a class="pv-docs" href="${escapeHtml(e.paid.url)}" target="_blank" rel="noopener noreferrer">Get an API key</a>${paid ? `<a class="text-button" href="/providers/${escapeHtml(paidKey(e.paid.key))}">Plan and usage</a>` : ""}</details>`) : "";
  const docs = e.docs && !e.paid?.linkOnly && !paidForm.includes(e.docs) ? `<a class="pv-docs" href="${escapeHtml(e.docs)}" target="_blank" rel="noopener noreferrer">Documentation</a>` : "";
  return `<article class="pv-card" data-name="${escapeHtml(e.name.toLowerCase())}" data-tier="${e.tier}" data-kinds="${e.kinds.join(" ")}" data-where="${e.where}">
    <header>${providerLogo(e.name, 28)}<div><strong>${escapeHtml(e.name)}</strong>
    <span class="pv-badges"><span class="pv-tier ${e.tier}">${TIER_TEXT[e.tier]}</span>${e.where !== "cloud" ? `<span class="pv-tier where">${e.where === "tool" ? "Installed tool" : "On this computer"}</span>` : ""}
    <span class="pv-status ${connected ? "ok" : "off"}"><i></i>${e.paid?.linkOnly && !e.freeKey ? "Not routed yet" : connected ? "Connected" : "Not connected"}</span></span></div></header>
    <p>${escapeHtml(e.note)}</p>${paidForm}<footer>${docs}${actions.join("")}</footer></article>`;
}

const bar = (id, label, options) => `<div class="paid-filter" role="group" aria-label="${escapeHtml(label)}" data-bar="${id}">${options.map(([v, l], i) => `<button type="button" data-v="${v}" aria-pressed="${i === 0}">${escapeHtml(l)}</button>`).join("")}</div>`;

export async function renderProviders() {
  renderSection("providers", t("providerTitle"), "⌘");
  content.querySelector(".info-panel")?.remove();
  const section = content.querySelector(".section-status");
  if (!S.authState) { section.insertAdjacentHTML("beforeend", `<button class="primary-button" id="providers-sign-in">${escapeHtml(t("signIn"))}</button>`); document.querySelector("#providers-sign-in").addEventListener("click", () => openAuth("login")); return; }
  let saved = [];
  try { saved = (await apiRequest("/api/v1/providers")).items; } catch { /* cards still open */ }
  if (!section.isConnected) return;
  const { items, byKey } = entries(saved);
  const ordered = [...items].sort((a, b) => Number(Boolean(b.freeKey && isConnected(byKey.get(b.freeKey))) || Boolean(b.paid && byKey.has(paidKey(b.paid.key)))) - Number(Boolean(a.freeKey && isConnected(byKey.get(a.freeKey))) || Boolean(a.paid && byKey.has(paidKey(a.paid.key)))));
  section.innerHTML = `<div class="pv-head"><h2 id="pv-count"></h2><input class="pv-search" type="search" placeholder="Search providers" aria-label="Search providers"/></div>
    <div class="pv-filters">${bar("tier", "Free or paid", TIERS)}${bar("kind", "What it creates", KINDS)}${bar("where", "Where it runs", PLACES)}</div>
    <div class="pv-grid" id="pv-grid">${ordered.map((e) => card(e, byKey)).join("")}</div><p class="pd-empty hidden" id="pv-none">No provider matches these filters.</p>
    <section class="panel hidden" id="pv-local"></section>
    <section class="panel"><h2>Paid models: spending and prices</h2><p class="st-note">Paid keys stay off until you allow spending, set a monthly limit and enter the price of each model. Free requests never use them.</p><div id="paid-settings"></div></section>
    <section class="panel"><h2>Image and video models</h2><p class="st-note">Enter the price of one run from the provider's pricing page. Every run is counted against the monthly limit.</p><div id="paid-media"></div></section>`;
  const state = { tier: "all", kind: "all", where: "all", q: "" };
  const local = section.querySelector("#pv-local");
  void renderLocal(local).then(() => apply());
  void renderPaidPanel(section.querySelector("#paid-settings"));
  void renderMedia(section.querySelector("#paid-media"));
  const apply = () => {
    let shown = 0;
    section.querySelectorAll(".pv-card").forEach((c) => {
      const ok = (state.tier === "all" || c.dataset.tier === state.tier) && (state.kind === "all" || c.dataset.kinds.split(" ").includes(state.kind))
        && (state.where === "all" || c.dataset.where === state.where) && (!state.q || c.dataset.name.includes(state.q));
      c.hidden = !ok; if (ok) shown += 1;
    });
    const localOn = state.where === "all" || state.where === "local";
    local.classList.toggle("hidden", !localOn || state.tier === "paid" || !["all", "chat", "code"].includes(state.kind));
    let localShown = 0;
    if (!local.classList.contains("hidden")) local.querySelectorAll(".ig-card").forEach((c) => { const ok = !state.q || c.textContent.toLowerCase().includes(state.q); c.hidden = !ok; if (ok) localShown += 1; });
    shown += localShown;
    section.querySelector("#pv-count").textContent = `${shown} providers`;
    section.querySelector("#pv-none").classList.toggle("hidden", shown > 0 || !local.classList.contains("hidden"));
  };
  section.querySelectorAll("[data-bar]").forEach((barEl) => barEl.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
    state[barEl.dataset.bar] = b.dataset.v; barEl.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); apply();
  })));
  section.querySelector(".pv-search").addEventListener("input", (e) => { state.q = e.target.value.trim().toLowerCase(); apply(); });
  apply();
  section.querySelectorAll("form[data-key]").forEach((form) => form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const preset = PAID_PROVIDERS.find((p) => p.key === form.dataset.key), button = form.querySelector("button"), msg = form.querySelector(".pd-msg");
    button.disabled = true; msg.className = "pd-msg warn";
    try {
      const result = await connectPaidProvider(preset, form.apiKey.value, (step) => { msg.textContent = step; });
      form.reset();
      if (result.ok) { showToast(`${preset.name}: key saved`); await renderProviders(); return; }
      msg.className = "pd-msg bad"; msg.textContent = `The check failed: ${result.error}.`;
    } catch (error) { msg.className = "pd-msg bad"; msg.textContent = error.message; }
    button.disabled = false;
  }));
}

export async function finishProviderConnect() { /* account sign-in connections were removed; keys only */ }
export { renderProviders as render, navigate };
