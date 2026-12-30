// Text of any file (PDF and Office in full, archives listed, binaries described), shared by the terminal and the desktop app.
// Every file is checked against its real content, not only its name, before anything is read.
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { promisify } from "node:util";
import { inflateRawSync, inflateSync, gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { T } from "./i18n.js";

const run = promisify(execFile);
const LIMIT = 30 * 1024 * 1024;
const entities = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");

// ---- zip (docx, xlsx, pptx)
function unzip(buffer) {
  let end = buffer.length - 22;
  while (end >= 0 && buffer.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("the file is damaged or not an Office document");
  const files = new Map();
  let at = buffer.readUInt32LE(end + 16), total = 0;
  for (let i = buffer.readUInt16LE(end + 10); i > 0; i--) {
    const method = buffer.readUInt16LE(at + 10), size = buffer.readUInt32LE(at + 20), nameLength = buffer.readUInt16LE(at + 28), local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString("utf8", at + 46, at + 46 + nameLength);
    files.set(name, () => {
      const from = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
      const data = buffer.subarray(from, from + size);
      const out = method === 8 ? inflateRawSync(data, { maxOutputLength: LIMIT }) : data;
      if ((total += out.length) > 3 * LIMIT) throw new Error("the document unpacks to too much data");
      return out.toString("utf8");
    });
    at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
  }
  return files;
}

const wordText = (xml) => entities(xml.replace(/<\/w:p>/g, "\n").replace(/<w:tab\/>/g, "\t").replace(/<[^>]+>/g, ""));

function docx(files) {
  const main = files.get("word/document.xml");
  if (!main) throw new Error("this is not a Word document");
  return wordText(main());
}

function xlsx(files) {
  const book = files.get("xl/workbook.xml");
  if (!book) throw new Error("this is not an Excel workbook");
  const runs = (xml) => entities([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(""));
  const shared = files.has("xl/sharedStrings.xml") ? [...files.get("xl/sharedStrings.xml")().matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => runs(m[1])) : [];
  const rels = new Map([...(files.get("xl/_rels/workbook.xml.rels")?.() ?? "").matchAll(/<Relationship\s[^>]*>/g)].map((m) => [m[0].match(/\bId="([^"]+)"/)?.[1], m[0].match(/\bTarget="([^"]+)"/)?.[1]]));
  const out = [];
  let length = 0;
  for (const [tag] of book().matchAll(/<sheet\s[^>]*>/g)) {
    const name = entities(tag.match(/\bname="([^"]*)"/)?.[1] ?? "Sheet");
    const target = (rels.get(tag.match(/\br:id="([^"]+)"/)?.[1]) ?? "").replace(/^\/?(xl\/)?/, "");
    const sheet = files.get(`xl/${target}`);
    if (!sheet) continue;
    out.push(`# ${name}`);
    for (const [, row] of sheet().matchAll(/<row[^>]*?>([\s\S]*?)<\/row>/g)) {
      const cells = [];
      for (const [, attrs, body = ""] of row.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const column = [...(attrs.match(/\br="([A-Z]+)/)?.[1] ?? "")].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
        const value = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        const type = attrs.match(/\bt="(\w+)"/)?.[1];
        const text = type === "s" ? shared[Number(value)] ?? "" : type === "inlineStr" ? runs(body) : type === "b" ? (value === "1" ? "TRUE" : "FALSE") : entities(value ?? "");
        cells[column > 0 ? column - 1 : cells.length] = text;
      }
      const line = [...cells].map((cell) => cell ?? "").join("\t");
      out.push(line);
      if ((length += line.length) > 200_000) return out.join("\n");
    }
  }
  return out.join("\n");
}

function pptx(files) {
  const slides = [...files.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => a.match(/\d+/)[0] - b.match(/\d+/)[0]);
  if (!slides.length) throw new Error("this is not a PowerPoint presentation");
  return slides.map((n, i) => `# Slide ${i + 1}\n${entities(files.get(n)().replace(/<\/a:p>/g, "\n").replace(/<[^>]+>/g, ""))}`).join("\n");
}

// ---- PDF. pdftotext is used when the computer has it; otherwise the reader below.
function ascii85(data) {
  const out = [];
  let group = [];
  const flush = (count) => { while (group.length < 5) group.push(84); const n = group.reduce((a, d) => a * 85 + d, 0); for (let i = 0; i < count; i++) out.push(Math.floor(n / 256 ** (3 - i)) % 256); group = []; };
  for (const byte of data) {
    if (byte === 126) break;
    if (byte === 122 && !group.length) out.push(0, 0, 0, 0);
    else if (byte >= 33 && byte <= 117) { group.push(byte - 33); if (group.length === 5) flush(4); }
  }
  if (group.length > 1) flush(group.length - 1);
  return Buffer.from(out);
}
function pdfObjects(buffer) {
  const raw = buffer.toString("latin1"), objects = new Map();
  let total = 0;
  const inflate = (dict, data) => {
    if (!/\/Filter/.test(dict)) return data.toString("latin1");
    if (!/\/FlateDecode/.test(dict) || /\/(DCT|JPX|CCITTFax)Decode/.test(dict)) return "";
    try { const out = inflateSync(/\/ASCII85Decode/.test(dict) ? ascii85(data) : data, { maxOutputLength: LIMIT }); if ((total += out.length) > 3 * LIMIT) return ""; return out.toString("latin1"); } catch { return ""; }
  };
  const head = /(\d+)\s+\d+\s+obj\b/g;
  for (let m; (m = head.exec(raw));) {
    const end = raw.indexOf("endobj", head.lastIndex), stream = raw.indexOf("stream", head.lastIndex);
    if (end < 0) break;
    if (stream >= 0 && stream < end) {
      const dict = raw.slice(head.lastIndex, stream);
      let from = stream + 6;
      if (raw[from] === "\r") from++;
      if (raw[from] === "\n") from++;
      const to = raw.indexOf("endstream", from);
      if (to < 0) break;
      objects.set(Number(m[1]), { dict, stream: () => inflate(dict, buffer.subarray(from, to)) });
      head.lastIndex = to;
    } else objects.set(Number(m[1]), { dict: raw.slice(head.lastIndex, end) });
  }
  for (const object of [...objects.values()]) {
    if (!/\/Type\s*\/ObjStm/.test(object.dict) || !object.stream) continue;
    const body = object.stream(), first = Number(object.dict.match(/\/First\s+(\d+)/)?.[1] ?? 0), pairs = body.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i < pairs.length; i += 2) if (!objects.has(pairs[i])) objects.set(pairs[i], { dict: body.slice(first + pairs[i + 1], i + 3 < pairs.length ? first + pairs[i + 3] : undefined) });
  }
  return objects;
}

function toUnicode(cmap) {
  const map = new Map();
  const text = (hex) => { let out = ""; for (let i = 0; i < hex.length; i += 4) out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16)); return out; };
  for (const [, block] of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
    for (const [, from, to] of block.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(parseInt(from, 16), text(to));
  for (const [, block] of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g))
    for (const [, a, b, single, list] of block.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]*)\])/g)) {
      const from = parseInt(a, 16), to = Math.min(parseInt(b, 16), from + 65535), items = list?.match(/<[0-9a-fA-F]+>/g);
      for (let code = from; code <= to; code++) map.set(code, items ? text((items[code - from] ?? "<>").slice(1, -1)) : text((parseInt(single, 16) + code - from).toString(16).padStart(4, "0")));
    }
  const width = Math.max(1, (cmap.match(/begincodespacerange\s*<([0-9a-fA-F]+)>/)?.[1].length ?? 2) / 2);
  return { map, width };
}

