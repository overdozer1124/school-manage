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
import { memberships, persons, productRoles, schools, staffMembers } from "../src/db/schema.js";

// Leave classification visibility (Issue #203): a school may
// set a leave classification to be shown to other staff. The
// default is hidden — the standing rule (DESIGN-AUTH-TENANCY
// D-5) — only an Admin of the school may change the setting,
// and even a shown classification never opens the leave's
// texts (purpose, note, location) to anyone but an Admin and
// the person themselves. A slots leave under a hidden
// classification still returns its slot ids and added hours
// to other staff; only the classification is withheld.
// Runs only when PLATFORM_DATABASE_URL is set (vitest.config).
const url = process.env.PLATFORM_DATABASE_URL;

const A = "school-a";
const SECRET = "leave-visibility-test-secret";
const SUBDIVISIONS = "/platform/api/v1/calendar/absence-subdivisions";
const SLOTS = "/platform/api/v1/masters/leave-slots";
const ABSENCES = "/platform/api/v1/calendar/absences";

describe.skipIf(!url)("leave classification visibility", () => {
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

  const adminA = () => sessionCookie("person-admin", A);
  const editorA = () => sessionCookie("person-editor", A);
  const teacher1A = () => sessionCookie("person-teacher1", A);
  const teacher2A = () => sessionCookie("person-teacher2", A);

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

  async function listedAbsence(cookie: string, id: string): Promise<Json> {
    const listed = await api("GET", `${ABSENCES}?from=2026-11-01&to=2026-11-30`, { cookie });
    expect(listed.status).toBe(200);
    const row = (listed.json.items ?? []).find((r) => r.id === id);
    if (!row) throw new Error(`absence ${id} not listed`);
    return row;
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
    void masterStore;

    await db.insert(schools).values([{ schoolId: A, slug: "school-a", name: "A校" }]);
    await db.insert(persons).values([
      { id: "person-admin", email: "admin@example.jp", displayName: "管理者" },
      { id: "person-editor", email: "editor@example.jp", displayName: "編集者" },
      { id: "person-teacher1", email: "teacher1@example.jp", displayName: "教員1" },
      { id: "person-teacher2", email: "teacher2@example.jp", displayName: "教員2" },
    ]);
    await db.insert(staffMembers).values([
      {
        schoolId: A,
        id: "staff-1",
        name: "教員1",
        shortName: "教員1",
        sortOrder: 1,
        revision: 1,
        updatedBy: "person-admin",
        updatedVia: "platform",
      },
      {
        schoolId: A,
        id: "staff-2",
        name: "教員2",
        shortName: "教員2",
        sortOrder: 2,
        revision: 1,
        updatedBy: "person-admin",
        updatedVia: "platform",
      },
    ]);
    await db.insert(memberships).values([
      {
        id: "membership-admin-a",
        schoolId: A,
        personId: "person-admin",
        status: "approved",
        teacherId: null,
      },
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
        id: "membership-teacher2-a",
        schoolId: A,
        personId: "person-teacher2",
        status: "approved",
        teacherId: "staff-2",
      },
    ]);
    await db.insert(productRoles).values([
      {
        id: "role-admin-schedule",
        schoolId: A,
        membershipId: "membership-admin-a",
        product: "schedule",
        role: "Admin",
      },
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
        id: "role-teacher2-schedule",
        schoolId: A,
        membershipId: "membership-teacher2-a",
        product: "schedule",
        role: "Viewer",
      },
    ]);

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

  it("defaults every classification to hidden, the shipped ones included", async () => {
    const applied = await api("POST", `${SUBDIVISIONS}/apply-defaults`, {
      cookie: adminA(),
      body: {},
    });
    expect(applied.status, JSON.stringify(applied.json)).toBe(201);
    expect(applied.json.items?.length).toBe(8);
    for (const item of applied.json.items ?? []) {
      expect(item.visibleToStaff).toBe(false);
    }
    // A classification created without the setting is hidden too.
    const created = await api("POST", SUBDIVISIONS, {
      cookie: adminA(),
      body: { id: "subdiv-care", code: "leave", key: "care", label: "介護休暇" },
    });
    expect(created.status, JSON.stringify(created.json)).toBe(201);
    expect(created.json.visibleToStaff).toBe(false);
  });

  it("lets only an Admin change the visibility setting", async () => {
    const listed = await api("GET", SUBDIVISIONS, { cookie: adminA() });
    const annual = (listed.json.items ?? []).find((s) => s.key === "annual");
    if (!annual?.id || !annual.revision) throw new Error("no annual subdivision");

    // An Editor (a writer, not an Admin) may rename a
    // classification but may not flip its visibility.
    const renamed = await api("PUT", `${SUBDIVISIONS}/${annual.id}`, {
      cookie: editorA(),
      body: {
        id: annual.id,
        code: "leave",
        key: "annual",
        label: "年次休暇",
        revision: annual.revision,
      },
    });
    expect(renamed.status, JSON.stringify(renamed.json)).toBe(200);
    const flipped = await api("PUT", `${SUBDIVISIONS}/${annual.id}`, {
      cookie: editorA(),
      body: {
        id: annual.id,
        code: "leave",
        key: "annual",
        label: "年次休暇",
        visibleToStaff: true,
        revision: renamed.json.revision,
      },
    });
    expect(flipped.status).toBe(403);
    // Nor create one already visible.
    const createdVisible = await api("POST", SUBDIVISIONS, {
      cookie: editorA(),
      body: {
        id: "subdiv-editor-visible",
        code: "leave",
        key: "editor_visible",
        label: "編集者の分類",
        visibleToStaff: true,
      },
    });
    expect(createdVisible.status).toBe(403);

    // The Admin flips it, and the stored record says so.
    const byAdmin = await api("PUT", `${SUBDIVISIONS}/${annual.id}`, {
      cookie: adminA(),
      body: {
        id: annual.id,
        code: "leave",
        key: "annual",
        label: "年次休暇",
        visibleToStaff: true,
        revision: renamed.json.revision,
      },
    });
    expect(byAdmin.status, JSON.stringify(byAdmin.json)).toBe(200);
    expect(byAdmin.json.visibleToStaff).toBe(true);
    expect(byAdmin.json.label).toBe("年次休暇");
  });

  it("shows a visible classification to other staff, but never the leave's texts", async () => {
    const created = await api("POST", ABSENCES, {
      cookie: adminA(),
      body: {
        id: "abs-annual",
        staffId: "staff-1",
        fromDate: "2026-11-10",
        toDate: "2026-11-10",
        time: { kind: "all_day" },
        kind: "leave",
        subdivisionKey: "annual",
        purpose: "通院のため",
        note: "午後の再診あり",
        location: "市民病院",
        certainty: "confirmed",
      },
    });
    expect(created.status, JSON.stringify(created.json)).toBe(201);

    // Another staff member: the classification （年休， set
    // visible in the previous test) is there, the texts are not.
    const forColleague = await listedAbsence(teacher2A(), "abs-annual");
    expect(forColleague.subdivisionKey).toBe("annual");
    expect("purpose" in forColleague).toBe(false);
    expect("note" in forColleague).toBe(false);
    expect("location" in forColleague).toBe(false);

    // The person themselves and an Admin read everything.
    for (const cookie of [teacher1A(), adminA()]) {
      const full = await listedAbsence(cookie, "abs-annual");
      expect(full.subdivisionKey).toBe("annual");
      expect(full.purpose).toBe("通院のため");
      expect(full.note).toBe("午後の再診あり");
      expect(full.location).toBe("市民病院");
    }

    // A single read is shaped the same way.
    const single = await api("GET", `${ABSENCES}/abs-annual`, { cookie: teacher2A() });
    expect(single.json.subdivisionKey).toBe("annual");
    expect("purpose" in single.json).toBe(false);
  });

  it("keeps a hidden classification back, while its slots and added hours still go out", async () => {
    // One slot both classifications may be taken under.
    const slot = await api("POST", SLOTS, {
      cookie: adminA(),
      body: {
        id: "s2",
        name: "年休②",
        mark: "②",
        startsAt: "13:25",
        endsAt: "16:00",
        dayTypes: ["class_day"],
        subdivisionKeys: ["annual", "sick"],
        sortOrder: 20,
        active: true,
      },
    });
    expect(slot.status, JSON.stringify(slot.json)).toBe(201);

    const created = await api("POST", ABSENCES, {
      cookie: adminA(),
      body: {
        id: "abs-sick-slots",
        staffId: "staff-1",
        fromDate: "2026-11-10", // a Tuesday: a class day by the weekday default
        toDate: "2026-11-10",
        time: {
          kind: "leave_slots",
          slotIds: ["s2"],
          hoursBefore: 1,
          hoursAfter: null,
          startsBefore: null,
          startsAfter: null,
        },
        kind: "leave",
        subdivisionKey: "sick",
        purpose: null,
        note: null,
        location: null,
        certainty: "tentative",
      },
    });
    expect(created.status, JSON.stringify(created.json)).toBe(201);

    // 病休 is still hidden: another staff member gets the
    // absence with its time whole — slot ids and the added
    // hour ride along — and no classification.
    for (const cookie of [teacher1A(), adminA()]) {
      const full = await listedAbsence(cookie, "abs-sick-slots");
      expect(full.subdivisionKey).toBe("sick");
      expect(full.time).toMatchObject({ kind: "leave_slots", slotIds: ["s2"], hoursBefore: 1 });
    }
    const forColleague = await listedAbsence(teacher2A(), "abs-sick-slots");
    expect("subdivisionKey" in forColleague).toBe(false);
    expect(forColleague.time).toEqual({
      kind: "leave_slots",
      slotIds: ["s2"],
      hoursBefore: 1,
      hoursAfter: null,
      startsBefore: null,
      startsAfter: null,
    });
  });

  it("carries a visible classification's text style to other staff, its texts still back (Issue #250 follow-up)", async () => {
    const created = await api("POST", ABSENCES, {
      cookie: adminA(),
      body: {
        id: "abs-annual-styled",
        staffId: "staff-1",
        fromDate: "2026-11-11",
        toDate: "2026-11-11",
        time: { kind: "all_day" },
        kind: "leave",
        subdivisionKey: "annual",
        purpose: "私用のため",
        note: null,
        location: null,
        textColor: "green",
        bold: true,
        certainty: "confirmed",
      },
    });
    expect(created.status, JSON.stringify(created.json)).toBe(201);

    // 年休 is set visible to staff (an earlier test), so the
    // style rides with the classification: it can tell a
    // colleague nothing the classification's name does not.
    // The texts stay back, as they do for every classification.
    const forColleague = await listedAbsence(teacher2A(), "abs-annual-styled");
    expect(forColleague.subdivisionKey).toBe("annual");
    expect(forColleague.textColor).toBe("green");
    expect(forColleague.bold).toBe(true);
    expect("purpose" in forColleague).toBe(false);
  });
});
