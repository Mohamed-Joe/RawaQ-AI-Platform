import { T } from "./i18n.js";
// Terminal look and feel: the RawaQ AI Platform mark, colours, a spinner and a small streaming Markdown renderer.
// Colours are disabled automatically for pipes, NO_COLOR and dumb terminals.
const STOPS = [[255, 255, 255], [200, 240, 225], [95, 227, 176], [108, 196, 240], [184, 168, 255], [242, 166, 224]]; // the logo gradient

export const color = () => Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && process.env.TERM !== "dumb";
const truecolor = () => /truecolor|24bit/i.test(process.env.COLORTERM ?? "") || process.platform === "win32" || process.env.TERM_PROGRAM === "iTerm.app";
const sgr = (code, text) => (color() ? `\x1b[${code}m${text}\x1b[0m` : text);
const rgb = (r, g, b) => (truecolor() ? `38;2;${r};${g};${b}` : `38;5;${16 + 36 * Math.round((r / 255) * 5) + 6 * Math.round((g / 255) * 5) + Math.round((b / 255) * 5)}`);

export const c = {
  dim: (t) => sgr("2", t), bold: (t) => sgr("1", t), red: (t) => sgr("31", t), green: (t) => sgr("32", t),
  yellow: (t) => sgr("97", t), cyan: (t) => sgr("36", t), accent: (t) => sgr(rgb(125, 211, 252), t), violet: (t) => sgr(rgb(156, 132, 255), t)
};

function at(t) {
  const scaled = Math.min(Math.max(t, 0), 1) * (STOPS.length - 1);
  const i = Math.min(Math.floor(scaled), STOPS.length - 2);
  const f = scaled - i;
  return STOPS[i].map((v, k) => Math.round(v + (STOPS[i + 1][k] - v) * f));
}

export function gradient(text) {
  if (!color()) return text;
  const chars = [...text];
  return chars.map((ch, i) => (ch === " " ? ch : `\x1b[${rgb(...at(chars.length < 2 ? 0 : i / (chars.length - 1)))}m${ch}`)).join("") + "\x1b[0m";
}

// The logo mark: the gradient ring with its sparkle, computed on a 12 x 12 grid (6 terminal rows).
const SIZE = 12;
function pixel(x, y) {
  const dx = x - (SIZE - 1) / 2, dy = y - (SIZE - 1) / 2, d = Math.hypot(dx, dy);
  if (Math.abs(dx) * Math.abs(dy) <= 0.8 && d <= 3.2) return [255, 255, 255];
  return d >= 3.9 && d <= 6 ? at((x + y) / (2 * (SIZE - 1))) : null;
}
function drawMark() {
  const lines = [];
  for (let y = 0; y < SIZE; y += 2) {
    let line = "";
    for (let x = 0; x < SIZE; x += 1) {
      const top = pixel(x, y), bottom = pixel(x, y + 1);
      if (!color()) line += top && bottom ? "█" : top ? "▀" : bottom ? "▄" : " ";
      else if (top && bottom) line += `\x1b[${rgb(...top)};${rgb(...bottom).replace(/^38/, "48")}m▀\x1b[0m`;
      else if (top) line += `\x1b[${rgb(...top)}m▀\x1b[0m`;
      else if (bottom) line += `\x1b[${rgb(...bottom)}m▄\x1b[0m`;
      else line += " ";
    }
    lines.push(line);
  }
  return lines;
}

