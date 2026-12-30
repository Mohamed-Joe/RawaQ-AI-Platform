// Image and video generation through the platform. Each run is paid and counts against the monthly limit.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { folder } from "./userdir.js";
import { T } from "./i18n.js";

const REASONS = {
  PAID_MODELS_DISABLED: T("Paid models are off. Turn them on in the console, under Paid providers."),
  PAID_SPENDING_NOT_AUTHORIZED: T("Spending is not authorized yet (console, Paid providers)."),
  PAID_LIMIT_REQUIRED: T("Set a monthly limit first (console, Paid providers)."),
  PAID_LIMIT_EXCEEDED: T("This run would pass your monthly limit."),
  MEDIA_MODEL_NOT_FOUND: T("No model for this is set up. Add one in the console, under Paid providers."),
};

/** Returns where the results are: links from the provider, or files saved in your downloads folder. */
export async function generateMedia(state, kind, prompt) {
  const res = await fetch(`${state.base}/v1/media/generations`, {
    method: "POST", signal: AbortSignal.timeout(360_000),
    headers: { "content-type": "application/json", authorization: `Bearer ${state.key}` },
    body: JSON.stringify({ kind, prompt }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(REASONS[body.error?.message] ?? T("The {0} could not be made ({1}).", kind, body.error?.message ?? res.status));
  const outputs = [];
  for (const [index, output] of body.outputs.entries()) {
    const inline = /^data:image\/png;base64,(.+)$/.exec(output);
    if (!inline) { outputs.push(output); continue; }
    await mkdir(folder("downloads"), { recursive: true, mode: 0o700 });
    const path = join(folder("downloads"), `${kind}-${Date.now()}-${index + 1}.png`);
    await writeFile(path, Buffer.from(inline[1], "base64"), { mode: 0o600 });
    outputs.push(path);
  }
  return { model: body.model, cost: body.cost, outputs };
}
