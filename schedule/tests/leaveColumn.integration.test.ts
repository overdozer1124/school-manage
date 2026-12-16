import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asc, eq } from "drizzle-orm";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { itemDefinitions, viewColumns, viewDefinitions } from "../src/db/schema.js";
import { runLeaveColumn } from "../src/setup/setupLeaveColumn.js";

// Operator command tests (Issue #217): setup:leave-column adds
// the 休暇 item and, in every staff view that carries a 職員動静
// column, a leave column immediately right of it — for schools
// set up before the leave column joined the standard
// configuration. The command is idempotent and its --dry-run
// writes nothing. Runs only when SCHEDULE_DATABASE_URL is set
// (vitest.config.ts points it at the test database).
const url = process.env.SCHEDULE_DATABASE_URL;

const SCHOOL = "school-lc";

describe.skipIf(!url)("setup:leave-column (Issue #217)", () => {
  let db: Db;
  let queryClient: ReturnType<typeof postgres>;

  async function seedItem(id: string, key: string, name: string, sort: number): Promise<void> {
    await db.insert(itemDefinitions).values({
      schoolId: SCHOOL,
      id,
      key,
      name,
      valueType: "event_list",
      granularity: "day",
      defaultVisibility: "staff_only",
      sort,
    });
  }

  async function seedView(
    id: string,
    name: string,
    audience: string,
    columns: { id: string; sourceKind: string; itemDefinitionId: string | null; sort: number }[],
  ): Promise<void> {
    await db.insert(viewDefinitions).values({
      schoolId: SCHOOL,
      id,
      name,
      layout: "month_rows",
      audience,
      periodScope: "month",
    });
    for (const column of columns) {
      await db.insert(viewColumns).values({ schoolId: SCHOOL, viewDefinitionId: id, ...column });
    }
  }

  async function columnsOf(viewId: string) {
    return db
      .select()
      .from(viewColumns)
      .where(eq(viewColumns.schoolId, SCHOOL))
      .orderBy(asc(viewColumns.sort))
      .then((rows) => rows.filter((r) => r.viewDefinitionId === viewId));
  }

  async function itemsOf() {
    return db.select().from(itemDefinitions).where(eq(itemDefinitions.schoolId, SCHOOL));
  }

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

    // A school set up before Issue #217: the staff items and
    // views exist, the leave item and column do not.
    await seedItem("item-lunch-x", "lunch", "給食", 2);
    await seedItem("item-staff-movement", "staff_movement", "職員動静", 8);
    await seedItem("item-deadline", "deadline", "〆切", 9);
    await seedView("view-month-staff", "職員用月表", "staff", [
      { id: "col-events", sourceKind: "event_category", itemDefinitionId: null, sort: 1 },
      { id: "col-lunch", sourceKind: "daily_item", itemDefinitionId: "item-lunch-x", sort: 2 },
      { id: "col-deadline", sourceKind: "daily_item", itemDefinitionId: "item-deadline", sort: 7 },
      {
        id: "col-movement",
        sourceKind: "daily_item",
        itemDefinitionId: "item-staff-movement",
        sort: 8,
      },
    ]);
    // A second staff view whose 職員動静 column is not last: the
    // column after it must move one step right for the leave
    // column to stand immediately right of 職員動静.
    await seedView("view-week-staff", "職員用週表（2週間）", "staff", [
      { id: "col-w-events", sourceKind: "event_category", itemDefinitionId: null, sort: 1 },
      {
        id: "col-w-movement",
        sourceKind: "daily_item",
        itemDefinitionId: "item-staff-movement",
        sort: 3,
      },
      {
        id: "col-w-deadline",
        sourceKind: "daily_item",
        itemDefinitionId: "item-deadline",
        sort: 4,
      },
    ]);
    // A family view carries no 職員動静 column: untouched.
    await seedView("view-month-guardian", "保護者用月表", "family", [
      { id: "col-g-events", sourceKind: "event_category", itemDefinitionId: null, sort: 1 },
      { id: "col-g-lunch", sourceKind: "daily_item", itemDefinitionId: "item-lunch-x", sort: 2 },
    ]);
  });

  afterAll(async () => {
    await queryClient.end();
  });

  it("a dry run reports the item and the columns, and writes nothing", async () => {
    const result = await runLeaveColumn(db, SCHOOL, { dryRun: true });
    expect(result.item.action).toBe("insert");
    expect(
      result.views
        .filter((v) => v.action === "insert")
        .map((v) => v.viewId)
        .sort(),
    ).toEqual(["view-month-staff", "view-week-staff"]);
    expect(result.views.find((v) => v.viewId === "view-month-guardian")?.action).toBe(
      "no_staff_movement",
    );
    expect((await itemsOf()).map((i) => i.key)).not.toContain("leave");
    expect(await columnsOf("view-month-staff")).toHaveLength(4);
    expect(await columnsOf("view-week-staff")).toHaveLength(3);
  });

  it("adds the leave item and a leave column right of 職員動静 in each staff view", async () => {
    const result = await runLeaveColumn(db, SCHOOL, {});
    expect(result.item.action).toBe("insert");
    const items = await itemsOf();
    const leave = items.find((i) => i.key === "leave");
    expect(leave).toMatchObject({
      name: "休暇",
      valueType: "event_list",
      defaultVisibility: "staff_only",
    });

    const month = await columnsOf("view-month-staff");
    expect(month.map((c) => [c.itemDefinitionId, c.sort])).toEqual([
      [null, 1],
      ["item-lunch-x", 2],
      ["item-deadline", 7],
      ["item-staff-movement", 8],
      [leave?.id, 9],
    ]);

    const week = await columnsOf("view-week-staff");
    expect(week.map((c) => [c.itemDefinitionId, c.sort])).toEqual([
      [null, 1],
      ["item-staff-movement", 3],
      [leave?.id, 4],
      // The 〆切 column moved one step right to make room.
      ["item-deadline", 5],
    ]);

    expect(await columnsOf("view-month-guardian")).toHaveLength(2);
  });

  it("running it again adds nothing", async () => {
    const result = await runLeaveColumn(db, SCHOOL, {});
    expect(result.item.action).toBe("existing");
    expect(result.views.every((v) => v.action !== "insert")).toBe(true);
    expect((await itemsOf()).filter((i) => i.key === "leave")).toHaveLength(1);
    expect(await columnsOf("view-month-staff")).toHaveLength(5);
    expect(await columnsOf("view-week-staff")).toHaveLength(4);
  });

  it("reports the type of an existing leave item, so a non-event_list item is visible in the output", async () => {
    // A school whose leave item was made by hand with another
    // type: the column would not act as a leave column, so the
    // result names the item's type for the command to print
    // (Issue #217 review, 任意).
    const school = "school-lc2";
    await db.insert(itemDefinitions).values({
      schoolId: school,
      id: "item-leave-symbol",
      key: "leave",
      name: "休暇",
      valueType: "symbol",
      granularity: "day",
      defaultVisibility: "staff_only",
      sort: 1,
    });
    const result = await runLeaveColumn(db, school, { dryRun: true });
    expect(result.item.action).toBe("existing");
    expect(result.item.valueType).toBe("symbol");
  });

  it("adds the leave column under a suffixed id when the planned id is already taken", async () => {
    // A column already holding the id the command would use
    // (`${viewId}-leave`), bound to another item: the insert
    // must not fail on the key — the new column takes the next
    // free suffix, as the item's id already does (Issue #217
    // review, 任意).
    const school = "school-lc3";
    await db.insert(itemDefinitions).values([
      {
        schoolId: school,
        id: "item-lc3-movement",
        key: "staff_movement",
        name: "職員動静",
        valueType: "event_list",
        granularity: "day",
        defaultVisibility: "staff_only",
        sort: 1,
      },
      {
        schoolId: school,
        id: "item-lc3-lunch",
        key: "lunch",
        name: "給食",
        valueType: "symbol",
        granularity: "day",
        defaultVisibility: "family",
        sort: 2,
      },
    ]);
    await db.insert(viewDefinitions).values({
      schoolId: school,
      id: "view-lc3-staff",
      name: "職員用月表",
      layout: "month_rows",
      audience: "staff",
      periodScope: "month",
    });
    await db.insert(viewColumns).values([
      {
        schoolId: school,
        id: "view-lc3-staff-leave",
        viewDefinitionId: "view-lc3-staff",
        sourceKind: "daily_item",
        itemDefinitionId: "item-lc3-lunch",
        sort: 1,
      },
      {
        schoolId: school,
        id: "col-lc3-movement",
        viewDefinitionId: "view-lc3-staff",
        sourceKind: "daily_item",
        itemDefinitionId: "item-lc3-movement",
        sort: 2,
      },
    ]);
    const result = await runLeaveColumn(db, school, {});
    expect(result.views.find((v) => v.viewId === "view-lc3-staff")?.action).toBe("insert");
    const columns = await db
      .select()
      .from(viewColumns)
      .where(eq(viewColumns.schoolId, school))
      .orderBy(asc(viewColumns.sort));
    expect(columns.map((c) => [c.id, c.itemDefinitionId, c.sort])).toEqual([
      ["view-lc3-staff-leave", "item-lc3-lunch", 1],
      ["col-lc3-movement", "item-lc3-movement", 2],
      ["view-lc3-staff-leave-2", result.item.id, 3],
    ]);
  });
});