function pdfOwnText(objects) {
  const resolve = (value) => { const ref = value?.match(/^\s*(\d+)\s+\d+\s+R/); return ref ? objects.get(Number(ref[1]))?.dict ?? "" : value ?? ""; };
  const entry = (dict, key) => {
    const at = dict.search(new RegExp(`/${key}(?![A-Za-z])`));
    if (at < 0) return undefined;
    const rest = dict.slice(at + key.length + 1).trimStart();
    if (rest.startsWith("<<")) { let depth = 0; for (const m of rest.matchAll(/<<|>>/g)) { depth += m[0] === "<<" ? 1 : -1; if (!depth) return rest.slice(0, m.index + 2); } }
    if (rest.startsWith("[")) return rest.slice(0, rest.indexOf("]") + 1);
    return rest.match(/^\d+\s+\d+\s+R|^\/?[^\s/<>\[\]]+/)?.[0];
  };
  const cache = new Map();
  const fontsOf = (page) => {
    let dict = page, resources;
    for (let hop = 0; dict && hop < 12 && !(resources = entry(dict, "Resources")); hop++) dict = resolve(entry(dict, "Parent"));
    const fonts = new Map();
    for (const [, name, num] of resolve(entry(resolve(resources), "Font")).matchAll(/\/([^\s/<>\[\]]+)\s+(\d+)\s+\d+\s+R/g)) {
      if (!cache.has(num)) {
        const font = objects.get(Number(num))?.dict ?? "";
        const ref = font.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R/);
        const cmap = ref ? objects.get(Number(ref[1]))?.stream?.() : "";
        cache.set(num, cmap ? toUnicode(cmap) : /\/Subtype\s*\/Type0/.test(font) ? { map: new Map(), width: 2 } : null);
      }
      fonts.set(name, cache.get(num));
    }
    return fonts;
  };
  const decode = (bytes, font) => {
    if (!font) return bytes;
    let out = "";
    for (let i = 0; i < bytes.length; i += font.width) {
      let code = 0;
      for (let j = 0; j < font.width; j++) code = code * 256 + bytes.charCodeAt(i + j);
      out += font.map.get(code) ?? "";
    }
    return out;
  };
  const literal = (s) => s.replace(/\\([nrtbf()\\]|[0-7]{1,3}|\r?\n)/g, (_, e) => ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" })[e] ?? (/^[0-7]/.test(e) ? String.fromCharCode(parseInt(e, 8)) : /\n/.test(e) ? "" : e));
  const hex = (s) => Buffer.from(s.replace(/\s/g, "").replace(/^((..)*.)$/, "$10"), "hex").toString("latin1");
  const token = /\((?:\\[\s\S]|[^\\()]|\((?:\\[\s\S]|[^\\()])*\))*\)|<<|>>|<[0-9a-fA-F\s]*>|\[|\]|\/[^\s/<>\[\]()]*|[^\s/<>\[\]()]+/g;
  const pages = [...objects.values()].filter((o) => /\/Type\s*\/Page(?![A-Za-z])/.test(o.dict));
  let out = "";
  for (const { dict } of pages) {
    const fonts = fontsOf(dict), contents = entry(dict, "Contents") ?? "";
    let ids = [...contents.matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => Number(m[1]));
    if (ids.length === 1 && !objects.get(ids[0])?.stream) ids = [...(objects.get(ids[0])?.dict ?? "").matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => Number(m[1]));
    const code = ids.map((id) => objects.get(id)?.stream?.() ?? "").join("\n");
    let stack = [], font = null, y = null, inArray = false;
    for (const [t] of code.matchAll(token)) {
      if (t === "[") { inArray = true; stack = []; continue; }
      if (t === "]") { inArray = false; continue; }
      if (t[0] === "(") stack.push({ s: literal(t.slice(1, -1)) });
      else if (t[0] === "<" && t !== "<<") stack.push({ s: hex(t.slice(1, -1)) });
      else if (t[0] === "/" || /^-?[\d.]+$/.test(t)) stack.push(t);
      else if (!inArray) {
        if (t === "Tf") font = fonts.get(String(stack[0] ?? "").slice(1)) ?? null;
        else if (t === "Tj" || t === "TJ" || t === "'" || t === '"') {
          if (t === "'" || t === '"') out += "\n";
          for (const part of stack) if (typeof part === "object") out += decode(part.s, font); else if (t === "TJ" && Number(part) < -150) out += " ";
        } else if (t === "Td" || t === "TD") out += Number(stack[1]) ? "\n" : " ";
        else if (t === "T*") out += "\n";
        else if (t === "Tm") { const next = Number(stack[5]); if (y !== null) out += Math.abs(next - y) > 2 ? "\n" : " "; y = next; }
        stack = [];
      }
      if (out.length > 200_000) return out;
    }
    out += "\n\n";
  }
  return out;
}

