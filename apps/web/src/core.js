// Shared state, copy, helpers, API client and sign-in logic used by every page.
export function navigate(path) { if (path !== location.pathname + location.search) history.pushState(null, "", path); hooks.render(); }
export const hooks = { render: () => {}, afterSignIn: async () => {} };
export const S = {
  theme: localStorage.getItem("rawaq-theme") || "dark",
  authState: null,
  sessionVerified: false,
  csrfToken: "",
  activeProjectId: null,
  authMode: "login",
  apiHealth: false,
  bootstrapTenantId: "",
  pendingTicket: // One-time local sign-in link written by `rawaq open`: #ticket=...&user=... It is read once and removed from the address bar.
  (() => {
    const params = new URLSearchParams(location.hash.replace(/^#/, ""));
    const ticket = params.get("ticket");
    if (!ticket) return null;
    history.replaceState(null, "", `${location.pathname}${location.search}`);
    return { ticket, user: params.get("user") || "" };
  })(),
  loginAutoOpened: false,
  pendingConnect: // The provider sends the user back with ?code&state. Both leave the address bar at once.
  (() => {
    const params = new URLSearchParams(location.search);
    const code = params.get("code");
    const state = params.get("state");
    if (!code || !state) return null;
    history.replaceState(null, "", "/providers");
    return { code, state };
  })(),
  toastTimer: undefined,
};
import { icon } from "./icons.js";
import { providerIdentityRegistry, providerIdentity, providerMark, generatedMark } from "./provider-identity.js";

import { providerPresets, getProviderPreset } from "./provider-presets.js";

import { providerDirectory, connectorDirectory, integrationDirectory } from "./ecosystem-catalog.js";

export const pages = ["dashboard", "projects", "agents", "provider-directory", "models", "providers", "paid", "third-party", "connectors", "integrations", "mcp", "routing", "executions", "devices", "workspaces", "workflows", "monitoring", "users", "roles", "sessions", "settings", "profile"];

export const providerTypesByKey = new Map();

export const copy = {
    en: {
    profileTitle: "Profile", workspace: "RawaQ AI Workspace", personalWorkspace: "Personal workspace", workspaceNav: "WORKSPACE", dashboard: "Overview", projects: "Projects", agents: "Agents", intelligence: "INTELLIGENCE", models: "Models", providers: "Providers", routing: "Smart routing", operations: "OPERATIONS", executions: "Executions", workflows: "Workflows", monitoring: "Monitoring", settings: "Settings", guestUser: "Guest user", localPreview: "Local preview", apiOffline: "API not connected", help: "Help", backendUnavailable: "Backend unavailable", overview: "Overview", welcome: "Your AI workspace,", welcomeAccent: "ready to take shape.", overviewText: "A calm place to bring projects, agents, and AI capabilities together.", newProject: "New project", connectionTitle: "Connect your workspace", connectionText: "The interface is ready. Connect the RawaQ AI Platform API to load live projects, providers, and activity.", connectionCta: "API connection required", platform: "PLATFORM STATUS", connectedServices: "Connected services", noServices: "No services connected", setupTitle: "A good place to start", setupText: "Connect a provider and create your first project to begin building with RawaQ AI Platform.", stepProvider: "Connect an AI provider", stepProject: "Create a project", stepAgent: "Configure your agents", noData: "No live data yet", apiNeeded: "Connect the API to manage this section.", goProviders: "Go to providers", goProjects: "Go to projects", projectTitle: "Projects", projectDesc: "Organize work, context, requirements, and deliverables in isolated workspaces.", agentTitle: "Agents", agentDesc: "Define specialists with clear capabilities, instructions, and permissions.", modelTitle: "Models", modelDesc: "Explore model capabilities and choose models that fit each task.", providerTitle: "Providers", providerDesc: "Manage API connections and credentials securely through the provider gateway.", routingTitle: "Smart routing", routingDesc: "Choose how RawaQ AI Platform selects models based on capability, availability, and cost policy.", executionsTitle: "Executions", executionsDesc: "Review tool runs, outputs, approvals, and execution safety.", workflowsTitle: "Workflows", workflowsDesc: "Coordinate project steps with approvals, retries, and resumable state.", monitoringTitle: "Monitoring", monitoringDesc: "Observe service health, usage, limits, and recent errors.", settingsTitle: "Settings", settingsDesc: "Manage workspace preferences, access, and platform policies.", liveConnection: "Live connection status", disconnected: "Not connected", noBackendFeature: "This section will become interactive when its API endpoints are available.", apiBoundary: "Backend connection", apiBoundaryText: "The frontend does not fabricate records. Project, provider, model, and execution data will appear here once the API is running.", routingPolicy: "Default routing policy", freeOnly: "Free only", freeOnlyText: "No provider request is made by this preview. The platform is configured to prefer free services by policy.", appearance: "Appearance", dark: "Dark", light: "Light", savedLocally: "Preference saved in this browser", status: "Status", unavailable: "Unavailable", endpoint: "API endpoint", notConfigured: "Not configured", comingOnline: "Connect your API to bring this area online.", navOpen: "Navigation opened", themeChanged: "Theme updated", sections: "PLATFORM", emptyTitle: "Nothing here yet", emptyText: "This view is connected to the platform layout, but live records need the backend.", home: "Go to overview", flowTitle: "Your platform at a glance", flowText: "A connected workspace moves from a project brief to a verified delivery.", intake: "Intake", planning: "Planning", execution: "Execution", delivery: "Delivery", pipeline: "PLATFORM PIPELINE", unavailableShort: "Offline", themeTitle: "Color theme"
  },
};

Object.assign(copy.en, { thirdParty: "Third-party platforms", thirdPartyTitle: "Third-party platforms", thirdPartyDesc: "Other AI platforms and tools used next to RawaQ, with links to their official sites.", paid: "Paid providers", paidTitle: "Paid providers", paidDesc: "Your own paid API keys, kept apart from the free models.", providerDirectory: "Provider directory", connectors: "Connectors", integrations: "Integrations", mcp: "MCP servers" });

export const pageMeta = {
  profile: ["profileTitle", "◍"], 
  "provider-directory": ["providerDirectory", "◈"], "third-party": ["thirdParty", "⌬"], connectors: ["connectors", "⌘"], integrations: ["integrations", "⌬"], mcp: ["mcp", "⌘"], dashboard: ["overview", "⌂"], projects: ["projectTitle", "▦"], agents: ["agentTitle", "✳"], models: ["modelTitle", "◈"], providers: ["providerTitle", "⌘"], paid: ["paidTitle", "$"], routing: ["routingTitle", "⤳"], executions: ["executionsTitle", "▷"], devices: ["devices", "⌁"], workspaces: ["workspaces", "▣"], workflows: ["workflowsTitle", "⑂"], monitoring: ["monitoringTitle", "⌁"], users: ["usersTitle", "♙"], roles: ["rolesTitle", "⊞"], sessions: ["sessionsTitle", "◷"], settings: ["settingsTitle", "⚙"]
};

export const extraCopy = {
  en: { signIn: "Sign in", signOut: "Sign out", account: "Account", logInTitle: "Sign in to RawaQ AI Platform", tenantName: "Platform name", tenantSlug: "Platform URL name", username: "Username", password: "Password", continue: "Continue", cancel: "Cancel", creating: "Creating…", projectName: "Project name", projectKey: "Project key (e.g. NOVA)", description: "Description (optional)", create: "Create", loading: "Loading…", signInRequired: "Sign in to load your projects.", createTask: "Add task", taskTitle: "Task title", taskDescription: "Task description (optional)", backProjects: "← All projects", noProjects: "No projects yet. Create one to get started.", taskCount: "tasks", invalidCredentials: "Could not sign in. Check your platform ID and credentials.", requestFailed: "Request failed", taskCreated: "Task created", projectCreated: "Project created", workspaceId: "Platform ID", copyId: "Copy platform ID", providerCreate: "Save disabled provider", providerName: "Provider display name", providerKey: "Provider key", providerType: "Connector type", providerBaseUrl: "API base URL", providerApiKey: "API key (optional for local)", providerSaved: "Provider saved disabled. No external request was made.", tasks: "Tasks", apiOnline: "API connected", database: "Database", connected: "Connected", notConnected: "Not connected", retry: "Retry", tenantRequired: "Platform ID is required" },
};

Object.assign(extraCopy.en, { addModelMetadata: "Add model metadata", modelId: "Model ID", capabilitiesCsv: "Capabilities, comma separated", saveModel: "Save model", noEnabledModels: "No active models", modelsNeedHealth: "Models remain disabled until a provider has a verified health check and their billing and capabilities are reviewed.", modelMetadataSaved: "Model metadata saved disabled.", copied: "Copied" });

Object.assign(extraCopy.en, { enableFreeModels: "Enable Free Models", modelPolicySaved: "Model visibility policy saved.", save: "Save" });

Object.assign(extraCopy.en, { firstRunSetup: "Install RawaQ AI Platform", bootstrapToken: "One-time installer token", bootstrapCreated: "Installation completed", bootstrapTokenInvalid: "The installer token is invalid or setup has already completed.", storeCredentials: "Store these generated credentials securely. They are shown once and cannot be recovered.", loginLink: "Continue to sign in", generatedPassword: "Generated owner password" });

Object.assign(extraCopy.en, { testConnection: "Test connection and discover", enable: "Enable", disable: "Disable", loadModels: "Load models", connectionTestPassed: "Connection succeeded; discovered models", providerEnabled: "Provider enabled", providerDisabled: "Provider disabled", modelEnabled: "Model enabled", modelDisabled: "Model disabled", noModelsDiscovered: "No models discovered yet.", capabilitiesUnverified: "Capabilities unverified", contextWindow: "Context window", maxOutputTokens: "Max output tokens", documentationUrl: "Pricing/capability documentation URL", privacyReviewed: "I reviewed this model's privacy and data handling." });

Object.assign(extraCopy.en, { platformPolicy: "Platform-wide policy", workspacePolicy: "Workspace policy", localModelsEnabled: "Enable local models", customProvidersEnabled: "Allow custom providers", automaticDiscovery: "Allow automatic discovery", automaticRefresh: "Allow automatic refresh", platformPolicySaved: "Platform policy saved." });

Object.assign(extraCopy.en, { hide: "Hide", show: "Show", modelHidden: "Model hidden from selectors", modelShown: "Model shown in selectors" });

Object.assign(extraCopy.en, { devices: "Connected devices", workspaces: "Workspaces", pairDevice: "Pair a device", pairingCode: "One-time pairing code", expires: "Expires", revoke: "Revoke", noDevices: "No devices paired.", noWorkspaces: "No workspace records.", workspaceBindingLimit: "To bind real files, configure RAWAQ_WORKSPACE_BINDINGS_FILE on the paired Linux runtime with a private local alias-to-path file. Host paths remain local; this screen manages server-side permissions.", runtimeNeedsSignIn: "Sign in to manage local runtimes.", online: "Online", offline: "Offline", revoked: "Revoked", project: "Project", device: "Device", permissions: "Permissions", created: "Created", refresh: "Refresh" });

Object.assign(extraCopy.en, { liveRecords: "Live records", emptyRecords: "No records yet", metricUnavailable: "Not available to this account", workspaceReady: "Your workspace is connected", workspaceReadyText: "Live project, agent, provider, and execution counts are shown from the platform API.", signInToView: "Sign in to view live data", configuredProviders: "Configured providers" });

Object.assign(extraCopy.en, { users: "Users", roles: "Roles and permissions", sessions: "Sessions", usersTitle: "User administration", usersDesc: "Create accounts for people who use this platform and give each one a role. It does: sets who can sign in and what they may do. It does not: bill anyone or sign people in with outside accounts.", rolesTitle: "Roles and permissions", rolesDesc: "A role is a named set of permissions you give to users. It does: allows or denies actions such as managing providers or approving runs. It does not: control what an agent may do; agent roles are on the Agents page.", sessionsTitle: "Active sessions", sessionsDesc: "Every place someone is signed in right now. It does: lets you end a session so that device must sign in again. It does not: show passwords or what the person did.", createUser: "Create user", noUsers: "No users are provisioned.", tempCredentials: "Temporary credentials — copy and store securely. This screen will not show them again.", tempUsername: "Temporary username", tempPassword: "Temporary password", resetCredentials: "Reset credentials", disableAccount: "Deactivate", unlockAccount: "Unlock account", assignRoles: "Save role assignments", noRoles: "No roles created.", createRole: "Create role", roleName: "Role name", roleDescription: "Description", permissionKeys: "Permission keys, comma separated", sessionRevoked: "Revoke session", forceChange: "Password change required", locked: "Locked", active: "Active", disabled: "Disabled" });

export const content = document.querySelector("#page-content");

export const toast = document.querySelector("#toast");

export const t = (key) => copy.en[key] || extraCopy.en[key] || key;

export const authDialog = document.querySelector("#auth-dialog");

try { sessionStorage.removeItem("rawaq-session"); } catch { /* storage may be unavailable in hardened browsers */ }

export function applyPreferences() {
  document.documentElement.dataset.theme = S.theme;
  document.querySelectorAll(".brand-wordmark").forEach((logo) => { logo.src = "/assets/rawaq-ai-brand-logo.svg"; });
  document.querySelectorAll("[data-i18n]").forEach((element) => { element.textContent = t(element.dataset.i18n); });
  document.querySelector("#theme-toggle").innerHTML = icon(S.theme === "dark" ? "sun" : "moon", 18);
  document.querySelector("#theme-toggle").setAttribute("aria-label", t(S.theme === "dark" ? "light" : "dark"));
  hooks.render();
}

export function renderLoginScreen(root) {
  // The sign-in card is the page: one button, and it stays open until the owner signs in.
  root.innerHTML = '<main class="login-screen"></main>';
  if (!authDialog.open) openAuth(S.pendingTicket ? "ticket" : "login");
}

export function runtimePageHeader(key, description) {
  return `<section class="page-heading"><div><div class="eyebrow">${escapeHtml(t("operations"))}</div><h1>${escapeHtml(t(key))}</h1><p class="lead">${escapeHtml(description)}</p></div></section>`;
}

export function credentialMarkup(credentials) {
  return `<article class="provider-card credential-panel"><strong>${escapeHtml(t("tempCredentials"))}</strong><label>${escapeHtml(t("tempUsername"))}<input readonly autocomplete="off" value="${escapeHtml(credentials.username)}" /></label><label>${escapeHtml(t("tempPassword"))}<input readonly autocomplete="off" value="${escapeHtml(credentials.password)}" /></label></article>`;
}

export function brandMark(name) {
  const normalized = String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const entry = providerDirectory.find((item) => [item.name, item.brand].some((value) => value.toLowerCase().replace(/[^a-z0-9]/g, "") === normalized));
  const mark = entry?.mark || String(name || "?").trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  const category = entry?.category || "other";
  return generatedMark(name, category, mark);
}

export function renderSection(page, title, icon) {
  const descriptionKey = { projects: "projectDesc", agents: "agentDesc", models: "modelDesc", providers: "providerDesc", paid: "paidDesc", "third-party": "thirdPartyDesc", routing: "routingDesc", executions: "executionsDesc", workflows: "workflowsDesc", monitoring: "monitoringDesc", settings: "settingsDesc" }[page] || `${page}Desc`;
  const description = t(descriptionKey);
  content.innerHTML = `<section class="page-heading"><div><div class="eyebrow"><span class="heading-icon">${icon}</span>${escapeHtml(t("sections"))}</div><h1>${escapeHtml(title)}</h1><p class="lead">${escapeHtml(description)}</p></div>${page === "projects" ? `<button class="primary-button disabled-button" title="${escapeHtml(t("apiNeeded"))}" aria-disabled="true">＋ ${escapeHtml(t("newProject"))}</button>` : ""}</section><section class="panel section-status"><div class="empty-illustration">${icon}</div><h2>${escapeHtml(t("emptyTitle"))}</h2><p>${escapeHtml(t("emptyText"))}</p><div class="section-connection"><span class="status-dot"></span><span>${escapeHtml(t("apiOffline"))}</span></div></section>${S.authState ? "" : `<section class="panel info-panel"><div class="info-icon">ⓘ</div><div><h3>${escapeHtml(t("apiBoundary"))}</h3><p>${escapeHtml(t("noBackendFeature"))}</p></div></section>`}`;
}

export const displayName = () => { try { return (localStorage.getItem("rawaq-display-name") || "").trim(); } catch { return ""; } };
export function signOut() {
  void apiRequest("/api/v1/auth/logout", { method: "POST" }).catch(() => {}).finally(() => { S.authState = null; S.sessionVerified = false; S.csrfToken = ""; S.activeProjectId = null; if (location.pathname !== "/") history.replaceState(null, "", "/"); hooks.render(); });
}

export function deviceName() {
  const ua = navigator.userAgent;
  const touch = navigator.maxTouchPoints > 1;
  return /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) || (/Macintosh/.test(ua) && touch) ? "iPad" : /Android/.test(ua) ? (/Mobile/.test(ua) ? "Android phone" : "Android tablet") : /Windows/.test(ua) ? "Windows computer" : /Macintosh/.test(ua) ? "Mac" : /Linux|X11/.test(ua) ? "Linux computer" : "This device";
}

export function updateAccountButton() {
  const button = document.querySelector("#auth-button");
  if (!button) return;
  const who = S.authState?.user?.username || S.authState?.user?.email || "";
  button.classList.toggle("is-avatar", Boolean(S.authState));
  if (S.authState) { button.innerHTML = icon("user", 20); button.setAttribute("aria-label", `${t("account")} · ${who}. ${t("signOut")}`); }
  else { button.textContent = t("signIn"); button.setAttribute("aria-label", t("signIn")); }
  button.title = S.authState ? `${who} — ${t("signOut")}` : t("signIn");
  const card = document.querySelector(".user-card");
  if (card) {
    const name = card.querySelector(".user-copy strong"); const note = card.querySelector(".user-copy small"); const avatar = card.querySelector(".user-avatar");
    if (name) name.textContent = deviceName();
    if (note) note.textContent = S.authState ? "Signed in on this computer" : t("localPreview");
    if (avatar) avatar.innerHTML = icon("laptop", 16);
  }
  button.onclick = () => { if (S.authState) document.querySelector("#account-pop")?.classList.toggle("hidden"); else openAuth("login"); };
}

export function openAuth(mode = "login") {
  S.authMode = mode;
  renderAuthDialog();
  authDialog.oncancel = (event) => { if (!S.authState) event.preventDefault(); };
  authDialog.showModal();
  void ensureCsrf().catch(() => {});
}

const EYE_OPEN = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.9 5.2A10 10 0 0 1 12 5c6.500 0 10 7 10 7a17 17 0 0 1-3 3.8M6.600 6.600A17 17 0 0 0 2 12s3.500 7 10 7a10 10 0 0 0 4.200-.9"/><path d="M9.900 9.900a3 3 0 0 0 4.200 4.200"/><path d="M3 3l18 18"/></svg>';

export function addPasswordToggles(root) {
  root.querySelectorAll('input[type="password"]').forEach((input) => {
    // Sign-in link screen: the field is only a placeholder (no password exists), so revealing it says so.
    const placeholder = input.readOnly ? input.value : null;
    const wrap = document.createElement("span");
    wrap.className = "password-field";
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "password-toggle";
    button.setAttribute("aria-label", "Show password");
    button.setAttribute("aria-pressed", "false");
    button.innerHTML = EYE_OFF;
    button.addEventListener("click", () => {
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      if (placeholder !== null) input.value = show ? "No password needed: sign-in link" : placeholder;
      button.setAttribute("aria-label", show ? "Hide password" : "Show password");
      button.setAttribute("aria-pressed", String(show));
      button.innerHTML = show ? EYE_OPEN : EYE_OFF;
    });
    wrap.appendChild(button);
  });
}

export function renderAuthDialog() {
  const ticketMode = S.authMode === "ticket" && S.pendingTicket;
  const fields = ticketMode
    ? `<label>${escapeHtml(t("username"))}<input name="username" readonly value="${escapeHtml(S.pendingTicket.user)}" autocomplete="username" /></label><label>${escapeHtml(t("password"))}<input name="password" type="password" readonly value="••••••••••••••••" aria-label="Password filled in for you" autocomplete="off" /></label><p class="auth-hint">This sign-in link was created on this computer. It works once and expires after one minute.</p>`
    : `<label>${escapeHtml(t("workspaceId"))}<input name="tenantId" required autocomplete="organization" value="${escapeHtml(S.bootstrapTenantId)}" /></label><label>${escapeHtml(t("username"))}<input name="username" required autocomplete="username" /></label><label>${escapeHtml(t("password"))}<input name="password" type="password" required minlength="12" maxlength="1024" autocomplete="current-password" /></label>`;
  authDialog.innerHTML = `<img class="auth-brand" src="/assets/rawaq-ai-logo-${S.theme}.svg" alt="RawaQ AI Platform" /><h2>${escapeHtml(t("logInTitle"))}</h2><form id="auth-form" class="auth-form">${fields}<p class="auth-error hidden" id="auth-error"></p><button class="primary-button auth-submit" type="submit">${escapeHtml(t("signIn"))}</button></form>`;
  authDialog.querySelector("#auth-form").addEventListener("submit", submitAuth);
  addPasswordToggles(authDialog);
}

export async function submitAuth(event) {
  event.preventDefault();
  const button = authDialog.querySelector(".auth-submit");
  const error = authDialog.querySelector("#auth-error");
  button.disabled = true; button.textContent = t("creating"); error.classList.add("hidden");
  const values = Object.fromEntries(new FormData(event.currentTarget));
  try {
    let session;
    if (S.authMode === "ticket" && S.pendingTicket) {
      session = await apiRequest("/api/v1/auth/ticket", { method: "POST", body: { ticket: S.pendingTicket.ticket } });
      S.pendingTicket = null;
    } else {
      if (!values.tenantId) throw new Error(t("tenantRequired"));
      session = await apiRequest("/api/v1/auth/login", { method: "POST", body: values });
    }
    acceptSession(session);
    if (session.mustChangePassword) { hooks.render(); return; }
    authDialog.close(); hooks.render();
  } catch (failure) {
    if (S.authMode === "ticket") S.pendingTicket = null;
    error.textContent = failure.status === 401 ? (S.authMode === "ticket" ? "This sign-in link expired or was already used. Run \"rawaq open\" for a new one." : t("invalidCredentials")) : failure.message;
    error.classList.remove("hidden");
  }
  finally { if (button.isConnected) { button.disabled = false; button.textContent = t("signIn"); } }
}

export function acceptSession(session) {
  S.csrfToken = session.csrfToken;
  S.authState = { tenantId: session.user.tenantId, user: session.user, mustChangePassword: session.mustChangePassword === true };
  S.sessionVerified = true;
  updateAccountButton();
  queueMicrotask(() => void hooks.afterSignIn());
}

export function showForcedPasswordChange() {
  if (authDialog.open && authDialog.querySelector("#forced-password-form")) return;
  authDialog.innerHTML = `<img class="auth-brand" src="/assets/rawaq-ai-logo-${S.theme}.svg" alt="RawaQ AI Platform" /><h2>Change your temporary password</h2><p>Choose a new password to continue to your workspace.</p><form class="auth-form" id="forced-password-form"><label>New password<input name="newPassword" type="password" minlength="12" maxlength="1024" required autocomplete="new-password" /></label><label>Confirm new password<input name="confirmPassword" type="password" minlength="12" maxlength="1024" required autocomplete="new-password" /></label><p class="auth-error hidden" id="forced-password-error"></p><button class="primary-button auth-submit" type="submit">Save password</button></form>`;
  addPasswordToggles(authDialog);
  authDialog.querySelector("#forced-password-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    const error = authDialog.querySelector("#forced-password-error");
    if (values.newPassword !== values.confirmPassword) { error.textContent = "Passwords do not match."; error.classList.remove("hidden"); return; }
    const button = form.querySelector("button[type=submit]"); button.disabled = true;
    try { const session = await apiRequest("/api/v1/auth/password", { method: "POST", body: { newPassword: values.newPassword } }); acceptSession(session); authDialog.close(); hooks.render(); }
    catch (failure) { error.textContent = failure.message; error.classList.remove("hidden"); }
    finally { if (button.isConnected) button.disabled = false; }
  });
  if (!authDialog.open) authDialog.showModal();
}

