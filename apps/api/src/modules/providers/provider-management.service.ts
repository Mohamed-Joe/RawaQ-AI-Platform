import { CapabilitySchema, EXECUTABLE_MODEL_CAPABILITIES } from "../capabilities/capability";
import { withTenantTransaction } from "../../infrastructure/database/transaction";
import { toPrismaJson } from "../../infrastructure/database/prisma-json";
import { AuthorizationService } from "../authorization/authorization.service";
import { encryptSecret } from "../secrets/encryption";
import { isLocalProviderEndpoint, ProviderDefinitionSchema, ProviderModelDefinitionSchema, ProviderUpdateSchema } from "./provider.schemas";
import type { ProviderRecord, ProviderRequestScope } from "./provider.types";
import { ProviderAdapterRegistry } from "./provider-adapter.registry";
import { classifyListedPricing, isPaidModel, isQuotaLimited, modelTier, parseQuotaPolicy } from "./model-tier";
import { readQuotaUsage, sumQuotaUsage } from "./free-quota.guard";
import { isLocalAggregatorProviderKey, mergeProviderModelMetadata, toLegacyOfferPolicy } from "./provider-ecosystem.schemas";
import { SecretVaultService } from "../secrets/secret-vault.service";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { z } from "zod";

export interface ProviderManagerActor extends ProviderRequestScope {
  userId: string;
}

export interface ModelAvailabilityPolicy {
  freeModelsEnabled: boolean;
}

const MODEL_POLICY_KEY = "ai.modelAvailabilityPolicy";
const DEFAULT_MODEL_POLICY: ModelAvailabilityPolicy = { freeModelsEnabled: false };

export class ProviderManagementService {
  constructor(
    private readonly authorization = new AuthorizationService(),
    private readonly adapters = new ProviderAdapterRegistry(),
    private readonly credentials = new SecretVaultService(),
  ) {}

  async getModelAvailabilityPolicy(actor: ProviderManagerActor): Promise<ModelAvailabilityPolicy> {
    await this.authorize(actor, "provider.manage");
    const setting = await withTenantTransaction(actor, (tx) => tx.setting.findFirst({
      where: { tenantId: actor.tenantId, projectId: null, key: MODEL_POLICY_KEY },
      select: { value: true },
    }));
    const value = setting?.value;
    if (!value || typeof value !== "object" || Array.isArray(value)) return { ...DEFAULT_MODEL_POLICY };
    return { freeModelsEnabled: (value as Record<string, unknown>).freeModelsEnabled === true };
  }

  async setModelAvailabilityPolicy(actor: ProviderManagerActor, raw: unknown): Promise<ModelAvailabilityPolicy> {
    await this.authorize(actor, "provider.manage");
    const value: ModelAvailabilityPolicy = z.object({ freeModelsEnabled: z.boolean() }).strict().parse(raw);
    await withTenantTransaction(actor, async (tx) => {
      const existing = await tx.setting.findFirst({
        where: { tenantId: actor.tenantId, projectId: null, key: MODEL_POLICY_KEY },
        select: { id: true },
      });
      if (existing) {
        await tx.setting.update({ where: { id: existing.id }, data: { value: toPrismaJson(value) } });
      } else {
        await tx.setting.create({
          data: { tenantId: actor.tenantId, projectId: null, key: MODEL_POLICY_KEY, value: toPrismaJson(value) },
        });
      }
      await recordAudit(tx, actor, "MODEL_AVAILABILITY_POLICY_UPDATED", actor.tenantId, { ...value });
    });
    return value;
  }

  async getPlatformModelPolicy(actor: ProviderManagerActor) {
    await this.authorize(actor, "platform.manage");
    const policy = await withTenantTransaction(actor, (tx) => tx.globalModelPolicy.findUnique({ where: { id: 1 } }));
    if (!policy) throw new Error("PLATFORM_MODEL_POLICY_MISSING");
    return {
      freeModelsEnabled: policy.freeModelsEnabled,
      localModelsEnabled: policy.localModelsEnabled,
      customProvidersEnabled: policy.customProvidersEnabled,
      automaticDiscovery: policy.automaticDiscovery,
      automaticRefresh: policy.automaticRefresh,
      paidModelsEnabled: policy.paidModelsEnabled,
      paidSpendingAuthorized: policy.paidSpendingAuthorized,
      monthlyCostLimit: policy.monthlyCostLimit == null ? null : Number(policy.monthlyCostLimit),
      paidSpentThisMonth: await this.paidSpentThisMonth(actor),
    };
  }

  private async paidSpentThisMonth(actor: ProviderManagerActor): Promise<number> {
    const now = new Date();
    const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const sum = await withTenantTransaction({ tenantId: actor.tenantId, projectId: "" }, (tx) => tx.providerUsage.aggregate({ _sum: { cost: true }, where: { tenantId: actor.tenantId, tier: "PAID", createdAt: { gte: since } } }));
    return Number(sum._sum.cost ?? 0);
  }

