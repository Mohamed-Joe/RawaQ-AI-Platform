import { GatewayRequestSchema } from "./provider.schemas";
import type {
  CredentialResolver,
  ProviderRepository,
  ProviderExecutionRequest,
  ProviderExecutionResult,
  ProviderRequestScope,
  ProviderStreamEvent,
} from "./provider.types";
import { ProviderAdapterRegistry } from "./provider-adapter.registry";
import { isLocalAggregatorProviderKey } from "./provider-ecosystem.schemas";
import { isPaidModel, isQuotaLimited, modelTier, parseQuotaPolicy } from "./model-tier";
import { DenyFreeQuotaGuard, type FreeQuotaGuard } from "./free-quota.guard";
import { costOf, DenyPaidSpendGuard, type PaidSpendGuard } from "../billing/paid-spend.guard";

export interface GatewayUsageRecorder {
  record(input: {
    scope: ProviderRequestScope;
    requestId: string;
    providerId: string;
    providerKey: string;
    modelKey: string;
    operation: string;
    taskId?: string;
    success: boolean;
    durationMs: number;
    usage?: ProviderExecutionResult["usage"];
    routing?: ProviderExecutionResult["routing"];
    errorCode?: string;
    tier?: "FREE" | "PAID";
    cost?: number;
  }): Promise<void>;
}

export interface ProviderCostPolicy {
  assertAllowed(provider: import("./provider.types").ProviderRecord): void;
}

export class FreeOnlyProviderPolicy implements ProviderCostPolicy {
  assertAllowed(_provider: import("./provider.types").ProviderRecord) {
    // Billing eligibility is model/offer scoped, never provider scoped:
    // one provider can expose free, limited, trial and paid models together.
    // The selected model is checked by isFreeModel() before credentials are
    // resolved or any upstream request is sent. Limited offers stay blocked
    // unless their own model-level policy proves them eligible.
  }
}

/**
 * Set only by server code, never read from a request. Verification tests a free model before the user enables
 * it (or the provider) and before its capabilities are known; tier, quota and cost rules still apply.
 */
export interface GatewayCallOptions { verification?: boolean; freeRoute?: boolean }

export class UnifiedGatewayService {
  constructor(
    private readonly providers: ProviderRepository,
    private readonly adapters: ProviderAdapterRegistry,
    private readonly credentials: CredentialResolver,
    private readonly usage: GatewayUsageRecorder,
    private readonly costPolicy: ProviderCostPolicy = new FreeOnlyProviderPolicy(),
    private readonly quotaGuard: FreeQuotaGuard = new DenyFreeQuotaGuard(),
    private readonly spendGuard: PaidSpendGuard = new DenyPaidSpendGuard(),
  ) {}

