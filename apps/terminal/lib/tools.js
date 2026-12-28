// Local tools the model may request in a terminal session. Every path stays inside the working directory.
// Reading is automatic; writing and running commands need a person's approval each time (see chat.js).
import { mkdir, readFile, readdir, realpath, stat, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { dirname, isAbsolute, relative, resolve } from "node:path";

const MAX_READ = 200_000;
const MAX_WRITE = 1_000_000;
const MAX_OUTPUT = 20_000;
const COMMAND_TIMEOUT_MS = 60_000;
const SENSITIVE = /(^|[\\/])(\.env(\..*)?|config\.env|id_(rsa|ed25519|ecdsa)(\.pub)?|[^\\/]*\.(pem|key|p12|pfx)|\.npmrc|\.netrc|\.pgpass|credentials[^\\/]*)$/i;
const FORBIDDEN_COMMAND = /(\brm\s+(-[a-z]*[rf][a-z]*\s+)+(\/|~|\*)(\s|$)|\bmkfs\b|\bdd\b[^|;]*\bof=\/dev\/|:\(\)\s*\{|\bshutdown\b|\breboot\b|\bformat\s+[a-z]:|(curl|wget)[^|;]*\|\s*(sudo\s+)?(ba|z)?sh\b|\bchmod\s+-R\s+[0-7]*\s+\/(\s|$))/i;

export const TOOL_DEFINITIONS = [
  { type: "function", function: { name: "list_dir", description: "List files and folders in a directory of the working directory.", parameters: { type: "object", properties: { path: { type: "string", description: "Relative path, default '.'" } } } } },
  { type: "function", function: { name: "read_file", description: "Read a UTF-8 text file from the working directory.", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } } },
  { type: "function", function: { name: "write_file", description: "Create or overwrite a text file in the working directory. The user must approve it.", parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] } } },
  { type: "function", function: { name: "run_command", description: "Run one shell command in the working directory. The user must approve it. 60 second limit.", parameters: { type: "object", properties: { command: { type: "string" } }, required: ["command"] } } }
];
export const READ_ONLY_TOOLS = TOOL_DEFINITIONS.filter((t) => ["list_dir", "read_file"].includes(t.function.name));

async function inside(root, input) {
  const abs = resolve(root, typeof input === "string" && input ? input : ".");
  const rel = relative(root, abs);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("The path is outside the working directory.");
  const rootReal = await realpath(root);
  for (let probe = abs; ;) {
    try {
      const back = relative(rootReal, await realpath(probe));
      if (back.startsWith("..") || isAbsolute(back)) throw new Error("The path leaves the working directory through a link.");
      break;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      const up = dirname(probe);
      if (up === probe) break;
      probe = up;
    }
  }
  return { abs, rel: rel || "." };
}

const cap = (text) => (text.length > MAX_OUTPUT ? `${text.slice(0, MAX_OUTPUT)}\n[output cut at ${MAX_OUTPUT} characters]` : text);

function runShell(command, cwd) {
  return new Promise((done) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/KEY|TOKEN|SECRET|PASSWORD|DATABASE_URL|CREDENTIAL/i.test(k)));
    const [shell, flag] = process.platform === "win32" ? ["cmd.exe", "/c"] : ["/bin/sh", "-c"];
    const child = spawn(shell, [flag, command], { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let output = ""; let timedOut = false;
    const collect = (d) => { if (output.length < MAX_OUTPUT * 2) output += d.toString(); };
    child.stdout.on("data", collect); child.stderr.on("data", collect);
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, COMMAND_TIMEOUT_MS);
    child.on("error", (e) => { clearTimeout(timer); done(`Error: ${e.message}`); });
    child.on("close", (code) => { clearTimeout(timer); done(cap(`${timedOut ? "Stopped after 60 seconds.\n" : ""}exit code ${code}\n${output}`)); });
  });
}

// approve({ title, detail }) must return true only when a person confirmed this exact action.
export async function runTool(name, args, { root, approve }) {
  try {
    if (name === "list_dir") {
      const { abs, rel } = await inside(root, args.path);
      const entries = await readdir(abs, { withFileTypes: true });
      return cap(`${rel}\n${entries.slice(0, 300).map((e) => `${e.isDirectory() ? "dir " : "file"} ${e.name}`).join("\n")}`);
    }
    if (name === "read_file") {
      const { abs, rel } = await inside(root, args.path);
      if (SENSITIVE.test(rel)) return "Refused: this file may hold secrets and is never sent to a model.";
      const info = await stat(abs);
      if (!info.isFile()) return "Not a file.";
      if (info.size > MAX_READ) return `Refused: the file is ${info.size} bytes; the limit is ${MAX_READ}.`;
      return await readFile(abs, "utf8");
    }
    if (name === "write_file") {
      const { abs, rel } = await inside(root, args.path);
      if (typeof args.content !== "string" || args.content.length > MAX_WRITE) return "Refused: content missing or larger than 1 MB.";
      if (SENSITIVE.test(rel) || /(^|[\\/])\.git([\\/]|$)/.test(rel)) return "Refused: writing secrets files or .git is not allowed.";
      const preview = args.content.split("\n").slice(0, 12).join("\n");
      if (!(await approve({ title: `Write ${rel} (${Buffer.byteLength(args.content)} bytes)`, detail: preview }))) return "The user did not approve this change. Nothing was written.";
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, args.content);
      return `Wrote ${rel}.`;
    }
    if (name === "run_command") {
      const command = String(args.command ?? "").trim();
      if (!command || command.length > 2000) return "Refused: command missing or too long.";
      if (FORBIDDEN_COMMAND.test(command)) return "Refused: this command is in the forbidden class and cannot be approved.";
      if (typeof process.getuid === "function" && process.getuid() === 0) return "Refused: commands from a model are never run with root privileges. Start rawaq as a normal user.";
      if (!(await approve({ title: "Run command", detail: command }))) return "The user did not approve this command. It was not run.";
      return await runShell(command, root);
    }
    return `Unknown tool '${name}'.`;
  } catch (error) {
    return `Error: ${error.message}`;
  }
}
