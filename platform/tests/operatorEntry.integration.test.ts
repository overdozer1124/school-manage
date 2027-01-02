import type { Server } from "node:http";
import { eq } from "drizzle-orm";
import jwt from "jsonwebtoken";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadAuthConfig, type AuthConfig } from "../src/auth/config.js";
import { signSessionToken, verifyAuthToken } from "../src/auth/tokens.js";
import { createAbsenceStore, createAbsenceSubdivisionStore } from "../src/db/absences.js";
import { createAttachmentStore } from "../src/db/attachments.js";
import { createAuthStore } from "../src/db/authStore.js";
import { createChangeStore } from "../src/db/changes.js";
import { createDb, type Db } from "../src/db/client.js";
import { createDayStore, createHolidayStore } from "../src/db/days.js";
import { createEventStore } from "../src/db/events.js";
import { createMasterStore } from "../src/db/masters.js";
import { createMembershipAdminStore } from "../src/db/membershipAdmin.js";
import { runMigrations } from "../src/db/migrate.js";
import {
  auditLog,
  memberships,
  persons,
  platformAdmins,
  productEntitlements,
  productRoles,
  schools,
  staffMembers,
} from "../src/db/schema.js";

// The operator's entry into a school (Issue #417) against a real
// Postgres and the real HTTP app. The operator belongs to the home
// school alone, where they are a Viewer; the school they enter has no
// entitlement at all. Two servers share the database and the secret
// and differ only in the switch.
// Runs only when PLATFORM_DATABASE_URL is set (see vitest.config.ts).
const url = process.env.PLATFORM_DATABASE_URL;

const HOME = "school-home";
const TARGET = "school-target";
const NO_SLUG = "school-no-slug";
const SECRET = "operator-entry-test-secret";
const API = "/platform/api/v1";
const ENTRY = `${API}/auth/operator-entry`;
const SCHOOLS = `${API}/auth/operator/schools`;
const ME = `${API}/auth/me`;
const CONTEXT = `${API}/auth/context?product=schedule`;
const TIMETABLE_CONTEXT = `${API}/auth/context?product=timetable`;
const SELECT = `${API}/auth/select-school`;
const EVENTS = `${API}/calendar/events`;
const ABSENCES = `${API}/calendar/absences`;
const SUBDIVISIONS = `${API}/calendar/absence-subdivisions`;

