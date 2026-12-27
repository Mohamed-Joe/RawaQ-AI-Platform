import { S, apiRequest, content, escapeHtml, runtimePageHeader, t } from "../core.js";

export async function renderRuntimeJobs() {
  content.innerHTML = `${runtimePageHeader("executionsTitle", t("executionsDesc"))}<section class="panel tasks-panel"><p>Only jobs actually stored by the Runtime API are shown. This view does not launch OpenCode.</p><button class="text-button" id="runtime-job-refresh">${escapeHtml(t("refresh"))}</button><div class="provider-list" id="runtime-job-list">${escapeHtml(t("loading"))}</div></section>`;
  const list = content.querySelector("#runtime-job-list");
  if (!S.authState) { list.textContent = t("runtimeNeedsSignIn"); return; }
  const refresh = async () => { const result = await apiRequest("/api/v1/runtime/jobs"); if (list.isConnected) list.innerHTML = result.items.length ? result.items.map((job) => `<article class="provider-card"><strong>${escapeHtml(job.kind)} · ${escapeHtml(job.status)}</strong><small>${escapeHtml(job.id)} · ${escapeHtml(job.projectId)}</small></article>`).join("") : `<p>${escapeHtml(t("noData"))}</p>`; };
  content.querySelector("#runtime-job-refresh").addEventListener("click", () => refresh().catch((error) => { list.textContent = error.message; }));
  try { await refresh(); } catch (error) { list.textContent = error.message; }
}

export { renderRuntimeJobs as render };
