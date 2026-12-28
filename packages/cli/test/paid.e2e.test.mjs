// The paid tier against a stand-in provider on localhost: nothing is billed. It proves the admission rules,
// the separation of the two tiers and cost recording, not any external provider.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("../bin/rawaq.js", import.meta.url));

function standInProvider(calls) {
  return createServer((request, response) => {
    let body = "";
    request.on("data", (d) => { body += d; });
    request.on("end", () => {
      response.setHeader("content-type", "application/json");
      if (request.url.endsWith("/models")) return response.end(JSON.stringify({ object: "list", data: [{ id: "stand-in:free", object: "model", pricing: { prompt: "0", completion: "0" } }, { id: "priced-model", object: "model" }] }));
      const input = JSON.parse(body || "{}");
      calls.push(input.model);
      const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
      if (input.stream) {
        response.setHeader("content-type", "text/event-stream");
        response.write(`data: ${JSON.stringify({ id: "1", model: input.model, choices: [{ index: 0, delta: { content: "answer" } }] })}\n\n`);
        response.write(`data: ${JSON.stringify({ id: "1", model: input.model, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage })}\n\n`);
        return response.end("data: [DONE]\n\n");
      }
      response.end(JSON.stringify({ id: "1", model: input.model, choices: [{ index: 0, message: { role: "assistant", content: "answer" }, finish_reason: "stop" }], usage }));
    });
  });
}

test("the paid tier spends only when enabled, authorized, limited and named by the request", { timeout: 600000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), "rawaq-paid-"));
  process.env.RAWAQ_HOME = home;
  delete process.env.RAWAQ_DATABASE_URL; delete process.env.RAWAQ_ADMIN_DATABASE_URL; delete process.env.DATABASE_URL;
  const calls = [];
  const provider = standInProvider(calls);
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
    const base = { freeModelsEnabled: true, localModelsEnabled: true, customProvidersEnabled: true, automaticDiscovery: true, automaticRefresh: false };
    const policy = (paid) => api("PUT", "/api/v1/platform/model-policies", { ...base, ...paid });
    await policy({});
    const initial = await api("GET", "/api/v1/platform/model-policies");
    assert.deepEqual([initial.paidModelsEnabled, initial.paidSpendingAuthorized, initial.monthlyCostLimit], [false, false, null], "paid is off on a fresh install");

    await api("POST", "/api/v1/providers", { key: "stand-in", name: "Stand-in", providerType: "LOCAL_OPENAI_COMPATIBLE", baseUrl: `http://127.0.0.1:${provider.address().port}/v1`, authenticationType: "NONE", billingMode: "SELF_HOSTED" });
    const [added] = (await api("GET", "/api/v1/providers")).items;
    const root = `/api/v1/providers/${added.id}`;
    await api("POST", `${root}/test-connection`, {});
    await api("POST", `${root}/enable`, {});
    await api("POST", `${root}/models/${encodeURIComponent("stand-in:free")}/enable`, {});
    const priced = `${root}/models/priced-model`;
    const price = { inputPricePerMillion: 100, outputPricePerMillion: 100, contextWindow: 8192, maxOutputTokens: 1000, officialDocumentationUrl: "https://example.com/pricing", privacyApproved: true };
    await api("PUT", `${priced}/pricing`, price);
    await assert.rejects(api("POST", `${priced}/enable`, {}), /PAID_MODELS_DISABLED/);
    await policy({ paidModelsEnabled: true });
    await api("POST", `${priced}/enable`, {});

    const ask = (model) => rawaq("--model", model, "--no-tools", "-p", "hi");
    const paid = () => ask("paid:stand-in/priced-model");
    const refused = async (pattern) => {
      const before = calls.length;
      await assert.rejects(paid(), pattern);
      assert.equal(calls.length, before, "a refused request never reaches the provider");
    };
    await refused(/PAID_SPENDING_NOT_AUTHORIZED|spending_not_authorized/i);
    await policy({ paidSpendingAuthorized: true });
    await refused(/PAID_LIMIT_REQUIRED|limit_required/i);

    await policy({ monthlyCostLimit: 10 });
    assert.match(await paid(), /answer/);
    assert.equal(calls.at(-1), "priced-model");
    const spent = (await api("GET", "/api/v1/platform/model-policies")).paidSpentThisMonth;
    assert.ok(spent > 0 && spent < 1, `cost is recorded, got ${spent}`);

    // One limit for the whole workspace: what one project spent counts against the next one.
    const second = await api("POST", "/api/v1/projects", { name: "Second", key: "SECOND", description: "" });
    const { key } = await api("POST", `/api/v1/projects/${second.id}/api-keys`, { name: "second" });
    const { base: url } = JSON.parse(await readFile(join(home, "chat.json"), "utf8"));
    const fromSecondProject = async () => (await fetch(`${url}/v1/chat/completions`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify({ model: "paid:stand-in/priced-model", messages: [{ role: "user", content: "hi" }], max_tokens: 1 }) })).status;
    // Above the worst case of this tiny request on its own, below that plus what is already spent.
    await policy({ monthlyCostLimit: Number((spent + 0.0004).toFixed(4)) });
    assert.equal(await fromSecondProject(), 429);
    await policy({ monthlyCostLimit: 10 });
    assert.equal(await fromSecondProject(), 200);
    assert.ok((await api("GET", "/api/v1/platform/model-policies")).paidSpentThisMonth > spent, "spend of both projects is totalled");

    // The two tiers never cross.
    const before = calls.length;
    assert.match(await ask("auto"), /answer/);
    assert.deepEqual([...new Set(calls.slice(before))], ["stand-in:free"], "a free request never uses the paid model");
    await assert.rejects(ask("stand-in/priced-model"));
    await assert.rejects(ask("paid:stand-in/stand-in:free"));
    assert.ok(!calls.slice(before).includes("priced-model"));

    // Discovery does not move a priced model back into the free tier.
    await api("POST", `${root}/test-connection`, {});
    const after = (await api("GET", `${root}/models`)).items.find((m) => m.modelId === "priced-model");
    assert.equal(after.billingMode, "PAY_PER_TOKEN");

    await policy({ monthlyCostLimit: 0.01 });
    await refused(/PAID_LIMIT_EXCEEDED|limit_exceeded/i);
    await policy({ monthlyCostLimit: 10, paidModelsEnabled: false });
    await refused(/.+/);
  } finally {
    await rawaq("stop").catch(() => {});
    provider.close();
    await rm(home, { recursive: true, force: true });
  }
});
