// Terminal language engine. Standalone on purpose (no import of core.js): it is loaded by modules whose top-level constants already call T().
// English text is the key; locales/<code>.json maps it to the translation. Placeholders are {0} {1} ...
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// [code, native name, flag, direction] — same twelve languages as the web console and the desktop app.
export const LANGUAGES = [
  ["en", "English", "🇬🇧", "ltr"], ["zh", "中文", "🇨🇳", "ltr"], ["hi", "हिन्दी", "🇮🇳", "ltr"], ["es", "Español", "🇪🇸", "ltr"],
  ["fr", "Français", "🇫🇷", "ltr"], ["ar", "العربية", "🇪🇬", "rtl"], ["bn", "বাংলা", "🇧🇩", "ltr"], ["pt", "Português", "🇧🇷", "ltr"],
  ["ru", "Русский", "🇷🇺", "ltr"], ["ur", "اردو", "🇵🇰", "rtl"], ["de", "Deutsch", "🇩🇪", "ltr"], ["ja", "日本語", "🇯🇵", "ltr"],
];
const CODES = new Set(LANGUAGES.map(([c]) => c));
const here = dirname(fileURLToPath(import.meta.url));

function configFile() {
  let dir;
  if (process.env.RAWAQ_HOME) dir = resolve(process.env.RAWAQ_HOME);
  else if (process.platform === "win32") dir = join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "RawaQ");
  else if (process.platform === "darwin") dir = join(homedir(), "Library", "Application Support", "RawaQ");
  else dir = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "rawaq");
  return join(dir, "config.json");
}
const readConfig = () => { try { return JSON.parse(readFileSync(configFile(), "utf8")); } catch { return {}; } };
const fromLocale = (v) => { const m = String(v || "").toLowerCase().match(/^[a-z]{2}/); return m && CODES.has(m[0]) ? m[0] : null; };

// Order: RAWAQ_LANG, the saved choice, the system locale, English.
function detect() {
  return fromLocale(process.env.RAWAQ_LANG) || fromLocale(readConfig().lang)
    || fromLocale(process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || process.env.LANGUAGE) || "en";
}

let lang = null, dict = {};
function load(code) {
  if (code === "en") return {};
  try { return JSON.parse(readFileSync(join(here, "locales", `${code}.json`), "utf8")); } catch { return {}; }
}
function ensure() { if (!lang) { lang = detect(); dict = load(lang); } }

export const currentLanguage = () => { ensure(); return lang; };
export const languageInfo = (code = currentLanguage()) => LANGUAGES.find(([c]) => c === code) || LANGUAGES[0];
export const isRtl = () => languageInfo()[3] === "rtl";

const norm = (s) => s.replace(/\s+/g, " ").trim();
const fill = (s, vals) => s.replace(/\{(\d+)\}/g, (m, n) => (vals[Number(n)] === undefined ? m : String(vals[Number(n)])));

/** Translate an English message; unknown text is returned unchanged. */
export function T(text, ...vals) {
  ensure();
  const t = dict[norm(text)];
  return fill(t || text, vals);
}

/** Translate the descriptions in the help text line by line; command names and flags stay as written. */
export function translateHelp(text) {
  ensure();
  if (lang === "en") return text;
  return text.split("\n").map((line) => {
    if (!line.trim()) return line;
    const m = line.match(/^(\s*)(\S.*?)(\s{2,})(\S.*)$/);
    if (m && dict[norm(m[4])]) return `${m[1]}${m[2]}${m[3]}${dict[norm(m[4])]}`;
    const t = line.trim(), num = t.match(/^(\d+\.\s+)(.*)$/);
    if (num && dict[norm(num[2])]) return line.replace(num[2], dict[norm(num[2])]);
    const whole = dict[norm(t)];
    return whole ? line.replace(t, whole) : line;
  }).join("\n");
}

/** Save the language for every later run and switch now. Returns false for an unknown code. */
export function setLanguage(code) {
  code = fromLocale(code);
  if (!code) return false;
  const file = configFile();
  try { mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); writeFileSync(file, `${JSON.stringify({ ...readConfig(), lang: code }, null, 2)}\n`, { mode: 0o600 }); } catch { /* the choice still applies to this run */ }
  lang = code; dict = load(code);
  return true;
}
