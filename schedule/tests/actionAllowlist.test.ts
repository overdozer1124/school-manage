import type { Server } from "node:http";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type AuthContext } from "@school-manage/platform-client";
import {
  eventInRange,
  filterVisible,
  forAudience,
  type Audience,
} from "@school-manage/calendar-types";
import { createApp, type ScheduleAppDeps } from "../src/app.js";
import { createScheduleActions } from "../src/composition.js";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { createPlatformApiClient } from "../src/platformClient.js";
import { createViewActions } from "../src/views/actions.js";

// The HTTP allowlist (ACTION_NAMES in src/app.ts) and the action
// assembly (createScheduleActions in src/composition.ts) are two
// lists of the same names, kept in different files. Issue #178
// added setDayEntryOrder to the assembly and to the client but
// not to the allowlist, so every reorder save from the cell's
// panel answered 404 "unknown action: setDayEntryOrder" — the
// production failure reported on 2026-12-16. Five more names had
// drifted the same way (getDailyValues, setDailyValuesForTargets,
// setViewMonthNote, getRoleReassignments,
// applyRoleReassignments). The action-layer tests call the
// actions directly and never cross this list, so only an
// HTTP-boundary test can hold the two lists together: every
// assembled action name must be served, and a name the assembly
// does not provide must still answer 404.

const authContext: AuthContext = {
  userId: "user-a",
  schoolId: "school-a",
  role: "Editor",
  isSuperAdmin: false,
  personId: null,
  teacherId: "teacher-a1",
  schoolType: null,
};

function startApp(deps: ScheduleAppDeps): Promise<{ server: Server; baseUrl: string }> {
  const app = createApp(deps);
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

async function post(baseUrl: string, action: string, body: unknown): Promise<Response> {
  return fetch(`${baseUrl}/test/schedule/api/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: "platform_session=tok" },
    body: JSON.stringify(body),
  });
}

describe("the HTTP action allowlist covers the assembled actions", () => {
  let server: Server;
  let baseUrl: string;
  const assembledNames = Object.keys(createScheduleActions({} as never, {} as never, ""));

  beforeAll(async () => {
    const stubs: Record<string, { run: () => Promise<unknown> }> = {};
    for (const name of assembledNames) {
      stubs[name] = { run: async () => ({}) };
    }
    const started = await startApp({
      auth: { verifyRequest: async () => authContext },
      createActions: () => stubs as never,
      createPublicActions: () => ({}),
    });
    server = started.server;
    baseUrl = started.baseUrl;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it("assembles a non-trivial set of actions", () => {
    expect(assembledNames.length).toBeGreaterThan(50);
    expect(assembledNames).toContain("setDayEntryOrder");
  });

  it.each(assembledNames.map((name) => [name] as const))(
    "serves the assembled action %s (no 404 unknown action)",
    async (name) => {
      const res = await post(baseUrl, name, {});
      expect(res.status).not.toBe(404);
    },
  );

  it("still answers 404 for a name the assembly does not provide", async () => {
    const res = await post(baseUrl, "noSuchAction", {});
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "unknown action: noSuchAction" });
  });
});

// The reported failure itself, end to end over HTTP with the
// real assembly: the reorder panel's save (Issue #178) must
// succeed and the saved order must ride the next getRange.
// Runs only when SCHEDULE_DATABASE_URL is set.
const url = process.env.SCHEDULE_DATABASE_URL;
const A = "school-a";
const DATE = "2027-10-02";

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

describe.skipIf(!url)("setDayEntryOrder over HTTP (Issue #178)", () => {
  let queryClient: ReturnType<typeof postgres>;
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const admin = postgres(url as string, { max: 1 });
    await admin.unsafe("drop schema public cascade");
    await admin.unsafe("create schema public");
    await admin.unsafe("drop schema if exists drizzle cascade");
    await admin.end();

    const created: { db: Db; queryClient: ReturnType<typeof postgres> } = createDb(url);
    const db = created.db;
    queryClient = created.queryClient;
    await runMigrations(db);

    const fake = new FakePlatform();
    fake.events.set("ev-1", eventRecord("ev-1", "運動会"));
    fake.events.set("ev-2", eventRecord("ev-2", "PTA総会"));
    fake.absences.set("ab-1", absenceRecord("ab-1"));
    const client = createPlatformApiClient({
      baseUrl: "http://platform.test",
      fetchImpl: fake.fetch,
    });

    const views = createViewActions(db);
    await views.upsertViewDefinition.run(
      { ...authContext, role: "Admin" },
      {
        id: "view-staff",
        name: "職員用月表",
        layout: "month_rows",
        audience: "staff",
        periodScope: "month",
        columns: [{ id: "col-events", sourceKind: "event_category", sort: 1 }],
      },
    );

    const started = await startApp({
      auth: { verifyRequest: async () => authContext },
      createActions: (cookie) => createScheduleActions(db, client, cookie),
      createPublicActions: () => ({}),
    });
    server = started.server;
    baseUrl = started.baseUrl;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await queryClient.end();
  });

  it("saves a day's entry order and reads it back on getRange", async () => {
    const entries = [
      { kind: "absence", id: "ab-1" },
      { kind: "event", id: "ev-2" },
      { kind: "event", id: "ev-1" },
    ];
    const save = await post(baseUrl, "setDayEntryOrder", { date: DATE, entries });
    expect(save.status).toBe(200);
    expect(await save.json()).toEqual({ saved: true });

    const range = await post(baseUrl, "getRange", {
      viewId: "view-staff",
      from: DATE,
      to: DATE,
    });
    expect(range.status).toBe(200);
    const body = (await range.json()) as {
      days: { date: string; entryOrder: { kind: string; id: string }[] }[];
    };
    const day = body.days.find((d) => d.date === DATE);
    expect(day?.entryOrder).toEqual(entries);
  });
});
