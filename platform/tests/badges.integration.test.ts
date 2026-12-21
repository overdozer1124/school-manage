import type { Server } from "node:http";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadAuthConfig, type AuthConfig } from "../src/auth/config.js";
import { signSessionToken } from "../src/auth/tokens.js";
import { createAbsenceStore, createAbsenceSubdivisionStore } from "../src/db/absences.js";
import { createAuthStore } from "../src/db/authStore.js";
import { createDayStore, createHolidayStore } from "../src/db/days.js";
import { createEventStore } from "../src/db/events.js";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { memberships, persons, productRoles, schools, staffMembers } from "../src/db/schema.js";

// Entry badges (Issue #251): the platform stores the badge id
// on the event and absence records — the definitions live in
// the schedule product, so the id is a bare string here, as a
// location id is. These tests cover the storage rules (an
// omitted badge keeps the stored one, an explicit null takes
// it off), the absence privacy rule (a hidden leave's badge
// stays with the Admin and the person, and a colleague's save
// carries it), and the school-admin badge-usage / badge-clear
// endpoints the schedule product's delete flow relays to.
// Runs only when PLATFORM_DATABASE_URL is set (vitest.config).
const url = process.env.PLATFORM_DATABASE_URL;

const A = "school-a";
const SECRET = "badges-test-secret";
const EVENTS = "/platform/api/v1/calendar/events";
const ABSENCES = "/platform/api/v1/calendar/absences";
const BADGE_USAGE = "/platform/api/v1/calendar/badge-usage";
const BADGES_CLEAR = "/platform/api/v1/calendar/badges/clear";
const NOVEMBER = "from=2026-11-01&to=2026-11-30";

function dayEvent(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    title: "行事",
    kind: "event",
    kindLabel: null,
    datePrecision: "day",
    startsOn: "2026-11-10",
    endsOn: null,
    time: { kind: "all_day" },
    locationId: null,
    locationText: null,
    description: null,
    certainty: "tentative",
    visibility: "public",
    targets: [],
    impacts: [],
    assignees: [],
    ...overrides,
  };
}

function absenceInput(
  id: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    staffId: "staff-1",
    fromDate: "2026-11-10",
    toDate: "2026-11-10",
    time: { kind: "all_day" },
    kind: "business_trip",
    subdivisionKey: null,
    purpose: null,
    note: null,
    location: null,
    certainty: "tentative",
    ...overrides,
  };
}