export async function checkApiHealth() {
  const labels = document.querySelectorAll(".api-status span");
  const indicators = document.querySelectorAll(".api-status i");
  try {
    const response = await fetch(API_BASE === "" ? "/api-health" : `${API_BASE}/health`, { signal: AbortSignal.timeout(2500) });
    const status = await response.json();
    S.apiHealth = response.ok && status.checks?.database === true;
  } catch { S.apiHealth = false; }
  labels.forEach((label) => { label.textContent = t(S.apiHealth ? "apiOnline" : "apiOffline"); });
  indicators.forEach((indicator) => indicator.classList.toggle("online", S.apiHealth));
  const serviceStates = document.querySelectorAll(".status-panel .service-state");
  for (const index of [0, 1]) {
    if (!serviceStates[index]) continue;
    serviceStates[index].textContent = t(S.apiHealth ? "connected" : "unavailableShort");
    serviceStates[index].classList.toggle("online", S.apiHealth);
  }
  document.querySelector(".status-panel .status-dot")?.classList.toggle("online", S.apiHealth);
}

export async function restoreSession() {
  try {
    await ensureCsrf();
    const current = await apiRequest("/api/v1/auth/me");
    S.authState = { tenantId: current.tenantId, user: { id: current.userId, tenantId: current.tenantId, username: current.username }, mustChangePassword: current.mustChangePassword === true };
    S.sessionVerified = true; if (authDialog.open && S.authMode !== "ticket") authDialog.close(); hooks.render(); void hooks.afterSignIn();
  } catch {
    S.authState = null;
    if (await signInLocally()) return;
    S.sessionVerified = true; updateAccountButton(); hooks.render();
  }
}

