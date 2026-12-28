// Failure, repetition and permission cases for the packaged CLI with the bundled database. No mocks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("../bin/rawaq.js", import.meta.url));

test("repeated, wrong and interrupted operations fail clearly and keep the installation usable", { timeout: 900000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), "rawaq-life-"));
  const env = { ...process.env, RAWAQ_HOME: home };
  delete env.RAWAQ_DATABASE_URL; delete env.RAWAQ_ADMIN_DATABASE_URL; delete env.DATABASE_URL;
  const run = (...args) => spawnSync(process.execPath, [bin, ...args], { env, encoding: "utf8", input: "", timeout: 240000 });
  const ok = (...args) => { const r = run(...args); assert.equal(r.status, 0, `rawaq ${args.join(" ")}\n${r.stdout}\n${r.stderr}`); return r.stdout; };
  const fails = (pattern, ...args) => {
    const r = run(...args);
    assert.notEqual(r.status, 0, `rawaq ${args.join(" ")} should fail\n${r.stdout}`);
    assert.match(r.stderr, pattern, `rawaq ${args.join(" ")}`);
    assert.doesNotMatch(r.stderr, /Unexpected error/);
  };
  const config = () => readFile(join(home, "config.env"), "utf8");
  const blocker = createServer();
  try {
    fails(/Unknown command/, "nonsense");
    ok("install");
    const first = await config();
    ok("install");
    assert.equal(await config(), first, "installing again keeps every secret and password");
    if (process.platform !== "win32") assert.equal((await stat(join(home, "config.env"))).mode & 0o077, 0, "secrets are private");
    const secret = /EMBEDDED_PG_PASSWORD=(\w+)/.exec(first)[1];
    assert.ok(!ok("config", "show").includes(secret), "config show masks the database password");
    assert.ok(!run("config", "get", "EMBEDDED_PG_PASSWORD").stdout.includes(secret), "config get masks it too");

    // A busy port is reported instead of hanging or pretending to have started.
    await new Promise((done) => blocker.listen(3000, "127.0.0.1", done));
    const busy = run("start", "--no-open");
    assert.notEqual(busy.status, 0, "start with a busy API port must fail");
    assert.match(busy.stderr, /API port 3000 is already used/);
    ok("stop");
    await new Promise((done) => blocker.close(done));

    ok("start", "--no-open");
    assert.match(ok("start", "--no-open"), /Already running/);
    ok("status");
    ok("stop");
    assert.match(ok("stop"), /Not running/);

    fails(/not a RawaQ database backup/, "restore", join(home, "nowhere"), "--yes");
    await mkdir(join(home, "empty"));
    fails(/not a RawaQ database backup/, "restore", join(home, "empty"), "--yes");
    ok("backup");
    const [backup] = await readdir(join(home, "backups"));
    fails(/--yes/, "restore", join(home, "backups", backup));
    ok("start", "--no-open");
    ok("restart");
    ok("status");
  } finally {
    run("stop");
    if (blocker.listening) blocker.close();
    await rm(home, { recursive: true, force: true });
  }
});
