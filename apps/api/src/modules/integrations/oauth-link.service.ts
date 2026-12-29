import { createHash, randomBytes } from "node:crypto";
import { withTenantTransaction } from "../../infrastructure/database/transaction";
import { decryptSecret, encryptSecret } from "../secrets/encryption";

type Actor = { tenantId: string; projectId?: string | null; [key: string]: unknown };
type Body = Record<string, any>;
type App = { clientId: string; clientSecret?: string | undefined };
type Link = { access: string; refresh?: string | undefined; expiresAt?: number | undefined; login: string };

type Service = {
  authorize: string;
  token: string;
  scope?: [name: string, value: string];
  extra?: Record<string, string>;
  secretRequired?: boolean;
  basic?: boolean;
  user?: { url: string; method?: string; body?: unknown; headers?: Record<string, string> };
  login: (user: Body, token: Body) => unknown;
};

/** Addresses are fixed: codes and tokens go only to the service that issued them. */
const SERVICES = {
  github: { authorize: "https://github.com/login/oauth/authorize", token: "https://github.com/login/oauth/access_token", scope: ["scope", "read:user"], secretRequired: true, user: { url: "https://api.github.com/user" }, login: (u) => u.login },
  gitlab: { authorize: "https://gitlab.com/oauth/authorize", token: "https://gitlab.com/oauth/token", scope: ["scope", "read_user read_api"], user: { url: "https://gitlab.com/api/v4/user" }, login: (u) => u.username },
  // Slack accepts a localhost address only with PKCE, and then only for user scopes.
  slack: { authorize: "https://slack.com/oauth/v2/authorize", token: "https://slack.com/api/oauth.v2.access", scope: ["user_scope", "users:read,channels:read"], user: { url: "https://slack.com/api/auth.test", method: "POST" }, login: (u) => (u.ok ? u.user : undefined) },
  discord: { authorize: "https://discord.com/oauth2/authorize", token: "https://discord.com/api/oauth2/token", scope: ["scope", "identify guilds"], user: { url: "https://discord.com/api/v10/users/@me" }, login: (u) => u.username },
  notion: { authorize: "https://api.notion.com/v1/oauth/authorize", token: "https://api.notion.com/v1/oauth/token", extra: { owner: "user" }, secretRequired: true, basic: true, login: (_u, t) => t.owner?.user?.name ?? t.workspace_name },
  linear: { authorize: "https://linear.app/oauth/authorize", token: "https://api.linear.app/oauth/token", scope: ["scope", "read"], user: { url: "https://api.linear.app/graphql", method: "POST", body: { query: "{ viewer { name } }" } }, login: (u) => u.data?.viewer?.name },
  dropbox: { authorize: "https://www.dropbox.com/oauth2/authorize", token: "https://api.dropboxapi.com/oauth2/token", scope: ["scope", "account_info.read files.metadata.read"], extra: { token_access_type: "offline" }, user: { url: "https://api.dropboxapi.com/2/users/get_current_account", method: "POST" }, login: (u) => u.email },
} satisfies Record<string, Service>;

export type ServiceKey = keyof typeof SERVICES;

type Item = { name: string; url?: string };
type Listing = { url: string; method?: string; body?: unknown; headers?: Record<string, string>; items: (reply: Body) => Item[] };

/** Read-only: the projects and spaces each sign-in is allowed to see. */
const RESOURCES: Record<ServiceKey, Listing> = {
  github: { url: "https://api.github.com/user/repos?per_page=50&sort=updated", items: (r) => (r as unknown as Body[]).map((x) => ({ name: x.full_name, url: x.html_url })) },
  gitlab: { url: "https://gitlab.com/api/v4/projects?membership=true&per_page=50&order_by=last_activity_at", items: (r) => (r as unknown as Body[]).map((x) => ({ name: x.path_with_namespace, url: x.web_url })) },
  slack: { url: "https://slack.com/api/conversations.list?limit=50&exclude_archived=true", items: (r) => { if (!r.ok) throw failure("INTEGRATION_PERMISSION_MISSING"); return (r.channels as Body[]).map((x) => ({ name: `#${x.name}` })); } },
  discord: { url: "https://discord.com/api/v10/users/@me/guilds?limit=50", items: (r) => (r as unknown as Body[]).map((x) => ({ name: x.name, url: `https://discord.com/channels/${x.id}` })) },
  notion: { url: "https://api.notion.com/v1/search", method: "POST", body: { page_size: 50 }, headers: { "Notion-Version": "2022-06-28" }, items: (r) => (r.results as Body[]).map((x) => ({ name: (x.title ?? (Object.values(x.properties ?? {}) as Body[]).find((p) => p.type === "title")?.title ?? [])[0]?.plain_text ?? "Untitled", url: x.url })) },
  linear: { url: "https://api.linear.app/graphql", method: "POST", body: { query: "{ projects(first: 50) { nodes { name url } } }" }, items: (r) => (r.data?.projects?.nodes ?? []) as Item[] },
  dropbox: { url: "https://api.dropboxapi.com/2/files/list_folder", method: "POST", body: { path: "", limit: 50 }, items: (r) => (r.entries as Body[]).map((x) => ({ name: x.name })) },
};
export const SERVICE_KEYS = Object.keys(SERVICES) as ServiceKey[];

