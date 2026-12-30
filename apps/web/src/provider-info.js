// Everything the platform knows about one provider, gathered from its catalog data, for the provider's own page.
// Only facts that are in the data are shown. Nothing is guessed.
import { findInCatalog } from "./provider-catalog.js";
import { freeTier } from "./approved-free-list.js";
import { ALL_PAID, paidKey } from "./pages/paid.js";

export const SAME = { google: "google-ai-studio", xai: "xai-grok", mistral: "mistral", deepseek: "deepseek", together: "together", openrouter: "openrouter" };
export const KIND_TEXT = { chat: "Chat and text", code: "Coding", image: "Images", video: "Video", audio: "Audio", edit: "Editing and montage", "3d": "3D" };

/** key is a provider page key: a free catalog key, "<paid key>-paid" or "paid-<paid key>". */
export function providerInfo(key) {
  const free = findInCatalog(key);
  const paidOnly = ALL_PAID().find((p) => `paid-${p.key}` === key || `${p.key}-paid` === key);
  const paidMate = free ? ALL_PAID().find((p) => SAME[p.key] === free.key) : paidOnly && SAME[paidOnly.key] ? findInCatalog(SAME[paidOnly.key]) : null;
  const paid = paidOnly ?? (free ? ALL_PAID().find((p) => SAME[p.key] === free.key) : null);
  if (!free && !paid) return null;
  const tier = free ? freeTier(free.name, free.key) : null;
  const kinds = [...new Set([...(free ? ["chat"] : []), ...(paid ? paid.kinds.split(",") : [])])];
  return {
    name: (free ?? paid).name.replace(/\s*\(.*\)/, ""), free, paid, tier,
    kinds: kinds.map((k) => KIND_TEXT[k] ?? k),
    freeKey: free?.key ?? paidMate?.key ?? null,
    paidPage: paid ? (paid.linkOnly ? `/providers/paid-${paid.key}` : `/providers/${paidKey(paid.key)}`) : null,
    freePage: free ? `/providers/${free.key}` : paidMate ? `/providers/${paidMate.key}` : null,
  };
}

export function aboutHtml(info, esc) {
  const f = info.free, ft = f?.freeTier, rows = [];
  const add = (k, v) => v && v !== "undefined" && rows.push(`<dt>${esc(k)}</dt><dd>${v}</dd>`);
  const tierText = info.tier ? (info.tier.tier === "ongoing" ? "Free, with no end date. Limits apply." : "A free trial or free credit, then paid.") : "";
  add("Pricing", info.free && info.paid ? "Free keys and paid keys. Each is a separate connection." : info.free ? (tierText || "Price not confirmed") : "Paid. You pay your own account with the provider.");
  add("Creates", esc(info.kinds.join(", ")));
  add("Company", f?.company ? esc(f.company) : "");
  add("Country", f?.country ? esc(f.country) : "");
  add("Category", f?.category ? esc(f.category) : "");
  add("Free tier", ft ? esc(ft.summary) : "");
  add("Free tier conditions", ft?.conditions ? esc(ft.conditions) : "");
  add("Free tier checked", ft?.verifiedAt ? esc(ft.verifiedAt) : "");
  add("API address", `<code>${esc(f?.baseUrl ?? info.paid?.baseUrl ?? "")}</code>`.replace("<code></code>", ""));
  const links = [f?.documentationUrl && ["Documentation", f.documentationUrl], ft?.sourceUrl && ["Free tier source", ft.sourceUrl], info.paid?.url && ["API keys and pricing", info.paid.url]].filter(Boolean);
  add("Links", links.map(([l, u]) => `<a class="pv-docs" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(l)}</a>`).join(" · "));
  const lead = f ? esc(f.description) : esc(info.paid.note);
  return `<section class="panel pd-about"><h3>About ${esc(info.name)}</h3><p>${lead}</p><dl class="st-kv">${rows.join("")}</dl>
    <p class="st-note">${info.paid?.linkOnly ? "RawaQ does not route requests to this provider yet. Use its own site to get an API key." : "Free requests use only free models. Paid models are a separate tier and run only after you allow spending, set a monthly limit and enter the price."}</p>
    ${info.freePage && info.paidPage ? `<p><a class="text-button" href="${info.freePage}">Free key page</a> <a class="text-button" href="${info.paidPage}">Paid key page</a></p>` : ""}</section>`;
}
