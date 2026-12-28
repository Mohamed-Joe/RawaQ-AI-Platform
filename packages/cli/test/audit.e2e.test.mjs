// The provider life cycle as an owner lives it, against a stand-in provider on localhost.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("../bin/rawaq.js", import.meta.url));

test("provider life cycle: add, discover, define, run, replace the key, fail safely, restart, delete", { timeout: 600000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), "rawaq-audit-"));
  process.env.RAWAQ_HOME = home;
  delete process.env.RAWAQ_DATABASE_URL; delete process.env.RAWAQ_ADMIN_DATABASE_URL; delete process.env.DATABASE_URL;
  let key = "first-key-0123456789"; let down = false; const asked = [];
  const provider = createServer((request, response) => {
    let body = "";
    request.on("data", (d) => { body += d; });
    request.on("end", () => {
      response.setHeader("content-type", "application/json");
      if (request.headers.authorization !== `Bearer ${key}`) { response.statusCode = 401; return response.end(`{"error":"bad key ${request.headers.authorization}"}`); }
      if (down) { response.statusCode = 503; return response.end("{}"); }
      if (request.url === "/custom/api/models") return response.end(JSON.stringify({ data: [{ id: "listed" }] }));
      if (request.url !== "/custom/api/chat/completions") { response.statusCode = 404; return response.end("{}"); }
      const input = JSON.parse(body); asked.push(input.model);
      response.end(JSON.stringify({ id: "1", model: input.model, choices: [{ index: 0, message: { role: "assistant", content: "OK" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
    });
  });
  await new Promise((done) => provider.listen(0, "127.0.0.1", done));
  const rawaq = (...args) => new Promise((done, fail) => {
    const child = spawn(process.execPath, [bin, ...args], { env: process.env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = ""; let stderr = "";
    child.stdout.on("data", (d) => { stdout += d; }); child.stderr.on("data", (d) => { stderr += d; });
    child.stdin.end();
    child.on("exit", (code) => (code === 0 ? done(stdout) : fail(new Error(`rawaq ${args.join(" ")} -> ${code}\n${stdout}\n${stderr}`))));
  });
  try {
    await rawaq("start", "--no-open");
    const remote = await import("../lib/remote.js");
    assert.equal(await remote.localSignIn(), true);
    const api = remote.sessionApi;
    await api("PUT", "/api/v1/platform/model-policies", { freeModelsEnabled: true, localModelsEnabled: true, customProvidersEnabled: true, automaticDiscovery: true, automaticRefresh: false });
    await api("PUT", "/api/v1/model-policies", { ...(await api("GET", "/api/v1/model-policies")), freeModelsEnabled: true });
    const project = await api("POST", "/api/v1/projects", { name: "Audit", key: "AUDIT", description: "" });
    await api("POST", "/api/v1/providers", { key: "custom", name: "Custom", providerType: "LOCAL_OPENAI_COMPATIBLE", baseUrl: `http://127.0.0.1:${provider.address().port}/custom/api`, authenticationType: "BEARER", apiKey: key, billingMode: "SELF_HOSTED" });
    const id = (await api("GET", "/api/v1/providers")).items[0].id;
    const at = `/api/v1/providers/${id}`;
    assert.equal((await api("POST", `${at}/test-connection`, {})).available, true);
    await api("POST", `${at}/enable`, {});
    await api("POST", `${at}/models`, { modelId: "manual", displayName: "Manual", inputModalities: ["text"], outputModalities: ["text"], capabilities: ["TEXT_GENERATION"], features: {}, billingMode: "SELF_HOSTED", freeTierStatus: "UNKNOWN", privacyApproved: true, metadata: {}, contextWindow: 4096, maxOutputTokens: 512, officialDocumentationUrl: "https://example.com/docs" });
    for (const model of ["listed", "manual"]) {
      await api("POST", `${at}/models`, { modelId: model, displayName: model, inputModalities: ["text"], outputModalities: ["text"], capabilities: ["TEXT_GENERATION"], features: {}, billingMode: "SELF_HOSTED", freeTierStatus: "UNKNOWN", privacyApproved: true, metadata: {}, contextWindow: 4096, maxOutputTokens: 512, officialDocumentationUrl: "https://example.com/docs" });
      await api("POST", `${at}/models/${model}/enable`, {});
    }
    // A model the provider does not list stays usable after the list is read again.
    await api("POST", `${at}/test-connection`, {});
    const state = async () => (await api("GET", "/api/v1/models/classification")).items[0];
    const manual = (await state()).models.find((m) => m.modelId === "manual");
    assert.notEqual(manual.availabilityStatus, "unavailable");
    assert.equal(manual.enabled, true);

    const { key: gatewayKey } = await api("POST", `/api/v1/projects/${project.id}/api-keys`, { name: "audit" });
    const apiUrl = "http://127.0.0.1:3000";
    const chat = async (model) => { const r = await fetch(`${apiUrl}/v1/chat/completions`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${gatewayKey}` }, body: JSON.stringify({ model, messages: [{ role: "user", content: "hi" }], max_tokens: 4 }) }); return { status: r.status, text: await r.text() }; };
    const first = await chat("custom/manual");
    assert.equal(first.status, 200, first.text);

    // A wrong key is reported as such and never echoed back.
    await api("POST", `${at}/rotate-key`, { apiKey: "wrong-key-0123456789" });
    const bad = await api("POST", `${at}/test-connection`, {});
    assert.equal(bad.errorCode, "PROVIDER_AUTHENTICATION_FAILED");
    assert.ok(!JSON.stringify(bad).includes("wrong-key"));
    key = "second-key-0123456789";
    await api("POST", `${at}/rotate-key`, { apiKey: key });
    assert.equal((await api("POST", `${at}/test-connection`, {})).available, true);
    await api("POST", `${at}/enable`, {});
    assert.deepEqual((await state()).models.filter((m) => m.enabled).map((m) => m.modelId).sort(), ["listed", "manual"]);
    assert.equal((await chat("custom/listed")).status, 200);

    down = true;
    const failed = await chat("custom/listed");
    assert.ok(failed.status >= 400, failed.text);
    assert.ok(!failed.text.includes(key));
    down = false;

    await rawaq("restart", "--no-open");
    assert.equal(await remote.localSignIn(), true);
    assert.deepEqual((await state()).models.map((m) => [m.modelId, m.enabled]).sort(), [["listed", true], ["manual", true]]);
    const listed = JSON.parse(await rawaq("providers", "show", "custom", "--json"));
    assert.equal(listed.models.length, 2);

    // Recorded usage survives removal; the key and the provider do not show again, and the key name is free.
    assert.deepEqual(await api("DELETE", at), { removed: true, historyKept: true });
    assert.equal((await api("GET", "/api/v1/providers")).items.length, 0);
    assert.equal((await api("GET", "/api/v1/models/classification")).items.length, 0);
    const again = await api("POST", "/api/v1/providers", { key: "custom", name: "Again", providerType: "LOCAL_OPENAI_COMPATIBLE", baseUrl: "http://127.0.0.1:9/v1", authenticationType: "BEARER", apiKey: key, billingMode: "SELF_HOSTED" });
    assert.match(await rawaq("providers", "remove", "custom", "--yes"), /custom: removed/);
    assert.equal((await api("GET", "/api/v1/providers")).items.some((p) => p.id === again.id), false);
    // The same life cycle from the command line; the key comes from the environment, never an argument.
    process.env.RAWAQ_PROVIDER_API_KEY = key;
    assert.match(await rawaq("providers", "add", "mine", `http://127.0.0.1:${provider.address().port}/custom/api`), /mine: added and connected/);
    key = "third-key-0123456789"; process.env.RAWAQ_PROVIDER_API_KEY = key;
    assert.match(await rawaq("providers", "key", "mine"), /mine: key replaced/);
    assert.match(await rawaq("providers", "test", "mine"), /mine: reachable/);
    assert.match(await rawaq("providers", "remove", "mine", "--yes"), /mine: removed/);
    delete process.env.RAWAQ_PROVIDER_API_KEY;
  } finally {
    await rawaq("stop").catch(() => {});
    provider.close();
    await rm(home, { recursive: true, force: true }).catch(() => {});
  }
});
