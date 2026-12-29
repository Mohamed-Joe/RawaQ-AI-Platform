// Live verification of one configured provider through the real gateway. Credentials never leave the gateway,
// only free models are called, and only error codes are reported (never provider response bodies).
import { deflateSync, crc32 } from "node:zlib";
import { withTenantTransaction } from "../../infrastructure/database/transaction";
import { toPrismaJson } from "../../infrastructure/database/prisma-json";
import { recordAudit, type ProviderManagementService, type ProviderManagerActor } from "../providers/provider-management.service";
import type { UnifiedGatewayService } from "../providers/unified-gateway.service";
import { modelTier } from "../providers/model-tier";
import { classify, errorCategory, isRetryable, retryDelayMs, type ErrorCategory } from "../classification/model-classification";

export type CheckStatus = "VERIFIED" | "FAILED" | "UNVERIFIED";
export interface CapabilityCheck { capability: string; status: CheckStatus; detail?: string; latencyMs?: number; httpStatus?: number; retryAfterSeconds?: number }

const RETRY_STATES = ["rate_limited", "quota_exhausted", "provider_error"];
const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});
type StoredModel = { id: string; modelId: string; billingMode: string; freeTierStatus: string; inputModalities: string[]; capabilities: unknown; capabilityStatus: unknown; rateLimits: unknown; metadata: unknown; pricingStatus: string; freeEligibility: string; failureCount: number; nextTestAt: Date | null; lastTestedAt: Date | null; verificationStatus: string };
type StoredProvider = { id: string; key: string; displayName: string; baseUrl: string; projectId: string | null; metadata: unknown };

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
  /** Actors seen since start: scheduled re-tests run on their behalf, under their own permissions. */
  private readonly actors = new Map<string, ProviderManagerActor>();
  private busy = false;

  constructor(private readonly management: ProviderManagementService, private readonly gateway: UnifiedGatewayService) {}

  /** Any signed-in use after a restart is enough for scheduled re-tests to resume. */
  async remember(actor: ProviderManagerActor): Promise<void> {
    if (this.actors.has(actor.tenantId)) return;
    try {
      await this.management.assertCanManage(actor);
      this.actors.set(actor.tenantId, actor);
    } catch {
      // Not allowed to manage providers: nothing is scheduled on this person's behalf.
    }
  }

  private readonly refreshing = new Map<string, Promise<void>>();

  /**
   * The gateway trusts a connection test for 5 minutes. Re-test stale providers right before a
   * request, so any client (terminal, desktop, API) finds a ready model without manual testing.
   */
  refreshHealth(tenantId: string, userId: string, maxAgeMs = 4 * 60_000): Promise<void> {
    let running = this.refreshing.get(tenantId);
    if (!running) {
      running = this.testStale(this.actors.get(tenantId) ?? { tenantId, userId, projectId: "" }, maxAgeMs)
        .catch((error) => { process.stderr.write(`provider refresh failed: ${code(error)}\n`); })
        .finally(() => this.refreshing.delete(tenantId));
      this.refreshing.set(tenantId, running);
    }
    return running;
  }

  private async testStale(actor: ProviderManagerActor, maxAgeMs: number): Promise<void> {
    const providers = await withTenantTransaction(actor, (tx) => tx.providerConnection.findMany({
      where: { tenantId: actor.tenantId, enabled: true, status: { not: "REMOVED" } },
      select: { id: true, projectId: true, healthChecks: { orderBy: { checkedAt: "desc" }, take: 1, select: { checkedAt: true } } },
    }));
    const stale = providers.filter((item) => Date.now() - (item.healthChecks[0]?.checkedAt.getTime() ?? 0) > maxAgeMs);
    await Promise.all(stale.map((item) => this.management.testConnection({ ...actor, projectId: item.projectId ?? "" }, item.id)
      .catch((error) => { process.stderr.write(`provider refresh failed: ${code(error)}\n`); })));
  }

  /** A model is called for a test only when its free route is already proven by its billing facts. */
  private testable(model: StoredModel): boolean {
    return modelTier({ billingMode: model.billingMode, freeTierStatus: model.freeTierStatus }) === "FREE";
  }

  private async load(actor: ProviderManagerActor, providerId: string) {
    this.actors.set(actor.tenantId, actor);
    const { provider, project, models } = await withTenantTransaction(actor, async (tx) => ({
      provider: await tx.providerConnection.findFirst({ where: { id: providerId, tenantId: actor.tenantId }, select: { id: true, key: true, displayName: true, baseUrl: true, projectId: true, metadata: true } }),
      project: await tx.projectWorkspace.findFirst({ where: { tenantId: actor.tenantId }, select: { id: true }, orderBy: { createdAt: "asc" } }),
      models: await tx.providerModel.findMany({ where: { providerId, provider: { tenantId: actor.tenantId } }, orderBy: [{ enabled: "desc" }, { lastTestedAt: { sort: "asc", nulls: "first" } }, { modelId: "asc" }] }),
    }));
    if (!provider) throw new Error("PROVIDER_NOT_FOUND");
    const projectId = provider.projectId ?? project?.id;
    return { provider, models, scope: projectId ? { tenantId: actor.tenantId, projectId } : null };
  }

  async verify(actor: ProviderManagerActor, providerId: string, maxModels = 3) {
    const connection = await this.management.testConnection(actor, providerId) as { available?: boolean; errorCode?: string | null };
    const { provider, models, scope } = await this.load(actor, providerId);
    const free = models.filter((model) => this.testable(model));
    const report = {
      provider: provider.displayName, key: provider.key, host: new URL(provider.baseUrl).host,
      connection: { available: connection.available === true, errorCode: connection.errorCode ?? null },
      discovered: models.length, free: free.length,
      tested: [] as Array<{ model: string; checks: CapabilityCheck[]; rateLimit?: string }>,
      status: "FAILED" as "LIVE_VERIFIED" | "FAILED" | "NO_FREE_MODEL",
    };
    if (!report.connection.available) return report;
    if (!free.length) return { ...report, status: "NO_FREE_MODEL" as const };
    if (!scope) throw new Error("PROJECT_REQUIRED");
    // A model still inside its back-off window is not asked again.
    const due = free.filter((model) => !model.nextTestAt || model.nextTestAt.getTime() <= Date.now());
    for (const model of due.slice(0, Math.max(1, maxModels))) {
      const { checks, limit } = await this.runTest(actor, provider, model, scope);
      report.tested.push({ model: model.modelId, checks, ...(limit ? { rateLimit: limit } : {}) });
      // The account's daily allowance is spent: every further model would only fail the same way.
      if (limit === "ACCOUNT_DAILY") break;
    }
    if (report.tested.some((entry) => entry.checks.some((check) => check.capability === "TEXT_GENERATION" && check.status === "VERIFIED"))) report.status = "LIVE_VERIFIED";
    return report;
  }

  private readonly preparing = new Set<string>();

  /**
   * After a successful connection, switch on and test every free model that was never tested,
   * so a new key is usable without manual steps. Paid and unproven models are never called.
   */
  async prepareNewModels(actor: ProviderManagerActor, providerId: string): Promise<void> {
    if (this.preparing.has(providerId)) return;
    this.preparing.add(providerId);
    try {
      const { provider, models, scope } = await this.load(actor, providerId);
      if (!scope) return;
      for (const model of models.filter((item) => this.testable(item) && !item.lastTestedAt)) {
        try {
          await this.management.setModelEnabled(actor, providerId, model.modelId, true);
          const { limit } = await this.runTest(actor, provider, model, scope);
          if (limit === "ACCOUNT_DAILY") break;
        } catch (error) {
          process.stderr.write(`new model test failed: ${code(error)}\n`);
        }
      }
    } finally {
      this.preparing.delete(providerId);
    }
  }

  async testModel(actor: ProviderManagerActor, providerId: string, modelId: string) {
    await this.management.listModels(actor, providerId); // authorizes
    const { provider, models, scope } = await this.load(actor, providerId);
    const model = models.find((item) => item.modelId === modelId);
    if (!model) throw new Error("PROVIDER_MODEL_NOT_FOUND");
    if (!this.testable(model)) throw new Error("MODEL_BLOCKED_BY_FREE_ONLY_POLICY");
    if (!scope) throw new Error("PROJECT_REQUIRED");
    const { checks, classification } = await this.runTest(actor, provider, model, scope);
    return { model: modelId, checks, ...classification };
  }

  private async runTest(actor: ProviderManagerActor, provider: StoredProvider, model: StoredModel, scope: { tenantId: string; projectId: string }) {
    const { checks, limit } = await this.checkModel(provider.key, model.modelId, scope, model.inputModalities.includes("image"));
    const text = checks[0]!;
    const ok = text.status === "VERIFIED";
    const failure: ErrorCategory | undefined = ok ? undefined : errorCategory(text.detail ?? "UNKNOWN_ERROR", text.httpStatus, limit);
    const classification = classify(model, failure);
    const capabilityStatus: Record<string, string> = { ...record(model.capabilityStatus) as Record<string, string> };
    const proven: string[] = [];
    for (const check of checks) {
      const category = check.status === "FAILED" ? errorCategory(check.detail ?? "", check.httpStatus) : undefined;
      // A temporary failure or a check that did not run never erases an earlier proof.
      if (check.status === "UNVERIFIED" || (category && isRetryable(category))) { capabilityStatus[check.capability] ??= "UNVERIFIED"; continue; }
      capabilityStatus[check.capability] = check.status === "VERIFIED" ? "VERIFIED" : category === "UNSUPPORTED_CAPABILITY" || (ok && category === "INVALID_REQUEST") ? "UNSUPPORTED" : "FAILED";
      if (check.status === "VERIFIED" && ["TEXT_GENERATION", "STRUCTURED_OUTPUT", "TOOL_CALLING", "VISION"].includes(check.capability)) proven.push(check.capability);
    }
    const failureCount = ok ? 0 : model.failureCount + 1;
    const now = new Date();
    const capabilities = [...new Set([...(Array.isArray(model.capabilities) ? model.capabilities.map(String) : []), ...proven])];
    // The provider asked for payment: the model leaves free use at once.
    const billing = classification.pricingStatus === "paid_verified" && model.billingMode !== "SELF_HOSTED"
      ? { billingMode: "CREDITS", freeTierStatus: "PAID", enabled: false }
      : {};
    await withTenantTransaction(actor, async (tx) => {
      await tx.providerModel.update({
        where: { id: model.id },
        data: {
          ...classification, ...billing, capabilityStatus: toPrismaJson(capabilityStatus), capabilities: toPrismaJson(capabilities),
          lastTestedAt: now, ...(ok ? { lastVerifiedAt: now } : {}), lastFailureCode: ok ? null : text.detail ?? "UNKNOWN_ERROR", failureCount,
          nextTestAt: failure && isRetryable(failure) ? new Date(now.getTime() + retryDelayMs(failureCount, text.retryAfterSeconds)) : null,
          metadata: toPrismaJson({ ...record(model.metadata), verification: { at: now.toISOString(), method: "live-gateway", checks } }),
        },
      });
      await recordAudit(tx, actor, "PROVIDER_MODEL_TESTED", provider.id, { model: model.modelId, success: ok, category: failure ?? null, pricingStatus: classification.pricingStatus });
      await tx.modelTestResult.create({
        data: {
          tenantId: actor.tenantId, providerModelId: model.id, success: ok, category: failure ?? null, errorCode: ok ? null : text.detail ?? "UNKNOWN_ERROR",
          httpStatus: text.httpStatus ?? null, latencyMs: text.latencyMs ?? null, retryable: failure ? isRetryable(failure) : false,
          pricingStatus: classification.pricingStatus, previousPricingStatus: model.pricingStatus, checks: toPrismaJson(checks),
        },
      });
    });
    return { checks, limit, classification };
  }

  async history(actor: ProviderManagerActor, providerId: string, modelId: string) {
    await this.management.listModels(actor, providerId); // authorizes
    return withTenantTransaction(actor, (tx) => tx.modelTestResult.findMany({
      where: { tenantId: actor.tenantId, model: { providerId, modelId, provider: { tenantId: actor.tenantId } } },
      orderBy: { testedAt: "desc" }, take: 50,
    }));
  }

  async overview(actor: ProviderManagerActor) {
    await this.management.getModelWarnings(actor); // authorizes
    this.actors.set(actor.tenantId, actor);
    return withTenantTransaction(actor, async (tx) => {
      const providers = await tx.providerConnection.findMany({
        where: { status: { not: "REMOVED" }, tenantId: actor.tenantId }, orderBy: { displayName: "asc" },
        include: { models: { orderBy: { modelId: "asc" }, include: { testResults: { orderBy: { testedAt: "desc" }, take: 20 } } } },
      });
      return providers.map((provider) => {
        const tests = provider.models.flatMap((model) => model.testResults);
        const models = provider.models.map((model) => ({
          modelId: model.modelId, displayName: model.displayName, enabled: model.enabled, billingMode: model.billingMode,
          availabilityStatus: model.availabilityStatus, accessStatus: model.accessStatus, pricingStatus: model.pricingStatus,
          freeEligibility: model.freeEligibility, executionStatus: model.executionStatus, verificationStatus: model.verificationStatus,
          capabilityStatus: model.capabilityStatus, lastTestedAt: model.lastTestedAt, lastVerifiedAt: model.lastVerifiedAt,
          lastFailureCode: model.lastFailureCode, nextTestAt: model.nextTestAt, latencyMs: model.testResults[0]?.latencyMs ?? null,
          testable: this.testable(model),
        }));
        const count = (test: (model: typeof models[number]) => boolean) => models.filter(test).length;
        return {
          id: provider.id, key: provider.key, name: provider.displayName, lastErrorCode: provider.lastErrorCode, lastSuccessfulTest: provider.lastSuccessfulTest,
                  discovered: models.length, freeVerified: count((model) => model.freeEligibility === "eligible"),
          paidVerified: count((model) => model.pricingStatus === "paid_verified"),
          unavailable: count((model) => model.availabilityStatus === "unavailable" || model.availabilityStatus === "temporarily_unavailable"),
          lastTestedAt: tests.map((test) => test.testedAt).sort((a, b) => b.getTime() - a.getTime())[0] ?? null,
          successRate: tests.length ? Math.round(tests.filter((test) => test.success).length * 100 / tests.length) : null,
          models,
        };
      });
    });
  }

  /** One pass of the scheduler: one due model per provider, and a daily model-list refresh. */
  async retestDue(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const actor of this.actors.values()) {
        const providers = await withTenantTransaction(actor, (tx) => tx.providerConnection.findMany({ where: { tenantId: actor.tenantId, enabled: true }, select: { id: true, lastModelSync: true } }));
        for (const item of providers) {
          try {
            if (!item.lastModelSync || Date.now() - item.lastModelSync.getTime() > 86_400_000) await this.management.testConnection(actor, item.id);
            const { provider, models, scope } = await this.load(actor, item.id);
            const model = models.find((entry) => RETRY_STATES.includes(entry.verificationStatus) && entry.nextTestAt && entry.nextTestAt.getTime() <= Date.now() && this.testable(entry));
            if (model && scope) await this.runTest(actor, provider, model, scope);
          } catch (error) {
            process.stderr.write(`scheduled model test failed: ${code(error)}\n`);
          }
        }
      }
    } finally {
      this.busy = false;
    }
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
        const { httpStatus, retryAfterSeconds } = error as { httpStatus?: number; retryAfterSeconds?: number };
        checks.push({ capability, status: "FAILED", detail: reason, latencyMs: Date.now() - started, ...(httpStatus ? { httpStatus } : {}), ...(retryAfterSeconds ? { retryAfterSeconds } : {}) });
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
