import { createServer } from "node:http";
import { Readable } from "node:stream";
import { readFile } from "node:fs/promises";
import { isIP } from "node:net";
import { resolve, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)));
const port = Number(process.env.WEB_PORT || 4173);
const host = process.env.WEB_HOST || "127.0.0.1";
const apiBase = process.env.API_BASE_URL ?? "http://127.0.0.1:3000";
const apiOrigin = (() => {
  if (apiBase === "") return "'self'";
  if (apiBase.startsWith("/")) {
    if (apiBase.startsWith("//") || apiBase.includes("?") || apiBase.includes("#")) throw new Error("API_BASE_URL_INVALID");
    return "'self'";
  }
  const url = new URL(apiBase);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("API_BASE_URL_INVALID");
  }
  return url.origin;
})();
const contentSecurityPolicy = `default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self' ${apiOrigin}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`;
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json; charset=utf-8", ".svg": "image/svg+xml" };

// The console and the gateway are reached through this server's own address, which forwards /api, /v1
// and the API health check to the API. The browser then makes only same-origin calls (no cross-origin
// access to port 3000), and the session cookie belongs to a single origin.
const proxiesApi = /^https?:\/\//.test(apiBase);
const PROXY_PREFIXES = ["/api/", "/v1/"];
const HOP_BY_HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade", "host", "content-length", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-forwarded-port", "forwarded"]);
async function proxyToApi(request, response, path) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) if (!HOP_BY_HOP.has(name) && value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const controller = new AbortController();
  response.on("close", () => { if (!response.writableEnded) controller.abort(); });
  try {
    const upstream = await fetch(`${apiBase.replace(/\/$/, "")}${path}`, { method: request.method, headers, redirect: "manual", signal: controller.signal, ...(hasBody ? { body: Readable.toWeb(request), duplex: "half" } : {}) });
    const out = {};
    upstream.headers.forEach((value, name) => { if (!HOP_BY_HOP.has(name) && name !== "set-cookie" && name !== "content-encoding") out[name] = value; });
    const cookies = upstream.headers.getSetCookie();
    if (cookies.length) out["set-cookie"] = cookies;
    out["cache-control"] = out["cache-control"] ?? "no-store";
    response.writeHead(upstream.status, out);
    if (!upstream.body || request.method === "HEAD") { response.end(); return; }
    Readable.fromWeb(upstream.body).on("error", () => response.destroy()).pipe(response);
  } catch {
    if (!response.headersSent) response.writeHead(502, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }).end(JSON.stringify({ error: "API_UNREACHABLE", message: "The API did not answer." }));
    else response.destroy();
  }
}

const server = createServer(async (request, response) => {
  response.setHeader("X-RawaQ-Server", "web-preview-v1");
  if (proxiesApi) {
    const url = request.url ?? "/";
    if (PROXY_PREFIXES.some((prefix) => url.startsWith(prefix))) { await proxyToApi(request, response, url); return; }
    if (url === "/api-health" && request.method === "GET") { await proxyToApi(request, response, "/health"); return; }
  }
  if (request.url === "/health" && (request.method === "GET" || request.method === "HEAD")) {
    response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }).end(request.method === "HEAD" ? undefined : JSON.stringify({ status: "healthy" }));
    return;
  }
  if (request.url === "/config.js" && (request.method === "GET" || request.method === "HEAD")) {
    response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": contentSecurityPolicy });
    response.end(request.method === "HEAD" ? undefined : `window.RAWAQ_API_BASE = ${JSON.stringify(proxiesApi ? "" : apiBase)};`);
    return;
  }
  if (request.url === "/local-sign-in" && request.method === "GET") {
    await localSignIn(request, response);
    return;
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }
  let pathname;
  try { pathname = decodeURIComponent(new URL(request.url || "/", "http://localhost").pathname); }
  catch { response.writeHead(400).end("Bad request"); return; }
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const target = resolve(root, relative);
  if (target !== root && !target.startsWith(`${root}${sep}`)) { response.writeHead(403).end("Forbidden"); return; }
  try {
    const body = await readFile(target);
    response.writeHead(200, { "Content-Type": types[extname(target)] || "application/octet-stream", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": contentSecurityPolicy });
    response.end(request.method === "HEAD" ? undefined : body);
  } catch {
    if (extname(pathname)) { response.writeHead(404).end("Not found"); return; }
    try { const body = await readFile(resolve(root, "index.html")); response.writeHead(200, { "Content-Type": types[".html"], "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": contentSecurityPolicy }).end(body); }
    catch { response.writeHead(500).end("Frontend entry point unavailable"); }
  }
});

// Opens the console without a sign-in form, for a browser on this computer only. It answers only when
// this server listens on a loopback address, the connection itself comes from this machine, the Host
// header names this machine (so another website cannot reach it through DNS rebinding), and the
// request is the console's own same-origin call. The ticket it returns works once and expires in a minute.
const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOOPBACK_NAMES = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const listensOnLoopback = LOOPBACK_NAMES.has(host) || (isIP(host) !== 0 && LOOPBACK_ADDRESSES.has(host));

async function localSignIn(request, response) {
  const refuse = (status) => response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).end(JSON.stringify({ error: "LOCAL_SIGN_IN_UNAVAILABLE" }));
  const hostName = (request.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
  const fromThisMachine = LOOPBACK_ADDRESSES.has(request.socket.remoteAddress ?? "") && !request.headers["x-forwarded-for"];
  const sameOrigin = request.headers["sec-fetch-site"] === "same-origin";
  const token = process.env.LOCAL_ADMIN_TOKEN ?? "";
  const ownerFile = process.env.RAWAQ_LOCAL_OWNER_FILE ?? "";
  if (!listensOnLoopback || !fromThisMachine || !LOOPBACK_NAMES.has(hostName) || !sameOrigin || token.length < 32 || !ownerFile || !apiBase.startsWith("http")) { refuse(403); return; }
  try {
    const owner = JSON.parse(await readFile(ownerFile, "utf8"));
    if (typeof owner.tenantId !== "string") { refuse(404); return; }
    const answer = await fetch(`${apiBase.replace(/\/$/, "")}/api/v1/local/ticket`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-local-admin-token": token },
      body: JSON.stringify({ tenantId: owner.tenantId }),
      signal: AbortSignal.timeout(5000),
    });
    if (!answer.ok) { refuse(503); return; }
    const ticket = await answer.json();
    response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    response.end(JSON.stringify({ ticket: ticket.ticket, username: ticket.username }));
  } catch { refuse(404); }
}

server.on("error", async (error) => {
  if (error.code === "EADDRINUSE") {
    let isManagedInstance = false;
    try {
      const response = await fetch(`http://${host}:${port}/health`, { signal: AbortSignal.timeout(700) });
      isManagedInstance = response.ok && response.headers.get("x-rawaq-server") === "web-preview-v1";
    } catch { /* an occupied port is reported below */ }
    if (isManagedInstance) {
      process.stdout.write(`RawaQ AI web preview is already healthy at http://${host}:${port}; reusing it.\n`);
      process.exitCode = 0;
      return;
    }
    process.stderr.write(`Cannot start RawaQ AI web preview: ${host}:${port} is already in use by another process. Set WEB_PORT to an available port; the existing process was left untouched.\n`);
  } else {
    process.stderr.write(`Cannot start RawaQ AI web preview: ${error.message}\n`);
  }
  process.exitCode = 1;
});

server.listen(port, host, () => process.stdout.write(`RawaQ AI web preview listening on http://${host}:${port}\n`));
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => server.close(() => process.exit(0)));
}
