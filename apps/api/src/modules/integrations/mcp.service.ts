import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";
import { withTenantTransaction } from "../../infrastructure/database/transaction";
import { decryptSecret, encryptSecret } from "../secrets/encryption";

type Actor = { tenantId: string; [key: string]: unknown };
const NAME = "mcp:servers";
const TIMEOUT_MS = 20_000;

/** Header values and environment values are stored encrypted and are never returned. */
export const McpServerInputSchema = z.object({
  name: z.string().trim().min(2).max(80),
  transport: z.enum(["http", "sse", "stdio"]),
  url: z.string().trim().url().max(500).optional(),
  command: z.string().trim().min(1).max(300).optional(),
  args: z.array(z.string().max(500)).max(30).default([]),
  headers: z.record(z.string().max(80), z.string().max(2000)).default({}),
  env: z.record(z.string().max(80), z.string().max(2000)).default({}),
}).strict().superRefine((v, ctx) => {
  if (v.transport === "stdio") {
    if (!v.command) ctx.addIssue({ code: "custom", path: ["command"], message: "MCP_COMMAND_REQUIRED" });
  } else if (!v.url || !/^https?:$/.test(new URL(v.url).protocol)) {
    ctx.addIssue({ code: "custom", path: ["url"], message: "MCP_URL_REQUIRED" });
  }
});
type Stored = z.infer<typeof McpServerInputSchema> & { id: string };

const failure = (code: string) => Object.assign(new Error(code), { code });
const scope = (actor: Actor) => ({ ...actor, projectId: "" }) as never;
const view = (s: Stored) => ({ id: s.id, name: s.name, transport: s.transport, target: s.transport === "stdio" ? s.command : s.url, hasAuth: Object.keys(s.headers).length > 0 || Object.keys(s.env).length > 0 });

export class McpService {
  private async load(actor: Actor): Promise<Stored[]> {
    const row = await withTenantTransaction(scope(actor), (tx) => tx.secret.findFirst({
      where: { tenantId: actor.tenantId, projectId: null, name: NAME },
      select: { ciphertext: true, iv: true, authTag: true, keyVersion: true },
    }));
    if (!row) return [];
    try { return JSON.parse(decryptSecret(row)) as Stored[]; } catch { return []; }
  }

  private async save(actor: Actor, servers: Stored[]) {
    const encoded = encryptSecret(JSON.stringify(servers));
    await withTenantTransaction(scope(actor), (tx) => tx.secret.upsert({
      where: { tenantId_scopeKey_name: { tenantId: actor.tenantId, scopeKey: "_", name: NAME } },
      create: { tenantId: actor.tenantId, projectId: null, name: NAME, ...encoded },
      update: encoded,
      select: { id: true },
    }));
  }

  async list(actor: Actor) { return { items: (await this.load(actor)).map(view) }; }

  async add(actor: Actor, raw: unknown) {
    const input = McpServerInputSchema.parse(raw);
    const servers = await this.load(actor);
    if (servers.length >= 30) throw failure("MCP_LIMIT_REACHED");
    const server: Stored = { ...input, id: randomUUID() };
    await this.save(actor, [...servers, server]);
    return view(server);
  }

  async remove(actor: Actor, id: string) {
    const servers = await this.load(actor);
    if (!servers.some((s) => s.id === id)) throw failure("MCP_NOT_FOUND");
    await this.save(actor, servers.filter((s) => s.id !== id));
    return { removed: true };
  }

  /** Opens a real MCP session, reads the server's identity and tool list, and closes it again. */
  async test(actor: Actor, id: string) {
    const server = (await this.load(actor)).find((s) => s.id === id);
    if (!server) throw failure("MCP_NOT_FOUND");
    const started = Date.now();
    const client = new Client({ name: "rawaq-ai", version: "1.0.0" });
    try {
      let transport;
      if (server.transport === "stdio") {
        if (process.getuid?.() === 0) throw failure("MCP_STDIO_REFUSED_AS_ROOT");
        transport = new StdioClientTransport({ command: server.command!, args: server.args, env: { ...getDefaultEnvironment(), ...server.env }, stderr: "ignore" });
      } else {
        const init = { requestInit: { headers: server.headers } };
        transport = server.transport === "http"
          ? new StreamableHTTPClientTransport(new URL(server.url!), init)
          : new SSEClientTransport(new URL(server.url!), { ...init, eventSourceInit: { fetch: (u: string | URL, o?: RequestInit) => fetch(u, { ...o, headers: { ...(o?.headers as Record<string, string> | undefined), ...server.headers } }) } });
      }
      await client.connect(transport, { timeout: TIMEOUT_MS });
      const info = client.getServerVersion();
      const tools = await client.listTools(undefined, { timeout: TIMEOUT_MS });
      return {
        ok: true, ms: Date.now() - started, transport: server.transport,
        server: info ? { name: info.name, version: info.version } : null,
        protocolVersion: (transport as { protocolVersion?: string }).protocolVersion ?? null,
        tools: tools.tools.slice(0, 100).map((t) => ({ name: t.name, description: String(t.description ?? "").slice(0, 300) })),
      };
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "MCP_STDIO_REFUSED_AS_ROOT") throw error;
      throw failure("MCP_CONNECTION_FAILED");
    } finally {
      await client.close().catch(() => undefined);
    }
  }
}
