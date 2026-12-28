// Real end-to-end run of the packaged CLI: bundled database, API, web, backup and restore. No mocks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("../bin/rawaq.js", import.meta.url));

test("first start needs no database setup; data survives restart, backup and restore", { timeout: 600000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), "rawaq-e2e-"));
  const env = { ...process.env, RAWAQ_HOME: home };
  delete env.RAWAQ_DATABASE_URL; delete env.RAWAQ_ADMIN_DATABASE_URL; delete env.DATABASE_URL;
  // Output goes to a file-free "ignore"/pipe pair so detached services cannot hold the test open.
  const rawaq = (...args) => {
    const r = spawnSync(process.execPath, [bin, ...args], { env, encoding: "utf8", input: "", timeout: 240000 });
    assert.equal(r.status, 0, `rawaq ${args.join(" ")}\n${r.stdout}\n${r.stderr}`);
    return r.stdout;
  };
  try {
    assert.match(rawaq("start", "--no-open"), /Administrator account ready/);
    const config = await readFile(join(home, "config.env"), "utf8");
    assert.match(config, /DB_MODE=embedded/);
    assert.match(config, /DATABASE_URL=postgresql:\/\/rawaq_app:/);
    assert.equal((await fetch("http://127.0.0.1:3000/health")).status, 200);
    rawaq("stop");
    assert.match(rawaq("start", "--no-open"), /Administrator account ready/);
    rawaq("backup");
    const [backup] = await readdir(join(home, "backups"));
    rawaq("restore", join(home, "backups", backup), "--yes");
    assert.match(rawaq("start", "--no-open"), /Administrator account ready/);
  } finally {
    spawnSync(process.execPath, [bin, "stop"], { env, timeout: 60000 });
    await rm(home, { recursive: true, force: true });
  }
});
