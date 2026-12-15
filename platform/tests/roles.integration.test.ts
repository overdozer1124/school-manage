import type { Server } from "node:http";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadAuthConfig, type AuthConfig } from "../src/auth/config.js";
import { signSessionToken } from "../src/auth/tokens.js";
import { createAbsenceStore, createAbsenceSubdivisionStore } from "../src/db/absences.js";
import { createAuthStore } from "../src/db/authStore.js";
import { createDb, type Db } from "../src/db/client.js";
import { createEventStore } from "../src/db/events.js";
import { createMasterStore } from "../src/db/masters.js";
import { runMigrations } from "../src/db/migrate.js";
import { memberships, persons, productRoles, schools, staffMembers } from "../src/db/schema.js";

// Roles (Issue #204): the platform masters of 役職 and their
// assignments, the absence fields an entry under a role carries
// (roleId / groupId), and the role assignee of an event. The
// masters ride the shared masters API; the absence fields follow
// the Issue #200 arrangement (an omitted value keeps the stored
// one, an explicit null clears it); a role of another school is
// refused everywhere it can be named.
// Runs only when PLATFORM_DATABASE_URL is set (vitest.config).
const url = process.env.PLATFORM_DATABASE_URL;

const A = "school-a";
const B = "school-b";
const SECRET = "roles-test-secret";
const ROLES = "/platform/api/v1/masters/roles";
const ASSIGNMENTS = "/platform/api/v1/masters/role-assignments";
const ABSENCES = "/platform/api/v1/calendar/absences";
const EVENTS = "/platform/api/v1/calendar/events";

const roleBody = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: "教務主任",
  shortName: "教務",
  sortOrder: 10,
  active: true,
  ...over,
});

const assignmentBody = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  roleId: "role-1",
  staffId: "staff-1",
  fromDate: "2026-04-01",
  toDate: null,
  ...over,
});

function absenceInput(id: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    staffId: "staff-1",
    fromDate: "2026-11-10",
    toDate: "2026-11-10",
    time: { kind: "all_day" },
    kind: "training",
    subdivisionKey: null,
    purpose: "県教研大会",
    note: null,
    location: null,
    certainty: "confirmed",
    ...over,
  };
}

function eventInput(id: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    title: "出張",
    kind: "other",
    kindLabel: "研修",
    datePrecision: "day",
    startsOn: "2026-11-10",
    endsOn: "2026-11-10",
    time: { kind: "all_day" },
    locationId: null,
    locationText: null,
    purpose: null,
    description: null,
    certainty: "tentative",
    visibility: "staff_only",
    targets: [],
    impacts: [],
    assignees: [],
    ...over,
  };
}