  /** All admission checks and reservations. The caller owns `release` from here on and must call it exactly once. */
  private async prepare(raw: unknown, scope: ProviderRequestScope, options: GatewayCallOptions = {}) {
    const input = GatewayRequestSchema.parse(raw);
    if (!scope.tenantId || !scope.projectId) throw new Error("PROVIDER_SCOPE_REQUIRED");
    const started = Date.now();

    const provider = await this.providers.findByKey(input.providerKey, scope);
    if (!provider) throw new Error("PROVIDER_NOT_FOUND");
    if (provider.status !== "ACTIVE" && !options.verification) throw new Error("PROVIDER_NOT_ACTIVE");
    if (provider.healthStatus !== "AVAILABLE") throw new Error("PROVIDER_HEALTH_CHECK_REQUIRED");
    this.costPolicy.assertAllowed(provider);
    const adapter = this.adapters.get(provider);
    if (!adapter.supports(input.operation)) throw new Error("PROVIDER_OPERATION_UNSUPPORTED");
    const model = await this.providers.findModel(provider.id, input.modelKey, scope);
    if (options.verification && input.tier !== "FREE") throw new Error("MODEL_BLOCKED_BY_FREE_ONLY_POLICY");
    if (!model || (!model.enabled && !options.verification)) throw new Error("MODEL_NOT_AVAILABLE");
    if (!model.privacyApproved && !options.verification) throw new Error("MODEL_PRIVACY_NOT_APPROVED");
    if (provider.key === "freellmapi" && /^(?:auto(?::|$)|fusion$)/i.test(input.modelKey)) {
      throw new Error("AGGREGATOR_VIRTUAL_ROUTE_REQUIRES_UPSTREAM_POLICY");
    }
    if (isLocalAggregatorProviderKey(provider.key) && model.billingMode === "SELF_HOSTED") {
      throw new Error("AGGREGATOR_UPSTREAM_MODEL_CANNOT_BE_SELF_HOSTED");
    }
    // The request's tier and the model's tier must match; there is no fallback across them.
    const paid = input.tier === "PAID";
    // `freeRoute` is set only by verification, for an account the owner declared unable to be charged.
    const probing = Boolean(options.verification && options.freeRoute && !isPaidModel(model));
    if (modelTier(model) !== input.tier && !probing) throw new Error(paid ? "MODEL_NOT_IN_PAID_TIER" : "MODEL_BLOCKED_BY_FREE_ONLY_POLICY");
    // Free execution needs a real answer on record; only self-hosted models run without one.
    if (!paid && !options.verification && model.billingMode !== "SELF_HOSTED" && model.freeEligibility !== "eligible") throw new Error("MODEL_NOT_FREE_VERIFIED");
    const requiredCapability: Record<string, string[]> = {
      CHAT: ["TEXT_GENERATION"],
      STRUCTURED: ["STRUCTURED_OUTPUT"],
      EMBEDDINGS: ["EMBEDDINGS"],
      IMAGE: ["IMAGE_GENERATION"],
      AUDIO: ["AUDIO", "AUDIO_INPUT", "AUDIO_OUTPUT", "SPEECH_TO_TEXT", "TEXT_TO_SPEECH"],
    };
    const acceptedCapabilities = requiredCapability[input.operation] ?? [];
    if (!options.verification && !acceptedCapabilities.some((capability) => model.capabilities.includes(capability))) {
      throw new Error("MODEL_CAPABILITY_MISMATCH");
    }
    // Tool use needs a model verified for it; the check never relies on the model "probably" supporting tools.
    const usesTools = Boolean(input.tools?.length) ||
      Boolean(input.messages?.some((message) => message.toolCalls?.length || message.toolCallId));
    if (usesTools && !options.verification && !model.capabilities.includes("TOOL_CALLING")) throw new Error("MODEL_CAPABILITY_MISMATCH");
    const outputLimit = input.parameters.max_tokens ?? input.parameters.max_completion_tokens;
    if (typeof outputLimit === "number" && model.maxOutputTokens !== null && outputLimit > model.maxOutputTokens) {
      throw new Error("MODEL_OUTPUT_LIMIT_EXCEEDED");
    }

    // A free offer with a documented limit runs only under an enforced, valid quota policy.
    const quotaPolicy = isQuotaLimited(model) ? parseQuotaPolicy(model.rateLimits) : null;
    if (isQuotaLimited(model) && !quotaPolicy) throw new Error("MODEL_QUOTA_POLICY_REQUIRED");

    const credential = provider.secretReference ? await this.credentials.resolve(provider.secretReference, scope) : "";

    // Before a chat model is chosen, prove it answers and is free for this key (cached, so the probe costs one call per window).
    // A probe of a paid model would itself cost money, so paid models are not probed.
    if (input.operation === "CHAT" && !paid && !options.verification) await this.probeModel({ provider, model, adapter, credential, quotaPolicy, modelKey: input.modelKey }, scope);

    const request: ProviderExecutionRequest = {
      model: input.modelKey,
      operation: input.operation,
      ...(input.messages
        ? { messages: input.messages.map((message) => ({
            role: message.role,
            content: message.content ?? null,
            ...(message.toolCalls?.length ? { toolCalls: message.toolCalls } : {}),
            ...(message.toolCallId ? { toolCallId: message.toolCallId } : {}),
          })) }
        : {}),
      ...(input.tools?.length ? { tools: input.tools } : {}),
      ...(input.tools?.length && input.toolChoice ? { toolChoice: input.toolChoice } : {}),
      ...(input.input !== undefined ? { input: input.input } : {}),
      parameters: paid && typeof outputLimit !== "number" ? { ...input.parameters, max_tokens: paidOutputCap(model.maxOutputTokens) } : input.parameters,
      requestId: input.requestId,
    };

    const releaseQuota = quotaPolicy
      ? await this.quotaGuard.reserve(scope, {
          providerId: provider.id,
          modelRowId: model.id,
          policy: quotaPolicy,
          estimatedTokens: Math.ceil(promptCharacters(input) / 4) +
            (typeof outputLimit === "number" ? outputLimit : model.maxOutputTokens ?? 4096),
        })
      : undefined;
    let spend: PaidReservation | undefined;
    if (paid) {
      const prices = { inputPricePerMillion: model.inputPricePerMillion!, outputPricePerMillion: model.outputPricePerMillion! };
      // One token per character over-counts the prompt, which keeps the reservation above the real cost.
      const worstCase = costOf(prices, promptCharacters(input), typeof outputLimit === "number" ? outputLimit : paidOutputCap(model.maxOutputTokens));
      spend = { prices, worstCase, release: await this.spendGuard.reserve(scope, worstCase) };
    }
    const release = () => { releaseQuota?.(); spend?.release(); };
    return { input, provider, model, adapter, request, credential, release, started, spend };
  }

