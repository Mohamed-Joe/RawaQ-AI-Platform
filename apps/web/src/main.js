import { startQuotaWatch, checkQuotas } from "./quota-watch.js";
// Router: each sidebar entry is its own page module under /src/pages, opened at its own address (/providers, /models, ...).
import { setupChrome, setupHeaderSearch, setupHelp, setupAccountMenu, addBackButton, setPurpose } from "./chrome.js";
import { initLanguage } from "./i18n.js";
import { apiRequest, S, hooks, pages, pageMeta, t, navigate, applyPreferences, checkApiHealth, restoreSession, renderLoginScreen, showForcedPasswordChange, updateAccountButton, showToast } from "./core.js";

function currentPage() {
  const slug = location.pathname.replace(/^\/+|\/+$/g, "");
  if (/^providers\/[a-z0-9-]+$/.test(slug)) return "providers";
  if (slug === "projects/new") return "projects";
  if (slug === "agents/new") return "agents";
  return pages.includes(slug) ? slug : "dashboard";
}

async function render() {
  const loginScreen = document.querySelector("#login-screen");
  const workspace = document.querySelector("#workspace-app");
  if (S.authState?.mustChangePassword) {
    loginScreen.classList.remove("hidden");
    workspace.classList.add("hidden");
    showForcedPasswordChange();
    return;
  }
  if (!S.authState || !S.sessionVerified) {
    loginScreen.classList.remove("hidden");
    workspace.classList.add("hidden");
    renderLoginScreen(loginScreen);
    return;
  }
  loginScreen.classList.add("hidden");
  workspace.classList.remove("hidden");
  const page = currentPage();
  const [titleKey] = pageMeta[page];
  const title = t(titleKey);
  document.querySelectorAll("a[data-page]").forEach((link) => {
    const active = link.dataset.page === page;
    link.classList.toggle("active", active);
    if (active) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
  });
  document.querySelector("#breadcrumb-current").textContent = title;
  document.title = `${title} — RawaQ AI Platform`;
  updateAccountButton();
  try {
    const module = await import(`./pages/${page}.js`);
    if (currentPage() !== page) return;
    const detail = location.pathname.replace(/^\/+|\/+$/g, "").match(/^providers\/([a-z0-9-]+)$/);
    if (detail) await (await import("./pages/provider-detail.js")).renderProviderDetail(detail[1]); else await module.render();
    addBackButton(page);
    setPurpose(page);
    const view = document.querySelector("#page-content");
    view.classList.remove("page-in"); void view.offsetWidth; view.classList.add("page-in");
    void checkQuotas();
    const wantsNew = /\/new$/.test(location.pathname);
    if (wantsNew && page === "projects") { const f = document.querySelector("#project-create-form"); f?.classList.remove("hidden"); f?.scrollIntoView({ block: "center" }); f?.elements.name.focus(); }
    if (wantsNew && page === "agents") setTimeout(() => document.querySelector("#ag-panel [data-create]")?.click(), 300);
  } catch (error) {
    document.querySelector("#page-content").innerHTML = `<section class="panel loading-state error-state">${String(error?.message ?? error).replace(/[<>&]/g, "")}</section>`;
  }
}
hooks.render = render;

// Nothing fails silently.
window.addEventListener("unhandledrejection", (e) => showToast(e.reason?.message || "Something went wrong."));
window.addEventListener("error", (e) => { if (e.message) showToast("Something went wrong on this page. Reload and try again."); });
window.addEventListener("offline", () => showToast("The network connection was lost."));
window.addEventListener("online", () => showToast("The network connection is back."));
hooks.afterSignIn = async () => { (await import("./pages/providers.js")).finishProviderConnect(); };

// Links from the old one-page console (#providers) open the page's own address.
{
  const legacy = location.hash.replace(/^#/, "");
  if (pages.includes(legacy)) history.replaceState(null, "", `/${legacy}`);
}
document.addEventListener("click", (event) => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target instanceof Element ? event.target.closest("a[href^='/']") : null;
  if (!link || link.target || link.hasAttribute("download")) return;
  const slug = link.getAttribute("href").replace(/^\/+|\/+$/g, "");
  if (slug !== "" && !pages.includes(slug) && !/^(providers\/[a-z0-9-]+|projects\/new|agents\/new)$/.test(slug)) return;
  event.preventDefault();
  navigate(slug === "" ? "/" : `/${slug}`);
  setMenu(false);
});
window.addEventListener("popstate", () => { void render(); setMenu(false); });
document.querySelector("#theme-toggle").addEventListener("click", () => { S.theme = S.theme === "dark" ? "light" : "dark"; localStorage.setItem("rawaq-theme", S.theme); applyPreferences(); showToast(t("themeChanged")); });
const menuButton = document.querySelector("#menu-toggle");
const sidebar = document.querySelector("#sidebar");
const setMenu = (open) => { sidebar.classList.toggle("open", open); menuButton.setAttribute("aria-expanded", String(open)); };
menuButton.addEventListener("click", () => setMenu(!sidebar.classList.contains("open")));
document.addEventListener("click", (event) => { if (sidebar.classList.contains("open") && event.target instanceof Element && !event.target.closest("#sidebar, #menu-toggle")) setMenu(false); });
document.addEventListener("keydown", (event) => { if (event.key === "Escape" && sidebar.classList.contains("open")) { setMenu(false); menuButton.focus(); } });
setupChrome();
setupHeaderSearch();
setupHelp();
setupAccountMenu();
startQuotaWatch();
applyPreferences();
void initLanguage();
void checkApiHealth();
const refreshProjectCount = async () => { const el = document.querySelector('a[data-page="projects"] .nav-count'); if (!el || !S.authState) return; try { el.textContent = String((await apiRequest("/api/v1/projects")).items.length); } catch { /* keep the last number */ } };
setInterval(() => { void checkApiHealth(); void refreshProjectCount(); }, 15000);
setTimeout(() => { void refreshProjectCount(); }, 3000);
void restoreSession();

// Page titles: white text with the last word in the accent colour, the same as the overview heading.
{
  const mark = () => document.querySelectorAll(".page-heading h1").forEach((h) => {
    if (h.children.length || h.dataset.hl) return;
    const words = h.textContent.trim().split(/\s+/);
    if (words.length < 2) return;
    const last = words.pop();
    h.textContent = `${words.join(" ")} `;
    const span = document.createElement("span"); span.className = "hl"; span.textContent = last; h.append(span); h.dataset.hl = "1";
  });
  const host = document.querySelector("#page-content");
  if (host) { new MutationObserver(mark).observe(host, { childList: true, subtree: true }); mark(); }
}
