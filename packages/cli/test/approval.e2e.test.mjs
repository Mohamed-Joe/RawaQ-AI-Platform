import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const bin = fileURLToPath(new URL("../bin/rawaq.js", import.meta.url));
const API = "http://127.0.0.1:3000";
const PROVIDER_SECRET = `sk-${randomBytes(16).toString("hex")}`; // fake, made per run
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function filesUnder(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await filesUnder(path)); else out.push(path);
  }
  return out;
}

test("tool approvals pause, resume once, and never bypass; paired device security; no leaked keys", { timeout: 900000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), "rawaq-approval-"));
  process.env.RAWAQ_HOME = home;
  delete process.env.RAWAQ_DATABASE_URL; delete process.env.RAWAQ_ADMIN_DATABASE_URL; delete process.env.DATABASE_URL;
  let modelCalls = 0;
  // Stand-in model: "DELETE f1" asks to delete f1, "READ f1" asks to read it, and it stops once it sees results.
  const provider = createServer((request, response) => {
    let body = "";
    request.on("data", (d) => { body += d; });
    request.on("end", () => {
      response.setHeader("content-type", "application/json");
      if (request.url.endsWith("/models")) return response.end(JSON.stringify({ data: [{ id: "local" }] }));
      const input = JSON.parse(body || "{}");
      const messages = input.messages ?? [];
      const last = String(messages.at(-1)?.content ?? "");
      const ask = /^(DELETE|READ) (\S+)$/.exec(last);
      if (ask || last.startsWith("Results of your jobs")) modelCalls++;
      const content = ask ? JSON.stringify({ jobs: [{ kind: ask[1] === "DELETE" ? "WORKSPACE_DELETE" : "WORKSPACE_READ", payload: { path: ask[2] } }] }) : '{"jobs":[]}';
      response.end(JSON.stringify({ id: "1", model: input.model, choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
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
  const runtime = async (path, token, body) => {
    const response = await fetch(`${API}/api/v1/runtime/${path}`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json().catch(() => ({})) };
  };
  const beat = (token) => runtime("heartbeat", token, { runtimeVersion: "1.0.0", health: "healthy", activeJobIds: [] });
  try {
    await rawaq("start", "--no-open");
    const remote = await import("../lib/remote.js");
    assert.equal(await remote.localSignIn(), true);
    const api = remote.sessionApi;
    await api("PUT", "/api/v1/platform/model-policies", { freeModelsEnabled: true, localModelsEnabled: true, customProvidersEnabled: true, automaticDiscovery: true, automaticRefresh: false });
    await api("PUT", "/api/v1/model-policies", { ...(await api("GET", "/api/v1/model-policies")), freeModelsEnabled: true });
    const project = await api("POST", "/api/v1/projects", { name: "Approvals", key: "APPR", description: "" });
    const created = await api("POST", "/api/v1/providers", { key: "standin", name: "Stand-in", providerType: "LOCAL_OPENAI_COMPATIBLE", baseUrl: `http://127.0.0.1:${provider.address().port}/v1`, authenticationType: "BEARER", apiKey: PROVIDER_SECRET, billingMode: "SELF_HOSTED" });
    const at = `/api/v1/providers/${created.id}`;
    await api("POST", `${at}/test-connection`, {});
    await api("POST", `${at}/enable`, {});
    await api("POST", `${at}/models`, { modelId: "local", displayName: "Local", inputModalities: ["text"], outputModalities: ["text"], capabilities: ["TEXT_GENERATION"], features: {}, billingMode: "SELF_HOSTED", contextWindow: 4096, maxOutputTokens: 2048, privacyApproved: true, officialDocumentationUrl: "https://example.com/docs" });
    await api("POST", `${at}/models/local/enable`, {});

    // A paired device (stand-in for the runtime program) with one workspace.
    const pair = async (name) => {
      const { pairingCode } = await api("POST", "/api/v1/runtime/pairings", {});
      const enrol = { pairingCode, name, operatingSystem: "linux", architecture: "x64", runtimeVersion: "1.0.0" };
      const enrolled = await runtime("enroll", null, enrol);
      assert.equal(enrolled.status, 201, JSON.stringify(enrolled.body));
      assert.notEqual((await runtime("enroll", null, enrol)).status, 201, "a pairing code works once");
      return enrolled.body;
    };
    const device = await pair("Laptop");
    const other = await pair("Other");
    await api("POST", `/api/v1/runtime/devices/${device.deviceId}/projects/${project.id}/grant`, {});
    const workspace = await api("POST", "/api/v1/runtime/workspaces", { deviceId: device.deviceId, projectId: project.id, name: "Work", rootAlias: "work", workspaceKey: "approval-test-workspace-01", canRead: true, canWrite: true, canDelete: true, canExecute: false });

    await api("POST", "/api/v1/catalog/skills", { key: "files", name: "Files", instructions: "Read and delete files.", actions: ["file.read", "file.delete"] });
    await api("POST", "/api/v1/catalog/roles", { key: "file-keeper", name: "File keeper", purpose: "Keeps files.", skills: ["files"] });
    const agent = await api("POST", "/api/v1/agents", { key: "keeper", name: "Keeper", description: "", systemInstructions: "Keep files.", capabilities: ["TEXT_GENERATION"], roles: ["file-keeper"], allowedTools: ["file.read", "file.delete"] });
    const agentId = agent.id ?? agent.agentId;
    await api("POST", `/api/v1/agents/${agentId}/evaluations`, { version: "1.0.0", testCaseId: "smoke", score: 90, passed: true, durationMs: 10 });
    await api("POST", `/api/v1/agents/${agentId}/activate`, { version: "1.0.0" });

    const flows = `/api/v1/projects/${project.id}/workflows`;
    const runs = `/api/v1/projects/${project.id}/workflow-runs`;
    const config = { agentId, roleKey: "file-keeper", deviceId: device.deviceId, workspaceId: workspace.id, jobTimeoutMs: 8000 };
    const makeFlow = async (key, steps) => { const f = await api("POST", flows, { key, name: key, version: "1.0.0", steps }); await api("POST", `${flows}/${f.id}/activate`, {}); return f; };
    const toolFlow = await makeFlow("tool", [{ id: "work", name: "Work", type: "AGENT", config }]);
    const shortFlow = await makeFlow("short", [{ id: "work", name: "Work", type: "AGENT", config: { ...config, approvalTimeoutMs: 2000 } }]);
    const offlineFlow = await makeFlow("offline", [{ id: "work", name: "Work", type: "AGENT", config: { ...config, jobTimeoutMs: 2000 } }]);
    const gateFlow = await makeFlow("gate", [{ id: "ok", name: "Ok", type: "APPROVAL", config: {} }, { id: "work", name: "Work", type: "AGENT", config, dependsOn: ["ok"] }]);
    const shortGate = await makeFlow("shortgate", [{ id: "ok", name: "Ok", type: "APPROVAL", config: { approvalTimeoutMs: 1500 } }]);
    let n = 0;
    const start = (flow, input) => api("POST", runs, { workflowId: flow.id, input, idempotencyKey: `approval-run-${++n}` });
    const get = (run) => api("GET", `${runs}/${run.runId}`);
    const pendingId = (state) => state.pendingApproval.toolCalls[0].approvalId;
    const decide = (id, decision, comment) => api("POST", `/api/v1/approvals/${id}/decide`, { decision, ...(comment ? { comment } : {}) });

    // The device runs what it is given while `action` is in flight.
    const executed = [];
    const withDevice = async (action) => {
      let done = false;
      const pending = action.finally(() => { done = true; });
      pending.catch(() => {});
      while (!done) {
        const { status, body } = await beat(device.token);
        assert.equal(status, 200, JSON.stringify(body));
        for (const job of body.jobs) {
          const path = job.payload.operation.path;
          executed.push(`${job.kind} ${path}`);
          const report = path.startsWith("bad") ? { status: "FAILED", errorCode: "FILE_NOT_FOUND" } : { status: "SUCCEEDED", result: { ok: true } };
          assert.equal((await runtime(`jobs/${job.id}/status`, other.token, report)).status, 404, "another device cannot report this job");
          assert.equal((await runtime(`jobs/${job.id}/status`, device.token, report)).status, 200);
          assert.equal((await runtime(`jobs/${job.id}/status`, device.token, report)).status, 409, "a finished job cannot be reported again");
        }
        if (!done) await sleep(1200);
      }
      return pending;
    };
    const times = (entry) => executed.filter((item) => item === entry).length;

    // 1. No approval needed: runs straight through.
    const read = await withDevice(start(toolFlow, "READ r1"));
    assert.equal(read.status, "SUCCEEDED", JSON.stringify(read));
    assert.equal(times("WORKSPACE_READ r1"), 1);

    // 2. Approval needed: pauses with the whole context, runs nothing.
    const first = await withDevice(start(toolFlow, "DELETE f1"));
    assert.equal(first.status, "WAITING_FOR_APPROVAL", JSON.stringify(first));
    let run = await get(first);
    const pending = run.state.pendingApproval;
    assert.equal(pending.status, "AWAITING_APPROVAL");
    assert.equal(pending.executionId, first.runId);
    assert.equal(pending.workflowId, toolFlow.id);
    assert.equal(pending.stepId, "work");
    assert.equal(pending.agentId, agentId);
    assert.ok(pending.requestedById && pending.toolCalls[0].toolCallId);
    assert.deepEqual(pending.toolCalls[0].input, { path: "f1" });
    assert.equal(pending.checkpoint, undefined);
    assert.equal((await api("POST", `${runs}/${first.runId}/resume`, {})).status, "WAITING_FOR_APPROVAL");
    await beat(device.token);
    assert.equal(times("WORKSPACE_DELETE f1"), 0);

    // 3. A restart keeps the paused run.
    await rawaq("stop");
    await rawaq("start", "--no-open");
    assert.equal(await remote.localSignIn(), true);
    assert.equal((await get(first)).status, "WAITING_FOR_APPROVAL");

    // 4. Two decisions at once: one wins, the tool runs once, the model is not asked for the plan again.
    const before = modelCalls;
    const both = await withDevice(Promise.allSettled([decide(pendingId(run.state), "APPROVED"), decide(pendingId(run.state), "APPROVED")]));
    assert.equal(both.filter((r) => r.status === "fulfilled").length, 1, JSON.stringify(both));
    run = await get(first);
    assert.equal(run.status, "SUCCEEDED", JSON.stringify(run.state));
    assert.equal(times("WORKSPACE_DELETE f1"), 1);
    assert.equal(modelCalls - before, 1);
    await assert.rejects(decide(pending.toolCalls[0].approvalId, "APPROVED"), /APPROVAL_NOT_PENDING/);
    assert.equal((await api("POST", `${runs}/${first.runId}/resume`, {})).status, "SUCCEEDED");
    assert.equal(times("WORKSPACE_DELETE f1"), 1);

    // 5. Rejection: REJECTED with the reason, nothing runs.
    const second = await start(toolFlow, "DELETE f2");
    await withDevice(decide(pendingId((await get(second)).state), "REJECTED", "keep that file"));
    run = await get(second);
    assert.equal(run.status, "REJECTED");
    assert.equal(run.state.rejectionReason, "keep that file");
    await assert.rejects(api("POST", `${runs}/${second.runId}/resume`, {}), /WORKFLOW_RUN_NOT_RESUMABLE/);

    // 6. Timeout: EXPIRED, the late approval is refused, nothing runs.
    const third = await start(shortFlow, "DELETE f3");
    const lateId = pendingId((await get(third)).state);
    await sleep(2500);
    assert.equal((await get(third)).status, "EXPIRED");
    await assert.rejects(decide(lateId, "APPROVED"), /APPROVAL_NOT_PENDING/);
    const gate = await start(shortGate, "");
    const gateApproval = (await get(gate)).approvals[0].id;
    await sleep(2000);
    await assert.rejects(api("POST", `/api/v1/projects/${project.id}/workflow-approvals/${gateApproval}`, { decision: "APPROVED" }), /APPROVAL_NOT_PENDING/);
    assert.equal((await get(gate)).status, "EXPIRED");

    // 7. The tool fails after approval: the run is FAILED, not successful.
    const fourth = await start(toolFlow, "DELETE bad4");
    const failed = await withDevice(decide(pendingId((await get(fourth)).state), "APPROVED"));
    run = await get(fourth);
    assert.equal(run.status, "FAILED", JSON.stringify(failed));
    assert.equal(run.state.failure, "WORKFLOW_TOOL_FAILED");
    assert.equal(times("WORKSPACE_DELETE bad4"), 1);

    // 8. Cancel while waiting, for a tool approval and for an approval step.
    const fifth = await start(toolFlow, "DELETE f5");
    const cancelledId = pendingId((await get(fifth)).state);
    await api("POST", `${runs}/${fifth.runId}/cancel`, {});
    await assert.rejects(decide(cancelledId, "APPROVED"), /APPROVAL_NOT_PENDING/);
    const sixth = await start(gateFlow, "DELETE f6");
    const sixthApproval = (await get(sixth)).approvals[0].id;
    await api("POST", `${runs}/${sixth.runId}/cancel`, {});
    await assert.rejects(api("POST", `/api/v1/projects/${project.id}/workflow-approvals/${sixthApproval}`, { decision: "APPROVED" }), /APPROVAL_(NOT_PENDING|ALREADY_DECIDED)/);
    assert.equal((await get(sixth)).status, "CANCELLED");

    // Approval step then tool approval in one run.
    const seventh = await start(gateFlow, "DELETE f7");
    const stepDecision = await api("POST", `/api/v1/projects/${project.id}/workflow-approvals/${(await get(seventh)).approvals[0].id}`, { decision: "APPROVED" });
    assert.equal(stepDecision.run.status, "WAITING_FOR_APPROVAL", JSON.stringify(stepDecision));
    await withDevice(decide(pendingId((await get(seventh)).state), "APPROVED"));
    assert.equal((await get(seventh)).status, "SUCCEEDED");
    assert.equal(times("WORKSPACE_DELETE f7"), 1);

    // 9. Device offline: the run fails, and the job is withdrawn so it never runs later.
    const eighth = await start(offlineFlow, "DELETE f8");
    await decide(pendingId((await get(eighth)).state), "APPROVED");
    run = await get(eighth);
    assert.equal(run.status, "FAILED");
    assert.equal(run.state.failure, "WORKFLOW_TOOL_TIMEOUT");
    assert.deepEqual((await beat(device.token)).body.jobs, []);

    // 10. No way around the approval.
    const direct = { deviceId: device.deviceId, projectId: project.id, workspaceId: workspace.id, kind: "WORKSPACE_DELETE", payload: { path: "direct", approved: true }, idempotencyKey: "direct-delete-attempt-0001" };
    assert.equal((await api("POST", "/api/v1/runtime/jobs", direct)).code, "APPROVAL_REQUIRED");
    assert.equal((await api("POST", `/api/v1/projects/${project.id}/agents/${agentId}/jobs`, { roleKey: "file-keeper", job: { ...direct, projectId: undefined, idempotencyKey: "agent-delete-attempt-0001" } }).catch((error) => ({ code: String(error.message) }))).code !== undefined, true);
    const { key: gatewayKey } = await api("POST", `/api/v1/projects/${project.id}/api-keys`, { name: "approval" });
    const bypass = await fetch(`${API}/api/v1/approvals/${cancelledId}/decide`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${gatewayKey}` }, body: JSON.stringify({ decision: "APPROVED" }) });
    assert.ok([401, 403].includes(bypass.status), String(bypass.status));
    assert.deepEqual((await beat(device.token)).body.jobs, []);
    assert.equal(executed.some((item) => / (f2|f3|f5|f6|f8|direct)$/.test(item)), false, executed.join(", "));

    // Device credentials: wrong token, and unpairing.
    assert.equal((await beat("x".repeat(43))).status, 401);
    await api("POST", `/api/v1/runtime/devices/${device.deviceId}/revoke`, {});
    assert.equal((await beat(device.token)).status, 401);
    await assert.rejects(api("POST", "/api/v1/runtime/jobs", { ...direct, idempotencyKey: "direct-delete-attempt-0002", kind: "WORKSPACE_READ", payload: { path: "x" } }), /RUNTIME_/);

    // Upgrade regression: data migrations must reach rows protected by FORCE ROW LEVEL SECURITY.
    process.env.RAWAQ_HOME = home;
    const { execute } = await import("../lib/migrate.js");
    const { readConfig } = await import("../lib/core.js");
    const { DATABASE_URL } = await readConfig();
    await execute(DATABASE_URL, async (db) => {
      await db.query(`ALTER TABLE provider_connections NO FORCE ROW LEVEL SECURITY;
        UPDATE provider_connections SET "baseUrl" = 'https://api.mistral.ai/openai/v1', "timeoutMs" = 15000;
        ALTER TABLE provider_connections FORCE ROW LEVEL SECURITY;
        DELETE FROM _prisma_migrations WHERE migration_name = '0025_rls_data_repair'`);
    });
    await rawaq("stop");
    await rawaq("start", "--no-open");
    await execute(DATABASE_URL, async (db) => {
      await db.query("ALTER TABLE provider_connections NO FORCE ROW LEVEL SECURITY");
      const rows = (await db.query('SELECT "baseUrl", "timeoutMs" FROM provider_connections')).rows;
      await db.query("ALTER TABLE provider_connections FORCE ROW LEVEL SECURITY");
      assert.ok(rows.length > 0);
      for (const row of rows) assert.deepEqual([row.baseUrl, row.timeoutMs], ["https://api.mistral.ai/v1", 60000]);
    });

    // No secret in logs or backups.
    const backup = (await rawaq("backup")).match(/Backup created: (.+?) \(contains/)[1];
    await rawaq("stop");
    for (const file of [...await filesUnder(join(home, "logs")), ...((await stat(backup)).isDirectory() ? await filesUnder(backup) : [backup])]) {
      let data = await readFile(file);
      if (data[0] === 0x1f && data[1] === 0x8b) data = gunzipSync(data);
      for (const [label, secret] of [["provider key", PROVIDER_SECRET], ["device token", device.token], ["gateway key", gatewayKey]]) {
        assert.equal(data.includes(secret), false, `${label} found in ${file}`);
      }
    }
  } finally {
    await rawaq("stop").catch(() => {});
    provider.close();
    await rm(home, { recursive: true, force: true }).catch(() => {});
  }
});
