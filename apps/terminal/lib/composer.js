// The message box at the bottom of the chat: a shaded field with the status line, the command list and shortcuts under it.
import { c } from "./ui.js";

const SHADE = "\x1b[48;5;237m";
const SHORTCUTS = ["Enter send", "Ctrl+J or \\ then Enter: new line", "/ commands", "Tab complete", "↑↓ earlier messages", "Ctrl+U clear", "Esc stop a reply", "Ctrl+C twice: leave"];
const MAX_INPUT_ROWS = 6, MENU_ROWS = 6;

const cells = (ch) => (/[\p{M}\u200b-\u200f]/u.test(ch) ? 0 : /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60]|\p{Extended_Pictographic}/u.test(ch) ? 2 : 1);
const length = (text) => [...text].reduce((n, ch) => n + cells(ch), 0);
const cut = (text, max) => { let out = "", n = 0; for (const ch of text) { n += cells(ch); if (n > max) break; out += ch; } return out; };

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

/** The opening card: name, version, model and folder. */
export function card(lines) {
  const inner = Math.min(Math.max(...lines.map((l) => length(l))) + 2, (process.stdout.columns ?? 80) - 4);
  const row = (line) => { const text = cut(line, inner - 2); return `${c.dim("│")} ${text}${" ".repeat(inner - 2 - length(text))} ${c.dim("│")}`; };
  return [c.dim(`╭${"─".repeat(inner)}╮`), ...lines.map(row), c.dim(`╰${"─".repeat(inner)}╯`)].join("\n");
}

/** Reads one message. Resolves to the text, or null when the user leaves. */
export function compose({ history, hits, status }) {
  const { stdin, stdout } = process;
  const others = stdin.listeners("keypress");
  stdin.removeAllListeners("keypress");
  let chars = [], cursor = 0, sel = 0, back = -1, above = 0, pasting = false, help = false, armed = false;

  return new Promise((done) => {
    const text = () => chars.join("");
    const set = (value) => { chars = [...value]; cursor = chars.length; sel = 0; };
    const erase = () => stdout.write(`${above ? `\x1b[${above}A` : ""}\r\x1b[J`);
    const draw = () => {
      const columns = stdout.columns ?? 80, width = Math.max(columns - 1, 20);
      const { rows, at } = layout(chars, cursor, width - 4);
      const first = Math.max(0, at[0] - MAX_INPUT_ROWS + 1), shown = rows.slice(first, first + MAX_INPUT_ROWS);
      const shade = (body, used) => `${SHADE}${body}${" ".repeat(Math.max(width - used, 0))}\x1b[0m`;
      const field = chars.length
        ? shown.map((row, i) => shade(`${i + first ? "  " : "› "}${row}`, 2 + length(row)))
        : [shade(`› \x1b[2mAsk RawaQ to do anything\x1b[22m`, 26)];
      const found = hits(text());
      sel = Math.min(sel, Math.max(found.length - 1, 0));
      const top = Math.max(0, sel - MENU_ROWS + 1);
      const under = found.length
        ? found.slice(top, top + MENU_ROWS).map(([n, d], i) => { const label = cut(`${n.padEnd(12)} ${d}`, width - 3); return top + i === sel ? c.accent(`› ${c.bold(label)}`) : c.dim(`  ${label}`); })
        : [...(help ? SHORTCUTS.map((s) => c.dim(`  ${cut(s, width - 3)}`)) : []), c.dim(`  ${cut(status(), width - 3)}`), c.dim(`  ${cut(armed ? "Press Ctrl+C again to leave" : "? for shortcuts · / for commands", width - 3)}`)];
      const block = [shade("", 0), ...field, shade("", 0), ...under];
      erase();
      above = 1 + at[0] - first;
      stdout.write(`${block.join("\n")}\x1b[${block.length - 1 - above}A\r\x1b[${2 + at[1]}C`);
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
      if (key.name === "paste-start") { pasting = true; return; }
      if (key.name === "paste-end") { pasting = false; draw(); return; }
      if (pasting) { if (key.name === "return" || key.name === "enter") insert("\n"); else if (str) insert(str.replace(/\t/g, "  ").replace(/[\x00-\x1f]/g, "")); return; }
      const found = hits(text());
      const wasArmed = armed; armed = false;
      if (key.ctrl && key.name === "c") { if (chars.length) set(""); else if (wasArmed) return finish(null); else armed = true; }
      else if (key.ctrl && key.name === "d" && !chars.length) return finish(null);
      else if (key.name === "return" && !key.meta) {
        if (found.length && text() !== found[sel][0]) set(found[sel][0]);
        if (chars[cursor - 1] === "\\") { chars[cursor - 1] = "\n"; }
        else if (text().trim()) return finish(text().trim());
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
