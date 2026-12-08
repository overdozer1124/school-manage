import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";

// Migration test for Issue #163: a database holding events with
// the pre-merge visibilities (guardian / student) must pass
// through the migration that folds them into the one family
// reach. The guardian and student rows come out as family; the
// staff_only and public rows are untouched; and afterwards the
// old values no longer go in at all (the check is three-valued).
// The pre-migration schema is built from a copy of the migration
// folder with the journal cut back to 0014. Runs only when
// PLATFORM_DATABASE_URL is set (vitest.config).
const url = process.env.PLATFORM_DATABASE_URL;

const A = "school-a";
const DRIZZLE = fileURLToPath(new URL("../drizzle", import.meta.url));

/** A copy of the migration folder that stops at 0014: the 0015
 *  SQL and snapshot are left out and the journal is trimmed. */
function folderBefore0015(): string {
  const dir = mkdtempSync(join(tmpdir(), "sm-drizzle-before-0015-"));
  cpSync(DRIZZLE, dir, { recursive: true });
  rmSync(join(dir, "0015_lame_sheva_callister.sql"));
  rmSync(join(dir, "meta", "0015_snapshot.json"));
  const journal = JSON.parse(readFileSync(join(dir, "meta", "_journal.json"), "utf8")) as {
    entries: { idx: number }[];
  };
  journal.entries = journal.entries.filter((entry) => entry.idx <= 14);
  writeFileSync(join(dir, "meta", "_journal.json"), JSON.stringify(journal, null, 2));
  return dir;
}

describe.skipIf(!url)("event audience migration (Issue #163)", () => {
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

    beforeDir = folderBefore0015();
    await runMigrations(db, beforeDir);

    await raw`
      insert into schools (school_id, slug, name) values (${A}, 'school-a', 'A校')
    `;
    const insert = (id: string, visibility: string) =>
      raw`
        insert into events (
          school_id, id, title, kind, date_precision, starts_on, certainty,
          visibility, revision, created_by, updated_by, updated_via
        ) values (
          ${A}, ${id}, '行事', 'event', 'day', '2026-11-10', 'tentative',
          ${visibility}, 1, 'person-creator', 'person-creator', 'platform'
        )
      `;
    await insert("ev-guardian", "guardian");
    await insert("ev-student", "student");
    await insert("ev-staff-only", "staff_only");
    await insert("ev-public", "public");
  });

  afterAll(async () => {
    rmSync(beforeDir, { recursive: true, force: true });
    await raw.end();
    await queryClient.end();
  });

  it("rewrites guardian and student rows to family and leaves the rest", async () => {
    await runMigrations(db);

    const rows = await raw`
      select id, visibility from events where school_id = ${A} order by id
    `;
    expect(rows.map((r) => [r["id"], r["visibility"]])).toEqual([
      ["ev-guardian", "family"],
      ["ev-public", "public"],
      ["ev-staff-only", "staff_only"],
      ["ev-student", "family"],
    ]);

    // The check is live afterwards: neither old value goes in.
    for (const legacy of ["guardian", "student"]) {
      await expect(
        raw`
          insert into events (
            school_id, id, title, kind, date_precision, starts_on, certainty,
            visibility, revision, created_by, updated_by, updated_via
          ) values (
            ${A}, ${"ev-after-" + legacy}, '行事', 'event', 'day', '2026-11-10', 'tentative',
            ${legacy}, 1, 'person-creator', 'person-creator', 'platform'
          )
        `,
      ).rejects.toThrow(/events_visibility_check/);
    }
  });
});
