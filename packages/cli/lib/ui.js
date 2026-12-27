// Terminal look and feel: the RawaQ AI mark, colours, a spinner and a small streaming Markdown renderer.
// Colours are disabled automatically for pipes, NO_COLOR and dumb terminals.
const STOPS = [[240, 214, 60], [95, 227, 176], [184, 168, 255]]; // the logo gradient

export const color = () => Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && process.env.TERM !== "dumb";
const truecolor = () => /truecolor|24bit/i.test(process.env.COLORTERM ?? "") || process.platform === "win32" || process.env.TERM_PROGRAM === "iTerm.app";
const sgr = (code, text) => (color() ? `\x1b[${code}m${text}\x1b[0m` : text);
const rgb = (r, g, b) => (truecolor() ? `38;2;${r};${g};${b}` : `38;5;${16 + 36 * Math.round((r / 255) * 5) + 6 * Math.round((g / 255) * 5) + Math.round((b / 255) * 5)}`);

export const c = {
  dim: (t) => sgr("2", t), bold: (t) => sgr("1", t), red: (t) => sgr("31", t), green: (t) => sgr("32", t),
  yellow: (t) => sgr("33", t), cyan: (t) => sgr("36", t), accent: (t) => sgr(rgb(...STOPS[1]), t)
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

// The logo: the same cell grid as the SVG logo used by the website, console and desktop app.
// A cell is half a character high; "#" is the face, and a one-cell shadow below-right gives it depth.
const LOGO = [
  "..#####.....#####..........................####........####..##",
  ".##...##....##..##........................##..##......##..##.##",
  "##.....##...##..##..####..##....##..####..##..##......##..##.##",
  "##..#..##...#####......##.##....##.....##.##..##......######.##",
  "##.....##...##.#....#####.##.##.##..#####.##.###......##..##.##",
  "##..##.##...##..#..##..##.##.##.##.##..##.##..##......##..##.##",
  ".##..###....##..##..#####..##..##...#####..####.......##..##.##",
  "..####.##.....................................###.............."
];
const MARK_CELLS = 9; // the first columns of LOGO are the symbol alone

function drawLogo(width) {
  const grid = LOGO.map((r) => r.slice(0, width));
  const depth = color(); // without colour a shadow would merge with the letters
  const rows = grid.length + 1 + ((grid.length + 1) % 2);
  const cell = (x, y) => {
    if (grid[y]?.[x] === "#") return rgb(...at(x / (LOGO[0].length - 1)));
    if (depth && grid[y - 1]?.[x - 1] === "#") return rgb(...at((x - 1) / (LOGO[0].length - 1)).map((v) => Math.round(v * 0.38)));
    return null;
  };
  const lines = [];
  for (let y = 0; y < rows; y += 2) {
    let line = "  ";
    for (let x = 0; x <= width; x += 1) {
      const top = cell(x, y), bottom = cell(x, y + 1);
      const ch = top && bottom ? "▀" : top ? "▀" : bottom ? "▄" : " ";
      if (!color()) line += top && bottom ? "█" : ch;
      else if (top && bottom) line += `\x1b[${top};${bottom.replace(/^38/, "48")}m▀\x1b[0m`;
      else if (top || bottom) line += `\x1b[${top ?? bottom}m${ch}\x1b[0m`;
      else line += " ";
    }
    lines.push(line.trimEnd());
  }
  return lines.join("\n");
}

// The full logo where the window is wide enough, the symbol alone otherwise; details go underneath.
const OWNER = "Mr. Joe";
const SIGNATURE = "𝓜𝓻. 𝓙𝓸𝓮";
const SWASH = "~~~~~~~~~~~~~~";
const LICENSE_TEXT = `Apache-2.0. Copyright 2027 ${SIGNATURE}. Linked projects keep their own licenses. Product names and logos belong to their owners and do not imply endorsement.`;

function wrap(text, width) {
  const out = []; let line = "";
  for (const word of text.split(" ")) { if ((line + " " + word).trim().length > width) { out.push(line); line = word; } else line = (line + " " + word).trim(); }
  if (line) out.push(line);
  return out;
}

// Ownership notice shown with the logo: name, version, owner and licence, same wording as the website footer.
export function legal({ version }) {
  const inner = Math.min(Math.max((process.stdout.columns ?? 80) - 8, 30), 90);
  const len = (t) => [...t].length;
  const pad = (t, st = (x) => x) => `│ ${st(t)}${" ".repeat(Math.max(inner - len(t), 0))} │`;
  const off = Math.max(inner - 17, 0);
  const rows = [
    pad(`RawaQ AI v${version}`, c.bold),
    pad("© 2027 RawaQ AI Platform. All rights reserved."),
    pad(" ".repeat(Math.min(off, 29)) + `by.  ${SIGNATURE}`, c.bold),
    pad(" ".repeat(Math.min(off, 29)) + SWASH, c.dim),
    ...wrap(LICENSE_TEXT, inner).map((l) => pad(l, c.dim)),
  ];
  const bar = "─".repeat(inner + 2);
  return [`╭${bar}╮`, ...rows, `╰${bar}╯`].map((l) => `  ${l}`).join("\n");
}

// The full logo where the window is wide enough, the symbol alone otherwise; details go underneath.
export function banner({ version, lines = [] }) {
  const full = (process.stdout.columns ?? 80) >= LOGO[0].length + 4;
  const extra = lines.slice(0, 2).map((l) => `  ${l}`).join("\n");
  return `\n${drawLogo(full ? LOGO[0].length : MARK_CELLS)}\n${legal({ version })}${extra ? `\n\n${extra}` : ""}\n\n`;
}

export function spinner(label) {
  if (!color()) return { stop() {} };
  const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  let i = 0;
  const timer = setInterval(() => process.stdout.write(`\r${c.accent(frames[i++ % frames.length])} ${c.dim(label)}`), 90);
  return { stop() { clearInterval(timer); process.stdout.write("\r\x1b[2K"); } };
}

const inline = (s) => (color() ? s.replace(/`([^`]+)`/g, (_m, x) => c.cyan(x)).replace(/\*\*([^*]+)\*\*/g, (_m, x) => c.bold(x)) : s);

// Renders Markdown line by line as text streams in; plain mode writes text unchanged.
export class MarkdownStream {
  constructor(write, plain = false) { this.write = write; this.plain = plain || !color(); this.buffer = ""; this.fence = false; }
  push(text) {
    if (this.plain) { this.write(text); return; }
    this.buffer += text;
    let i;
    while ((i = this.buffer.indexOf("\n")) >= 0) { this.line(this.buffer.slice(0, i)); this.buffer = this.buffer.slice(i + 1); }
  }
  end() {
    if (this.plain) { return; }
    if (this.buffer) { this.line(this.buffer); this.buffer = ""; }
  }
  line(raw) {
    if (/^\s*```/.test(raw)) {
      this.fence = !this.fence;
      this.write(`${c.dim(this.fence ? `  ┌─ ${raw.trim().slice(3) || "code"}` : "  └─")}\n`);
      return;
    }
    if (this.fence) { this.write(`${c.dim("  │ ")}${raw}\n`); return; }
    const heading = raw.match(/^(#{1,6})\s+(.*)$/);
    if (heading) { this.write(`${c.bold(c.accent(heading[2]))}\n`); return; }
    const bullet = raw.match(/^(\s*)[-*]\s+(.*)$/);
    if (bullet) { this.write(`${bullet[1]}${c.accent("•")} ${inline(bullet[2])}\n`); return; }
    this.write(`${inline(raw)}\n`);
  }
}
