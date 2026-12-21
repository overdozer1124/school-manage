import type { Server } from "node:http";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadAuthConfig, type AuthConfig } from "../src/auth/config.js";
import { signSessionToken } from "../src/auth/tokens.js";
import { createAbsenceStore, createAbsenceSubdivisionStore } from "../src/db/absences.js";
import { createAuthStore } from "../src/db/authStore.js";
import { createDb, type Db } from "../src/db/client.js";
import { createMasterStore, type MasterStore } from "../src/db/masters.js";
import { runMigrations } from "../src/db/migrate.js";
import {
  dayPatterns,
  dayPatternPeriods,
  dayRecords,
  memberships,
  persons,
  productRoles,
  schools,
  staffMembers,
} from "../src/db/schema.js";

// Leave slots (Issue #202): the platform master of 年休の区分，
// its CRUD over the masters API, and the platform's own check of
// an absence whose time is the new leave_slots shape — the slots
// exist, fit the subdivision and each day's type, and do not
// overlap. The example master is Araki's municipality's five
// slots: ①②③ on class days, ④⑤ on long vacations, all 年休.
// Runs only when PLATFORM_DATABASE_URL is set (vitest.config).
const url = process.env.PLATFORM_DATABASE_URL;

const A = "school-a";
const B = "school-b";
const SECRET = "leave-slots-test-secret";
const SLOTS = "/platform/api/v1/masters/leave-slots";
const ABSENCES = "/platform/api/v1/calendar/absences";

const slotBody = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: `年休${id}`,
  mark: "",
  startsAt: "09:00",
  endsAt: "10:00",
  dayTypes: ["class_day"],
  subdivisionKeys: ["annual"],
  sortOrder: 0,
  active: true,
  ...over,
});

const ARAKI = [
  slotBody("s1", { name: "年休①", mark: "①", startsAt: "08:10", endsAt: "12:55", sortOrder: 10 }),
  slotBody("s2", { name: "年休②", mark: "②", startsAt: "13:25", endsAt: "16:00", sortOrder: 20 }),
  slotBody("s3", { name: "年休③", mark: "③", startsAt: "16:15", endsAt: "16:40", sortOrder: 30 }),
  slotBody("s4", {
    name: "年休④",
    mark: "④",
    startsAt: "08:10",
    endsAt: "12:10",
    dayTypes: ["long_vacation"],
    sortOrder: 40,
  }),
  slotBody("s5", {
    name: "年休⑤",
    mark: "⑤",
    startsAt: "12:55",
    endsAt: "16:40",
    dayTypes: ["long_vacation"],
    sortOrder: 50,
  }),
];