// ---- layout: every block of the session is measured in screen cells, so borders always line up
export const columns = () => Math.max(process.stdout.columns ?? 80, 30);
/** Width of the framed blocks: the real terminal width less a one-cell margin. */
export const frameWidth = () => columns() - 1;
const cell = (ch) => (/[\p{M}\u200b-\u200f]/u.test(ch) ? 0 : /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60]|\p{Extended_Pictographic}/u.test(ch) ? 2 : 1);
const ANSI = /\x1b\[[0-9;]*m/g;
export const visible = (s) => [...String(s).replace(ANSI, "")].reduce((n, ch) => n + cell(ch), 0);
/** Shortens styled text to `max` cells, keeping its colour codes intact. */
export function fit(text, max) {
  if (visible(text) <= max) return String(text);
  let shown = "", used = 0;
  for (const part of String(text).split(/(\x1b\[[0-9;]*m)/)) {
    if (part.startsWith("\x1b[")) { shown += part; continue; }
    for (const ch of part) { if (used + cell(ch) > max - 1) return `${shown}…${color() ? "\x1b[0m" : ""}`; shown += ch; used += cell(ch); }
  }
  return shown;
}
export const pad = (text, width) => { const t = fit(text, width); return t + " ".repeat(Math.max(width - visible(t), 0)); };
/** Word wrap that counts cells, not characters; a word longer than the line is split. */
export function wrap(text, width) {
  const lines = []; let line = null; // null = nothing yet, so leading spaces survive
  for (let word of String(text).split(" ")) {
    if (line !== null && visible(line) + 1 + visible(word) > width) { lines.push(line); line = null; }
    while (visible(word) > width && !word.includes("\x1b")) {
      let head = "", used = 0;
      for (const ch of word) { if (used + cell(ch) > width) break; head += ch; used += cell(ch); }
      lines.push(head); word = word.slice(head.length);
    }
    line = line === null ? word : `${line} ${word}`;
  }
  lines.push(line ?? "");
  return lines;
}

/** A rounded box with an optional title in its top border. Long rows wrap inside it. */
export function panel(rows, { title = "", width = frameWidth(), paint = c.accent } = {}) {
  const inner = width - 4;
  const head = title ? ` ${fit(title, inner - 2)} ` : "";
  const top = `${paint("╭─")}${head ? c.bold(head) : ""}${paint(`${"─".repeat(Math.max(width - 3 - visible(head), 0))}╮`)}`;
  const body = rows.flatMap((row) => (row === null ? [`${paint("├")}${paint("─".repeat(width - 2))}${paint("┤")}`] : wrap(row, inner).map((l) => `${paint("│")} ${pad(l, inner)} ${paint("│")}`)));
  return [top, ...body, paint(`╰${"─".repeat(width - 2)}╯`)].join("\n");
}

/** Aligned columns: rows of cells, the last column wraps under itself. */
export function table(rows, { indent = 2, gap = 3, width = frameWidth() } = {}) {
  if (!rows.length) return "";
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => visible(r[i] ?? ""))));
  const fixed = widths.slice(0, -1).reduce((n, w) => n + w + gap, indent);
  const last = Math.max(width - fixed, 16);
  return rows.map((row) => {
    const lead = " ".repeat(indent) + row.slice(0, -1).map((v, i) => pad(v ?? "", widths[i]) + " ".repeat(gap)).join("");
    return wrap(row.at(-1) ?? "", last).map((l, i) => (i ? " ".repeat(fixed) : lead) + l).join("\n");
  }).join("\n");
}

/** A heading with a rule to the right of it. */
export const section = (title) => `\n${c.bold(gradient(title))} ${c.dim("─".repeat(Math.max(frameWidth() - visible(title) - 1, 0)))}`;
export const notice = (text, kind = "info") => {
  const mark = { ok: c.green("✓"), warn: c.bold("!"), error: c.red("✗"), info: c.accent("•") }[kind];
  return wrap(text, frameWidth() - 2).map((l, i) => `${i ? " " : mark} ${kind === "error" ? c.red(l) : l}`).join("\n");
};

// The welcome screen: identity and session on the left, how to start on the right (stacked when narrow).
export function banner({ version, lines = [], tips = [] }) {
  const width = frameWidth(), inner = width - 4;
  const title = T("RawaQ AI Platform v{0}", version);
  const mark = columns() >= 60 ? drawMark() : [];
  const identity = [c.bold(gradient(T("RawaQ AI Platform"))), c.dim(T("Free models · on your computer")), "", ...lines];
  const height = Math.max(mark.length, identity.length), top = Math.max(Math.floor((height - identity.length) / 2), 0);
  const left = Array.from({ length: height }, (_, i) => `${mark.length ? `${mark[i] ?? " ".repeat(SIZE)}   ` : ""}${identity[i - top] ?? ""}`);
  const leftWidth = Math.max(...left.map(visible));
  let rows;
  if (tips.length && inner - leftWidth - 3 >= 34) {
    const right = inner - leftWidth - 3;
    const side = tips.flatMap((t) => wrap(t, right));
    rows = Array.from({ length: Math.max(left.length, side.length) }, (_, i) => `${pad(left[i] ?? "", leftWidth)} ${c.dim("│")} ${side[i] ?? ""}`);
  } else rows = tips.length ? [...left, null, ...tips] : left;
  return `\n${panel(rows, { title, width: tips.length ? width : Math.min(width, leftWidth + 4 > title.length + 6 ? leftWidth + 4 : title.length + 6) })}\n`;
}

/** The sent message, marked by an accent bar, in place of the input box. */
export const bubble = (text) => `\n${String(text).split("\n").flatMap((line) => wrap(line, frameWidth() - 3)).map((line) => `${c.accent("▌")} ${c.bold(line)}`).join("\n")}`;

