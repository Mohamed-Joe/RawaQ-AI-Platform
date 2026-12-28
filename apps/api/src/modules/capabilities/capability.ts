import { z } from "zod";

/**
 * A capability is an open identifier, so a new provider, model or agent can declare one without a
 * platform release. The built-in names are the ones the platform itself asks for when routing.
 */
export const CAPABILITY_PATTERN = /^[A-Z][A-Z0-9_]{1,63}$/;
export const CapabilitySchema = z.string().regex(CAPABILITY_PATTERN);

/** Model capabilities the gateway can execute today. A model needs at least one to be enabled. */
export const EXECUTABLE_MODEL_CAPABILITIES: ReadonlySet<string> = new Set([
  "TEXT_GENERATION", "REASONING", "CODE_GENERATION", "EMBEDDINGS", "STRUCTURED_OUTPUT", "TOOL_CALLING",
]);
