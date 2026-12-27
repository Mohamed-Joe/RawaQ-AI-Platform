// Verify and enable one free model. The owner supplies what the platform cannot prove itself: documentation, size limits, quota and privacy approval.
import { apiRequest, escapeHtml, showToast } from "./core.js";

const CAPS = [["TEXT_GENERATION", "Text"], ["REASONING", "Reasoning"], ["CODE_GENERATION", "Code"], ["STRUCTURED_OUTPUT", "Structured output"], ["TOOL_CALLING", "Tool calling"]];

export function openEnableDialog(provider, model, onDone) {
  const isOR = provider.key === "openrouter";
  const dlg = document.createElement("dialog");
  dlg.className = "me-dialog";
  dlg.innerHTML = `<form method="dialog" class="st-form" id="me-form"><h3>Verify and enable</h3><p class="st-note"><strong>${escapeHtml(model.displayName || model.modelId)}</strong><br/>${escapeHtml(model.modelId)}</p>
    <label class="af-field"><span>Official documentation link</span><input name="doc" type="url" required value="${isOR ? `https://openrouter.ai/${escapeHtml(model.modelId)}` : ""}"/></label>
    <div class="me-two"><label class="af-field"><span>Context window (tokens)</span><input name="ctx" type="number" min="1" required value="${model.contextWindow || ""}"/></label><label class="af-field"><span>Max output (tokens)</span><input name="out" type="number" min="1" required value="${model.maxOutputTokens || ""}"/></label></div>
    <fieldset class="me-caps"><legend>What it can do</legend>${CAPS.map(([k, l]) => `<label><input type="checkbox" name="cap" value="${k}" ${k === "TEXT_GENERATION" ? "checked" : ""}/> ${l}</label>`).join("")}</fieldset>
    <div class="me-two"><label class="af-field"><span>Requests per minute</span><input name="rpm" type="number" min="1" value="${isOR ? 20 : ""}"/></label><label class="af-field"><span>Requests per day</span><input name="rpd" type="number" min="1" value="${isOR ? 50 : ""}"/></label></div>
    <p class="st-note">${isOR ? "OpenRouter's documented free limits: 20 per minute, and 50 per day (1,000 per day if you bought at least 10 credits). The platform stops requests at these limits." : "Enter the free limits the provider documents. At least one is required."}</p>
    <label class="me-check"><input type="checkbox" name="privacy" required/> I checked that this provider's data and privacy terms are acceptable for this free model. Free models may keep prompts.</label>
    <p class="pd-msg" id="me-msg" role="status"></p>
    <div class="ag-actions"><button class="primary-button" type="submit">Verify and enable</button><button class="text-button" type="button" id="me-cancel">Cancel</button></div></form>`;
  document.body.append(dlg); dlg.showModal();
  const close = () => { dlg.close(); dlg.remove(); };
  dlg.querySelector("#me-cancel").addEventListener("click", close);
  dlg.addEventListener("cancel", () => dlg.remove());
  dlg.querySelector("#me-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.currentTarget, msg = f.querySelector("#me-msg"), btn = f.querySelector("button[type=submit]");
    const quota = {}; if (f.elements.rpm.value) quota.requestsPerMinute = Number(f.elements.rpm.value); if (f.elements.rpd.value) quota.requestsPerDay = Number(f.elements.rpd.value);
    const capabilities = [...f.querySelectorAll("[name=cap]:checked")].map((c) => c.value);
    if (!Object.keys(quota).length) { msg.className = "pd-msg bad"; msg.textContent = "Enter at least one free limit."; return; }
    if (!capabilities.length) { msg.className = "pd-msg bad"; msg.textContent = "Choose at least one capability."; return; }
    btn.disabled = true; msg.className = "pd-msg warn";
    const step = async (text, fn) => { msg.textContent = text; return fn(); };
    try {
      const policy = await apiRequest("/api/v1/model-policies");
      if (!policy.freeModelsEnabled) await step("Turning on free models…", () => apiRequest("/api/v1/model-policies", { method: "PUT", body: { ...policy, freeModelsEnabled: true } }));
      await step("Checking the provider…", () => apiRequest(`/api/v1/providers/${encodeURIComponent(provider.id)}/test-connection`, { method: "POST", body: {} }));
      await step("Saving limits…", () => apiRequest(`/api/v1/providers/${encodeURIComponent(provider.id)}/models`, { method: "POST", body: {
        modelId: model.modelId, displayName: model.displayName || model.modelId, contextWindow: Number(f.elements.ctx.value), maxOutputTokens: Number(f.elements.out.value),
        inputModalities: model.inputModalities || ["text"], outputModalities: model.outputModalities || ["text"], capabilities, features: {},
        billingMode: "FREE_LIMITED", freeTierStatus: "VERIFIED_LIMITED", quota, privacyApproved: true, officialDocumentationUrl: f.elements.doc.value,
      } }));
      await step("Turning the model on…", () => apiRequest(`/api/v1/providers/${encodeURIComponent(provider.id)}/models/${encodeURIComponent(model.modelId)}/enable`, { method: "POST", body: {} }));
      showToast("Model is on"); close(); onDone?.();
    } catch (error) { msg.className = "pd-msg bad"; msg.textContent = error.message; btn.disabled = false; }
  });
}
