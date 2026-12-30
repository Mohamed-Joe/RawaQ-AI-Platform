/**
 * The platform runs free models only:
 *  - FREE: self-hosted, FREE + VERIFIED_FREE, or FREE_LIMITED under an enforced quota.
 *  - PAID: pay-per-token with both prices entered; spending is checked separately and is off by default.
 *  - BLOCKED: everything else (unpriced, trial, credits, subscription, unknown).
 */
export type ModelTier = "FREE" | "PAID" | "BLOCKED";
/** A request names its tier. A FREE request never reaches a paid model, and the other way round. */
export type RequestTier = "FREE" | "PAID";

/** Why a model is not used: it is known to cost money, or nothing proves that it is free. */
export function isPaidModel(model: { billingMode?: string | undefined; freeTierStatus?: string | undefined }): boolean {
  return model.freeTierStatus === "PAID" || model.freeTierStatus === "TRIAL" ||
    ["PAY_PER_TOKEN", "PAY_PER_REQUEST", "SUBSCRIPTION", "CREDITS", "FREE_TRIAL"].includes(model.billingMode ?? "");
}

/**
 * Reads the price list a provider publishes with its model list. Only the formats that the provider documents are trusted:
 *  - OpenRouter: a `pricing` object with `prompt` and `completion`.
 *  - Vercel AI Gateway: a `pricing` object with `input` and `output` (dollars per token).
 * Every price zero means free, any price above zero means paid. Anything else (other providers, missing or
 * variable prices such as -1) stays UNKNOWN and is not used.
 */
export function classifyListedPricing(baseUrl: string, pricing: unknown): "FREE" | "PAID" | "UNKNOWN" {
  let host: string;
  try { host = new URL(baseUrl).hostname; } catch { return "UNKNOWN"; }
  const required = host === "openrouter.ai" ? ["prompt", "completion"] : host === "ai-gateway.vercel.sh" ? ["input", "output"] : null;
  if (!required) return "UNKNOWN";
  if (typeof pricing !== "object" || pricing === null || Array.isArray(pricing)) return "UNKNOWN";
  const record = pricing as Record<string, unknown>;
  if (required.some((key) => record[key] === undefined)) return "UNKNOWN";
  const prices = Object.values(record)
    .filter((value) => typeof value === "string" || typeof value === "number")
    .map(Number);
  if (prices.some((price) => !Number.isFinite(price))) return "UNKNOWN";
  if (prices.some((price) => price > 0)) return "PAID";
  return prices.every((price) => price === 0) ? "FREE" : "UNKNOWN";
}

export const QUOTA_KEYS = ["requestsPerMinute", "requestsPerDay", "requestsPerMonth", "tokensPerDay", "tokensPerMonth"] as const;
export type FreeQuotaPolicy = Partial<Record<(typeof QUOTA_KEYS)[number], number>>;

/** A free offer that is free only up to a documented limit. It runs only while that limit is enforced. */
export function isQuotaLimited(model: { billingMode?: string | undefined; freeTierStatus?: string | undefined }): boolean {
  return model.billingMode === "FREE_LIMITED" && model.freeTierStatus === "VERIFIED_LIMITED";
}

/** Reads `rateLimits.quota`; returns null unless at least one limit is a positive integer and none is invalid. */
export function parseQuotaPolicy(rateLimits: unknown): FreeQuotaPolicy | null {
  if (typeof rateLimits !== "object" || rateLimits === null || Array.isArray(rateLimits)) return null;
  const quota = (rateLimits as Record<string, unknown>).quota;
  if (typeof quota !== "object" || quota === null || Array.isArray(quota)) return null;
  const policy: FreeQuotaPolicy = {};
  for (const [key, value] of Object.entries(quota as Record<string, unknown>)) {
    if (!(QUOTA_KEYS as readonly string[]).includes(key)) return null;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) return null;
    policy[key as (typeof QUOTA_KEYS)[number]] = value;
  }
  return Object.keys(policy).length > 0 ? policy : null;
}

export function hasPrices(model: { inputPricePerMillion?: number | null | undefined; outputPricePerMillion?: number | null | undefined }): boolean {
  const input = model.inputPricePerMillion, output = model.outputPricePerMillion;
  return typeof input === "number" && typeof output === "number" && Number.isFinite(input) && Number.isFinite(output) && input >= 0 && output >= 0 && input + output > 0;
}

export function modelTier(model: { billingMode?: string | undefined; freeTierStatus?: string | undefined; inputPricePerMillion?: number | null | undefined; outputPricePerMillion?: number | null | undefined }): ModelTier {
  if (model.billingMode === "PAY_PER_TOKEN" && hasPrices(model)) return "PAID";
  if (model.billingMode === "SELF_HOSTED") return "FREE";
  if (model.billingMode === "FREE" && model.freeTierStatus === "VERIFIED_FREE") return "FREE";
  if (isQuotaLimited(model)) return "FREE";
  return "BLOCKED";
}
