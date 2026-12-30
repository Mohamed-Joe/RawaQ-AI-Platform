import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** A fixed list: only these open-source packages can be installed, never a name taken from a request. */
const TOOLS = {
  opencode: { name: "OpenCode", pkg: "opencode-ai", bin: "opencode", license: "MIT" },
  cline: { name: "Cline", pkg: "cline", bin: "cline", license: "Apache-2.0" },
} as const;
export type ToolKey = keyof typeof TOOLS;
export const TOOL_KEYS = Object.keys(TOOLS) as ToolKey[];

const failure = (code: string) => Object.assign(new Error(code), { code });
const root = () => resolve(process.env.RAWAQ_TOOLS_DIR ?? join(process.env.RAWAQ_HOME ?? join(homedir(), ".rawaq"), "tools"));
const dirOf = (key: ToolKey) => join(root(), key);
let busy = false;

/** How to start an installed tool: the program and any leading arguments (Cline runs through node). */
export function toolCommand(key: ToolKey): { cmd: string; pre: string[] } | null {
  const bin = join(dirOf(key), "node_modules", ".bin", process.platform === "win32" ? `${TOOLS[key].bin}.cmd` : TOOLS[key].bin);
  if (existsSync(bin)) return { cmd: bin, pre: [] };
  const direct = join(dirOf(key), "node_modules", TOOLS[key].pkg, "bin", TOOLS[key].bin);
  return existsSync(direct) ? { cmd: process.execPath, pre: [direct] } : null;
}

async function version(key: ToolKey): Promise<string | null> {
  try { return JSON.parse(await readFile(join(dirOf(key), "node_modules", TOOLS[key].pkg, "package.json"), "utf8")).version ?? null; } catch { return null; }
}

/** Open-source command-line tools installed beside the platform, inside its own data folder, never globally. */
export class ToolsService {
  async list() {
    return { items: await Promise.all(TOOL_KEYS.map(async (key) => {
      const v = await version(key);
      const bin = join(dirOf(key), "node_modules", ".bin", process.platform === "win32" ? `${TOOLS[key].bin}.cmd` : TOOLS[key].bin);
      const direct = join(dirOf(key), "node_modules", TOOLS[key].pkg, "bin", TOOLS[key].bin);
      return { key, name: TOOLS[key].name, package: TOOLS[key].pkg, license: TOOLS[key].license, installed: v !== null, version: v, command: v ? (existsSync(bin) ? bin : (existsSync(direct) ? `node "${direct}"` : null)) : null };
    })) };
  }

  async install(key: ToolKey) {
    if (busy) throw failure("TOOL_BUSY");
    busy = true;
    try {
      const dir = dirOf(key);
      await mkdir(dir, { recursive: true });
      const npm = process.platform === "win32" ? "npm.cmd" : "npm";
      await new Promise<void>((done, fail) => {
        const child = spawn(npm, ["install", "--prefix", dir, "--no-audit", "--no-fund", "--no-save", "--loglevel=error", TOOLS[key].pkg],
          { stdio: "ignore", shell: process.platform === "win32", windowsHide: true });
        const timer = setTimeout(() => { child.kill(); fail(failure("TOOL_INSTALL_TIMEOUT")); }, 170_000);
        child.on("error", () => { clearTimeout(timer); fail(failure("TOOL_INSTALL_FAILED")); });
        child.on("exit", (code) => { clearTimeout(timer); code === 0 ? done() : fail(failure("TOOL_INSTALL_FAILED")); });
      });
      return (await this.list()).items.find((i) => i.key === key);
    } finally { busy = false; }
  }

  async remove(key: ToolKey) {
    await rm(dirOf(key), { recursive: true, force: true });
    return { removed: true };
  }
}
