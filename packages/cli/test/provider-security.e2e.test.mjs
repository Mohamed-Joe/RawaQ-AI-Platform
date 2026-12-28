// Custom provider addresses and stored keys: what a hostile address or a hostile provider must not achieve.
// The provider here is a stand-in on localhost; no external service is called.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("../bin/rawaq.js", import.meta.url));
const KEY = "sk-test-DoNotLeak-4f9a1c7e2b";
const listen = (server) => new Promise((done) => server.listen(0, "127.0.0.1", () => done(server.address().port)));

async function filesContaining(dir, needle) {
  const found = [];
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...await filesContaining(path, needle));
    else if (entry.isFile() && (await readFile(path).catch(() => Buffer.alloc(0))).includes(needle)) found.push(path);
  }
  return found;
}

test("internal addresses and redirects are refused and a stored key never comes back", { timeout: 600000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), "rawaq-security-"));
  process.env.RAWAQ_HOME = home;
  delete process.env.RAWAQ_DATABASE_URL; delete process.env.RAWAQ_ADMIN_DATABASE_URL; delete process.env.DATABASE_URL;
  let redirectHits = 0;
  const elsewhere = createServer((_request, response) => { redirectHits += 1; response.end("{}"); });
  const elsewherePort = await listen(elsewhere);
  let mode = "reject";
  let received = "";
  const provider = createServer((request, response) => {
    received = request.headers.authorization ?? "";
    if (mode === "redirect") { response.writeHead(302, { location: `http://127.0.0.1:${elsewherePort}/v1/models` }); return response.end(); }
    if (mode === "garbage") { response.setHeader("content-type", "application/json"); return response.end("<html>not json"); }
    response.writeHead(401, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: { message: `bad key ${received}` } })); // A provider that echoes the key.
  });
  const port = await listen(provider);
  const rawaq = (...args) => new Promise((done, fail) => {
    const child = spawn(process.execPath, [bin, ...args], { env: process.env, stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (d) => { output += d; }); child.stderr.on("data", (d) => { output += d; });
    child.stdin.end();
    child.on("exit", (code) => (code === 0 ? done(output) : fail(new Error(`rawaq ${args.join(" ")} -> ${code}\n${output}`))));
  });
  try {
    await rawaq("start", "--no-open");
    const remote = await import("../lib/remote.js");
    assert.equal(await remote.localSignIn(), true);
    const api = remote.sessionApi;
    await api("PUT", "/api/v1/platform/model-policies", { freeModelsEnabled: true, localModelsEnabled: true, customProvidersEnabled: true, automaticDiscovery: true, automaticRefresh: false });
    const create = (key, baseUrl, providerType = "OPENAI_COMPATIBLE") => api("POST", "/api/v1/providers", { key, name: key, providerType, baseUrl, apiKey: KEY });
    const test_ = (id) => api("POST", `/api/v1/providers/${id}/test-connection`, {});

    // Internal, private and metadata destinations: refused at creation, or at the connection test before any request.
    const hostile = ["http://169.254.169.254/latest", "https://169.254.169.254/v1", "https://10.0.0.1/v1", "https://192.168.1.1/v1", "https://[fd00::1]/v1", "https://[::ffff:169.254.169.254]/v1", `http://127.0.0.1:${port}/v1`, "file:///etc/passwd"];
    for (const [index, url] of hostile.entries()) {
      let created;
      try { created = await create(`hostile-${index}`, url); }
      catch { continue; }
      const result = await test_(created.id);
      assert.equal(result.available, false, url);
      assert.equal(result.errorCode, "PROVIDER_DESTINATION_NOT_ALLOWED", url);
    }
    assert.equal(received, "", "no request may reach a refused destination");

    const local = await create("echo", `http://127.0.0.1:${port}/v1`, "LOCAL_OPENAI_COMPATIBLE");
    assert.ok(!JSON.stringify(local).includes(KEY));
    const rejected = await test_(local.id);
    assert.equal(rejected.available, false);
    assert.equal(received, `Bearer ${KEY}`, "the key goes to its own provider");
    assert.ok(!JSON.stringify(rejected).includes(KEY));

    for (const next of ["redirect", "garbage"]) {
      mode = next;
      const result = await test_(local.id);
      assert.equal(result.available, false, next);
      assert.ok(!JSON.stringify(result).includes(KEY));
    }
    assert.equal(redirectHits, 0, "a redirect is never followed");

    for (const path of ["/api/v1/providers", `/api/v1/providers/${local.id}/models`]) assert.ok(!JSON.stringify(await api("GET", path)).includes(KEY), path);
    assert.ok(!(await rawaq("providers", "show", "echo", "--json")).includes(KEY));
    await rawaq("stop");
    assert.deepEqual(await filesContaining(home, KEY), [], "the key is never written in clear text");
  } finally {
    await rawaq("stop").catch(() => {});
    provider.close(); elsewhere.close();
    await rm(home, { recursive: true, force: true });
  }
});