async function pdf(buffer) {
  if (!buffer.subarray(0, 1024).includes("%PDF-")) throw new Error("this is not a PDF file");
  if (!buffer.subarray(-2048).includes("%%EOF")) throw new Error("the PDF is incomplete or damaged");
  if (/\/Encrypt\s+\d+\s+\d+\s+R/.test(buffer.toString("latin1"))) throw new Error("the PDF is protected with a password");
  const dir = await mkdtemp(join(tmpdir(), "rawaq-pdf-"));
  try {
    await writeFile(join(dir, "in.pdf"), buffer, { mode: 0o600 });
    const { stdout } = await run("pdftotext", ["-enc", "UTF-8", "-layout", join(dir, "in.pdf"), "-"], { timeout: 60_000, maxBuffer: LIMIT });
    return stdout;
  } catch (error) {
    if (error.code !== "ENOENT") throw new Error("the PDF could not be read");
    return pdfOwnText(pdfObjects(buffer));
  } finally { await rm(dir, { recursive: true, force: true }); }
}

const OFFICE = { ".docx": docx, ".xlsx": xlsx, ".xlsm": xlsx, ".pptx": pptx };

// ---- every other file: archives are listed and their text files read, the rest is described.
const PRIVATE = /(^|\/)\.|secret|credential|password|token|id_rsa|id_ed25519|\.(pem|key|p12|pfx|keystore|jks|env)$/i;
const KINDS = [[[0x7f, 0x45, 0x4c, 0x46], "Linux program or library"], [[0x4d, 0x5a], "Windows program or library"], [[0x89, 0x50, 0x4e, 0x47], "PNG picture"], [[0xff, 0xd8, 0xff], "JPEG picture"], [[0x53, 0x51, 0x4c, 0x69], "SQLite database"], [[0x52, 0x61, 0x72, 0x21], "RAR archive"], [[0x37, 0x7a, 0xbc, 0xaf], "7-Zip archive"], [[0x00, 0x61, 0x73, 0x6d], "WebAssembly module"], [[0xca, 0xfe, 0xba, 0xbe], "Java class"], [[0xd0, 0xcf, 0x11, 0xe0], "old or password protected Office file"]];
const isText = (data) => !data.subarray(0, 8000).includes(0);

