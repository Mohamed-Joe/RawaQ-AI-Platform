// Live verification of one configured provider through the real gateway. Credentials never leave the gateway,
// only free models are called, and only error codes are reported (never provider response bodies).
import { deflateSync, crc32 } from "node:zlib";
import { withTenantTransaction } from "../../infrastructure/database/transaction";
import { toPrismaJson } from "../../infrastructure/database/prisma-json";
import type { ProviderManagementService, ProviderManagerActor } from "../providers/provider-management.service";
import type { UnifiedGatewayService } from "../providers/unified-gateway.service";
import { modelTier } from "../providers/model-tier";

export type CheckStatus = "VERIFIED" | "FAILED" | "UNVERIFIED";
export interface CapabilityCheck { capability: string; status: CheckStatus; detail?: string; latencyMs?: number }

/** After one of these, further calls to the model would only burn quota. */
const STOP = new Set(["PROVIDER_RATE_LIMITED", "FREE_QUOTA_EXCEEDED", "PROVIDER_PAYMENT_REQUIRED", "PROVIDER_AUTHENTICATION_FAILED", "MODEL_BLOCKED_BY_FREE_ONLY_POLICY", "MODEL_QUOTA_POLICY_REQUIRED", "PROVIDER_MODEL_NOT_FOUND"]);
const code = (error: unknown) => (error instanceof Error && /^[A-Z][A-Z0-9_]+$/.test(error.message) ? error.message : "UNKNOWN_ERROR");
/** A plain red 64x64 PNG made here, so the vision check sends no file of the owner's. */
function redSquare(): string {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const size = Buffer.alloc(4); size.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([size, body, sum]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(64, 0); header.writeUInt32BE(64, 4); header[8] = 8; header[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: 64 }, () => [255, 0, 0]).flat())]);
  const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: 64 }, () => row)))), chunk("IEND", Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString("base64")}`;
}
const WORD = "KIWI";
const TOOL = { name: "get_secret_number", description: "Returns the secret number.", parameters: { type: "object", properties: {}, additionalProperties: false } };

export class ProviderVerificationService {
  constructor(private readonly management: ProviderManagementService, private readonly gateway: UnifiedGatewayService) {}

  async verify(actor: ProviderManagerActor, providerId: string, maxModels = 3) {
    const connection = await this.management.testConnection(actor, providerId) as { available?: boolean; errorCode?: string | null };
    const { provider, project } = await withTenantTransaction(actor, async (tx) => ({
      provider: await tx.providerConnection.findFirst({ where: { id: providerId, tenantId: actor.tenantId }, select: { key: true, displayName: true, baseUrl: true, projectId: true } }),
      project: await tx.projectWorkspace.findFirst({ where: { tenantId: actor.tenantId }, select: { id: true }, orderBy: { createdAt: "asc" } }),
    }));
    if (!provider) throw new Error("PROVIDER_NOT_FOUND");
    const models = await withTenantTransaction(actor, (tx) => tx.providerModel.findMany({ where: { providerId }, orderBy: [{ enabled: "desc" }, { modelId: "asc" }] }));
    const free = models.filter((model) => modelTier({ billingMode: model.billingMode, freeTierStatus: model.freeTierStatus }) === "FREE");
    const report = {
      provider: provider.displayName, key: provider.key, host: new URL(provider.baseUrl).host,
      connection: { available: connection.available === true, errorCode: connection.errorCode ?? null },
      discovered: models.length, free: free.length,
      tested: [] as Array<{ model: string; checks: CapabilityCheck[]; rateLimit?: string }>,
      status: "FAILED" as "LIVE_VERIFIED" | "FAILED" | "NO_FREE_MODEL",
    };
    if (!report.connection.available) return report;
    if (!free.length) return { ...report, status: "NO_FREE_MODEL" as const };
    const projectId = provider.projectId ?? project?.id;
    if (!projectId) throw new Error("PROJECT_REQUIRED");
    const scope = { tenantId: actor.tenantId, projectId };

    for (const model of free.slice(0, Math.max(1, maxModels))) {
      const { checks, limit } = await this.checkModel(provider.key, model.modelId, scope, model.inputModalities.includes("image"));
      report.tested.push({ model: model.modelId, checks, ...(limit ? { rateLimit: limit } : {}) });
      const metadata = model.metadata && typeof model.metadata === "object" && !Array.isArray(model.metadata) ? model.metadata : {};
      await withTenantTransaction(actor, (tx) => tx.providerModel.update({
        where: { id: model.id },
        data: { metadata: toPrismaJson({ ...metadata, verification: { at: new Date().toISOString(), method: "live-gateway", checks } }) },
      }));
      // The account's daily allowance is spent: every further model would only fail the same way.
      if (limit === "ACCOUNT_DAILY") break;
    }
    if (report.tested.some((entry) => entry.checks.some((check) => check.capability === "TEXT_GENERATION" && check.status === "VERIFIED"))) report.status = "LIVE_VERIFIED";
    return report;
  }

  private async checkModel(providerKey: string, modelKey: string, scope: { tenantId: string; projectId: string }, seesImages: boolean) {
    let limit: string | undefined;
    const checks: CapabilityCheck[] = [];
    let stopped: string | undefined;
    let sequence = 0;
    const request = (extra: Record<string, unknown>) => ({ providerKey, modelKey, operation: "CHAT", parameters: { max_tokens: 256 }, requestId: `verify-${Date.now()}-${sequence++}`, ...extra });
    const call = (extra: Record<string, unknown>) => this.gateway.execute(request(extra), scope, undefined, { verification: true });
    const text = (result: { output?: unknown }) => (typeof result.output === "string" ? result.output : "");
    const check = async (capability: string, run: () => Promise<boolean>) => {
      if (stopped) { checks.push({ capability, status: "UNVERIFIED", detail: `not run after ${stopped}` }); return; }
      const started = Date.now();
      try {
        const ok = await run();
        checks.push({ capability, status: ok ? "VERIFIED" : "FAILED", ...(ok ? {} : { detail: "UNEXPECTED_RESPONSE" }), latencyMs: Date.now() - started });
      } catch (error) {
        const reason = code(error);
        limit = (error as { limitSource?: string }).limitSource ?? limit;
        if (STOP.has(reason)) stopped = reason;
        checks.push({ capability, status: "FAILED", detail: reason, latencyMs: Date.now() - started });
      }
    };
    await check("TEXT_GENERATION", async () => text(await call({ messages: [{ role: "user", content: "Reply with the single word OK." }] })).trim().length > 0);
    await check("MULTI_TURN", async () => text(await call({ messages: [
      { role: "user", content: `My code word is ${WORD}.` }, { role: "assistant", content: "Noted." },
      { role: "user", content: "What is my code word? Answer with the word only." },
    ] })).toUpperCase().includes(WORD));
    await check("STREAMING", async () => {
      const events = await this.gateway.stream(request({ messages: [{ role: "user", content: "Count from 1 to 3." }] }), scope, undefined, { verification: true });
      let chunks = 0;
      let done = false;
      for await (const event of events) { if (event.type === "text") chunks += 1; if (event.type === "done") done = true; }
      return chunks > 0 && done;
    });
    await check("STRUCTURED_OUTPUT", async () => {
      const result = await call({ operation: "STRUCTURED", messages: [{ role: "user", content: 'Answer with a JSON object exactly like {"ok": true} and nothing else.' }] });
      const value = typeof result.output === "string" ? JSON.parse(result.output) as unknown : result.output;
      return Boolean(value && typeof value === "object" && (value as { ok?: unknown }).ok === true);
    });
    await check("TOOL_CALLING", async () => {
      const ask = { role: "user", content: `Call the ${TOOL.name} tool, then tell me the number.` };
      const first = await call({ messages: [ask], tools: [TOOL] });
      const requested = first.toolCalls?.find((item) => item.name === TOOL.name);
      if (!requested) return false;
      // The full cycle: the tool result goes back and the answer must use it.
      const second = await call({ tools: [TOOL], messages: [ask,
        { role: "assistant", content: null, toolCalls: [requested] },
        { role: "tool", toolCallId: requested.id, content: "7391" },
      ] });
      return text(second).replace(/[,\s]/g, "").includes("7391");
    });
    if (seesImages) await check("VISION", async () => text(await call({ messages: [{ role: "user", content: [
      { type: "text", text: "What colour is this square? Answer with one word." },
      { type: "image_url", image_url: { url: redSquare() } },
    ] }] })).toLowerCase().includes("red"));
    else checks.push({ capability: "VISION", status: "UNVERIFIED", detail: "the model declares no image input" });
    return { checks, limit };
  }
}
