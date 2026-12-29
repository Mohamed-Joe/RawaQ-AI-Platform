// A quick, read-only look at any project: what it is made of, how it starts and whether it looks neglected.
// Only names, sizes, dates and the public fields of manifests are read. Secrets and .env files are never opened.
import { readFile, readdir, stat } from "node:fs/promises";
import { basename, extname, join, relative } from "node:path";

const SKIP = new Set(["node_modules", ".git", "dist", "build", "out", "vendor", "target", ".venv", "venv", "__pycache__", ".next", ".cache", "coverage", "Pods", ".gradle"]);
const LANGUAGES = { ".js": "JavaScript", ".mjs": "JavaScript", ".cjs": "JavaScript", ".jsx": "JavaScript", ".ts": "TypeScript", ".tsx": "TypeScript", ".py": "Python", ".java": "Java", ".kt": "Kotlin", ".swift": "Swift", ".go": "Go", ".rs": "Rust", ".c": "C", ".h": "C", ".cpp": "C++", ".cs": "C#", ".php": "PHP", ".rb": "Ruby", ".dart": "Dart", ".scala": "Scala", ".sql": "SQL", ".sh": "Shell", ".ps1": "PowerShell", ".html": "HTML", ".css": "CSS", ".scss": "CSS", ".vue": "Vue", ".svelte": "Svelte", ".r": "R", ".lua": "Lua", ".pl": "Perl", ".ex": "Elixir", ".sol": "Solidity" };
const MANIFESTS = ["package.json", "pyproject.toml", "requirements.txt", "setup.py", "Pipfile", "pom.xml", "build.gradle", "build.gradle.kts", "Cargo.toml", "go.mod", "composer.json", "Gemfile", "pubspec.yaml", "CMakeLists.txt", "Makefile", "Dockerfile", "docker-compose.yml", "compose.yaml"];
const LOCKS = { "package-lock.json": "npm", "pnpm-lock.yaml": "pnpm", "yarn.lock": "yarn", "bun.lockb": "bun", "poetry.lock": "poetry", "uv.lock": "uv", "Pipfile.lock": "pipenv", "Cargo.lock": "cargo", "go.sum": "go", "composer.lock": "composer", "Gemfile.lock": "bundler", "pubspec.lock": "pub" };
const ENTRY = /^(main|index|app|server|cli|manage|program)\.(js|mjs|cjs|ts|tsx|py|go|rs|java|kt|php|rb|dart|cs)$/i;
const MAX_FILES = 5000;

export async function profileProject(root) {
  const info = await stat(root).catch(() => null);
  if (!info?.isDirectory()) throw new Error(`No folder at ${root}.`);
  const languages = new Map(), manifests = [], entries = [], managers = new Set(), top = [];
  let files = 0, newest = 0, readme = false, tests = false, ci = false, truncated = false;
  async function walk(dir, depth) {
    for (const item of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (files >= MAX_FILES) { truncated = true; return; }
      const path = join(dir, item.name), shown = relative(root, path);
      if (depth === 0 && !SKIP.has(item.name)) top.push(item.isDirectory() ? `${item.name}/` : item.name);
      if (item.isDirectory()) {
        if (/^(tests?|__tests__|spec)$/i.test(item.name)) tests = true;
        if (shown === ".github" || shown === ".circleci") ci = true;
        if (!SKIP.has(item.name) && depth < 6) await walk(path, depth + 1);
        continue;
      }
      if (!item.isFile()) continue;
      files += 1;
      const language = LANGUAGES[extname(item.name).toLowerCase()];
      if (language) languages.set(language, (languages.get(language) ?? 0) + 1);
      if (MANIFESTS.includes(item.name) && manifests.length < 30) manifests.push(shown);
      if (LOCKS[item.name]) managers.add(LOCKS[item.name]);
      if (ENTRY.test(item.name) && entries.length < 15) entries.push(shown);
      if (depth === 0 && /^readme/i.test(item.name)) readme = true;
      if (/\.(test|spec)\.|_test\./i.test(item.name)) tests = true;
      if (/^(\.gitlab-ci\.yml|Jenkinsfile|azure-pipelines\.yml)$/.test(item.name)) ci = true;
      const changed = (await stat(path).catch(() => null))?.mtimeMs ?? 0;
      if (changed > newest) newest = changed;
    }
  }
  await walk(root, 0);
  let scripts = [];
  try { scripts = Object.keys(JSON.parse(await readFile(join(root, "package.json"), "utf8")).scripts ?? {}).slice(0, 20); } catch { /* not a Node project */ }
  const idleDays = newest ? Math.floor((Date.now() - newest) / 86_400_000) : null;
  const gaps = [!readme && "no README", !tests && "no tests found", manifests.length && !managers.size && "no lock file", !ci && "no CI configuration", idleDays !== null && idleDays > 180 && `nothing changed for ${idleDays} days (looks abandoned)`].filter(Boolean);
  return { name: basename(root), files, truncated, languages: [...languages].sort((a, b) => b[1] - a[1]).slice(0, 8), manifests, managers: [...managers], entries, scripts, top: top.slice(0, 40), idleDays, gaps };
}

export function describeProject(p) {
  const line = (label, value) => (value ? `${label}: ${value}` : "");
  return [
    `Project "${p.name}": ${p.files}${p.truncated ? "+" : ""} files.`,
    line("Languages", p.languages.map(([n, c]) => `${n} (${c})`).join(", ")),
    line("Top level", p.top.join(", ")),
    line("Manifests", p.manifests.join(", ")),
    line("Package manager", p.managers.join(", ")),
    line("Likely entry points", p.entries.join(", ")),
    line("Scripts", p.scripts.join(", ")),
    line("Last change", p.idleDays === null ? "" : p.idleDays === 0 ? "today" : `${p.idleDays} days ago`),
    line("Needs attention", p.gaps.join("; ")),
  ].filter(Boolean).join("\n");
}
