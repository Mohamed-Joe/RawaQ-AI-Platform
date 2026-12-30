// Integrations: sign in at the service's own site, then come back here linked.
import { S, apiRequest, content, escapeHtml, showToast, t } from "../core.js";

// Each entry: key on the API, name, app registration page, description, what can be browsed, permissions asked, logos for [dark, light].
const SERVICES = [
  ["github", "GitHub", "https://github.com/settings/developers", "Code hosting. Follow your repositories and open them from here.", "Repositories", "read:user (public repositories)", ["github-light", "github"]],
  ["gitlab", "GitLab", "https://gitlab.com/-/user_settings/applications", "Code, merge requests and pipelines. Follow the projects you belong to.", "Projects", "read_user, read_api", ["gitlab", "gitlab"]],
  ["slack", "Slack", "https://api.slack.com/apps", "Team messaging. See the channels of your workspace.", "Channels", "users:read, channels:read", ["slack", "slack"]],
  ["discord", "Discord", "https://discord.com/developers/applications", "Community chat. See the servers your account is in.", "Servers", "identify, guilds", ["discord", "discord"]],
  ["notion", "Notion", "https://www.notion.so/my-integrations", "Documents and databases. Open the pages you share with the platform.", "Pages", "read content", ["notion", "notion-light"]],
  ["linear", "Linear", "https://linear.app/settings/api/applications/new", "Issue and project tracking. Follow your team's projects.", "Projects", "read", ["linear-dark", "linear"]],
  ["dropbox", "Dropbox", "https://www.dropbox.com/developers/apps", "File storage. See the files and folders at the top of your Dropbox.", "Files", "account_info.read, files.metadata.read", ["dropbox", "dropbox"]],
];

const logo = ([dark, light]) => `<span class="ig-mark"><img class="ig-on-dark" src="/assets/integrations/${dark}.svg" alt="" width="28" height="28"/><img class="ig-on-light" src="/assets/integrations/${light}.svg" alt="" width="28" height="28"/></span>`;

export function render() {
  content.innerHTML = `<section class="page-heading"><div><div class="eyebrow">${escapeHtml(t("sections"))}</div><h1>Integrations</h1><p class="lead">Connect the platforms you manage projects and services on. Sign in on their own site; you come back here once linked.</p></div></section><div class="how-steps" style="margin-bottom:16px"><div><h3>1. Register an app</h3><p>Once per platform: press Sign in, follow the link, and save the Client ID in App settings.</p></div><div><h3>2. Sign in</h3><p>You approve access on the platform itself. RawaQ AI never sees your password.</p></div><div><h3>3. Browse your work</h3><p>The card shows Connected, and lists what the sign-in allows you to read.</p></div></div><div class="ig-grid" id="ig-list">${SERVICES.map(([key, name, , about, , , logos]) => `<article class="panel ig-card ig2" data-key="${key}"><header class="ig2-head">${logo(logos)}<div><h3>${name}</h3><span class="ig-status">Checking…</span></div></header><p class="ig2-desc">${about}</p><p class="ig2-auth"></p><div class="ig2-actions"></div></article>`).join("")}</div>`;
  const result = new URLSearchParams(location.search);
  if (result.get("linked") ?? result.get("failed")) {
    showToast(result.has("linked") ? "Connected" : "Sign-in did not finish. Try again.");
    history.replaceState(history.state, "", location.pathname);
  }
  content.insertAdjacentHTML("beforeend", `<section class="panel" id="ig-automation"><h2>Automation</h2><p class="st-note">Workflow tools that can call RawaQ. RawaQ does not run or bill them.</p><div class="pv-grid"><article class="pv-card"><header><img class="paid-logo" src="/assets/providers/n8n-color.svg" alt="" width="28" height="28"/><div><strong>n8n</strong></div></header><p>Workflow automation with AI steps. Point its AI nodes at RawaQ's address with an API key from a project.</p><footer><a class="pv-docs" href="https://n8n.io/" target="_blank" rel="noopener noreferrer">Open the official site</a></footer></article></div></section>`);
  void refresh();
}
export { render as renderIntegrations };

async function refresh() {
  const list = content.querySelector("#ig-list");
  if (!list) return;
  if (!S.authState) { list.querySelectorAll(".ig-status").forEach((s) => (s.textContent = "Sign in to the platform first")); return; }
  let items;
  try { ({ items } = await apiRequest("/api/v1/integrations")); }
  catch (error) { list.querySelectorAll(".ig-status").forEach((s) => (s.textContent = error.status === 404 ? "Restart the platform to finish the update" : error.message)); return; }
  for (const item of items) paint(list.querySelector(`[data-key="${item.key}"]`), item);
}

