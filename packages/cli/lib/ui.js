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
  "................................................................................................................................................",
  "........................6c6f755b5e66595c63595c63595c63595c63595c62595c62585c62575b62575a61565961565961575a615659605c5d65........................",
  "..................60626951555c4b4e554b4e554b4e554d51554b4f56494d58494c594a4c594c4e584c51584c50574c4f56494c534a4d5453565d53565d..................",
  "............5d6064484b5343454d44474e45494d464a4e43494f4d6050597b595b8764547f6a4c66674a4b5a4846514448505f626860626841444c494c54484b52............",
  "............44474d3a3d443b3e453e41453f42464e574482a450a2db6ba3ea819aec938ceba273e1ab5ab9a24e65705d5662d2d4d6d4d5d657595f393c433b3e46............",
  "............3a3d4432353c35383c38393d555c3cabcf59bdf27ba1ea7b90ef8881ef9a76f0b07aebc383e9d168d6d3668797bcb3b8b9bbbd484a5031343a35383f............",
  "............2e3037282b312f3134444533acca54bfef7b97e66882df6f57a36341856041927553c4aa70ddd689d9e36ccbee5e6c83423c432a2d352b2d342b2e35............",
  "............23262c1e22252624277b8d3bc6f2789ce6677dce622f4d321922261d222b21222f2c323e4c939e79d4ee8dcffb75a1d5382f3b24262d1f2229202329............",
  "............21242a1d1f23333324a4ca56b0ec798ce469385732191c1f20272a1d22271e242a23242f302c3c63a8d09bcdfb9dbafe534f6c1f1d221b1e251d1f26............",
  "............1f22271a1a20434a27aae166a3ef816dbc61222a201e2425181b211a1c211c1d201e1e1f292127576f93a4caffb3b9ff7066941e1c1f1b1d241b1e23............",
  "............1c1f2419181d445028a0e5709af1915eae642027201a1f22171a1f1d1d1d2c2d223d535234363257617eb2c4ffc2b4fe7e6b9c1c1a1e191b21191c21............",
  "............191c2117171a3841258cdc7497efa161ca85253327191f21171b1f25211658919e88d7ff749bc67883b2c1c0ffceafff745d8217171b17191f181a1f............",
  "............17191e16181b27241b6bbb6a90eeaa71ebb5387e64181c1b191e212a292068abce9aceff9bb2ebaeb1f8cab6fed2a5f24b3a4e16161b14161b17181d............",
  "............16171c13161a1a1615436b456ff0ae82e5c46cddc83b7c7c21373e252a2b49596580a3e2afb5edcfc3fbd7adfea37aac1f1a211a192012141816171c............",
  "............14151a1113171518191f1f17489e796cecd183dbd884dce871bedd71a5cd88a6d5adb9f2c1b6fecdb1f6e5b8f1d192c845344515161b12131715161b............",
  "............1214181011161013161417171c251c458f8268d5e17ad3f68dd0fea1ccffb1c4ffc0b7ffcbacffd8a6eef1b0e9ffb9f8976a8f0d1013131318141519............",
  "............1112160f10140f10140f12151216171319162a4e514d8ca971a4d88ca6e79b9be49785c5635275524057d290c4de97cd4f394d111216101015131519............",
  "............0f11140e0f130e0f130e0f130e10130f14170d11120e141519232a242b3824243216151d0f0f14131319251f28281f291211161111160c0e11151519............",
  "............0f13120e0f130c0e110d0e110d0e110c0e110d0f130e11150d10130d0f120d0f130f10150f10150f0f140e0f130e0f130f0f130b0c1011131619181d............",
  "..................0b0d0f0c0c110c0d100c0d100c0d100c0d100c0d100c0d100c0d110c0d100c0d100c0d100c0d100c0d100c0d100d0e11101114121217..................",
  "........................0c1311090b0e09090d09090d09090d08090c09090d090a0d0a0b0e0a0b0e0b0c0f0c0d100c0e110e0f120f1013151319........................",
  "....................................132922142926152b2b16292e17272f1926321c2432212334242334262233282130271e2d....................................",
  "................................................................................................................................................",
  "................................................................................................................................................"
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
