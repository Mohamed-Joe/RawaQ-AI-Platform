import { LANGUAGES, currentLanguage, setLanguage } from "./i18n.js";
// Static parts of the page frame: sidebar icons, header buttons and the profile circle.
import { icon } from "./icons.js";

const PAGE_ICONS = {
  dashboard: "house", projects: "folder-kanban", agents: "bot", "provider-directory": "library", models: "cpu", providers: "plug-zap", "third-party": "blocks",
  connectors: "cable", integrations: "blocks", mcp: "cable", routing: "route", executions: "play", devices: "laptop", workspaces: "folder-open",
  workflows: "workflow", monitoring: "activity", users: "users", roles: "shield-check", sessions: "history", settings: "settings",
};
export function pageIcon(page, size = 18) { return icon(PAGE_ICONS[page] ?? "sparkles", size); }


// Small flag drawings (30x20); emoji flags are missing on many computers.
const flag = (body) => `<svg viewBox="0 0 30 20" width="24" height="16" aria-hidden="true">${body}</svg>`;
const rect = (x, y, w, h, c) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}"/>`;
const dot = (x, y, r, c) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;
const bands = (a, b, c) => rect(0, 0, 30, 6.7, a) + rect(0, 6.7, 30, 6.6, b) + rect(0, 13.3, 30, 6.7, c);
const star = (x, y, r, c) => `<polygon fill="${c}" points="${[0, 1, 2, 3, 4].map((i) => { const a = -Math.PI / 2 + (i * 4 * Math.PI) / 5; return `${x + r * Math.cos(a)},${y + r * Math.sin(a)}`; }).join(" ")}"/>`;
const FLAGS = [
  rect(0, 0, 30, 20, "#1f3a8a") + '<path d="M0 0l30 20M30 0L0 20" stroke="#fff" stroke-width="4"/><path d="M0 0l30 20M30 0L0 20" stroke="#c8102e" stroke-width="1.6"/><path d="M15 0v20M0 10h30" stroke="#fff" stroke-width="6"/><path d="M15 0v20M0 10h30" stroke="#c8102e" stroke-width="3.6"/>',
  rect(0, 0, 30, 20, "#de2910") + star(6, 6, 4, "#ffde00") + star(12, 2.5, 1.3, "#ffde00") + star(14, 5.5, 1.3, "#ffde00") + star(14, 9, 1.3, "#ffde00") + star(12, 12, 1.3, "#ffde00"),
  bands("#ff9933", "#fff", "#138808") + '<circle cx="15" cy="10" r="2.6" fill="none" stroke="#000080" stroke-width=".8"/>' + dot(15, 10, 0.6, "#000080"),
  rect(0, 0, 30, 20, "#aa151b") + rect(0, 5, 30, 10, "#f1bf00") + rect(6, 8, 3, 4, "#aa151b"),
  rect(0, 0, 10, 20, "#0055a4") + rect(10, 0, 10, 20, "#fff") + rect(20, 0, 10, 20, "#ef4135"),
  bands("#ce1126", "#fff", "#000") + dot(15, 10, 2.2, "#c09300"),
  rect(0, 0, 30, 20, "#006a4e") + dot(13.5, 10, 5.5, "#f42a41"),
  rect(0, 0, 12, 20, "#006600") + rect(12, 0, 18, 20, "#f00") + dot(12, 10, 3.6, "#ffcc00") + dot(12, 10, 2, "#fff"),
  bands("#fff", "#0039a6", "#d52b1e"),
  rect(0, 0, 30, 20, "#01411c") + rect(0, 0, 7.5, 20, "#fff") + dot(18, 10, 5.5, "#fff") + dot(19.6, 8.8, 4.8, "#01411c") + star(22, 6.5, 2, "#fff"),
  bands("#000", "#d00", "#ffce00"),
  rect(0, 0, 30, 20, "#fff") + dot(15, 10, 6, "#bc002d"),
];

