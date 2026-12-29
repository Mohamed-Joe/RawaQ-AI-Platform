// MCP servers have their own page. The platform has no MCP client yet, and the page says so.
import { content } from "../core.js";

export function render() {
  content.innerHTML = `<section class="page-heading"><div><div class="eyebrow">Platform</div><h1>MCP servers</h1><p class="lead">The Model Context Protocol lets a model use tools that an outside server offers.</p></div></section>
    <div class="mcp-grid"><article class="panel mcp-card"><h2>Status</h2><p>Not connectable yet. The platform cannot add or call an MCP server.</p></article>
    <article class="panel mcp-card"><h2>Sign-in</h2><p>Depends on the server: none, an access token or OAuth.</p></article>
    <article class="panel mcp-card"><h2>About the protocol</h2><p>Read how servers and tools are defined.</p><a class="primary-button" href="https://modelcontextprotocol.io/" target="_blank" rel="noopener noreferrer">Website ↗</a></article></div>`;
}
