// The classification rules on their own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { transform } from "esbuild";

const source = await readFile(new URL("../../../apps/api/src/modules/classification/model-classification.ts", import.meta.url), "utf8");
const { classify, errorCategory, isRetryable, retryDelayMs } = await import(`data:text/javascript,${encodeURIComponent((await transform(source, { loader: "ts", format: "esm" })).code)}`);
const unknown = { pricingStatus: "unverified", freeEligibility: "not_eligible_until_verified" };
const proven = { pricingStatus: "free_verified", freeEligibility: "eligible" };

test("provider failures are told apart", () => {
  const cases = [
    ["PROVIDER_AUTHENTICATION_FAILED", 401, "AUTHENTICATION"], ["PROVIDER_AUTHENTICATION_FAILED", 403, "PERMISSION_DENIED"], ["PROVIDER_REQUEST_REJECTED", 404, "MODEL_NOT_FOUND"],
    ["PROVIDER_REQUEST_REJECTED", 400, "INVALID_REQUEST"], ["PROVIDER_PAYMENT_REQUIRED", 402, "PAYMENT_REQUIRED"], ["PROVIDER_ACCOUNT_CREDIT_REQUIRED", 402, "INSUFFICIENT_CREDITS"],
    ["PROVIDER_RATE_LIMITED", 429, "RATE_LIMITED"], ["FREE_QUOTA_EXCEEDED", undefined, "QUOTA_EXHAUSTED"], ["PROVIDER_UPSTREAM_UNAVAILABLE", 503, "PROVIDER_UNAVAILABLE"],
    ["PROVIDER_NETWORK_ERROR", undefined, "NETWORK"], ["PROVIDER_TIMEOUT", undefined, "TIMEOUT"], ["SOMETHING_ELSE", undefined, "UNKNOWN"],
  ];
  for (const [code, status, category] of cases) assert.equal(errorCategory(code, status), category, code);
});

test("a temporary failure never changes what is known about the price", () => {
  for (const failure of ["RATE_LIMITED", "QUOTA_EXHAUSTED", "PROVIDER_UNAVAILABLE", "NETWORK", "TIMEOUT"]) {
    assert.equal(isRetryable(failure), true);
    assert.deepEqual([classify(unknown, failure).pricingStatus, classify(unknown, failure).freeEligibility], ["unverified", "not_eligible_until_verified"]);
    assert.deepEqual([classify(proven, failure).pricingStatus, classify(proven, failure).freeEligibility], ["free_verified", "eligible"]);
  }
  assert.equal(classify(proven, "PAYMENT_REQUIRED").freeEligibility, "not_eligible");
  assert.equal(classify(unknown, "AUTHENTICATION").pricingStatus, "unverified");
  assert.equal(classify(unknown).freeEligibility, "eligible");
});

test("back-off grows, is capped and honours Retry-After", () => {
  assert.equal(retryDelayMs(1), 15 * 60_000);
  assert.equal(retryDelayMs(2), 30 * 60_000);
  assert.equal(retryDelayMs(20), 24 * 3_600_000);
  assert.equal(retryDelayMs(1, 7200), 7_200_000);
});
