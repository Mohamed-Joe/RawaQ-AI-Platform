import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toolCommand, type ToolKey } from "./tools.service";
import type { ProviderAdapter, ProviderExecutionRequest, ProviderExecutionResult } from "../providers/provider.types";

// Runs an installed open-source tool (OpenCode) as a model source. The tool does its own sign-in with the
// account the owner linked; RawaQ decides which of its models are listed, free or paid, and who may use them.

export const TOOL_PROVIDER_TYPE = "TOOL_CLI";
export const toolProviderKey = (key: ToolKey) => `tool-${key}`;
export const toolKeyOf = (providerKey: string): ToolKey | null => providerKey === "tool-opencode" ? "opencode" : null;

const MAX_OUTPUT = 4_000_000;
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;

function run(cmd: string, args: string[], opts: { env?: Record<string, string>; cwd?: string; timeoutMs: number; signal?: AbortSignal | undefined }): Promise<string> {
  return new Promise((done, fail) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, env: { ...process.env, ...opts.env }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, shell: false });
    let out = "";
    const timer = setTimeout(() => { child.kill(); fail(new Error("TOOL_RUN_TIMEOUT")); }, opts.timeoutMs);
    const abort = () => { child.kill(); fail(new Error("TOOL_RUN_ABORTED")); };
    opts.signal?.addEventListener("abort", abort, { once: true });
    child.stdout.on("data", (chunk: Buffer) => { if (out.length < MAX_OUTPUT) out += chunk.toString("utf8"); });
    child.stderr.resume();
    child.on("error", () => { clearTimeout(timer); fail(new Error("TOOL_NOT_INSTALLED")); });
    child.on("exit", (code) => { clearTimeout(timer); opts.signal?.removeEventListener("abort", abort); code === 0 ? done(out) : fail(new Error("TOOL_RUN_FAILED")); });
  });
}

export type ToolModel = { id: string; name: string; free: boolean; context: number | null; output: number | null; input: number; outputCost: number; reasoning: boolean; toolcall: boolean; images: boolean };

/** `opencode models --verbose` prints "provider/model" then a JSON block with the published cost of that model. */
export function parseOpenCodeModels(text: string): ToolModel[] {
  const lines = text.replace(ANSI, "").split(/\r?\n/);
  const models: ToolModel[] = [];
  for (let i = 0; i < lines.length; i++) {
    const head = lines[i]!.trim();
    if (!/^[\w.-]+\/[^\s]+$/.test(head) || lines[i + 1]?.trim() !== "{") continue;
    let depth = 0; const block: string[] = [];
    for (i = i + 1; i < lines.length; i++) {
      block.push(lines[i]!);
      depth += (lines[i]!.match(/{/g)?.length ?? 0) - (lines[i]!.match(/}/g)?.length ?? 0);
      if (depth === 0) break;
    }
    try {
      const meta = JSON.parse(block.join("\n")) as Record<string, any>;
      const cost = meta.cost ?? {};
      const input = Number(cost.input ?? NaN), output = Number(cost.output ?? NaN);
      models.push({
        id: head, name: String(meta.name ?? head).slice(0, 200),
        free: Number.isFinite(input) && Number.isFinite(output) && input === 0 && output === 0,
        context: Number(meta.limit?.context) > 0 ? Math.trunc(Number(meta.limit.context)) : null,
        output: Number(meta.limit?.output) > 0 ? Math.trunc(Number(meta.limit.output)) : null,
        input: Number.isFinite(input) ? input : 0, outputCost: Number.isFinite(output) ? output : 0,
        reasoning: meta.capabilities?.reasoning === true, toolcall: meta.capabilities?.toolcall === true, images: meta.capabilities?.input?.image === true,
      });
    } catch { /* a block that is not JSON is skipped, never guessed */ }
  }
  return models;
}

export async function listToolModels(key: ToolKey, signal?: AbortSignal): Promise<ToolModel[]> {
  const found = toolCommand(key);
  if (!found || key !== "opencode") throw new Error("TOOL_NOT_INSTALLED");
  const home = await mkdtemp(join(tmpdir(), "rawaq-tool-"));
  try {
    return parseOpenCodeModels(await run(found.cmd, [...found.pre, "models", "--verbose"], { timeoutMs: 60_000, signal }));
  } finally { await rm(home, { recursive: true, force: true }); }
}

function transcript(request: ProviderExecutionRequest): string {
  const text = (content: unknown) => typeof content === "string" ? content
    : Array.isArray(content) ? content.map((part) => typeof part === "object" && part && typeof (part as any).text === "string" ? (part as any).text : "").join("\n") : "";
  const messages = request.messages ?? [];
  const body = messages.length === 1 ? text(messages[0]!.content)
    : messages.map((m) => `${m.role.toUpperCase()}: ${text(m.content)}`).join("\n\n");
  return body.slice(-100_000);
}

/** Pure chat: every tool the agent has is denied, so a model reached this way can answer but never touch files or run commands. */
const CHAT_ONLY = { $schema: "https://opencode.ai/config.json", autoupdate: false, share: "disabled", permission: { edit: "deny", bash: "deny", webfetch: "deny", doom_loop: "deny", external_directory: "deny" }, tools: { write: false, edit: false, bash: false, webfetch: false, patch: false, task: false } };

export class ToolCliAdapter implements ProviderAdapter {
  constructor(readonly providerKey: string) {}
  supports(operation: string) { return operation === "CHAT"; }

  async execute(request: ProviderExecutionRequest): Promise<ProviderExecutionResult> {
    const key = toolKeyOf(this.providerKey), found = key && toolCommand(key);
    if (!key || !found) throw new Error("TOOL_NOT_INSTALLED");
    if (!request.messages?.length) throw new Error("PROVIDER_MESSAGES_REQUIRED");
    const cwd = await mkdtemp(join(tmpdir(), "rawaq-tool-"));
    try {
      const out = await run(found.cmd, [...found.pre, "run", "-m", request.model, "--format", "json", transcript(request)],
        { cwd, timeoutMs: 120_000, signal: request.signal, env: { OPENCODE_CONFIG_CONTENT: JSON.stringify(CHAT_ONLY), OPENCODE_DISABLE_AUTOUPDATE: "1" } });
      let text = "", failed = false;
      for (const line of out.replace(ANSI, "").split(/\r?\n/)) {
        if (!line.startsWith("{")) continue;
        try {
          const event = JSON.parse(line) as Record<string, any>;
          if (event.type === "error") failed = true;
          const part = event.part ?? event;
          if ((event.type === "text" || part?.type === "text") && typeof part?.text === "string") text += part.text;
        } catch { /* not an event line */ }
      }
      if (failed && !text) throw new Error("PROVIDER_UPSTREAM_ERROR");
      if (!text.trim()) throw new Error("PROVIDER_EMPTY_RESPONSE");
      return { output: text.trim(), finishReason: "stop" };
    } finally { await rm(cwd, { recursive: true, force: true }); }
  }

  async discoverModels(): Promise<string[]> {
    const key = toolKeyOf(this.providerKey);
    return key ? (await listToolModels(key)).map((m) => m.id) : [];
  }
}
