// MCP servers: add a server over HTTP, SSE or a local command, then open a real session to check it and list its tools.
import { S, apiRequest, content, escapeHtml, showToast, t } from "../core.js";

const API = "/api/v1/mcp/servers";
const KINDS = { http: "HTTP (streamable)", sse: "SSE", stdio: "Local command" };
const ERRORS = {
  MCP_CONNECTION_FAILED: "Could not open a session with this server. Check the address, the sign-in header and the type.",
  MCP_STDIO_REFUSED_AS_ROOT: "A local command is not started while the platform runs as the administrator account.",
  MCP_LIMIT_REACHED: "The limit of 30 servers is reached.",
};
const fail = (error) => ERRORS[error.code] || ERRORS[String(error.message).toUpperCase().replace(/[^A-Z]+/g, "_").replace(/^_|_$/g, "")] || error.message;

export function render() {
  content.innerHTML = `<section class="page-heading"><div><div class="eyebrow">Platform</div><h1>MCP servers</h1><p class="lead">The Model Context Protocol lets a model use tools that an outside server offers. Add a server, then test it to confirm that the connection works.</p></div></section>
    <section class="panel"><h2>Add a server</h2>
      <form class="st-form" id="mcp-form">
        <label class="af-field"><span>Name</span><input name="name" required minlength="2" maxlength="80" placeholder="My tools"/></label>
        <label class="af-field"><span>Connection type</span><select name="transport"><option value="http">${KINDS.http}</option><option value="sse">${KINDS.sse}</option><option value="stdio">${KINDS.stdio}</option></select></label>
        <label class="af-field" data-for="net"><span>Server address</span><input name="url" type="url" placeholder="https://example.com/mcp"/></label>
        <label class="af-field" data-for="net"><span>Sign-in header name (optional)</span><input name="header" maxlength="80" placeholder="Authorization"/></label>
        <label class="af-field" data-for="net"><span>Sign-in header value (optional)</span><input name="value" type="password" autocomplete="off" maxlength="2000" placeholder="Bearer …"/></label>
        <label class="af-field hidden" data-for="cmd"><span>Command</span><input name="command" maxlength="300" placeholder="npx"/></label>
        <label class="af-field hidden" data-for="cmd"><span>Arguments, one per line</span><textarea name="args" rows="3" placeholder="-y&#10;some-mcp-server"></textarea></label>
        <p class="st-note">The header value is stored encrypted and is never shown again.</p>
        <button class="primary-button" type="submit">Add server</button>
      </form></section>
    <section class="panel"><h2>Your servers</h2><div id="mcp-list" class="mcp-list"><p class="st-note">Loading…</p></div></section>`;
  const form = content.querySelector("#mcp-form");
  const sync = () => {
    const stdio = form.elements.transport.value === "stdio";
    form.querySelectorAll('[data-for="net"]').forEach((el) => el.classList.toggle("hidden", stdio));
    form.querySelectorAll('[data-for="cmd"]').forEach((el) => el.classList.toggle("hidden", !stdio));
  };
  form.elements.transport.addEventListener("change", sync);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const v = (n) => form.elements[n].value.trim();
    const stdio = v("transport") === "stdio";
    const body = stdio
      ? { name: v("name"), transport: "stdio", command: v("command"), args: form.elements.args.value.split("\n").map((x) => x.trim()).filter(Boolean) }
      : { name: v("name"), transport: v("transport"), url: v("url"), headers: v("header") && v("value") ? { [v("header")]: v("value") } : {} };
    try { await apiRequest(API, { method: "POST", body }); form.reset(); sync(); showToast("Server added"); await refresh(); }
    catch (error) { showToast(fail(error)); }
  });
  void refresh();
}
export { render as renderMcp };

async function refresh() {
  const list = content.querySelector("#mcp-list");
  if (!list) return;
  if (!S.authState) { list.innerHTML = `<p class="st-note">${escapeHtml(t("signIn"))}</p>`; return; }
  let items;
  try { ({ items } = await apiRequest(API)); }
  catch (error) { list.innerHTML = `<p class="error-state">${escapeHtml(error.status === 404 ? "Restart the platform to finish the update" : fail(error))}</p>`; return; }
  if (!list.isConnected) return;
  list.innerHTML = items.length ? items.map((s) => `<article class="pv-card mcp-server" data-id="${escapeHtml(s.id)}">
      <header><div><strong>${escapeHtml(s.name)}</strong><small>${escapeHtml(KINDS[s.transport])}${s.hasAuth ? " · signed in" : ""}</small></div></header>
      <p class="mcp-target"><code>${escapeHtml(s.target)}</code></p>
      <div class="mcp-result" aria-live="polite"></div>
      <footer><button class="primary-button" data-test type="button">Test connection</button><button class="text-button" data-remove type="button">Remove</button></footer></article>`).join("")
    : `<p class="st-note">No server added yet.</p>`;
  list.querySelectorAll(".mcp-server").forEach((card) => {
    const id = card.dataset.id, out = card.querySelector(".mcp-result");
    card.querySelector("[data-test]").addEventListener("click", async (event) => {
      const button = event.currentTarget; button.disabled = true; out.textContent = "Connecting…";
      try {
        const r = await apiRequest(`${API}/${encodeURIComponent(id)}/test`, { method: "POST", body: {} });
        out.innerHTML = `<p class="mcp-ok">Connected in ${r.ms} ms${r.server ? ` · ${escapeHtml(r.server.name)} ${escapeHtml(r.server.version)}` : ""}</p>${r.tools.length ? `<ul>${r.tools.map((x) => `<li><strong>${escapeHtml(x.name)}</strong>${x.description ? ` — ${escapeHtml(x.description)}` : ""}</li>`).join("")}</ul>` : `<p class="st-note">The server offers no tools.</p>`}`;
      } catch (error) { out.innerHTML = `<p class="error-state">${escapeHtml(fail(error))}</p>`; }
      finally { button.disabled = false; }
    });
    card.querySelector("[data-remove]").addEventListener("click", async () => {
      if (!window.confirm("Remove this server?")) return;
      try { await apiRequest(`${API}/${encodeURIComponent(id)}`, { method: "DELETE" }); showToast("Server removed"); await refresh(); }
      catch (error) { showToast(fail(error)); }
    });
  });
}
