// Agents you create by typing a name. They are kept on this computer and shared by the terminal and the desktop app.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { suggestAgent } from "./personas.js";
import { folder } from "./userdir.js";

const file = () => folder("agents.json");

export async function listLocalAgents() {
  try { const saved = JSON.parse(await readFile(file(), "utf8")); return Array.isArray(saved) ? saved.filter((a) => a?.key && a.name && a.instructions) : []; } catch { return []; }
}

/** Everything about the agent follows from its name. */
export function agentFromName(raw) {
  const name = String(raw).replace(/[\u0000-\u001f"<>]/g, " ").replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > 60) throw new Error("Give the agent a name of 2 to 60 characters.");
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  const key = `my-${slug.length >= 2 ? slug : createHash("sha1").update(name).digest("hex").slice(0, 8)}`;
  const role = suggestAgent(name);
  const instructions = [
    `You are "${name}", an agent the user created. Its name is its specialty: act as a senior specialist in it.`,
    role ? role.instructions : "Start from what the user asks, give a complete, usable result and say what you could not check.",
    "When work involves a project, first read its structure, manifests and entry points and follow the conventions already there, whatever the language or folder layout. For neglected projects, find out what still builds before changing anything.",
  ].join(" ");
  return { key, name, description: role ? `Your agent · works like: ${role.name}` : "Your agent", mode: "quality", words: null, instructions, source: "yours" };
}

export async function createLocalAgent(name) {
  const agent = agentFromName(name), saved = await listLocalAgents();
  if (saved.some((a) => a.key === agent.key)) throw new Error(`An agent called ${agent.name} already exists.`);
  if (saved.length >= 100) throw new Error("You already have 100 agents.");
  await mkdir(dirname(file()), { recursive: true, mode: 0o700 });
  await writeFile(file(), JSON.stringify([...saved, agent], null, 2), { mode: 0o600 });
  return agent;
}
