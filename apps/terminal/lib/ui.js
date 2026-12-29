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

// The logo: the same mark the desktop app shows, 18 by 18 pixels taken from its artwork ("------" is transparent).
const PIXELS = [
  "------------5f626855585f53565d53565c53565c52555c52565c52555c51555c51545b51545b51545b51545b53565d------------",
  "------52545b4b4d54494c534a4c534a4e534b51544c55574c575a4c555b4b525a4a4e564a4d544b4e544c4f564b4d544b4e54------",
  "4f525741434a4042494143494448494c564c5d76526b95606da56f629e795482764c6066474b5562656c82848954565c41434a40444a",
  "3c4046363940373a3f3d4040535c438db053a3d9729ae2818be49081e3a578ddb462c1af587c85999aa0d6d6d8707277383b42363940",
  "33353b2d30363235364c523a9ab854aee37193e06d78d17264c27d5ac69565d5b77ad9d06ec7d57490a57e7e8543454b2d30372d2f37",
  "26282e21242831332c7d9243b2e16d93df6263a4542f5137263f392944453d707064c2cb82cfe970adda484c5f292a3223252b21252b",
  "2124291e20233e432aa6d2589fe36b72b8592a3e291e26271d23281e232b272a364363787dbfe891bcf360648927262f1b1e241d1e25",
  "1f21261f2021556532a2df6791e37447733f1f2823191c20181b201b1d21212328373b4b769fd2aabef78480b92b27331a1c221b1d22",
  "1c1e221d1f1e566f3697e17286e383385e3a1c232117191d1c1e1e2d36333d51574147528196cdb8b9fa9785c42c273218191f181a20",
  "191b1f1a1b1b465c3288df7c7ee39642825b1d272416191c24241e5a91a27bb8e47998c79fa5e1c0aff99076a927222d15171c17181e",
  "17191b1617192c352371c97b7fe6ab58c49c2a4d451b2526282a286193b091baeda0aee9bfb5f7c7a4ee6750701e1c2413151a15171c",
  "1417191214171c211a41724d67ddad7edec95dbbb83a6a75364a5753657a8ca0dcc0bcfacdb2f5c597d64b394d1b192011131714161b",
  "121418101215131516202f2445937a67cfc678cfdd7cc6e785b7e49bb4edb3b4f8c3abf6d8aeede6a8e093688c201c2410121613151a",
  "1013160e10140e1013111516192621376d6d61b4d276baec8cb3f1a2abf6b4a2f2a687c3c891c8eca2dcab77a0201c240f1115121317",
  "1011130d0e120d0e120d0f130e1214121b1c1d3238344e624958794f4f733d375026212d3d2f406e4e693829381413180d0f13121417",
  "0d10120c0d110c0d100c0d100c0d100b0d110c10130f131811141a1213190f10160f0f14101015131217100f140c0d110d0e1116161a",
  "------0a0d0f0a0b0f0a0b0e0a0b0e0a0b0e0a0b0e0a0c0f0a0c0f0b0c0f0b0c0f0b0c0f0b0c0f0b0c0f0b0c0f0d0e11101015------",
  "------------090d0e080a0e090b0d090b0d090b0e080a0e0a0b0e0a0c0f0b0c100c0d110d0e120e0f131010140f0e14------------"
];

function drawMark(step = 1) {
  const size = Math.floor(PIXELS.length / step);
  const px = (x, y) => { const hex = y < size ? PIXELS[y * step].slice(x * step * 6, x * step * 6 + 6) : "------"; return hex === "------" ? null : [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)); };
  const lines = [];
  for (let y = 0; y < size; y += 2) {
    let line = "";
    for (let x = 0; x < size; x += 1) {
      const top = px(x, y), bottom = px(x, y + 1);
      if (!color()) { // without colour only the bright ring and sparkle are drawn
        const lit = (p) => p && p[0] + p[1] + p[2] > 250;
        line += lit(top) && lit(bottom) ? "█" : lit(top) ? "▀" : lit(bottom) ? "▄" : " "; continue;
      }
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
  const text = [`${c.bold(gradient("RawaQ AI"))} ©`, c.dim(`Platform · v${version}`), "", ...lines];
  if ((process.stdout.columns ?? 80) < 60) return `\n  ${text.join("\n  ")}\n\n`;
  const mark = drawMark();
  const top = Math.max(Math.floor((mark.length - text.length) / 2), 0);
  return `\n${mark.map((m, i) => `  ${m}   ${text[i - top] ?? ""}`).join("\n")}\n\n`;
}

// The mark stays centred at the top while the conversation scrolls under it (a terminal scroll region).
let pinned = false;
function header() {
  const columns = process.stdout.columns ?? 80;
  const step = (process.stdout.rows ?? 24) >= 34 ? 1 : 2;
  const centre = (text, width) => `${" ".repeat(Math.max(Math.floor((columns - width) / 2), 0))}${text}`;
  const title = "RawaQ AI Platform";
  return [...drawMark(step).map((line) => centre(line, Math.floor(PIXELS.length / step))), centre(c.bold(gradient(title)), title.length), c.dim("─".repeat(columns))];
}
function drawHeader() {
  const lines = header(), rows = process.stdout.rows ?? 24;
  process.stdout.write(`\x1b[r${lines.map((line, i) => `\x1b[${i + 1};1H\x1b[2K${line}`).join("")}\x1b[${lines.length + 1};${rows}r`);
}
const onResize = () => { process.stdout.write("\x1b7"); drawHeader(); process.stdout.write("\x1b8"); };

export function pin() {
  if (!color() || process.env.RAWAQ_NO_PIN || (process.stdout.rows ?? 0) < 20) return false;
  process.stdout.write("\x1b[2J");
  drawHeader();
  process.stdout.write(`\x1b[${process.stdout.rows};1H`);
  if (!pinned) process.stdout.on("resize", onResize);
  pinned = true;
  return true;
}
export function unpin() {
  if (!pinned) return;
  pinned = false;
  process.stdout.off("resize", onResize);
  process.stdout.write(`\x1b[r\x1b[${process.stdout.rows};1H\n`);
}

/** The sent message, shaded across the line, in place of the input box. */
export const bubble = (text) => text.split("\n").map((line, i) => `\x1b[48;5;238m\x1b[1m${i ? "  " : "› "}${line}\x1b[K\x1b[0m`).join("\n");

export function spinner(label) {
  if (!color()) return { stop() {} };
  const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  let i = 0; const started = Date.now();
  const timer = setInterval(() => process.stdout.write(`\r\x1b[2K${c.accent(frames[i++ % frames.length])} ${c.bold("Working")} ${c.dim(`(${Math.round((Date.now() - started) / 1000)}s · esc to interrupt)`)}`), 90);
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

// A framed list of "command  what it does" rows, shown after the package is installed.
export function steps(title, rows) {
  const wide = Math.max(...rows.map(([cmd]) => cmd.length));
  const body = rows.map(([cmd, text]) => [`${cmd.padEnd(wide)}   ${text}`, `${c.accent(cmd.padEnd(wide))}   ${c.dim(text)}`]);
  const width = Math.max(title.length, ...body.map(([plain]) => plain.length)) + 4;
  const row = (plain, shown) => `  │  ${shown}${" ".repeat(width - plain.length - 2)}│`;
  return [`  ╭${"─".repeat(width)}╮`, row(title, c.bold(title)), row("", ""), ...body.map(([p, s]) => row(p, s)), `  ╰${"─".repeat(width)}╯`, c.dim("  © 2027 RawaQ AI Platform · All rights reserved."), ""].join("\n") + "\n";
}
