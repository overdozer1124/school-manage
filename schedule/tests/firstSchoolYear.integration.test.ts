import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "../src/db/client.js";
import { getFirstSchoolYear } from "../src/db/firstSchoolYear.js";
import { runMigrations } from "../src/db/migrate.js";

// The year list's lower end (Issue #252 論点3): the bootstrap
// reports the oldest school year with a dated record — the
// daily values, duty assignments, per-day entry orders, month
// notes and publications count, and so do the platform's
// events and absences, whose oldest date the bootstrap hands
// in (Issue #252 review; ODN's decision, 2026-12-17, that
// they count too) — each in the April-start reckoning, and
// another school's records never do.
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
    expect(await getFirstSchoolYear(db, SCHOOL, null)).toBeNull();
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
    expect(await getFirstSchoolYear(db, SCHOOL, null)).toBe(2025);

    // A February duty assignment stands in the same school
    // year (2025), not in 2026.
    await sql`
      insert into duty_assignments (school_id, id, duty_definition_id, date, created_by, updated_by)
      values (${SCHOOL}, 'da-1', 'duty-1', '2026-02-01', 'user-1', 'user-1')`;
    expect(await getFirstSchoolYear(db, SCHOOL, null)).toBe(2025);

    // A month note from an older year moves the lower end.
    await sql`
      insert into view_month_notes (school_id, view_definition_id, month)
      values (${SCHOOL}, 'view-1', '2024-11')`;
    expect(await getFirstSchoolYear(db, SCHOOL, null)).toBe(2024);

    // Newer records — an entry order and a publication —
    // leave the lower end where it stands.
    await sql`
      insert into day_entry_orders (school_id, date, subject_kind, subject_id, position)
      values (${SCHOOL}, '2026-12-01', 'event', 'ev-1', 0)`;
    await sql`
      insert into publications (school_id, id, view_definition_id, target_month, version_label, published_by, print_settings, document_html)
      values (${SCHOOL}, 'pub-1', 'view-1', '2027-02', 'v1', 'user-1', '{}', '<html></html>')`;
    expect(await getFirstSchoolYear(db, SCHOOL, null)).toBe(2024);
  });

  it("counts only the school's own records", async () => {
    await sql`
      insert into item_definitions (school_id, id, key, name, value_type, granularity, default_visibility)
      values (${OTHER}, 'item-1', 'lunch', '給食', 'text', 'day', 'staff_only')`;
    await sql`
      insert into daily_values (school_id, id, date, item_definition_id, created_by, updated_by)
      values (${OTHER}, 'dv-9', '2020-04-01', 'item-1', 'user-1', 'user-1')`;
    expect(await getFirstSchoolYear(db, OTHER, null)).toBe(2020);
    expect(await getFirstSchoolYear(db, SCHOOL, null)).toBe(2024);
  });

  it("counts the platform's oldest date too (Issue #252 review)", async () => {
    // The school's own oldest record stands in 2024 (the
    // month note above); a platform event from an older year
    // moves the lower end to its year.
    expect(await getFirstSchoolYear(db, SCHOOL, "2023-05-01")).toBe(2023);
    // A newer platform date leaves the school's own lower
    // end where it stands.
    expect(await getFirstSchoolYear(db, SCHOOL, "2026-01-15")).toBe(2024);
    // A school with no records of its own takes the
    // platform's year as it stands.
    expect(await getFirstSchoolYear(db, "school-fsy-none", "2022-08-01")).toBe(2022);
    expect(await getFirstSchoolYear(db, "school-fsy-none", null)).toBeNull();
  });

  it("stands on the April boundary: March ends a year, April opens one", async () => {
    expect(await getFirstSchoolYear(db, "school-fsy-none", "2026-03-31")).toBe(2025);
    expect(await getFirstSchoolYear(db, "school-fsy-none", "2026-04-01")).toBe(2026);
  });

  it("counts each kind of dated record on its own", async () => {
    // Every kind alone, dated 2022-02-15 — February, so its
    // school year is 2021 — sets the lower end by itself.
    const kinds: Record<string, (school: string) => Promise<void>> = {
      daily: async (school) => {
        await sql`
          insert into item_definitions (school_id, id, key, name, value_type, granularity, default_visibility)
          values (${school}, 'item-1', 'lunch', '給食', 'text', 'day', 'staff_only')`;
        await sql`
          insert into daily_values (school_id, id, date, item_definition_id, created_by, updated_by)
          values (${school}, 'dv-1', '2022-02-15', 'item-1', 'user-1', 'user-1')`;
      },
      duty: async (school) => {
        await sql`
          insert into duty_definitions (school_id, id, name, granularity, applicable_period)
          values (${school}, 'duty-1', '日番', 'day', 'all_year')`;
        await sql`
          insert into duty_assignments (school_id, id, duty_definition_id, date, created_by, updated_by)
          values (${school}, 'da-1', 'duty-1', '2022-02-15', 'user-1', 'user-1')`;
      },
      order: async (school) => {
        await sql`
          insert into day_entry_orders (school_id, date, subject_kind, subject_id, position)
          values (${school}, '2022-02-15', 'event', 'ev-1', 0)`;
      },
      note: async (school) => {
        await sql`
          insert into view_definitions (school_id, id, name, layout, audience, period_scope)
          values (${school}, 'view-1', '職員用月表', 'month_rows', 'staff', 'month')`;
        await sql`
          insert into view_month_notes (school_id, view_definition_id, month)
          values (${school}, 'view-1', '2022-02')`;
      },
      publication: async (school) => {
        await sql`
          insert into view_definitions (school_id, id, name, layout, audience, period_scope)
          values (${school}, 'view-1', '職員用月表', 'month_rows', 'staff', 'month')`;
        await sql`
          insert into publications (school_id, id, view_definition_id, target_month, version_label, published_by, print_settings, document_html)
          values (${school}, 'pub-1', 'view-1', '2022-02', 'v1', 'user-1', '{}', '<html></html>')`;
      },
    };
    for (const [kind, seed] of Object.entries(kinds)) {
      const school = `school-fsy-kind-${kind}`;
      await seed(school);
      expect(await getFirstSchoolYear(db, school, null)).toBe(2021);
    }
  });
});
