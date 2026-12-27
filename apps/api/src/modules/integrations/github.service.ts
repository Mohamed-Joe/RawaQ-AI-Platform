import { withTenantTransaction } from "../../infrastructure/database/transaction";
import { decryptSecret, encryptSecret } from "../secrets/encryption";

const NAME = "integration:github";
type Actor = { tenantId: string; projectId?: string | null; [key: string]: unknown };
const scope = (actor: Actor) => ({ ...actor, projectId: "" }) as never;

async function github(token: string, path: string) {
  const response = await fetch(`https://api.github.com${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "RawaQ-AI" },
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 401) throw Object.assign(new Error("GITHUB_TOKEN_INVALID"), { code: "GITHUB_TOKEN_INVALID" });
  if (!response.ok) throw Object.assign(new Error("GITHUB_REQUEST_FAILED"), { code: "GITHUB_REQUEST_FAILED" });
  return response.json() as Promise<Record<string, unknown>>;
}

/** Read-only GitHub link. The token is stored encrypted and is never returned or logged. */
export class GitHubIntegrationService {
  private async token(actor: Actor): Promise<string | null> {
    const row = await withTenantTransaction(scope(actor), (tx) => tx.secret.findFirst({
      where: { tenantId: actor.tenantId, projectId: null, name: NAME },
      select: { ciphertext: true, iv: true, authTag: true, keyVersion: true },
    }));
    return row ? decryptSecret(row) : null;
  }

  async connect(actor: Actor, token: string) {
    const user = await github(token, "/user");
    const encoded = encryptSecret(token);
    await withTenantTransaction(scope(actor), (tx) => tx.secret.upsert({
      where: { tenantId_scopeKey_name: { tenantId: actor.tenantId, scopeKey: "_", name: NAME } },
      create: { tenantId: actor.tenantId, projectId: null, name: NAME, ...encoded },
      update: encoded,
      select: { id: true },
    }));
    return { connected: true, login: String(user.login ?? "") };
  }

  async status(actor: Actor) {
    const token = await this.token(actor);
    if (!token) return { connected: false };
    try { const user = await github(token, "/user"); return { connected: true, login: String(user.login ?? "") }; }
    catch (error) { return { connected: false, error: (error as { code?: string }).code ?? "GITHUB_REQUEST_FAILED" }; }
  }

  async repositories(actor: Actor) {
    const token = await this.token(actor);
    if (!token) throw Object.assign(new Error("GITHUB_NOT_CONNECTED"), { code: "GITHUB_NOT_CONNECTED" });
    const list = (await github(token, "/user/repos?per_page=50&sort=updated")) as unknown as Array<Record<string, unknown>>;
    return list.map((r) => ({ name: String(r.full_name), private: Boolean(r.private), description: r.description ? String(r.description) : "", url: String(r.html_url), updatedAt: String(r.updated_at) }));
  }

  async disconnect(actor: Actor) {
    const deleted = await withTenantTransaction(scope(actor), (tx) => tx.secret.deleteMany({ where: { tenantId: actor.tenantId, projectId: null, name: NAME } }));
    return { connected: false, removed: deleted.count };
  }
}
