// Profile: who is signed in on this computer.
import { S, content, displayName, escapeHtml, t } from "../core.js";

export function renderProfile() {
  const who = S.authState?.user?.username || "";
  const name = displayName() || (/^owner-/.test(who) ? "Owner" : who) || "Guest";
  content.innerHTML = `<section class="page-heading"><div><div class="eyebrow">${escapeHtml(t("sections"))}</div><h1>Profile</h1><p class="lead">The account used on this computer.</p></div></section>
    <section class="panel st-card pf-card"><div class="pf-avatar">${escapeHtml(name.charAt(0).toUpperCase())}</div><div><h2>${escapeHtml(name)}</h2><p class="st-note">${S.authState ? "Signed in on this computer" : "Not signed in"}</p></div></section>
    <section class="panel st-card"><dl class="st-kv"><dt>Workspace</dt><dd>RawaQ AI Platform</dd><dt>Platform ID</dt><dd>${S.authState ? `<code>${escapeHtml(S.authState.tenantId)}</code>` : "Sign in to see it"}</dd><dt>Account</dt><dd>${escapeHtml(/^owner-/.test(who) ? "Owner (created on this computer)" : who || "None")}</dd></dl><a class="primary-button" href="/settings">Change name in Settings</a></section>`;
}
export { renderProfile as render };
