// Saves a key, verifies it (health + model discovery, never inference) and enables the provider only if it passes.
import { apiRequest } from "./core.js";

export async function connectProvider(preset, apiKey, onStep = () => {}) {
  onStep("Saving key…");
  const { items } = await apiRequest("/api/v1/providers");
  let provider = items.find((item) => item.key === preset.key);
  if (provider) await apiRequest(`/api/v1/providers/${encodeURIComponent(provider.id)}/rotate-key`, { method: "POST", body: { apiKey } });
  else provider = await apiRequest("/api/v1/providers", { method: "POST", body: {
    key: preset.key, name: preset.name, providerType: preset.providerType, baseUrl: preset.baseUrl, apiKey,
    authenticationType: "BEARER", timeoutMs: 60000, maxRetries: 1, billingMode: preset.pricingMode || "UNKNOWN",
    freeTierStatus: preset.freeTierStatus || "UNKNOWN", customHeaders: {}, metadata: {}, pricingMetadata: {}, privacyMetadata: {},
  } });
  onStep("Verifying key and models…");
  const result = await apiRequest(`/api/v1/providers/${encodeURIComponent(provider.id)}/test-connection`, { method: "POST", body: {} });
  if (!result.available) return { ok: false, provider, error: result.errorCode || "PROVIDER_CONNECTION_FAILED" };
  await apiRequest(`/api/v1/providers/${encodeURIComponent(provider.id)}/enable`, { method: "POST", body: {} }).catch(() => {});
  // Free models are the only ones offered. Turn them on once the key passes, so the owner has nothing else to enter.
  onStep("Turning on free models…");
  try {
    const policy = await apiRequest("/api/v1/model-policies");
    if (!policy.freeModelsEnabled) await apiRequest("/api/v1/model-policies", { method: "PUT", body: { ...policy, freeModelsEnabled: true } });
    const models = (await apiRequest(`/api/v1/providers/${encodeURIComponent(provider.id)}/models`)).items;
    for (const m of models.filter((x) => !x.enabled && x.freeTierStatus === "VERIFIED_LIMITED" && x.privacyApproved !== false)) {
      await apiRequest(`/api/v1/providers/${encodeURIComponent(provider.id)}/models/${encodeURIComponent(m.modelId)}/enable`, { method: "POST", body: {} }).catch(() => {});
    }
  } catch { /* the key is connected either way; models can be turned on later */ }
  return { ok: true, provider, models: result.discoveredModels ?? 0 };
}

/** A provider outside the built-in list, described by its own address. A local address is the owner's own server. */
export function customPreset({ key, name, baseUrl }) {
  const local = /^https?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])([:/]|$)/i.test(baseUrl);
  return { key, name, baseUrl, providerType: local ? "LOCAL_OPENAI_COMPATIBLE" : "OPENAI_COMPATIBLE", pricingMode: local ? "SELF_HOSTED" : "UNKNOWN",
    description: baseUrl, documentationUrl: "", custom: true };
}

export async function ensureConnectionsAllowed() {
  try {
    const policy = await apiRequest("/api/v1/platform/model-policies");
    return policy.customProvidersEnabled ? null : policy;
  } catch { return null; }
}

export const isConnected = (p) => Boolean(p && p.lastSuccessfulTest && !p.lastErrorCode && (p.enabled ?? p.isEnabled) !== false);
