import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type AuthContext, type Role } from "@school-manage/platform-client";
import {
  eventInRange,
  filterVisible,
  forAudience,
  type Audience,
} from "@school-manage/calendar-types";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { createDefinitionActions } from "../src/definitions/actions.js";
import { createDailyValueActions } from "../src/dailyValues/actions.js";
import { createDutyActions } from "../src/duties/actions.js";
import type { DutyAbsenceEntry, DutyPlatformSource } from "../src/duties/platformSource.js";
import { createEventActions } from "../src/events/actions.js";
import { getFirstSchoolYear } from "../src/db/firstSchoolYear.js";
import { createRangeActions } from "../src/range/actions.js";
import { createViewActions } from "../src/views/actions.js";
import { createPlatformApiClient } from "../src/platformClient.js";

// Range read tests (Issue #33): getRange bundles, per date, the
// platform's calendar (read from a fake platform that applies the
// real API's audience filter and absence privacy shaping) with this
// database's daily values, duty assignments and additional items;
// getBootstrap gathers the definitions and masters a screen starts
// with. The privacy judgments stay the platform's — the fake shapes
// its answers the way the real platform does, and the tests check
// that the shapes pass through untouched.
const url = process.env.SCHEDULE_DATABASE_URL;

const COOKIE = "platform_session=full-token";
/** Under this cookie the fake platform hands a colleague's leave
 *  back in its restricted shape (no purpose / note / subdivision),
 *  as it does for a reader who is neither Admin nor the person. */
const RESTRICTED_COOKIE = "platform_session=colleague-token";

const DATE = "2027-10-02";
const A = "school-a";
const B = "school-b";

type Record_ = Record<string, unknown>;

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const meta = { revision: 1, updatedBy: "user-a", updatedVia: "platform" };

class FakePlatform {
  /** How many times the absences list was asked for (Issue #69:
   *  a non-staff range must not ask at all). */
  absenceRequests = 0;
  /** The roles the fake /auth/me reports (Issue #130): the
   *  bootstrap's isSchoolAdmin follows Admin in either product. */
  meRoles: { product: string; role: string }[] = [{ product: "schedule", role: "Editor" }];
  /** When set, the earliest-date read answers 404, as the
   *  platform would before it grew the route (Issue #242
   *  review): the bootstrap must still answer. */
  failEarliest = false;
  days: Record_[] = [
    {
      ...meta,
      schoolId: A,
      id: "day-1",
      date: DATE,
      dayType: "event_day",
      dayTypeLabel: null,
      dayScheduleId: null,
      weekdaySwap: null,
      note: null,
    },
  ];
  holidays: Record_[] = [
    { ...meta, schoolId: A, id: "hol-1", date: DATE, name: "テスト休日", kind: "school_holiday" },
    // A weekday (Monday) on the holiday list with no recorded day:
    // the range must report it as a synthesized closed day.
    {
      ...meta,
      schoolId: A,
      id: "hol-2",
      date: "2027-10-04",
      name: "スポーツの日",
      kind: "national_holiday",
    },
  ];
  events = new Map<string, Record_>();
  absences = new Map<string, Record_>();
  masters: Record<string, Record_[]> = {
    staff: [{ id: "teacher-a1", name: "先生A", active: true }],
    grades: [{ id: "grade-1", name: "1年" }],
    "day-patterns": [{ id: "pattern-a", code: "A", name: "A日課" }],
  };
  /** The school's absence subdivisions, as the platform keeps
   *  them (Issue #25): the quick-entry popover's leave step reads
   *  them through the bootstrap (Issue #36). */
  subdivisions: Record_[] = [
    { id: "subdiv-annual", code: "leave", key: "annual", label: "年休" },
    { id: "subdiv-sick", code: "leave", key: "sick", label: "病休" },
  ];

  fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const raw = String(input).replace("http://platform.test", "");
    const [path, query = ""] = raw.split("?");
    const params = new URLSearchParams(query);
    const method = init?.method ?? "GET";
    const cookie = new Headers(init?.headers).get("cookie") ?? undefined;
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record_) : null;
    return Promise.resolve(this.route(method, path as string, params, body, cookie));
  };

  private route(
    method: string,
    path: string,
    params: URLSearchParams,
    body: Record_ | null,
    cookie?: string,
  ): Response {
    const from = params.get("from") ?? "";
    const to = params.get("to") ?? "";
    if (method === "GET" && path === "/platform/api/v1/calendar/days") {
      return jsonResponse(200, {
        items: this.days.filter((d) => (d.date as string) >= from && (d.date as string) <= to),
      });
    }
    if (method === "GET" && path === "/platform/api/v1/calendar/holidays") {
      return jsonResponse(200, {
        items: this.holidays.filter((h) => (h.date as string) >= from && (h.date as string) <= to),
      });
    }
    if (method === "GET" && path === "/platform/api/v1/calendar/events") {
      const audience = (params.get("audience") ?? "staff") as Audience;
      const inRange = [...this.events.values()].filter(
        (e) =>
          (params.get("includeMoved") === "1" &&
            typeof e.movedFrom === "string" &&
            e.movedFrom >= from &&
            e.movedFrom <= to) ||
          eventInRange(
            e as { datePrecision: "day"; startsOn: string | null; endsOn: string | null },
            from,
            to,
          ),
      );
      const visible = filterVisible(
        inRange as { visibility: "staff_only" }[],
        audience,
      ) as Record_[];
      const items = visible.map((event) => {
        if (audience === "staff") return event;
        const shaped = { ...(forAudience(event as { assignees: unknown[] }, audience) as Record_) };
        delete shaped.createdBy;
        delete shaped.updatedBy;
        return shaped;
      });
      return jsonResponse(200, { items });
    }
    if (method === "GET" && path === "/platform/api/v1/calendar/absences") {
      this.absenceRequests += 1;
      const items = [...this.absences.values()]
        .filter((a) => (a.fromDate as string) <= to && (a.toDate as string) >= from)
        .map((absence) => {
          if (cookie !== RESTRICTED_COOKIE || absence.kind !== "leave") return absence;
          const restricted = { ...absence };
          delete restricted.purpose;
          delete restricted.note;
          delete restricted.subdivisionKey;
          return restricted;
        });
      return jsonResponse(200, { items });
    }
    if (method === "POST" && path === "/platform/api/v1/calendar/events") {
      const record: Record_ = { ...(body ?? {}), revision: 1 };
      this.events.set(record.id as string, record);
      return jsonResponse(201, record);
    }
    if (method === "POST" && path === "/platform/api/v1/calendar/absences") {
      const record: Record_ = { ...(body ?? {}), revision: 1 };
      this.absences.set(record.id as string, record);
      return jsonResponse(201, record);
    }
    if (method === "GET" && path === "/platform/api/v1/auth/me") {
      return jsonResponse(200, {
        user: { id: "user-a", name: "先生A", email: "a@example.test" },
        school: { schoolId: A, name: "テスト学校", slug: "test" },
        // The schools the person may open (Issue #131): the fake
        // person belongs to both fixture schools.
        schools: [
          { schoolId: A, name: "テスト学校", slug: "test" },
          { schoolId: B, name: "テスト中学校", slug: "test-b" },
        ],
        teacherId: "teacher-a1",
        roles: this.meRoles,
      });
    }
    if (method === "GET" && path === "/platform/api/v1/calendar/earliest") {
      if (this.failEarliest) return jsonResponse(404, { error: "見つかりません" });
      // The platform's oldest dated record (Issue #252
      // review): the events' earliest start and the absences'
      // earliest first day, as the real route answers.
      const dated = [
        ...[...this.events.values()]
          .map((e) => e.startsOn)
          .filter((d): d is string => typeof d === "string"),
        ...[...this.absences.values()]
          .map((a) => a.fromDate)
          .filter((d): d is string => typeof d === "string"),
      ].sort();
      return jsonResponse(200, { earliest: dated[0] ?? null });
    }
    if (method === "GET" && path === "/platform/api/v1/calendar/absence-subdivisions") {
      return jsonResponse(200, { items: this.subdivisions });
    }
    const masters = /^\/platform\/api\/v1\/masters\/(.+)$/.exec(path);
    if (method === "GET" && masters) {
      return jsonResponse(200, { items: this.masters[masters[1] as string] ?? [] });
    }
    return jsonResponse(404, { error: "見つかりません" });
  }
}

/** The duty source's absences, rewritten by the conflict tests
 *  (Issue #69) as absences come and go, and how often the source
 *  was asked for them. */
let dutyAbsences: DutyAbsenceEntry[] = [];
let dutyAbsenceCalls = 0;

const dutySource: DutyPlatformSource = {
  async listStaff() {
    return [
      { id: "teacher-a1", active: true },
      { id: "teacher-a2", active: true },
      { id: "teacher-a3", active: true },
    ];
  },
  async listCalendarDays() {
    return [];
  },
  async listAbsences(_schoolId, range) {
    dutyAbsenceCalls += 1;
    return dutyAbsences.filter((a) => a.fromDate <= range.to && a.toDate >= range.from);
  },
  async listTerms() {
    return [];
  },
  async listDayPatterns() {
    return [];
  },
  async listHolidays() {
    return [];
  },
  async listLeaveSlots() {
    return [];
  },
};

function auth(schoolId: string, role: Role, teacherId: string | null = null): AuthContext {
  return {
    userId: `user-${schoolId}`,
    schoolId,
    role,
    isSuperAdmin: false,
    personId: null,
    teacherId,
    schoolType: null,
  };
}

const eventPayload = (overrides: Record_): Record_ => ({
  kind: "event",
  kindLabel: null,
  datePrecision: "day",
  startsOn: DATE,
  endsOn: DATE,
  time: null,
  locationId: null,
  locationText: null,
  description: null,
  certainty: "confirmed",
  visibility: "family",
  targets: [],
  impacts: [],
  assignees: [{ personId: "teacher-a1", freeTextName: null, role: "担当" }],
  createdBy: "user-a",
  updatedBy: "user-a",
  ...overrides,
});

