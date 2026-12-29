// Image and video generation with the owner's own paid keys. Every run is a paid call: it needs the paid
// switch, the spending authorization and the monthly limit, and the price the owner entered for the model.
import { z } from "zod";
import { withTenantTransaction } from "../../infrastructure/database/transaction";
import { toPrismaJson } from "../../infrastructure/database/prisma-json";
import { AuthorizationService } from "../authorization/authorization.service";
import { PrismaPaidSpendGuard, type PaidSpendGuard } from "../billing/paid-spend.guard";
import { lookupWithRetry, object, requestPinnedDestination, resolveSafeProviderDestination } from "../providers/openai-compatible.adapter";
import { PrismaProviderUsageRecorder } from "../providers/prisma-provider-usage.recorder";
import { SecretVaultService } from "../secrets/secret-vault.service";

const KINDS = ["image", "video"] as const;
const CAPABILITY = { image: "IMAGE_GENERATION", video: "VIDEO_GENERATION" } as const;
const BILLING = "PAY_PER_REQUEST";
const modelId = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,159}$/).refine((v) => !v.includes(".."), "Invalid model id");

const ModelInput = z.object({ providerId: z.string().min(1).max(60), modelId, kind: z.enum(KINDS), pricePerRequest: z.number().positive().max(1000), enabled: z.boolean().default(true) }).strict();
const GenerateInput = z.object({ kind: z.enum(KINDS), prompt: z.string().trim().min(3).max(4000), model: z.string().max(230).optional() }).strict();

export type MediaProtocol = "replicate" | "fal" | "openai-images";

/** Which API a provider speaks for media, decided by its address alone. */
export function mediaProtocol(baseUrl: string): MediaProtocol {
  const host = new URL(baseUrl).hostname;
  if (host === "api.replicate.com") return "replicate";
  if (host === "queue.fal.run" || host === "fal.run") return "fal";
  return "openai-images";
}

export type MediaHttp = (url: URL, method: "GET" | "POST", headers: Record<string, string>, body: string | undefined) => Promise<{ status: number; body: string }>;

const pinnedHttp: MediaHttp = async (url, method, headers, body) => {
  if (url.protocol !== "https:") throw new Error("MEDIA_PROVIDER_REJECTED");
  const [address] = await resolveSafeProviderDestination(url, lookupWithRetry, false);
  return requestPinnedDestination(url, address!, method, headers, body, AbortSignal.timeout(120_000), 120_000);
};

