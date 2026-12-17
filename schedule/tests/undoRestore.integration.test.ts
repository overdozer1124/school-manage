import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type AuthContext, type Role } from "@school-manage/platform-client";
import {
  eventInRange,
  filterVisible,
  forAudience,
  type Audience,
} from "@school-manage/calendar-types";
import { createDb } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { createDefinitionActions } from "../src/definitions/actions.js";
import { createEventActions } from "../src/events/actions.js";
import { createRangeActions } from "../src/range/actions.js";
import { createViewActions } from "../src/views/actions.js";
import { createPlatformApiClient } from "../src/platformClient.js";
import type { DutyPlatformSource } from "../src/duties/platformSource.js";

// Undo-of-a-delete restore (Issue #224, 論点6): the sequence
// the screen's undo performs when a deleted event is brought
// back — create the record again under its original id, then
// re-save the additional items — run through the served
// action layer against a fake platform with the real API's
// verdicts. The platform honours the id a create is given
// and a delete removes the row, so the original id is free
// again; the schedule side's delete takes the additional
// items with it, and the restore puts them back. The day
// order is not re-saved: the delete never took the entry's
// place in the stored sequence, so the record stands back
// up in the place the sequence still holds for it
// (再々レビュー 必須1). Runs only when
// SCHEDULE_DATABASE_URL is set.
const url = process.env.SCHEDULE_DATABASE_URL;