describe.skipIf(!url)("schedule range reads (getRange / getBootstrap)", () => {
  let queryClient: ReturnType<typeof postgres>;
  let range: ReturnType<typeof createRangeActions>;
  let dbHandle: Db;
  let platformClient: ReturnType<typeof createPlatformApiClient>;
  let fakePlatform: FakePlatform;
  let dutyActions: ReturnType<typeof createDutyActions>;

  beforeAll(async () => {
    const admin = postgres(url as string, { max: 1 });
    await admin.unsafe("drop schema public cascade");
    await admin.unsafe("create schema public");
    await admin.unsafe("drop schema if exists drizzle cascade");
    await admin.end();

    const created = createDb(url);
    const db: Db = created.db;
    dbHandle = db;
    queryClient = created.queryClient;
    await runMigrations(db);

    const fake = new FakePlatform();
    fakePlatform = fake;
    const client = createPlatformApiClient({
      baseUrl: "http://platform.test",
      fetchImpl: fake.fetch,
    });
    platformClient = client;
    range = createRangeActions(db, client, dutySource);
    const defs = createDefinitionActions(db);
    const daily = createDailyValueActions(db);
    const duties = createDutyActions(db, dutySource);
    dutyActions = duties;
    const events = createEventActions(db, client);
    const views = createViewActions(db);
    const adminA = auth(A, "Admin");

    // Definitions: a family-visible lunch item and a staff-only
    // note item (used for daily values and for event values alike).
    await defs.upsertItemDefinition.run(adminA, {
      id: "item-lunch",
      key: "lunch",
      name: "給食",
      valueType: "symbol",
      granularity: "day",
      defaultVisibility: "family",
      options: [
        { id: "opt-lunch-yes", code: "yes", label: "○", sort: 1 },
        { id: "opt-lunch-no", code: "no", label: "×", sort: 2 },
      ],
    });
    await defs.upsertItemDefinition.run(adminA, {
      id: "item-staff-note",
      key: "staff_note",
      name: "職員メモ",
      valueType: "text",
      granularity: "day",
      defaultVisibility: "staff_only",
    });
    // One registered place, for the quick-entry popover's
    // location step (Issue #36).
    await defs.upsertLocation.run(adminA, { id: "loc-gym", name: "体育館" });
    await defs.upsertTargetGroup.run(adminA, { id: "grp-club", key: "club", name: "部活動" });
    await defs.upsertTarget.run(adminA, {
      id: "tgt-soccer",
      targetGroupId: "grp-club",
      name: "サッカー部",
    });
    await defs.upsertItemDefinition.run(auth(B, "Admin"), {
      id: "item-lunch-b",
      key: "lunch",
      name: "給食",
      valueType: "symbol",
      granularity: "day",
      defaultVisibility: "family",
      options: [
        { id: "opt-lunch-b-yes", code: "yes", label: "○", sort: 1 },
        { id: "opt-lunch-b-no", code: "no", label: "×", sort: 2 },
      ],
    });

    // A duty definition and one manual assignment on DATE.
    await duties.upsertDutyDefinition.run(adminA, {
      id: "duty-day",
      name: "日直",
      granularity: "day",
      applicablePeriod: "all_year",
    });
    await duties.setDutyAssignment.run(adminA, {
      dutyDefinitionId: "duty-day",
      date: DATE,
      slot: "all_day",
      personId: "teacher-a1",
    });

    // Views: a staff view and a family view over the same columns.
    const columns = (prefix: string) => [
      { id: `${prefix}-lunch`, sourceKind: "daily_item" as const, itemDefinitionId: "item-lunch" },
      {
        id: `${prefix}-note`,
        sourceKind: "daily_item" as const,
        itemDefinitionId: "item-staff-note",
      },
      { id: `${prefix}-duty`, sourceKind: "duty" as const, dutyDefinitionId: "duty-day" },
    ];
    await views.upsertViewDefinition.run(adminA, {
      id: "view-staff",
      name: "職員用月表",
      layout: "month_rows",
      audience: "staff",
      periodScope: "month",
      columns: columns("col-staff"),
    });
    await views.upsertViewDefinition.run(adminA, {
      id: "view-guardian",
      name: "保護者用月表",
      layout: "month_rows",
      audience: "family",
      periodScope: "month",
      columns: columns("col-guardian"),
    });

    // Daily values on DATE (and school B's, which must not leak).
    const editorA = auth(A, "Editor");
    await daily.setDailyValue.run(editorA, {
      date: DATE,
      itemDefinitionId: "item-lunch",
      value: "yes",
    });
    await daily.setDailyValue.run(editorA, {
      date: DATE,
      itemDefinitionId: "item-staff-note",
      value: "職員だけのメモ",
    });
    await daily.setDailyValue.run(auth(B, "Editor"), {
      date: DATE,
      itemDefinitionId: "item-lunch-b",
      value: "no",
    });

    // Platform records, saved through the relay as the screens do,
    // with their additional items.
    await events.createEvent.run(editorA, {
      cookie: COOKIE,
      event: eventPayload({ id: "ev-day", title: "運動会" }),
      values: [{ itemDefinitionId: "item-staff-note", value: "体育館集合" }],
    });
    await events.createEvent.run(editorA, {
      cookie: COOKIE,
      event: eventPayload({ id: "ev-staff-only", title: "職員会議", visibility: "staff_only" }),
    });
    await events.createEvent.run(editorA, {
      cookie: COOKIE,
      event: eventPayload({
        id: "ev-month",
        title: "作品展（月未定）",
        datePrecision: "month",
        startsOn: "2027-10-15",
        endsOn: "2027-10-15",
      }),
    });
    await events.createEvent.run(editorA, {
      cookie: COOKIE,
      event: eventPayload({
        id: "ev-undecided",
        title: "研究発表（時期未定）",
        datePrecision: "undecided",
        startsOn: "2027-04-01",
        endsOn: "2027-04-01",
      }),
    });
    await events.createAbsence.run(editorA, {
      cookie: COOKIE,
      absence: {
        id: "abs-leave",
        staffId: "teacher-a1",
        fromDate: DATE,
        toDate: DATE,
        time: { kind: "all_day" },
        kind: "leave",
        certainty: "confirmed",
        purpose: "私用",
        note: "メモ",
        subdivisionKey: "annual",
      },
      values: [{ itemDefinitionId: "item-staff-note", value: "休暇の追加項目" }],
    });

    await events.applyDefaultKindTemplates.run(adminA, null);
  });

  afterAll(async () => {
    await queryClient.end();
  });

  it("places a moved range only on its original first day across months", async () => {
    const id = "moved-range";
    fakePlatform.events.set(
      id,
      eventPayload({
        id,
        title: "宿泊",
        datePrecision: "range",
        startsOn: "2027-12-02",
        endsOn: "2027-12-04",
        movedFrom: "2027-11-29",
      }),
    );
    const read = (from: string, to: string) =>
      range.getRange.run(auth(A, "Editor"), { from, to, viewId: "view-guardian", cookie: COOKIE });
    try {
      const old = await read("2027-11-29", "2027-11-30");
      expect(old.days.map((day) => day.events)).toEqual([
        [expect.objectContaining({ id, movementOrigin: true })],
        [],
      ]);
      const current = await read("2027-12-02", "2027-12-04");
      for (const day of current.days)
        expect(day.events).toEqual([expect.objectContaining({ id, movedFrom: "2027-11-29" })]);
    } finally {
      fakePlatform.events.delete(id);
    }
  });

  it("bundles one day: calendar, events, daily values, duties and additional items", async () => {
    const result = await range.getRange.run(auth(A, "Editor"), {
      from: "2027-10-01",
      to: "2027-10-03",
      viewId: "view-staff",
      cookie: COOKIE,
    });
    expect(result.days.map((d) => d.date)).toEqual(["2027-10-01", "2027-10-02", "2027-10-03"]);
    const day = result.days[1] as (typeof result.days)[number];
    expect(day.day).toMatchObject({ id: "day-1", dayType: "event_day" });
    expect(day.holidays.map((h) => h.name)).toEqual(["テスト休日"]);
    expect(day.events.map((e) => e.id).sort()).toEqual(["ev-day", "ev-staff-only"]);
    expect(day.absences.map((a) => a.id)).toEqual(["abs-leave"]);
    // The platform's full shape passes through untouched.
    expect(day.absences[0]).toMatchObject({ subdivisionKey: "annual", purpose: "私用" });
    // Only school A's two values: school B's lunch stays in B.
    expect(day.dailyValues.map((v) => v.itemDefinitionId).sort()).toEqual([
      "item-lunch",
      "item-staff-note",
    ]);
    expect(day.dutyAssignments.map((a) => a.personId)).toEqual(["teacher-a1"]);
    expect(result.eventValues.map((v) => `${v.subjectId}:${v.valueText}`).sort()).toEqual([
      "abs-leave:休暇の追加項目",
      "ev-day:体育館集合",
    ]);
    // The month-precision event is that month's undecided, not a day.
    expect(result.undecided).toEqual([
      { month: "2027-10", events: [expect.objectContaining({ id: "ev-month" })] },
    ]);
    expect(result.days.every((d) => !d.events.some((e) => e.id === "ev-month"))).toBe(true);
    // The conflicts are derived (Issue #69): the day duty stands
    // on the 2nd, so the 1st and the 3rd are unassigned cells.
    expect(result.conflicts).toEqual([
      expect.objectContaining({
        kind: "unassigned",
        dutyDefinitionId: "duty-day",
        date: "2027-10-01",
        slot: "all_day",
        personId: null,
      }),
      expect.objectContaining({
        kind: "unassigned",
        dutyDefinitionId: "duty-day",
        date: "2027-10-03",
        slot: "all_day",
        personId: null,
      }),
    ]);
    expect(result.view.columns).toHaveLength(3);
  });

  it("fills every day: the record wins, then the holiday list, then the weekday default", async () => {
    const result = await range.getRange.run(auth(A, "Editor"), {
      from: "2027-10-01",
      to: "2027-10-04",
      viewId: "view-staff",
      cookie: COOKIE,
    });
    // No date is left without a day.
    expect(result.days).toHaveLength(4);
    expect(result.days.every((d) => d.day !== null)).toBe(true);
    const byDate = new Map(result.days.map((d) => [d.date, d]));
    // An unrecorded weekday (Friday) is a class day by default,
    // in the platform day's own shape, marked as synthesized.
    expect(byDate.get("2027-10-01")?.day).toEqual({
      date: "2027-10-01",
      dayType: "class_day",
      dayTypeLabel: null,
      dayScheduleId: null,
      weekdaySwap: null,
      note: null,
      source: "default",
    });
    // The recorded day is a Saturday and also on the holiday
    // list: the platform's record itself wins over both the
    // holiday rule and the weekday default.
    expect(byDate.get("2027-10-02")?.day).toMatchObject({
      id: "day-1",
      dayType: "event_day",
      source: "recorded",
    });
    // An unrecorded weekend day (Sunday) is a closed day.
    expect(byDate.get("2027-10-03")?.day).toMatchObject({
      dayType: "closed_day",
      source: "default",
    });
    // A weekday on the platform's holiday list with no record is
    // a closed day, not a class day.
    const holiday = byDate.get("2027-10-04");
    expect(holiday?.holidays.map((h) => h.name)).toEqual(["スポーツの日"]);
    expect(holiday?.day).toMatchObject({ dayType: "closed_day", source: "default" });
  });

  it("a family view gets no staff-only items, duties, absences or assignee names", async () => {
    const result = await range.getRange.run(auth(A, "Editor"), {
      from: "2027-10-01",
      to: "2027-10-03",
      viewId: "view-guardian",
      cookie: COOKIE,
    });
    // Only the lunch column survives: the staff-only item's column
    // and the duty column are filtered out.
    expect(result.view.columns.map((c) => c.id)).toEqual(["col-guardian-lunch"]);
    const day = result.days[1] as (typeof result.days)[number];
    expect(day.dailyValues.map((v) => v.itemDefinitionId)).toEqual(["item-lunch"]);
    expect(day.dutyAssignments).toEqual([]);
    expect(day.absences).toEqual([]);
    expect(result.conflicts).toEqual([]);
    expect(day.events.map((e) => e.id)).toEqual(["ev-day"]);
    // The platform stripped the assignees for this audience.
    expect(day.events[0]?.assignees).toEqual([]);
    // The one additional item hangs on a staff-only item definition.
    expect(result.eventValues).toEqual([]);
  });

  it("passes the platform's leave shaping through, and gates its values on it", async () => {
    const result = await range.getRange.run(auth(A, "Editor"), {
      from: "2027-10-01",
      to: "2027-10-03",
      viewId: "view-staff",
      cookie: RESTRICTED_COOKIE,
    });
    const day = result.days[1] as (typeof result.days)[number];
    const absence = day.absences[0] as Record_;
    expect(absence.id).toBe("abs-leave");
    // Exactly the restricted shape the platform handed over.
    expect(absence).not.toHaveProperty("purpose");
    expect(absence).not.toHaveProperty("subdivisionKey");
    // Its additional items are gated on that shape, as in
    // getEventValues; the event's own values are unaffected.
    expect(result.eventValues.map((v) => v.subjectId)).toEqual(["ev-day"]);
  });

  it("the one-day gantt carries the day's events and absences, but no leave's words (Issue #395)", async () => {
    // Even the reader the platform shows everything to.
    const result = await range.getDayGantt.run(auth(A, "Admin"), { date: DATE, cookie: COOKIE });
    expect(result).toEqual({
      date: DATE,
      day: { dayType: "event_day", dayTypeLabel: null, dayScheduleId: null },
      holidays: [{ name: "テスト休日" }],
      events: [
        { id: "ev-day", title: "運動会", time: null, cancelled: false, staffIds: [] },
        { id: "ev-staff-only", title: "職員会議", time: null, cancelled: false, staffIds: [] },
      ],
      away: [
        {
          id: "abs-leave",
          kind: "leave",
          staffIds: ["teacher-a1"],
          names: [],
          roleIds: [],
          time: { kind: "all_day" },
          subdivisionKey: "annual",
        },
      ],
    });
    // The words the platform did hand over: 目的, 備考, and the
    // additional items' value.
    expect(JSON.stringify(result)).not.toMatch(/私用|メモ|追加項目|purpose|note/);
  });

  it("the one-day gantt keeps back the classification the platform kept back (Issue #395)", async () => {
    const result = await range.getDayGantt.run(auth(A, "Viewer"), {
      date: DATE,
      cookie: RESTRICTED_COOKIE,
    });
    expect(result.away.map((away) => away.id)).toEqual(["abs-leave"]);
    expect(result.away[0]).not.toHaveProperty("subdivisionKey");
  });

  it("the one-day gantt answers the staff's roles alone, for a real day (Issue #395)", async () => {
    const request = { date: "2027-10-04", cookie: COOKIE };
    for (const role of ["Admin", "Editor", "Viewer"] as const) {
      const result = await range.getDayGantt.run(auth(A, role), request);
      expect(result.day.dayType).toBe("closed_day");
      expect(result.away).toEqual([]);
    }
    const before = fakePlatform.absenceRequests;
    await expect(range.getDayGantt.run(auth(A, "Student" as Role), request)).rejects.toMatchObject({
      status: 403,
    });
    // Refused before anything was read.
    expect(fakePlatform.absenceRequests).toBe(before);
    await expect(
      range.getDayGantt.run(auth(A, "Viewer"), { ...request, date: "2027-02-30" }),
    ).rejects.toThrow();
  });

  it("returns undecided events under their school year when the range covers it", async () => {
    const result = await range.getRange.run(auth(A, "Editor"), {
      from: "2027-04-01",
      to: "2028-03-31",
      viewId: "view-staff",
      cookie: COOKIE,
    });
    expect(result.days).toHaveLength(366);
    expect(result.undecided).toEqual([
      { month: "2027-10", events: [expect.objectContaining({ id: "ev-month" })] },
      { month: null, events: [expect.objectContaining({ id: "ev-undecided" })] },
    ]);
  });

  it("refuses a range longer than one year, and an unknown view", async () => {
    await expect(
      range.getRange.run(auth(A, "Editor"), {
        from: "2027-04-01",
        to: "2028-04-01",
        viewId: "view-staff",
        cookie: COOKIE,
      }),
    ).rejects.toThrow(/too long/);
    await expect(
      range.getRange.run(auth(A, "Editor"), {
        from: "2027-10-01",
        to: "2027-10-03",
        viewId: "view-nope",
        cookie: COOKIE,
      }),
    ).rejects.toThrow(/view definition not found/);
    // Another school's view is not this school's to read.
    await expect(
      range.getRange.run(auth(B, "Editor"), {
        from: "2027-10-01",
        to: "2027-10-03",
        viewId: "view-staff",
        cookie: COOKIE,
      }),
    ).rejects.toThrow(/view definition not found/);
  });

  it("bootstrap gathers the school, definitions, templates, masters and my standing", async () => {
    const result = await range.getBootstrap.run(auth(A, "Editor", "teacher-a1"), {
      cookie: COOKIE,
    });
    expect(result.school).toEqual({ id: A, name: "テスト学校" });
    // The header's session area (Issue #131): the person's name
    // and the schools they may switch to, relayed from /auth/me.
    expect(result.user).toEqual({ name: "先生A" });
    expect(result.schools).toEqual([
      { schoolId: A, name: "テスト学校", slug: "test" },
      { schoolId: B, name: "テスト中学校", slug: "test-b" },
    ]);
    expect(result.role).toBe("Editor");
    expect(result.teacherId).toBe("teacher-a1");
    // Issue #130: an Editor in both products is no administrator.
    expect(result.isSchoolAdmin).toBe(false);
    expect(result.permissions).toContain("view.read");
    expect(result.permissions).toContain("daily.write");
    expect(result.permissions).not.toContain("definition.write");
    expect(result.views.map((v) => v.id).sort()).toEqual(["view-guardian", "view-staff"]);
    expect(result.itemDefinitions.map((i) => i.id).sort()).toEqual([
      "item-lunch",
      "item-staff-note",
    ]);
    expect(result.targetGroups.map((g) => g.id)).toEqual(["grp-club"]);
    expect(result.targetGroups[0]?.targets.map((t) => t.id)).toEqual(["tgt-soccer"]);
    expect(result.kindTemplates).toHaveLength(4);
    // The duty definitions name the table's duty columns and
    // drive the duty panel (Issue #38): the seeded day duty is
    // there, with no rotation rule yet.
    const dutyDay = result.dutyDefinitions.find((d) => d.id === "duty-day");
    expect(dutyDay?.name).toBe("日直");
    expect(dutyDay?.granularity).toBe("day");
    expect(dutyDay?.rotation).toBeNull();
    expect(result.masters.staff.map((s) => s.id)).toEqual(["teacher-a1"]);
    expect(result.masters.grades.map((g) => g.id)).toEqual(["grade-1"]);
    expect(result.masters.dayPatterns.map((p) => p.id)).toEqual(["pattern-a"]);
    // The quick-entry popover's raw materials (Issue #36): the
    // school's places from its own definitions, the platform's
    // subdivision definitions, and the default input behaviour —
    // the popover, for a school with no settings row yet.
    expect(result.locations.map((l) => l.id)).toEqual(["loc-gym"]);
    expect(result.absenceSubdivisions.map((s) => s.key)).toEqual(["annual", "sick"]);
    expect(result.inputOpener).toBe("popover");
    // The span drawing (Issue #267): 案C for a school with no
    // settings row yet.
    expect(result.spanStyle).toBe("line");
    // The name frame (Issue #317): the rounded box likewise.
    expect(result.nameMarkStyle).toBe("rounded");
  });

  it("bootstrap's first school year follows the platform's oldest record (Issue #252 review)", async () => {
    // An old platform event, older than anything this
    // database holds: the year list's lower end follows it,
    // through the bootstrap's own wiring.
    fakePlatform.events.set("ev-old", {
      ...meta,
      schoolId: A,
      id: "ev-old",
      startsOn: "2023-05-10",
    });
    try {
      const result = await range.getBootstrap.run(auth(A, "Editor", "teacher-a1"), {
        cookie: COOKIE,
      });
      expect(result.firstSchoolYear).toBe(2023);
    } finally {
      fakePlatform.events.delete("ev-old");
    }
  });

  it("bootstrap still answers when the platform's earliest read fails (Issue #242 review)", async () => {
    // The platform an older build (no earliest route) answers
    // 404: the bootstrap reads that as no platform date and
    // answers with this database's own lower end alone.
    fakePlatform.failEarliest = true;
    try {
      const result = await range.getBootstrap.run(auth(A, "Editor", "teacher-a1"), {
        cookie: COOKIE,
      });
      expect(result.firstSchoolYear).toBe(await getFirstSchoolYear(dbHandle, A, null));
    } finally {
      fakePlatform.failEarliest = false;
    }
  });

  it("bootstrap marks a school administrator from either product's Admin (Issue #130)", async () => {
    fakePlatform.meRoles = [{ product: "timetable", role: "Admin" }];
    try {
      const result = await range.getBootstrap.run(auth(A, "Editor", "teacher-a1"), {
        cookie: COOKIE,
      });
      expect(result.isSchoolAdmin).toBe(true);
    } finally {
      fakePlatform.meRoles = [{ product: "schedule", role: "Editor" }];
    }
  });

  it("bootstrap carries the operator-entry mark of the context (Issue #417)", async () => {
    const entered = await range.getBootstrap.run(
      { ...auth(A, "Admin"), operatorEntry: true },
      { cookie: COOKIE },
    );
    expect(entered.operatorEntry).toBe(true);
    expect(entered.school).toEqual({ id: A, name: "テスト学校" });
    const ordinary = await range.getBootstrap.run(auth(A, "Admin"), { cookie: COOKIE });
    expect(ordinary.operatorEntry).toBe(false);
  });

  it("bootstrap reports the modal for a school that chose it (Issue #36)", async () => {
    const defs = createDefinitionActions(dbHandle);
    await defs.saveSettings.run(auth(B, "Admin"), { inputOpener: "modal" });
    const result = await range.getBootstrap.run(auth(B, "Editor", "teacher-a1"), {
      cookie: COOKIE,
    });
    expect(result.inputOpener).toBe("modal");
  });

  it("bootstrap reports the school's span drawing (Issue #267)", async () => {
    const defs = createDefinitionActions(dbHandle);
    await defs.saveSettings.run(auth(B, "Admin"), { inputOpener: "modal", spanStyle: "arrow" });
    const result = await range.getBootstrap.run(auth(B, "Editor", "teacher-a1"), {
      cookie: COOKIE,
    });
    expect(result.spanStyle).toBe("arrow");
  });

  it("bootstrap reports the school's name frame (Issue #317)", async () => {
    const defs = createDefinitionActions(dbHandle);
    await defs.saveSettings.run(auth(B, "Admin"), { inputOpener: "modal", nameMarkStyle: "box" });
    const result = await range.getBootstrap.run(auth(B, "Editor", "teacher-a1"), {
      cookie: COOKIE,
    });
    expect(result.nameMarkStyle).toBe("box");
  });

  it("bootstrap passes a day pattern with no periods through (Issue #104)", async () => {
    // A stored pattern whose period rows are gone reads back
    // from the platform with an empty periods list (Issue #104);
    // the bootstrap must carry it through — the pattern stays
    // visible for an admin to fix — not fail the whole read.
    const patterns = fakePlatform.masters["day-patterns"];
    if (!patterns) throw new Error("the fake platform seeds day patterns");
    patterns.push({ id: "pattern-empty", code: "Z", name: "時限のない日課", periods: [] });
    try {
      const result = await range.getBootstrap.run(auth(A, "Editor", "teacher-a1"), {
        cookie: COOKIE,
      });
      const empty = result.masters.dayPatterns.find((p) => p.id === "pattern-empty");
      expect(empty).toBeDefined();
      expect(empty?.["periods"]).toEqual([]);
      expect(result.masters.dayPatterns.map((p) => p.id)).toContain("pattern-a");
    } finally {
      patterns.pop();
    }
  });

  // ---- Duty conflicts in the range (Issue #69) ------------------

  it("a staff view's range carries the same conflicts as getDutyConflicts", async () => {
    const adminA = auth(A, "Admin");
    const editorA = auth(A, "Editor");
    await dutyActions.upsertDutyDefinition.run(adminA, {
      id: "duty-ampm-range",
      name: "日番（範囲）",
      granularity: "am_pm",
      applicablePeriod: "all_year",
    });
    await dutyActions.upsertDutyDefinition.run(adminA, {
      id: "duty-extra-range",
      name: "臨時当番",
      granularity: "day",
      applicablePeriod: "all_year",
    });
    // 2027-11-08: teacher-a1 holds the day duty and is away;
    // teacher-a2 holds two duties over the same morning. The
    // afternoon cell and all of 2027-11-09 stand unassigned.
    await dutyActions.setDutyAssignment.run(editorA, {
      dutyDefinitionId: "duty-day",
      date: "2027-11-08",
      slot: "all_day",
      personId: "teacher-a1",
    });
    await dutyActions.setDutyAssignment.run(editorA, {
      dutyDefinitionId: "duty-ampm-range",
      date: "2027-11-08",
      slot: "am",
      personId: "teacher-a2",
    });
    await dutyActions.setDutyAssignment.run(editorA, {
      dutyDefinitionId: "duty-extra-range",
      date: "2027-11-08",
      slot: "all_day",
      personId: "teacher-a2",
    });
    dutyAbsences = [
      {
        id: "abs-range-a1",
        staffId: "teacher-a1",
        kind: "leave",
        certainty: "confirmed",
        fromDate: "2027-11-08",
        toDate: "2027-11-08",
        time: { kind: "all_day" },
      },
    ];

    const viaRange = await range.getRange.run(editorA, {
      from: "2027-11-08",
      to: "2027-11-09",
      viewId: "view-staff",
      cookie: COOKIE,
    });
    const viaDuties = await dutyActions.getDutyConflicts.run(editorA, {
      from: "2027-11-08",
      to: "2027-11-09",
    });
    expect(viaRange.conflicts).toEqual(viaDuties);
    const kinds = new Set(viaRange.conflicts.map((c) => c.kind));
    expect(kinds).toEqual(new Set(["absence", "double", "unassigned"]));
    expect(viaRange.conflicts.filter((c) => c.kind === "absence")).toEqual([
      expect.objectContaining({
        dutyDefinitionId: "duty-day",
        date: "2027-11-08",
        personId: "teacher-a1",
        absenceId: "abs-range-a1",
        absenceKind: "leave",
      }),
    ]);
    expect(viaRange.conflicts.filter((c) => c.kind === "double")).toEqual([
      expect.objectContaining({ date: "2027-11-08", personId: "teacher-a2" }),
    ]);
    expect(
      viaRange.conflicts.some(
        (c) =>
          c.kind === "unassigned" && c.date === "2027-11-09" && c.dutyDefinitionId === "duty-day",
      ),
    ).toBe(true);
  });

  it("a waived conflict does not appear in the range", async () => {
    const editorA = auth(A, "Editor");
    const before = await range.getRange.run(editorA, {
      from: "2027-11-08",
      to: "2027-11-09",
      viewId: "view-staff",
      cookie: COOKIE,
    });
    const target = before.conflicts.find((c) => c.kind === "absence");
    expect(target?.absenceId).toBe("abs-range-a1");

    await dutyActions.waiveConflict.run(editorA, {
      assignmentId: target?.assignmentId as string,
      absenceId: "abs-range-a1",
      reason: "本人が両立できると確認",
    });

    const after = await range.getRange.run(editorA, {
      from: "2027-11-08",
      to: "2027-11-09",
      viewId: "view-staff",
      cookie: COOKIE,
    });
    expect(after.conflicts.filter((c) => c.kind === "absence")).toEqual([]);
    // Only that one conflict is gone; the rest still derive.
    expect(after.conflicts).toHaveLength(before.conflicts.length - 1);
    const viaDuties = await dutyActions.getDutyConflicts.run(editorA, {
      from: "2027-11-08",
      to: "2027-11-09",
    });
    expect(after.conflicts).toEqual(viaDuties);
    dutyAbsences = [];
  });

  it("a non-staff view gets no conflicts and asks for no absences", async () => {
    dutyAbsenceCalls = 0;
    const platformAbsenceRequests = fakePlatform.absenceRequests;
    const result = await range.getRange.run(auth(A, "Editor"), {
      from: "2027-11-08",
      to: "2027-11-09",
      viewId: "view-guardian",
      cookie: COOKIE,
    });
    expect(result.conflicts).toEqual([]);
    // Neither the duty source nor the platform's absence list is
    // asked: conflicts are staff dynamics, derived for staff
    // views only.
    expect(dutyAbsenceCalls).toBe(0);
    expect(fakePlatform.absenceRequests).toBe(platformAbsenceRequests);
  });

  it("a staff range without a duty source fails explicitly; a family range does not need one", async () => {
    const rangeNoDuty = createRangeActions(dbHandle, platformClient);
    await expect(
      rangeNoDuty.getRange.run(auth(A, "Editor"), {
        from: "2027-11-08",
        to: "2027-11-09",
        viewId: "view-staff",
        cookie: COOKIE,
      }),
    ).rejects.toThrow(/conflict derivation needs the platform source/);
    const family = await rangeNoDuty.getRange.run(auth(A, "Editor"), {
      from: "2027-11-08",
      to: "2027-11-09",
      viewId: "view-guardian",
      cookie: COOKIE,
    });
    expect(family.conflicts).toEqual([]);
  });
});
