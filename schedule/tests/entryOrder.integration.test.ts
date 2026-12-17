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
import { createRangeActions } from "../src/range/actions.js";
import { createViewActions } from "../src/views/actions.js";
import { createPlatformApiClient } from "../src/platformClient.js";
import type { DutyPlatformSource } from "../src/duties/platformSource.js";
import * as entryOrderStore from "../src/db/entryOrder.js";

// Day entry order tests (Issue #178): the sequence a day's
// cell entries are read in — events and absences together —
// is saved on the schedule side through setDayEntryOrder
// (daily.write: Admin and Editor), merged into the day's
// saved sequence in one write, and rides getRange as the
// day's entryOrder, narrowed to the entries each audience's
// range actually carries. The platform's records are never
// touched. Runs only when SCHEDULE_DATABASE_URL is set.
const url = process.env.SCHEDULE_DATABASE_URL;

const COOKIE = "platform_session=full-token";
const DATE = "2027-10-02";
const OTHER_DATE = "2027-10-03";
const FAMILY_DATE = "2027-10-04";
const ADDED_DATE = "2027-10-05";
const A = "school-a";

type Record_ = Record<string, unknown>;

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const meta = { revision: 1, updatedBy: "user-a", updatedVia: "platform" };

class FakePlatform {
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
  holidays: Record_[] = [];
  events = new Map<string, Record_>();
  absences = new Map<string, Record_>();
  masters: Record<string, Record_[]> = {
    staff: [{ id: "teacher-a1", name: "先生A", active: true }],
    grades: [],
    "day-patterns": [],
  };
  subdivisions: Record_[] = [];

  fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const raw = String(input).replace("http://platform.test", "");
    const [path, query = ""] = raw.split("?");
    const params = new URLSearchParams(query);
    const method = init?.method ?? "GET";
    return Promise.resolve(this.route(method, path as string, params));
  };

  private route(method: string, path: string, params: URLSearchParams): Response {
    const from = params.get("from") ?? "";
    const to = params.get("to") ?? "";
    if (method === "GET" && path === "/platform/api/v1/calendar/days") {
      return jsonResponse(200, {
        items: this.days.filter((d) => (d.date as string) >= from && (d.date as string) <= to),
      });
    }
    if (method === "GET" && path === "/platform/api/v1/calendar/holidays") {
      return jsonResponse(200, { items: this.holidays });
    }
    if (method === "GET" && path === "/platform/api/v1/calendar/events") {
      const audience = (params.get("audience") ?? "staff") as Audience;
      const inRange = [...this.events.values()].filter((e) =>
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
      const items = [...this.absences.values()].filter(
        (a) => (a.fromDate as string) <= to && (a.toDate as string) >= from,
      );
      return jsonResponse(200, { items });
    }
    if (method === "GET" && path === "/platform/api/v1/auth/me") {
      return jsonResponse(200, {
        user: { id: "user-a", name: "先生A", email: "a@example.test" },
        school: { schoolId: A, name: "テスト学校", slug: "test" },
        teacherId: "teacher-a1",
      });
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

const dutySource: DutyPlatformSource = {
  async listStaff() {
    return [{ id: "teacher-a1", active: true }];
  },
  async listCalendarDays() {
    return [];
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
  async listHolidays() {
    return [];
  },
  async listLeaveSlots() {
    return [];
  },
};

function auth(role: Role): AuthContext {
  return {
    userId: `user-${A}`,
    schoolId: A,
    role,
    isSuperAdmin: false,
    personId: null,
    teacherId: null,
    schoolType: null,
  };
}

const eventRecord = (id: string, title: string): Record_ => ({
  ...meta,
  schoolId: A,
  id,
  title,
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
  assignees: [],
});

const absenceRecord = (id: string): Record_ => ({
  ...meta,
  schoolId: A,
  id,
  staffId: "teacher-a1",
  fromDate: DATE,
  toDate: DATE,
  time: { kind: "all_day" },
  kind: "business_trip",
  certainty: "confirmed",
  purpose: "研修会",
  note: null,
  subdivisionKey: null,
});

describe.skipIf(!url)("day entry order (Issue #178)", () => {
  let queryClient: ReturnType<typeof postgres>;
  let db: Db;
  let range: ReturnType<typeof createRangeActions>;
  let fake: FakePlatform;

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

    fake = new FakePlatform();
    fake.events.set("ev-1", eventRecord("ev-1", "運動会"));
    fake.events.set("ev-2", eventRecord("ev-2", "PTA総会"));
    fake.events.set("ev-0", { ...eventRecord("ev-0", "職員会議"), visibility: "staff_only" });
    fake.absences.set("ab-1", absenceRecord("ab-1"));
    const client = createPlatformApiClient({
      baseUrl: "http://platform.test",
      fetchImpl: fake.fetch,
    });
    range = createRangeActions(db, client, dutySource);
    const views = createViewActions(db);
    await views.upsertViewDefinition.run(auth("Admin"), {
      id: "view-staff",
      name: "職員用月表",
      layout: "month_rows",
      audience: "staff",
      periodScope: "month",
      columns: [{ id: "col-events", sourceKind: "event_category", sort: 1 }],
    });
    await views.upsertViewDefinition.run(auth("Admin"), {
      id: "view-family",
      name: "保護者用月表（並び順）",
      layout: "month_rows",
      audience: "family",
      periodScope: "month",
      columns: [{ id: "col-events-family", sourceKind: "event_category", sort: 1 }],
    });
  });

  afterAll(async () => {
    await queryClient.end();
  });

  const getDay = async (role: Role, date: string) => {
    const result = await range.getRange.run(auth(role), {
      from: date,
      to: date,
      viewId: "view-staff",
      cookie: COOKIE,
    });
    return result.days[0];
  };

  it("starts unordered: the day's entryOrder is empty", async () => {
    const day = await getDay("Editor", DATE);
    expect(day?.entryOrder).toEqual([]);
  });

  it("saves a mixed sequence and reads it back through getRange", async () => {
    const entries = [
      { kind: "absence" as const, id: "ab-1" },
      { kind: "event" as const, id: "ev-2" },
      { kind: "event" as const, id: "ev-1" },
    ];
    await range.setDayEntryOrder.run(auth("Editor"), { date: DATE, entries, cookie: COOKIE });
    const day = await getDay("Editor", DATE);
    expect(day?.entryOrder).toEqual(entries);
    // The order is per day: the next day carries none.
    const other = await getDay("Editor", OTHER_DATE);
    expect(other?.entryOrder).toEqual([]);
  });

  it("a save that names the whole day replaces the sequence", async () => {
    // The previous test left [ab-1, ev-2, ev-1]; a staff save
    // names every entry, so the merge is a replacement.
    const entries = [
      { kind: "event" as const, id: "ev-1" },
      { kind: "absence" as const, id: "ab-1" },
      { kind: "event" as const, id: "ev-2" },
    ];
    await range.setDayEntryOrder.run(auth("Admin"), { date: DATE, entries, cookie: COOKIE });
    const stored = await entryOrderStore.getDayEntryOrders(db, A, DATE, DATE);
    expect(stored).toEqual([{ date: DATE, entries }]);
    // An empty write names nothing, so nothing moves.
    await range.setDayEntryOrder.run(auth("Admin"), { date: DATE, entries: [], cookie: COOKIE });
    expect(await entryOrderStore.getDayEntryOrders(db, A, DATE, DATE)).toEqual([
      { date: DATE, entries },
    ]);
  });

  it("a replace save stores exactly what it is sent, and an empty one clears the day (Issue #224)", async () => {
    // The undo's write-back (Issue #224): restoring the order
    // a day had before any save — possibly none — cannot ride
    // the merge (an empty save moves nothing, as the test
    // above shows), so the action takes a replacement on the
    // undo's word. The replacement names its scope — the
    // entries the undo's view of the day covered, here the
    // whole day as it stood. The previous tests left
    // [ev-1, ab-1, ev-2] standing on DATE.
    const back = [
      { kind: "event" as const, id: "ev-2" },
      { kind: "absence" as const, id: "ab-1" },
    ];
    await range.setDayEntryOrder.run(auth("Editor"), {
      date: DATE,
      entries: back,
      replace: true,
      scope: [
        { kind: "event", id: "ev-1" },
        { kind: "absence", id: "ab-1" },
        { kind: "event", id: "ev-2" },
      ],
      cookie: COOKIE,
    });
    // Exactly the sent sequence stands — ev-1, which the
    // merge would have kept, is gone from the order.
    expect(await entryOrderStore.getDayEntryOrders(db, A, DATE, DATE)).toEqual([
      { date: DATE, entries: back },
    ]);
    const day = await getDay("Editor", DATE);
    expect(day?.entryOrder).toEqual(back);

    // The empty replacement clears the day's order outright:
    // the state a day stands in before its first save.
    await range.setDayEntryOrder.run(auth("Editor"), {
      date: DATE,
      entries: [],
      replace: true,
      scope: back,
      cookie: COOKIE,
    });
    expect(await entryOrderStore.getDayEntryOrders(db, A, DATE, DATE)).toEqual([]);
    const cleared = await getDay("Editor", DATE);
    expect(cleared?.entryOrder).toEqual([]);

    // And the plain save keeps its merging meaning beside
    // the replacement: naming one entry of an unordered day
    // stores just it.
    await range.setDayEntryOrder.run(auth("Editor"), {
      date: DATE,
      entries: [{ kind: "event", id: "ev-1" }],
      cookie: COOKIE,
    });
    expect(await entryOrderStore.getDayEntryOrders(db, A, DATE, DATE)).toEqual([
      { date: DATE, entries: [{ kind: "event", id: "ev-1" }] },
    ]);

    // Leave the day as the tests below expect to find it.
    await range.setDayEntryOrder.run(auth("Admin"), {
      date: DATE,
      entries: [
        { kind: "event", id: "ev-1" },
        { kind: "absence", id: "ab-1" },
        { kind: "event", id: "ev-2" },
      ],
      cookie: COOKIE,
    });
  });

  it("a replacement must name its scope, and its entries must stay within it (Issue #224 re-review)", async () => {
    // The day stands as the previous test left it.
    const standing = [
      { kind: "event", id: "ev-1" },
      { kind: "absence", id: "ab-1" },
      { kind: "event", id: "ev-2" },
    ];
    // No scope: the one door that could erase the positions
    // of entries the sender never saw is refused at the
    // input, before anything is stored.
    await expect(
      range.setDayEntryOrder.run(auth("Editor"), {
        date: DATE,
        entries: [{ kind: "event", id: "ev-2" }],
        replace: true,
        cookie: COOKIE,
      }),
    ).rejects.toThrow("a replacement must name its scope");
    // An entry outside the named scope would be stored
    // twice over and clash on the primary key; refused too.
    await expect(
      range.setDayEntryOrder.run(auth("Editor"), {
        date: DATE,
        entries: [
          { kind: "event", id: "ev-2" },
          { kind: "event", id: "ev-1" },
        ],
        replace: true,
        scope: [{ kind: "event", id: "ev-2" }],
        cookie: COOKIE,
      }),
    ).rejects.toThrow("entries must stay within the named scope");
    // And a scope naming an entry twice has no meaning.
    await expect(
      range.setDayEntryOrder.run(auth("Editor"), {
        date: DATE,
        entries: [],
        replace: true,
        scope: [
          { kind: "event", id: "ev-2" },
          { kind: "event", id: "ev-2" },
        ],
        cookie: COOKIE,
      }),
    ).rejects.toThrow("scope must not repeat an entry");
    // None of the refusals stored anything.
    expect(await entryOrderStore.getDayEntryOrders(db, A, DATE, DATE)).toEqual([
      { date: DATE, entries: standing },
    ]);
  });

  it("a family table's save keeps the staff-only positions (Issue #178 review)", async () => {
    // A fresh day, so the saved order is exactly what the
    // first (complete) save sets: staff entries included.
    const full = [
      { kind: "event" as const, id: "ev-0" },
      { kind: "event" as const, id: "ev-1" },
      { kind: "absence" as const, id: "ab-1" },
      { kind: "event" as const, id: "ev-2" },
    ];
    await range.setDayEntryOrder.run(auth("Admin"), {
      date: FAMILY_DATE,
      entries: full,
      cookie: COOKIE,
    });
    // A family table never carries ev-0 or ab-1; its save sends
    // only the two family events, swapped.
    await range.setDayEntryOrder.run(auth("Editor"), {
      date: FAMILY_DATE,
      entries: [
        { kind: "event" as const, id: "ev-2" },
        { kind: "event" as const, id: "ev-1" },
      ],
      cookie: COOKIE,
    });
    const stored = await entryOrderStore.getDayEntryOrders(db, A, FAMILY_DATE, FAMILY_DATE);
    // The family events swapped; the staff-only event and the
    // absence kept their exact positions.
    expect(stored).toEqual([
      {
        date: FAMILY_DATE,
        entries: [
          { kind: "event", id: "ev-0" },
          { kind: "event", id: "ev-2" },
          { kind: "absence", id: "ab-1" },
          { kind: "event", id: "ev-1" },
        ],
      },
    ]);
  });

  it("an entry added after the day was ordered can be moved to the front", async () => {
    // A fresh day: order two entries first.
    await range.setDayEntryOrder.run(auth("Admin"), {
      date: ADDED_DATE,
      entries: [
        { kind: "event" as const, id: "ev-1" },
        { kind: "event" as const, id: "ev-2" },
      ],
      cookie: COOKIE,
    });
    // ev-0 is added later (it has no saved position); the next
    // save puts it first, and the merge honors that instead of
    // pinning it to the end.
    await range.setDayEntryOrder.run(auth("Editor"), {
      date: ADDED_DATE,
      entries: [
        { kind: "event" as const, id: "ev-0" },
        { kind: "event" as const, id: "ev-1" },
        { kind: "event" as const, id: "ev-2" },
      ],
      cookie: COOKIE,
    });
    expect(await entryOrderStore.getDayEntryOrders(db, A, ADDED_DATE, ADDED_DATE)).toEqual([
      {
        date: ADDED_DATE,
        entries: [
          { kind: "event", id: "ev-0" },
          { kind: "event", id: "ev-1" },
          { kind: "event", id: "ev-2" },
        ],
      },
    ]);
  });

  it("a family range's entryOrder names only the entries it carries", async () => {
    const result = await range.getRange.run(auth("Editor"), {
      from: DATE,
      to: DATE,
      viewId: "view-family",
      cookie: COOKIE,
    });
    const day = result.days[0];
    // DATE's saved order is [ev-1, ab-1, ev-2] by now; no
    // staff-only event id, no absence id: the order is
    // narrowed to the family events, in their saved sequence.
    expect(day?.entryOrder).toEqual([
      { kind: "event", id: "ev-1" },
      { kind: "event", id: "ev-2" },
    ]);
  });

  it("refuses a sequence that names the same entry twice", async () => {
    await expect(
      range.setDayEntryOrder.run(auth("Admin"), {
        date: OTHER_DATE,
        entries: [
          { kind: "event" as const, id: "ev-1" },
          { kind: "event" as const, id: "ev-1" },
        ],
        cookie: COOKIE,
      }),
    ).rejects.toThrow();
    expect(await entryOrderStore.getDayEntryOrders(db, A, OTHER_DATE, OTHER_DATE)).toEqual([]);
  });

  it("refuses a Viewer: reordering is a writer's change", async () => {
    await expect(
      range.setDayEntryOrder.run(auth("Viewer"), {
        date: OTHER_DATE,
        entries: [{ kind: "event" as const, id: "ev-1" }],
        cookie: COOKIE,
      }),
    ).rejects.toThrow();
    expect(await entryOrderStore.getDayEntryOrders(db, A, OTHER_DATE, OTHER_DATE)).toEqual([]);
  });
});
