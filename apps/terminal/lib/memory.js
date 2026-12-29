// Conversation memory, one private file shared by the terminal and the desktop app.
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { dataDir } from "./core.js";

const file = () => join(dataDir(), "memory.json");
const CUE = /(remember|note that|my name is|call me|i prefer|i like|i work|افتكر|تذكر|خلي بالك|اسمي|[أا]نا (بحب|بفضل|بشتغل)|من دلوقتي|من الآن)/i;
const SECRET = /(sk-|gsk_|ghp_|api[ _-]?key|password|passwd|token|secret|باسورد|كلمة (السر|المرور))|[A-Za-z0-9_-]{32,}/i;

export async function loadMemory() {
  try { const data = JSON.parse(await readFile(file(), "utf8")); return { enabled: data.enabled !== false, items: Array.isArray(data.items) ? data.items : [] }; }
  catch { return { enabled: true, items: [] }; }
}
export async function saveMemory(memory) {
  await mkdir(dataDir(), { recursive: true, mode: 0o700 });
  await writeFile(file(), JSON.stringify(memory), { mode: 0o600 });
  if (process.platform !== "win32") await chmod(file(), 0o600);
}
/** Keeps a sentence the user states about themselves. Anything that looks like a secret is never kept. */
export async function remember(text, explicit = false) {
  const line = String(text).replace(/\s+/g, " ").trim();
  const memory = await loadMemory();
  if (!memory.enabled || !line || line.length > 300 || SECRET.test(line) || (!explicit && !CUE.test(line))) return false;
  if (memory.items.some((item) => item.text === line)) return false;
  memory.items = [...memory.items, { text: line, at: new Date().toISOString() }].slice(-50);
  await saveMemory(memory);
  return true;
}