function printable(buffer) {
  const sample = buffer.subarray(0, 2 * 1024 * 1024);
  const wide = sample.toString("utf16le").match(/[\u0020-\u007e\u0600-\u06ff]{6,}/g) ?? [];
  const narrow = sample.toString("latin1").match(/[\x20-\x7e]{6,}/g) ?? [];
  return [...new Set([...narrow, ...wide])].slice(0, 300).join("\n").slice(0, 20_000);
}

function listed(label, entries) {
  const out = [T("{0} with {1} entries:", label, entries.length), ...entries.slice(0, 500).map(([name]) => name)];
  let used = 0;
  for (const [name, read] of entries) {
    if (used > 60_000 || !read || PRIVATE.test(name) || name.endsWith("/")) continue;
    let text;
    try { text = read(); } catch { continue; }
    if (text.includes("\u0000")) continue;
    out.push(`\n--- ${name}\n${text.slice(0, 8000)}`);
    used += Math.min(text.length, 8000);
  }
  return out.join("\n");
}

function tar(buffer) {
  const entries = [];
  for (let at = 0; at + 512 <= buffer.length && entries.length < 2000;) {
    const name = buffer.toString("utf8", at, at + 100).replace(/\0.*$/s, "");
    if (!name) break;
    const shown = name.replace(/^(\.\/)+/, "") || "./";
    const size = parseInt(buffer.toString("ascii", at + 124, at + 136).replace(/[\0 ]/g, "") || "0", 8);
    if (!Number.isFinite(size) || size < 0) break;
    const data = buffer.subarray(at + 512, at + 512 + size);
    const type = buffer[at + 156];
    entries.push([shown, (type === 48 || type === 0) && size <= 200_000 && isText(data) ? () => data.toString("utf8") : null]);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return entries;
}

function other(name, buffer, ext) {
  if (buffer.length > 4 && buffer.readUInt32LE(0) === 0x04034b50) return listed("Zip archive", [...unzip(buffer)]);
  if (buffer[0] === 0x1f && buffer[1] === 0x8b) {
    const data = gunzipSync(buffer, { maxOutputLength: 3 * LIMIT });
    if (data.toString("ascii", 257, 262) === "ustar") return listed("Compressed tar archive", tar(data));
    return isText(data) ? data.toString("utf8").slice(0, 200_000) : `Compressed data, ${data.length} bytes when unpacked.`;
  }
  if (buffer.toString("ascii", 257, 262) === "ustar") return listed("Tar archive", tar(buffer));
  if (isText(buffer)) return buffer.toString("utf8");
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.subarray(2).toString("utf16le");
  const kind = KINDS.find(([magic]) => magic.every((byte, i) => buffer[i] === byte))?.[1] ?? T("binary file");
  const strings = printable(buffer);
  return [T("{0}: {1}{2}, {3} bytes, SHA-256 {4}.", name, kind, ext ? ` (${ext})` : "", buffer.length, createHash("sha256").update(buffer).digest("hex")),
    "It cannot be read as text. " + (strings ? "Readable fragments found inside it:\n" + strings : T("No readable fragments were found."))].join("\n");
}

/** Returns the text of any file, or throws an Error that says why it was refused. */
export async function extractDocument(name, data) {
  const buffer = Buffer.from(data), ext = extname(name).toLowerCase();
  if (!buffer.length) throw new Error(T("{0} is empty.", name));
  if (buffer.length > 20 * 1024 * 1024) throw new Error(T("{0} is larger than 20 MB.", name));
  let text;
  try {
    if (ext === ".pdf") text = await pdf(buffer);
    else if (OFFICE[ext]) {
      if (buffer.readUInt32LE(0) !== 0x04034b50) throw new Error("the content does not match the file type");
      text = OFFICE[ext](unzip(buffer));
    } else text = other(name, buffer, ext);
  } catch (error) {
    throw new Error(`${name}: ${error instanceof RangeError ? "the file is damaged" : error.message}.`.replace(/\.\.$/, "."));
  }
  const clean = text.replace(/\u0000/g, "").replace(/[\u0001-\u0008\u000b-\u001f]/g, "").trim();
  if (!clean) throw new Error(T("{0} has no readable text. Scanned pages can be attached as pictures.", name));
  return clean;
}
