import { S, apiRequest, content, escapeHtml, openAuth, runtimePageHeader, showToast } from "../core.js";
import { providerLogo } from "../logo-chip.js";

const CAPABILITIES = [["TEXT_GENERATION", "Text"], ["REASONING", "Reasoning"], ["CODE_GENERATION", "Code"], ["VISION", "Images in"]];
const MODES = [["BALANCED", "Balanced"], ["BEST_QUALITY", "Best quality"], ["BEST_SPEED", "Fastest"]];

export async function render() {
  content.innerHTML = `${runtimePageHeader("routingTitle", "How RawaQ AI Platform picks a free model for a request, and a way to try it without calling any provider.")}
    <section class="panel"><h2>How smart routing works</h2><ol class="route-steps"><li><strong>You send a request</strong> from a project, an agent, the terminal or any tool using the gateway with the model name <code>auto</code>.</li><li><strong>The router filters</strong> the models you enabled: free only, provider connection tested, and able to do what the task needs.</li><li><strong>It picks one</strong> by your preference (balanced, best quality or fastest) and sends the request through the gateway.</li><li><strong>If that provider fails or hits its free limit</strong>, it tries the next matching free model. It never moves to a paid model.</li></ol><p class="lv-note"><strong>It does not:</strong> call any model you did not enable, use paid models, or keep your prompts. If no model matches, you get a clear error instead of a guess.</p><div id="route-status" class="route-status"></div></section>
    <section class="panel" style="margin-top:16px"><h2>Routing rules</h2><ul class="lv-list" id="route-rules"><li><span>Only free models are considered</span></li><li><span>A request never falls back to a paid model</span></li><li><span>Only models you enabled, on providers that passed their connection test</span></li></ul></section>
    <section class="panel" style="margin-top:16px"><h2>Try a route</h2><form id="route-form" class="provider-create-form"><fieldset><legend>The task needs</legend>${CAPABILITIES.map(([k, l], i) => `<label class="route-cap"><input type="checkbox" name="cap" value="${k}" ${i === 0 ? "checked" : ""}/> ${l}</label>`).join(" ")}</fieldset>
      <label>Preference<select name="mode">${MODES.map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></label>
      <label>Smallest context window (tokens)<input name="ctx" type="number" min="1" value="1"/></label><button class="primary-button" type="submit">Preview route</button> <button class="secondary-button" type="button" id="route-run">Send a test message</button></form><p class="lv-note">Preview only shows which model would be chosen and calls nothing. Send a test message really runs it through the router in a project and shows the answer.</p><div id="route-result" aria-live="polite"></div></section>`;
  const form = content.querySelector("#route-form");
  if (!S.authState) { content.querySelector("#route-result").innerHTML = `<p class="lv-note">Sign in to preview a route.</p><button class="primary-button" id="route-signin">Sign in</button>`; content.querySelector("#route-signin").addEventListener("click", () => openAuth("login")); form.querySelector("button").disabled = true; return; }
  const friendly = (m) => /NO_COMPATIBLE_MODEL|NO_MODEL|No free model/i.test(m || "") ? "No enabled free model matches this task. Open Providers and run Test connection, then enable a model in Models. A connection test is valid for 5 minutes." : (m || "No free model matches.");
  const mode = () => form.mode.value;
  (async () => {
    const box = content.querySelector("#route-status");
    try {
      const [ps, ms] = await Promise.all([apiRequest("/api/v1/providers"), apiRequest("/api/v1/models")]);
      const enabled = ms.items.filter((m) => m.availability === "AVAILABLE").length;
      box.innerHTML = `<p class="route-ready ${enabled ? "ok" : "bad"}"><strong>${enabled ? "Ready" : "Not ready yet"}</strong>: ${ps.items.length} provider${ps.items.length === 1 ? "" : "s"} connected, ${enabled} model${enabled === 1 ? "" : "s"} available for routing.${enabled ? "" : " Connect a provider on the <a href=\"/providers\">Providers</a> page and enable a free model on the <a href=\"/models\">Models</a> page."}</p>`;
    } catch (error) { box.textContent = error.message; }
  })();
  content.querySelector("#route-run")?.addEventListener("click", async () => {
    const out = content.querySelector("#route-result");
    const capabilities = [...form.querySelectorAll("input[name=cap]:checked")].map((c) => c.value);
    if (!capabilities.length) { out.innerHTML = `<p class="lv-note">Choose at least one capability.</p>`; return; }
    out.innerHTML = `<p class="lv-note">Running through the router…</p>`;
    try {
      const projects = (await apiRequest("/api/v1/projects")).items;
      if (!projects.length) { out.innerHTML = `<p class="lv-note">Create a project first. Requests run inside a project.</p>`; return; }
      const r = await apiRequest(`/api/v1/projects/${encodeURIComponent(projects[0].id)}/ai/execute`, { method: "POST", body: { selection: { capabilities, routeMode: mode(), minimumContext: Number(form.ctx.value) || 1 }, operation: "CHAT", messages: [{ role: "user", content: "Reply with one short sentence confirming that routing works." }], parameters: {}, requestId: `route-test-${crypto.randomUUID()}`, maxFallbacks: 2 } });
      out.innerHTML = `<article class="provider-card route-pick"><div class="route-head">${providerLogo(r.providerKey, 40)}<div><strong>${escapeHtml(r.modelKey)}</strong><small>${escapeHtml(r.providerKey)} answered in project ${escapeHtml(projects[0].name)}</small></div></div><pre>${escapeHtml(typeof r.output === "string" ? r.output : JSON.stringify(r.output, null, 2))}</pre></article>`;
    } catch (error) { out.innerHTML = `<p class="lv-note">${escapeHtml(friendly(error.message))}</p>`; }
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const out = content.querySelector("#route-result");
    const capabilities = [...form.querySelectorAll("input[name=cap]:checked")].map((c) => c.value);
    if (!capabilities.length) { out.innerHTML = `<p class="lv-note">Choose at least one capability.</p>`; return; }
    try {
      const r = await apiRequest("/api/v1/models/route-preview", { method: "POST", body: { selection: { capabilities, routeMode: form.mode.value, minimumContext: Number(form.ctx.value) || 1 } } });
      out.innerHTML = `<article class="provider-card route-pick"><div class="route-head">${providerLogo(r.providerKey, 40)}<div><strong>${escapeHtml(r.modelKey)}</strong><small>${escapeHtml(r.providerKey)}</small></div></div>${(r.reasons || []).length ? `<ul>${r.reasons.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>` : ""}</article>`;
    } catch (error) { out.innerHTML = `<p class="lv-note">${escapeHtml(friendly(error.message))}</p>`; }
  });
}
