// Runs the open-source tools installed from the web console (OpenCode, Cline) against the RawaQ gateway,
// so they use the free models through the platform with this computer's own key.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { gatewayKey } from "./chat.js";
import { CliError, dataDir } from "./core.js";
import { T } from "./i18n.js";
import * as remote from "./remote.js";

const NAMES = { opencode: "OpenCode", cline: "Cline" };
export const TOOL_KEYS = Object.keys(NAMES);
// The web console installs into RAWAQ_TOOLS_DIR, or RAWAQ_HOME/tools, or ~/.rawaq/tools; the terminal's data folder can differ, so look in all of them.
const roots = () => [process.env.RAWAQ_TOOLS_DIR && resolve(process.env.RAWAQ_TOOLS_DIR), join(dataDir(), "tools"), join(process.env.RAWAQ_HOME ?? join(homedir(), ".rawaq"), "tools")].filter(Boolean);
const dirOf = (key) => join(roots().find((r) => existsSync(join(r, key, "node_modules"))) ?? roots()[0], key);

export function toolCommand(key) {
  if (!NAMES[key]) return null;
  const dir = join(dirOf(key), "node_modules");
  if (key === "opencode") {
    const bin = join(dir, ".bin", process.platform === "win32" ? "opencode.cmd" : "opencode");
    return existsSync(bin) ? { cmd: bin, pre: [] } : null;
  }
  const file = join(dir, "cline", "bin", "cline");
  return existsSync(file) ? { cmd: process.execPath, pre: [file] } : null;
}

/** What each tool needs to talk to the gateway. Nothing is written to the tool's own global settings. */
export function launchSpec(key, { base, key: apiKey }, prompt) {
  const found = toolCommand(key);
  const url = `${base.replace(/\/+$/, "")}/v1`;
  if (key === "opencode") {
    const config = { $schema: "https://opencode.ai/config.json", model: "rawaq/auto", autoupdate: false, share: "disabled",
      permission: { edit: "ask", bash: "ask", webfetch: "ask" },
      provider: { rawaq: { npm: "@ai-sdk/openai-compatible", name: "RawaQ AI", options: { baseURL: url, apiKey }, models: { auto: { name: "RawaQ auto" } } } } };
    return { ...found, args: prompt ? ["run", prompt] : [], env: { OPENCODE_CONFIG_CONTENT: JSON.stringify(config), OPENCODE_DISABLE_AUTOUPDATE: "1" } };
  }
  const data = join(dirOf("cline"), "state");
  const common = ["--data-dir", data];
  return { ...found, setup: [...found.pre, "auth", "openai", "-k", apiKey, "-b", url, "-m", "auto", ...common],
    // Cline runs with every tool auto-approved when given a prompt; the platform always turns that off.
    args: [...found.pre, ...common, "-P", "openai", "-m", "auto", "--auto-approve", "false", ...(prompt ? [prompt] : ["--tui"])], env: {} };
}

/** Lists the installed tool's models beside RawaQ's own. Works from the same sign-in this computer already has. */
export async function syncTool(key) {
  if (!(await remote.loadSession()) && !(await remote.localSignIn())) throw new CliError(T("Could not sign in on this computer. Open the web console once with 'rawaq open'."), 2);
  return (await remote.sessionApi("POST", `/api/v1/tools/${key}/sync`, {})).platform;
}

/** rawaq tool login opencode: the tool's own sign-in (it opens the browser), then the account's models are listed in RawaQ. */
async function loginTool(key) {
  if (key !== "opencode") throw new CliError(T("Only OpenCode can be linked to an account this way."), 2);
  const found = toolCommand(key);
  if (!found) throw new CliError(T("{0} is not installed. Install it from the web console: Third-party platforms.").replace("{0}", NAMES[key]), 2);
  const code = await new Promise((resolve) => {
    const child = spawn(found.cmd, [...found.pre, "auth", "login"], { env: { ...process.env, OPENCODE_DISABLE_AUTOUPDATE: "1" }, stdio: "inherit", windowsHide: true, shell: process.platform === "win32" && found.cmd.endsWith(".cmd") });
    child.on("error", () => resolve(1)); child.on("exit", (c) => resolve(c ?? 1));
  });
  if (code !== 0) return code;
  const platform = await syncTool(key);
  process.stdout.write(T("Models listed in RawaQ: {0} ({1} free, {2} paid). Open Models in the web console to turn them on.").replace("{0}", platform.models).replace("{1}", platform.free).replace("{2}", platform.paid) + "\n");
  return 0;
}

export async function runTool(args = []) {
  const sub = String(args[0] ?? "").toLowerCase();
  if (sub === "login") { process.exitCode = await loginTool(String(args[1] ?? "opencode").toLowerCase()); return; }
  if (sub === "sync") {
    const platform = await syncTool(String(args[1] ?? "opencode").toLowerCase());
    process.stdout.write(T("Models listed in RawaQ: {0} ({1} free, {2} paid). Open Models in the web console to turn them on.").replace("{0}", platform.models).replace("{1}", platform.free).replace("{2}", platform.paid) + "\n"); return;
  }
  process.exitCode = await execTool(String(args[0] ?? "").toLowerCase(), args.slice(1).join(" ").trim());
}

export const toolName = (key) => NAMES[key] ?? null;

/** Starts the tool with this computer's gateway key and returns its exit code. */
export async function execTool(key, prompt) {
  if (!NAMES[key]) throw new CliError(T("Usage: rawaq tool <opencode|cline> [task]"), 2);
  if (!toolCommand(key)) throw new CliError(T("{0} is not installed. Install it from the web console: Third-party platforms.").replace("{0}", NAMES[key]), 2);
  const creds = await gatewayKey([]);
  const spec = launchSpec(key, creds, prompt);
  const env = { ...process.env, ...spec.env };
  if (spec.setup) {
    const done = spawnSync(spec.cmd, spec.setup, { env, stdio: "ignore", windowsHide: true });
    if (done.status !== 0) throw new CliError(T("Could not prepare {0} for the RawaQ gateway.").replace("{0}", NAMES[key]), 1);
  }
  return await new Promise((resolve) => {
    const child = spawn(spec.cmd, spec.args, { env, stdio: "inherit", windowsHide: true, shell: process.platform === "win32" && spec.cmd.endsWith(".cmd") });
    child.on("error", () => resolve(1));
    child.on("exit", (c) => resolve(c ?? 1));
  });
}
