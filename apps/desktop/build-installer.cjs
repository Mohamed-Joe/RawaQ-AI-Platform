// electron stays a dependency for `npm install -g rawaq-ai-desktop`, but electron-builder only accepts it
// as a devDependency. Move it for the duration of the installer build and always restore the manifest.
const { readFileSync, writeFileSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const { join } = require("node:path");

const manifest = join(__dirname, "package.json");
const original = readFileSync(manifest, "utf8");
const next = JSON.parse(original);
next.devDependencies.electron = next.dependencies.electron;
delete next.dependencies.electron;
let status = 1;
try {
  writeFileSync(manifest, JSON.stringify(next, null, 2));
  const cli = require.resolve("electron-builder/cli.js");
  status = spawnSync(process.execPath, [cli, ...process.argv.slice(2), "--publish", "never"], { cwd: __dirname, stdio: "inherit" }).status ?? 1;
} finally {
  writeFileSync(manifest, original);
}
process.exit(status);