function paint(card, item) {
  if (!card) return;
  const [key, name, , , browse] = SERVICES.find((s) => s[0] === item.key);
  const status = card.querySelector(".ig-status");
  status.textContent = item.connected ? "Connected" : "Not connected";
  status.classList.toggle("on", item.connected);
  card.querySelector(".ig2-auth").textContent = item.connected ? `Signed in as ${item.login}` : item.error ? "The sign-in no longer works. Sign in again." : "";
  const actions = card.querySelector(".ig2-actions");
  actions.innerHTML = item.connected
    ? `<button type="button" class="primary-button" data-browse>${browse}</button><button type="button" class="secondary-button" data-off>Disconnect</button>`
    : `<button type="button" class="primary-button" data-on>Sign in with ${name}</button>${item.configured ? `<button type="button" class="text-button" data-setup>App settings</button>` : ""}`;
  actions.querySelector("[data-off]")?.addEventListener("click", async () => { try { await apiRequest(`/api/v1/integrations/${key}`, { method: "DELETE" }); } catch (error) { showToast(error.message); } await refresh(); });
  actions.querySelector("[data-browse]")?.addEventListener("click", () => show(key, `${name} ${browse.toLowerCase()}`));
  actions.querySelector("[data-on]")?.addEventListener("click", () => (item.configured ? signIn(key) : setup(item)));
  actions.querySelector("[data-setup]")?.addEventListener("click", () => setup(item));
}

async function signIn(key) {
  try { const { url } = await apiRequest(`/api/v1/integrations/${key}/start`, { method: "POST", body: {} }); location.assign(url); }
  catch (error) { showToast(error.message); }
}

// Asked once per service: the service only lets a registered app request a sign-in.
function setup(item) {
  const [key, name, register, , , permissions] = SERVICES.find((s) => s[0] === item.key);
  const dialog = document.createElement("dialog");
  dialog.className = "auth-dialog ig-dialog";
  dialog.innerHTML = `<h2>Set up ${name} sign-in</h2><p class="auth-hint">Done once. <a href="${register}" target="_blank" rel="noopener noreferrer">Register an app at ${name} ↗</a> with this redirect address and these permissions: ${permissions}.</p><p><code>${escapeHtml(item.redirectUri)}</code></p><form class="st-form"><label class="af-field"><span>Client ID</span><input name="clientId" required autocomplete="off"/></label><label class="af-field"><span>Client secret${item.secretRequired ? "" : " (leave empty for a public PKCE app)"}</span><input name="clientSecret" type="password" autocomplete="off" ${item.secretRequired ? "required" : ""}/></label><button type="submit" class="secondary-button">Save and sign in</button></form><button type="button" class="text-button" data-close>Close</button>`;
  dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove());
  dialog.querySelector("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const fields = event.currentTarget.elements;
    const body = { clientId: fields.clientId.value, ...(fields.clientSecret.value ? { clientSecret: fields.clientSecret.value } : {}) };
    try { await apiRequest(`/api/v1/integrations/${key}/app`, { method: "POST", body }); await signIn(key); }
    catch (error) { showToast(error.message); }
  });
  document.body.append(dialog);
  dialog.showModal();
}

// Read-only list of what the sign-in can see.
async function show(key, title) {
  const dialog = document.createElement("dialog");
  dialog.className = "auth-dialog ig-dialog";
  dialog.innerHTML = `<h2>${escapeHtml(title)}</h2><ul class="st-list"><li>Loading…</li></ul><button type="button" class="text-button" data-close>Close</button>`;
  dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  const list = dialog.querySelector("ul");
  try {
    const { items } = await apiRequest(`/api/v1/integrations/${key}/resources`);
    list.innerHTML = items.length
      ? items.map((i) => `<li><span>${escapeHtml(i.name)}</span>${i.url?.startsWith("https://") ? `<a class="text-button" href="${escapeHtml(i.url)}" target="_blank" rel="noopener noreferrer">Open</a>` : ""}</li>`).join("")
      : "<li>Nothing is visible to this sign-in.</li>";
  } catch (error) { list.innerHTML = `<li>${escapeHtml(error.message)}</li>`; }
}