describe.skipIf(!url)("operator entry (Issue #417)", () => {
  let db: Db;
  let queryClient: ReturnType<typeof postgres>;
  let config: AuthConfig;
  const servers: Server[] = [];
  let onUrl = "";
  let offUrl = "";

  interface Json {
    error?: string;
    items?: Json[];
    schools?: Json[];
    [key: string]: unknown;
  }

  async function api(
    method: string,
    path: string,
    options: { cookie?: string; body?: unknown; base?: string } = {},
  ): Promise<{ status: number; json: Json; setCookie: string }> {
    const res = await fetch(`${options.base ?? onUrl}${path}`, {
      method,
      headers: {
        ...(options.cookie ? { cookie: options.cookie } : {}),
        ...(options.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
    return {
      status: res.status,
      json: (await res.json().catch(() => ({}))) as Json,
      setCookie: res.headers.get("set-cookie") ?? "",
    };
  }

  function sessionCookie(personId: string, schoolId: string): string {
    const token = signSessionToken(config, { personId, schoolId, email: `${personId}@example.jp` });
    return `platform_session=${token}`;
  }

  const operatorHome = () => sessionCookie("p-operator", HOME);
  const teacher = () => sessionCookie("p-teacher", TARGET);

  /** Enters a school through the API and returns the new session. */
  async function enter(schoolId = TARGET): Promise<string> {
    const res = await api("POST", ENTRY, { cookie: operatorHome(), body: { schoolId } });
    expect(res.status).toBe(200);
    return res.setCookie.split(";")[0] as string;
  }

  async function listen(allow: boolean): Promise<string> {
    const appConfig = loadAuthConfig({
      JWT_SECRET: SECRET,
      ...(allow ? { ALLOW_OPERATOR_SCHEDULE_ENTRY: "true" } : {}),
    });
    const authStore = createAuthStore(db);
    const eventStore = createEventStore(db);
    const absenceStore = createAbsenceStore(db);
    const subdivisionStore = createAbsenceSubdivisionStore(db);
    const attachmentStore = createAttachmentStore(db);
    const base = { config: appConfig, authStore };
    const app = createApp({
      auth: { store: authStore, config: appConfig },
      changes: { ...base, changeStore: createChangeStore(db) },
      masters: { ...base, masterStore: createMasterStore(db) },
      events: { ...base, eventStore },
      calendar: {
        ...base,
        dayStore: createDayStore(db),
        holidayStore: createHolidayStore(db),
        eventStore,
        absenceStore,
      },
      absences: { ...base, absenceStore, subdivisionStore },
      attachments: { ...base, attachmentStore, eventStore, absenceStore },
      members: { ...base, membershipStore: createMembershipAdminStore(db) },
    });
    const server = app.listen(0);
    servers.push(server);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("server has no port");
    return `http://127.0.0.1:${address.port}`;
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

    // Inserted out of name order, which the list must not follow.
    await db.insert(schools).values([
      { schoolId: TARGET, slug: "target", name: "C校", schoolType: "junior_high" },
      { schoolId: NO_SLUG, slug: null, name: "B校" },
      { schoolId: HOME, slug: "home", name: "A校" },
    ]);
    await db.insert(persons).values([
      { id: "p-operator", email: "p-operator@example.jp", displayName: "運営者" },
      { id: "p-teacher", email: "p-teacher@example.jp", displayName: "教員" },
    ]);
    await db.insert(staffMembers).values({
      schoolId: TARGET,
      id: "staff-1",
      name: "教員1",
      shortName: "教1",
      sortOrder: 1,
      revision: 1,
      updatedBy: "p-teacher",
      updatedVia: "platform",
    });
    await db.insert(memberships).values([
      { id: "m-operator", schoolId: HOME, personId: "p-operator", status: "approved" },
      {
        id: "m-teacher",
        schoolId: TARGET,
        personId: "p-teacher",
        status: "approved",
        teacherId: "staff-1",
      },
    ]);
    await db.insert(productRoles).values([
      {
        id: "r-operator",
        schoolId: HOME,
        membershipId: "m-operator",
        product: "schedule",
        role: "Viewer",
      },
      {
        id: "r-teacher",
        schoolId: TARGET,
        membershipId: "m-teacher",
        product: "schedule",
        role: "Admin",
      },
    ]);
    await db.insert(productEntitlements).values({
      id: "ent-home",
      schoolId: HOME,
      product: "schedule",
      plan: "standard",
      status: "active",
      startsOn: "2020-01-01",
    });

    config = loadAuthConfig({ JWT_SECRET: SECRET });
    onUrl = await listen(true);
    offUrl = await listen(false);
  });

  // Each test starts with the operator in place; some remove them.
  beforeEach(async () => {
    await db.insert(platformAdmins).values({ personId: "p-operator" }).onConflictDoNothing();
  });

  afterAll(async () => {
    for (const server of servers) {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    }
    await queryClient.end();
  });

  describe("issuing", () => {
    it("enters a school without a membership, creating no membership or role", async () => {
      const before = [await db.$count(memberships), await db.$count(productRoles)];
      const res = await api("POST", ENTRY, { cookie: operatorHome(), body: { schoolId: TARGET } });
      expect(res.status).toBe(200);
      expect(res.json).toEqual({
        user: { id: "p-operator", name: "運営者", email: "p-operator@example.jp" },
        school: { schoolId: TARGET, name: "C校", slug: "target" },
      });
      expect(res.setCookie).toContain("platform_session=");
      expect(res.setCookie).toContain("HttpOnly");
      const token = (res.setCookie.split(";")[0] as string).slice("platform_session=".length);
      expect(verifyAuthToken(config, token)).toEqual({
        personId: "p-operator",
        schoolId: TARGET,
        email: "p-operator@example.jp",
        operatorEntry: true,
      });
      expect([await db.$count(memberships), await db.$count(productRoles)]).toEqual(before);
    });

    it("records the entry with the school and the operator", async () => {
      await db.delete(auditLog);
      await enter();
      const rows = await db.select().from(auditLog);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        action: "auth.operator_entry",
        schoolId: TARGET,
        personId: "p-operator",
        target: "auth",
        summary: "運営者として入室",
      });
    });

    it.each([
      ["a person who is not an operator", "p-teacher", TARGET, true, "運営者ではない"],
      ["an operator while the switch is off", "p-operator", TARGET, false, "運営者の入室が無効"],
      ["an unknown school", "p-operator", "no-such", true, "指定された学校が確認できない"],
    ])("refuses %s with 403 and records why", async (_name, personId, schoolId, on, summary) => {
      await db.delete(auditLog);
      const res = await api("POST", ENTRY, {
        cookie: sessionCookie(personId, HOME),
        body: { schoolId },
        base: on ? onUrl : offUrl,
      });
      expect(res.status).toBe(403);
      expect(res.setCookie).toBe("");
      const rows = await db.select().from(auditLog);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        action: "auth.operator_entry.failure",
        personId,
        summary,
      });
    });

    it("refuses a missing school id with 400", async () => {
      const res = await api("POST", ENTRY, { cookie: operatorHome(), body: {} });
      expect(res.status).toBe(400);
    });
  });

  describe("sessions that do not count", () => {
    const calls = [
      ["POST", ENTRY],
      ["GET", SCHOOLS],
    ] as const;

    it.each(calls)(
      "%s %s answers 401 without a session or a known person",
      async (method, path) => {
        const body = method === "POST" ? { body: { schoolId: TARGET } } : {};
        expect((await api(method, path, body)).status).toBe(401);
        const unknown = sessionCookie("p-nobody", HOME);
        expect((await api(method, path, { ...body, cookie: unknown })).status).toBe(401);
      },
    );

    it.each(calls)("%s %s answers 401 to selection and change tokens", async (method, path) => {
      const body = method === "POST" ? { body: { schoolId: TARGET } } : {};
      for (const purpose of ["school-selection", "password-change"]) {
        const token = jwt.sign({ personId: "p-operator", purpose }, SECRET, { expiresIn: "10m" });
        for (const name of ["platform_session", "platform_select", "platform_change"]) {
          const res = await api(method, path, { ...body, cookie: `${name}=${token}` });
          expect(res.status).toBe(401);
        }
      }
    });
  });

  it("lists every school with a slug by name, for operators only", async () => {
    const res = await api("GET", SCHOOLS, { cookie: operatorHome() });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({
      schools: [
        { schoolId: HOME, name: "A校", slug: "home", schoolType: null },
        { schoolId: TARGET, name: "C校", slug: "target", schoolType: "junior_high" },
      ],
    });
    expect((await api("GET", SCHOOLS, { cookie: teacher() })).status).toBe(403);
  });

  describe("inside the school", () => {
    it("answers the context as Admin although the school has no entitlement", async () => {
      // The school's own administrator is stopped by the contract.
      expect((await api("GET", CONTEXT, { cookie: teacher() })).status).toBe(403);
      const res = await api("GET", CONTEXT, { cookie: await enter() });
      expect(res.status).toBe(200);
      expect(res.json).toEqual({
        userId: "p-operator",
        schoolId: TARGET,
        product: "schedule",
        role: "Admin",
        isSuperAdmin: true,
        teacherId: null,
        schoolType: "junior_high",
        operatorEntry: true,
      });
    });

    it("does not reach the timetable, which judges by membership alone", async () => {
      const entered = await api("GET", TIMETABLE_CONTEXT, { cookie: await enter() });
      expect(entered.status).toBe(403);
      expect(entered.json.error).toContain("この学校への所属が確認できませんでした");

      // At the operator's own school the ordinary role answers, not Admin.
      const cookie = await enter(HOME);
      expect((await api("GET", TIMETABLE_CONTEXT, { cookie })).status).toBe(403);
      await db.insert(productRoles).values({
        id: "r-operator-timetable",
        schoolId: HOME,
        membershipId: "m-operator",
        product: "timetable",
        role: "Viewer",
      });
      await db.insert(productEntitlements).values({
        id: "ent-home-timetable",
        schoolId: HOME,
        product: "timetable",
        plan: "standard",
        status: "active",
        startsOn: "2020-01-01",
      });
      try {
        const own = await api("GET", TIMETABLE_CONTEXT, { cookie });
        expect(own.status).toBe(200);
        expect(own.json).toMatchObject({ schoolId: HOME, product: "timetable", role: "Viewer" });
        expect(own.json).not.toHaveProperty("operatorEntry");
      } finally {
        await db.delete(productRoles).where(eq(productRoles.id, "r-operator-timetable"));
        await db
          .delete(productEntitlements)
          .where(eq(productEntitlements.id, "ent-home-timetable"));
      }
    });

    it("answers /me with the entered school and the person's own schools", async () => {
      const res = await api("GET", ME, { cookie: await enter() });
      expect(res.status).toBe(200);
      expect(res.json).toMatchObject({
        school: { schoolId: TARGET, name: "C校", slug: "target" },
        schools: [{ schoolId: HOME, name: "A校", slug: "home" }],
        teacherId: null,
        // No membership here, so no timetable role at all.
        roles: [{ product: "schedule", role: "Admin" }],
        isSuperAdmin: true,
        operatorEntry: true,
      });
    });

    it("answers /me with the timetable role the person really has", async () => {
      const cookie = await enter(HOME);
      // A member without a timetable role has none to show.
      expect((await api("GET", ME, { cookie })).json.roles).toEqual([
        { product: "schedule", role: "Admin" },
      ]);
      await db.insert(productRoles).values({
        id: "r-operator-timetable",
        schoolId: HOME,
        membershipId: "m-operator",
        product: "timetable",
        role: "Viewer",
      });
      try {
        expect((await api("GET", ME, { cookie })).json.roles).toEqual([
          { product: "schedule", role: "Admin" },
          { product: "timetable", role: "Viewer" },
        ]);
      } finally {
        await db.delete(productRoles).where(eq(productRoles.id, "r-operator-timetable"));
      }
    });

    it("opens every data router, reads and writes", async () => {
      const cookie = await enter();
      const range = "from=2026-11-01&to=2026-11-30";
      for (const path of [
        `${EVENTS}?${range}`,
        `${ABSENCES}?${range}`,
        `${ABSENCES}/pending`,
        `${API}/calendar/days?${range}`,
        `${API}/masters/staff`,
        `${API}/changes`,
      ]) {
        expect([path, (await api("GET", path, { cookie })).status]).toEqual([path, 200]);
      }
      const event = await api("POST", EVENTS, {
        cookie,
        body: {
          id: "event-1",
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
          certainty: "confirmed",
          visibility: "family",
          targets: [],
          impacts: [],
          assignees: [],
        },
      });
      expect(event.status).toBe(201);
      // Written into the entered school, not the operator's own.
      const eventUrl = `${EVENTS}/event-1`;
      expect((await api("GET", eventUrl, { cookie: teacher() })).status).toBe(200);
      expect((await api("GET", eventUrl, { cookie: operatorHome() })).status).toBe(404);
    });

    it("has an administrator's standing on absences and their attachments", async () => {
      const cookie = await enter();
      // Creating a classification visible to staff is an Admin's alone.
      const subdivision = await api("POST", SUBDIVISIONS, {
        cookie,
        body: {
          id: "sub-1",
          code: "leave",
          key: "sick",
          label: "病休",
          sortOrder: 1,
          visibleToStaff: true,
        },
      });
      expect([subdivision.status, subdivision.json.error]).toEqual([201, undefined]);
      const created = await api("POST", ABSENCES, {
        cookie: teacher(),
        body: {
          id: "absence-1",
          staffId: "staff-1",
          fromDate: "2026-11-10",
          toDate: "2026-11-10",
          time: { kind: "all_day" },
          kind: "leave",
          subdivisionKey: null,
          purpose: "通院",
          note: null,
          location: null,
          certainty: "confirmed",
        },
      });
      expect(created.status).toBe(201);
      const read = await api("GET", `${ABSENCES}/absence-1`, { cookie });
      expect(read.status).toBe(200);
      expect(read.json.purpose).toBe("通院");
      const check = await api("GET", `${ABSENCES}/absence-1/write-check`, { cookie });
      expect(check.json).toEqual({ writable: true });
      const attachments = await api("GET", `${ABSENCES}/absence-1/attachments`, { cookie });
      expect(attachments.status).toBe(200);
    });

    it("opens the membership administration (N2)", async () => {
      const cookie = await enter();
      const list = await api("GET", `${API}/members`, { cookie });
      expect(list.status).toBe(200);
      expect(list.json.items?.map((m) => m.personId)).toEqual(["p-teacher"]);
      const invited = await api("POST", `${API}/members/invite`, {
        cookie,
        body: { email: "new@example.jp", name: "新任", roles: [] },
      });
      expect(invited.status).toBe(201);
      const member = `${API}/members/${invited.json.membershipId as string}`;
      const approved = await api("POST", `${member}/approve`, { cookie, body: {} });
      expect(approved.status).toBe(200);
      expect(approved.json.approvedBy).toBe("p-operator");
      const role = await api("PUT", `${member}/roles`, {
        cookie,
        body: { product: "schedule", role: "Editor" },
      });
      expect(role.status).toBe(200);
      expect(role.json.roles).toEqual([{ product: "schedule", role: "Editor" }]);
      // The operator's ordinary session has no such standing at home.
      expect((await api("GET", `${API}/members`, { cookie: operatorHome() })).status).toBe(403);
    });

    it("returns to the operator's own school with an ordinary session", async () => {
      const back = await api("POST", SELECT, { cookie: await enter(), body: { schoolId: HOME } });
      expect(back.status).toBe(200);
      const context = await api("GET", CONTEXT, {
        cookie: back.setCookie.split(";")[0] as string,
      });
      expect(context.status).toBe(200);
      expect(context.json).toMatchObject({ schoolId: HOME, role: "Viewer", isSuperAdmin: true });
      expect(context.json).not.toHaveProperty("operatorEntry");
      // Choosing a school is still about memberships alone.
      const other = await api("POST", SELECT, {
        cookie: operatorHome(),
        body: { schoolId: TARGET },
      });
      expect(other.status).toBe(403);
    });

    it("leaves an entry into the operator's own school by choosing it again", async () => {
      const entered = await enter(HOME);
      expect((await api("GET", ME, { cookie: entered })).json).toMatchObject({
        school: { schoolId: HOME },
        schools: [{ schoolId: HOME }],
        operatorEntry: true,
      });
      expect((await api("GET", CONTEXT, { cookie: entered })).json).toMatchObject({
        role: "Admin",
        operatorEntry: true,
      });

      const back = await api("POST", SELECT, { cookie: entered, body: { schoolId: HOME } });
      expect(back.status).toBe(200);
      const cookie = back.setCookie.split(";")[0] as string;
      const claims = verifyAuthToken(config, cookie.slice("platform_session=".length));
      expect(claims).toMatchObject({ personId: "p-operator", schoolId: HOME });
      expect(claims).not.toHaveProperty("operatorEntry");

      // Judged by the membership again: a Viewer, no longer an Admin.
      const me = await api("GET", ME, { cookie });
      expect(me.json).toMatchObject({
        roles: [{ product: "schedule", role: "Viewer" }],
        operatorEntry: false,
      });
      const context = await api("GET", CONTEXT, { cookie });
      expect(context.status).toBe(200);
      expect(context.json).toMatchObject({ schoolId: HOME, role: "Viewer" });
      expect(context.json).not.toHaveProperty("operatorEntry");
    });
  });

  describe("an entry that no longer stands", () => {
    /** Refused by the context and every kind of guard; signed out for /me. */
    async function expectRefused(cookie: string, base: string): Promise<void> {
      for (const path of [
        CONTEXT,
        `${EVENTS}?from=2026-11-01&to=2026-11-30`,
        `${ABSENCES}/pending`,
        `${API}/changes`,
        `${API}/members`,
      ]) {
        expect([path, (await api("GET", path, { cookie, base })).status]).toEqual([path, 403]);
      }
      expect((await api("GET", ME, { cookie, base })).status).toBe(401);
    }

    it("stops sessions already issued when the switch is turned off", async () => {
      await expectRefused(await enter(), offUrl);
      // Not even the operator's own school falls back to membership.
      await expectRefused(await enter(HOME), offUrl);
    });

    it("stops as soon as the operator's row is removed", async () => {
      const cookie = await enter();
      await db.delete(platformAdmins).where(eq(platformAdmins.personId, "p-operator"));
      await expectRefused(cookie, onUrl);
    });
  });

  it("tells on /me whether an ordinary session's person is an operator", async () => {
    const operator = await api("GET", ME, { cookie: operatorHome() });
    expect(operator.json).toMatchObject({
      school: { schoolId: HOME },
      roles: [{ product: "schedule", role: "Viewer" }],
      isSuperAdmin: true,
      operatorEntry: false,
    });
    const other = await api("GET", ME, { cookie: teacher() });
    expect(other.json).toMatchObject({
      teacherId: "staff-1",
      isSuperAdmin: false,
      operatorEntry: false,
    });
  });
});
