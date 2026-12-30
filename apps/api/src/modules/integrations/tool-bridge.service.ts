import { withTenantTransaction } from "../../infrastructure/database/transaction";
import { recordAudit, type ProviderManagerActor } from "../providers/provider-management.service";
import { TOOL_PROVIDER_TYPE, listToolModels, toolProviderKey } from "./tool-cli";
import type { ToolKey } from "./tools.service";

const NAMES: Record<string, string> = { opencode: "OpenCode" };

/**
 * Lists an installed tool as a connected platform and its models beside the platform's own models.
 * Free models (published price zero) are marked free; every other model is marked paid and stays unused
 * until the owner enters its prices. Nothing is enabled here: verification and the owner do that.
 */
export class ToolBridgeService {
  supports(key: string): key is ToolKey { return key in NAMES; }

  async sync(actor: ProviderManagerActor, key: ToolKey) {
    if (!this.supports(key)) throw Object.assign(new Error("TOOL_NOT_SUPPORTED"), { code: "TOOL_NOT_SUPPORTED" });
    const models = await listToolModels(key).catch(() => { throw new Error("TOOL_SYNC_FAILED"); });
    if (!models.length) throw new Error("TOOL_SYNC_FAILED");
    const providerKey = toolProviderKey(key);
    return withTenantTransaction(actor, async (tx) => {
      const scope = { tenantId: actor.tenantId, projectId: actor.projectId || null, scopeKey: actor.projectId || "_" };
      const existing = await tx.providerConnection.findFirst({ where: { key: providerKey, ...scope }, select: { id: true } });
      const data = {
        displayName: `${NAMES[key]} (installed tool)`, providerType: TOOL_PROVIDER_TYPE, baseUrl: `tool://${key}`,
        authenticationType: "NONE", timeoutMs: 120_000, maxRetries: 0, enabled: true, status: "ACTIVE",
        billingMode: "UNKNOWN", freeTierStatus: "UNKNOWN", lastModelSync: new Date(), lastSuccessfulTest: new Date(), lastErrorCode: null,
        metadata: { source: "installed-tool", tool: key }, // models.dev prices as printed by the tool
      };
      const provider = existing
        ? await tx.providerConnection.update({ where: { id: existing.id }, data, select: { id: true } })
        : await tx.providerConnection.create({ data: { key: providerKey, ...scope, ...data }, select: { id: true } });
      for (const m of models) {
        const base = {
          displayName: m.name, ...(m.context ? { contextWindow: m.context } : {}), ...(m.output ? { maxOutputTokens: m.output } : {}),
          inputModalities: m.images ? ["text", "image"] : ["text"], outputModalities: ["text"],
          capabilities: ["chat", ...(m.toolcall ? ["tools"] : []), ...(m.reasoning ? ["reasoning"] : [])],
          billingMode: m.free ? "FREE" : "PAY_PER_TOKEN", freeTierStatus: m.free ? "VERIFIED_FREE" : "PAID",
          metadata: { tool: key, listedPricePerMillion: { input: m.input, output: m.outputCost } },
        };
        await tx.providerModel.upsert({
          where: { providerId_modelId: { providerId: provider.id, modelId: m.id } },
          create: { providerId: provider.id, modelId: m.id, ...base, enabled: false },
          update: base,
        });
      }
      await recordAudit(tx, actor, "TOOL_PLATFORM_SYNCED", provider.id, { tool: key, models: models.length });
      return this.summary(provider.id, models.map((m) => m.free));
    });
  }

  async status(actor: ProviderManagerActor, key: ToolKey) {
    if (!this.supports(key)) return null;
    return withTenantTransaction(actor, async (tx) => {
      const provider = await tx.providerConnection.findFirst({
        where: { key: toolProviderKey(key), tenantId: actor.tenantId, projectId: actor.projectId || null, status: { not: "REMOVED" } },
        select: { id: true, models: { select: { billingMode: true, enabled: true } } },
      });
      if (!provider) return null;
      return { providerId: provider.id, models: provider.models.length, free: provider.models.filter((m) => m.billingMode === "FREE").length,
        paid: provider.models.filter((m) => m.billingMode !== "FREE").length, enabled: provider.models.filter((m) => m.enabled).length };
    });
  }

  /** Removing the tool takes its platform and models out of the list. */
  async disconnect(actor: ProviderManagerActor, key: ToolKey) {
    if (!this.supports(key)) return;
    await withTenantTransaction(actor, async (tx) => {
      const found = await tx.providerConnection.findFirst({ where: { key: toolProviderKey(key), tenantId: actor.tenantId, projectId: actor.projectId || null }, select: { id: true } });
      if (!found) return;
      await tx.providerModel.deleteMany({ where: { providerId: found.id } });
      await tx.providerConnection.update({ where: { id: found.id }, data: { enabled: false, status: "REMOVED" } });
      await recordAudit(tx, actor, "TOOL_PLATFORM_REMOVED", found.id, { tool: key });
    });
  }

  private summary(providerId: string, free: boolean[]) {
    return { providerId, models: free.length, free: free.filter(Boolean).length, paid: free.filter((f) => !f).length, enabled: 0 };
  }
}
