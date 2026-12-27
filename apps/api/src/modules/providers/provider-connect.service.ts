import { createHash, randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { AuthorizationService } from "../authorization/authorization.service";
import { requestPinnedDestination, resolveSafeProviderDestination } from "./openai-compatible.adapter";
import type { ProviderManagementService, ProviderManagerActor } from "./provider-management.service";

// Account sign-in ("Connect") with PKCE: the user approves at the provider and the resulting key is stored
// encrypted. The connection is created disabled, like a manually entered key.

export const CONNECT_PROVIDERS = {
  openrouter: { name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
  huggingface: { name: "Hugging Face", baseUrl: "https://router.huggingface.co/v1" },
} as const;
export type ConnectProvider = keyof typeof CONNECT_PROVIDERS;

type Pending = { provider: ConnectProvider; tenantId: string; userId: string; verifier: string; expiresAt: number };
export type TokenPost = (url: string, contentType: string, body: string) => Promise<{ status: number; body: string }>;

const PENDING_TTL_MS = 10 * 60_000;
const MAX_PENDING = 500;

const postToProvider: TokenPost = async (target, contentType, body) => {
  const url = new URL(target);
  const addresses = await resolveSafeProviderDestination(
    url, async (host) => (await lookup(host, { all: true, verbatim: true })).map((entry) => entry.address), false);
  return requestPinnedDestination(url, addresses[0]!, "POST", { "content-type": contentType }, body, AbortSignal.timeout(15_000));
};

export class ProviderConnectService {
  private readonly pending = new Map<string, Pending>();

  constructor(
    private readonly providers: Pick<ProviderManagementService, "list" | "create" | "rotateKey">,
    private readonly authorization: Pick<AuthorizationService, "assertPermission"> = new AuthorizationService(),
    private readonly post: TokenPost = postToProvider,
    private readonly now: () => number = Date.now,
  ) {}

  available(): Array<{ key: ConnectProvider; name: string }> {
    return (Object.keys(CONNECT_PROVIDERS) as ConnectProvider[])
      .filter((key) => key !== "huggingface" || Boolean(process.env.HF_OAUTH_CLIENT_ID))
      .map((key) => ({ key, name: CONNECT_PROVIDERS[key].name }));
  }

  async start(actor: ProviderManagerActor, provider: string): Promise<{ authorizationUrl: string }> {
    await this.authorization.assertPermission(actor.tenantId, actor.userId, "provider.manage");
    const match = this.available().find((entry) => entry.key === provider);
    if (!match) throw new Error("PROVIDER_CONNECT_UNAVAILABLE");

    for (const [state, entry] of this.pending) if (entry.expiresAt <= this.now()) this.pending.delete(state);
    if (this.pending.size >= MAX_PENDING) throw new Error("PROVIDER_CONNECT_BUSY");

    const state = randomBytes(24).toString("base64url");
    const verifier = randomBytes(48).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    this.pending.set(state, {
      provider: match.key, tenantId: actor.tenantId, userId: actor.userId, verifier, expiresAt: this.now() + PENDING_TTL_MS,
    });

    const url = new URL(match.key === "openrouter" ? "https://openrouter.ai/auth" : "https://huggingface.co/oauth/authorize");
    if (match.key === "openrouter") {
      url.searchParams.set("callback_url", redirectUri());
    } else {
      url.searchParams.set("client_id", process.env.HF_OAUTH_CLIENT_ID!);
      url.searchParams.set("redirect_uri", redirectUri());
      url.searchParams.set("response_type", "code");
      url.searchParams.set("scope", "openid profile inference-api");
    }
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    return { authorizationUrl: url.toString() };
  }

  async complete(actor: ProviderManagerActor, input: { state: string; code: string }) {
    await this.authorization.assertPermission(actor.tenantId, actor.userId, "provider.manage");
    const entry = this.pending.get(input.state);
    if (!entry || entry.tenantId !== actor.tenantId || entry.userId !== actor.userId || entry.expiresAt <= this.now()) {
      throw new Error("PROVIDER_CONNECT_STATE_INVALID");
    }
    this.pending.delete(input.state);

    const apiKey = await this.exchange(entry, input.code);
    const preset = CONNECT_PROVIDERS[entry.provider];
    const existing = (await this.providers.list(actor)).find((item) => item.key === entry.provider);
    if (existing) return this.providers.rotateKey(actor, existing.id, apiKey);
    return this.providers.create(actor, {
      key: entry.provider,
      name: preset.name,
      providerType: "OPENAI_COMPATIBLE",
      baseUrl: preset.baseUrl,
      authenticationType: "BEARER",
      timeoutMs: 15_000,
      maxRetries: 1,
      apiKey,
      customHeaders: {},
    });
  }

  private async exchange(entry: Pending, code: string): Promise<string> {
    const openrouter = entry.provider === "openrouter";
    const response = openrouter
      ? await this.post("https://openrouter.ai/api/v1/auth/keys", "application/json",
        JSON.stringify({ code, code_verifier: entry.verifier, code_challenge_method: "S256" }))
      : await this.post("https://huggingface.co/oauth/token", "application/x-www-form-urlencoded",
        new URLSearchParams({
          grant_type: "authorization_code", code, redirect_uri: redirectUri(),
          client_id: process.env.HF_OAUTH_CLIENT_ID ?? "", code_verifier: entry.verifier,
        }).toString());
    // The response body may hold secrets, so it never appears in an error.
    if (response.status < 200 || response.status >= 300) throw new Error("PROVIDER_CONNECT_REJECTED");
    let key: unknown;
    try {
      const payload = JSON.parse(response.body) as Record<string, unknown>;
      key = openrouter ? payload.key : payload.access_token;
    } catch {
      throw new Error("PROVIDER_CONNECT_REJECTED");
    }
    if (typeof key !== "string" || !key || key.length > 4096) throw new Error("PROVIDER_CONNECT_REJECTED");
    return key;
  }
}

function redirectUri(): string {
  return `${(process.env.WEB_ORIGIN ?? "http://127.0.0.1:4173").replace(/\/$/, "")}/`;
}
