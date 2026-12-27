import type { AuditEvent } from "@rawaq/contracts";
import { createId } from "@rawaq/shared";

export function createAuditEvent(
  input: Omit<AuditEvent, "id" | "occurredAt">
): AuditEvent {
  return {
    ...input,
    id: createId(),
    occurredAt: new Date().toISOString()
  };
}
