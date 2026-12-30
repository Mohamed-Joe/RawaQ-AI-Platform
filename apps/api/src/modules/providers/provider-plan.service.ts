import { z } from "zod";
import { toPrismaJson } from "../../infrastructure/database/prisma-json";
import { withTenantTransaction } from "../../infrastructure/database/transaction";
import { recordAudit, type ProviderManagerActor } from "./provider-management.service";

// What the owner knows about a provider account (its plan and limits) next to what RawaQ itself measured.
// Providers rarely tell an API key its plan, so the plan is entered by the owner; usage is counted from every call the gateway made.
export const ProviderPlanSchema = z.object({
  name: z.string().trim().max(80).optional(),
  monthlyTokens: z.number().int().min(0).max(1e12).nullable().optional(),
  dailyTokens: z.number().int().min(0).max(1e12).nullable().optional(),
  monthlyBudgetUsd: z.number().min(0).max(1e9).nullable().optional(),
  renewalDay: z.number().int().min(1).max(31).nullable().optional(),
}).strict();

type Totals = { requests: number; inputTokens: number; outputTokens: number; unknownTokenRequests: number; costUsd: number; failed: number };

export class ProviderPlanService {
  async get(actor: ProviderManagerActor, providerId: string) {
    return withTenantTransaction(actor, async (tx) => {
      const provider = await tx.providerConnection.findFirst({
        where: { id: providerId, tenantId: actor.tenantId, projectId: actor.projectId || null, status: { not: "REMOVED" } },
        select: { id: true, metadata: true, billingMode: true },
      });
      if (!provider) throw new Error("PROVIDER_NOT_FOUND");
      const now = new Date();
      const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      const totals = async (since: Date): Promise<Totals> => {
        const where = { providerId, tenantId: actor.tenantId, createdAt: { gte: since } };
        const [sum, count, unknown, failed] = await Promise.all([
          tx.providerUsage.aggregate({ _sum: { inputTokens: true, outputTokens: true, cost: true }, where }),
          tx.providerUsage.count({ where }),
          tx.providerUsage.count({ where: { ...where, OR: [{ inputTokens: null }, { outputTokens: null }] } }),
          tx.providerUsage.count({ where: { ...where, status: { not: "SUCCEEDED" } } }),
        ]);
        return { requests: count, inputTokens: sum._sum.inputTokens ?? 0, outputTokens: sum._sum.outputTokens ?? 0, unknownTokenRequests: unknown, costUsd: Number(sum._sum.cost ?? 0), failed };
      };
      const meta = provider.metadata && typeof provider.metadata === "object" && !Array.isArray(provider.metadata) ? provider.metadata as Record<string, unknown> : {};
      return { plan: (meta.plan ?? null) as Record<string, unknown> | null, today: await totals(day), month: await totals(month), periodStartUtc: month.toISOString() };
    });
  }

  async set(actor: ProviderManagerActor, providerId: string, raw: unknown) {
    const input = ProviderPlanSchema.parse(raw);
    await withTenantTransaction(actor, async (tx) => {
      const provider = await tx.providerConnection.findFirst({
        where: { id: providerId, tenantId: actor.tenantId, projectId: actor.projectId || null, status: { not: "REMOVED" } },
        select: { id: true, metadata: true },
      });
      if (!provider) throw new Error("PROVIDER_NOT_FOUND");
      const meta = provider.metadata && typeof provider.metadata === "object" && !Array.isArray(provider.metadata) ? provider.metadata as Record<string, unknown> : {};
      const plan: Record<string, unknown> = { ...(typeof meta.plan === "object" && meta.plan ? meta.plan as Record<string, unknown> : {}), ...input };
      for (const k of Object.keys(plan)) if (plan[k] === null || plan[k] === "") delete plan[k];
      await tx.providerConnection.update({ where: { id: providerId }, data: { metadata: toPrismaJson({ ...meta, plan }) } });
      await recordAudit(tx, actor, "PROVIDER_PLAN_UPDATED", providerId, { fields: Object.keys(input) });
    });
    return this.get(actor, providerId);
  }
}
