// The message box at the bottom of the chat: a framed field with the command list, shortcuts and status line under it.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir } from "./core.js";
import { c, columns, fit, frameWidth, pad, visible } from "./ui.js";
import { T } from "./i18n.js";

const SHORTCUTS = [T("Enter send"), T("Ctrl+J or \\ then Enter: new line"), "/ commands", T("Tab complete"), T("↑↓ earlier messages"), T("Ctrl+U clear"), T("Esc stop a reply"), T("Ctrl+C twice: leave")];
const MAX_INPUT_ROWS = 6, MENU_ROWS = 6, BIG_PASTE_CHARS = 1500, BIG_PASTE_LINES = 15;

/** A large paste becomes a text file; the box shows one short tag and the full text is still sent with the message. */
function savePaste(text) {
  try {
    const dir = join(dataDir(), "pastes"); mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, `paste-${new Date().toISOString().replace(/[:.]/g, "-")}.txt`);
    writeFileSync(file, text, { mode: 0o600 }); return file;
  } catch { return null; }
}

const cells = (ch) => visible(ch);
const length = visible;
const cut = fit;

/** Splits the text into screen rows and says where the cursor lands. */
function layout(chars, cursor, width) {
  const rows = [""]; let used = 0, at = [0, 0];
  for (let i = 0; i <= chars.length; i++) {
    const ch = chars[i];
    if (ch !== undefined && ch !== "\n" && used + cells(ch) > width) { rows.push(""); used = 0; }
    if (i === cursor) at = [rows.length - 1, used];
    if (ch === undefined) break;
    if (ch === "\n") { rows.push(""); used = 0; } else { rows[rows.length - 1] += ch; used += cells(ch); }
  }
  return { rows, at };
}