export function spinner(label) {
  if (!color()) return { stop() {} };
  const frames = ["·", "✢", "✳", "✶", "✻", "✽", "✻", "✶", "✳", "✢"];
  let i = 0; const started = Date.now();
  const timer = setInterval(() => process.stdout.write(`\r\x1b[2K${fit(`${c.accent(frames[i++ % frames.length])} ${c.bold(`${label}…`)} ${c.dim(T("({0}s · esc to interrupt)", Math.round((Date.now() - started) / 1000)))}`, columns() - 1)}`), 120);
  return { stop() { clearInterval(timer); process.stdout.write("\r\x1b[2K"); } };
}

const inline = (s) => (color() ? s.replace(/`([^`]+)`/g, (_m, x) => c.cyan(x)).replace(/\*\*([^*]+)\*\*/g, (_m, x) => c.bold(x)) : s);

// Renders Markdown line by line as text streams in; plain mode writes text unchanged.
// The reply hangs under a bullet: the first line carries it, the rest are indented to match.
export class MarkdownStream {
  constructor(write, plain = false) { this.write = write; this.plain = plain || !color(); this.buffer = ""; this.fence = false; this.rows = []; this.started = false; }
  push(text) {
    if (this.plain) { this.write(text); return; }
    this.buffer += text;
    let i;
    while ((i = this.buffer.indexOf("\n")) >= 0) { this.line(this.buffer.slice(0, i)); this.buffer = this.buffer.slice(i + 1); }
  }
  end() {
    if (this.plain) { return; }
    if (this.buffer) { this.line(this.buffer); this.buffer = ""; }
    this.flushTable();
  }
  emit(text) {
    if (!this.started && !text) return;
    this.write(`${this.started ? "  " : `\n${c.accent("●")} `}${text}\n`);
    this.started = true;
  }
  /** Wrapped to the window; continuation lines keep the hanging indent. */
  flow(text, lead = "", hang = lead) {
    wrap(text, frameWidth() - 2 - visible(lead)).forEach((l, i) => this.emit(`${i ? hang : lead}${l}`));
  }
  flushTable() {
    if (!this.rows.length) return;
    const rows = this.rows.splice(0).map((r) => r.trim().replace(/^\||\|$/g, "").split("|").map((v) => v.trim())).filter((r) => !r.every((v) => /^:?-{2,}:?$/.test(v)));
    const count = Math.max(...rows.map((r) => r.length));
    const full = rows.map((r, i) => Array.from({ length: count }, (_, k) => (i ? inline(r[k] ?? "") : c.bold(r[k] ?? ""))));
    table(full, { indent: 0, width: frameWidth() - 2 }).split("\n").forEach((l) => this.emit(l));
  }
  line(raw) {
    if (/^\s*```/.test(raw)) {
      this.flushTable();
      this.fence = !this.fence;
      const lang = this.fence ? ` ${raw.trim().slice(3) || "code"} ` : "";
      const rule = "─".repeat(Math.max(frameWidth() - 4 - lang.length, 0));
      this.emit(c.dim(this.fence ? `╭─${lang}${rule}` : `╰─${rule}`));
      return;
    }
    if (this.fence) { this.emit(`${c.dim("│ ")}${raw}`); return; }
    if (/^\s*\|.*\|\s*$/.test(raw)) { this.rows.push(raw); return; }
    this.flushTable();
    const heading = raw.match(/^(#{1,6})\s+(.*)$/);
    if (heading) { this.flow(c.bold(gradient(heading[2]))); return; }
    const bullet = raw.match(/^(\s*)([-*]|\d+\.)\s+(.*)$/);
    if (bullet) { const dot = /\d/.test(bullet[2]) ? bullet[2] : "•"; this.flow(inline(bullet[3]), `${bullet[1]}${c.accent(dot)} `, `${bullet[1]}${" ".repeat(dot.length + 1)}`); return; }
    this.flow(inline(raw));
  }
}

// A framed list of "command  what it does" rows, shown after the package is installed.
export function steps(title, rows) {
  const wide = Math.max(...rows.map(([cmd]) => cmd.length));
  const body = rows.map(([cmd, text]) => [`${cmd.padEnd(wide)}   ${text}`, `${c.accent(cmd.padEnd(wide))}   ${c.dim(text)}`]);
  const width = Math.max(title.length, ...body.map(([plain]) => plain.length)) + 4;
  const row = (plain, shown) => `  │  ${shown}${" ".repeat(width - plain.length - 2)}│`;
  return [`  ╭${"─".repeat(width)}╮`, row(title, c.bold(title)), row("", ""), ...body.map(([p, s]) => row(p, s)), `  ╰${"─".repeat(width)}╯`, `  ${gradient(T("© 2026 RawaQ AI Platform by Mr. Joe"))}`, ""].join("\n") + "\n";
}
