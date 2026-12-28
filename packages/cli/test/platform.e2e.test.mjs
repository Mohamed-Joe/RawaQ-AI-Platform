import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("../bin/rawaq.js", import.meta.url));

test("catalog, agents, workflows, streaming, backup and restore", { timeout: 600000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), "rawaq-platform-"));
  process.env.RAWAQ_HOME = home;
  delete process.env.RAWAQ_DATABASE_URL; delete process.env.RAWAQ_ADMIN_DATABASE_URL; delete process.env.DATABASE_URL;
  const provider = createServer((request, response) => {
    let body = "";
    request.on("data", (d) => { body += d; });
    request.on("end", () => {
      response.setHeader("content-type", "application/json");
      if (request.url.endsWith("/models")) return response.end(JSON.stringify({ data: [{ id: "local" }] }));
      const input = JSON.parse(body || "{}");
      const usage = { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 };
      if (input.stream) {
        response.setHeader("content-type", "text/event-stream");
        for (const content of ["Hel", "lo"]) response.write(`data: ${JSON.stringify({ id: "1", model: input.model, choices: [{ index: 0, delta: { content } }] })}\n\n`);
        response.write(`data: ${JSON.stringify({ id: "1", model: input.model, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage })}\n\n`);
        return response.end("data: [DONE]\n\n");
      }
      response.end(JSON.stringify({ id: "1", model: input.model, choices: [{ index: 0, message: { role: "assistant", content: "Done" }, finish_reason: "stop" }], usage }));
    });
  });
  await new Promise((done) => provider.listen(0, "127.0.0.1", done));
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
    await api("PUT", "/api/v1/model-policies", { ...(await api("GET", "/api/v1/model-policies")), freeModelsEnabled: true });
    const project = await api("POST", "/api/v1/projects", { name: "Platform", key: "PLAT", description: "" });
    const created = await api("POST", "/api/v1/providers", { key: "standin", name: "Stand-in", providerType: "LOCAL_OPENAI_COMPATIBLE", baseUrl: `http://127.0.0.1:${provider.address().port}/v1`, authenticationType: "NONE", billingMode: "SELF_HOSTED" });
    const at = `/api/v1/providers/${created.id}`;
    await api("POST", `${at}/test-connection`, {});
    await api("POST", `${at}/enable`, {});
    await api("POST", `${at}/models`, { modelId: "local", displayName: "Local", inputModalities: ["text"], outputModalities: ["text"], capabilities: ["TEXT_GENERATION"], features: {}, billingMode: "SELF_HOSTED", contextWindow: 4096, maxOutputTokens: 2048, privacyApproved: true, officialDocumentationUrl: "https://example.com/docs" });
    await api("POST", `${at}/models/local/enable`, {});

    // Skills and roles.
    await api("POST", "/api/v1/catalog/skills", { key: "notes", name: "Notes", instructions: "Write short notes about the work.", actions: ["file.read"] });
    await api("POST", "/api/v1/catalog/roles", { key: "note-taker", name: "Note taker", purpose: "Takes notes.", skills: ["notes"] });
    await api("POST", "/api/v1/catalog/skills/notes/disable", {});
    await api("POST", "/api/v1/catalog/skills/notes/enable", {});

    // An agent in a workflow whose steps are listed out of order, with a human approval in the middle.
    const agent = await api("POST", "/api/v1/agents", { key: "writer", name: "Writer", description: "", systemInstructions: "Answer briefly.", capabilities: ["TEXT_GENERATION"], roles: ["note-taker"] });
    const agentId = agent.id ?? agent.agentId;
    await assert.rejects(api("POST", `/api/v1/agents/${agentId}/activate`, { version: "1.0.0" }), /AGENT_VERSION_EVALUATION_REQUIRED/);
    await api("POST", `/api/v1/agents/${agentId}/evaluations`, { version: "1.0.0", testCaseId: "smoke", score: 90, passed: true, durationMs: 10 });
    await api("POST", `/api/v1/agents/${agentId}/activate`, { version: agent.currentVersion ?? agent.version ?? "1.0.0" });
    const flows = `/api/v1/projects/${project.id}/workflows`;
    const flow = await api("POST", flows, { key: "review", name: "Review", version: "1.0.0", steps: [
      { id: "after", name: "After", type: "WAIT", config: { waitMs: 10 }, dependsOn: ["approve"] },
      { id: "write", name: "Write", type: "AGENT", config: { agentId } },
      { id: "approve", name: "Approve", type: "APPROVAL", dependsOn: ["write"] },
    ] });
    await api("POST", `${flows}/${flow.id}/activate`, {});
    const runs = `/api/v1/projects/${project.id}/workflow-runs`;
    const started = await api("POST", runs, { workflowId: flow.id, input: "Say done.", idempotencyKey: "platform-run-1" });
    assert.equal(started.status, "WAITING_FOR_APPROVAL", JSON.stringify(started));
    const run = await api("GET", `${runs}/${started.runId}`);
    assert.equal(run.state.write.content, "Done");
    await api("POST", `/api/v1/projects/${project.id}/workflow-approvals/${run.approvals[0].id}`, { decision: "APPROVED" });
    assert.equal((await api("POST", `${runs}/${started.runId}/resume`, {})).status, "SUCCEEDED");
    // An agent with tools can be given its role and workspace.
    await api("POST", flows, { key: "tools", name: "Tools", version: "1.0.0", steps: [{ id: "work", name: "Work", type: "AGENT", config: { agentId, roleKey: "note-taker", deviceId: randomUUID(), workspaceId: randomUUID() } }] });

    // Streaming through the gateway.
    const { key: gatewayKey } = await api("POST", `/api/v1/projects/${project.id}/api-keys`, { name: "platform" });
    const chat = async (extra) => fetch("http://127.0.0.1:3000/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${gatewayKey}` }, body: JSON.stringify({ model: "standin/local", messages: [{ role: "user", content: "hi" }], ...extra }) });
    const stream = await chat({ stream: true });
    assert.equal(stream.status, 200);
    assert.match(stream.headers.get("content-type"), /event-stream/);
    const events = (await stream.text()).split("\n").filter((l) => l.startsWith("data: ") && !l.includes("[DONE]")).map((l) => JSON.parse(l.slice(6)));
    assert.equal(events.map((e) => e.choices?.[0]?.delta?.content ?? "").join(""), "Hello");
    // Images are refused out loud, never dropped.
    const image = await chat({ messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AA==" } }] }] });
    assert.equal(image.status, 400, await image.text());

    // Backup, change something, restore: the change is gone and the rest still runs.
    const backup = (await rawaq("backup")).match(/Backup created: (.+?) \(contains/)[1];
    await api("POST", "/api/v1/projects", { name: "Later", key: "LATER", description: "" });
    await rawaq("restore", backup, "--yes");
    await rawaq("start", "--no-open");
    assert.equal(await remote.localSignIn(), true);
    assert.deepEqual((await api("GET", "/api/v1/projects")).items.map((p) => p.key), ["PLAT"]);
    assert.equal((await chat({})).status, 200);
  } finally {
    await rawaq("stop").catch(() => {});
    provider.close();
    await rm(home, { recursive: true, force: true }).catch(() => {});
  }
});