const failure = (code: string) => Object.assign(new Error(code), { code });
const scope = (actor: Actor) => ({ ...actor, projectId: "" }) as never;
/** Services compare this exactly; Notion accepts plain http only for "localhost". */
export const redirectUri = (key: ServiceKey) => `http://localhost:${process.env.API_PORT ?? "3000"}/oauth/callback/${key}`;

const pending = new Map<string, { actor: Actor; key: ServiceKey; verifier: string; expires: number }>();

async function request(url: string, init: RequestInit): Promise<Body> {
  const response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(15_000) })
    .catch(() => { throw failure("INTEGRATION_UNREACHABLE"); });
  if (!response.ok) throw failure("INTEGRATION_SIGN_IN_FAILED");
  return (await response.json().catch(() => ({}))) as Body;
}

async function exchange(key: ServiceKey, app: App, params: Record<string, string>) {
  const service: Service = SERVICES[key];
  const headers: Record<string, string> = { Accept: "application/json", "User-Agent": "RawaQ-AI" };
  let body: string;
  if (service.basic) {
    headers.Authorization = `Basic ${Buffer.from(`${app.clientId}:${app.clientSecret}`).toString("base64")}`;
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(params);
  } else {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams({ ...params, client_id: app.clientId, ...(app.clientSecret ? { client_secret: app.clientSecret } : {}) }).toString();
  }
  const reply = await request(service.token, { method: "POST", headers, body });
  const token: Body = key === "slack" ? (reply.authed_user ?? reply) : reply;
  if (!token.access_token) throw failure("INTEGRATION_SIGN_IN_FAILED");
  return { reply, access: String(token.access_token), refresh: token.refresh_token ? String(token.refresh_token) : undefined,
    expiresAt: token.expires_in ? Date.now() + Number(token.expires_in) * 1000 : undefined };
}

async function whoami(key: ServiceKey, access: string, tokenReply: Body): Promise<string> {
  const service: Service = SERVICES[key];
  const user = service.user
    ? await request(service.user.url, {
        method: service.user.method ?? "GET",
        headers: { Authorization: `Bearer ${access}`, Accept: "application/json", "User-Agent": "RawaQ-AI", ...(service.user.body ? { "Content-Type": "application/json" } : {}) },
        ...(service.user.body ? { body: JSON.stringify(service.user.body) } : {}),
      })
    : {};
  const login = service.login(user, tokenReply);
  if (!login) throw failure("INTEGRATION_SIGN_IN_FAILED");
  return String(login);
}

/** App credentials and tokens are stored encrypted and are never returned or logged. */
export class OAuthLinkService {
  private async read<T>(actor: Actor, name: string): Promise<T | null> {
    const row = await withTenantTransaction(scope(actor), (tx) => tx.secret.findFirst({
      where: { tenantId: actor.tenantId, projectId: null, name },
      select: { ciphertext: true, iv: true, authTag: true, keyVersion: true },
    }));
    if (!row) return null;
    try { return JSON.parse(decryptSecret(row)) as T; } catch { return null; }
  }

  private async write(actor: Actor, name: string, value: unknown) {
    const encoded = encryptSecret(JSON.stringify(value));
    await withTenantTransaction(scope(actor), (tx) => tx.secret.upsert({
      where: { tenantId_scopeKey_name: { tenantId: actor.tenantId, scopeKey: "_", name } },
      create: { tenantId: actor.tenantId, projectId: null, name, ...encoded },
      update: encoded,
      select: { id: true },
    }));
  }

