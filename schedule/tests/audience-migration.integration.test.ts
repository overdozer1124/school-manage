import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";

// Migration test for Issue #163: a database holding item
// definitions and views with the pre-merge values (guardian /
// student) must pass through the migration that folds them into
// the one family value. Items and views come out as family; the
// staff_only / public / staff rows are untouched; and a public
// view token issued before the migration still names its view —
// the URLs a school already handed out keep working, because a
// token names a view, not an audience. The pre-migration schema
// is built from a copy of the migration folder with the journal
// cut back to 0014. Runs only when SCHEDULE_DATABASE_URL is set
// (vitest.config points it at the test database).
const url = process.env.SCHEDULE_DATABASE_URL;

const A = "school-a";
const DRIZZLE = fileURLToPath(new URL("../drizzle", import.meta.url));

/** A copy of the migration folder that stops at 0014: the 0015
 *  SQL and snapshot are left out and the journal is trimmed. */
function folderBefore0015(): string {
  const dir = mkdtempSync(join(tmpdir(), "sm-drizzle-before-0015-"));
  cpSync(DRIZZLE, dir, { recursive: true });
  rmSync(join(dir, "0015_naive_wraith.sql"));
  rmSync(join(dir, "meta", "0015_snapshot.json"));
  const journal = JSON.parse(readFileSync(join(dir, "meta", "_journal.json"), "utf8")) as {
    entries: { idx: number }[];
  };
  journal.entries = journal.entries.filter((entry) => entry.idx <= 14);
  writeFileSync(join(dir, "meta", "_journal.json"), JSON.stringify(journal, null, 2));
  return dir;
}

describe.skipIf(!url)("schedule audience migration (Issue #163)", () => {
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

    const insertItem = (id: string, key: string, visibility: string) =>
      raw`
        insert into item_definitions (
          school_id, id, key, name, value_type, granularity, default_visibility
        ) values (${A}, ${id}, ${key}, ${key}, 'text', 'day', ${visibility})
      `;
    await insertItem("item-guardian", "lunch", "guardian");
    await insertItem("item-student", "dismissal", "student");
    await insertItem("item-staff-only", "cleaning", "staff_only");
    await insertItem("item-public", "notice", "public");

    const insertView = (id: string, name: string, audience: string) =>
      raw`
        insert into view_definitions (
          school_id, id, name, layout, audience, period_scope
        ) values (${A}, ${id}, ${name}, 'month_rows', ${audience}, 'month')
      `;
    await insertView("view-guardian", "保護者用月表", "guardian");
    await insertView("view-student", "生徒用月表", "student");
    await insertView("view-staff", "職員用月表", "staff");

    // A token already handed out for the guardian view.
    await raw`
      insert into public_view_tokens (school_id, id, view_definition_id, token_hash, created_by)
      values (${A}, 'tok-1', 'view-guardian', 'hash-1', 'person-admin')
    `;
  });

  afterAll(async () => {
    rmSync(beforeDir, { recursive: true, force: true });
    await raw.end();
    await queryClient.end();
  });

  it("rewrites items and views to family; the issued token still names its view", async () => {
    await runMigrations(db);

    const items = await raw`
      select id, default_visibility from item_definitions where school_id = ${A} order by id
    `;
    expect(items.map((r) => [r["id"], r["default_visibility"]])).toEqual([
      ["item-guardian", "family"],
      ["item-public", "public"],
      ["item-staff-only", "staff_only"],
      ["item-student", "family"],
    ]);

    const views = await raw`
      select id, audience from view_definitions where school_id = ${A} order by id
    `;
    expect(views.map((r) => [r["id"], r["audience"]])).toEqual([
      ["view-guardian", "family"],
      ["view-staff", "staff"],
      ["view-student", "family"],
    ]);

    // The token row is untouched and still resolves to its view,
    // whose audience is now family — a public audience, so the
    // URL keeps answering.
    const tokens = await raw`
      select id, view_definition_id from public_view_tokens where school_id = ${A}
    `;
    expect(tokens.map((r) => [r["id"], r["view_definition_id"]])).toEqual([
      ["tok-1", "view-guardian"],
    ]);

    // The checks are live afterwards: neither old value goes in.
    await expect(
      raw`
        insert into item_definitions (
          school_id, id, key, name, value_type, granularity, default_visibility
        ) values (${A}, 'item-after', 'after', 'after', 'text', 'day', 'guardian')
      `,
    ).rejects.toThrow(/item_definitions_visibility_check/);
    await expect(
      raw`
        insert into view_definitions (
          school_id, id, name, layout, audience, period_scope
        ) values (${A}, 'view-after', '後の表', 'month_rows', 'student', 'month')
      `,
    ).rejects.toThrow(/view_definitions_audience_check/);
  });
});