describe.skipIf(!url)("leave slots", () => {
  let db: Db;
  let queryClient: ReturnType<typeof postgres>;
  let masterStore: MasterStore;
  let config: AuthConfig;
  let server: Server;
  let baseUrl: string;

  function sessionCookie(personId: string, schoolId: string): string {
    const token = signSessionToken(config, {
      personId,
      schoolId,
      email: `${personId}@example.jp`,
    });
    return `platform_session=${encodeURIComponent(token)}`;
  }

  const editorA = () => sessionCookie("person-editor", A);
  const viewerA = () => sessionCookie("person-teacher1", A);
  const editorB = () => sessionCookie("person-b", B);

  interface Json {
    id?: string;
    revision?: number;
    items?: Json[];
    error?: string;
    [key: string]: unknown;
  }

  async function api(
    method: string,
    path: string,
    options: { cookie?: string; body?: unknown } = {},
  ): Promise<{ status: number; json: Json }> {
    const init: RequestInit = {
      method,
      headers: {
        ...(options.cookie ? { cookie: options.cookie } : {}),
        ...(options.body !== undefined ? { "content-type": "application/json" } : {}),
      },
    };
    if (options.body !== undefined) init.body = JSON.stringify(options.body);
    const res = await fetch(`${baseUrl}${path}`, init);
    const json = (res.status === 204 ? {} : await res.json().catch(() => ({}))) as Json;
    return { status: res.status, json };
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
    masterStore = createMasterStore(db);

    await db.insert(schools).values([
      { schoolId: A, slug: "school-a", name: "A校" },
      { schoolId: B, slug: "school-b", name: "B校" },
    ]);
    await db.insert(persons).values([
      { id: "person-editor", email: "editor@example.jp", displayName: "編集者" },
      { id: "person-teacher1", email: "teacher1@example.jp", displayName: "教員1" },
      { id: "person-b", email: "b@example.jp", displayName: "B校教員" },
    ]);
    await db.insert(staffMembers).values([
      {
        schoolId: A,
        id: "staff-1",
        name: "教員1",
        shortName: "教員1",
        sortOrder: 1,
        revision: 1,
        updatedBy: "person-editor",
        updatedVia: "platform",
      },
    ]);
    await db.insert(memberships).values([
      {
        id: "membership-editor-a",
        schoolId: A,
        personId: "person-editor",
        status: "approved",
        teacherId: null,
      },
      {
        id: "membership-teacher1-a",
        schoolId: A,
        personId: "person-teacher1",
        status: "approved",
        teacherId: "staff-1",
      },
      {
        id: "membership-b",
        schoolId: B,
        personId: "person-b",
        status: "approved",
        teacherId: null,
      },
    ]);
    await db.insert(productRoles).values([
      {
        id: "role-editor-schedule",
        schoolId: A,
        membershipId: "membership-editor-a",
        product: "schedule",
        role: "Editor",
      },
      {
        id: "role-teacher1-schedule",
        schoolId: A,
        membershipId: "membership-teacher1-a",
        product: "schedule",
        role: "Viewer",
      },
      {
        id: "role-b-schedule",
        schoolId: B,
        membershipId: "membership-b",
        product: "schedule",
        role: "Editor",
      },
    ]);

    // The default leave subdivisions （年休 annual, 病休 sick, …)
    // for school A, so absences can name them.
    await createAbsenceSubdivisionStore(db).applyDefaults(A, {
      userId: "person-editor",
      via: "platform",
    });

    config = loadAuthConfig({ JWT_SECRET: SECRET });
    const app = createApp({
      masters: { config, authStore: createAuthStore(db), masterStore },
      absences: {
        config,
        authStore: createAuthStore(db),
        absenceStore: createAbsenceStore(db),
        subdivisionStore: createAbsenceSubdivisionStore(db),
      },
    });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const address = server.address();
    baseUrl = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  });

  afterAll(async () => {
    server?.close();
    await queryClient?.end();
  });

  it("creates the five slots and lists them in sort order for any staff reader", async () => {
    for (const body of ARAKI) {
      const created = await api("POST", SLOTS, { cookie: editorA(), body });
      expect(created.status, JSON.stringify(created.json)).toBe(201);
      expect(created.json.revision).toBe(1);
    }
    const listed = await api("GET", SLOTS, { cookie: viewerA() });
    expect(listed.status).toBe(200);
    expect((listed.json.items ?? []).map((s) => s.id)).toEqual(["s1", "s2", "s3", "s4", "s5"]);
    const otherSchool = await api("GET", SLOTS, { cookie: editorB() });
    expect(otherSchool.json.items ?? []).toEqual([]);
  });

  it("refuses a slot whose end is not after its start, and one with no day types", async () => {
    const backwards = await api("POST", SLOTS, {
      cookie: editorA(),
      body: slotBody("bad-1", { startsAt: "12:00", endsAt: "11:00" }),
    });
    expect(backwards.status).toBe(400);
    const noDays = await api("POST", SLOTS, {
      cookie: editorA(),
      body: slotBody("bad-2", { dayTypes: [] }),
    });
    expect(noDays.status).toBe(400);
  });

  it("updates a slot under the revision lock and retires it out of the choices", async () => {
    const updated = await api("PUT", `${SLOTS}/s3`, {
      cookie: editorA(),
      body: { ...ARAKI[2], mark: "③", revision: 1 },
    });
    expect(updated.status, JSON.stringify(updated.json)).toBe(200);
    expect(updated.json.revision).toBe(2);
    const stale = await api("PUT", `${SLOTS}/s3`, {
      cookie: editorA(),
      body: { ...ARAKI[2], revision: 1 },
    });
    expect(stale.status).toBe(409);
  });

  const absenceWithSlots = (id: string, time: Record<string, unknown>, over = {}) => ({
    id,
    staffId: "staff-1",
    fromDate: "2026-11-10", // a Tuesday: a class day by the weekday default
    toDate: "2026-11-10",
    time,
    kind: "leave",
    subdivisionKey: "annual",
    purpose: null,
    note: null,
    location: null,
    certainty: "tentative",
    ...over,
  });

  const slotsTime = (slotIds: string[], over: Record<string, unknown> = {}) => ({
    kind: "leave_slots",
    slotIds,
    hoursBefore: null,
    hoursAfter: null,
    startsBefore: null,
    startsAfter: null,
    ...over,
  });

  it("stores a leave taken as 1h＋年休②③ and reads it back whole", async () => {
    const created = await api("POST", ABSENCES, {
      cookie: editorA(),
      body: absenceWithSlots("abs-slots-1", slotsTime(["s3", "s2"], { hoursBefore: 1 })),
    });
    expect(created.status, JSON.stringify(created.json)).toBe(201);
    const listed = await api("GET", `${ABSENCES}?from=2026-11-01&to=2026-11-30`, {
      cookie: editorA(),
    });
    const row = (listed.json.items ?? []).find((r) => r.id === "abs-slots-1");
    expect(row?.time).toEqual(slotsTime(["s3", "s2"], { hoursBefore: 1 }));
  });

  it("refuses a slot the school has not defined", async () => {
    const created = await api("POST", ABSENCES, {
      cookie: editorA(),
      body: absenceWithSlots("abs-slots-unknown", slotsTime(["nope"])),
    });
    expect(created.status).toBe(400);
  });

  it("refuses a long-vacation slot on a class day", async () => {
    const created = await api("POST", ABSENCES, {
      cookie: editorA(),
      body: absenceWithSlots("abs-slots-daytype", slotsTime(["s4"])),
    });
    expect(created.status).toBe(400);
  });

  it("refuses a slot the subdivision does not allow", async () => {
    const created = await api("POST", ABSENCES, {
      cookie: editorA(),
      body: absenceWithSlots("abs-slots-subdiv", slotsTime(["s2"]), {
        subdivisionKey: "sick",
      }),
    });
    expect(created.status).toBe(400);
  });

  it("stores ①② together (their times only touch the break) but refuses an overlapping pair", async () => {
    const stored = await api("POST", ABSENCES, {
      cookie: editorA(),
      body: absenceWithSlots("abs-slots-pair", slotsTime(["s1", "s2"])),
    });
    expect(stored.status, JSON.stringify(stored.json)).toBe(201);

    // A slot reaching into ①'s span, on the same day type and
    // subdivision: the pair can never be taken together.
    const extra = await api("POST", SLOTS, {
      cookie: editorA(),
      body: slotBody("sx", {
        name: "年休X",
        mark: "X",
        startsAt: "12:00",
        endsAt: "13:00",
        sortOrder: 15,
      }),
    });
    expect(extra.status, JSON.stringify(extra.json)).toBe(201);
    const overlap = await api("POST", ABSENCES, {
      cookie: editorA(),
      body: absenceWithSlots("abs-slots-overlap", slotsTime(["s1", "sx"])),
    });
    expect(overlap.status).toBe(400);
  });

  it("refuses a leave_slots time with no subdivision", async () => {
    const noSubdivision = await api("POST", ABSENCES, {
      cookie: editorA(),
      body: absenceWithSlots("abs-slots-nosub", slotsTime(["s2"]), {
        subdivisionKey: null,
      }),
    });
    expect(noSubdivision.status).toBe(400);
  });

  it("refuses added hours that do not stand on their own side of the slots", async () => {
    // ② stands 13:25–16:00. An hour before it recorded from
    // 13:00 ends at 14:00, past its start; an hour after it
    // recorded from 15:30 begins before its end.
    const before = await api("POST", ABSENCES, {
      cookie: editorA(),
      body: absenceWithSlots(
        "abs-slots-before-overlap",
        slotsTime(["s2"], { hoursBefore: 1, startsBefore: "13:00" }),
      ),
    });
    expect(before.status).toBe(400);
    const after = await api("POST", ABSENCES, {
      cookie: editorA(),
      body: absenceWithSlots(
        "abs-slots-after-overlap",
        slotsTime(["s2"], { hoursAfter: 1, startsAfter: "15:30" }),
      ),
    });
    expect(after.status).toBe(400);
    // Hours placed wholly on the wrong side touch no slot at
    // all — the hour before stands after ②, the hour after
    // stands before it — and are refused all the same.
    const beforeWrongSide = await api("POST", ABSENCES, {
      cookie: editorA(),
      body: absenceWithSlots(
        "abs-slots-before-wrong-side",
        slotsTime(["s2"], { hoursBefore: 1, startsBefore: "17:00" }),
      ),
    });
    expect(beforeWrongSide.status).toBe(400);
    const afterWrongSide = await api("POST", ABSENCES, {
      cookie: editorA(),
      body: absenceWithSlots(
        "abs-slots-after-wrong-side",
        slotsTime(["s2"], { hoursAfter: 1, startsAfter: "09:00" }),
      ),
    });
    expect(afterWrongSide.status).toBe(400);
    // An hour that only touches ②'s start (12:25 + 1h ends at
    // 13:25) stands.
    const touching = await api("POST", ABSENCES, {
      cookie: editorA(),
      body: absenceWithSlots(
        "abs-slots-before-touching",
        slotsTime(["s2"], { hoursBefore: 1, startsBefore: "12:25" }),
      ),
    });
    expect(touching.status, JSON.stringify(touching.json)).toBe(201);
  });

  it("refuses to delete a slot an absence still names; retiring stays possible", async () => {
    const removed = await api("DELETE", `${SLOTS}/s2`, {
      cookie: editorA(),
      body: { revision: 1 },
    });
    expect(removed.status).toBe(409);
    const current = await api("GET", `${SLOTS}/s2`, { cookie: editorA() });
    const retired = await api("PUT", `${SLOTS}/s2`, {
      cookie: editorA(),
      body: { ...ARAKI[1], active: false, revision: current.json.revision },
    });
    expect(retired.status).toBe(200);
    // A retired slot can no longer be written into a new absence.
    const created = await api("POST", ABSENCES, {
      cookie: editorA(),
      body: absenceWithSlots("abs-slots-retired", slotsTime(["s2"])),
    });
    expect(created.status).toBe(400);
  });
  it("checks each date against its own pattern even on direct writes (#290)", async () => {
    const meta = {
      schoolId: A,
      revision: 1,
      updatedBy: "person-editor",
      updatedVia: "platform" as const,
    };
    for (const [id, date, endsAt] of [
      ["a", "2026-11-12", "13:55"],
      ["b", "2026-11-13", "13:54"],
    ] as const) {
      await db.insert(dayPatterns).values({ ...meta, id, kind: "normal", code: id, name: id });
      await db.insert(dayPatternPeriods).values({
        schoolId: A,
        id,
        dayPatternId: id,
        period: 1,
        label: "1",
        startsAt: "08:10",
        endsAt,
      });
      await db
        .insert(dayRecords)
        .values({ ...meta, id, date, dayType: "class_day", dayScheduleId: id });
    }
    const save = (id: string, toDate: string) =>
      api("POST", ABSENCES, {
        cookie: editorA(),
        body: absenceWithSlots(id, slotsTime(["s1"], { hoursAfter: 1 }), {
          fromDate: "2026-11-12",
          toDate,
        }),
      });
    expect((await save("within", "2026-11-12")).status).toBe(201);
    expect((await save("outside", "2026-11-13")).status).toBe(400);
  });
});
