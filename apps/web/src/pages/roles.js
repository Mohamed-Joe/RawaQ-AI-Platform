import { apiRequest, content, escapeHtml, runtimePageHeader, showToast, t } from "../core.js";

export async function renderRoles() {
  content.innerHTML = `${runtimePageHeader("rolesTitle", t("rolesDesc"))}<section class="panel tasks-panel"><button class="primary-button" id="role-create-toggle">＋ ${escapeHtml(t("createRole"))}</button><form class="provider-create-form hidden" id="role-create-form"><label>${escapeHtml(t("roleName"))}<input name="name" minlength="2" maxlength="80" required /></label><label>${escapeHtml(t("roleDescription"))}<input name="description" maxlength="500" /></label><label>${escapeHtml(t("permissionKeys"))}<input name="permissions" placeholder="project.read, workflow.manage" /></label><button class="primary-button" type="submit">${escapeHtml(t("createRole"))}</button></form><div class="provider-list" id="role-list">${escapeHtml(t("loading"))}</div></section>`;
  const form = content.querySelector("#role-create-form"); const list = content.querySelector("#role-list");
  const refresh = async () => { const result = await apiRequest("/api/v1/admin/roles"); if (list.isConnected) list.innerHTML = result.items.length ? result.items.map((role) => `<article class="provider-card"><strong>${escapeHtml(role.name)}</strong><small>${escapeHtml(role.description || "")}</small><p>${escapeHtml(role.permissionKeys.map((item) => `${item.effect}: ${item.key}`).join(" · ") || "No permissions")}</p></article>`).join("") : `<p>${escapeHtml(t("noRoles"))}</p>`; };
  content.querySelector("#role-create-toggle").addEventListener("click", () => form.classList.toggle("hidden"));
  form.addEventListener("submit", async (event) => { event.preventDefault(); const values = Object.fromEntries(new FormData(form)); const permissions = String(values.permissions || "").split(",").map((key) => key.trim()).filter(Boolean).map((key) => ({ key, effect: "ALLOW" })); try { await apiRequest("/api/v1/admin/roles", { method: "POST", body: { name: values.name, description: values.description, permissions } }); form.reset(); await refresh(); } catch (error) { showToast(error.message); } });
  try { await refresh(); } catch (error) { list.innerHTML = `<p class="error-state">${escapeHtml(error.message)}</p>`; }
}

export { renderRoles as render };
