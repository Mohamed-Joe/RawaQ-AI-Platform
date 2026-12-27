// Static parts of the page frame: sidebar icons, header buttons and the profile circle.
import { icon } from "./icons.js";

const PAGE_ICONS = {
  dashboard: "house", projects: "folder-kanban", agents: "bot", "provider-directory": "library", models: "cpu", providers: "plug-zap",
  connectors: "cable", integrations: "blocks", routing: "route", executions: "play", devices: "laptop", workspaces: "folder-open",
  workflows: "workflow", monitoring: "activity", users: "users", roles: "shield-check", sessions: "history", settings: "settings",
};
export function pageIcon(page, size = 18) { return icon(PAGE_ICONS[page] ?? "sparkles", size); }

export function setupChrome() {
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
import { pages, pageMeta, t, navigate, showToast, signOut } from "./core.js";

export function setupHeaderSearch() {
  const input = document.querySelector("#global-search");
  const box = document.querySelector("#global-results");
  const toggle = document.querySelector("#search-toggle");
  const panel = document.querySelector("#gs-panel");
  if (!input || !box || !toggle || !panel) return;
  toggle.innerHTML = icon("search", 18);
  const entries = () => [
    ...pages.filter((p) => p !== "profile").map((p) => ({ label: t(pageMeta[p][0]), hint: "Page", href: `/${p}` })),
    ...catalog().map((p) => ({ label: p.name, hint: "Provider", href: `/providers/${p.key}` })),
  ];
  const closeResults = () => { box.classList.add("hidden"); };
  const closeAll = () => { closeResults(); panel.classList.add("hidden"); toggle.setAttribute("aria-expanded", "false"); input.value = ""; };
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    if (!q) { closeResults(); return; }
    const hits = entries().filter((e) => e.label.toLowerCase().includes(q)).slice(0, 8);
    box.innerHTML = hits.length ? hits.map((h) => `<a href="${h.href}" role="option"><span>${h.label.replace(/[<>&]/g, "")}</span><small>${h.hint}</small></a>`).join("") : `<p>No results</p>`;
    box.classList.remove("hidden");
  };
  toggle.addEventListener("click", () => {
    const open = panel.classList.toggle("hidden") === false;
    toggle.setAttribute("aria-expanded", String(open));
    if (open) input.focus(); else closeAll();
  });
  input.addEventListener("input", draw);
  input.addEventListener("keydown", (e) => { if (e.key === "Escape") closeAll(); if (e.key === "Enter") box.querySelector("a")?.click(); });
  box.addEventListener("click", closeAll);
  document.addEventListener("click", (e) => { if (!e.target.closest?.(".global-search")) closeAll(); });
}

export function setupAccountMenu() {
  const pop = document.querySelector("#account-pop");
  const caret = document.querySelector("#account-caret");
  if (!pop || !caret) return;
  caret.innerHTML = icon("chevron-down", 16);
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
