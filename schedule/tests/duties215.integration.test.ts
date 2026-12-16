import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type AuthContext, type Role } from "@school-manage/platform-client";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { createDutyActions } from "../src/duties/actions.js";
import { deriveDutyWarningsForRange } from "../src/duties/conflicts.js";
import type {
  DutyCalendarDay,
  DutyPlatformSource,
  DutyStaffEntry,
} from "../src/duties/platformSource.js";

// Issue #215: duties follow the day types. school_days places a
// duty only on days pupils come to school, judged by the table's
// rule (record → holiday list → weekday); seasons carry their
// own rosters and granularities; the rebuild re-lays the
// automatic rows when a day type changes; the warnings name the
// rows the day types left behind. The platform is a fake source
// whose records and holiday list each test arranges.
const url = process.env.SCHEDULE_DATABASE_URL;

type DutyActions = ReturnType<typeof createDutyActions>;

function auth(schoolId: string, role: Role): AuthContext {
  return {
    userId: `user-${schoolId}`,
    schoolId,
    role,
    isSuperAdmin: false,
    personId: null,
    teacherId: null,
    schoolType: null,
  };
}

const TEACHERS = Array.from({ length: 22 }, (_, i) => ({
  id: `t${String(i + 1).padStart(2, "0")}`,
  active: true,
})) satisfies DutyStaffEntry[];

/** Per-school fake calendar state, arranged by the tests. */
const recordsBySchool = new Map<string, Map<string, string>>();
const holidaysBySchool = new Map<string, string[]>();

function setRecords(schoolId: string, entries: [string, string][]) {
  recordsBySchool.set(schoolId, new Map(entries));
}
function recordRange(schoolId: string, from: string, to: string, dayType: string) {
  const map = recordsBySchool.get(schoolId) ?? new Map<string, string>();
  for (let d = from; d <= to; d = nextDay(d)) map.set(d, dayType);
  recordsBySchool.set(schoolId, map);
}

const fakePlatform: DutyPlatformSource = {
  async listStaff() {
    return TEACHERS;
  },
  async listCalendarDays(schoolId, range) {
    const days: DutyCalendarDay[] = [];
    for (const [date, dayType] of recordsBySchool.get(schoolId) ?? []) {
      if (date >= range.from && date <= range.to) {
        days.push({ date, dayType: dayType as DutyCalendarDay["dayType"], dayScheduleId: null });
      }
    }
    return days.sort((a, b) => a.date.localeCompare(b.date));
  },
  async listAbsences() {
    return [];
  },
  async listTerms() {
    return [];
  },
  async listDayPatterns() {
    return [];
  },
  async listHolidays(schoolId, range) {
    return (holidaysBySchool.get(schoolId) ?? [])
      .filter((date) => date >= range.from && date <= range.to)
      .map((date) => ({ date }));
  },
  async listLeaveSlots() {
    return [];
  },
};

function nextDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  const mm = String(next.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(next.getUTCDate()).padStart(2, "0");
  return `${next.getUTCFullYear()}-${mm}-${dd}`;
}

const cellMap = (cells: { date: string; slot: string; personId: string | null }[]) =>
  Object.fromEntries(cells.map((c) => [`${c.date}/${c.slot}`, c.personId]));

