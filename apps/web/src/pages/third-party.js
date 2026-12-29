// Third-party AI platforms: other tools and services people use next to RawaQ. A directory with each platform's own logo and site.
// Nothing here is connected or billed by RawaQ; open the platform's page to sign up or read its documentation.
import { content, escapeHtml, renderSection, t } from "../core.js";

const PLATFORMS = [
  ["Free LLM API", "", "https://freellmapi.co/", "A free LLM API service. RawaQ also has a ready preset for it on the Providers page."],
  ["OpenCode", "opencode.svg", "https://opencode.ai/", "An open-source AI coding agent for the terminal."],
  ["Cline", "cline.svg", "https://cline.bot/", "An AI coding assistant that runs inside the editor."],
  ["Roo Code", "roocode.svg", "https://roocode.com/", "An AI coding agent for the editor."],
  ["Cursor", "cursor.svg", "https://cursor.com/", "An AI-first code editor."],
  ["Windsurf", "windsurf.svg", "https://windsurf.com/", "An AI code editor."],
  ["Claude Code", "claudecode-color.svg", "https://www.anthropic.com/claude-code", "Anthropic's coding agent for the terminal."],
  ["Open WebUI", "openwebui.svg", "https://openwebui.com/", "A self-hosted chat interface for AI models."],
  ["Cherry Studio", "cherrystudio-color.svg", "https://www.cherry-ai.com/", "A desktop client for many AI models."],
  ["Dify", "dify-color.svg", "https://dify.ai/", "A platform for building AI apps and workflows."],
  ["n8n", "n8n-color.svg", "https://n8n.io/", "Workflow automation with AI steps."],
];

export async function render() {
  renderSection("third-party", t("thirdPartyTitle"), "⌬");
  content.querySelector(".info-panel")?.remove();
  const section = content.querySelector(".section-status");
  section.innerHTML = `<section class="panel"><h2>Platforms next to RawaQ</h2><p class="st-note">Official sites of other AI platforms. RawaQ does not connect to, bill or manage them from this page.</p>
    <div class="pv-grid">${PLATFORMS.map(([name, logo, url, note]) => `<article class="pv-card"><header>${logo ? `<img class="paid-logo" src="/assets/providers/${logo}" alt="" width="28" height="28"/>` : `<span class="paid-logo paid-initial" aria-hidden="true">${escapeHtml(name.slice(0, 1))}</span>`}<div><strong>${escapeHtml(name)}</strong></div></header><p>${escapeHtml(note)}</p><footer><a class="pv-docs" href="${url}" target="_blank" rel="noopener noreferrer">Open the official site</a></footer></article>`).join("")}</div></section>`;
}
