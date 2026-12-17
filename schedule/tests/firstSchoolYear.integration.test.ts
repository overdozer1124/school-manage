import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "../src/db/client.js";
import { getFirstSchoolYear } from "../src/db/firstSchoolYear.js";
import { runMigrations } from "../src/db/migrate.js";

// The year list's lower end (Issue #252 論点3): the bootstrap
// reports the oldest school year this product holds a dated
// record in — the daily values, duty assignments, per-day
// entry orders, month notes and publications count, each in
// the April-start reckoning, and another school's records
// never do.
const url = process.env.SCHEDULE_DATABASE_URL;
const SCHOOL = "school-fsy";
const OTHER = "school-fsy-other";

describe.skipIf(!url)("the first school year (Issue #252)", () => {
  let queryClient: ReturnType<typeof postgres>;
  let db: Db;
  let sql: ReturnType<typeof postgres>;

  beforeAll(async () => {
    const admin = postgres(url as string, { max: 1 });
    await admin.unsafe("drop schema public cascade");
    await admin.unsafe("create schema public");
    await admin.unsafe("drop schema if exists drizzle cascade");
    await admin.end();

    const created = createDb(url);
    db = created.db;
    queryClient = created.queryClient;
    await runMigrations(db);
    sql = postgres(url as string, { max: 1 });
  });

  afterAll(async () => {
    await sql?.end();
    await queryClient?.end();
  });

  it("is null while the school holds no dated record", async () => {
    expect(await getFirstSchoolYear(db, SCHOOL)).toBeNull();
  });

  it("follows the oldest dated record, in the April-start reckoning", async () => {
    // The masters the dated rows belong to (their foreign
    // keys), seeded bare.
    await sql`
      insert into item_definitions (school_id, id, key, name, value_type, granularity, default_visibility)
      values (${SCHOOL}, 'item-1', 'lunch', '給食', 'text', 'day', 'staff_only')`;
    await sql`
      insert into duty_definitions (school_id, id, name, granularity, applicable_period)
      values (${SCHOOL}, 'duty-1', '日番', 'day', 'all_year')`;
    await sql`
      insert into view_definitions (school_id, id, name, layout, audience, period_scope)
      values (${SCHOOL}, 'view-1', '職員用月表', 'month_rows', 'staff', 'month')`;
    await sql`
      insert into daily_values (school_id, id, date, item_definition_id, created_by, updated_by)
      values (${SCHOOL}, 'dv-1', '2025-05-10', 'item-1', 'user-1', 'user-1')`;
    expect(await getFirstSchoolYear(db, SCHOOL)).toBe(2025);

    // A February duty assignment stands in the same school
    // year (2025), not in 2026.
    await sql`
      insert into duty_assignments (school_id, id, duty_definition_id, date, created_by, updated_by)
      values (${SCHOOL}, 'da-1', 'duty-1', '2026-02-01', 'user-1', 'user-1')`;
    expect(await getFirstSchoolYear(db, SCHOOL)).toBe(2025);

    // A month note from an older year moves the lower end.
    await sql`
      insert into view_month_notes (school_id, view_definition_id, month)
      values (${SCHOOL}, 'view-1', '2024-11')`;
    expect(await getFirstSchoolYear(db, SCHOOL)).toBe(2024);

    // Newer records — an entry order and a publication —
    // leave the lower end where it stands.
    await sql`
      insert into day_entry_orders (school_id, date, subject_kind, subject_id, position)
      values (${SCHOOL}, '2026-12-01', 'event', 'ev-1', 0)`;
    await sql`
      insert into publications (school_id, id, view_definition_id, target_month, version_label, published_by, print_settings, document_html)
      values (${SCHOOL}, 'pub-1', 'view-1', '2027-02', 'v1', 'user-1', '{}', '<html></html>')`;
    expect(await getFirstSchoolYear(db, SCHOOL)).toBe(2024);
  });

  it("counts only the school's own records", async () => {
    await sql`
      insert into item_definitions (school_id, id, key, name, value_type, granularity, default_visibility)
      values (${OTHER}, 'item-1', 'lunch', '給食', 'text', 'day', 'staff_only')`;
    await sql`
      insert into daily_values (school_id, id, date, item_definition_id, created_by, updated_by)
      values (${OTHER}, 'dv-9', '2020-04-01', 'item-1', 'user-1', 'user-1')`;
    expect(await getFirstSchoolYear(db, OTHER)).toBe(2020);
    expect(await getFirstSchoolYear(db, SCHOOL)).toBe(2024);
  });
});