  async setPlatformModelPolicy(actor: ProviderManagerActor, raw: unknown) {
    await this.authorize(actor, "platform.manage");
    const input = z.object({
      freeModelsEnabled: z.boolean(),
      localModelsEnabled: z.boolean(),
      customProvidersEnabled: z.boolean(),
      automaticDiscovery: z.boolean(),
      automaticRefresh: z.boolean(),
      // Optional so that saving the free settings never changes the paid ones.
      paidModelsEnabled: z.boolean().optional(),
      paidSpendingAuthorized: z.boolean().optional(),
      monthlyCostLimit: z.number().positive().max(1_000_000).nullable().optional(),
      paidSpentThisMonth: z.number().optional(),
    }).strict().parse(raw);
    if (input.automaticRefresh && !input.automaticDiscovery) throw new Error("AUTOMATIC_REFRESH_REQUIRES_DISCOVERY");
    const policy = await withTenantTransaction(actor, async (tx) => {
      const updated = await tx.globalModelPolicy.update({
        where: { id: 1 },
        data: { ...(Object.fromEntries(Object.entries(input).filter(([key, value]) => value !== undefined && key !== "paidSpentThisMonth")) as Prisma.GlobalModelPolicyUncheckedUpdateInput), updatedByUserId: actor.userId },
      });
      await recordAudit(tx, actor, "PLATFORM_MODEL_POLICY_UPDATED", "1", input);
      return updated;
    });
    return {
      freeModelsEnabled: policy.freeModelsEnabled,
      localModelsEnabled: policy.localModelsEnabled,
      customProvidersEnabled: policy.customProvidersEnabled,
      automaticDiscovery: policy.automaticDiscovery,
      automaticRefresh: policy.automaticRefresh,
    };
  }

  async create(actor: ProviderManagerActor, raw: unknown) {
    await this.authorize(actor, "provider.manage");
    const input = ProviderDefinitionSchema.parse(raw);
    const globalPolicy = await withTenantTransaction(actor, (tx) => tx.globalModelPolicy.findUnique({ where: { id: 1 } }));
    if (!globalPolicy?.customProvidersEnabled) throw new Error("CUSTOM_PROVIDERS_DISABLED");
    if (isLocalProviderEndpoint(input.baseUrl) && !globalPolicy.localModelsEnabled) {
      throw new Error("LOCAL_MODELS_DISABLED");
    }
    if (isPaidModel(input) && !globalPolicy.paidModelsEnabled) throw new Error("PAID_PROVIDER_NOT_ALLOWED");
    if (input.authenticationType === "BEARER" && !input.apiKey) {
      throw new Error("PROVIDER_API_KEY_REQUIRED");
    }
    if (input.authenticationType === "NONE" && !input.providerType.startsWith("LOCAL_")) {
      throw new Error("ANONYMOUS_AUTH_LOCAL_ONLY");
    }
    if (!this.adapters.supports(input.providerType)) throw new Error("PROVIDER_TYPE_UNSUPPORTED");
    const secret = input.apiKey ? encryptSecret(input.apiKey) : undefined;
    const { apiKey: _apiKey, metadata, customHeaders, pricingMetadata, privacyMetadata, ...definition } = input;

    return withTenantTransaction(actor, async (tx) => {
      const createdSecret = secret
        ? await tx.providerCredential.create({
            data: {
              tenantId: actor.tenantId,
              projectId: actor.projectId || null,
              scopeKey: actor.projectId || "_",
              name: `provider:${input.key}`,
              ...secret,
            },
            select: { id: true },
          })
        : undefined;
      const connection = await tx.providerConnection.create({
        data: {
          key: definition.key,
          displayName: definition.name,
          providerType: definition.providerType,
          tenantId: actor.tenantId,
          projectId: actor.projectId || null,
          scopeKey: actor.projectId || "_",
          baseUrl: definition.baseUrl,
          authenticationType: definition.authenticationType,
          ...(createdSecret ? { credentialId: createdSecret.id } : {}),
          ...(definition.apiVersion ? { apiVersion: definition.apiVersion } : {}),
          customHeaders: toPrismaJson(customHeaders),
          timeoutMs: definition.timeoutMs,
          maxRetries: definition.maxRetries,
          enabled: false,
          status: "DISABLED",
          billingMode: definition.billingMode,
          freeTierStatus: definition.freeTierStatus,
          metadata: toPrismaJson(metadata),
          pricingMetadata: toPrismaJson(pricingMetadata),
          privacyMetadata: toPrismaJson(privacyMetadata),
        },
        select: safeProviderSelect,
      });
      await recordAudit(tx, actor, "PROVIDER_CREATED", connection.id, { key: connection.key });
      return connection;
    });
  }

  async list(actor: ProviderManagerActor) {
    await this.authorize(actor, "provider.manage");
    return withTenantTransaction(actor, (tx) => tx.providerConnection.findMany({
      where: {
        status: { not: "REMOVED" },
        OR: [
          { tenantId: actor.tenantId, projectId: actor.projectId || null },
          ...(actor.projectId ? [{ tenantId: actor.tenantId, projectId: null }] : []),
        ],
      },
      select: safeProviderSelect,
      orderBy: { updatedAt: "desc" },
    }));
  }

  /**
   * The key is always deleted. A provider nothing refers to goes with its models; one with recorded
   * usage or runs is kept hidden under a freed key. The database decides which: usage rows of other
   * projects are not visible from here, so they cannot be counted reliably.
   */
  async remove(actor: ProviderManagerActor, providerId: string) {
    await this.authorize(actor, "provider.manage");
    try {
      return await this.removeProvider(actor, providerId, false);
    } catch (error) {
      if (!/foreign key constraint|P2003/i.test(`${(error as { code?: string }).code} ${(error as Error).message}`)) throw error;
      return this.removeProvider(actor, providerId, true);
    }
  }

  private removeProvider(actor: ProviderManagerActor, providerId: string, keepHistory: boolean) {
    return withTenantTransaction(actor, async (tx) => {
      const provider = await tx.providerConnection.findFirst({
        where: { id: providerId, tenantId: actor.tenantId, projectId: actor.projectId || null, status: { not: "REMOVED" } },
        select: { id: true, key: true, credentialId: true },
      });
      if (!provider) throw new Error("PROVIDER_NOT_FOUND");
      if (keepHistory) {
        await tx.providerModel.updateMany({ where: { providerId }, data: { enabled: false } });
        await tx.providerConnection.update({ where: { id: providerId }, data: {
          key: `${provider.key}.removed.${Date.now()}`, status: "REMOVED", enabled: false,
          credentialId: null, lastSuccessfulTest: null, lastErrorCode: null,
        } });
      } else {
        await tx.providerConnection.delete({ where: { id: providerId } });
      }
      if (provider.credentialId) await tx.providerCredential.deleteMany({ where: { id: provider.credentialId, tenantId: actor.tenantId } });
      await recordAudit(tx, actor, "PROVIDER_REMOVED", providerId, { key: provider.key, historyKept: keepHistory });
      return { removed: true, historyKept: keepHistory };
    });
  }

