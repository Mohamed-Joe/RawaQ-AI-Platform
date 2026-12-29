import type { Prisma } from "@prisma/client";
import { withTenantTransaction } from "../../infrastructure/database/transaction";
import type { FreeQuotaPolicy } from "./model-tier";
import type { ProviderRequestScope } from "./provider.types";

export interface FreeQuotaTarget {
  providerId: string;
  /** Database id of the provider model (usage rows are keyed by it). */
  modelRowId: string;
  policy: FreeQuotaPolicy;
  estimatedTokens: number;
}

export interface FreeQuotaGuard {
  /** Throws FREE_QUOTA_EXCEEDED unless the call fits every limit; returns a function that releases the reservation. */
  reserve(scope: ProviderRequestScope, target: FreeQuotaTarget): Promise<() => void>;
}

/** Default guard: limited-free models are refused because nothing enforces their limit. */
export class DenyFreeQuotaGuard implements FreeQuotaGuard {
  async reserve(): Promise<() => void> { throw new Error("FREE_QUOTA_NOT_ENFORCEABLE"); }
}

export interface QuotaLimitUsage {
  limit: string;
  used: number;
  allowed: number;
  remaining: number;
  state: "OK" | "LOW" | "EXHAUSTED";
}

/** Adds up the same limits read in several project scopes. */
export function sumQuotaUsage(scopes: QuotaLimitUsage[][]): QuotaLimitUsage[] {
  return (scopes[0] ?? []).map((first, index) => {
    const used = scopes.reduce((total, rows) => total + (rows[index]?.used ?? 0), 0);
    return { ...first, used, remaining: Math.max(0, first.allowed - used), state: used >= first.allowed ? "EXHAUSTED" : used >= first.allowed * 0.8 ? "LOW" : "OK" };
  });
}

/** Recorded use of every limit of one model. Tokens the provider did not report are not included. */
export async function readQuotaUsage(
  tx: Prisma.TransactionClient,
  target: { tenantId: string; providerId: string; modelRowId: string; policy: FreeQuotaPolicy },
  now = new Date(),
): Promise<QuotaLimitUsage[]> {
  const since = {
    Minute: new Date(now.getTime() - 60_000),
    Day: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())),
    Month: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
  };
  const result: QuotaLimitUsage[] = [];
  for (const [limit, allowed] of Object.entries(target.policy)) {
    const window = limit.endsWith("Minute") ? since.Minute : limit.endsWith("Day") ? since.Day : since.Month;
    const where = { tenantId: target.tenantId, providerId: target.providerId, providerModelId: target.modelRowId, createdAt: { gte: window } };
    let used: number;
    if (limit.startsWith("requests")) used = await tx.providerUsage.count({ where });
    else {
      const sums = await tx.providerUsage.aggregate({ _sum: { inputTokens: true, outputTokens: true }, where });
      used = (sums._sum.inputTokens ?? 0) + (sums._sum.outputTokens ?? 0);
    }
    result.push({
      limit, used, allowed, remaining: Math.max(0, allowed - used),
      state: used >= allowed ? "EXHAUSTED" : used >= allowed * 0.8 ? "LOW" : "OK",
    });
  }
  return result;
}

/**
 * Counts every recorded call of the model (failed ones too, as providers count them) in
 * the minute, UTC-day and UTC-month windows, plus calls still in flight in this process.
 * Calls whose usage has no token numbers are charged at the request's estimated tokens.
 */
export class PrismaFreeQuotaGuard implements FreeQuotaGuard {
  private readonly inFlight = new Map<string, { requests: number; tokens: number }>();

  async reserve(scope: ProviderRequestScope, target: FreeQuotaTarget): Promise<() => void> {
    const now = new Date();
    const windows = {
      minute: new Date(now.getTime() - 60_000),
      day: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())),
      month: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
    };
    const { policy } = target;
    const needed = {
      minute: policy.requestsPerMinute !== undefined,
      day: policy.requestsPerDay !== undefined || policy.tokensPerDay !== undefined,
      month: policy.requestsPerMonth !== undefined || policy.tokensPerMonth !== undefined,
    };
    const key = `${scope.tenantId}:${target.modelRowId}`;
    const projectIds = await withTenantTransaction(scope, async (tx) =>
      (await tx.projectWorkspace.findMany({ where: { tenantId: scope.tenantId }, select: { id: true } })).map((project) => project.id));
    const usage = { minute: { requests: 0, tokens: 0 }, day: { requests: 0, tokens: 0 }, month: { requests: 0, tokens: 0 } };
    // Usage rows are isolated per project while the provider's limit covers the whole account.
    for (const projectId of projectIds.length ? projectIds : [null]) {
      await withTenantTransaction(projectId ? { ...scope, projectId } : scope, async (tx) => {
        for (const name of ["minute", "day", "month"] as const) {
          if (!needed[name]) continue;
          const where = { tenantId: scope.tenantId, providerId: target.providerId, providerModelId: target.modelRowId, createdAt: { gte: windows[name] } };
          const [total, sums, unknown] = await Promise.all([
            tx.providerUsage.count({ where }),
            tx.providerUsage.aggregate({ _sum: { inputTokens: true, outputTokens: true }, where }),
            tx.providerUsage.count({ where: { ...where, OR: [{ inputTokens: null }, { outputTokens: null }] } }),
          ]);
          usage[name].requests += total;
          usage[name].tokens += (sums._sum.inputTokens ?? 0) + (sums._sum.outputTokens ?? 0) + unknown * target.estimatedTokens;
        }
      });
    }
    const pending = this.inFlight.get(key) ?? { requests: 0, tokens: 0 };
    const over = (used: { requests: number; tokens: number }, requestLimit?: number, tokenLimit?: number) =>
      (requestLimit !== undefined && used.requests + pending.requests + 1 > requestLimit) ||
      (tokenLimit !== undefined && used.tokens + pending.tokens + target.estimatedTokens > tokenLimit);
    if (over(usage.minute, policy.requestsPerMinute) ||
        over(usage.day, policy.requestsPerDay, policy.tokensPerDay) ||
        over(usage.month, policy.requestsPerMonth, policy.tokensPerMonth)) {
      throw new Error("FREE_QUOTA_EXCEEDED");
    }
    this.inFlight.set(key, { requests: pending.requests + 1, tokens: pending.tokens + target.estimatedTokens });
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const current = this.inFlight.get(key) ?? { requests: 0, tokens: 0 };
      this.inFlight.set(key, {
        requests: Math.max(0, current.requests - 1),
        tokens: Math.max(0, current.tokens - target.estimatedTokens),
      });
    };
  }
}