  private readonly probes = new Map<string, { ok: boolean; at: number; code?: string }>();

  /**
   * Live check of one model: it must accept a tiny request and return an answer without asking for payment.
   * A model that fails is skipped (so routing can fall back); one that asks for payment is excluded for good.
   */
  private async probeModel(
    p: { provider: { id: string; key: string; timeoutMs: number }; model: { id: string }; adapter: { execute: (r: ProviderExecutionRequest, c: string) => Promise<ProviderExecutionResult> }; credential: string; quotaPolicy: ReturnType<typeof parseQuotaPolicy> | null; modelKey: string },
    scope: ProviderRequestScope,
  ) {
    const modelKey = p.modelKey;
    const key = `${p.provider.id}:${p.model.id}`;
    const cached = this.probes.get(key);
    if (cached && Date.now() - cached.at < (cached.ok ? 30 * 60_000 : 2 * 60_000)) {
      if (!cached.ok) throw new Error(cached.code ?? "MODEL_PROBE_FAILED");
      return;
    }
    const releaseQuota = p.quotaPolicy
      ? await this.quotaGuard.reserve(scope, { providerId: p.provider.id, modelRowId: p.model.id, policy: p.quotaPolicy, estimatedTokens: 32 })
      : undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(p.provider.timeoutMs, 20_000));
    try {
      const result = await p.adapter.execute({
        model: modelKey, operation: "CHAT", messages: [{ role: "user", content: "ping" }],
        parameters: { max_tokens: 16 }, requestId: `probe-${p.model.id}-${Date.now()}`, signal: controller.signal,
      } as ProviderExecutionRequest, p.credential);
      if (result.output === undefined || result.output === null) throw new Error("MODEL_PROBE_EMPTY_RESPONSE");
      this.probes.set(key, { ok: true, at: Date.now() });
    } catch (error) {
      const code = controller.signal.aborted ? "PROVIDER_TIMEOUT" : error instanceof Error ? error.message : "MODEL_PROBE_FAILED";
      if (code === "PROVIDER_PAYMENT_REQUIRED") {
        await this.providers.excludePaidModel(p.provider.id, p.model.id, scope);
        this.probes.set(key, { ok: false, at: Date.now(), code: "MODEL_BLOCKED_BY_FREE_ONLY_POLICY" });
        throw new Error("MODEL_BLOCKED_BY_FREE_ONLY_POLICY");
      }
      this.probes.set(key, { ok: false, at: Date.now(), code });
      throw new Error(code);
    } finally { clearTimeout(timer); releaseQuota?.(); }
  }

  /** A provider asking for payment proves the model is not free for this key: stop using it. */
  private async excludeIfPaid(p: { spend?: PaidReservation | undefined; provider: { id: string }; model: { id: string } }, scope: ProviderRequestScope, errorCode: string) {
    // For a paid call "payment required" means no credit, not a wrongly labelled free model.
    if (!p.spend && errorCode === "PROVIDER_PAYMENT_REQUIRED") await this.providers.excludePaidModel(p.provider.id, p.model.id, scope);
  }

  private recordFailure(p: { spend?: PaidReservation | undefined; input: { requestId: string; modelKey: string; operation: string }; provider: { id: string; key: string }; started: number }, scope: ProviderRequestScope, errorCode: string) {
    return this.usage.record({
      scope,
      requestId: p.input.requestId,
      providerId: p.provider.id,
      providerKey: p.provider.key,
      modelKey: p.input.modelKey,
      operation: p.input.operation,
      ...(scope.taskId ? { taskId: scope.taskId } : {}),
      success: false,
      durationMs: Date.now() - p.started,
      errorCode,
      ...charge(p.spend, undefined, errorCode),
    });
  }

  async execute(raw: unknown, scope: ProviderRequestScope, externalSignal?: AbortSignal, options?: GatewayCallOptions): Promise<ProviderExecutionResult> {
    const prepared = await this.prepare(raw, scope, options);
    const { input, provider, adapter, request, credential, release, started } = prepared;
    const controller = new AbortController();
    const abortFromCaller = () => controller.abort();
    if (externalSignal?.aborted) controller.abort();
    else externalSignal?.addEventListener("abort", abortFromCaller, { once: true });
    const timeout = setTimeout(() => controller.abort(), provider.timeoutMs);
    let result: ProviderExecutionResult;
    try {
      result = await adapter.execute(
        { ...request, signal: controller.signal },
        credential,
      );
    } catch (error) {
      const normalizedError = externalSignal?.aborted
        ? new Error("PROVIDER_CANCELLED")
        : controller.signal.aborted
          ? new Error("PROVIDER_TIMEOUT")
          : error;
      try {
        await this.usage.record({
          scope,
          requestId: input.requestId,
          providerId: provider.id,
          providerKey: provider.key,
          modelKey: input.modelKey,
          operation: input.operation,
          ...(scope.taskId ? { taskId: scope.taskId } : {}),
          success: false,
          durationMs: Date.now() - started,
          errorCode: normalizedError instanceof Error
            ? normalizedError.message
            : "UNKNOWN_ERROR",
          ...charge(prepared.spend, undefined, normalizedError instanceof Error ? normalizedError.message : "UNKNOWN_ERROR"),
        });
        await this.excludeIfPaid(prepared, scope, normalizedError instanceof Error ? normalizedError.message : "");
      } finally { release(); }
      throw normalizedError;
    } finally {
      clearTimeout(timeout);
      externalSignal?.removeEventListener("abort", abortFromCaller);
    }
    try {
      await this.usage.record({
        scope,
        requestId: input.requestId,
        providerId: provider.id,
        providerKey: provider.key,
        modelKey: input.modelKey,
        operation: input.operation,
        ...(scope.taskId ? { taskId: scope.taskId } : {}),
        success: true,
        durationMs: Date.now() - started,
        ...(result.usage ? { usage: result.usage } : {}),
        ...charge(prepared.spend, result.usage),
        ...(result.routing ? { routing: result.routing } : {}),
      });
    } finally { release(); }
    return result;
  }

  /**
   * Streaming variant of execute() for CHAT. Resolves once the upstream accepted the request, so the
   * router can still fall back before any byte reaches the caller. Usage is recorded and reservations
   * are released when the stream ends, fails or is closed; closing early counts as a cancelled call.
   */
  async stream(raw: unknown, scope: ProviderRequestScope, externalSignal?: AbortSignal, options?: GatewayCallOptions): Promise<AsyncIterable<ProviderStreamEvent> & { close(): Promise<void> }> {
    const prepared = await this.prepare(raw, scope, options);
    const { input, provider, adapter, request, credential, release, started } = prepared;
    const controller = new AbortController();
    const abortFromCaller = () => controller.abort();
    if (externalSignal?.aborted) controller.abort();
    else externalSignal?.addEventListener("abort", abortFromCaller, { once: true });
    // Hard ceiling for one streamed call; silence is bounded separately by the adapter's idle timeout.
    const ceiling = setTimeout(() => controller.abort(), MAX_STREAM_MILLISECONDS);
    const cleanup = () => { clearTimeout(ceiling); externalSignal?.removeEventListener("abort", abortFromCaller); };
    const normalize = (error: unknown): Error => externalSignal?.aborted
      ? new Error("PROVIDER_CANCELLED")
      : controller.signal.aborted ? new Error("PROVIDER_TIMEOUT") : error instanceof Error ? error : new Error("UNKNOWN_ERROR");
    if (input.operation !== "CHAT") {
      cleanup(); release();
      throw new Error("PROVIDER_OPERATION_UNSUPPORTED");
    }
    let source: AsyncGenerator<ProviderStreamEvent, void>;
    try {
      source = adapter.stream
        ? await adapter.stream({ ...request, signal: controller.signal }, credential)
        : emulatedStream(await adapter.execute({ ...request, signal: controller.signal }, credential));
    } catch (error) {
      const normalized = normalize(error);
      try { await this.recordFailure(prepared, scope, normalized.message); await this.excludeIfPaid(prepared, scope, normalized.message); } finally { cleanup(); release(); }
      throw normalized;
    }
    let usage: ProviderExecutionResult["usage"];
    let ended = false;
    const excludeIfPaid = (errorCode: string) => this.excludeIfPaid(prepared, scope, errorCode);
    const finish = async (errorCode?: string) => {
      if (ended) return;
      ended = true;
      try {
        if (errorCode) { await this.recordFailure(prepared, scope, errorCode); await excludeIfPaid(errorCode); }
        else {
          await this.usage.record({
            scope, requestId: input.requestId, providerId: provider.id, providerKey: provider.key,
            modelKey: input.modelKey, operation: input.operation,
            ...(scope.taskId ? { taskId: scope.taskId } : {}),
            success: true, durationMs: Date.now() - started,
            ...(usage ? { usage } : {}),
            ...charge(prepared.spend, usage),
          });
        }
      } finally { cleanup(); release(); }
    };
    return {
      [Symbol.asyncIterator]() {
        return {
          async next(): Promise<IteratorResult<ProviderStreamEvent>> {
            if (ended) return { done: true, value: undefined };
            try {
              const step = await source.next();
              if (step.done) { await finish(); return { done: true, value: undefined }; }
              if (step.value.type === "done") usage = step.value.usage;
              return step;
            } catch (error) {
              const normalized = normalize(error);
              await finish(normalized.message);
              throw normalized;
            }
          },
          async return(): Promise<IteratorResult<ProviderStreamEvent>> {
            await closeStream();
            return { done: true, value: undefined };
          },
        };
      },
      close: () => closeStream(),
    };
    async function closeStream() {
      if (ended) return;
      controller.abort();
      try { await source.return(undefined); } catch { /* already failed or closed */ }
      await finish("PROVIDER_CANCELLED");
    }
  }
}