describe.skipIf(!url)("schedule duties follow the day types (Issue #215)", () => {
  let queryClient: ReturnType<typeof postgres>;
  let db: Db;
  let duties: DutyActions;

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
    duties = createDutyActions(db, fakePlatform);
  });

  afterAll(async () => {
    await queryClient.end();
  });

  it("school_days: the preview skips weekends and holiday-listed days, without consuming their turns", async () => {
    const S = "school-215-days";
    const admin = auth(S, "Admin");
    holidaysBySchool.set(S, ["2027-01-01"]);
    setRecords(S, [["2027-01-07", "event_day"]]);
    const def = await duties.upsertDutyDefinition.run(admin, {
      id: "duty-215-days",
      name: "日番",
      granularity: "day",
      applicablePeriod: "school_days",
      rotation: { personIds: ["t01", "t02", "t03"], changeWeekdays: null },
    });
    const plan = await duties.previewRotation.run(admin, {
      dutyDefinitionId: def.id,
      from: "2027-01-01",
      to: "2027-01-10",
    });
    // 01-01 is on the holiday list, 01-02/03 and 01-09/10 are
    // weekends; the event day 01-07 still takes a duty.
    expect(cellMap(plan)).toEqual({
      "2027-01-04/all_day": "t01",
      "2027-01-05/all_day": "t02",
      "2027-01-06/all_day": "t03",
      "2027-01-07/all_day": "t01",
      "2027-01-08/all_day": "t02",
    });
  });

  it("long_vacation_only: a holiday-listed day inside the vacation is skipped too", async () => {
    const S = "school-215-lv";
    const admin = auth(S, "Admin");
    // The closed day stands on the holiday list only, with no
    // day record of its own — the production shape, where the
    // recorded type would otherwise win (the table's rule).
    recordRange(S, "2027-01-04", "2027-01-05", "long_vacation");
    recordRange(S, "2027-01-07", "2027-01-08", "long_vacation");
    holidaysBySchool.set(S, ["2027-01-06"]);
    const def = await duties.upsertDutyDefinition.run(admin, {
      id: "duty-215-lv",
      name: "日番",
      granularity: "day",
      applicablePeriod: "long_vacation_only",
      rotation: { personIds: ["t01", "t02"], changeWeekdays: null },
    });
    const plan = await duties.previewRotation.run(admin, {
      dutyDefinitionId: def.id,
      from: "2027-01-04",
      to: "2027-01-08",
    });
    expect(cellMap(plan)).toEqual({
      "2027-01-04/all_day": "t01",
      "2027-01-05/all_day": "t02",
      "2027-01-07/all_day": "t01",
      "2027-01-08/all_day": "t02",
    });
  });

  it("the summer scenario: 22 teachers, a lottery season in am/pm, and the normal list resuming where it stopped", async () => {
    const S = "school-215-summer";
    const admin = auth(S, "Admin");
    // The vacation is recorded day by day, except its closed
    // days: those stand on the holiday list only, as in
    // production.
    recordRange(S, "2026-07-21", "2026-08-10", "long_vacation");
    recordRange(S, "2026-08-18", "2026-08-31", "long_vacation");
    holidaysBySchool.set(S, [
      "2026-08-11",
      "2026-08-12",
      "2026-08-13",
      "2026-08-14",
      "2026-08-15",
      "2026-08-16",
      "2026-08-17",
    ]);
    const def = await duties.upsertDutyDefinition.run(admin, {
      id: "duty-215-summer",
      name: "日番",
      granularity: "day",
      applicablePeriod: "school_days",
      rotation: { personIds: TEACHERS.map((t) => t.id), changeWeekdays: null },
      periods: [
        {
          id: "period-215-summer",
          name: "夏休み",
          startsOn: "2026-07-21",
          endsOn: "2026-08-31",
          personIds: ["t05", "t09", "t13"],
          granularity: "am_pm",
        },
      ],
    });
    const plan = await duties.previewRotation.run(admin, {
      dutyDefinitionId: def.id,
      from: "2026-07-17",
      to: "2026-09-02",
    });
    const cells = cellMap(plan);
    // Before the break the normal list turns: Fri t01, Mon t02.
    expect(cells["2026-07-17/all_day"]).toBe("t01");
    expect(cells["2026-07-20/all_day"]).toBe("t02");
    // The season starts at its own list's first name, in am/pm.
    expect(cells["2026-07-21/am"]).toBe("t05");
    expect(cells["2026-07-21/pm"]).toBe("t09");
    expect(cells["2026-07-22/am"]).toBe("t13");
    expect(cells["2026-07-22/pm"]).toBe("t05");
    // No duty on the season's weekends or closed days.
    expect(cells["2026-07-25/am"]).toBeUndefined();
    expect(cells["2026-08-12/am"]).toBeUndefined();
    expect(cells["2026-08-12/pm"]).toBeUndefined();
    // After the break the normal list resumes from t03 — the
    // season did not consume its turns.
    expect(cells["2026-09-01/all_day"]).toBe("t03");
    expect(cells["2026-09-02/all_day"]).toBe("t04");

    const applied = await duties.applyRotation.run(admin, {
      dutyDefinitionId: def.id,
      from: "2026-07-17",
      to: "2026-09-02",
    });
    expect(applied.created).toBe(plan.length);
    const standing = await duties.getDutyAssignments.run(admin, {
      from: "2026-07-21",
      to: "2026-07-21",
      dutyDefinitionId: def.id,
    });
    expect(standing.map((a) => `${a.slot}:${a.personId}`).sort()).toEqual(["am:t05", "pm:t09"]);
  });

  it("seasons never overlap, and a season's roster names staff only", async () => {
    const S = "school-215-validate";
    const admin = auth(S, "Admin");
    await expect(
      duties.upsertDutyDefinition.run(admin, {
        id: "duty-215-overlap",
        name: "日番",
        granularity: "day",
        applicablePeriod: "school_days",
        periods: [
          {
            id: "p1",
            name: "夏休み",
            startsOn: "2026-07-21",
            endsOn: "2026-08-31",
            personIds: ["t01"],
            granularity: null,
          },
          {
            id: "p2",
            name: "お盆",
            startsOn: "2026-08-10",
            endsOn: "2026-08-17",
            personIds: ["t02"],
            granularity: null,
          },
        ],
      }),
    ).rejects.toThrow(/overlap/);
    await expect(
      duties.upsertDutyDefinition.run(admin, {
        id: "duty-215-stranger",
        name: "日番",
        granularity: "day",
        applicablePeriod: "school_days",
        periods: [
          {
            id: "p1",
            name: "夏休み",
            startsOn: "2026-07-21",
            endsOn: "2026-08-31",
            personIds: ["nobody"],
            granularity: null,
          },
        ],
      }),
    ).rejects.toThrow(/not staff/);
  });

  it("a manual slot must fit the granularity in force on that date", async () => {
    const S = "school-215-summer";
    const admin = auth(S, "Admin");
    // Inside the am/pm season an am slot is fine…
    const inSeason = await duties.setDutyAssignment.run(admin, {
      dutyDefinitionId: "duty-215-summer",
      date: "2026-07-23",
      slot: "am",
      personId: "t09",
    });
    expect(inSeason.slot).toBe("am");
    // …outside it, the definition's day granularity rules.
    await expect(
      duties.setDutyAssignment.run(admin, {
        dutyDefinitionId: "duty-215-summer",
        date: "2026-09-03",
        slot: "am",
        personId: "t09",
      }),
    ).rejects.toThrow(/does not fit granularity/);
  });

  it("the rebuild re-lays the automatic rows when a day stops being a school day, and leaves manual rows standing", async () => {
    const S = "school-215-rebuild";
    const admin = auth(S, "Admin");
    const def = await duties.upsertDutyDefinition.run(admin, {
      id: "duty-215-rebuild",
      name: "日番",
      granularity: "day",
      applicablePeriod: "school_days",
      rotation: { personIds: ["t01", "t02", "t03"], changeWeekdays: null },
    });
    await duties.applyRotation.run(admin, {
      dutyDefinitionId: def.id,
      from: "2027-01-04",
      to: "2027-01-08",
    });
    // A manual row after the generated range: it stands as
    // history and consumes its turn.
    await duties.setDutyAssignment.run(admin, {
      dutyDefinitionId: def.id,
      date: "2027-01-11",
      slot: "all_day",
      personId: "t03",
    });
    // Wednesday becomes a day off.
    setRecords(S, [["2027-01-06", "closed_day"]]);
    const result = await duties.rebuildDutyAssignments.run(admin, {
      dutyDefinitionId: def.id,
    });
    expect(result.totals).toEqual({ created: 0, updated: 2, removed: 1 });
    const standing = await duties.getDutyAssignments.run(admin, {
      from: "2027-01-04",
      to: "2027-01-11",
      dutyDefinitionId: def.id,
    });
    expect(Object.fromEntries(standing.map((a) => [a.date, `${a.personId}:${a.origin}`]))).toEqual({
      "2027-01-04": "t01:auto",
      "2027-01-05": "t02:auto",
      "2027-01-07": "t03:auto",
      "2027-01-08": "t01:auto",
      "2027-01-11": "t03:manual",
    });
    // A second rebuild with nothing changed moves nothing.
    const again = await duties.rebuildDutyAssignments.run(admin, {
      dutyDefinitionId: def.id,
    });
    expect(again.totals).toEqual({ created: 0, updated: 0, removed: 0 });
  });

  it("the warnings name a manual row left on a day off, a near duplicate, and an unrecorded season", async () => {
    const S = "school-215-warn";
    const admin = auth(S, "Admin");
    setRecords(S, [["2027-01-06", "closed_day"]]);
    const def = await duties.upsertDutyDefinition.run(admin, {
      id: "duty-215-warn",
      name: "日番",
      granularity: "day",
      applicablePeriod: "school_days",
      rotation: { personIds: ["t01", "t02"], changeWeekdays: null },
      periods: [
        {
          id: "period-215-warn",
          name: "冬休み",
          startsOn: "2027-02-01",
          endsOn: "2027-02-05",
          personIds: ["t01"],
          granularity: null,
        },
      ],
    });
    // A manual row on the day that is a day off.
    await duties.setDutyAssignment.run(admin, {
      dutyDefinitionId: def.id,
      date: "2027-01-06",
      slot: "all_day",
      personId: "t01",
    });
    // A manual row on Monday for t02; the rotation then puts
    // t02 on Tuesday automatically (the manual day consumed
    // t01's turn) — the near-duplicate warning.
    await duties.setDutyAssignment.run(admin, {
      dutyDefinitionId: def.id,
      date: "2027-01-04",
      slot: "all_day",
      personId: "t02",
    });
    await duties.applyRotation.run(admin, {
      dutyDefinitionId: def.id,
      from: "2027-01-04",
      to: "2027-01-05",
    });

    const warnings = await deriveDutyWarningsForRange(db, fakePlatform, S, {
      from: "2027-01-01",
      to: "2027-02-28",
    });
    const mine = warnings.filter((w) => w.dutyDefinitionId === def.id);
    expect(mine).toContainEqual(
      expect.objectContaining({
        kind: "manual_on_day_off",
        date: "2027-01-06",
        personId: "t01",
      }),
    );
    expect(mine).toContainEqual(
      expect.objectContaining({
        kind: "manual_near_duplicate",
        date: "2027-01-05",
        personId: "t02",
      }),
    );
    expect(mine).toContainEqual(
      expect.objectContaining({
        kind: "period_not_recorded",
        periodName: "冬休み",
        date: "2027-02-01",
        dayCount: 5,
      }),
    );
  });
});
