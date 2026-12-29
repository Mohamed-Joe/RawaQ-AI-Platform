// The paid tier: off until the owner enables it, authorizes spending, sets a monthly limit and prices a model.
import { apiRequest, escapeHtml, showToast } from "./core.js";

const URL_POLICY = "/api/v1/platform/model-policies";
const number = (form, name) => Number(form.elements[name].value);
const field = (label, name, attrs) => `<label class="af-field"><span>${label}</span><input name="${name}" required ${attrs}/></label>`;

export async function renderPaidPanel(body) {
  let policy, providers;
  try {
    policy = await apiRequest(URL_POLICY);
    providers = (await apiRequest("/api/v1/providers")).items.filter((p) => p.key.endsWith("-paid"));
  } catch { body.innerHTML = `<p class="pd-empty">Only the platform owner can manage paid models.</p>`; return; }
  const on = policy.paidModelsEnabled && policy.paidSpendingAuthorized && policy.monthlyCostLimit > 0;
  body.innerHTML = `<p class="st-note">${on ? "Paid requests are allowed up to the monthly limit." : "Paid requests are refused."} Spent this month: $${Number(policy.paidSpentThisMonth).toFixed(4)}. Free requests never use a paid model.</p>
    <form class="st-form" data-paid="policy">
      <label><input type="checkbox" name="enabled" ${policy.paidModelsEnabled ? "checked" : ""}/> Enable paid models</label>
      <label><input type="checkbox" name="authorized" ${policy.paidSpendingAuthorized ? "checked" : ""}/> I authorize spending on my provider accounts</label>
      <label class="af-field"><span>Monthly limit (USD)</span><input name="limit" type="number" min="0.01" step="0.01" value="${escapeHtml(policy.monthlyCostLimit ?? "")}"/></label>
      <button class="primary-button" type="submit">Save</button>
    </form>
    <form class="st-form" data-paid="model">
      <label class="af-field"><span>Provider</span><select name="provider">${providers.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.displayName)}</option>`).join("")}</select></label>
      ${field("Model ID", "model", `maxlength="160"`)}
      ${field("Input price, USD per million tokens", "input", `type="number" min="0" step="any"`)}
      ${field("Output price, USD per million tokens", "output", `type="number" min="0" step="any"`)}
      ${field("Context window (tokens)", "context", `type="number" min="1" step="1"`)}
      ${field("Max output (tokens)", "maxOutput", `type="number" min="1" step="1"`)}
      ${field("Official pricing page", "docs", `type="url"`)}
      <label><input type="checkbox" name="privacy" required/> I approve sending my data to this provider</label>
      <button class="primary-button" type="submit" ${providers.length ? "" : "disabled"}>Price and turn on</button>
    </form>`;
  const submit = (kind, action) => body.querySelector(`[data-paid="${kind}"]`).addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    try { await action(form); await renderPaidPanel(body); } catch (error) { showToast(error.message); }
  });
  submit("policy", async (form) => {
    const { paidSpentThisMonth: _spent, ...current } = policy;
    await apiRequest(URL_POLICY, { method: "PUT", body: { ...current,
      paidModelsEnabled: form.elements.enabled.checked,
      paidSpendingAuthorized: form.elements.authorized.checked,
      monthlyCostLimit: form.elements.limit.value ? number(form, "limit") : null } });
    showToast("Saved");
  });
  submit("model", async (form) => {
    const provider = `/api/v1/providers/${encodeURIComponent(form.elements.provider.value)}`;
    await apiRequest(`${provider}/test-connection`, { method: "POST", body: {} }); // turning a paid model on needs a recent check
    const base = `${provider}/models/${encodeURIComponent(form.elements.model.value.trim())}`;
    await apiRequest(`${base}/pricing`, { method: "PUT", body: {
      inputPricePerMillion: number(form, "input"), outputPricePerMillion: number(form, "output"),
      contextWindow: number(form, "context"), maxOutputTokens: number(form, "maxOutput"),
      officialDocumentationUrl: form.elements.docs.value, privacyApproved: true } });
    await apiRequest(`${base}/enable`, { method: "POST", body: {} });
    showToast("Model is on in the paid tier");
  });
}
