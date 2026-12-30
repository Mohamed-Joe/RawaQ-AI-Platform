import { S, apiRequest, content, escapeHtml, openAuth, renderSection, showToast, t } from "../core.js";

export async function renderWorkflows() {
  renderSection("workflows", t("workflowsTitle"), "▷");
  content.querySelector(".info-panel")?.remove();
  const section = content.querySelector(".section-status");
  if (!S.authState) { section.innerHTML = `<h2>${"Sign in to manage workflows"}</h2><button class="primary-button" id="workflow-sign-in">${escapeHtml(t("signIn"))}</button>`; section.querySelector("#workflow-sign-in").addEventListener("click", () => openAuth("login")); return; }
  section.innerHTML = `<div class="wf-bar"><label class="pvf"><span>Project</span><select id="workflow-project"><option value="">${escapeHtml(t("loading"))}</option></select></label><div id="workflow-actions"></div></div><div id="workflow-content"></div>`;
  const select = section.querySelector("#workflow-project"); const body = section.querySelector("#workflow-content");
  try {
    const projectsResult = await apiRequest("/api/v1/projects");
    if (!section.isConnected) return;
    select.innerHTML = projectsResult.items.map((project) => `<option value="${escapeHtml(project.id)}">${escapeHtml(project.name)}</option>`).join("");
    if (!projectsResult.items.length) { body.textContent = "Create a project before configuring workflows."; return; }
    const load = async () => {
      const result = await apiRequest(`/api/v1/projects/${encodeURIComponent(select.value)}/workflows`);
      if (!section.isConnected) return;
      section.querySelector("#workflow-actions").innerHTML = `<button class="primary-button" id="workflow-create">＋ Create approval workflow</button>`;
      body.innerHTML = `${result.items.length ? `<div class="wf-grid">${result.items.map((workflow) => `<article class="provider-card wfc"><header><strong>${escapeHtml(workflow.definition.name)}</strong><span class="pv-tier ${workflow.status === "ACTIVE" ? "free" : "paid"}">${escapeHtml(workflow.status)}</span></header><small>${escapeHtml(workflow.key)} · v${escapeHtml(workflow.version)}</small>${workflow.status === "ACTIVE" ? `<button class="text-button workflow-run" data-id="${escapeHtml(workflow.id)}">${"Run"}</button>` : ""}</article>`).join("")}</div>` : `<p class="pd-empty">No saved workflow definitions yet.</p>`}`;
      section.querySelector("#workflow-create").addEventListener("click", async () => {
        const suffix = crypto.randomUUID().slice(0, 8);
        try {
          const created = await apiRequest(`/api/v1/projects/${encodeURIComponent(select.value)}/workflows`, { method: "POST", body: { key: `approval-${suffix}`, name: "Approval and completion", version: "1.0.0", steps: [{ id: "approval", name: "Approval", type: "APPROVAL", config: {}, dependsOn: [], retryLimit: 0, timeoutMs: 120000 }, { id: "complete", name: "Complete", type: "WAIT", config: { waitMs: 0 }, dependsOn: ["approval"], retryLimit: 0, timeoutMs: 5000 }] } });
          await apiRequest(`/api/v1/projects/${encodeURIComponent(select.value)}/workflows/${encodeURIComponent(created.id)}/activate`, { method: "POST", body: {} }); showToast("Workflow saved and activated"); await load();
        } catch (error) { showToast(error.message); }
      });
      body.querySelectorAll(".workflow-run").forEach((button) => button.addEventListener("click", async () => {
        try {
          const projectId = encodeURIComponent(select.value);
          const run = await apiRequest(`/api/v1/projects/${projectId}/workflow-runs`, { method: "POST", body: { workflowId: button.dataset.id, input: {}, idempotencyKey: crypto.randomUUID() } });
          if (run.status === "WAITING_FOR_APPROVAL") {
            const pending = await apiRequest(`/api/v1/projects/${projectId}/workflow-runs/${encodeURIComponent(run.runId)}/approvals`);
            const approval = pending.items.find((item) => item.status === "PENDING");
            if (approval) {
              body.insertAdjacentHTML("afterbegin", `<article class="provider-card" id="workflow-pending-approval"><strong>${"Approval required"}</strong><small>${escapeHtml(run.runId)}</small><button class="primary-button" id="workflow-approve">${"Approve and resume"}</button></article>`);
              body.querySelector("#workflow-approve").addEventListener("click", async () => { try { await apiRequest(`/api/v1/projects/${projectId}/workflow-approvals/${encodeURIComponent(approval.id)}`, { method: "POST", body: { decision: "APPROVED" } }); const finished = await apiRequest(`/api/v1/projects/${projectId}/workflow-runs/${encodeURIComponent(run.runId)}/resume`, { method: "POST", body: {} }); showToast(`${"Run completed"}: ${finished.status}`); } catch (error) { showToast(error.message); } });
            }
          } else showToast(`${"Run status"}: ${run.status}`);
        }
        catch (error) { showToast(error.message); }
      }));
    };
    select.addEventListener("change", () => { void load().catch((error) => { body.textContent = error.message; }); });
    if (select.value) await load();
  } catch (error) { if (section.isConnected) section.insertAdjacentHTML("beforeend", `<p class="error-state">${escapeHtml(error.message)}</p>`); }
}

export { renderWorkflows as render };
