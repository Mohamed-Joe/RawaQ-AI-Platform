// The user's own folder, next to the other settings of the operating system: configuration, skills, plugins, extensions, downloads.
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { configDir } from "./core.js";

export const FOLDERS = ["skills", "plugins", "extensions", "downloads"];
export const folder = (name) => join(configDir(), name);
const settingsFile = () => join(configDir(), "config.json");

export async function ensureUserDir() {
  for (const name of FOLDERS) await mkdir(folder(name), { recursive: true, mode: 0o700 });
}
export async function readSettings() { try { return JSON.parse(await readFile(settingsFile(), "utf8")); } catch { return {}; } }
export async function saveSettings(changes) {
  await ensureUserDir();
  await writeFile(settingsFile(), `${JSON.stringify({ ...(await readSettings()), ...changes }, null, 2)}\n`, { mode: 0o600 });
}
export async function listSkills() { return (await readdir(folder("skills")).catch(() => [])).filter((n) => n.endsWith(".md")).map((n) => n.slice(0, -3)); }
export const readSkill = async (name) => (await readFile(join(folder("skills"), `${basename(name)}.md`), "utf8")).slice(0, 20_000);
export async function saveDownload(name, text) {
  await ensureUserDir();
  const file = join(folder("downloads"), basename(name));
  await writeFile(file, text, { flag: "wx", mode: 0o600 });
  return file;
}
