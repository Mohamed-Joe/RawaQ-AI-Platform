// Third-party AI platforms: other tools and services people use next to RawaQ. A directory with each platform's own logo and site.
// Nothing here is connected or billed by RawaQ; open the platform's page to sign up or read its documentation.
import { API_BASE, S, apiRequest, content, escapeHtml, renderSection, showToast, t } from "../core.js";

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
];

export async function render() {
  renderSection("third-party", t("thirdPartyTitle"), "⌬");
  content.querySelector(".info-panel")?.remove();
  const section = content.querySelector(".section-status");
  section.innerHTML = `<section class="panel" id="platform-dir"><h2>Platforms next to RawaQ</h2><p class="st-note">Official sites of other AI platforms. RawaQ does not connect to, bill or manage them from this page.</p>
    <div class="pv-grid">${PLATFORMS.map(([name, logo, url, note]) => `<article class="pv-card" data-name="${escapeHtml(name.toLowerCase())}"><header>${logo ? `<img class="paid-logo" src="/assets/providers/${logo}" alt="" width="28" height="28"/>` : `<span class="paid-logo paid-initial" aria-hidden="true">${escapeHtml(name.slice(0, 1))}</span>`}<div><strong>${escapeHtml(name)}</strong></div></header><p>${escapeHtml(note)}</p><footer><a class="pv-docs" href="${url}" target="_blank" rel="noopener noreferrer">Open the official site</a></footer></article>`).join("")}</div></section>`;
  void renderInstallPanel(section);
}

const TOOL_ERRORS = { TOOL_INSTALL_FAILED: "The install did not finish. Check the internet connection and try again.", TOOL_INSTALL_TIMEOUT: "The install took too long and was stopped.", TOOL_BUSY: "Another install is running. Wait for it to finish.", TOOL_SYNC_FAILED: "The tool did not return its models. Try again." };
const toolError = (e) => TOOL_ERRORS[String(e.message).toUpperCase().replace(/[^A-Z]+/g, "_").replace(/^_|_$/g, "")] || e.message;

async function renderInstallPanel(section) {
  if (!S.authState) return;
  section.insertAdjacentHTML("afterbegin", `<section class="panel" id="tool-panel"><h2>Install next to RawaQ</h2><p class="st-note">Open-source tools that RawaQ can install inside its own data folder. Nothing is installed system-wide. After installing, run it from the terminal with: rawaq tool opencode or rawaq tool cline. In the terminal chat and the desktop chat, type /opencode or /cline followed by a task. It uses the free models through RawaQ and asks before it writes or runs anything.</p><p class="st-note">Address: <code>${escapeHtml((API_BASE === "" ? location.origin : API_BASE).replace(/\/+$/, ""))}/v1</code></p><div class="pv-grid" id="tool-list"><p class="st-note">Loading…</p></div></section>`);
  section.insertAdjacentHTML("afterbegin", `<section class="panel hidden" id="tool-installed"><h2>Installed next to RawaQ</h2><div class="pv-grid" id="tool-installed-list"></div></section>`);
  const list = section.querySelector("#tool-list");
  const draw = async () => {
    let items;
    try { ({ items } = await apiRequest("/api/v1/tools")); } catch (error) { list.innerHTML = `<p class="error-state">${escapeHtml(error.status === 404 ? "Restart the platform to finish the update" : toolError(error))}</p>`; return; }
    const installedBox = section.querySelector("#tool-installed"), installedList = section.querySelector("#tool-installed-list");
    const cardOf = (x) => `<article class="pv-card" data-key="${escapeHtml(x.key)}"><header><div><strong>${escapeHtml(x.name)}</strong><small>${escapeHtml(x.package)} · ${escapeHtml(x.license)}</small></div></header>
      <p>${x.installed ? `Installed, version ${escapeHtml(x.version)}.` : "Not installed."}</p>${x.command ? `<p><code class="mcp-target">${escapeHtml(x.command)}</code></p>` : ""}${x.platform ? `<p class="mcp-ok">Connected platform · ${x.platform.models} models (${x.platform.free} free, ${x.platform.paid} paid, ${x.platform.enabled} in use). See them on the Models page.</p>` : (x.installed && x.key === "opencode" ? `<p class="st-note">Not listed as a platform yet.</p>` : "")}
      <footer>${x.installed ? `${x.key === "opencode" ? `<button class="text-button" data-sync type="button">Refresh models</button>` : ""}<button class="text-button" data-remove type="button">Remove</button>` : `<button class="primary-button" data-install type="button">Install</button>`}</footer></article>`;
    installedList.innerHTML = items.filter((x) => x.installed).map(cardOf).join("");
    list.innerHTML = items.filter((x) => !x.installed).map(cardOf).join("") || `<p class="st-note">Everything available is installed.</p>`;
    installedBox.classList.toggle("hidden", !installedList.children.length);
    const names = new Set(items.filter((x) => x.installed).map((x) => x.name.toLowerCase()));
    section.querySelectorAll("#platform-dir [data-name]").forEach((c) => { c.hidden = names.has(c.dataset.name); });
    section.querySelectorAll("#tool-installed [data-key], #tool-list [data-key]").forEach((card) => {
      const key = card.dataset.key;
      card.querySelector("[data-install]")?.addEventListener("click", async (event) => {
        const b = event.currentTarget; b.disabled = true; b.textContent = "Installing…";
        try { await apiRequest(`/api/v1/tools/${key}/install`, { method: "POST", body: {} }); showToast("Installed"); } catch (error) { showToast(toolError(error)); }
        await draw();
      });
      card.querySelector("[data-sync]")?.addEventListener("click", async (event) => {
        const b = event.currentTarget; b.disabled = true;
        try { await apiRequest(`/api/v1/tools/${key}/sync`, { method: "POST", body: {} }); showToast("Models refreshed"); } catch (error) { showToast(toolError(error)); }
        await draw();
      });
      card.querySelector("[data-remove]")?.addEventListener("click", async () => {
        if (!window.confirm("Remove this tool?")) return;
        try { await apiRequest(`/api/v1/tools/${key}`, { method: "DELETE" }); showToast("Removed"); } catch (error) { showToast(toolError(error)); }
        await draw();
      });
    });
  };
  await draw();
}
