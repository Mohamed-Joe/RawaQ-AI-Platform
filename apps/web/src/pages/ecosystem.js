import { freeTier, TIER_LABEL } from "../approved-free-list.js";
import { providerAccess, providerAccessByName, providerRole } from "../provider-access.js";
import { providerDirectory } from "../ecosystem-catalog.js";
import { connectorDirectory } from "../ecosystem-catalog.js";
import { integrationDirectory } from "../ecosystem-catalog.js";
import { S, apiRequest, bindRouteButtons, brandMark, content, escapeHtml } from "../core.js";

export async function renderEcosystemDirectory(kind) {
  const config = {
    providers: { title: "Global provider directory", subtitle: "Explore the global AI ecosystem. Directory entries do not imply a configured connection or verified pricing.", items: providerDirectory.filter((e) => !Object.values(e).includes("local")), search: "Search providers, model platforms, and gateways…", filters: ["all", "cloud", "gateway", "media", "community"] },
    connectors: { title: "Connector center", subtitle: "Review connector protocols and adapter availability before connecting external systems.", items: connectorDirectory, search: "Search connector types…", filters: ["all", "API protocol", "Local runtime", "Provider SDK", "Tool protocol", "Events", "Identity", "Observability", "Storage", "Developer tools", "Data"] },
    integrations: { title: "Integration directory", subtitle: "Discover services commonly used alongside the platform. Directory status is not a claim of a working integration.", items: integrationDirectory, search: "Search integrations…", filters: ["all", "Developer workflow", "Collaboration", "Project management", "Knowledge", "Storage", "Data", "Observability", "Automation", "AI tools", "Local AI"] }
  }[kind];
  if (!config) return;
  content.innerHTML = '<section class="page-heading ecosystem-page-heading"><div><div class="eyebrow">ECOSYSTEM</div><h1>' + escapeHtml(config.title) + '</h1><p class="lead">' + escapeHtml(config.subtitle) + '</p></div><span class="ecosystem-total">' + config.items.length + ' entries</span></section><section class="ecosystem-toolbar"><label class="ecosystem-search"><span>⌕</span><input id="ecosystem-search" type="search" placeholder="' + escapeHtml(config.search) + '" autocomplete="off"/></label><label class="ecosystem-filter-label"><span>Category</span><select id="ecosystem-filter">' + config.filters.map((value) => '<option value="' + escapeHtml(value) + '">' + escapeHtml(value === "all" ? "All categories" : value) + '</option>').join("") + '</select></label></section><section class="ecosystem-grid" id="ecosystem-grid" aria-live="polite"></section><p class="ecosystem-disclaimer">Status labels describe catalog or adapter availability only. Provider pricing, model access, credentials, regional availability, and successful health checks must be verified independently.</p>';
  const grid = content.querySelector("#ecosystem-grid");
  let liveProviders = [];
  if (kind === "providers" && S.authState) { try { const live = await apiRequest("/api/v1/providers"); liveProviders = Array.isArray(live.items) ? live.items : []; } catch { /* directory remains available when the API is offline */ } }
  const search = content.querySelector("#ecosystem-search");
  const filter = content.querySelector("#ecosystem-filter");
  const renderItems = () => {
    const term = search.value.trim().toLowerCase();
    const category = filter.value;
    const items = config.items.filter((item) => (category === "all" || item.category === category) && [item.name, item.brand, item.description, item.category].filter(Boolean).join(" ").toLowerCase().includes(term));
    grid.innerHTML = items.length ? items.map((item) => {
      const categoryClass = String(item.category || "other").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      const mark = kind === "providers" ? brandMark(item.name) : '<span class="ecosystem-mark category-' + escapeHtml(categoryClass) + ' category-' + escapeHtml(item.status === "AVAILABLE" ? "available" : item.status === "PARTIAL" ? "partial" : "other") + '">' + escapeHtml(item.mark) + '</span>';
      const normalizedName = String(item.name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
      const configured = kind === "providers" ? liveProviders.find((provider) => [provider.displayName, provider.key].some((value) => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "") === normalizedName)) : null;
      const status = configured ? (configured.lastSuccessfulTest ? "Last health check passed" : configured.enabled ? "Saved · enabled" : "Saved · disabled") : item.status === "AVAILABLE" ? "Available adapter" : item.status === "PARTIAL" ? "Partial coverage" : "Directory listing";
      const statusClass = configured || item.status === "AVAILABLE" ? "is-available" : item.status === "PARTIAL" ? "is-partial" : "";
      const access = kind === "providers" ? providerAccess(providerAccessByName(item.name)) : null;
      const accessBadge = access ? '<span class="access-badge role">' + escapeHtml(providerRole(item.name)) + '</span><span class="access-badge access-' + access.method + '">' + escapeHtml(access.label) + "</span>" : "";
      const approved = kind === "providers" ? freeTier(item.name) : null;
      const freeBadge = approved ? '<span class="access-badge access-' + (approved.tier === 'ongoing' ? 'local' : 'key') + '">' + escapeHtml(TIER_LABEL[approved.tier]) + '</span>' : '';
      const commercialState = kind === "providers" ? (configured ? "Pricing: " + (configured.billingMode || "UNKNOWN") + " · Free tier: " + (configured.freeTierStatus || "UNKNOWN") : "Pricing: UNKNOWN · Verification: NOT CONNECTED") : "";
      const verificationState = kind === "providers" && configured ? (configured.lastSuccessfulTest ? "Health check passed" : "Connection not verified") : "";
      return '<article class="panel ecosystem-card">' + mark + '<div class="ecosystem-card-copy"><div class="ecosystem-card-top"><h2>' + escapeHtml(item.name) + '</h2><span class="ecosystem-status ' + statusClass + '">' + status + '</span>' + accessBadge + freeBadge + '</div><p>' + escapeHtml(item.description || item.category) + '</p><small>' + escapeHtml(item.category || "Provider") + '</small>' + (commercialState ? '<div class="ecosystem-commercial-state">' + escapeHtml(commercialState) + (verificationState ? '<span> · ' + escapeHtml(verificationState) + '</span>' : '') + '</div>' : '') + '</div>' + (kind === "providers" ? '<button class="ecosystem-action" data-route="providers" aria-label="Open provider connections">↗</button>' : '') + '</article>';
    }).join("") : '<div class="panel ecosystem-empty"><h2>No matches</h2><p>Try another search term or category.</p></div>';
    bindRouteButtons();
  };
  renderItems();
  search.addEventListener("input", renderItems);
  filter.addEventListener("change", renderItems);
}
