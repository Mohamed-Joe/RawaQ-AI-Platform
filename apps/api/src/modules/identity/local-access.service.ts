import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { withTenantTransaction } from "../../infrastructure/database/transaction";
import { hashPassword } from "../authentication/password-hash";

// Local sign-in for the machine owner. The CLI proves it runs on this machine with LOCAL_ADMIN_TOKEN,
// receives a short-lived single-use ticket, and opens the browser with it. The ticket is held in memory
// only, so restarting the API invalidates every ticket.
const TICKET_TTL_MS = 60_000;
const MAX_PENDING_TICKETS = 20;

const digest = (value: string): string => createHash("sha256").update(value).digest("hex");

export class LocalAccessService {
  private readonly tickets = new Map<string, { tenantId: string; userId: string; expiresAt: number }>();

  /** Constant-time check of the machine-local secret. */
  verifySecret(supplied: string): boolean {
    const configured = process.env.LOCAL_ADMIN_TOKEN;
    if (!configured || configured.length < 32) return false;
    return timingSafeEqual(createHash("sha256").update(supplied).digest(), createHash("sha256").update(configured).digest());
  }

  async mintOwnerTicket(tenantId: string): Promise<{ ticket: string; username: string; expiresAt: string }> {
    const owner = await withTenantTransaction({ tenantId }, (tx) => tx.user.findFirst({
      where: { tenantId, status: "ACTIVE", userRoles: { some: { role: { name: "PLATFORM_OWNER" } } } },
      orderBy: { createdAt: "asc" },
      select: { id: true, username: true },
    }));
    if (!owner) throw new Error("LOCAL_OWNER_NOT_FOUND");
    const now = Date.now();
    for (const [key, value] of this.tickets) if (value.expiresAt <= now) this.tickets.delete(key);
    if (this.tickets.size >= MAX_PENDING_TICKETS) throw new Error("RATE_LIMITED");
    const ticket = randomBytes(32).toString("base64url");
    const expiresAt = now + TICKET_TTL_MS;
    this.tickets.set(digest(ticket), { tenantId, userId: owner.id, expiresAt });
    return { ticket, username: owner.username, expiresAt: new Date(expiresAt).toISOString() };
  }

  /** Sets the owner's password (CLI only, same loopback + secret guard as tickets). Clears lockouts. */
  async setOwnerPassword(tenantId: string, password: string): Promise<{ username: string }> {
    const passwordHash = await hashPassword(password);
    const username = await withTenantTransaction({ tenantId }, async (tx) => {
      const owner = await tx.user.findFirst({
        where: { tenantId, status: "ACTIVE", userRoles: { some: { role: { name: "PLATFORM_OWNER" } } } },
        orderBy: { createdAt: "asc" },
        select: { id: true, username: true },
      });
      if (!owner) return null;
      await tx.user.update({ where: { id: owner.id, tenantId }, data: { passwordHash, passwordChangeRequired: false, failedLoginAttempts: 0, lockedUntil: null } });
      return owner.username;
    });
    if (!username) throw new Error("LOCAL_OWNER_NOT_FOUND");
    return { username };
  }

  /** Single use: the ticket is removed whether or not it is still valid. */
  redeem(ticket: string): { tenantId: string; userId: string } | null {
    const key = digest(ticket);
    const entry = this.tickets.get(key);
    this.tickets.delete(key);
    if (!entry || entry.expiresAt <= Date.now()) return null;
    return { tenantId: entry.tenantId, userId: entry.userId };
  }
}
