import { withTenantTransaction } from "../../infrastructure/database/transaction";
import type { ProviderRequestScope } from "../providers/provider.types";

export interface ModelPrices { inputPricePerMillion: number; outputPricePerMillion: number }

export function costOf(prices: ModelPrices, inputTokens: number, outputTokens: number): number {
  return (inputTokens * prices.inputPricePerMillion + outputTokens * prices.outputPricePerMillion) / 1_000_000;
}

export interface PaidSpendGuard {
  /** Throws unless paid use is switched on, authorized and the worst-case cost fits this month's limit. */
  reserve(scope: ProviderRequestScope, worstCaseCost: number): Promise<() => void>;
}

/** Default guard: nothing may spend. */
export class DenyPaidSpendGuard implements PaidSpendGuard {
  async reserve(): Promise<() => void> { throw new Error("PAID_MODELS_DISABLED"); }
}

export interface SpendPolicy { enabled: boolean; authorized: boolean; monthlyLimit: number | null }

/** Pure admission rule, shared by the guard and the console. */
export function assertSpendAllowed(policy: SpendPolicy, spent: number, pending: number, worstCaseCost: number): void {
  if (!policy.enabled) throw new Error("PAID_MODELS_DISABLED");
  if (!policy.authorized) throw new Error("PAID_SPENDING_NOT_AUTHORIZED");
  if (policy.monthlyLimit === null || !(policy.monthlyLimit > 0)) throw new Error("PAID_LIMIT_REQUIRED");
  if (!Number.isFinite(worstCaseCost) || worstCaseCost < 0) throw new Error("PAID_PRICE_REQUIRED");
  if (spent + pending + worstCaseCost > policy.monthlyLimit) throw new Error("PAID_LIMIT_EXCEEDED");
}

// Shared by chat and media guards, so both count against the same remainder.
const inFlight = new Map<string, number>();

/** Limit per workspace and UTC month: recorded cost plus calls still in flight in this process. */
export class PrismaPaidSpendGuard implements PaidSpendGuard {
  private readonly pending = inFlight;

  async reserve(scope: ProviderRequestScope, worstCaseCost: number): Promise<() => void> {
    const now = new Date();
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const { policy, spent } = await withTenantTransaction({ tenantId: scope.tenantId, projectId: "" }, async (tx) => {
      const row = await tx.globalModelPolicy.findUnique({ where: { id: 1 } });
      const sum = await tx.providerUsage.aggregate({ _sum: { cost: true }, where: { tenantId: scope.tenantId, tier: "PAID", createdAt: { gte: month } } });
      return {
        policy: {
          enabled: row?.paidModelsEnabled === true,
          authorized: row?.paidSpendingAuthorized === true,
          monthlyLimit: row?.monthlyCostLimit == null ? null : Number(row.monthlyCostLimit),
        },
        spent: Number(sum._sum.cost ?? 0),
      };
    });
    // No await between the check and the reservation, so two calls cannot take the same remainder.
    const pending = this.pending.get(scope.tenantId) ?? 0;
    assertSpendAllowed(policy, spent, pending, worstCaseCost);
    this.pending.set(scope.tenantId, pending + worstCaseCost);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.pending.set(scope.tenantId, Math.max(0, (this.pending.get(scope.tenantId) ?? 0) - worstCaseCost));
    };
  }
}
