import { S, apiRequest, content, escapeHtml, runtimePageHeader, t } from "../core.js";

export async function renderWorkspaces() {
  content.innerHTML = `${runtimePageHeader("workspaces", "Folders on a paired device that a project may use. It does: limits a project to the folders and the read, write, delete and execute rights you grant. It does not: show or upload real paths; the device keeps those private.")}<section class="panel section-status"><p>${escapeHtml(t("workspaceBindingLimit"))}</p><div class="provider-list" id="runtime-workspace-list">${escapeHtml(t("loading"))}</div></section>`;
  const list = content.querySelector("#runtime-workspace-list");
  if (!S.authState) { list.textContent = t("runtimeNeedsSignIn"); return; }
  try { const result = await apiRequest("/api/v1/runtime/workspaces"); if (list.isConnected) list.innerHTML = result.items.length ? result.items.map((w) => `<article class="provider-card"><strong>${escapeHtml(w.name)}</strong><small>${escapeHtml(t("project"))}: ${escapeHtml(w.projectId)} · ${escapeHtml(t("device"))}: ${escapeHtml(w.deviceId)}</small><small>${escapeHtml(w.rootAlias)} · read ${w.canRead ? "on" : "off"} · write ${w.canWrite ? "on" : "off"} · delete ${w.canDelete ? "on" : "off"} · execute ${w.canExecute ? "on" : "off"} · ${escapeHtml(w.status)}</small></article>`).join("") : `<p>${escapeHtml(t("noWorkspaces"))}</p>`; }
  catch (error) { list.textContent = error.message; }
}

export { renderWorkspaces as render };