describe.skipIf(!url)("entry badges (Issue #251)", () => {
  let db: Db;
  let queryClient: ReturnType<typeof postgres>;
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
  const viewerA = () => sessionCookie("person-viewer", A);
  // staff-1's own person: the leave below is theirs.
  const selfA = () => sessionCookie("person-self", A);
  // A colleague who is an editor but neither admin nor the person.
  const colleagueA = () => sessionCookie("person-colleague", A);

  interface Json {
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

    await db.insert(schools).values([{ schoolId: A, slug: "school-a", name: "A校" }]);
    await db.insert(persons).values([
      { id: "person-admin", email: "admin@example.jp", displayName: "管理者" },
      { id: "person-editor", email: "editor@example.jp", displayName: "編集者" },
      { id: "person-viewer", email: "viewer@example.jp", displayName: "閲覧者" },
      { id: "person-self", email: "self@example.jp", displayName: "本人" },
      { id: "person-colleague", email: "colleague@example.jp", displayName: "同僚" },
    ]);
    await db.insert(staffMembers).values([
      {
        schoolId: A,
        id: "staff-1",
        name: "山田太郎",
        shortName: "山田",
        sortOrder: 1,
        active: true,
        personId: "person-self",
        revision: 1,
        updatedBy: "person-admin",
        updatedVia: "platform",
      },
      {
        schoolId: A,
        id: "staff-2",
        name: "佐藤花",
        shortName: "佐藤",
        sortOrder: 2,
        active: true,
        personId: "person-colleague",
        revision: 1,
        updatedBy: "person-admin",
        updatedVia: "platform",
      },
    ]);
    await db.insert(memberships).values([
      { id: "m-admin", schoolId: A, personId: "person-admin", status: "approved", teacherId: null },
      {
        id: "m-editor",
        schoolId: A,
        personId: "person-editor",
        status: "approved",
        teacherId: null,
      },
      {
        id: "m-viewer",
        schoolId: A,
        personId: "person-viewer",
        status: "approved",
        teacherId: null,
      },
      {
        id: "m-self",
        schoolId: A,
        personId: "person-self",
        status: "approved",
        teacherId: "staff-1",
      },
      {
        id: "m-colleague",
        schoolId: A,
        personId: "person-colleague",
        status: "approved",
        teacherId: "staff-2",
      },
    ]);
    await db.insert(productRoles).values([
      { id: "r-admin", schoolId: A, membershipId: "m-admin", product: "schedule", role: "Admin" },
      {
        id: "r-editor",
        schoolId: A,
        membershipId: "m-editor",
        product: "schedule",
        role: "Editor",
      },
      {
        id: "r-viewer",
        schoolId: A,
        membershipId: "m-viewer",
        product: "schedule",
        role: "Viewer",
      },
      { id: "r-self", schoolId: A, membershipId: "m-self", product: "schedule", role: "Editor" },
      {
        id: "r-colleague",
        schoolId: A,
        membershipId: "m-colleague",
        product: "schedule",
        role: "Editor",
      },
    ]);

    config = loadAuthConfig({ JWT_SECRET: SECRET });
    const app = createApp({
      events: { config, authStore: createAuthStore(db), eventStore: createEventStore(db) },
      absences: {
        config,
        authStore: createAuthStore(db),
        absenceStore: createAbsenceStore(db),
        subdivisionStore: createAbsenceSubdivisionStore(db),
      },
      calendar: {
        config,
        authStore: createAuthStore(db),
        dayStore: createDayStore(db),
        holidayStore: createHolidayStore(db),
        eventStore: createEventStore(db),
        absenceStore: createAbsenceStore(db),
      },
    });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no server address");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    server.close();
    await queryClient.end();
  });

  for (const [path, build, id] of [
    [EVENTS, dayEvent, "cancel-event"],
    [ABSENCES, absenceInput, "cancel-trip"],
  ] as const) {
    it(`keeps a manual movement marker independently of date edits for ${id}`, async () => {
      const cookie = adminA();
      const key = "move-" + id;
      const url = `${path}/${key}`;
      expect((await api("POST", path, { cookie, body: build(key) })).status).toBe(201);
      const dates =
        path === EVENTS
          ? { startsOn: "2026-11-11" }
          : { fromDate: "2026-11-11", toDate: "2026-11-11" };
      const movedFrom = "2026-10-31";
      for (const [revision, fields, expected] of [
        [1, {}, undefined],
        [2, { movedFrom }, movedFrom],
        [3, {}, movedFrom],
        [4, { movedFrom: null }, undefined],
      ] as const) {
        expect(
          (await api("PUT", url, { cookie, body: build(key, { revision, ...dates, ...fields }) }))
            .status,
        ).toBe(200);
        expect((await api("GET", url, { cookie })).json.movedFrom).toBe(expected);
        const source = await api(
          "GET",
          `${path}?from=${movedFrom}&to=${movedFrom}&includeMoved=1`,
          { cookie },
        );
        expect(source.status).toBe(200);
        expect(JSON.stringify(source.json).includes(key)).toBe(Boolean(expected));
      }
    });
    it(`persists cancellation, a date edit and restoration for ${id}`, async () => {
      const cookie = adminA();
      const url = `${path}/${id}`;
      expect((await api("POST", path, { cookie, body: build(id) })).status).toBe(201);
      const move =
        path === EVENTS
          ? { startsOn: "2026-11-11", title: "変更" }
          : { fromDate: "2026-11-11", toDate: "2026-11-11" };
      for (const [revision, fields] of [
        [1, { cancelled: true }],
        [2, move],
        [3, { ...move, cancelled: false }],
      ] as const) {
        expect(
          (await api("PUT", url, { cookie, body: build(id, { revision, ...fields }) })).status,
        ).toBe(200);
        const read = await api("GET", url, { cookie });
        expect(read.status).toBe(200);
        expect(read.json.cancelled ?? false).toBe(revision !== 3);
        if (revision > 1) expect(read.json).toMatchObject(move);
      }
    });
  }
  it("rejects cancellation of leave", async () => {
    expect(
      (
        await api("POST", ABSENCES, {
          cookie: adminA(),
          body: absenceInput("cancel-leave", { kind: "leave", cancelled: true }),
        })
      ).status,
    ).toBe(400);
  });

  it("stores, reads back, replaces and clears an event's badge", async () => {
    const created = await api("POST", EVENTS, {
      cookie: editorA(),
      body: dayEvent("ev-badge", { badgeId: "badge-important" }),
    });
    expect(created.status).toBe(201);
    expect(created.json.badgeId).toBe("badge-important");

    const fetched = await api("GET", `${EVENTS}/ev-badge`, { cookie: viewerA() });
    expect(fetched.status).toBe(200);
    expect(fetched.json.badgeId).toBe("badge-important");

    const replaced = await api("PUT", `${EVENTS}/ev-badge`, {
      cookie: editorA(),
      body: { ...dayEvent("ev-badge", { badgeId: "badge-confirm" }), revision: 1 },
    });
    expect(replaced.status).toBe(200);
    expect(replaced.json.badgeId).toBe("badge-confirm");

    const cleared = await api("PUT", `${EVENTS}/ev-badge`, {
      cookie: editorA(),
      body: { ...dayEvent("ev-badge", { badgeId: null }), revision: 2 },
    });
    expect(cleared.status).toBe(200);
    expect(cleared.json.badgeId).toBeNull();
  });

  it("keeps the stored badge when an update does not send one", async () => {
    const created = await api("POST", EVENTS, {
      cookie: editorA(),
      body: dayEvent("ev-badge-kept", { badgeId: "badge-confirm" }),
    });
    expect(created.status).toBe(201);

    // A caller that does not know badges at all saves the
    // event for an unrelated change; the badge must survive —
    // the rule every added field follows (Issue #251, 論点6).
    const body = dayEvent("ev-badge-kept", { title: "行事（変更）" });
    expect("badgeId" in body).toBe(false);
    const updated = await api("PUT", `${EVENTS}/ev-badge-kept`, {
      cookie: editorA(),
      body: { ...body, revision: 1 },
    });
    expect(updated.status).toBe(200);
    expect(updated.json.badgeId).toBe("badge-confirm");
  });

  it("stores and clears an absence's badge, and keeps it over a badge-less update", async () => {
    const created = await api("POST", ABSENCES, {
      cookie: editorA(),
      body: absenceInput("abs-badge", { badgeId: "badge-confirm" }),
    });
    expect(created.status).toBe(201);
    expect(created.json.badgeId).toBe("badge-confirm");

    const keptBody = absenceInput("abs-badge", { note: "メモ" });
    expect("badgeId" in keptBody).toBe(false);
    const kept = await api("PUT", `${ABSENCES}/abs-badge`, {
      cookie: editorA(),
      body: { ...keptBody, revision: 1 },
    });
    expect(kept.status).toBe(200);
    expect(kept.json.badgeId).toBe("badge-confirm");

    const cleared = await api("PUT", `${ABSENCES}/abs-badge`, {
      cookie: editorA(),
      body: { ...absenceInput("abs-badge", { badgeId: null }), revision: 2 },
    });
    expect(cleared.status).toBe(200);
    expect(cleared.json.badgeId).toBeNull();
  });

  it("does not let a Viewer attach a badge (create reads as none, update keeps the stored one)", async () => {
    const created = await api("POST", ABSENCES, {
      cookie: viewerA(),
      body: absenceInput("abs-viewer-badge", { staffId: "staff-1", badgeId: "badge-confirm" }),
    });
    // A Viewer's own absence is saved (as tentative), but the
    // badge a non-writer names is not theirs to set.
    if (created.status === 201) {
      expect(created.json.badgeId ?? null).toBeNull();
      const updated = await api("PUT", `${ABSENCES}/abs-viewer-badge`, {
        cookie: editorA(),
        body: { ...absenceInput("abs-viewer-badge", { badgeId: "badge-important" }), revision: 1 },
      });
      expect(updated.status).toBe(200);
      expect(updated.json.badgeId).toBe("badge-important");
      const viewerSave = await api("PUT", `${ABSENCES}/abs-viewer-badge`, {
        cookie: viewerA(),
        body: {
          ...absenceInput("abs-viewer-badge", { badgeId: null, note: "本人のメモ" }),
          revision: 2,
        },
      });
      expect(viewerSave.status).toBe(200);
      expect(viewerSave.json.badgeId).toBe("badge-important");
    } else {
      // A build where a Viewer may not create at all: the
      // refusal itself is the rule.
      expect(created.status).toBe(403);
    }
  });

  it("keeps a hidden leave's badge with the Admin and the person, and carries it over a colleague's save", async () => {
    // The shipped subdivisions start hidden from staff.
    const applied = await api(
      "POST",
      "/platform/api/v1/calendar/absence-subdivisions/apply-defaults",
      {
        cookie: adminA(),
        body: {},
      },
    );
    expect(applied.status).toBe(201);
    // A leave whose subdivision the school hides from
    // colleagues (the default for 年休）: its badge is private
    // under the same judgment as its style (Issue #251).
    const created = await api("POST", ABSENCES, {
      cookie: selfA(),
      body: absenceInput("abs-leave-badge", {
        kind: "leave",
        subdivisionKey: "annual",
        badgeId: "badge-confirm",
      }),
    });
    expect(created.status).toBe(201);
    expect(created.json.badgeId).toBe("badge-confirm");

    const range = await api("GET", `${ABSENCES}?${NOVEMBER}`, { cookie: colleagueA() });
    expect(range.status).toBe(200);
    const items = (range.json.items ?? range.json) as Json[];
    const forColleague = (Array.isArray(items) ? items : []).find(
      (a) => a.id === "abs-leave-badge",
    ) as Json | undefined;
    expect(forColleague).toBeDefined();
    expect("badgeId" in (forColleague as Json)).toBe(false);

    const forAdmin = await api("GET", `${ABSENCES}/abs-leave-badge`, { cookie: adminA() });
    expect(forAdmin.status).toBe(200);
    expect(forAdmin.json.badgeId).toBe("badge-confirm");

    // The colleague saves the leave for an unrelated change
    // (their shape carries no badge): the stored badge must
    // survive their save.
    const colleagueSave = await api("PUT", `${ABSENCES}/abs-leave-badge`, {
      cookie: colleagueA(),
      body: {
        ...absenceInput("abs-leave-badge", { kind: "leave", subdivisionKey: "annual" }),
        revision: 1,
      },
    });
    expect(colleagueSave.status).toBe(200);
    const after = await api("GET", `${ABSENCES}/abs-leave-badge`, { cookie: adminA() });
    expect(after.json.badgeId).toBe("badge-confirm");
  });

  it("counts badge usage and clears a badge off every entry, for school admins only", async () => {
    await api("POST", EVENTS, {
      cookie: editorA(),
      body: dayEvent("ev-usage", { badgeId: "badge-x" }),
    });
    await api("POST", ABSENCES, {
      cookie: editorA(),
      body: absenceInput("abs-usage", { badgeId: "badge-x" }),
    });

    const refused = await api("GET", `${BADGE_USAGE}?badgeId=badge-x`, { cookie: editorA() });
    expect(refused.status).toBe(403);

    const usage = await api("GET", `${BADGE_USAGE}?badgeId=badge-x`, { cookie: adminA() });
    expect(usage.status).toBe(200);
    expect(usage.json).toMatchObject({ events: 1, absences: 1 });

    const clearRefused = await api("POST", BADGES_CLEAR, {
      cookie: editorA(),
      body: { badgeId: "badge-x" },
    });
    expect(clearRefused.status).toBe(403);

    const cleared = await api("POST", BADGES_CLEAR, {
      cookie: adminA(),
      body: { badgeId: "badge-x" },
    });
    expect(cleared.status).toBe(200);
    expect(cleared.json).toMatchObject({ events: 1, absences: 1 });

    const event = await api("GET", `${EVENTS}/ev-usage`, { cookie: adminA() });
    expect(event.json.badgeId).toBeNull();
    const absence = await api("GET", `${ABSENCES}/abs-usage`, { cookie: adminA() });
    expect(absence.json.badgeId).toBeNull();

    const after = await api("GET", `${BADGE_USAGE}?badgeId=badge-x`, { cookie: adminA() });
    expect(after.json).toMatchObject({ events: 0, absences: 0 });
  });
});
