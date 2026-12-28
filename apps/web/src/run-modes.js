// "How RawaQ is running": tells the Desktop app and the Terminal apart. Both are chat only; everything is set up in this console.
import { S, apiRequest, escapeHtml } from "./core.js";

const MODES = [
  { id: "desktop", name: "Desktop app", prefixes: ["desktop-", "chat-"], install: "npm install --global rawaq-ai-desktop", start: "rawaq-ai-desktop", note: "A chat window with saved conversations on this computer." },
  { id: "terminal", name: "Terminal", prefixes: ["terminal-"], install: "npm install --global rawaq-ai", start: "rawaq", note: "A chat in the terminal. The same command also starts and manages the platform." }
];

const ago = (iso) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return "just now";
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
};

export function runModesMarkup() {
  const cards = MODES.map((m) => `<article class="run-mode" data-mode="${m.id}"><div class="run-top"><h3>${escapeHtml(m.name)}</h3><span class="run-state" data-state>Checking…</span></div><p>${escapeHtml(m.note)}</p><dl><dt>Install</dt><dd><code>${escapeHtml(m.install)}</code></dd><dt>Start</dt><dd><code>${escapeHtml(m.start)}</code></dd><dt>Last used</dt><dd data-last>—</dd></dl></article>`).join("");
  return `<section class="panel run-modes"><div class="panel-heading"><div><div class="eyebrow">Platform</div><h2>How RawaQ is running</h2></div></div><p class="panel-description">The Desktop app and the Terminal are two separate chat clients. Both only chat. Skills, plugins, models, projects and all settings are managed here, in this console.</p><div class="run-grid">${cards}</div></section>`;
}

export async function mountRunModes(root) {
  const set = (id, state, last, on) => {
    const card = root.querySelector(`[data-mode="${id}"]`);
    if (!card) return;
    const el = card.querySelector("[data-state]");
    el.textContent = state; el.classList.toggle("on", on);
    card.querySelector("[data-last]").textContent = last;
  };
  if (!S.authState) { MODES.forEach((m) => set(m.id, "Sign in to see", "—", false)); return; }
  const latest = Object.fromEntries(MODES.map((m) => [m.id, null]));
  try {
    const projects = (await apiRequest("/api/v1/projects?limit=20")).items ?? [];
    const lists = await Promise.allSettled(projects.map((p) => apiRequest(`/api/v1/projects/${encodeURIComponent(p.id)}/api-keys`)));
    for (const r of lists) {
      if (r.status !== "fulfilled") continue;
      for (const key of r.value.items ?? []) {
        if (key.revokedAt) continue;
        const mode = MODES.find((m) => m.prefixes.some((p) => String(key.name).startsWith(p)));
        if (!mode) continue;
        const at = key.lastUsedAt ?? key.createdAt;
        if (!latest[mode.id] || new Date(at) > new Date(latest[mode.id])) latest[mode.id] = at;
      }
    }
  } catch { MODES.forEach((m) => set(m.id, "Unavailable", "—", false)); return; }
  for (const m of MODES) {
    const at = latest[m.id];
    if (!at) set(m.id, "Not used yet", "—", false);
    else if (Date.now() - new Date(at).getTime() < 5 * 60 * 1000) set(m.id, "In use now", ago(at), true);
    else set(m.id, "Idle", ago(at), false);
  }
}