function setupLanguageMenu() {
  const button = document.querySelector("#lang-toggle"), pop = document.querySelector("#lang-pop");
  if (!button || !pop) return;
  const paint = () => { pop.innerHTML = LANGUAGES.map(([code, name, dir], i) => `<button type="button" role="menuitemradio" data-no-i18n data-lang="${code}" aria-checked="${code === currentLanguage()}"><span class="lang-name">${flag(FLAGS[i])}<span dir="${dir}">${name}</span></span><small>${code === currentLanguage() ? "✓" : ""}</small></button>`).join(""); };
  // The button always shows the flag and code of the language in use.
  const mark = () => {
    const i = Math.max(0, LANGUAGES.findIndex(([c]) => c === currentLanguage())), [code, name] = LANGUAGES[i];
    button.innerHTML = `${flag(FLAGS[i])}<span class="lang-code" data-no-i18n>${code.toUpperCase()}</span>`;
    button.setAttribute("aria-label", name); button.setAttribute("title", name); button.dataset.lang = code;
  };
  paint(); mark();
  document.addEventListener("rawaq-language", () => { paint(); mark(); });
  pop.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-lang]"); if (!b) return;
    await setLanguage(b.dataset.lang); paint(); mark(); set(false);
    const name = LANGUAGES.find(([c]) => c === b.dataset.lang)?.[1] ?? b.dataset.lang;
    import("./core.js").then((m) => m.showToast(`✓ ${name}`));
  });
  const set = (open) => { pop.classList.toggle("hidden", !open); button.setAttribute("aria-expanded", String(open)); };
  button.addEventListener("click", (e) => { e.stopImmediatePropagation(); set(pop.classList.contains("hidden")); });
  document.addEventListener("click", (e) => { if (!e.target.closest?.(".lang-menu")) set(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") set(false); });
}

// One sentence per page: what it does and why to open it.
const PURPOSE = {
  "third-party": "Other AI platforms and tools used next to RawaQ, with links to their official sites.",
  dashboard: "See what exists in your platform right now: your projects, agents, connected providers and runs.",
  projects: "Create the projects your agents work on, and open one to manage its tasks and files.",
  agents: "Create agents and set what each one does. Open this to prepare who will work on a project.",
  models: "Every free model your connected keys can use, grouped by provider, with its usage against the free limit.",
  providers: "Paste a provider API key here to connect it. Its free models then appear under Models.",
  mcp: "The Model Context Protocol lets a model use tools that an outside server offers.",
  integrations: "Link outside services such as GitHub or GitLab to the platform with your own account.",
  routing: "Choose how the platform picks a model for each request.",
  executions: "Follow the runs your agents started and check their results.",
  devices: "Pair another computer with the platform, or revoke one you no longer use.",
  workflows: "Chain a project's steps with approvals, then start and resume runs.",
  monitoring: "Check that the platform services are healthy and look at recent activity.",
  users: "Add people who can sign in, and reset or disable their accounts.",
  roles: "Decide what each role is allowed to do.",
  sessions: "See where your account is signed in, and end any session.",
  settings: "Change appearance, your account and platform preferences.",
  profile: "Your account details and display name.",
};
export function setPurpose(page) {
  const heading = document.querySelector("#page-content .page-heading");
  if (!heading || !PURPOSE[page]) return;
  let lead = heading.querySelector(".lead");
  if (!lead) { lead = document.createElement("p"); lead.className = "lead"; (heading.querySelector("h1")?.parentElement ?? heading).append(lead); }
  lead.textContent = PURPOSE[page];
}

export function setupChrome() {
  setupLanguageMenu();
  let index = 0;
  document.querySelectorAll("a[data-page]").forEach((link) => {
    const mark = link.querySelector(".nav-icon");
    if (!mark) return;
    mark.innerHTML = pageIcon(link.dataset.page, 18);
    mark.classList.add(`ic-${(index++ % 6) + 1}`);
  });
  const menu = document.querySelector("#menu-toggle");
  if (menu) menu.innerHTML = icon("menu", 20);
}

// ---- Header search, back arrow and Help link ----
import { catalog } from "./provider-catalog.js";
import { SITE_URL } from "./site-link.js";
import { pages, pageMeta, t, navigate, showToast, signOut, S, apiRequest, escapeHtml } from "./core.js";

export function setupHeaderSearch() {
  const input = document.querySelector("#global-search");
  const box = document.querySelector("#global-results");
  const toggle = document.querySelector("#search-toggle");
  const panel = document.querySelector("#gs-panel");
  if (!input || !box || !toggle || !panel) return;
  toggle.innerHTML = icon("search", 18);
  const hidden = new Set(["profile", "provider-directory", "connectors", "workspaces"]);
  let records = [], loadedAt = 0;
  // Real records from the API, read when the search is opened.
  const load = async () => {
    if (!S.authState || Date.now() - loadedAt < 30_000) return;
    loadedAt = Date.now();
    const read = async (path) => { try { return (await apiRequest(path)).items ?? []; } catch { return []; } };
    const [projects, providers] = await Promise.all([read("/api/v1/projects"), read("/api/v1/providers")]);
    const models = (await Promise.all(providers.filter((p) => p.lastSuccessfulTest && !p.lastErrorCode).map(async (p) =>
      (await read(`/api/v1/providers/${encodeURIComponent(p.id)}/models`))
        .filter((m) => ["VERIFIED_FREE", "VERIFIED_LIMITED"].includes(m.freeTierStatus) || ["FREE", "FREE_LIMITED"].includes(m.billingMode))
        .map((m) => ({ label: m.displayName || m.modelId, more: `${m.modelId} ${p.displayName}`, hint: `Model · ${p.displayName}`, href: `/models?q=${encodeURIComponent(m.modelId)}` }))))).flat();
    records = [...projects.map((p) => ({ label: p.name, hint: "Project", href: "/projects" })), ...models];
    if (input.value) draw();
  };
  const entries = () => [
    ...pages.filter((p) => !hidden.has(p)).map((p) => ({ label: t(pageMeta[p][0]), hint: "Page", href: `/${p}` })),
    ...catalog().map((p) => ({ label: p.name, hint: "Provider", href: `/providers/${p.key}` })),
    ...records,
  ];
  const closeResults = () => { box.classList.add("hidden"); };
  const closeAll = () => { closeResults(); panel.classList.add("hidden"); toggle.setAttribute("aria-expanded", "false"); input.value = ""; };
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    if (!q) { closeResults(); return; }
    const hits = entries().filter((e) => `${e.label} ${e.more ?? ""}`.toLowerCase().includes(q)).slice(0, 12);
    box.innerHTML = hits.length ? hits.map((h) => `<a href="${h.href}" role="option"><span>${escapeHtml(h.label)}</span><small>${escapeHtml(h.hint)}</small></a>`).join("") : `<p>No results</p>`;
    box.classList.remove("hidden");
  };
  toggle.addEventListener("click", () => {
    const open = panel.classList.toggle("hidden") === false;
    toggle.setAttribute("aria-expanded", String(open));
    if (open) { input.focus(); void load(); } else closeAll();
  });
  document.querySelector("#search-close")?.addEventListener("click", (e) => { e.stopPropagation(); closeAll(); toggle.focus(); });
  input.addEventListener("input", draw);
  input.addEventListener("keydown", (e) => { if (e.key === "Escape") closeAll(); if (e.key === "Enter") box.querySelector("a")?.click(); });
  box.addEventListener("click", (e) => { const link = e.target.closest("a"); if (link) { e.preventDefault(); navigate(link.getAttribute("href")); } closeAll(); });
  document.addEventListener("click", (e) => { if (!e.target.closest?.(".global-search")) closeAll(); });
}

export function setupAccountMenu() {
  const pop = document.querySelector("#account-pop");
  if (!pop) return;
  const close = () => pop.classList.add("hidden");
  pop.addEventListener("click", (e) => { if (e.target.closest("[data-menu-link]")) close(); });
  document.querySelector("#logout-item").addEventListener("click", () => { close(); signOut(); });
  document.addEventListener("click", (e) => { if (!e.target.closest?.(".account-menu")) close(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
}

export function setupHelp() {
  document.querySelector(".help-button")?.addEventListener("click", () => {
    if (SITE_URL) window.open(`${SITE_URL}/docs`, "_blank", "noopener,noreferrer");
    else showToast("The public site address is not set yet.");
  });
}

export function addBackButton(page) {
  document.querySelectorAll(".back-button").forEach((b) => b.remove());
  if (page === "dashboard") return;
  const heading = document.querySelector("#page-content .page-heading");
  if (!heading) return;
  const button = document.createElement("button");
  button.type = "button"; button.className = "back-button"; button.setAttribute("aria-label", "Go back"); button.title = "Back";
  button.innerHTML = icon("arrow-left", 18);
  button.addEventListener("click", () => { if (history.length > 1) history.back(); else navigate("/dashboard"); });
  heading.prepend(button);
}