/** Result addresses inside a provider's answer. Inline pictures are returned as data URLs. */
export function mediaOutputs(value: unknown, found: string[] = [], depth = 0): string[] {
  if (depth > 6 || found.length >= 8) return found;
  if (typeof value === "string") { if (/^https:\/\//.test(value)) found.push(value); }
  else if (Array.isArray(value)) for (const item of value) mediaOutputs(item, found, depth + 1);
  else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) {
    if (key === "b64_json" && typeof item === "string") found.push(`data:image/png;base64,${item}`);
    else mediaOutputs(item, found, depth + 1);
  }
  return found;
}

export class MediaService {
  constructor(
    private readonly credentials = new SecretVaultService(),
    private readonly authorization = new AuthorizationService(),
    private readonly spend: PaidSpendGuard = new PrismaPaidSpendGuard(),
    private readonly http: MediaHttp = pinnedHttp,
    private readonly pollMs = 3_000,
  ) {}

  private async models(tenantId: string) {
    return withTenantTransaction({ tenantId, projectId: "" }, (tx) => tx.providerModel.findMany({
      where: { billingMode: BILLING, provider: { tenantId, status: { not: "REMOVED" } } },
      include: { provider: { select: { id: true, key: true, displayName: true, baseUrl: true, projectId: true, scopeKey: true, credentialId: true } } },
      orderBy: { createdAt: "asc" },
    }));
  }

  async list(tenantId: string) {
    return (await this.models(tenantId)).map((row) => ({
      providerId: row.providerId, providerKey: row.provider.key, provider: row.provider.displayName, modelId: row.modelId,
      kind: row.outputModalities.includes("video") ? "video" : "image", pricePerRequest: Number(object(row.metadata).pricePerRequest ?? 0), enabled: row.enabled,
    }));
  }

  /** The owner adds a media model with the price of one run. */
  async saveModel(actor: { tenantId: string; userId: string }, raw: unknown) {
    await this.authorization.assertPermission(actor.tenantId, actor.userId, "platform.manage");
    const input = ModelInput.parse(raw);
    return withTenantTransaction({ tenantId: actor.tenantId, projectId: "" }, async (tx) => {
      const provider = await tx.providerConnection.findFirst({ where: { id: input.providerId, tenantId: actor.tenantId, status: { not: "REMOVED" } } });
      if (!provider) throw new Error("PROVIDER_NOT_FOUND");
      if (input.kind === "video" && mediaProtocol(provider.baseUrl) === "openai-images") throw new Error("MEDIA_PROVIDER_UNSUPPORTED");
      const existing = await tx.providerModel.findUnique({ where: { providerId_modelId: { providerId: input.providerId, modelId: input.modelId } } });
      // A chat model keeps its own pricing; it is never turned into a media model by accident.
      if (existing && existing.billingMode !== BILLING && existing.billingMode !== "UNKNOWN") throw new Error("MEDIA_REQUEST_INVALID");
      const data = {
        billingMode: BILLING, freeTierStatus: "PAID", enabled: input.enabled, availability: "AVAILABLE", privacyApproved: true,
        capabilities: toPrismaJson([CAPABILITY[input.kind]]), outputModalities: [input.kind],
        metadata: toPrismaJson({ pricePerRequest: input.pricePerRequest }),
      };
      await tx.providerModel.upsert({
        where: { providerId_modelId: { providerId: input.providerId, modelId: input.modelId } },
        create: { providerId: input.providerId, modelId: input.modelId, displayName: input.modelId, ...data },
        update: data,
      });
      return { ...input, providerKey: provider.key };
    });
  }

  async generate(actor: { tenantId: string; userId: string; projectId: string }, raw: unknown) {
    await this.authorization.assertPermission(actor.tenantId, actor.userId, "execution.submit");
    const input = GenerateInput.parse(raw);
    const wanted = input.model?.replace(/^paid:/, "");
    const row = (await this.models(actor.tenantId)).find((item) =>
      item.enabled && item.outputModalities.includes(input.kind) && item.provider.credentialId &&
      (!item.provider.projectId || item.provider.projectId === actor.projectId) &&
      (!wanted || wanted === item.modelId || wanted === `${item.provider.key}/${item.modelId}`));
    if (!row) throw new Error("MEDIA_MODEL_NOT_FOUND");
    const price = Number(object(row.metadata).pricePerRequest);
    if (!(price > 0)) throw new Error("PAID_PRICE_REQUIRED");
    const scope = { tenantId: actor.tenantId, projectId: actor.projectId };
    const release = await this.spend.reserve(scope, price);
    let billed = false, errorCode: string | undefined;
    const started = Date.now();
    try {
      const credential = await this.credentials.resolve(`provider-secret:/${actor.tenantId}/${row.provider.scopeKey}/${row.provider.credentialId}`, scope);
      const outputs = await this.run(row.provider.baseUrl, credential, row.modelId, input.prompt, () => { billed = true; });
      return { kind: input.kind, model: `${row.provider.key}/${row.modelId}`, outputs, cost: price };
    } catch (error) {
      errorCode = error instanceof Error && /^[A-Z0-9_]+$/.test(error.message) ? error.message : "MEDIA_GENERATION_FAILED";
      throw new Error(errorCode);
    } finally {
      // Once the provider accepted the job it may charge for it, even if it fails later.
      if (billed) await new PrismaProviderUsageRecorder().record({
        scope, providerId: row.providerId, providerKey: row.provider.key, modelKey: row.modelId, operation: input.kind.toUpperCase(),
        requestId: `media-${started}`, success: !errorCode, durationMs: Date.now() - started, ...(errorCode ? { errorCode } : {}), tier: "PAID", cost: price,
      }).catch((error) => { process.stderr.write(`media usage record failed: ${error instanceof Error ? error.name : "error"}\n`); });
      release();
    }
  }

  private async run(baseUrl: string, credential: string, model: string, prompt: string, accepted: () => void): Promise<string[]> {
    const protocol = mediaProtocol(baseUrl);
    const base = new URL(baseUrl);
    const headers = { authorization: protocol === "fal" ? `Key ${credential}` : `Bearer ${credential}`, "content-type": "application/json" };
    const call = async (url: URL, method: "GET" | "POST", body?: unknown) => {
      const response = await this.http(url, method, headers, body === undefined ? undefined : JSON.stringify(body));
      if (response.status === 401 || response.status === 403) throw new Error("PROVIDER_AUTHENTICATION_FAILED");
      if (response.status < 200 || response.status >= 300) throw new Error("MEDIA_PROVIDER_REJECTED");
      try { return object(JSON.parse(response.body) as unknown); } catch { throw new Error("MEDIA_PROVIDER_REJECTED"); }
    };
    // Follow-up addresses must stay on the provider's own host, so the key is never sent elsewhere.
    const sameHost = (value: unknown) => {
      const url = new URL(String(value));
      if (url.protocol !== "https:" || url.hostname !== base.hostname) throw new Error("MEDIA_PROVIDER_REJECTED");
      return url;
    };
    const root = baseUrl.replace(/\/$/, "");
    const wait = () => new Promise((resolve) => setTimeout(resolve, this.pollMs));
    const done = (value: unknown) => {
      const outputs = mediaOutputs(value);
      if (!outputs.length) throw new Error("MEDIA_GENERATION_FAILED");
      return outputs;
    };
    if (protocol === "openai-images") {
      const answer = await call(new URL(`${root}/images/generations`), "POST", { model, prompt, n: 1 });
      accepted();
      return done(answer.data);
    }
    if (protocol === "replicate") {
      let job = await call(new URL(`${root}/models/${model}/predictions`), "POST", { input: { prompt } });
      accepted();
      for (let i = 0; i < 100; i += 1) {
        if (job.status === "succeeded") return done(job.output);
        if (job.status === "failed" || job.status === "canceled") break;
        await wait();
        job = await call(sameHost(object(job.urls).get), "GET");
      }
      throw new Error("MEDIA_GENERATION_FAILED");
    }
    const job = await call(new URL(`${root}/${model}`), "POST", { prompt });
    accepted();
    const statusUrl = sameHost(job.status_url), responseUrl = sameHost(job.response_url);
    for (let i = 0; i < 100; i += 1) {
      const state = await call(statusUrl, "GET");
      if (state.status === "COMPLETED") return done(await call(responseUrl, "GET"));
      if (state.status !== "IN_QUEUE" && state.status !== "IN_PROGRESS") break;
      await wait();
    }
    throw new Error("MEDIA_GENERATION_FAILED");
  }
}
