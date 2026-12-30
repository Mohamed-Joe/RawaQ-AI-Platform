// Paid providers: a section of its own. Everything here uses the owner's own paid keys; free requests never come here.
import { apiRequest, content, escapeHtml, renderSection, showToast, S, openAuth, t } from "../core.js";

export const PAID_PROVIDERS = [
  { key: "anthropic", kinds: "chat", name: "Anthropic (Claude)", baseUrl: "https://api.anthropic.com/v1", logo: "anthropic.svg", url: "https://console.anthropic.com/settings/keys", note: "Claude models." },
  { key: "openai", kinds: "chat,image", name: "OpenAI (GPT and Codex)", baseUrl: "https://api.openai.com/v1", logo: "openai.svg", url: "https://platform.openai.com/api-keys", note: "GPT, Codex and image models." },
  { key: "google", kinds: "chat,image,video", name: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", logo: "gemini-color.svg", url: "https://aistudio.google.com/apikey", note: "Gemini models." },
  { key: "xai", kinds: "chat,image", name: "xAI (Grok)", baseUrl: "https://api.x.ai/v1", logo: "xai.svg", url: "https://console.x.ai/", note: "Grok chat and image models." },
  { key: "mistral", kinds: "chat", name: "Mistral", baseUrl: "https://api.mistral.ai/v1", logo: "mistral-color.svg", url: "https://console.mistral.ai/api-keys", note: "Mistral and Codestral." },
  { key: "deepseek", kinds: "chat", name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", logo: "deepseek-color.svg", url: "https://platform.deepseek.com/api_keys", note: "DeepSeek models." },
  { key: "together", kinds: "chat,image", name: "Together AI", baseUrl: "https://api.together.xyz/v1", logo: "together-color.svg", url: "https://api.together.ai/settings/api-keys", note: "Open models and image models." },
  { key: "openrouter", kinds: "chat", name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", logo: "openrouter-color.svg", url: "https://openrouter.ai/settings/keys", note: "Many companies behind one key." },
  { key: "replicate", kinds: "image,video,edit,3d", name: "Replicate", baseUrl: "https://api.replicate.com/v1", logo: "replicate.svg", url: "https://replicate.com/account/api-tokens", note: "Image and video generation.", media: true },
  { key: "fal", kinds: "image,video,edit,3d", name: "fal", baseUrl: "https://queue.fal.run", logo: "fal-color.svg", url: "https://fal.ai/dashboard/keys", note: "Image and video generation.", media: true },
];

// Content platforms listed with their official logo and sign-up page. RawaQ routes image and video only through Replicate, fal and OpenAI-compatible
// image endpoints, so these have no Connect form: they link to the provider's own page to register or get an API key.
const MEDIA_ONLY = [
  ["stability", "Stability AI", "image,edit,3d", "stability-color.svg", "https://platform.stability.ai/account/keys", "Stable Diffusion images, editing and 3D."],
  ["bfl", "Black Forest Labs (FLUX)", "image,edit", "bfl.svg", "https://dashboard.bfl.ai/", "FLUX image generation and editing."],
  ["ideogram", "Ideogram", "image,edit", "ideogram.svg", "https://developer.ideogram.ai/", "Images with readable text."],
  ["recraft", "Recraft", "image,edit", "recraft.svg", "https://www.recraft.ai/", "Images and vector graphics."],
  ["krea", "Krea", "image,video", "krea.svg", "https://www.krea.ai/", "Images and video."],
  ["freepik", "Freepik API", "image,video,edit", "freepik.svg", "https://www.freepik.com/api", "Image, video and editing endpoints."],
  ["adobe", "Adobe Firefly Services", "image,edit,video", "adobe-color.svg", "https://developer.adobe.com/firefly-services/", "Firefly image, edit and video APIs."],
  ["luma", "Luma AI", "video,image,3d", "luma-color.svg", "https://lumalabs.ai/api", "Dream Machine video and images."],
  ["runway", "Runway", "video,edit", "runway.svg", "https://dev.runwayml.com/", "Video generation and editing."],
  ["pika", "Pika", "video", "pika.svg", "https://pika.art/", "Video generation."],
  ["leonardo", "Leonardo.Ai", "image,video,edit", "leonardo.png", "https://leonardo.ai/", "Image and video generation."],
  ["elevenlabs", "ElevenLabs", "audio", "elevenlabs.svg", "https://elevenlabs.io/", "Speech and voice generation."],
  ["kling", "Kling AI", "video,image", "kling-color.svg", "https://klingai.com/", "Video generation."],
  ["hailuo", "Hailuo (MiniMax)", "video,image", "hailuo-color.svg", "https://www.minimax.io/", "Video generation."],
  ["vidu", "Vidu", "video", "vidu-color.svg", "https://www.vidu.com/", "Video generation."],
  ["pixverse", "PixVerse", "video", "pixverse-color.svg", "https://pixverse.ai/", "Video generation."],
  ["hedra", "Hedra", "video", "hedra.svg", "https://www.hedra.com/", "Talking-character video."],
  ["lightricks", "Lightricks (LTX)", "video,edit", "lightricks.svg", "https://ltx.studio/", "LTX video models."],
  ["wavespeed", "WaveSpeedAI", "image,video,edit", "wavespeed.svg", "https://wavespeed.ai/", "Fast image and video model hosting."],
  ["novita", "Novita AI", "image,video,3d", "novita-color.svg", "https://novita.ai/", "Image, video and model hosting."],
  ["cloudinary", "Cloudinary", "edit,image,video", "cloudinary.svg", "https://cloudinary.com/", "Media editing and transformation."],
  ["midjourney", "Midjourney", "image", "midjourney.svg", "https://www.midjourney.com/", "Image generation. Link only: no public API key flow here yet."],
  ["topaz", "Topaz Labs", "edit,image,video", "topazlabs.svg", "https://www.topazlabs.com/", "Image and video upscaling and enhancement."],
  ["higgsfield", "Higgsfield", "video,image", "higgsfield.svg", "https://higgsfield.ai/", "Video and image generation."],
  ["heygen", "HeyGen", "video", "heygen.svg", "https://www.heygen.com/", "Avatar and talking-character video."],
  ["synthesia", "Synthesia", "video", "synthesia.svg", "https://www.synthesia.io/", "Avatar presenter video."],
  ["did", "D-ID", "video", "did.svg", "https://www.d-id.com/", "Talking-head video from a picture."],
  ["creatomate", "Creatomate", "video,image,edit", "creatomate.svg", "https://creatomate.com/", "Automated video and image generation from templates."],
  ["kapwing", "Kapwing", "edit,video", "kapwing.svg", "https://www.kapwing.com/", "Online video editing."],
  ["opusclip", "Opus Clip", "edit,video", "opusclip.svg", "https://www.opus.pro/", "Cuts long videos into short clips."],
  ["hyper3d", "Rodin (Hyper3D)", "3d", "hyper3d.svg", "https://hyper3d.ai/", "Text and image to 3D."],
  ["meshy", "Meshy", "3d", "meshy-color.svg", "https://www.meshy.ai/", "Text and image to 3D."],
  ["tripo", "Tripo", "3d", "tripo-color.svg", "https://www.tripo3d.ai/", "Text and image to 3D."],
].map(([key, name, kinds, logo, url, note]) => ({ key, name, kinds, logo, url, note, linkOnly: true }));
const KINDS = [["all", "All"], ["chat", "Chat"], ["image", "Image"], ["video", "Video"], ["edit", "Editing and montage"], ["3d", "3D"], ["audio", "Audio"]];
const ALL_PAID = () => [...PAID_PROVIDERS, ...MEDIA_ONLY];

const paidKey = (key) => `${key}-paid`;

/** Saves the key for a paid connection. Chat providers are also checked (model list only, nothing is billed). */
export async function connectPaidProvider(preset, apiKey, onStep = () => {}) {
  const policy = await apiRequest("/api/v1/platform/model-policies");
  if (!policy.paidModelsEnabled) throw new Error("Turn on paid models first (form above).");
  if (!policy.customProvidersEnabled) {
    const { paidSpentThisMonth: _spent, ...current } = policy;
    await apiRequest("/api/v1/platform/model-policies", { method: "PUT", body: { ...current, customProvidersEnabled: true } });
  }
  onStep("Saving key…");
  const key = paidKey(preset.key);
  let provider = (await apiRequest("/api/v1/providers")).items.find((item) => item.key === key);
  if (provider) await apiRequest(`/api/v1/providers/${encodeURIComponent(provider.id)}/rotate-key`, { method: "POST", body: { apiKey } });
  else provider = await apiRequest("/api/v1/providers", { method: "POST", body: {
    key, name: `${preset.name} — paid`, providerType: "OPENAI_COMPATIBLE", baseUrl: preset.baseUrl, apiKey,
    authenticationType: "BEARER", timeoutMs: 120000, maxRetries: 1, billingMode: "PAY_PER_TOKEN",
    freeTierStatus: "PAID", customHeaders: {}, metadata: {}, pricingMetadata: {}, privacyMetadata: {},
  } });
  if (preset.media) return { ok: true, models: 0 };
  onStep("Checking the key…");
  const base = `/api/v1/providers/${encodeURIComponent(provider.id)}`;
  const result = await apiRequest(`${base}/test-connection`, { method: "POST", body: {} });
  if (!result.available) return { ok: false, error: result.errorCode || "PROVIDER_CONNECTION_FAILED" };
  await apiRequest(`${base}/enable`, { method: "POST", body: {} });
  return { ok: true, models: result.discoveredModels ?? 0 };
}

export async function render() {
  renderSection("paid", t("paidTitle"), "$");
  content.querySelector(".info-panel")?.remove();
  const section = content.querySelector(".section-status");
  if (!S.authState) { section.innerHTML = `<button class="primary-button" id="paid-sign-in">${escapeHtml(t("signIn"))}</button>`; section.querySelector("button").addEventListener("click", () => openAuth("login")); return; }
  section.innerHTML = `<section class="panel"><h2>Paid providers</h2><p class="st-note">Each uses your own API key from that company. Cards marked "Not routed yet" only link to the provider\u2019s own sign-up page. A ChatGPT or Claude subscription is not an API key.</p><div class="paid-filter" role="group" aria-label="Filter by kind of model">${KINDS.map(([k, l]) => `<button type="button" class="paid-chip" data-kind="${k}">${l}</button>`).join("")}</div><div class="pv-grid" id="paid-cards"></div></section>
    <section class="panel"><h2>Image and video models</h2><p class="st-note">Enter the price of one run from the provider's pricing page. Every run is counted against the monthly limit.</p><div id="paid-media"></div></section>`;
  await Promise.all([renderCards(section.querySelector("#paid-cards")), renderMedia(section.querySelector("#paid-media"))]);
}

async function renderCards(grid) {
  let saved = [];
  try { saved = (await apiRequest("/api/v1/providers")).items; } catch (error) { grid.innerHTML = `<p class="pd-empty">${escapeHtml(error.message)}</p>`; return; }
  const byKey = new Map(saved.map((p) => [p.key, p]));
  const card = (p) => {
    const has = byKey.has(paidKey(p.key));
    if (p.linkOnly) return `<article class="pv-card" data-kinds="${p.kinds}"><header><img class="paid-logo" src="/assets/providers/${p.logo}" alt="" width="28" height="28"/><div><strong>${escapeHtml(p.name)}</strong>
      <span class="pv-status off"><i></i>Not routed yet</span></div></header><p>${escapeHtml(p.note)}</p>
      <footer><a class="pv-docs" href="${p.url}" target="_blank" rel="noopener noreferrer">Register or get an API key</a></footer></article>`;
    return `<article class="pv-card" data-kinds="${p.kinds}"><header><img class="paid-logo" src="/assets/providers/${p.logo}" alt="" width="28" height="28"/><div><strong>${escapeHtml(p.name)}</strong>
      <span class="pv-status ${has ? "ok" : "off"}"><i></i>${has ? "Key saved" : "No key"}</span></div></header>
      <p>${escapeHtml(p.note)}</p>
      <form data-key="${p.key}"><input type="password" name="apiKey" autocomplete="off" placeholder="API key" aria-label="API key for ${escapeHtml(p.name)}" required/>
      <button class="primary-button" type="submit">${has ? "Replace key" : "Connect"}</button><p class="pd-msg" role="status"></p></form>
      <footer><a class="pv-docs" href="${p.url}" target="_blank" rel="noopener noreferrer">Get an API key</a></footer></article>`;
  };
  grid.innerHTML = ALL_PAID().map(card).join("");
  const bar = grid.parentElement.querySelector(".paid-filter");
  const apply = (kind) => { bar.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.kind === kind))); grid.querySelectorAll(".pv-card").forEach((c) => { c.hidden = kind !== "all" && !c.dataset.kinds.split(",").includes(kind); }); };
  bar.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => apply(b.dataset.kind))); apply("all");
  grid.querySelectorAll("form").forEach((form) => form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const preset = PAID_PROVIDERS.find((p) => p.key === form.dataset.key);
    const button = form.querySelector("button"), msg = form.querySelector(".pd-msg"), apiKey = form.apiKey.value;
    button.disabled = true; msg.className = "pd-msg warn";
    try {
      const result = await connectPaidProvider(preset, apiKey, (step) => { msg.textContent = step; });
      form.reset();
      if (result.ok) { showToast(`${preset.name}: key saved`); await render(); return; }
      msg.className = "pd-msg bad"; msg.textContent = `The check failed: ${result.error}.`;
    } catch (error) { msg.className = "pd-msg bad"; msg.textContent = error.message; }
    button.disabled = false;
  }));
}