  async listModels(actor: ProviderManagerActor, providerId: string) {
    await this.authorize(actor, "provider.manage");
    return withTenantTransaction(actor, async (tx) => {
      const provider = await tx.providerConnection.findFirst({
        where: { id: providerId, tenantId: actor.tenantId, projectId: actor.projectId || null, status: { not: "REMOVED" } },
        select: { id: true },
      });
      if (!provider) throw new Error("PROVIDER_NOT_FOUND");
      return tx.providerModel.findMany({
        where: { providerId },
        select: {
          id: true,
          modelId: true,
          displayName: true,
          family: true,
          version: true,
          contextWindow: true,
          maxOutputTokens: true,
          inputModalities: true,
          outputModalities: true,
          capabilities: true,
          features: true,
          billingMode: true,
          freeTierStatus: true,
          rateLimits: true,
          lifecycle: true,
          availability: true,
          privacyApproved: true,
          officialDocumentationUrl: true,
          lastVerifiedAt: true,
          metadata: true,
          enabled: true,
          visible: true,
        },
        orderBy: { modelId: "asc" },
      });
    });
  }

  async update(actor: ProviderManagerActor, providerId: string, raw: unknown) {
    await this.authorize(actor, "provider.manage");
    const input = ProviderUpdateSchema.parse(raw);
    return withTenantTransaction(actor, async (tx) => {
      const existing = await tx.providerConnection.findFirst({
        where: { id: providerId, tenantId: actor.tenantId, projectId: actor.projectId || null, status: { not: "REMOVED" } },
        select: { id: true, providerType: true, baseUrl: true },
      });
      if (!existing) throw new Error("PROVIDER_NOT_FOUND");
      const nextProviderType = input.providerType ?? existing.providerType;
      if (!this.adapters.supports(nextProviderType)) throw new Error("PROVIDER_TYPE_UNSUPPORTED");
      const nextBaseUrl = input.baseUrl ?? existing.baseUrl;
      const localEndpoint = isLocalProviderEndpoint(nextBaseUrl);
      if (nextProviderType.startsWith("LOCAL_") && !localEndpoint) throw new Error("LOCAL_PROVIDER_ENDPOINT_REQUIRED");
      if (localEndpoint && !nextProviderType.startsWith("LOCAL_")) throw new Error("LOCAL_PROVIDER_CONNECTOR_REQUIRED");
      if (localEndpoint) {
        const policy = await tx.globalModelPolicy.findUnique({ where: { id: 1 }, select: { localModelsEnabled: true } });
        if (!policy?.localModelsEnabled) throw new Error("LOCAL_MODELS_DISABLED");
      }
      const updated = await tx.providerConnection.update({
        where: { id: providerId },
        data: {
          ...(input.name !== undefined ? { displayName: input.name } : {}),
          ...(input.providerType !== undefined ? { providerType: input.providerType } : {}),
          ...(input.baseUrl !== undefined ? { baseUrl: input.baseUrl } : {}),
          ...(input.authenticationType !== undefined ? { authenticationType: input.authenticationType } : {}),
          ...(input.apiVersion !== undefined ? { apiVersion: input.apiVersion } : {}),
          ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
          ...(input.maxRetries !== undefined ? { maxRetries: input.maxRetries } : {}),
          ...(input.billingMode !== undefined ? { billingMode: input.billingMode } : {}),
          ...(input.freeTierStatus !== undefined ? { freeTierStatus: input.freeTierStatus } : {}),
          ...(input.customHeaders !== undefined ? { customHeaders: toPrismaJson(input.customHeaders) } : {}),
          ...(input.metadata !== undefined ? { metadata: toPrismaJson(input.metadata) } : {}),
          ...(input.pricingMetadata !== undefined ? { pricingMetadata: toPrismaJson(input.pricingMetadata) } : {}),
          ...(input.privacyMetadata !== undefined ? { privacyMetadata: toPrismaJson(input.privacyMetadata) } : {}),
          enabled: false,
          status: "DISABLED",
          lastSuccessfulTest: null,
          lastErrorCode: null,
        },
        select: safeProviderSelect,
      });
      await tx.providerHealth.deleteMany({ where: { providerId } });
      await recordAudit(tx, actor, "PROVIDER_UPDATED", providerId, { fields: Object.keys(input) });
      return updated;
    });
  }

  async rotateKey(actor: ProviderManagerActor, providerId: string, apiKey: string) {
    await this.authorize(actor, "provider.manage");
    if (!apiKey || apiKey.length > 4096) throw new Error("PROVIDER_API_KEY_INVALID");
    const encrypted = encryptSecret(apiKey);
    return withTenantTransaction(actor, async (tx) => {
      const provider = await tx.providerConnection.findFirst({
        where: {
          id: providerId,
          tenantId: actor.tenantId,
          projectId: actor.projectId || null,
          status: { not: "REMOVED" },
        },
        select: { id: true, key: true, credentialId: true },
      });
      if (!provider) throw new Error("PROVIDER_NOT_FOUND");
      const secret = provider.credentialId
        ? await tx.providerCredential.updateMany({
            where: {
              id: provider.credentialId,
              tenantId: actor.tenantId,
              scopeKey: actor.projectId || "_",
            },
            data: encrypted,
          })
        : null;
      let credentialId = provider.credentialId;
      if (!secret || secret.count !== 1) {
        const created = await tx.providerCredential.create({
          data: {
            tenantId: actor.tenantId,
            projectId: actor.projectId || null,
            scopeKey: actor.projectId || "_",
            name: `provider:${provider.key}`,
            ...encrypted,
          },
          select: { id: true },
        });
        credentialId = created.id;
      }
      const updated = await tx.providerConnection.update({
        where: { id: providerId },
        data: { credentialId, enabled: false, status: "DISABLED", lastSuccessfulTest: null },
        select: safeProviderSelect,
      });
      await recordAudit(tx, actor, "PROVIDER_CREDENTIAL_ROTATED", providerId, { key: provider.key });
      return updated;
    });
  }

