// The Mr. Joe signature (from the platform footer's signature.svg), drawn once as braille dots so it works in every terminal.
import { gradient } from "./ui.js";
import { T } from "./i18n.js";

const ROWS = [
  "⠀⠀⢀⡤⠚⠉⠉⢳⡄⠀⢀⣀⡀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⣀⣀⣠⠾⠇⠀⠀⠀⠀",
  "⠀⡴⠋⠀⠀⠀⠀⢸⡇⡰⠋⠀⡷⠀⢀⠖⢙⡗⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⣠⠶⠚⠉⠁⢀⡎⠀⠀⠀⠀⠀⠀",
  "⣼⠁⠀⠀⠤⡄⠀⣾⡜⠁⠀⢸⡇⡴⠁⠀⣾⢡⡄⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢸⡇⠀⠀⣸⢀⡾⠀⠀⠀⠀⠀⠀⠀",
  "⣿⠀⠀⠀⢠⠇⢰⡟⠀⠀⠀⣾⠞⠀⠀⣼⠃⡜⢳⡆⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠘⠧⠤⠔⠁⣾⠃⣴⠚⣢⠀⣰⠞⡷",
  "⠈⠲⠤⠔⠁⢠⡟⠀⠀⠀⣼⠏⠀⠀⢰⡏⠀⢠⡟⠠⠀⠀⠀⠀⣀⠀⠀⠀⠀⠀⠀⠀⠀⠀⣼⠇⢸⠃⢘⠇⢼⡗⠈⡰",
  "⠀⠀⠀⠀⢠⡿⠀⠀⠀⠰⠏⠀⠀⠀⠸⣇⠀⠈⠓⠁⠚⠁⠀⣸⠃⠀⠀⠀⠀⠀⠀⠀⢀⣼⠏⠀⠘⠓⠁⠀⠈⠓⠊⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠈⠁⠀⠀⠀⠀⠀⠀⢿⡀⠀⠀⠀⠀⠀⠀⣠⡾⠃⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠈⠓⢀⣀⣀⣀⡀⠚⠉⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀"
];

/** The signature with the copyright line under it, in the logo gradient. Narrow terminals get the text line only. */
export function signature(width = process.stdout.columns ?? 80) {
  const line = gradient(T("© 2027 RawaQ AI Platform by Mr. Joe"));
  if (width < 52) return `  ${line}`;
  return [...ROWS.map((r) => `  ${gradient(r)}`), `  ${line}`].join("\n");
}
