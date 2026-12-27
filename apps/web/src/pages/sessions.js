import { apiRequest, content, escapeHtml, runtimePageHeader, showToast, t } from "../core.js";

function deviceName(ua) {
  const text = String(ua || ""); if (!text) return "Unknown device";
  const os = /Windows/.test(text) ? "Windows" : /Android/.test(text) ? "Android" : /iPhone|iPad/.test(text) ? "iOS" : /Mac OS X/.test(text) ? "macOS" : /Linux/.test(text) ? "Linux" : "Unknown system";
  const app = /Electron\//.test(text) ? "RawaQ AI Platform desktop app" : /Edg\//.test(text) ? "Edge" : /Chrome\//.test(text) ? "Chrome" : /Firefox\//.test(text) ? "Firefox" : /Safari\//.test(text) ? "Safari" : /curl|node|undici/i.test(text) ? "Command line" : "Unknown app";
  return `${app} on ${os}`;
}

export async function renderSessions() {
  content.innerHTML = `${runtimePageHeader("sessionsTitle", t("sessionsDesc"))}<section class="panel tasks-panel"><div class="table-wrap"><table class="data-table" id="session-table"><thead><tr><th>User</th><th>Device</th><th>Address</th><th>Signed in</th><th>Last active</th><th>Expires</th><th></th></tr></thead><tbody><tr><td colspan="7">${escapeHtml(t("loading"))}</td></tr></tbody></table></div></section>`;
  const body = content.querySelector("#session-table tbody");
  const when = (value) => value ? new Date(value).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" }) : "Not recorded";
  const refresh = async () => {
    const result = await apiRequest("/api/v1/admin/sessions"); if (!body.isConnected) return;
    const rows = [...result.items].sort((a, b) => new Date(b.lastUsedAt || b.createdAt) - new Date(a.lastUsedAt || a.createdAt));
    body.innerHTML = rows.length ? rows.map((x) => `<tr><td data-label="User"><strong>${escapeHtml(x.user.username)}</strong></td><td data-label="Device">${escapeHtml(deviceName(x.userAgent))}</td><td data-label="Address">${escapeHtml(x.ipAddress || "Unavailable")}</td><td data-label="Signed in">${escapeHtml(when(x.createdAt))}</td><td data-label="Last active">${escapeHtml(when(x.lastUsedAt))}</td><td data-label="Expires">${escapeHtml(when(x.expiresAt))}</td><td><button class="text-button session-revoke" data-id="${escapeHtml(x.id)}">Sign out</button></td></tr>`).join("") : `<tr><td colspan="7">No active sessions.</td></tr>`;
    body.querySelectorAll(".session-revoke").forEach((button) => button.addEventListener("click", async () => { if (!window.confirm("Sign this device out? It must sign in again.")) return; try { await apiRequest(`/api/v1/admin/sessions/${encodeURIComponent(button.dataset.id)}/revoke`, { method: "POST", body: {} }); showToast("Session ended"); await refresh(); } catch (error) { showToast(error.message); } }));
  };
  try { await refresh(); } catch (error) { body.innerHTML = `<tr><td colspan="7" class="error-state">${escapeHtml(error.message)}</td></tr>`; }
}

export { renderSessions as render };
