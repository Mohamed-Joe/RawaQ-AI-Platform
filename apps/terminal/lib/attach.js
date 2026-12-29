// Attachments for the terminal chat: text and Word files are read as text, pictures and video frames are sent to a model that can see.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { promisify } from "node:util";
import { inflateRawSync } from "node:zlib";

const run = promisify(execFile);
const PRIVATE_FILE = /(^\.)|secret|credential|password|token|id_rsa|id_ed25519|\.(pem|key|p12|pfx|keystore|jks|env)$/i;
const PICTURES = { ".png": "png", ".jpg": "jpeg", ".jpeg": "jpeg", ".webp": "webp", ".gif": "gif" };
const VIDEOS = new Set([".mp4", ".mkv", ".webm", ".mov", ".avi"]);
const MAX_PICTURE = 150 * 1024;

const dataUrl = (type, buffer) => `data:image/${type};base64,${buffer.toString("base64")}`;

/** ffmpeg, when the computer has it, shrinks large pictures and takes still frames out of a video. */
async function stills(file, count) {
  const dir = await mkdtemp(join(tmpdir(), "rawaq-"));
  try {
    const filter = `${count > 1 ? "fps=1/5:round=up," : ""}scale='min(768,iw)':-2`;
    await run("ffmpeg", ["-v", "error", "-i", file, "-vf", filter, "-frames:v", String(count), "-q:v", "6", join(dir, "f%02d.jpg")], { timeout: 60_000 });
    const pictures = await Promise.all((await readdir(dir)).sort().map((name) => readFile(join(dir, name))));
    const kept = pictures.filter((p) => p.length <= MAX_PICTURE);
    if (!kept.length) throw new Error(`${basename(file)} could not be made small enough to send.`);
    return kept.map((p) => dataUrl("jpeg", p));
  } catch (error) {
    if (error.code === "ENOENT") throw new Error(`${basename(file)} needs ffmpeg on this computer (large pictures and videos). Attach it in the desktop app instead.`);
    throw error;
  } finally { await rm(dir, { recursive: true, force: true }); }
}

// A .docx file is a zip; only word/document.xml is read.
function docxText(buffer) {
  let end = buffer.length - 22;
  while (end >= 0 && buffer.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("This is not a Word document.");
  let at = buffer.readUInt32LE(end + 16);
  for (let i = buffer.readUInt16LE(end + 10); i > 0; i--) {
    const method = buffer.readUInt16LE(at + 10), size = buffer.readUInt32LE(at + 20), nameLength = buffer.readUInt16LE(at + 28), local = buffer.readUInt32LE(at + 42);
    if (buffer.toString("utf8", at + 46, at + 46 + nameLength) === "word/document.xml") {
      const from = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
      const data = buffer.subarray(from, from + size);
      return (method === 8 ? inflateRawSync(data, { maxOutputLength: 30 * 1024 * 1024 }) : data).toString("utf8")
        .replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
    }
    at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
  }
  throw new Error("This Word document has no readable text.");
}

export async function readAttachment(file) {
  const name = basename(file), ext = extname(name).toLowerCase();
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) throw new Error(`No file at ${file}.`);
  if (PRIVATE_FILE.test(name)) throw new Error(`${name} looks private, so it is not attached.`);
  if (info.size > 200 * 1024 * 1024) throw new Error(`${name} is larger than 200 MB.`);
  if (PICTURES[ext]) return { name, pictures: info.size <= MAX_PICTURE ? [dataUrl(PICTURES[ext], await readFile(file))] : await stills(file, 1), note: `[Picture "${name}" is attached.]` };
  if (VIDEOS.has(ext)) return { name, pictures: await stills(file, 3), note: `[Video "${name}": the pictures are still frames from it. Its sound is not included.]` };
  if (info.size > 20 * 1024 * 1024) throw new Error(`${name} is larger than 20 MB.`);
  const buffer = await readFile(file);
  const text = ext === ".docx" ? docxText(buffer) : buffer.toString("utf8");
  if (text.includes("\u0000")) throw new Error(`${name} is not a text, Word, picture or video file.`);
  return { name, pictures: [], note: `--- File: ${name} ---\n${text.slice(0, 45_000)}` };
}