const MAX_STREAM_MILLISECONDS = 10 * 60_000;

interface PaidReservation { prices: { inputPricePerMillion: number; outputPricePerMillion: number }; worstCase: number; release: () => void }

const paidOutputCap = (modelLimit: number | null) => Math.min(modelLimit ?? 1024, 4096);

/** Rejections the provider does not bill. Any other failure may have been billed, so it is charged in full. */
const UNBILLED_ERRORS = new Set(["PROVIDER_AUTHENTICATION_FAILED", "PROVIDER_RATE_LIMITED", "PROVIDER_PAYMENT_REQUIRED", "PROVIDER_ACCOUNT_CREDIT_REQUIRED", "PROVIDER_MODEL_NOT_FOUND"]);

function charge(spend: PaidReservation | undefined, usage?: ProviderExecutionResult["usage"], errorCode?: string): { tier?: "PAID"; cost?: number } {
  if (!spend) return {};
  if (errorCode) return { tier: "PAID", cost: UNBILLED_ERRORS.has(errorCode) ? 0 : spend.worstCase };
  // Without token counts the worst case is charged, never zero.
  return { tier: "PAID", cost: usage?.inputTokens !== undefined && usage.outputTokens !== undefined ? costOf(spend.prices, usage.inputTokens, usage.outputTokens) : spend.worstCase };
}

/** For adapters without native streaming: the completed answer replayed as one burst of events. */
async function* emulatedStream(result: ProviderExecutionResult): AsyncGenerator<ProviderStreamEvent, void> {
  if (typeof result.output === "string" && result.output) yield { type: "text", text: result.output };
  else if (result.output !== null && result.output !== undefined && typeof result.output !== "string") yield { type: "text", text: JSON.stringify(result.output) };
  for (const [index, call] of (result.toolCalls ?? []).entries()) {
    yield { type: "toolCallDelta", index, id: call.id, name: call.name, arguments: call.arguments };
  }
  yield { type: "done", ...(result.finishReason ? { finishReason: result.finishReason } : {}), ...(result.usage ? { usage: result.usage } : {}) };
}

function promptCharacters(input: { messages?: Array<{ content?: unknown; toolCalls?: unknown }> | undefined; input?: unknown; tools?: unknown }): number {
  const measure = (value: unknown) => (typeof value === "string" ? value.length : (JSON.stringify(value ?? "") ?? "").length);
  return (input.messages ?? []).reduce((sum, message) => sum + measure(message.content) + measure(message.toolCalls ?? ""), 0) +
    measure(input.input) + measure(input.tools ?? "");
}
