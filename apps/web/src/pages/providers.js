// Providers: every provider of the platform on one page (free, paid, free-then-paid, on this computer, installed tools),
// with filters. Models of a connected provider are sorted into free and paid on the Models page.
import { catalog, findInCatalog } from "../provider-catalog.js";
import { freeTier } from "../approved-free-list.js";
import { providerPresets } from "../provider-presets.js";
import { isConnected } from "../provider-connect-flow.js";
import { providerLogo } from "../logo-chip.js";
import { icon } from "../icons.js";
import { ALL_PAID, paidKey } from "./paid.js";
import { renderLocal } from "./local-models.js";
import { S, apiRequest, content, escapeHtml, navigate, openAuth, renderSection, showToast, t } from "../core.js";

// A paid key and a free key of the same company are one provider with both ways of paying.
const SAME = { google: "google-ai-studio", xai: "xai-grok", mistral: "mistral", deepseek: "deepseek", together: "together", openrouter: "openrouter" };
const TIERS = [["all", "All providers"], ["free", "Free"], ["paid", "Paid"], ["both", "Free, then paid"]];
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
  // One button per card: the provider's own page has the key form, the models and the plan.
  const target = e.freeKey ? `/providers/${escapeHtml(e.freeKey)}` : e.paid ? (e.paid.linkOnly ? `/providers/paid-${escapeHtml(e.paid.key)}` : `/providers/${escapeHtml(paidKey(e.paid.key))}`) : "";
  const label = e.paid?.linkOnly && !e.freeKey ? "Details" : connected ? "Manage" : "Connect";
  const action = `<a class="pvc-go" href="${target}" aria-label="${label} ${escapeHtml(e.name)}">${label}${icon("chevron-right", 16)}</a>`;
  const state = connected ? "Connected" : target ? "Not connected" : "Not routed yet";
  return `<article class="pv-card pvc${connected ? " is-on" : ""}" data-name="${escapeHtml(e.name.toLowerCase())}" data-tier="${e.tier}" data-kinds="${e.kinds.join(" ")}" data-where="${e.where}">
    <header><span class="pvc-logo">${providerLogo(e.name, 40)}<i class="pvc-dot ${connected ? "ok" : "off"}" title="${state}"></i></span><div><strong>${escapeHtml(e.name)}</strong><span class="pvc-state ${connected ? "ok" : ""}">${state}</span></div></header>
    <p>${escapeHtml(e.note)}</p>
    <footer><span class="pv-tier ${e.tier}"><i></i>${TIER_TEXT[e.tier]}</span>${action}</footer></article>`;
}

const select = (id, label, options, ic) => `<label class="pvf"><span>${icon(ic, 16)}${escapeHtml(label)}</span><select id="pvf-${id}">${options.map(([v, l]) => `<option value="${v}">${escapeHtml(l)}</option>`).join("")}</select></label>`;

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
  section.innerHTML = `<form class="pv-filterbar" id="pv-filter">${select("tier", "Free or paid", TIERS, "layers")}${select("kind", "What it creates", KINDS, "sparkles")}${select("where", "Where it runs", PLACES, "cloud")}
      <label class="pvf pvf-search"><span>${icon("search", 16)}Search</span><input class="pv-search" type="search" placeholder="Provider name" aria-label="Search providers"/></label>
      <div class="pvf-actions"><button type="submit" class="ico-btn" title="Apply filter" aria-label="Apply filter">${icon("check", 22)}</button><button type="button" class="ico-btn" id="pvf-reset" title="Reset filter" aria-label="Reset filter">${icon("rotate-ccw", 20)}</button></div></form>
    <div class="pv-grid" id="pv-grid">${ordered.map((e) => card(e, byKey)).join("")}</div><p class="pd-empty hidden" id="pv-none">No provider matches this filter.</p>
    <section class="panel hidden" id="pv-local"></section>`;
  const state = { tier: "all", kind: "all", where: "all", q: "" };
  const local = section.querySelector("#pv-local");
  void renderLocal(local);
  const apply = () => {
    let shown = 0;
    section.querySelectorAll(".pv-card").forEach((c) => {
      const ok = (state.tier === "all" || c.dataset.tier === state.tier) && (state.kind === "all" || c.dataset.kinds.split(" ").includes(state.kind))
        && (state.where === "all" || c.dataset.where === state.where) && (!state.q || c.dataset.name.includes(state.q));
      c.hidden = !ok; if (ok) shown += 1;
    });
    const localOn = state.where === "local" && state.tier !== "paid";
    local.classList.toggle("hidden", !localOn);
    section.querySelector("#pv-none").classList.toggle("hidden", shown > 0 || localOn);
  };
  section.querySelector("#pv-filter").addEventListener("submit", (event) => {
    event.preventDefault();
    state.tier = section.querySelector("#pvf-tier").value; state.kind = section.querySelector("#pvf-kind").value; state.where = section.querySelector("#pvf-where").value;
    state.q = section.querySelector(".pv-search").value.trim().toLowerCase(); apply();
  });
  section.querySelector("#pvf-reset").addEventListener("click", () => { section.querySelector("#pv-filter").reset(); Object.assign(state, { tier: "all", kind: "all", where: "all", q: "" }); apply(); });
  apply();
}

export async function finishProviderConnect() { /* account sign-in connections were removed; keys only */ }
export { renderProviders as render, navigate };