/** Reads one message. Resolves to the text, or null when the user leaves. */
export function compose({ history, hits, status }) {
  const { stdin, stdout } = process;
  const others = stdin.listeners("keypress");
  stdin.removeAllListeners("keypress");
  let chars = [], cursor = 0, sel = 0, back = -1, above = 0, pasting = false, pasteFrom = 0, pastes = new Map(), help = false, armed = false;

  return new Promise((done) => {
    const text = () => chars.join("");
    const set = (value) => { chars = [...value]; cursor = chars.length; sel = 0; };
    const erase = () => stdout.write(`${above ? `\x1b[${above}A` : ""}\r\x1b[J`);
    const draw = () => {
      const width = frameWidth(), inner = width - 2, room = inner - 4;
      const { rows, at } = layout(chars, cursor, room);
      const first = Math.max(0, at[0] - MAX_INPUT_ROWS + 1), shown = rows.slice(first, first + MAX_INPUT_ROWS);
      const side = c.accent("│");
      const boxed = (mark, body) => `${side} ${mark} ${pad(body, room)} ${side}`;
      const field = chars.length
        ? shown.map((row, i) => boxed(i + first ? " " : c.accent("›"), row))
        : [boxed(c.accent("›"), c.dim(T("Ask RawaQ to do anything")))];
      const found = hits(text());
      sel = Math.min(sel, Math.max(found.length - 1, 0));
      const top = Math.max(0, sel - MENU_ROWS + 1);
      const name = Math.max(...found.map(([n]) => n.length), 0) + 2;
      const hint = armed ? T("Press Ctrl+C again to leave") : T("? shortcuts · / commands");
      const state = status();
      const footer = visible(hint) + visible(state) + 4 <= width
        ? [c.dim(`  ${pad(hint, width - visible(state) - 4)}  ${state}`)]
        : [c.dim(fit(`  ${hint}`, width)), c.dim(fit(`  ${state}`, width))];
      const under = found.length
        ? [...found.slice(top, top + MENU_ROWS).map(([n, d], i) => { const chosen = top + i === sel; const line = fit(`${n.padEnd(name)}${d}`, width - 3); return chosen ? `${c.accent("❯")} ${c.bold(c.accent(line))}` : `  ${line.slice(0, name)}${c.dim(line.slice(name))}`; }),
          c.dim(fit("  " + T("{0}/{1} · ↑↓ choose · Tab complete · Enter run · Esc close", sel + 1, found.length), width))]
        : [...(help ? SHORTCUTS.map((s) => c.dim(`  ${fit(s, width - 3)}`)) : []), ...footer];
      const block = [c.accent(`╭${"─".repeat(inner)}╮`), ...field, c.accent(`╰${"─".repeat(inner)}╯`), ...under];
      erase();
      above = 1 + at[0] - first;
      stdout.write(`${block.join("\n")}\x1b[${block.length - 1 - above}A\r\x1b[${4 + at[1]}C`);
    };
    const finish = (value) => {
      erase();
      stdin.removeListener("keypress", onKey);
      stdout.removeListener("resize", draw);
      stdout.write("\x1b[?2004l");
      for (const listener of others) stdin.on("keypress", listener);
      done(value);
    };
    const insert = (value) => { const added = [...value]; chars.splice(cursor, 0, ...added); cursor += added.length; sel = 0; back = -1; };
    const onKey = (str, key = {}) => {
      if (key.name === "paste-start") { pasting = true; pasteFrom = cursor; return; }
      if (key.name === "paste-end") {
        pasting = false;
        const body = chars.slice(pasteFrom, cursor).join(""), lines = body.split("\n").length;
        if (body.length >= BIG_PASTE_CHARS || lines >= BIG_PASTE_LINES) {
          const tag = T("[Pasted text #{0} · {1} lines]", pastes.size + 1, lines);
          pastes.set(tag, body); chars.splice(pasteFrom, cursor - pasteFrom, ...tag); cursor = pasteFrom + [...tag].length;
        }
        draw(); return;
      }
      if (pasting) { if (key.name === "return" || key.name === "enter") insert("\n"); else if (str) insert(str.replace(/\t/g, "  ").replace(/[\x00-\x1f]/g, "")); return; }
      const found = hits(text());
      const wasArmed = armed; armed = false;
      if (key.ctrl && key.name === "c") { if (chars.length) set(""); else if (wasArmed) return finish(null); else armed = true; }
      else if (key.ctrl && key.name === "d" && !chars.length) return finish(null);
      else if (key.name === "return" && !key.meta) {
        if (found.length && text() !== found[sel][0]) set(found[sel][0]);
        if (chars[cursor - 1] === "\\") { chars[cursor - 1] = "\n"; }
        else if (text().trim()) { let out = text().trim(); for (const [tag, body] of pastes) if (out.includes(tag)) { const file = savePaste(body); out = out.split(tag).join(body); if (file) process.stdout.write(c.dim(`  ${tag} saved as ${file}\n`)); } return finish(out); }
      }
      else if (key.name === "enter" || (key.name === "return" && key.meta)) insert("\n");
      else if (key.name === "tab") { if (found.length) set(found[sel][0]); }
      else if (key.name === "escape") { help = false; if (found.length) set(""); }
      else if (key.name === "up" || key.name === "down") {
        const step = key.name === "up" ? 1 : -1;
        if (found.length && back < 0) sel = (sel - step + found.length) % found.length;
        else if (history.length) { back = Math.max(-1, Math.min(back + step, history.length - 1)); const keep = back; set(back < 0 ? "" : history[back]); back = keep; }
      }
      else if (key.name === "left") cursor = Math.max(cursor - 1, 0);
      else if (key.name === "right") cursor = Math.min(cursor + 1, chars.length);
      else if (key.name === "home" || (key.ctrl && key.name === "a")) cursor = 0;
      else if (key.name === "end" || (key.ctrl && key.name === "e")) cursor = chars.length;
      else if (key.name === "backspace") { if (cursor) chars.splice(--cursor, 1); sel = 0; }
      else if (key.name === "delete") chars.splice(cursor, 1);
      else if (key.ctrl && key.name === "u") set("");
      else if (str === "?" && !chars.length) help = !help;
      else if (str && !key.ctrl && !key.meta && str >= " ") insert(str);
      draw();
    };
    stdin.setRawMode?.(true);
    stdin.on("keypress", onKey);
    stdout.on("resize", draw);
    stdout.write("\x1b[?2004h");
    stdin.resume();
    draw();
  });
}