describe.skipIf(!url)("roles", () => {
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

  const editorA = () => sessionCookie("person-editor", A);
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
    const masterStore = createMasterStore(db);

    await db.insert(schools).values([
      { schoolId: A, slug: "school-a", name: "A校" },
      { schoolId: B, slug: "school-b", name: "B校" },
    ]);
    await db.insert(persons).values([
      { id: "person-editor", email: "editor@example.jp", displayName: "編集者" },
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
      {
        schoolId: A,
        id: "staff-2",
        name: "教員2",
        shortName: "教員2",
        sortOrder: 2,
        revision: 1,
        updatedBy: "person-editor",
        updatedVia: "platform",
      },
      {
        schoolId: B,
        id: "staff-b",
        name: "B校教員",
        shortName: "B校教員",
        sortOrder: 1,
        revision: 1,
        updatedBy: "person-b",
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
        id: "role-b-schedule",
        schoolId: B,
        membershipId: "membership-b",
        product: "schedule",
        role: "Editor",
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
      events: { config, authStore: createAuthStore(db), eventStore: createEventStore(db) },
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

  it("creates, lists, updates and deletes a role through the masters API", async () => {
    const created = await api("POST", ROLES, { cookie: editorA(), body: roleBody("role-1") });
    expect(created.status).toBe(201);
    expect(created.json.name).toBe("教務主任");
    expect(created.json.revision).toBe(1);

    const listed = await api("GET", ROLES, { cookie: editorA() });
    expect(listed.json.items?.map((i) => i.id)).toContain("role-1");

    // Another school does not see it.
    const listedB = await api("GET", ROLES, { cookie: editorB() });
    expect(listedB.json.items).toEqual([]);

    const updated = await api("PUT", `${ROLES}/role-1`, {
      cookie: editorA(),
      body: roleBody("role-1", { name: "教務主任（改）", revision: 1 }),
    });
    expect(updated.status).toBe(200);
    expect(updated.json.name).toBe("教務主任（改）");
    expect(updated.json.revision).toBe(2);

    const removed = await api("DELETE", `${ROLES}/role-1`, {
      cookie: editorA(),
      body: { revision: 2 },
    });
    expect(removed.status).toBe(204);
  });

  it("keeps assignments with their period, and refuses a period ending before it starts", async () => {
    await api("POST", ROLES, { cookie: editorA(), body: roleBody("role-1") });
    const created = await api("POST", ASSIGNMENTS, {
      cookie: editorA(),
      body: assignmentBody("as-1", { toDate: "2027-03-31" }),
    });
    expect(created.status).toBe(201);
    expect(created.json.toDate).toBe("2027-03-31");

    const bad = await api("POST", ASSIGNMENTS, {
      cookie: editorA(),
      body: assignmentBody("as-2", { fromDate: "2026-04-01", toDate: "2026-03-31" }),
    });
    expect(bad.status).toBe(400);

    // An assignment naming another school's staff member is refused.
    const foreign = await api("POST", ASSIGNMENTS, {
      cookie: editorA(),
      body: assignmentBody("as-3", { staffId: "staff-b" }),
    });
    expect(foreign.status).toBe(400);

    // Several holders, and one person holding several posts, are ordinary.
    const second = await api("POST", ASSIGNMENTS, {
      cookie: editorA(),
      body: assignmentBody("as-4", { staffId: "staff-2" }),
    });
    expect(second.status).toBe(201);
    await api("POST", ROLES, {
      cookie: editorA(),
      body: roleBody("role-2", { name: "学年主任", shortName: "学年", sortOrder: 20 }),
    });
    const concurrent = await api("POST", ASSIGNMENTS, {
      cookie: editorA(),
      body: assignmentBody("as-5", { roleId: "role-2", staffId: "staff-1" }),
    });
    expect(concurrent.status).toBe(201);
  });

  it("refuses to delete a role an assignment still names", async () => {
    const listed = await api("GET", ROLES, { cookie: editorA() });
    const role = listed.json.items?.find((i) => i.id === "role-1");
    const removed = await api("DELETE", `${ROLES}/role-1`, {
      cookie: editorA(),
      body: { revision: role?.revision },
    });
    expect(removed.status).toBe(409);
  });

  it("carries roleId and groupId on an absence, keeps them when omitted, clears them on null", async () => {
    const created = await api("POST", ABSENCES, {
      cookie: editorA(),
      body: absenceInput("abs-1", { roleId: "role-1", groupId: "grp-1" }),
    });
    expect(created.status).toBe(201);
    expect(created.json.roleId).toBe("role-1");
    expect(created.json.groupId).toBe("grp-1");

    // An update that omits both keeps the stored values.
    const kept = await api("PUT", `${ABSENCES}/abs-1`, {
      cookie: editorA(),
      body: absenceInput("abs-1", { revision: 1, purpose: "別の用務" }),
    });
    expect(kept.status).toBe(200);
    expect(kept.json.roleId).toBe("role-1");
    expect(kept.json.groupId).toBe("grp-1");

    // An explicit null clears them.
    const cleared = await api("PUT", `${ABSENCES}/abs-1`, {
      cookie: editorA(),
      body: absenceInput("abs-1", { revision: 2, roleId: null, groupId: null }),
    });
    expect(cleared.status).toBe(200);
    expect(cleared.json.roleId).toBeNull();
    expect(cleared.json.groupId).toBeNull();

    // A role of another school (or none at all) is refused.
    const foreign = await api("POST", ABSENCES, {
      cookie: editorA(),
      body: absenceInput("abs-2", { roleId: "role-of-b" }),
    });
    expect(foreign.status).toBe(400);
  });

  it("refuses to delete a role an absence still names", async () => {
    await api("POST", ABSENCES, {
      cookie: editorA(),
      body: absenceInput("abs-3", { roleId: "role-2" }),
    });
    const listed = await api("GET", ROLES, { cookie: editorA() });
    const role = listed.json.items?.find((i) => i.id === "role-2");
    const removed = await api("DELETE", `${ROLES}/role-2`, {
      cookie: editorA(),
      body: { revision: role?.revision },
    });
    expect(removed.status).toBe(409);
  });

  it("round-trips a role assignee on an event and refuses another school's role", async () => {
    const created = await api("POST", EVENTS, {
      cookie: editorA(),
      body: eventInput("ev-1", {
        assignees: [{ kind: "role", roleId: "role-1", role: "担当" }],
      }),
    });
    expect(created.status).toBe(201);
    expect(created.json.assignees).toEqual([{ kind: "role", roleId: "role-1", role: "担当" }]);

    const read = await api("GET", `${EVENTS}/ev-1`, { cookie: editorA() });
    expect(read.json.assignees).toEqual([{ kind: "role", roleId: "role-1", role: "担当" }]);

    const foreign = await api("POST", EVENTS, {
      cookie: editorB(),
      body: eventInput("ev-2", {
        assignees: [{ kind: "role", roleId: "role-1", role: null }],
      }),
    });
    expect(foreign.status).not.toBe(201);
  });

  it("records role and role_assignment changes in the outbox", async () => {
    const rows = await queryClient`
      select kind, entity_id from outbox
      where school_id = ${A} and kind in ('role', 'role_assignment')
      order by seq
    `;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((r) => r.kind === "role" && r.entity_id === "role-1")).toBe(true);
    expect(rows.some((r) => r.kind === "role_assignment" && r.entity_id === "as-1")).toBe(true);
  });
});
