// Installing skills and plugins from files.
import { apiRequest, showToast } from "./core.js";

const read = (file) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = reject; r.readAsText(file); });
const slug = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

// A SKILL.md has optional front matter (name, description) and then the instructions. The user picks the actions it may use.
export async function importSkillFile(file, navigate) {
  if (!file) return;
  try {
    const text = await read(file);
    const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
    const front = match ? match[1] : "", body = (match ? match[2] : text).trim();
    const pick = (k) => (front.match(new RegExp(`^${k}:\\s*(.+)$`, "m")) || [])[1]?.trim().replace(/^["']|["']$/g, "") || "";
    const name = pick("name") || file.name.replace(/\.md$/i, "");
    const draft = { name, key: slug(pick("name") || file.name.replace(/\.md$/i, "")), description: pick("description").slice(0, 1000), instructions: body.slice(0, 8000) };
    if (body.length < 10) { showToast("The file has no instructions"); return; }
    sessionStorage.setItem("rawaq-skill-draft", JSON.stringify(draft));
    showToast("Skill file read. Choose its actions and create it.");
    navigate("/agents");
  } catch (error) { showToast(error.message); }
}

export async function importPluginFile(file) {
  if (!file) return;
  try {
    const manifest = JSON.parse(await read(file));
    await apiRequest("/api/v1/catalog/plugins", { method: "POST", body: manifest });
    showToast("Plugin installed, turned off. Enable it in Agents.");
  } catch (error) { showToast(error instanceof SyntaxError ? "The file is not valid JSON" : error.message); }
}