const COOKIE = "platform_session=full-token";
const DATE = "2027-10-02";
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
    const [path = "", query = ""] = raw.split("?");
    const params = new URLSearchParams(query);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record_ | null) : null;
    return Promise.resolve(this.route(method, path, params, body));
  };

  private route(
    method: string,
    path: string,
    params: URLSearchParams,
    body: Record_ | null,
  ): Response {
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
    // The writes the relay makes: a create takes the id it is
    // given and starts at revision 1; an update or delete
    // against a stale revision refuses with a 409; a delete
    // removes the row, so the id can be created again.
    const EVENTS = "/platform/api/v1/calendar/events";
    if (method === "POST" && path === EVENTS) {
      const record: Record_ = { ...(body ?? {}), revision: 1 };
      this.events.set(record.id as string, record);
      return jsonResponse(201, record);
    }
    const writeCheck = /^\/platform\/api\/v1\/calendar\/events\/([^/]+)\/write-check$/.exec(path);
    if (method === "GET" && writeCheck) {
      return this.events.has(decodeURIComponent(writeCheck[1] as string))
        ? jsonResponse(200, { writable: true })
        : jsonResponse(404, { error: "見つかりません" });
    }
    if (path.startsWith(`${EVENTS}/`)) {
      const id = decodeURIComponent(path.slice(EVENTS.length + 1));
      const record = this.events.get(id);
      if (method === "GET") {
        return record ? jsonResponse(200, record) : jsonResponse(404, { error: "見つかりません" });
      }
      if (!record) return jsonResponse(404, { error: "見つかりません" });
      if (body?.revision !== record.revision) {
        return jsonResponse(409, { error: "ほかの人が先に変更しました", latest: record });
      }
      if (method === "PUT") {
        const stored = { ...(body as Record_), revision: (record.revision as number) + 1 };
        this.events.set(id, stored);
        return jsonResponse(200, stored);
      }
      if (method === "DELETE") {
        this.events.delete(id);
        return new Response(null, { status: 204 });
      }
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

const eventPayload = (id: string, title: string) => ({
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
  visibility: "staff_only",
  targets: [],
  impacts: [],
  assignees: [],
});

describe.skipIf(!url)("undo of a delete restores items and order (Issue #224)", () => {
  let queryClient: ReturnType<typeof postgres>;
  let events: ReturnType<typeof createEventActions>;
  let range: ReturnType<typeof createRangeActions>;
  let fake: FakePlatform;

  beforeAll(async () => {
    const admin = postgres(url as string, { max: 1 });
    await admin.unsafe("drop schema public cascade");
    await admin.unsafe("create schema public");
    await admin.unsafe("drop schema if exists drizzle cascade");
    await admin.end();

    const created = createDb(url as string);
    queryClient = created.queryClient;
    await runMigrations(created.db);

    fake = new FakePlatform();
    const client = createPlatformApiClient({
      baseUrl: "http://platform.test",
      fetchImpl: fake.fetch,
    });
    events = createEventActions(created.db, client);
    range = createRangeActions(created.db, client, dutySource);

    const defs = createDefinitionActions(created.db);
    await defs.upsertItemDefinition.run(auth("Admin"), {
      id: "item-memo",
      key: "memo",
      name: "メモ",
      valueType: "text",
      granularity: "day",
      defaultVisibility: "staff_only",
    });
    const views = createViewActions(created.db);
    await views.upsertViewDefinition.run(auth("Admin"), {
      id: "view-staff",
      name: "職員用月表",
      layout: "month_rows",
      audience: "staff",
      periodScope: "month",
      columns: [{ id: "col-events", sourceKind: "event_category", sort: 1 }],
    });
  });

  afterAll(async () => {
    await queryClient.end();
  });

  const getDay = async () => {
    const result = await range.getRange.run(auth("Editor"), {
      from: DATE,
      to: DATE,
      viewId: "view-staff",
      cookie: COOKIE,
    });
    return result.days[0];
  };

  it("brings a deleted event back under its id, with its items and its place in the order", async () => {
    // The setup the undo starts from: an event with an
    // additional item, standing second in its day's order.
    await events.createEvent.run(auth("Editor"), {
      event: eventPayload("ev-other", "朝会"),
      cookie: COOKIE,
    });
    await events.createEvent.run(auth("Editor"), {
      event: eventPayload("ev-undo", "委員会"),
      values: [{ itemDefinitionId: "item-memo", target: null, value: "会議室A" }],
      cookie: COOKIE,
    });
    const order = [
      { kind: "event" as const, id: "ev-other" },
      { kind: "event" as const, id: "ev-undo" },
    ];
    await range.setDayEntryOrder.run(auth("Editor"), {
      date: DATE,
      entries: order,
      cookie: COOKIE,
    });

    const before = await getDay();
    expect(before?.events.map((e) => e["id"])).toEqual(["ev-other", "ev-undo"]);
    expect(before?.entryOrder).toEqual(order);
    const valuesBefore = await events.getEventValues.run(auth("Editor"), {
      subjectKind: "event",
      subjectId: "ev-undo",
      cookie: COOKIE,
    });
    expect(valuesBefore).toHaveLength(1);
    expect(valuesBefore[0]?.valueText).toBe("会議室A");

    // The delete itself: the platform row goes, and the
    // schedule action takes the additional items with it.
    await events.deleteEvent.run(auth("Editor"), { id: "ev-undo", revision: 1, cookie: COOKIE });
    const afterDelete = await getDay();
    expect(afterDelete?.events.map((e) => e["id"])).toEqual(["ev-other"]);
    expect(
      await events.getEventValues.run(auth("Editor"), {
        subjectKind: "event",
        subjectId: "ev-undo",
        cookie: COOKIE,
      }),
    ).toEqual([]);

    // The undo, exactly as the screen performs it: create the
    // record again under the captured id and re-save the
    // captured items. No order is written — the stored
    // sequence kept the entry's place across the delete, as
    // the reading below confirms.
    const recreated = await events.createEvent.run(auth("Editor"), {
      event: eventPayload("ev-undo", "委員会"),
      cookie: COOKIE,
    });
    expect(recreated.record).toMatchObject({ id: "ev-undo", revision: 1 });
    await events.setEventValues.run(auth("Editor"), {
      subjectKind: "event",
      subjectId: "ev-undo",
      values: [{ itemDefinitionId: "item-memo", target: null, value: "会議室A" }],
      cookie: COOKIE,
    });

    const restored = await getDay();
    expect(restored?.events.map((e) => e["id"])).toEqual(["ev-other", "ev-undo"]);
    expect(restored?.entryOrder).toEqual(order);
    const valuesAfter = await events.getEventValues.run(auth("Editor"), {
      subjectKind: "event",
      subjectId: "ev-undo",
      cookie: COOKIE,
    });
    expect(valuesAfter).toHaveLength(1);
    expect(valuesAfter[0]?.valueText).toBe("会議室A");
  });

  it("a stale revision refuses with the platform's 409, the guard undo relies on (論点5)", async () => {
    await events.updateEvent.run(auth("Editor"), {
      id: "ev-other",
      revision: 1,
      event: eventPayload("ev-other", "朝会（変更）"),
      cookie: COOKIE,
    });
    let error: unknown = null;
    try {
      await events.updateEvent.run(auth("Editor"), {
        id: "ev-other",
        revision: 1,
        event: eventPayload("ev-other", "朝会（古い版での変更）"),
        cookie: COOKIE,
      });
    } catch (cause) {
      error = cause;
    }
    expect(error).toMatchObject({ status: 409 });
    expect(fake.events.get("ev-other")).toMatchObject({ title: "朝会（変更）", revision: 2 });
  });
});
