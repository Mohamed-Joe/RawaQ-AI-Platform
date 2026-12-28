// Real platform (bundled database, API, gateway, CLI) against a stand-in provider speaking the OpenAI
// protocol on localhost. It proves the chat path and history, not any external provider.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("../bin/rawaq.js", import.meta.url));

function standInProvider(seen) {
  return createServer((request, response) => {
    let body = "";
    request.on("data", (d) => { body += d; });
    request.on("end", () => {
      response.setHeader("content-type", "application/json");
      if (request.url.endsWith("/models")) return response.end(JSON.stringify({ object: "list", data: [{ id: "stand-in:free", object: "model", pricing: { prompt: "0", completion: "0" } }] }));
      const input = JSON.parse(body || "{}");
      seen.push(input);
      const content = `reply ${input.messages.filter((m) => m.role === "user").length}`;
      if (input.stream) {
        response.setHeader("content-type", "text/event-stream");
        response.write(`data: ${JSON.stringify({ id: "1", model: input.model, choices: [{ index: 0, delta: { content } }] })}\n\n`);
        response.write(`data: ${JSON.stringify({ id: "1", model: input.model, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
        return response.end("data: [DONE]\n\n");
      }
      response.end(JSON.stringify({ id: "1", model: input.model, choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
    });
  });
}

test("first prompt installs, replies through the gateway, and the conversation can be resumed", { timeout: 600000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), "rawaq-chat-"));
  process.env.RAWAQ_HOME = home;
  delete process.env.RAWAQ_DATABASE_URL; delete process.env.RAWAQ_ADMIN_DATABASE_URL; delete process.env.DATABASE_URL;
  const seen = [];
  const provider = standInProvider(seen);
  await new Promise((done) => provider.listen(0, "127.0.0.1", done));
  // Asynchronous so the stand-in provider keeps answering while the command runs.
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
    await remote.sessionApi("PUT", "/api/v1/platform/model-policies", { freeModelsEnabled: true, localModelsEnabled: true, customProvidersEnabled: true, automaticDiscovery: true, automaticRefresh: false });
    await remote.sessionApi("POST", "/api/v1/providers", { key: "stand-in", name: "Stand-in", providerType: "LOCAL_OPENAI_COMPATIBLE", baseUrl: `http://127.0.0.1:${provider.address().port}/v1`, authenticationType: "NONE", billingMode: "SELF_HOSTED" });
    const [added] = (await remote.sessionApi("GET", "/api/v1/providers")).items;
    await remote.sessionApi("POST", `/api/v1/providers/${added.id}/test-connection`, {});
    await remote.sessionApi("POST", `/api/v1/providers/${added.id}/enable`, {});
    const [model] = (await remote.sessionApi("GET", `/api/v1/providers/${added.id}/models`)).items;
    await remote.sessionApi("POST", `/api/v1/providers/${added.id}/models/${encodeURIComponent(model.modelId)}/enable`, {});

    // Open contracts: a capability the platform has never heard of is accepted, an unknown connector type is refused.
    const agent = await remote.sessionApi("POST", "/api/v1/agents", { key: "contract-reviewer", name: "Contract reviewer", description: "", systemInstructions: "Review contracts.", capabilities: ["LEGAL_REVIEW"], roles: ["reviewer"] });
    assert.ok(agent.id);
    await assert.rejects(remote.sessionApi("POST", "/api/v1/agents", { key: "bad-capability", name: "Bad", description: "", systemInstructions: "x", capabilities: ["not valid"], roles: ["reviewer"] }), /VALIDATION/);
    await assert.rejects(remote.sessionApi("POST", "/api/v1/providers", { key: "unknown-type", name: "Unknown", providerType: "CARRIER_PIGEON", baseUrl: "https://example.com/v1", authenticationType: "BEARER", apiKey: "not-a-real-key" }), /PROVIDER_TYPE_UNSUPPORTED/);
    assert.match(await rawaq("-p", "first question"), /reply 1/);
    assert.match(await rawaq("--resume", "-p", "second question"), /reply 2/);
    assert.deepEqual(seen.at(-1).messages.filter((m) => m.role !== "system").map((m) => m.content).slice(-3), ["first question", "reply 1", "second question"]);

    // An agent really executes: activate it, run it from the terminal, and the provider receives its instructions.
    await assert.rejects(rawaq("agents", "activate", agent.id, agent.currentVersion), /EVALUATION_REQUIRED/);
    await rawaq("agents", "evaluate", agent.id, agent.currentVersion, "--score", "90", "--case", "clause-review");
    await rawaq("agents", "activate", agent.id, agent.currentVersion);
    assert.match(await rawaq("agents", "run", "contract-reviewer", "check this clause"), /reply \d/);
    assert.deepEqual(seen.at(-1).messages.map((m) => m.content), ["Review contracts.", "check this clause"]);
    assert.match(await rawaq("agents", "run", "contract-reviewer", "check again"), /reply \d/, "a second run reuses the same workflow");

    await rawaq("stop");
    assert.match(await rawaq("--resume", "-p", "third question"), /reply 3/, "history survives a full restart, which -p performs by itself");
  } finally {
    await rawaq("stop").catch(() => {});
    provider.close();
    await rm(home, { recursive: true, force: true });
  }
});