  async revokeKey(actor: ProviderManagerActor, providerId: string) {
    await this.authorize(actor, "provider.manage");
    return withTenantTransaction(actor, async (tx) => {
      const provider = await tx.providerConnection.findFirst({
        where: { id: providerId, tenantId: actor.tenantId, projectId: actor.projectId || null, status: { not: "REMOVED" } },
        select: { id: true, key: true, credentialId: true },
      });
      if (!provider) throw new Error("PROVIDER_NOT_FOUND");
      await tx.providerConnection.update({
        where: { id: providerId },
        data: { credentialId: null, enabled: false, status: "DISABLED", lastSuccessfulTest: null },
        select: { id: true },
      });
      if (provider.credentialId) {
        const references = await tx.providerConnection.count({
          where: { credentialId: provider.credentialId },
        });
        if (references === 0) {
          await tx.providerCredential.deleteMany({
            where: {
              id: provider.credentialId,
              tenantId: actor.tenantId,
              scopeKey: actor.projectId || "_",
            },
          });
        }
      }
      await recordAudit(tx, actor, "PROVIDER_CREDENTIAL_REVOKED", providerId, { key: provider.key });
      return { providerId, credentialRevoked: true };
    });
  }

  async addModel(actor: ProviderManagerActor, providerId: string, raw: unknown) {
    await this.authorize(actor, "provider.manage");
    const input = ProviderModelDefinitionSchema.parse(raw);
    const provider = await withTenantTransaction(actor, (tx) => tx.providerConnection.findFirst({
      where: { id: providerId, tenantId: actor.tenantId, projectId: actor.projectId || null, status: { not: "REMOVED" } },
      select: { id: true, key: true, providerType: true },
    }));
    if (!provider) throw new Error("PROVIDER_NOT_FOUND");
    if (input.ecosystem?.billingClass === "SELF_HOSTED" && !provider.providerType.startsWith("LOCAL_")) {
      throw new Error("SELF_HOSTED_OFFER_REQUIRES_LOCAL_PROVIDER");
    }
    if (isLocalAggregatorProviderKey(provider.key) &&
        (input.billingMode === "SELF_HOSTED" || input.ecosystem?.billingClass === "SELF_HOSTED")) {
      throw new Error("AGGREGATOR_UPSTREAM_MODEL_CANNOT_BE_SELF_HOSTED");
    }
    const offerPolicy = input.ecosystem ? toLegacyOfferPolicy(input.ecosystem) : undefined;
    return withTenantTransaction(actor, async (tx) => {
      const existingModel = await tx.providerModel.findUnique({
        where: { providerId_modelId: { providerId, modelId: input.modelId } },
        select: { metadata: true },
      });
      const modelMetadata = mergeProviderModelMetadata(existingModel?.metadata, input.metadata, input.ecosystem);
      const model = await tx.providerModel.upsert({
      where: { providerId_modelId: { providerId, modelId: input.modelId } },
      create: {
        providerId,
        modelId: input.modelId,
        displayName: input.displayName,
        ...(input.family ? { family: input.family } : {}),
        ...(input.version ? { version: input.version } : {}),
        ...(input.contextWindow !== undefined ? { contextWindow: input.contextWindow } : {}),
        ...(input.maxOutputTokens !== undefined ? { maxOutputTokens: input.maxOutputTokens } : {}),
        inputModalities: input.inputModalities,
        outputModalities: input.outputModalities,
        capabilities: toPrismaJson(input.capabilities),
        features: toPrismaJson(input.features),
        billingMode: offerPolicy?.billingMode ?? input.billingMode,
        freeTierStatus: offerPolicy?.freeTierStatus ?? input.freeTierStatus,
        privacyApproved: input.privacyApproved,
        ...(input.quota ? { rateLimits: toPrismaJson({ quota: input.quota }) } : {}),
        ...(input.officialDocumentationUrl ? { officialDocumentationUrl: input.officialDocumentationUrl } : {}),
        metadata: toPrismaJson(modelMetadata),
        enabled: false,
      },
      update: {
        displayName: input.displayName,
        ...(input.family ? { family: input.family } : {}),
        ...(input.version ? { version: input.version } : {}),
        ...(input.contextWindow !== undefined ? { contextWindow: input.contextWindow } : {}),
        ...(input.maxOutputTokens !== undefined ? { maxOutputTokens: input.maxOutputTokens } : {}),
        inputModalities: input.inputModalities,
        outputModalities: input.outputModalities,
        capabilities: toPrismaJson(input.capabilities),
        features: toPrismaJson(input.features),
        billingMode: offerPolicy?.billingMode ?? input.billingMode,
        freeTierStatus: offerPolicy?.freeTierStatus ?? input.freeTierStatus,
        privacyApproved: input.privacyApproved,
        ...(input.quota ? { rateLimits: toPrismaJson({ quota: input.quota }) } : {}),
        officialDocumentationUrl: input.officialDocumentationUrl ?? null,
        metadata: toPrismaJson(modelMetadata),
        enabled: false,
      },
      select: {
        id: true, providerId: true, modelId: true, displayName: true,
        capabilities: true, enabled: true, billingMode: true, freeTierStatus: true,
      },
      });
      await recordAudit(tx, actor, "PROVIDER_MODEL_CONFIGURED", model.id, {
        providerId,
        modelId: model.modelId,
      });
      return model;
    });
  }

