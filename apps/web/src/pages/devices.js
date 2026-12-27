import { S, apiRequest, content, escapeHtml, runtimePageHeader, showToast, t } from "../core.js";

export async function renderDevices() {
  content.innerHTML = `${runtimePageHeader("devices", "Computers paired with this platform. It does: lets a project run approved file jobs on that computer. It does not: run anything unless you grant it a project, and it never receives your provider keys. Revoke it any time.")}<section class="panel tasks-panel"><button class="primary-button" id="runtime-pair">＋ ${escapeHtml(t("pairDevice"))}</button><div id="runtime-pair-result"></div><div class="provider-list" id="runtime-device-list">${escapeHtml(t("loading"))}</div></section>`;
  if (!S.authState) { content.querySelector("#runtime-device-list").textContent = t("runtimeNeedsSignIn"); return; }
  const list = content.querySelector("#runtime-device-list");
  const refresh = async () => {
    const result = await apiRequest("/api/v1/runtime/devices");
    if (!list.isConnected) return;
    list.innerHTML = result.items.length ? result.items.map((d) => `<article class="provider-card"><strong>${escapeHtml(d.name)}</strong><small>${escapeHtml(d.operatingSystem)} · ${escapeHtml(d.architecture)} · v${escapeHtml(d.runtimeVersion)} · ${escapeHtml(d.connectionStatus)}</small><small>${escapeHtml(d.allowedProjectIds.join(", ") || "No project grants")}</small>${d.status !== "REVOKED" ? `<button class="text-button runtime-revoke" data-id="${escapeHtml(d.id)}">${escapeHtml(t("revoke"))}</button>` : ""}</article>`).join("") : `<p>${escapeHtml(t("noDevices"))}</p>`;
    list.querySelectorAll(".runtime-revoke").forEach((button) => button.addEventListener("click", async () => { try { await apiRequest(`/api/v1/runtime/devices/${encodeURIComponent(button.dataset.id)}/revoke`, { method: "POST", body: {} }); await refresh(); } catch (error) { showToast(error.message); } }));
  };
  content.querySelector("#runtime-pair").addEventListener("click", async () => {
    try { const issued = await apiRequest("/api/v1/runtime/pairings", { method: "POST", body: {} }); content.querySelector("#runtime-pair-result").innerHTML = `<p>${escapeHtml(t("pairingCode"))} — ${escapeHtml(t("expires"))}: ${escapeHtml(issued.expiresAt)}</p><code>${escapeHtml(issued.pairingCode)}</code><p>On the computer you want to pair, start the RawaQ AI Platform Runtime as a normal (not root) Linux user with <code>RAWAQ_API_URL</code> set to this platform's API address and <code>RAWAQ_PAIRING_CODE</code> set to the code above. The code works once and is not shown again. The device appears here as ONLINE within a few seconds. Windows and macOS are not supported yet.</p>`; }
    catch (error) { showToast(error.message); }
  });
  try { await refresh(); } catch (error) { list.textContent = error.message; }
}

export { renderDevices as render };
