// Updates come from the git checkout this program was installed from. Nothing is downloaded or run before the user agrees.
import { execFile, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { CLI_ENTRY, PKG_ROOT } from "./core.js";
import { T } from "./i18n.js";

const run = promisify(execFile);
const repo = resolve(PKG_ROOT, "..", "..");
const git = async (...args) => (await run("git", ["-C", repo, ...args], { timeout: 6000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: T("ssh -oBatchMode=yes") } })).stdout.trim();

/** The pending update, or null. Throws when the source cannot be checked. */
export async function checkUpdate() {
  if (!existsSync(join(repo, ".git"))) throw new Error(T("This installation is not a git checkout, so it cannot check for updates."));
  await git("fetch", "--quiet");
  const count = Number(await git("rev-list", "--count", "HEAD..@{u}"));
  if (!count) return null;
  return {
    count,
    commit: await git("rev-parse", "@{u}"),
    version: JSON.parse(await git("show", "@{u}:apps/terminal/package.json")).version,
    source: (await git("remote", "get-url", "origin")).replace(/\/\/[^/@]*@/, "//"),
    notes: (await git("log", "--format=%h %s", "-8", "HEAD..@{u}")).split("\n")
  };
}

export function applyUpdate(commit) {
  const step = (command, args, cwd) => {
    const result = spawnSync(command, args, { cwd, stdio: "inherit" });
    if (result.status !== 0) throw new Error(T("Update stopped at: {0} {1}", command, args.join(" ")));
  };
  step("git", ["merge", "--ff-only", commit], repo); // exactly what was shown, never a newer one
  step("npx", ["-y", "pnpm@9.12.0", "install", "--frozen-lockfile"], repo);
  step(process.execPath, [join(PKG_ROOT, "scripts", "build-app.mjs")], repo);
  step(process.execPath, [CLI_ENTRY, "restart"], repo);
}