// On this computer the console opens without a sign-in form: the local web server hands out a
// single-use ticket (only to a browser on this machine), and the ticket starts the owner's session.
export async function signInLocally() {
  try {
    let ticket = S.pendingTicket?.ticket;
    if (!ticket) {
      const response = await fetch("/local-sign-in", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) return false;
      ticket = (await response.json()).ticket;
    }
    if (typeof ticket !== "string" || !ticket) return false;
    await ensureCsrf();
    const session = await apiRequest("/api/v1/auth/ticket", { method: "POST", body: { ticket } });
    S.pendingTicket = null;
    acceptSession(session);
    if (authDialog.open) authDialog.close();
    hooks.render();
    return true;
  } catch { S.pendingTicket = null; return false; }
}

export const API_BASE = window.RAWAQ_API_BASE ?? localStorage.getItem("rawaq-api-url") ?? "http://127.0.0.1:3000";

export async function ensureCsrf() {
  const result = await apiRequest("/api/v1/auth/csrf");
  S.csrfToken = result.csrfToken;
}

export async function apiRequest(path, options = {}) {
  const method = options.method || "GET";
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && path !== "/api/v1/auth/csrf" && !S.csrfToken) await ensureCsrf();
  const headers = { ...(options.body !== undefined ? { "content-type": "application/json" } : {}), ...(["POST", "PUT", "PATCH", "DELETE"].includes(method) && S.csrfToken ? { "x-csrf-token": S.csrfToken } : {}), ...options.headers };
  let response;
  try { response = await fetch(`${API_BASE}${path}`, { method, headers, credentials: "include", ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}) }); }
  catch { throw Object.assign(new Error("The platform is not reachable. Check that it is running."), { status: 0 }); }
  const body = await response.json().catch(() => ({}));
  if (response.status === 403 && /csrf/i.test(String(body.message ?? body.error?.message ?? "")) && !options.csrfRetried && path !== "/api/v1/auth/csrf") { S.csrfToken = ""; return apiRequest(path, { ...options, csrfRetried: true }); }
  if (!response.ok) { const raw = body.message || body.error?.message || t("requestFailed");
    const text = /^[A-Z0-9_]+$/.test(raw) ? raw.charAt(0) + raw.slice(1).toLowerCase().replaceAll("_", " ") + "." : raw;
    const error = new Error(response.status === 429 ? "Too many requests. Wait a moment and try again." : text); error.status = response.status; throw error; }
  return body;
}

export function bindRouteButtons() { content.querySelectorAll("[data-route]").forEach((button) => button.addEventListener("click", () => navigate(`/${button.dataset.route}`))); }

export function escapeHtml(value) { return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]); }

export const notices = [];
export function showToast(message) { notices.unshift({ text: String(message), at: Date.now() }); notices.length = Math.min(notices.length, 20); document.dispatchEvent(new CustomEvent("rawaq-notice")); toast.textContent = message; toast.classList.add("visible"); clearTimeout(S.toastTimer); S.toastTimer = setTimeout(() => toast.classList.remove("visible"), 4000); }
