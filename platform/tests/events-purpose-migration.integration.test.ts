import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";

// Migration test for Issue #200: a database whose events predate
// the purpose field must pass through migration 0017 with every
// existing row's purpose NULL, and the column must be writable
// afterwards. The pre-migration schema is built from a copy of
// the migration folder with the journal cut back to 0016. Runs
// only when PLATFORM_DATABASE_URL is set (vitest.config).
const url = process.env.PLATFORM_DATABASE_URL;

const A = "school-a";
const DRIZZLE = fileURLToPath(new URL("../drizzle", import.meta.url));

/** A copy of the migration folder that stops at 0016: the 0017
 *  SQL and snapshot are left out and the journal is trimmed. */
function folderBefore0017(): string {
  const dir = mkdtempSync(join(tmpdir(), "sm-drizzle-before-0017-"));
  cpSync(DRIZZLE, dir, { recursive: true });
  rmSync(join(dir, "0017_dusty_guardsmen.sql"));
  rmSync(join(dir, "meta", "0017_snapshot.json"));
  const journal = JSON.parse(readFileSync(join(dir, "meta", "_journal.json"), "utf8")) as {
    entries: { idx: number }[];
  };
  journal.entries = journal.entries.filter((entry) => entry.idx <= 16);
  writeFileSync(join(dir, "meta", "_journal.json"), JSON.stringify(journal, null, 2));
  return dir;
}

describe.skipIf(!url)("event purpose migration (Issue #200)", () => {
  let db: Db;
  let queryClient: ReturnType<typeof postgres>;
  let raw: ReturnType<typeof postgres>;
  let beforeDir: string;

  beforeAll(async () => {
    const admin = postgres(url as string, { max: 1 });
    await admin.unsafe("drop schema public cascade");
    await admin.unsafe("create schema public");
    await admin.unsafe("drop schema if exists drizzle cascade");
    await admin.end();

    const created = createDb(url);
    db = created.db;
    queryClient = created.queryClient;
    raw = postgres(url as string, { max: 1 });

    beforeDir = folderBefore0017();
    await runMigrations(db, beforeDir);

    await raw`
      insert into schools (school_id, slug, name) values (${A}, 'school-a', 'A校')
    `;
    await raw`
      insert into events (
        school_id, id, title, kind, date_precision, starts_on, certainty,
        visibility, revision, created_by, updated_by, updated_via
      ) values (
        ${A}, 'ev-before', '行事', 'event', 'day', '2026-11-10', 'tentative',
        'staff_only', 1, 'person-creator', 'person-creator', 'platform'
      )
    `;
  });

  afterAll(async () => {
    rmSync(beforeDir, { recursive: true, force: true });
    await queryClient.end();
    await raw.end();
  });

  it("leaves existing rows with a NULL purpose and accepts new values", async () => {
    await runMigrations(db);
    const rows = await raw`
      select purpose from events where school_id = ${A} and id = 'ev-before'
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.purpose).toBeNull();

    await raw`
      update events set purpose = '県教委研修'
      where school_id = ${A} and id = 'ev-before'
    `;
    const updated = await raw`
      select purpose from events where school_id = ${A} and id = 'ev-before'
    `;
    expect(updated[0]?.purpose).toBe("県教委研修");
  });
});
