// Integrations: outside services and local tools, split into cloud and local, each with its sign-in method and honest status.
import { S, apiRequest, content, escapeHtml, showToast, t } from "../core.js";
import { integrationDirectory } from "../ecosystem-catalog.js";

// scope: cloud = reached over the internet with the user's account; local = runs on this computer.
const INFO = {
  "GitHub": ["github", "cloud", "Sign in with GitHub, or a fine-grained personal access token", "Repositories, issues and pull requests"],
  "GitLab": ["gitlab", "cloud", "Sign in with GitLab, or a personal access token", "Repositories and merge requests"],
  "Bitbucket": ["bitbucket", "cloud", "Sign in with Atlassian, or an app password", "Repositories and pull requests"],
  "Slack": ["slack", "cloud", "Sign in with Slack (OAuth)", "Messages and channels"],
  "Discord": ["discord", "cloud", "Bot token", "Messages and channels"],
  "Microsoft Teams": ["microsoft", "cloud", "Sign in with Microsoft (OAuth)", "Messages and channels"],
  "Jira": ["jira", "cloud", "Sign in with Atlassian, or an API token", "Issues and boards"],
  "Linear": ["linear", "cloud", "Sign in with Linear, or an API key", "Issues and projects"],
  "Notion": ["notion", "cloud", "Sign in with Notion (OAuth)", "Pages and databases"],
  "Google Drive": ["googledrive", "cloud", "Sign in with Google (OAuth)", "Files and folders"],
  "Dropbox": ["dropbox", "cloud", "Sign in with Dropbox (OAuth)", "Files and folders"],
  "S3-compatible storage": ["aws", "cloud", "Access key and secret", "Buckets and objects"],
  "PostgreSQL": ["postgresql", "local", "Connection string with a database user", "Tables and queries"],
  "Redis": ["redis", "local", "Connection URL, with a password if set", "Keys and queues"],
  "OpenTelemetry": ["opentelemetry", "local", "None, sends to an address you choose", "Traces and metrics"],
  "Prometheus": ["prometheus", "local", "None, or basic sign-in on the endpoint", "Metrics"],
  "Grafana": ["grafana", "cloud", "Service account token", "Dashboards"],
  "n8n": ["n8n", "local", "API key", "Workflows"],
  "Zapier": ["zapier", "cloud", "Sign in with Zapier (OAuth)", "Automations"],
  "Make": ["make", "cloud", "API token", "Scenarios"],
  "MCP servers": ["modelcontextprotocol", "local", "Depends on the server: none, token or OAuth", "Tools offered by the server"],
  "Ollama": ["ollama", "local", "None, runs on this computer", "Local models"],
  "LM Studio": ["lmstudio", "local", "None, runs on this computer", "Local models"],
  "vLLM": ["vllm", "local", "None, or an API key you set on the server", "Local models"],
};

const mark = (name, file) => file
  ? `<span class="ig-mark"><img src="/assets/integrations/${file}.svg" alt="" width="28" height="28" loading="lazy"/></span>`
  : `<span class="ig-mark ig-initials" title="Official logo not added yet">${escapeHtml(name.slice(0, 2).toUpperCase())}</span>`;

