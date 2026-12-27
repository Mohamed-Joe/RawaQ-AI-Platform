// Providers shown on the connect page: API-key providers from the approved free lists only.
import { providerPresets } from "./provider-presets.js";
import { freeTier } from "./approved-free-list.js";
import { providerLogos } from "./provider-logos.js";

const DESCRIPTIONS = {
  openrouter: "One key for hundreds of models from many labs, including free ones.",
  groq: "Very fast inference for popular open models.",
  mistral: "Mistral's own chat, code and embedding models.",
  cerebras: "Fast inference for open models on Cerebras hardware.",
  "google-ai-studio": "Google's Gemini models through the Gemini API.",
  sambanova: "Fast hosted inference for open models.",
  zai: "GLM models from Z.AI.",
  requesty: "A gateway that routes one request across many model providers.",
  kilo: "Kilo's gateway to many models, with a free selection.",
  "aion-labs": "Models built by Aion Labs.",
  "vercel-ai-gateway": "Vercel's gateway to many model providers with one key.",
  cohere: "Cohere's Command, Embed and Rerank models.",
  siliconflow: "Hosted open models with an OpenAI-compatible API.",
  modelscope: "Open models hosted by ModelScope.",
  aihubmix: "A gateway to many models with one OpenAI-compatible key.",
  "ovhcloud-ai-endpoints": "Open models hosted in OVHcloud's European data centres.",
  "nous-portal": "Models from Nous Research.",
};
const DEFAULT_DESCRIPTION = "An OpenAI-compatible gateway to hosted models.";

export const providerDescription = (preset) => DESCRIPTIONS[preset.key] ?? DEFAULT_DESCRIPTION;
export const logoKey = (name) => String(name || "").toLowerCase().replace(/\s*\(.*\)/, "").replace(/[^a-z0-9]/g, "");
export const hasOfficialLogo = (name) => Boolean(providerLogos[logoKey(name)]);

export const catalog = () => providerPresets
  .filter((p) => p.providerType === "OPENAI_COMPATIBLE" && p.requiresApiKey && !/ACCOUNT_ID/.test(p.baseUrl) && freeTier(p.name, p.key))
  .map((p) => ({ ...p, description: providerDescription(p) }));

export const findInCatalog = (key) => catalog().find((p) => p.key === key);