  async setEnabled(actor: ProviderManagerActor, providerId: string, enabled: boolean) {
    await this.authorize(actor, "provider.activate");
    const provider = await withTenantTransaction(actor, (tx) => tx.providerConnection.findFirst({
      where: { id: providerId, tenantId: actor.tenantId, projectId: actor.projectId || null, status: { not: "REMOVED" } },
      include: { healthChecks: { orderBy: { checkedAt: "desc" }, take: 1 } },
    }));
    if (!provider) throw new Error("PROVIDER_NOT_FOUND");
    if (enabled) {
      const latestHealth = provider.healthChecks[0];
      if (!latestHealth?.available || Date.now() - latestHealth.checkedAt.getTime() > 5 * 60_000) {
        throw new Error("PROVIDER_HEALTH_CHECK_REQUIRED");
      }
      // A provider may host independent free, limited and paid offers.
      // Connection activation is not billing approval: each model remains
      // UNKNOWN by default and must pass the model-level free-only policy.
    }
    return withTenantTransaction(actor, async (tx) => {
      const updated = await tx.providerConnection.update({
        where: { id: providerId },
        data: { enabled, status: enabled ? "ACTIVE" : "DISABLED" },
        select: safeProviderSelect,
      });
      await recordAudit(tx, actor, enabled ? "PROVIDER_ENABLED" : "PROVIDER_DISABLED", providerId);
      return updated;
    });
  }

