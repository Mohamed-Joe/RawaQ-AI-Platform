// Applies the shipped migrations over a normal connection. No downloaded engine is needed, and the
// bookkeeping table matches Prisma's, so `prisma migrate` stays compatible with the same database.
import { readdir, readFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import pg from "pg";

export async function execute(databaseUrl, work) {
  const url = new URL(databaseUrl);
  url.searchParams.delete("schema");
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try { return await work(client); } finally { await client.end(); }
}

export async function applyMigrations(databaseUrl, directory) {
  const names = (await readdir(directory, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  return execute(databaseUrl, async (db) => {
    await db.query("SELECT pg_advisory_lock(72707369)");
    await db.query(`CREATE TABLE IF NOT EXISTS _prisma_migrations (id varchar(36) PRIMARY KEY, checksum varchar(64) NOT NULL,
      finished_at timestamptz, migration_name varchar(255) NOT NULL, logs text, rolled_back_at timestamptz,
      started_at timestamptz NOT NULL DEFAULT now(), applied_steps_count integer NOT NULL DEFAULT 0)`);
    const done = new Set((await db.query("SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL")).rows.map((r) => r.migration_name));
    let applied = 0;
    for (const name of names) {
      if (done.has(name)) continue;
      const sql = await readFile(join(directory, name, "migration.sql"), "utf8");
      // One simple-query message runs in an implicit transaction, so a failing file leaves nothing behind.
      await db.query(sql);
      await db.query("INSERT INTO _prisma_migrations (id, checksum, migration_name, finished_at, applied_steps_count) VALUES ($1, $2, $3, now(), 1)",
        [randomUUID(), createHash("sha256").update(sql).digest("hex"), name]);
      applied += 1;
    }
    return applied;
  });
}
