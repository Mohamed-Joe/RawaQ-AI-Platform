import { withTenantTransaction } from "../../infrastructure/database/transaction";
import { decryptSecret, encryptSecret } from "../secrets/encryption";

type Actor = { tenantId: string; projectId?: string | null; [key: string]: unknown };
const scope = (actor: Actor) => ({ ...actor, projectId: "" }) as never;
const secretName = (key: ServiceKey) => `integration:${key}`;
type Body = Record<string, any>;

/** Each entry asks the service who the token belongs to. Addresses are fixed; a token goes nowhere else. */
const SERVICES = {
  gitlab: { url: "https://gitlab.com/api/v4/user", auth: (t: string) => `Bearer ${t}`, login: (b: Body) => b.username },
  slack: { url: "https://slack.com/api/auth.test", method: "POST", auth: (t: string) => `Bearer ${t}`, login: (b: Body) => (b.ok ? b.user : undefined) },
  discord: { url: "https://discord.com/api/v10/users/@me", auth: (t: string) => `Bot ${t}`, login: (b: Body) => b.username },
  notion: { url: "https://api.notion.com/v1/users/me", auth: (t: string) => `Bearer ${t}`, headers: { "Notion-Version": "2022-06-28" }, login: (b: Body) => b.name },
  linear: { url: "https://api.linear.app/graphql", method: "POST", auth: (t: string) => t, json: { query: "{ viewer { name } }" }, login: (b: Body) => b.data?.viewer?.name },
  dropbox: { url: "https://api.dropboxapi.com/2/users/get_current_account", method: "POST", auth: (t: string) => `Bearer ${t}`, login: (b: Body) => b.email },
} as const;

export type ServiceKey = keyof typeof SERVICES;
export const SERVICE_KEYS = Object.keys(SERVICES) as ServiceKey[];

const failure = (code: string) => Object.assign(new Error(code), { code });

async function whoami(key: ServiceKey, token: string): Promise<string> {
  const service = SERVICES[key] as { url: string; method?: string; json?: unknown; headers?: Record<string, string>; auth: (t: string) => string; login: (b: Body) => unknown };
  const response = await fetch(service.url, {
    method: service.method ?? "GET",
    headers: { Authorization: service.auth(token), Accept: "application/json", "User-Agent": "RawaQ-AI", ...service.headers, ...(service.json ? { "Content-Type": "application/json" } : {}) },
    ...(service.json ? { body: JSON.stringify(service.json) } : {}),
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  }).catch(() => { throw failure("INTEGRATION_UNREACHABLE"); });
  const login = response.ok ? service.login((await response.json().catch(() => ({}))) as Body) : undefined;
  if (!login) throw failure("INTEGRATION_TOKEN_INVALID");
  return String(login);
}

/** Tokens are stored encrypted and are never returned or logged. */
export class AccountLinkService {
  private async token(actor: Actor, key: ServiceKey): Promise<string | null> {
    const row = await withTenantTransaction(scope(actor), (tx) => tx.secret.findFirst({
      where: { tenantId: actor.tenantId, projectId: null, name: secretName(key) },
      select: { ciphertext: true, iv: true, authTag: true, keyVersion: true },
    }));
    return row ? decryptSecret(row) : null;
  }

  async connect(actor: Actor, key: ServiceKey, token: string) {
    const login = await whoami(key, token);
    const encoded = encryptSecret(token);
    const name = secretName(key);
    await withTenantTransaction(scope(actor), (tx) => tx.secret.upsert({
      where: { tenantId_scopeKey_name: { tenantId: actor.tenantId, scopeKey: "_", name } },
      create: { tenantId: actor.tenantId, projectId: null, name, ...encoded },
      update: encoded,
      select: { id: true },
    }));
    return { connected: true, login };
  }

  async status(actor: Actor, key: ServiceKey) {
    const token = await this.token(actor, key);
    if (!token) return { connected: false };
    try { return { connected: true, login: await whoami(key, token) }; }
    catch (error) { return { connected: false, error: (error as { code?: string }).code ?? "INTEGRATION_UNREACHABLE" }; }
  }

  async disconnect(actor: Actor, key: ServiceKey) {
    await withTenantTransaction(scope(actor), (tx) => tx.secret.deleteMany({ where: { tenantId: actor.tenantId, projectId: null, name: secretName(key) } }));
    return { connected: false };
  }
}
