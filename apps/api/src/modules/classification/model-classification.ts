// Classifies a model from what the provider actually answered on a free route. Pricing and operation are
// kept apart, so a temporary failure never turns into a statement about price.
export type ErrorCategory = "AUTHENTICATION" | "PERMISSION_DENIED" | "MODEL_NOT_FOUND" | "MODEL_NOT_AVAILABLE" | "PAYMENT_REQUIRED" | "INSUFFICIENT_CREDITS" | "RATE_LIMITED" | "QUOTA_EXHAUSTED" | "PROVIDER_UNAVAILABLE" | "NETWORK" | "TIMEOUT" | "INVALID_REQUEST" | "UNSUPPORTED_CAPABILITY" | "UNKNOWN";

export interface Classification {
  availabilityStatus: "available" | "temporarily_unavailable" | "unavailable" | "unverified";
  accessStatus: "granted" | "denied" | "unknown";
  pricingStatus: "free_verified" | "paid_verified" | "unverified";
  freeEligibility: "eligible" | "not_eligible" | "not_eligible_until_verified";
  executionStatus: "ready" | "blocked";
  verificationStatus: "live_verified" | "rate_limited" | "quota_exhausted" | "provider_error" | "access_denied" | "payment_required" | "failed" | "not_tested";
}

const TEMPORARY = new Set<ErrorCategory>(["RATE_LIMITED", "QUOTA_EXHAUSTED", "PROVIDER_UNAVAILABLE", "NETWORK", "TIMEOUT"]);
export const isRetryable = (category: ErrorCategory) => TEMPORARY.has(category);

export function errorCategory(code: string, httpStatus?: number, limitSource?: string): ErrorCategory {
  if (code === "PROVIDER_AUTHENTICATION_FAILED" || code === "PROVIDER_CREDENTIAL_MISSING") return httpStatus === 403 ? "PERMISSION_DENIED" : "AUTHENTICATION";
  if (code === "PROVIDER_PAYMENT_REQUIRED") return "PAYMENT_REQUIRED";
  if (code === "PROVIDER_ACCOUNT_CREDIT_REQUIRED") return "INSUFFICIENT_CREDITS";
  if (code === "FREE_QUOTA_EXCEEDED" || limitSource === "ACCOUNT_DAILY") return "QUOTA_EXHAUSTED";
  if (code === "PROVIDER_RATE_LIMITED") return "RATE_LIMITED";
  if (code === "PROVIDER_UPSTREAM_UNAVAILABLE") return "PROVIDER_UNAVAILABLE";
  if (code === "PROVIDER_NETWORK_ERROR" || code === "PROVIDER_DNS_RESOLUTION_FAILED") return "NETWORK";
  if (code === "PROVIDER_TIMEOUT") return "TIMEOUT";
  if (code === "PROVIDER_MODEL_NOT_FOUND" || httpStatus === 404) return "MODEL_NOT_FOUND";
  if (code === "MODEL_NOT_AVAILABLE") return "MODEL_NOT_AVAILABLE";
  if (code === "PROVIDER_REQUEST_REJECTED") return httpStatus === 403 ? "PERMISSION_DENIED" : "INVALID_REQUEST";
  if (code === "PROVIDER_OPERATION_UNSUPPORTED" || code === "MODEL_CAPABILITY_MISMATCH") return "UNSUPPORTED_CAPABILITY";
  return "UNKNOWN";
}

/** `failure` is absent after a real, checked answer from the model. */
export function classify(previous: { pricingStatus: string; freeEligibility: string }, failure?: ErrorCategory): Classification {
  if (!failure) return { availabilityStatus: "available", accessStatus: "granted", pricingStatus: "free_verified", freeEligibility: "eligible", executionStatus: "ready", verificationStatus: "live_verified" };
  if (failure === "PAYMENT_REQUIRED" || failure === "INSUFFICIENT_CREDITS") return { availabilityStatus: "available", accessStatus: "denied", pricingStatus: "paid_verified", freeEligibility: "not_eligible", executionStatus: "blocked", verificationStatus: "payment_required" };
  const pricingStatus = previous.pricingStatus === "free_verified" || previous.pricingStatus === "paid_verified" ? previous.pricingStatus : "unverified";
  const kept = previous.freeEligibility === "eligible" ? "eligible" : "not_eligible_until_verified";
  if (TEMPORARY.has(failure)) return { availabilityStatus: "temporarily_unavailable", accessStatus: "unknown", pricingStatus, freeEligibility: kept, executionStatus: "blocked",
    verificationStatus: failure === "RATE_LIMITED" ? "rate_limited" : failure === "QUOTA_EXHAUSTED" ? "quota_exhausted" : "provider_error" };
  const denied = failure === "AUTHENTICATION" || failure === "PERMISSION_DENIED";
  const gone = failure === "MODEL_NOT_FOUND" || failure === "MODEL_NOT_AVAILABLE";
  return { availabilityStatus: gone ? "unavailable" : "unverified", accessStatus: denied ? "denied" : "unknown", pricingStatus, freeEligibility: "not_eligible_until_verified", executionStatus: "blocked", verificationStatus: denied ? "access_denied" : "failed" };
}

/** Exponential backoff from 15 minutes to 24 hours; a provider's Retry-After is never undercut. */
export function retryDelayMs(failures: number, retryAfterSeconds?: number): number {
  const backoff = Math.min(15 * 60_000 * 2 ** Math.max(0, failures - 1), 24 * 3_600_000);
  return Math.max(backoff, Math.min((retryAfterSeconds ?? 0) * 1000, 7 * 24 * 3_600_000));
}
