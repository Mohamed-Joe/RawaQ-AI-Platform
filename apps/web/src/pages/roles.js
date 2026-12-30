import { apiRequest, content, escapeHtml, runtimePageHeader, showToast, t } from "../core.js";

const PERMISSIONS = {
  "platform.manage": "Manage the whole platform: users, roles and settings",
  "provider.manage": "Add, edit and remove AI providers and their keys",
  "provider.activate": "Turn a provider or a model on or off",
  "agent.manage": "Create, test, enable and disable agents, skills and roles",
  "workflow.manage": "Create and run workflows",
  "execution.submit": "Send requests to models and run agent jobs",
  "execution.approve": "Approve actions that agents ask to run",
  "device.manage": "Pair and revoke computers",
  "project.read": "See projects (read only)",
  "workspace.manage": "Give projects access to folders on paired computers",
};
const describe = (key) => PERMISSIONS[key] || key;

export async function renderRoles() {
  content.innerHTML = `${runtimePageHeader("rolesTitle", t("rolesDesc"))}<section class="panel tasks-panel"><button class="primary-button" id="role-create-toggle">＋ ${escapeHtml(t("createRole"))}</button><form class="provider-create-form hidden" id="role-create-form"><label>${escapeHtml(t("roleName"))}<input name="name" minlength="2" maxlength="80" required placeholder="Support team" /></label><label>${escapeHtml(t("roleDescription"))}<input name="description" maxlength="500" placeholder="What people with this role do" /></label><fieldset class="perm-set"><legend>What can this role do?</legend><div id="perm-list" class="perm-list"></div><small>Tick only what the role needs. Users get the combined permissions of all their roles. You can assign a role to a user on the Users page.</small></fieldset><button class="primary-button" type="submit">${escapeHtml(t("createRole"))}</button></form><div class="provider-list" id="role-list">${escapeHtml(t("loading"))}</div></section>`;
  const form = content.querySelector("#role-create-form"); const list = content.querySelector("#role-list");
  const known = new Set(Object.keys(PERMISSIONS));
  const drawPerms = () => { content.querySelector("#perm-list").innerHTML = [...known].map((k) => `<label class="perm-item"><input type="checkbox" name="perm" value="${escapeHtml(k)}"/><span><strong>${escapeHtml(describe(k))}</strong><small>${escapeHtml(k)}</small></span></label>`).join(""); };
  const refresh = async () => {
    const result = await apiRequest("/api/v1/admin/roles");
    result.items.forEach((r) => r.permissionKeys.forEach((k) => known.add(k.key))); drawPerms();
    if (list.isConnected) list.innerHTML = result.items.length ? `<div class="rc-grid">${result.items.map((role) => `<article class="provider-card rc"><header><strong>${escapeHtml(role.name)}</strong><span class="pv-tier both">${role.permissionKeys.length} permissions</span></header><small>${escapeHtml(role.description || "")}</small><ul class="perm-summary">${role.permissionKeys.length ? role.permissionKeys.map((item) => `<li class="${item.effect === "DENY" ? "deny" : ""}">${item.effect === "DENY" ? "Cannot: " : ""}${escapeHtml(describe(item.key))}</li>`).join("") : "<li>No permissions</li>"}</ul></article>`).join("")}</div>` : `<p>${escapeHtml(t("noRoles"))}</p>`;
  };
  content.querySelector("#role-create-toggle").addEventListener("click", () => form.classList.toggle("hidden"));
  form.addEventListener("submit", async (event) => {
    event.preventDefault(); const values = new FormData(form); const permissions = values.getAll("perm").map((key) => ({ key: String(key), effect: "ALLOW" }));
    if (!permissions.length) { showToast("Tick at least one permission"); return; }
    try { await apiRequest("/api/v1/admin/roles", { method: "POST", body: { name: values.get("name"), description: values.get("description") || "", permissions } }); form.reset(); form.classList.add("hidden"); showToast("Role created"); await refresh(); } catch (error) { showToast(error.message); }
  });
  try { await refresh(); } catch (error) { list.innerHTML = `<p class="error-state">${escapeHtml(error.message)}</p>`; }
}

export { renderRoles as render };