export function render() {
  const items = integrationDirectory.map((i) => { const [file, scope, auth, reaches] = INFO[i.name] || [null, "cloud", "Not decided", ""]; return { ...i, file, scope, auth, reaches }; });
  const card = (i) => `<article class="panel ig-card" data-name="${escapeHtml(i.name.toLowerCase())}">${mark(i.name, i.file)}<div class="ig-body"><h3>${escapeHtml(i.name)}</h3><p>${escapeHtml(i.reaches)}</p><dl><dt>Sign-in</dt><dd>${escapeHtml(i.auth)}</dd></dl></div><span class="ig-state ${i.status === "AVAILABLE" ? "ok" : ""}">${i.status === "AVAILABLE" ? "Adapter available" : "Not connectable yet"}</span></article>`;
  const group = (scope, title, text) => `<section class="ig-group" data-scope="${scope}"><div class="ig-group-head"><h2>${title}</h2><p>${text}</p></div><div class="ig-grid">${items.filter((i) => i.scope === scope).map(card).join("")}</div></section>`;
  content.innerHTML = `<section class="page-heading"><div><div class="eyebrow">${escapeHtml(t("sections"))}</div><h1>Integrations</h1><p class="lead">Outside services and tools, and how each one signs in. Nothing here is connected until you connect it, and nothing changes in any account unless you ask.</p></div></section>
    <section class="panel ig-ws"><h2>Workspaces</h2><div class="ig-ws-grid"><div><h3>Local workspace</h3><p>A folder on this computer. Files stay here and are read only from the folder you choose for the project.</p></div><div><h3>Cloud workspace</h3><p>A project that lives in a service such as GitHub. It is read through your account and only with the permissions you grant.</p></div></div><p class="st-note">Only GitHub can be connected, and only for reading. Editing a repository is not built. The sign-in methods below are what each service offers, not a working connection.</p></section>
    <section class="panel ig-gh" id="ig-gh"><div class="ig-gh-head">${mark("GitHub", "github")}<div><h2>GitHub</h2><p class="st-note" id="gh-status">Checking…</p></div></div><div id="gh-body"></div></section>
    <div class="ig-tools"><input id="ig-search" type="search" placeholder="Search integrations" aria-label="Search integrations"/></div>
    ${group("cloud", "Cloud services", "Reached over the internet with your own account.")}${group("local", "On this computer", "Run locally. Nothing leaves this computer unless you point them at a remote address.")}`;
  void ghPanel();
  const input = content.querySelector("#ig-search");
  input.addEventListener("input", () => {
    const q = input.value.trim().toLowerCase();
    content.querySelectorAll(".ig-card").forEach((c) => c.classList.toggle("hidden", Boolean(q) && !c.dataset.name.includes(q)));
    content.querySelectorAll(".ig-group").forEach((g) => g.classList.toggle("hidden", !g.querySelector(".ig-card:not(.hidden)")));
  });
}
export { render as renderIntegrations };

async function ghPanel() {
  const status = content.querySelector("#gh-status"), body = content.querySelector("#gh-body");
  if (!S.authState) { status.textContent = "Sign in to connect GitHub."; body.innerHTML = ""; return; }
  let s = { connected: false };
  try { s = await apiRequest("/api/v1/integrations/github"); } catch (e) { status.textContent = e.message; return; }
  if (!s.connected) {
    status.textContent = s.error === "GITHUB_TOKEN_INVALID" ? "The saved token no longer works. Paste a new one." : "Not connected. Reading only: the platform cannot change anything on GitHub.";
    body.innerHTML = `<form class="st-form" id="gh-form"><label class="af-field"><span>Personal access token</span><input name="token" type="password" autocomplete="off" required minlength="10" placeholder="Paste a fine-grained token with read-only access"/><small>Create it in GitHub under Settings, Developer settings. Choose read-only permissions and only the repositories you want.</small></label><button class="primary-button" type="submit">Connect</button></form>`;
    body.querySelector("#gh-form").addEventListener("submit", async (e) => {
      e.preventDefault(); const f = e.currentTarget, btn = f.querySelector("button"); btn.disabled = true;
      try { await apiRequest("/api/v1/integrations/github", { method: "POST", body: { token: f.elements.token.value } }); f.reset(); showToast("GitHub connected"); } catch (err) { showToast(err.message); }
      await ghPanel();
    });
    return;
  }
  status.textContent = `Connected as ${s.login}. Read only.`;
  body.innerHTML = `<div class="st-actions"><button class="text-button" id="gh-off" type="button">Disconnect</button></div><ul class="st-list" id="gh-repos"><li>Loading repositories…</li></ul>`;
  body.querySelector("#gh-off").addEventListener("click", async () => { try { await apiRequest("/api/v1/integrations/github", { method: "DELETE" }); showToast("GitHub disconnected"); } catch (err) { showToast(err.message); } await ghPanel(); });
  try {
    const r = await apiRequest("/api/v1/integrations/github/repositories");
    body.querySelector("#gh-repos").innerHTML = r.items.length ? r.items.map((x) => `<li><span><strong>${escapeHtml(x.name)}</strong> <small>${x.private ? "Private" : "Public"}</small><br/><small>${escapeHtml(x.description)}</small></span><a class="text-button" href="${escapeHtml(x.url)}" target="_blank" rel="noopener noreferrer">Open</a></li>`).join("") : "<li>No repositories visible to this token.</li>";
  } catch (err) { body.querySelector("#gh-repos").innerHTML = `<li>${escapeHtml(err.message)}</li>`; }
}
