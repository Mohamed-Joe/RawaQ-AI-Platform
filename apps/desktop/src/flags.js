// Flag drawings for the language picker (30x20); emoji flags are missing on many computers. Same drawings as the web console.
(() => {
"use strict";
// Small flag drawings (30x20); emoji flags are missing on many computers.
const flag = (body) => `<svg viewBox="0 0 30 20" width="24" height="16" aria-hidden="true">${body}</svg>`;
const rect = (x, y, w, h, c) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}"/>`;
const dot = (x, y, r, c) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;
const bands = (a, b, c) => rect(0, 0, 30, 6.7, a) + rect(0, 6.7, 30, 6.6, b) + rect(0, 13.3, 30, 6.7, c);
const star = (x, y, r, c) => `<polygon fill="${c}" points="${[0, 1, 2, 3, 4].map((i) => { const a = -Math.PI / 2 + (i * 4 * Math.PI) / 5; return `${x + r * Math.cos(a)},${y + r * Math.sin(a)}`; }).join(" ")}"/>`;
const FLAGS = [
  rect(0, 0, 30, 20, "#1f3a8a") + '<path d="M0 0l30 20M30 0L0 20" stroke="#fff" stroke-width="4"/><path d="M0 0l30 20M30 0L0 20" stroke="#c8102e" stroke-width="1.6"/><path d="M15 0v20M0 10h30" stroke="#fff" stroke-width="6"/><path d="M15 0v20M0 10h30" stroke="#c8102e" stroke-width="3.6"/>',
  rect(0, 0, 30, 20, "#de2910") + star(6, 6, 4, "#ffde00") + star(12, 2.5, 1.3, "#ffde00") + star(14, 5.5, 1.3, "#ffde00") + star(14, 9, 1.3, "#ffde00") + star(12, 12, 1.3, "#ffde00"),
  bands("#ff9933", "#fff", "#138808") + '<circle cx="15" cy="10" r="2.6" fill="none" stroke="#000080" stroke-width=".8"/>' + dot(15, 10, 0.6, "#000080"),
  rect(0, 0, 30, 20, "#aa151b") + rect(0, 5, 30, 10, "#f1bf00") + rect(6, 8, 3, 4, "#aa151b"),
  rect(0, 0, 10, 20, "#0055a4") + rect(10, 0, 10, 20, "#fff") + rect(20, 0, 10, 20, "#ef4135"),
  bands("#ce1126", "#fff", "#000") + dot(15, 10, 2.2, "#c09300"),
  rect(0, 0, 30, 20, "#006a4e") + dot(13.5, 10, 5.5, "#f42a41"),
  rect(0, 0, 12, 20, "#006600") + rect(12, 0, 18, 20, "#f00") + dot(12, 10, 3.6, "#ffcc00") + dot(12, 10, 2, "#fff"),
  bands("#fff", "#0039a6", "#d52b1e"),
  rect(0, 0, 30, 20, "#01411c") + rect(0, 0, 7.5, 20, "#fff") + dot(18, 10, 5.5, "#fff") + dot(19.6, 8.8, 4.8, "#01411c") + star(22, 6.5, 2, "#fff"),
  bands("#000", "#d00", "#ffce00"),
  rect(0, 0, 30, 20, "#fff") + dot(15, 10, 6, "#bc002d"),
];
const CODES = ["en", "zh", "hi", "es", "fr", "ar", "bn", "pt", "ru", "ur", "de", "ja"];
window.rawaqFlags = { svg: (code) => { const i = CODES.indexOf(code); return i < 0 ? "" : flag(FLAGS[i]); } };
})();
