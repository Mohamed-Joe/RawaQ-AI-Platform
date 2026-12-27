import { apiRequest, content, escapeHtml, runtimePageHeader, showToast, t } from "../core.js";

export async function renderSessions() {
  content.innerHTML = `${runtimePageHeader("sessionsTitle", t("sessionsDesc"))}<section class="panel tasks-panel"><div class="provider-list" id="session-list">${escapeHtml(t("loading"))}</div></section>`;
  const list = content.querySelector("#session-list");
  const refresh = async () => { const result = await apiRequest("/api/v1/admin/sessions"); if (!list.isConnected) return; list.innerHTML = result.items.length ? result.items.map((session) => `<article class="provider-card"><strong>${escapeHtml(session.user.username)}</strong><small>${escapeHtml(session.id)} · created ${escapeHtml(new Date(session.createdAt).toLocaleString("en"))} · last activity ${escapeHtml(session.lastUsedAt ? new Date(session.lastUsedAt).toLocaleString("en") : "not yet recorded")} · expires ${escapeHtml(new Date(session.expiresAt).toLocaleString("en"))}</small><small>${escapeHtml(session.ipAddress || "Address unavailable")} · ${escapeHtml(session.userAgent || "Device details unavailable")}</small><button class="text-button session-revoke" data-id="${escapeHtml(session.id)}">${escapeHtml(t("sessionRevoked"))}</button></article>`).join("") : `<p>${escapeHtml(t("emptyRecords"))}</p>`; list.querySelectorAll(".session-revoke").forEach((button) => button.addEventListener("click", async () => { try { await apiRequest(`/api/v1/admin/sessions/${encodeURIComponent(button.dataset.id)}/revoke`, { method: "POST", body: {} }); await refresh(); } catch (error) { showToast(error.message); } })); };
  try { await refresh(); } catch (error) { list.innerHTML = `<p class="error-state">${escapeHtml(error.message)}</p>`; }
}

export { renderSessions as render };
