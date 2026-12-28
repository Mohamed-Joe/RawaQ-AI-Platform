// Provider and model dashboard: every value shown comes from a recorded test, never from a catalog.
import { apiRequest, escapeHtml, showToast } from "./core.js";

const label = (value) => String(value ?? "—").replaceAll("_", " ");
const when = (value) => (value ? new Date(value).toLocaleString() : "never");
const button = (action, text, data) => `<button type="button" class="text-button" data-ms="${action}" ${data}>${text}</button>`;

export async function renderModelStatus(root) {
  root.innerHTML = `<p class="pd-note">Loading…</p>`;
  let items;
  try { items = (await apiRequest("/api/v1/models/classification")).items; }
  catch (error) { root.innerHTML = `<p class="error-state">${escapeHtml(error.message)}</p>`; return; }
  const state = { provider: "", filter: "", query: "" };
  const summary = (p) => `<li><strong>${escapeHtml(p.name)}</strong><small>${p.lastErrorCode ? `Connection failed: ${escapeHtml(p.lastErrorCode)}` : p.lastSuccessfulTest ? "Connected" : "Not tested"} · ${p.discovered} models · ${p.freeVerified} free verified · ${p.paidVerified} paid verified · ${p.unavailable} unavailable · success ${p.successRate === null ? "—" : `${p.successRate}%`} · last test ${escapeHtml(when(p.lastTestedAt))}</small>
    <label class="pd-note"><input type="checkbox" data-nocharge="${escapeHtml(p.id)}" ${p.noChargeAccount ? "checked" : ""}/> This account cannot be charged (no payment method, no credit), so unpriced models may be tested</label>
    <span>${button("connect", "Test connection / refresh models", `data-p="${escapeHtml(p.id)}"`)} ${button("verify", "Test up to 5 models", `data-p="${escapeHtml(p.id)}"`)}</span></li>`;
  root.innerHTML = `<ul class="st-list">${items.map(summary).join("")}</ul>
    <div class="mdl-bar"><input class="pv-search" type="search" data-f="query" placeholder="Search models" aria-label="Search models"/>
    <select data-f="provider" aria-label="Provider"><option value="">All providers</option>${items.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join("")}</select>
    <select data-f="filter" aria-label="State"><option value="">All states</option><option value="eligible">Free verified</option><option value="paid">Paid</option><option value="unavailable">Unavailable</option><option value="unverified">Unverified</option></select></div>
    <ul class="st-list" data-rows></ul>`;
  const matches = (m) => !state.filter || (state.filter === "eligible" ? m.freeEligibility === "eligible" : state.filter === "paid" ? m.pricingStatus === "paid_verified" || m.billingMode === "PAY_PER_TOKEN" : state.filter === "unavailable" ? m.availabilityStatus.endsWith("unavailable") : m.pricingStatus === "unverified");
  const row = (p, m) => {
    const data = `data-p="${escapeHtml(p.id)}" data-m="${escapeHtml(m.modelId)}"`;
    const capabilities = Object.entries(m.capabilityStatus ?? {}).map(([name, status]) => `${label(name).toLowerCase()}: ${String(status).toLowerCase()}`).join(" · ");
    return `<li><strong>${escapeHtml(m.displayName || m.modelId)}</strong><small>${escapeHtml(p.name)} · price ${escapeHtml(label(m.pricingStatus))} · free use ${escapeHtml(label(m.freeEligibility))} · ${escapeHtml(label(m.availabilityStatus))} · last result ${escapeHtml(label(m.verificationStatus))}${m.lastFailureCode ? ` (${escapeHtml(m.lastFailureCode)})` : ""}</small>
      <small>${capabilities ? escapeHtml(capabilities) : "No capability tested"} · ${m.latencyMs === null ? "—" : `${m.latencyMs} ms`} · ${escapeHtml(when(m.lastTestedAt))}${m.nextTestAt ? ` · retry after ${escapeHtml(when(m.nextTestAt))}` : ""}</small>
      <span>${m.testable ? button("test", m.verificationStatus === "not_tested" ? "Test model" : "Test again", data) : `<small>Not tested: no guaranteed free route</small>`} ${button(m.enabled ? "disable" : "enable", m.enabled ? "Disable" : "Enable", data)} ${button("history", "History", data)}</span><small data-history></small></li>`;
  };
  const draw = () => {
    const rows = items.filter((p) => !state.provider || p.id === state.provider)
      .flatMap((p) => p.models.filter((m) => matches(m) && (!state.query || `${m.displayName} ${m.modelId}`.toLowerCase().includes(state.query))).map((m) => [p, m]));
    root.querySelector("[data-rows]").innerHTML = rows.slice(0, 100).map(([p, m]) => row(p, m)).join("") + (rows.length > 100 ? `<li><small>${rows.length - 100} more: narrow the search.</small></li>` : rows.length ? "" : "<li><small>No models match.</small></li>");
  };
  root.querySelectorAll("[data-f]").forEach((field) => field.addEventListener("input", () => { state[field.dataset.f] = field.dataset.f === "query" ? field.value.trim().toLowerCase() : field.value; draw(); }));
  root.onchange = async (event) => {
    const box = event.target.closest("[data-nocharge]");
    if (!box) return;
    try { await apiRequest(`/api/v1/providers/${encodeURIComponent(box.dataset.nocharge)}/free-route`, { method: "PUT", body: { noChargeAccount: box.checked } }); await renderModelStatus(root); }
    catch (error) { box.checked = !box.checked; showToast(error.message); }
  };
  root.onclick = async (event) => {
    const target = event.target.closest("[data-ms]");
    if (!target) return;
    const { ms: action, p, m } = target.dataset;
    const base = `/api/v1/providers/${encodeURIComponent(p)}`;
    const model = `${base}/models/${encodeURIComponent(m ?? "")}`;
    target.disabled = true;
    try {
      if (action === "history") {
        const tests = (await apiRequest(`${model}/tests`)).items;
        target.closest("li").querySelector("[data-history]").textContent = tests.length ? tests.map((t) => `${when(t.testedAt)}: ${t.success ? "success" : `${t.category}${t.httpStatus ? ` HTTP ${t.httpStatus}` : ""}`}`).join(" | ") : "No tests yet.";
        target.disabled = false;
        return;
      }
      if (action === "connect") await apiRequest(`${base}/test-connection`, { method: "POST" });
      else if (action === "verify") await apiRequest(`${base}/verify`, { method: "POST", body: { models: 5 } });
      else if (action === "test") await apiRequest(`${model}/test`, { method: "POST" });
      else await apiRequest(`${model}/${action}`, { method: "POST" });
      await renderModelStatus(root);
    } catch (error) { target.disabled = false; showToast(error.message); }
  };
  draw();
}