async function renderMedia(body) {
  let items, providers;
  try {
    items = (await apiRequest("/api/v1/media/models")).items;
    providers = (await apiRequest("/api/v1/providers")).items.filter((p) => p.key.endsWith("-paid"));
  } catch (error) { body.innerHTML = `<p class="pd-empty">${escapeHtml(error.message)}</p>`; return; }
  body.innerHTML = `${items.length ? `<ul class="st-list">${items.map((m) => `<li class="used-row"><div><strong>${escapeHtml(m.modelId)}</strong><small>${escapeHtml(m.kind)} · ${escapeHtml(m.provider)} · $${m.pricePerRequest} per run${m.enabled ? "" : " · off"}</small></div></li>`).join("")}</ul>` : `<p class="pd-empty">No image or video model yet.</p>`}
    <form class="st-form">
      <label class="af-field"><span>Provider</span><select name="providerId">${providers.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.displayName)}</option>`).join("")}</select></label>
      <label class="af-field"><span>Type</span><select name="kind"><option value="image">Image</option><option value="video">Video (Replicate or fal)</option></select></label>
      <label class="af-field"><span>Model ID</span><input name="modelId" required maxlength="160" placeholder="owner/model"/></label>
      <label class="af-field"><span>Price of one run (USD)</span><input name="price" type="number" min="0.0001" step="any" required/></label>
      <label><input type="checkbox" name="privacy" required/> I approve sending my prompts to this provider</label>
      <button class="primary-button" type="submit" ${providers.length ? "" : "disabled"}>Save model</button>
    </form>`;
  body.querySelector("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const f = event.currentTarget.elements;
    try {
      await apiRequest("/api/v1/media/models", { method: "PUT", body: { providerId: f.providerId.value, kind: f.kind.value, modelId: f.modelId.value.trim(), pricePerRequest: Number(f.price.value) } });
      showToast("Model saved"); await renderMedia(body);
    } catch (error) { showToast(error.message); }
  });
}