  async getFreeLLMAPIUsage(actor: ProviderManagerActor, providerId: string) {
    await this.authorize(actor, "provider.manage");
    const provider = await withTenantTransaction(actor, (tx) => tx.providerConnection.findFirst({
      where: { id: providerId, tenantId: actor.tenantId, projectId: actor.projectId || null, status: { not: "REMOVED" } },
    }));
    if (!provider) throw new Error("PROVIDER_NOT_FOUND");
    if (provider.key !== "freellmapi" || provider.providerType !== "LOCAL_OPENAI_COMPATIBLE") throw new Error("PROVIDER_USAGE_UNSUPPORTED");
    if (!provider.credentialId) throw new Error("PROVIDER_CREDENTIAL_MISSING");
    const record: ProviderRecord = {
      id: provider.id, key: provider.key, name: provider.displayName, baseUrl: provider.baseUrl,
      status: provider.enabled ? provider.status as ProviderRecord["status"] : "DISABLED",
      billingMode: provider.billingMode as ProviderRecord["billingMode"],
      freeTierStatus: provider.freeTierStatus as ProviderRecord["freeTierStatus"],
      timeoutMs: provider.timeoutMs,
      ...(provider.apiVersion ? { apiVersion: provider.apiVersion } : {}),
      secretReference: `provider-secret:/${provider.tenantId}/${provider.scopeKey}/${provider.credentialId}`,
      providerType: provider.providerType,
      authenticationType: provider.authenticationType as ProviderRecord["authenticationType"],
      customHeaders: isStringRecord(provider.customHeaders) ? provider.customHeaders : {},
      healthStatus: "UNKNOWN",
    };
    const credential = await this.credentials.resolve(record.secretReference, actor);
    const adapter = this.adapters.get(record);
    if (!adapter.getUsage) throw new Error("PROVIDER_USAGE_UNSUPPORTED");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.min(provider.timeoutMs, 15_000));
    try { return await adapter.getUsage(credential, controller.signal); }
    finally { clearTimeout(timeout); }
  }

  /** What the user has to know: models left out because they cost money, and free limits used up. */
  async getModelWarnings(actor: ProviderManagerActor) {
    await this.authorize(actor, "provider.manage");
    return withTenantTransaction(actor, async (tx) => {
      const models = await tx.providerModel.findMany({
        where: { provider: { tenantId: actor.tenantId, OR: [{ projectId: actor.projectId || null }, { projectId: null }] } },
        select: {
          id: true, modelId: true, enabled: true, billingMode: true, freeTierStatus: true, rateLimits: true,
          provider: { select: { id: true, key: true, displayName: true } },
        },
        orderBy: { modelId: "asc" },
      });
      const excludedPaid = models.filter((model) => isPaidModel(model))
        .map((model) => ({ provider: model.provider.displayName, model: model.modelId }));
      const unverified = models.filter((model) => !isPaidModel(model) && modelTier(model) === "BLOCKED").length;
      const projectIds = (await tx.projectWorkspace.findMany({ where: { tenantId: actor.tenantId }, select: { id: true } })).map((project) => project.id);
      const quotas = [];
      for (const model of models) {
        const policy = model.enabled && isQuotaLimited(model) ? parseQuotaPolicy(model.rateLimits) : null;
        if (!policy) continue;
        const target = { tenantId: actor.tenantId, providerId: model.provider.id, modelRowId: model.id, policy };
        let limits = await readQuotaUsage(tx, target);
        if (projectIds.length) {
          const perProject = [];
          for (const projectId of projectIds) perProject.push(await withTenantTransaction({ ...actor, projectId }, (inner) => readQuotaUsage(inner, target)));
          limits = sumQuotaUsage(perProject);
        }
        quotas.push({ provider: model.provider.displayName, model: model.modelId, limits });
      }
      const byId = new Map(models.map((model) => [model.id, model]));
      const totals = new Map<string, { provider: string; model: string; requests: number; inputTokens: number; outputTokens: number; lastUsedAt: Date | null }>();
      // Usage rows are isolated per project, so each project is read inside its own scope and the results are added up.
      for (const projectId of projectIds) {
        const rows = await withTenantTransaction({ ...actor, projectId }, (inner) => inner.providerUsage.groupBy({
          by: ["providerModelId"],
          where: { tenantId: actor.tenantId, projectId, status: "SUCCEEDED" },
          _count: { _all: true }, _sum: { inputTokens: true, outputTokens: true }, _max: { createdAt: true },
        }));
        for (const row of rows) {
          const model = row.providerModelId ? byId.get(row.providerModelId) : undefined;
          if (!model) continue;
          const entry = totals.get(model.id) ?? { provider: model.provider.displayName, model: model.modelId, requests: 0, inputTokens: 0, outputTokens: 0, lastUsedAt: null };
          entry.requests += row._count._all; entry.inputTokens += row._sum.inputTokens ?? 0; entry.outputTokens += row._sum.outputTokens ?? 0;
          if (row._max.createdAt && (!entry.lastUsedAt || row._max.createdAt > entry.lastUsedAt)) entry.lastUsedAt = row._max.createdAt;
          totals.set(model.id, entry);
        }
      }
      const used = [...totals.values()].sort((x, y) => y.requests - x.requests);
      return { excludedPaid, unverified, quotas, used };
    });
  }

  async testConnection(actor: ProviderManagerActor, providerId: string) {
    await this.authorize(actor, "provider.manage");
    const provider = await withTenantTransaction(actor, (tx) => tx.providerConnection.findFirst({
      where: { id: providerId, tenantId: actor.tenantId, projectId: actor.projectId || null, status: { not: "REMOVED" } },
    }));
    if (!provider) throw new Error("PROVIDER_NOT_FOUND");
    const record: ProviderRecord = {
      id: provider.id,
      key: provider.key,
      name: provider.displayName,
      baseUrl: provider.baseUrl,
      status: "ACTIVE",
      billingMode: provider.billingMode as ProviderRecord["billingMode"],
      freeTierStatus: provider.freeTierStatus as ProviderRecord["freeTierStatus"],
      timeoutMs: provider.timeoutMs,
      ...(provider.apiVersion ? { apiVersion: provider.apiVersion } : {}),
      secretReference: provider.credentialId
        ? `provider-secret:/${provider.tenantId}/${provider.scopeKey}/${provider.credentialId}`
        : "",
      providerType: provider.providerType,
      authenticationType: provider.authenticationType as ProviderRecord["authenticationType"],
      customHeaders: isStringRecord(provider.customHeaders) ? provider.customHeaders : {},
      healthStatus: "UNKNOWN",
    };
    const started = Date.now();
    let errorCode: string | undefined;
    let available = false;
    let discoveredModels: string[] = [];
    const listedPricing = new Map<string, "FREE" | "PAID" | "UNKNOWN">();
    const listedMeta = new Map<string, { name?: string; contextLength?: number; maxOutput?: number; input?: string[]; output?: string[] }>();
    try {
      const credential = record.secretReference
        ? await this.credentials.resolve(record.secretReference, actor)
        : "";
      const adapter = this.adapters.get(record);
      if (!adapter.discoverModels) throw new Error("PROVIDER_MODEL_DISCOVERY_UNSUPPORTED");
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), provider.timeoutMs);
      try {
        const catalog = adapter.discoverCatalog
          ? await adapter.discoverCatalog(credential, controller.signal)
          : (await adapter.discoverModels(credential, controller.signal)).map((id) => ({ id, pricing: undefined }));
        const usable = catalog.filter((model) => model.id.length <= 160).slice(0, 500);
        for (const model of usable) { listedPricing.set(model.id, classifyListedPricing(provider.baseUrl, model.pricing)); listedMeta.set(model.id, model as never); }
        discoveredModels = usable.map((model) => model.id);
        available = true;
      } finally {
        clearTimeout(timeout);
      }
    } catch (error) {
      errorCode = error instanceof Error && /^[A-Z0-9_]+$/.test(error.message)
        ? error.message
        : "PROVIDER_CONNECTION_FAILED";
    }

    await withTenantTransaction(actor, async (tx) => {
      await tx.providerHealth.create({
        data: {
          providerId,
          available,
          latencyMs: Date.now() - started,
          ...(errorCode ? { errorCode } : {}),
        },
      });
      await tx.providerConnection.update({
        where: { id: providerId },
        data: {
          lastErrorCode: errorCode ?? null,
          ...(available ? { lastSuccessfulTest: new Date(), lastModelSync: new Date() } : {}),
        },
      });
      await recordAudit(tx, actor, "PROVIDER_CONNECTION_TESTED", providerId, {
        available,
        discoveredModelCount: discoveredModels.length,
        ...(errorCode ? { errorCode } : {}),
      });
      if (available) {
        for (const modelId of discoveredModels) {
          const pricing = listedPricing.get(modelId) ?? "UNKNOWN";
          // A provider the owner declared self-hosted runs on their own machine. Names that a local server
          // forwards to a hosted cloud are excluded, because nothing proves those are free.
          const selfHosted = provider.providerType === "LOCAL_OPENAI_COMPATIBLE" && provider.billingMode === "SELF_HOSTED" && !/[:-]cloud\b/i.test(modelId);
          const classification = selfHosted ? { billingMode: "SELF_HOSTED", freeTierStatus: "UNKNOWN" } as const
            : pricing === "FREE" ? { billingMode: "FREE", freeTierStatus: "VERIFIED_FREE" } as const
            : pricing === "PAID" ? { billingMode: "PAY_PER_TOKEN", freeTierStatus: "PAID" } as const
              : { billingMode: "UNKNOWN", freeTierStatus: "UNKNOWN" } as const;
          await tx.providerModel.upsert({
            where: { providerId_modelId: { providerId, modelId } },
            create: {
              providerId,
              modelId,
              displayName: modelId,
              capabilities: toPrismaJson([]),
              enabled: false,
              ...classification,
              availability: "UNKNOWN",
            },
            // A model that became paid is taken out of use at once.
            update: pricing === "PAID" ? { ...classification, enabled: false, availability: "UNKNOWN" } : {},
          });
          // OpenRouter publishes size, modalities and the free-model limits. Fill them in once, so the owner has nothing to type.
          // Self-hosted models are usable without paperwork: data stays on this machine. The limits are
          // conservative defaults that the owner can raise.
          if (selfHosted) {
            await tx.providerModel.updateMany({
              where: { providerId, modelId, privacyApproved: false, billingMode: "SELF_HOSTED", contextWindow: null },
              data: {
                contextWindow: 8192, maxOutputTokens: 2048, inputModalities: ["text"], outputModalities: ["text"],
                capabilities: toPrismaJson(["TEXT_GENERATION"]), officialDocumentationUrl: provider.baseUrl, privacyApproved: true,
              },
            });
          }
          const meta = listedMeta.get(modelId);
          if (provider.key === "openrouter" && pricing === "FREE" && meta?.contextLength && meta.maxOutput) {
            await tx.providerModel.updateMany({
              where: { providerId, modelId, privacyApproved: false, billingMode: "FREE" },
              data: {
                displayName: meta.name ?? modelId, contextWindow: meta.contextLength, maxOutputTokens: meta.maxOutput,
                inputModalities: meta.input?.length ? meta.input : ["text"], outputModalities: meta.output?.length ? meta.output : ["text"],
                capabilities: toPrismaJson(["TEXT_GENERATION"]),
                billingMode: "FREE_LIMITED", freeTierStatus: "VERIFIED_LIMITED",
                rateLimits: toPrismaJson({ quota: { requestsPerMinute: 20, requestsPerDay: 50 } }),
                officialDocumentationUrl: `https://openrouter.ai/${modelId}`, privacyApproved: true,
              },
            });
          }
          // A free listing only fills in models nobody has classified yet.
          if (pricing === "FREE") {
            await tx.providerModel.updateMany({
              where: { providerId, modelId, freeTierStatus: { in: ["UNKNOWN", "PAID"] }, billingMode: { not: "SELF_HOSTED" } },
              data: classification,
            });
          }
        }
      }
    });
    if (available && discoveredModels.length) {
      await withTenantTransaction(actor, async (tx) => {
        const listed = new Set(discoveredModels);
        for (const model of await tx.providerModel.findMany({ where: { providerId }, select: { id: true, modelId: true, metadata: true } })) {
          const metadata = model.metadata && typeof model.metadata === "object" && !Array.isArray(model.metadata) ? model.metadata as Record<string, unknown> : {};
          if (listed.has(model.modelId)) {
            if (metadata.listed !== true) await tx.providerModel.update({ where: { id: model.id }, data: { metadata: toPrismaJson({ ...metadata, listed: true }) } });
          } else if (metadata.listed === true) {
            // It was listed before and is gone: kept for its history, but not run.
            await tx.providerModel.update({ where: { id: model.id }, data: { availabilityStatus: "unavailable", executionStatus: "blocked", freeEligibility: "not_eligible_until_verified" } });
          }
        }
      });
    }
    return {
      available,
      latencyMs: Date.now() - started,
      discoveredModels: discoveredModels.length,
      ...(errorCode ? { errorCode } : {}),
    };
  }

  /** Moves a model to the paid tier with the owner's prices. It stays disabled until enabled explicitly. */
  async setModelPricing(actor: ProviderManagerActor, providerId: string, modelId: string, raw: unknown) {
    await this.authorize(actor, "platform.manage");
    const price = z.number().min(0).max(100_000);
    const input = z.object({
      inputPricePerMillion: price, outputPricePerMillion: price,
      // The facts a model needs before it can be enabled, so pricing is one complete step.
      contextWindow: z.number().int().positive(), maxOutputTokens: z.number().int().positive(),
      officialDocumentationUrl: z.string().url().max(2000), privacyApproved: z.literal(true),
      capabilities: z.array(CapabilitySchema).min(1).default(["TEXT_GENERATION"]),
    }).strict()
      .refine((value) => value.inputPricePerMillion + value.outputPricePerMillion > 0, "A paid model needs a price").parse(raw);
    return withTenantTransaction(actor, async (tx) => {
      const model = await tx.providerModel.findFirst({ where: { providerId, modelId, provider: { tenantId: actor.tenantId } }, select: { id: true } });
      if (!model) throw new Error("MODEL_NOT_FOUND_IN_SCOPE");
      await tx.providerModel.update({ where: { id: model.id }, data: { ...input, capabilities: toPrismaJson(input.capabilities), billingMode: "PAY_PER_TOKEN", freeTierStatus: "PAID", enabled: false, availability: "UNKNOWN" } });
      await recordAudit(tx, actor, "PROVIDER_MODEL_PRICED", model.id, { providerId, ...input });
      return { modelId, billingMode: "PAY_PER_TOKEN", enabled: false, ...input };
    });
  }

  async setModelEnabled(actor: ProviderManagerActor, providerId: string, modelId: string, enabled: boolean) {
    await this.authorize(actor, "provider.activate");
    const model = await withTenantTransaction(actor, (tx) => tx.providerModel.findFirst({
      where: {
        providerId,
        modelId,
        provider: { tenantId: actor.tenantId, projectId: actor.projectId || null, enabled: true, status: "ACTIVE" },
      },
      include: { provider: { include: { healthChecks: { orderBy: { checkedAt: "desc" }, take: 1 } } } },
    }));
    if (!model) throw new Error("MODEL_NOT_FOUND_IN_SCOPE");
    if (enabled) {
      const latestHealth = model.provider.healthChecks[0];
      if (!latestHealth?.available || Date.now() - latestHealth.checkedAt.getTime() > 5 * 60_000) {
        throw new Error("PROVIDER_HEALTH_CHECK_REQUIRED");
      }
      const price = (value: unknown) => (value == null ? null : Number(value));
      const tier = modelTier({ ...model, inputPricePerMillion: price(model.inputPricePerMillion), outputPricePerMillion: price(model.outputPricePerMillion) });
      if (tier === "PAID") {
        const platform = await withTenantTransaction(actor, (tx) => tx.globalModelPolicy.findUnique({ where: { id: 1 } }));
        if (!platform?.paidModelsEnabled) throw new Error("PAID_MODELS_DISABLED");
      }
      const freeVerified = tier === "FREE" &&
        !(model.billingMode === "SELF_HOSTED" && isLocalAggregatorProviderKey(model.provider.key));
      // A limited-free model can be enabled only with a valid quota policy for the gateway to enforce.
      if (isQuotaLimited(model) && !parseQuotaPolicy(model.rateLimits)) {
        throw new Error("MODEL_QUOTA_POLICY_REQUIRED");
      }
      if (model.billingMode === "FREE_LIMITED" && !isQuotaLimited(model)) {
        throw new Error("MODEL_QUOTA_ENFORCEMENT_UNAVAILABLE");
      }
      if (!freeVerified && tier !== "PAID") throw new Error("MODEL_BLOCKED_BY_FREE_ONLY_POLICY");
      const capabilities = Array.isArray(model.capabilities)
        ? model.capabilities.filter((value): value is string => typeof value === "string")
        : [];
      if (capabilities.length > 0 && !capabilities.some((capability) => EXECUTABLE_MODEL_CAPABILITIES.has(capability))) {
        throw new Error("MODEL_CAPABILITY_UNSUPPORTED_BY_ADAPTER");
      }
      if (!model.privacyApproved || !model.officialDocumentationUrl ||
          !Array.isArray(model.capabilities) || model.capabilities.length === 0 ||
          !model.contextWindow || !model.maxOutputTokens) {
        throw new Error("MODEL_VERIFICATION_REQUIRED");
      }
    }
    return withTenantTransaction(actor, async (tx) => {
      const updated = await tx.providerModel.update({
        where: { id: model.id },
        data: { enabled, availability: enabled ? "AVAILABLE" : "UNKNOWN", lastVerifiedAt: enabled ? new Date() : null },
        select: { id: true, modelId: true, enabled: true, availability: true, lastVerifiedAt: true },
      });
      await recordAudit(tx, actor, enabled ? "PROVIDER_MODEL_ENABLED" : "PROVIDER_MODEL_DISABLED", model.id, { providerId });
      return updated;
    });
  }

  async setModelVisibility(actor: ProviderManagerActor, providerId: string, modelId: string, visible: boolean) {
    await this.authorize(actor, "provider.manage");
    const model = await withTenantTransaction(actor, (tx) => tx.providerModel.findFirst({
      where: { providerId, modelId, provider: { tenantId: actor.tenantId, projectId: actor.projectId || null } },
      select: { id: true },
    }));
    if (!model) throw new Error("MODEL_NOT_FOUND_IN_SCOPE");
    return withTenantTransaction(actor, async (tx) => {
      const updated = await tx.providerModel.update({
        where: { id: model.id },
        data: { visible },
        select: { id: true, modelId: true, visible: true },
      });
      await recordAudit(tx, actor, visible ? "PROVIDER_MODEL_SHOWN" : "PROVIDER_MODEL_HIDDEN", model.id, { providerId });
      return updated;
    });
  }

  async assertCanManage(actor: ProviderManagerActor): Promise<void> {
    await this.authorize(actor, "provider.manage");
  }

  private async authorize(actor: ProviderManagerActor, permission: string) {
    await this.authorization.assertPermission(actor.tenantId, actor.userId, permission);
    if (actor.projectId) {
      const member = await withTenantTransaction(actor, (tx) => tx.projectMember.findFirst({
          where: { tenantId: actor.tenantId, projectId: actor.projectId, userId: actor.userId },
          select: { role: true },
        }));
      if (!member || !["OWNER", "MANAGER"].includes(member.role)) {
        throw new Error("PROJECT_PROVIDER_PERMISSION_DENIED");
      }
    }
  }
}

const safeProviderSelect = {
  id: true,
  key: true,
  displayName: true,
  providerType: true,
  baseUrl: true,
  authenticationType: true,
  apiVersion: true,
  timeoutMs: true,
  maxRetries: true,
  enabled: true,
  status: true,
  billingMode: true,
  freeTierStatus: true,
  pricingMetadata: true,
  privacyMetadata: true,
  metadata: true,
  lastSuccessfulTest: true,
  lastErrorCode: true,
  lastModelSync: true,
  createdAt: true,
  updatedAt: true,
} as const;

function isStringRecord(value: unknown): value is Record<string, string> {
  return typeof value === "object" && value !== null && !Array.isArray(value) &&
    Object.values(value).every((item) => typeof item === "string");
}

export async function recordAudit(
  tx: Prisma.TransactionClient,
  actor: ProviderManagerActor,
  action: string,
  resourceId: string,
  metadata: Record<string, unknown> = {},
) {
  await tx.auditLog.create({
    data: {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action,
      resourceType: "ProviderConfiguration",
      resourceId,
      correlationId: randomUUID(),
      metadata: toPrismaJson({ ...metadata, projectId: actor.projectId || null }),
    },
    select: { id: true },
  });
}