  async saveApp(actor: Actor, key: ServiceKey, app: App) {
    if ((SERVICES[key] as Service).secretRequired && !app.clientSecret) throw failure("INTEGRATION_SECRET_REQUIRED");
    await this.write(actor, `oauth-app:${key}`, app);
    return { configured: true };
  }

  async start(actor: Actor, key: ServiceKey) {
    const app = await this.read<App>(actor, `oauth-app:${key}`);
    if (!app) throw failure("INTEGRATION_APP_MISSING");
    for (const [state, entry] of pending) if (entry.expires < Date.now()) pending.delete(state);
    const state = randomBytes(24).toString("base64url");
    const verifier = randomBytes(48).toString("base64url");
    pending.set(state, { actor, key, verifier, expires: Date.now() + 10 * 60_000 });
    const service: Service = SERVICES[key];
    const url = new URL(service.authorize);
    url.search = new URLSearchParams({
      client_id: app.clientId, redirect_uri: redirectUri(key), response_type: "code", state,
      ...(service.basic ? {} : { code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" }),
      ...(service.scope ? { [service.scope[0]]: service.scope[1] } : {}),
      ...service.extra,
    }).toString();
    return { url: url.toString() };
  }

  /** Called by the service's redirect. The one-time state identifies who started the sign-in. */
  async finish(key: ServiceKey, state: string, code: string) {
    const entry = pending.get(state);
    pending.delete(state);
    if (!entry || entry.key !== key || entry.expires < Date.now() || !code) throw failure("INTEGRATION_SIGN_IN_EXPIRED");
    const app = await this.read<App>(entry.actor, `oauth-app:${key}`);
    if (!app) throw failure("INTEGRATION_APP_MISSING");
    const token = await exchange(key, app, { grant_type: "authorization_code", code, redirect_uri: redirectUri(key),
      ...((SERVICES[key] as Service).basic ? {} : { code_verifier: entry.verifier }) });
    const login = await whoami(key, token.access, token.reply);
    await this.write(entry.actor, `integration:${key}`, { access: token.access, refresh: token.refresh, expiresAt: token.expiresAt, login } satisfies Link);
  }

  async resources(actor: Actor, key: ServiceKey) {
    const state = await this.status(actor, key);
    const link = state.connected ? await this.read<Link>(actor, `integration:${key}`) : null;
    if (!link) throw failure("INTEGRATION_NOT_CONNECTED");
    const listing = RESOURCES[key];
    const reply = await request(listing.url, {
      method: listing.method ?? "GET",
      headers: { Authorization: `Bearer ${link.access}`, Accept: "application/json", "User-Agent": "RawaQ-AI", ...listing.headers, ...(listing.body ? { "Content-Type": "application/json" } : {}) },
      ...(listing.body ? { body: JSON.stringify(listing.body) } : {}),
    });
    return { items: listing.items(reply) };
  }

  /** Asks the service each time, renewing an expired sign-in first. */
  private async status(actor: Actor, key: ServiceKey) {
    const app = await this.read<App>(actor, `oauth-app:${key}`);
    const base = { key, configured: Boolean(app), redirectUri: redirectUri(key), secretRequired: Boolean((SERVICES[key] as Service).secretRequired) };
    let link = await this.read<Link>(actor, `integration:${key}`);
    if (!link) return { ...base, connected: false };
    try {
      if (link.expiresAt && link.expiresAt < Date.now() + 60_000 && link.refresh && app) {
        const token = await exchange(key, app, { grant_type: "refresh_token", refresh_token: link.refresh });
        link = { ...link, access: token.access, refresh: token.refresh ?? link.refresh, expiresAt: token.expiresAt };
        await this.write(actor, `integration:${key}`, link);
      }
      const login = (SERVICES[key] as Service).user ? await whoami(key, link.access, {}) : link.login;
      return { ...base, connected: true, login };
    } catch (error) {
      return { ...base, connected: false, error: (error as { code?: string }).code ?? "INTEGRATION_UNREACHABLE" };
    }
  }

  async list(actor: Actor) {
    return { items: await Promise.all(SERVICE_KEYS.map((key) => this.status(actor, key))) };
  }

  async disconnect(actor: Actor, key: ServiceKey) {
    await withTenantTransaction(scope(actor), (tx) => tx.secret.deleteMany({ where: { tenantId: actor.tenantId, projectId: null, name: `integration:${key}` } }));
    return { connected: false };
  }
}
