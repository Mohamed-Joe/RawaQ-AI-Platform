// The verification command against a stand-in provider on localhost. It proves what the command checks and
// records; only a run against a configured external provider is a live verification.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("../bin/rawaq.js", import.meta.url));
const MODELS = ["stand-in-good", "stand-in-plain"];

/** "good" honours tools and JSON; "plain" answers every request with the same text, so those checks must fail. */
function standInProvider() {
  return createServer((request, response) => {
    let body = "";
    request.on("data", (d) => { body += d; });
    request.on("end", () => {
      response.setHeader("content-type", "application/json");
      if (request.url.endsWith("/models")) return response.end(JSON.stringify({ object: "list", data: MODELS.map((id) => ({ id, object: "model" })) }));
      const input = JSON.parse(body || "{}");
      const good = input.model === "stand-in-good";
      const last = input.messages.at(-1);
      let message = { role: "assistant", content: "OK" };
      if (good && input.tools && last.role === "user") message = { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "get_secret_number", arguments: "{}" } }] };
      else if (good && last.role === "tool") message.content = `The number is ${last.content}`;
      else if (good && input.response_format) message.content = '{"ok": true}';
      else if (good && Array.isArray(last.content) && last.content.some((p) => p.type === "image_url" && p.image_url.url.startsWith("data:image/png;base64,"))) message.content = "Red";
      else if (good && /code word\?/.test(last.content)) message.content = "KIWI";
      if (input.stream) {
        response.setHeader("content-type", "text/event-stream");
        response.write(`data: ${JSON.stringify({ id: "1", model: input.model, choices: [{ index: 0, delta: { content: "1 2 3" } }] })}\n\n`);
        response.write(`data: ${JSON.stringify({ id: "1", model: input.model, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
        return response.end("data: [DONE]\n\n");
      }
      response.end(JSON.stringify({ id: "1", model: input.model, choices: [{ index: 0, message, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
    });
  });
}

test("verify runs each capability for real and records only what worked", { timeout: 600000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), "rawaq-verify-"));
  process.env.RAWAQ_HOME = home;
  delete process.env.RAWAQ_DATABASE_URL; delete process.env.RAWAQ_ADMIN_DATABASE_URL; delete process.env.DATABASE_URL;
  const provider = standInProvider();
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
    await api("POST", "/api/v1/projects", { name: "Verify", key: "VERIFY", description: "" });
    await api("POST", "/api/v1/providers", { key: "stand-in", name: "Stand-in", providerType: "LOCAL_OPENAI_COMPATIBLE", baseUrl: `http://127.0.0.1:${provider.address().port}/v1`, authenticationType: "NONE", billingMode: "SELF_HOSTED" });

    const [report] = JSON.parse(await rawaq("verify", "stand-in", "--json"));
    assert.equal(report.status, "LIVE_VERIFIED");
    assert.deepEqual([report.discovered, report.free], [2, 2]);
    const result = (model) => Object.fromEntries(report.tested.find((t) => t.model === model).checks.map((c) => [c.capability, c.status]));
    assert.deepEqual(result("stand-in-good"), { TEXT_GENERATION: "VERIFIED", MULTI_TURN: "VERIFIED", STREAMING: "VERIFIED", STRUCTURED_OUTPUT: "VERIFIED", TOOL_CALLING: "VERIFIED", VISION: "UNVERIFIED" });
    assert.deepEqual(result("stand-in-plain"), { TEXT_GENERATION: "VERIFIED", MULTI_TURN: "FAILED", STREAMING: "VERIFIED", STRUCTURED_OUTPUT: "FAILED", TOOL_CALLING: "FAILED", VISION: "UNVERIFIED" });

    // A database behind the code is brought up to date by a plain restart.
    const probe = fileURLToPath(new URL("../prisma/migrations/9999_restart_probe", import.meta.url));
    await mkdir(probe, { recursive: true });
    await writeFile(join(probe, "migration.sql"), "CREATE TABLE restart_probe (id int);");
    try { await rawaq("restart"); } finally { await rm(probe, { recursive: true, force: true }); }
    const { readConfig } = await import("../lib/core.js");
    const { default: pg } = await import("pg");
    const db = new pg.Client({ connectionString: (await readConfig()).DATABASE_URL.split("?")[0] });
    await db.connect();
    assert.equal((await db.query("SELECT to_regclass('public.restart_probe') AS t")).rows[0].t, "restart_probe");
    await db.end();
    assert.equal(await remote.localSignIn(), true);

    // The same providers and models from the terminal, as JSON.
    const json = async (...args) => JSON.parse(await rawaq(...args, "--json"));
    assert.deepEqual((await json("providers", "list")).map((p) => p.key), ["stand-in"]);
    assert.equal((await json("providers", "discover", "stand-in")).length, 2);
    assert.equal((await json("providers", "enable", "stand-in")).status, "ACTIVE");
    assert.deepEqual((await json("models", "list")).map((m) => m.modelId).sort(), MODELS);
    assert.equal((await json("models", "enable", "stand-in", "stand-in-good")).enabled, true);
    assert.equal((await json("models", "show", "stand-in", "stand-in-good")).enabled, true);
    await json("models", "disable", "stand-in", "stand-in-good");
    assert.equal((await json("providers", "disable", "stand-in")).status, "DISABLED");
    await assert.rejects(rawaq("providers", "show", "missing"), /No provider with key/);

    // A model that declares image input gets a real image; the answer must name its colour.
    const [seeing] = (await api("GET", "/api/v1/providers")).items;
    await api("POST", `/api/v1/providers/${seeing.id}/models`, { modelId: "stand-in-good", displayName: "Good", billingMode: "SELF_HOSTED", inputModalities: ["text", "image"], outputModalities: ["text"] });
    const [again] = JSON.parse(await rawaq("verify", "stand-in", "--json"));
    assert.equal(again.tested.find((t) => t.model === "stand-in-good").checks.find((c) => c.capability === "VISION").status, "VERIFIED");

    // Verification never enables a model by itself.
    const [added] = (await api("GET", "/api/v1/providers")).items;
    const { items } = await api("GET", `/api/v1/providers/${added.id}/models`);
    assert.ok(items.every((model) => !model.enabled));
  } finally {
    await rawaq("stop").catch(() => {});
    provider.close();
    await rm(home, { recursive: true, force: true });
  }
});
