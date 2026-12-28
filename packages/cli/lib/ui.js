// Terminal look and feel: the RawaQ AI Platform mark, colours, a spinner and a small streaming Markdown renderer.
// Colours are disabled automatically for pipes, NO_COLOR and dumb terminals.
const STOPS = [[240, 214, 60], [155, 227, 90], [95, 227, 176], [108, 196, 240], [184, 168, 255], [242, 166, 224]]; // the logo gradient

export const color = () => Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && process.env.TERM !== "dumb";
const truecolor = () => /truecolor|24bit/i.test(process.env.COLORTERM ?? "") || process.platform === "win32" || process.env.TERM_PROGRAM === "iTerm.app";
const sgr = (code, text) => (color() ? `\x1b[${code}m${text}\x1b[0m` : text);
const rgb = (r, g, b) => (truecolor() ? `38;2;${r};${g};${b}` : `38;5;${16 + 36 * Math.round((r / 255) * 5) + 6 * Math.round((g / 255) * 5) + Math.round((b / 255) * 5)}`);

export const c = {
  dim: (t) => sgr("2", t), bold: (t) => sgr("1", t), red: (t) => sgr("31", t), green: (t) => sgr("32", t),
  yellow: (t) => sgr("33", t), cyan: (t) => sgr("36", t), accent: (t) => sgr(rgb(245, 181, 10), t), violet: (t) => sgr(rgb(156, 132, 255), t)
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

// The logo: the RawaQ AI Platform mark, downsampled from the official artwork to half-block cells (two pixels per character).
const MARK = [
  "..............................a5da549ae05b97e3738fe5877be39169e09f5fdcb0..................fdfdfd......",
  "........................b1de53b5e777a9e88596e68a87e59685e7ac83e8bf76e1c463d5c8......fdfdfdfefefe......",
  "..................b8de54bce87f9ae46689e3727ce2846ddc9263e0a760deb874dccc83dadb6acbe0..................",
  "............b7dc4ebee77a9ce3608ce16c7cd674..................5ccdb564d0cd77d2e180ceee77bef0............",
  "............b5e15eabe67290e2697dd16b....................................69c5e492cef486baf592b1f2......",
  "......acdc52b5e77894e36683da70..........................................6bb5e192c6f59bb9f8a3adf8......",
  "......a1df56ace88089e37279d678................................................97bcf7aeb9fbb1a8fa......",
  "......96e05ea4e88a80e3806fd484................................................a6bafab8b3fdbfa6f8......",
  "......8bdf6b96e78e7fe49567da96........................6ac4e781c7f285b9f38fa3e4bbbdfcbfa9fbcca7f3......",
  "............7be38a8de9b161dfab........................70c1ee8fc3f5a1bcf29ea5ecc8bafccba7f4d8a7ee......",
  "............6fe19676e6b279e3c361d4c2........................86abe7a0aceccdc5fdc8a9f7d8a7ed............",
  "..................60e0b475dec986dcd96ecddd67bee274b4e687afeca4b6f5c2befdcbb4fadbb6f2e6a6e6............",
  "........................64d4cc69cfda83d0ec90cdf49ec8f7aec2fab5b5fcbda8fbcfa7f2e4b0ebf1aae2efa4dd......",
  "..............................68c8e170c2ef81bcf494b5f7a6aefbb9a8fcc8a6f4daa7ededa6e2f2a6e0efa4dd......",
  "..........................................87b3ef9db0f8aca7f7........................eca2db............",
  "......................................................................................................"
];

function drawMark() {
  const px = (x, y) => { const h = MARK[y]?.slice(x * 6, x * 6 + 6); return !h || h === "......" ? null : [0, 2, 4].map((k) => parseInt(h.slice(k, k + 2), 16)); };
  const lines = [];
  for (let y = 0; y < MARK.length; y += 2) {
    let line = "";
    for (let x = 0; x < MARK[0].length / 6; x += 1) {
      const top = px(x, y), bottom = px(x, y + 1);
      if (!color()) { line += top && bottom ? "█" : top ? "▀" : bottom ? "▄" : " "; continue; }
      if (top && bottom) line += `\x1b[${rgb(...top)};${rgb(...bottom).replace(/^38/, "48")}m▀\x1b[0m`;
      else if (top) line += `\x1b[${rgb(...top)}m▀\x1b[0m`;
      else if (bottom) line += `\x1b[${rgb(...bottom)}m▄\x1b[0m`;
      else line += " ";
    }
    lines.push(line);
  }
  return lines;
}

// Mark on the left, name and status on the right. Narrow windows get the text only.
export function banner({ version, lines = [] }) {
  const text = [`${c.bold("RawaQ AI")} ${c.bold(c.violet("Platform"))}`, c.dim(`v${version}`), "", ...lines];
  if ((process.stdout.columns ?? 80) < 60) return `\n  ${text.join("\n  ")}\n\n`;
  const mark = drawMark();
  const top = Math.max(Math.floor((mark.length - text.length) / 2), 0);
  return `\n${mark.map((m, i) => `  ${m}   ${text[i - top] ?? ""}`).join("\n")}\n\n`;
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
    if (heading) { const w = heading[2].split(" "); const last = w.pop(); this.write(`${c.bold(w.length ? `${w.join(" ")} ${c.violet(last)}` : c.violet(last))}\n`); return; }
    const bullet = raw.match(/^(\s*)[-*]\s+(.*)$/);
    if (bullet) { this.write(`${bullet[1]}${c.accent("•")} ${inline(bullet[2])}\n`); return; }
    this.write(`${inline(raw)}\n`);
  }
}
