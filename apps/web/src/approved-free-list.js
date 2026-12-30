// Owner-approved list of providers that give API keys at no cost. The tier says what kind of free access the owner recorded;
// exact limits, prices and terms are NOT stored here and must be verified at the provider before it is enabled.
export const FREE_ONGOING = [
  "Google AI Studio (Gemini API)", "GroqCloud", "OpenRouter", "Mistral AI", "SambaNova Cloud", "Z.AI (GLM)", "Cloudflare Workers AI",
  "OVHcloud AI Endpoints", "Requesty", "Kilo AI Gateway", "OrcaRouter", "Aion Labs", "Vercel AI Gateway", "Routeway", "BazaarLink", "Bytez",
  "Pollinations.ai", "ModelScope", "SiliconFlow China", "AI Horde", "Nous Portal", "Moark (Gitee AI)", "Runcrate", "FreeInference", "Inferaft",
  "Vaaya", "Inpherio", "NLP Cloud", "IBM watsonx.ai", "SenseNova", "SEA-LION API", "OpenTyphoon", "iFlytek Spark", "TensorNet", "FLOPMesh",
  "Gonka Broker", "CheapLLM", "Plugsky", "Poixe AI", "SuperToken", "Kado", "LLM.kiwi", "Agnes AI", "Inferbase", "Zro (MoonMath)", "AxForge",
  "Mixlayer", "MegaNova AI", "SimpleLLM", "LLMTR", "dl.new", "Token Harbor", "Kiosapi", "AIHubMix", "Inola", "Gitee AI / Moark",
  "AMD Radeon Cloud (Token Factory)", "NVIDIA NIM",
];
export const FREE_TRIAL = ["Together AI", "Fireworks AI", "Hugging Face", "Cohere", "Cerebras", "Anthropic", "Deepgram", "AssemblyAI", "Voyage AI", "Jina AI", "Modal", "Replicate", "fal.ai"];

const ALIASES = { googleaistudiogeminiapi: ["googleaistudio", "geminiapi", "googleai"], groqcloud: ["groq"], zaiglm: ["zai", "zai"], moarkgiteeai: ["moark", "giteeai"], giteeaimoark: ["moark", "giteeai"], siliconflowchina: ["siliconflow"], vercelaigateway: ["vercel"], kiloaigateway: ["kilo"], mistralai: ["mistral"], sambanovacloud: ["sambanova"], amdradeoncloudtokenfactory: ["amd"], ovhcloudaiendpoints: ["ovhcloud"], zromoonmath: ["zro"], llmkiwi: ["llmkiwi"], nousportal: ["nous"] };
const norm = (value) => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const index = new Map();
for (const [tier, names] of [["ongoing", FREE_ONGOING], ["trial", FREE_TRIAL]]) {
  for (const name of names) {
    const key = norm(name);
    for (const alias of [key, ...(ALIASES[key] ?? [])]) if (!index.has(alias)) index.set(alias, { tier, name });
  }
}
export function freeTier(name, key = "") {
  const stripped = norm(String(name).replace(/\s*\(.*\)\s*/g, ""));
  return index.get(norm(name)) ?? index.get(stripped) ?? index.get(norm(key)) ?? null;
}
export const TIER_LABEL = { ongoing: "Free, renewing", trial: "Free trial or limited credit" };

// Official websites supplied by the owner, one per entry above, in the same order.
export const SITES = {
 "Google AI Studio (Gemini API)": "https://aistudio.google.com/",
 "GroqCloud": "https://console.groq.com/",
 "OpenRouter": "https://openrouter.ai/",
 "Mistral AI": "https://console.mistral.ai/",
 "SambaNova Cloud": "https://cloud.sambanova.ai/",
 "Z.AI (GLM)": "https://z.ai/",
 "Cloudflare Workers AI": "https://developers.cloudflare.com/workers-ai/",
 "OVHcloud AI Endpoints": "https://www.ovhcloud.com/",
 "Requesty": "https://requesty.ai/",
 "Kilo AI Gateway": "https://kilo.ai/",
 "OrcaRouter": "https://orcarouter.ai/",
 "Aion Labs": "https://aionlabs.ai/",
 "Vercel AI Gateway": "https://vercel.com/ai-gateway",
 "Routeway": "https://routeway.ai/",
 "BazaarLink": "https://bazaarlink.ai/",
 "Bytez": "https://bytez.com/",
 "Pollinations.ai": "https://pollinations.ai/",
 "ModelScope": "https://modelscope.cn/",
 "SiliconFlow China": "https://siliconflow.com/",
 "AI Horde": "https://aihorde.net/",
 "Nous Portal": "https://portal.nousresearch.com/",
 "Moark (Gitee AI)": "https://gitee.com/",
 "Runcrate": "https://runcrate.ai/",
 "FreeInference": "https://freeinference.org/",
 "Inferaft": "https://inferaft.com/",
 "Vaaya": "https://vaaya.ai/",
 "Inpherio": "https://inpherio.com/",
 "NLP Cloud": "https://nlpcloud.com/",
 "IBM watsonx.ai": "https://www.ibm.com/products/watsonx-ai",
 "SenseNova": "https://www.sensenova.ai/",
 "SEA-LION API": "https://sea-lion.ai/",
 "OpenTyphoon": "https://opentyphoon.ai/",
 "iFlytek Spark": "https://www.xfyun.cn/",
 "TensorNet": "https://tensornet.app/",
 "FLOPMesh": "https://flopmesh.com/",
 "Gonka Broker": "https://gonkabroker.com/",
 "CheapLLM": "https://www.cheap-llm.com/",
 "Plugsky": "https://plugsky.com/",
 "Poixe AI": "https://poixe.ai/",
 "SuperToken": "https://supertoken.ai/",
 "Kado": "https://kado.so/",
 "LLM.kiwi": "https://llm.kiwi/",
 "Agnes AI": "https://agnes.ai/",
 "Inferbase": "https://inferbase.ai/",
 "Zro (MoonMath)": "https://zro.moonmath.ai/",
 "AxForge": "https://axforge.ai/",
 "Mixlayer": "https://mixlayer.ai/",
 "MegaNova AI": "https://meganova.ai/",
 "SimpleLLM": "https://simplellm.eu/",
 "LLMTR": "https://llmtr.com/",
 "dl.new": "https://dl.new/",
 "Token Harbor": "https://tokenharbor.ai/",
 "Kiosapi": "https://kiosapi.id/",
 "AIHubMix": "https://aihubmix.com/",
 "Inola": "https://inola.ai/",
 "Gitee AI / Moark": "https://gitee.com/",
 "AMD Radeon Cloud (Token Factory)": "https://www.amd.com/",
 "NVIDIA NIM": "https://build.nvidia.com/",
 "Together AI": "https://www.together.ai/",
 "Fireworks AI": "https://fireworks.ai/",
 "Hugging Face": "https://huggingface.co/",
 "Cohere": "https://cohere.com/",
 "Cerebras": "https://www.cerebras.ai/",
 "Anthropic": "https://www.anthropic.com/",
 "Deepgram": "https://deepgram.com/",
 "AssemblyAI": "https://www.assemblyai.com/",
 "Voyage AI": "https://www.voyageai.com/",
 "Jina AI": "https://jina.ai/",
 "Modal": "https://modal.com/",
 "Replicate": "https://replicate.com/",
 "fal.ai": "https://fal.ai/"
};
