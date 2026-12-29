// Language switching for the whole console. English is the source text; every other language is a JSON file in src/locales
// ({ "English text": "translation" }, with {0}, {1} for values the page fills in). Pages are written in English and this module
// translates what is on screen: text, placeholders, titles and aria-labels, now and as the page changes. A text with no
// translation stays in English, so nothing breaks while a file is incomplete.
export const LANGUAGES = [
  ["en", "English", "ltr"], ["zh", "中文", "ltr"], ["hi", "हिन्दी", "ltr"], ["es", "Español", "ltr"], ["fr", "Français", "ltr"], ["ar", "العربية", "rtl"],
  ["bn", "বাংলা", "ltr"], ["pt", "Português", "ltr"], ["ru", "Русский", "ltr"], ["ur", "اردو", "rtl"], ["de", "Deutsch", "ltr"], ["ja", "日本語", "ltr"],
];
const KEY = "rawaq-lang", ATTRS = ["placeholder", "title", "aria-label", "alt"], SKIP = new Set(["SCRIPT", "STYLE", "CODE", "PRE", "TEXTAREA", "SVG", "NOSCRIPT"]);
const cache = new Map();
let lang = "en", exact = new Map(), patterns = [], observer = null, busy = false, queued = false;
const textState = new WeakMap(), attrState = new WeakMap();

export const currentLanguage = () => lang;

function compile(dict) {
  exact = new Map(); patterns = [];
  for (const [from, to] of Object.entries(dict)) {
    if (!to) continue;
    if (/\{\d+\}/.test(from)) {
      const parts = from.split(/\{\d+\}/), order = [...from.matchAll(/\{(\d+)\}/g)].map((m) => Number(m[1]));
      patterns.push({ re: new RegExp(`^${parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([\\s\\S]*?)")}$`), order, to });
    } else exact.set(from, to);
  }
  patterns.sort((a, b) => b.re.source.length - a.re.source.length);
}

export function translate(text) {
  if (lang === "en" || !text) return text;
  const lead = text.match(/^\s*/)[0], trail = text.match(/\s*$/)[0], core = text.trim().replace(/\s+/g, " ");
  if (!core) return text;
  const hit = exact.get(core);
  if (hit !== undefined) return lead + hit + trail;
  for (const p of patterns) {
    const m = core.match(p.re);
    if (m) return lead + p.to.replace(/\{(\d+)\}/g, (_, n) => { const at = p.order.indexOf(Number(n)); return at < 0 ? "" : m[at + 1] ?? ""; }) + trail;
  }
  return text;
}

function textNode(node) {
  const known = textState.get(node);
  if (known && node.data === known.shown) { const next = translate(known.orig); known.shown = next; if (node.data !== next) node.data = next; return; }
  const orig = node.data; // new text, or the page changed it
  const shown = translate(orig);
  textState.set(node, { orig, shown });
  if (shown !== orig) node.data = shown;
}
function attrs(el) {
  for (const name of ATTRS) {
    const value = el.getAttribute(name); if (value === null) continue;
    const all = attrState.get(el) ?? {}, known = all[name];
    const orig = known && value === known.shown ? known.orig : value;
    const shown = translate(orig);
    all[name] = { orig, shown }; attrState.set(el, all);
    if (shown !== value) el.setAttribute(name, shown);
  }
}
function walk(root) {
  if (!root) return;
  if (root.nodeType === 3) { if (!SKIP.has(root.parentElement?.tagName?.toUpperCase())) textNode(root); return; }
  if (root.nodeType !== 1 && root.nodeType !== 11) return;
  if (root.nodeType === 1) { if (SKIP.has(root.tagName.toUpperCase()) || root.closest?.("[data-no-i18n]")) return; attrs(root); }
  const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (n.nodeType === 3) { if (!SKIP.has(n.parentElement?.tagName?.toUpperCase()) && !n.parentElement?.closest("[data-no-i18n]")) textNode(n); }
    else if (SKIP.has(n.tagName.toUpperCase())) { /* children skipped by the check above */ } else attrs(n);
  }
}
function run(fn) { busy = true; try { fn(); } finally { busy = false; } }

function watch() {
  if (observer) return;
  observer = new MutationObserver((records) => {
    if (busy || lang === "en") return;
    const nodes = new Set();
    for (const r of records) { if (r.type === "attributes") nodes.add(r.target); else if (r.type === "characterData") nodes.add(r.target); else r.addedNodes.forEach((n) => nodes.add(n)); }
    if (queued) { nodes.forEach((n) => pending.add(n)); return; }
    queued = true; nodes.forEach((n) => pending.add(n));
    queueMicrotask(() => { queued = false; const list = [...pending]; pending.clear(); run(() => list.forEach((n) => n.isConnected && walk(n))); });
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
const pending = new Set();

async function load(code) {
  if (code === "en") return {};
  if (!cache.has(code)) {
    try { const r = await fetch(`/src/locales/${code}.json`); cache.set(code, r.ok ? await r.json() : {}); } catch { cache.set(code, {}); }
  }
  return cache.get(code);
}

export async function setLanguage(code, { save = true } = {}) {
  if (!LANGUAGES.some(([c]) => c === code)) code = "en";
  const dict = await load(code);
  lang = code; compile(dict);
  const dir = LANGUAGES.find(([c]) => c === code)[2];
  document.documentElement.lang = code; document.documentElement.dir = dir;
  if (save) { try { localStorage.setItem(KEY, code); } catch { /* storage may be unavailable */ } }
  watch();
  run(() => walk(document.body));
  document.dispatchEvent(new CustomEvent("rawaq-language", { detail: { code } }));
}

export async function initLanguage() {
  let saved = "en";
  try { saved = localStorage.getItem(KEY) || "en"; } catch { /* default */ }
  await setLanguage(saved, { save: false });
}
