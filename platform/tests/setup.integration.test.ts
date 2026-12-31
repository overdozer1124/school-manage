import { execFile } from "node:child_process";
import type { Server } from "node:http";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadAuthConfig } from "../src/auth/config.js";
import type { GoogleAuthClient, GoogleProfile } from "../src/auth/google.js";
import { todayString } from "../src/auth/membership.js";
import { createAuthStore } from "../src/db/authStore.js";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { eq } from "drizzle-orm";
import {
  auditLog,
  dayPatternPeriods,
  dayPatterns,
  grades,
  memberships,
  outbox,
  persons,
  productEntitlements,
  productRoles,
  schools,
} from "../src/db/schema.js";
import { setupPlatformAdmin, setupSchool, setupSchoolType } from "../src/db/setup.js";

// First-run bootstrap tests (Issue #127) against a real Postgres and
// the real HTTP app, with a fake Google client. Runs only when
// PLATFORM_DATABASE_URL is set (see vitest.config.ts).
const url = process.env.PLATFORM_DATABASE_URL;

const SECRET = "integration-test-secret";
const ADMIN_EMAIL = "admin@example.jp";
const CLI_ADMIN_EMAIL = "cli-admin@example.jp";

const execFileAsync = promisify(execFile);

let fakeProfile: GoogleProfile = {
  googleId: "google-admin-1",
  email: ADMIN_EMAIL,
  emailVerified: true,
  name: "管理者",
};
const fakeGoogle: GoogleAuthClient = {
  async exchangeCode(code) {
    if (code === "bad-code") throw new Error("invalid_grant");
    return { idToken: "fake-id-token" };
  },
  async verifyIdToken() {
    return fakeProfile;
  },
};

describe.skipIf(!url)("setup commands (Issue #127)", () => {
  let db: Db;
  let queryClient: ReturnType<typeof postgres>;
  let server: Server;
  let baseUrl: string;
  let schoolId = "";

  interface ApiBody {
    user?: { id: string };
    school?: { schoolId: string };
    userId?: string;
    role?: string;
    schoolType?: string | null;
    error?: string;
    authUrl?: string;
    state?: string;
  }

  async function post(
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; json: ApiBody; setCookie: string }> {
    const res = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    return {
      status: res.status,
      json: (await res.json().catch(() => null)) as ApiBody,
      setCookie: res.headers.get("set-cookie") ?? "",
    };
  }

  async function get(
    path: string,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; json: ApiBody }> {
    const res = await fetch(`${baseUrl}${path}`, { headers });
    return { status: res.status, json: (await res.json().catch(() => null)) as ApiBody };
  }

  function cookieOf(setCookie: string): string {
    return setCookie.split(";")[0] as string;
  }

  async function googleLogin(email: string, googleId: string): Promise<string> {
    fakeProfile = { googleId, email, emailVerified: true, name: "ログイン者" };
    const urlRes = await post("/platform/api/v1/auth/google/url", {
      redirectUri: "http://localhost/callback",
    });
    expect(urlRes.status).toBe(200);
    const callback = await post(
      "/platform/api/v1/auth/google/callback",
      { code: "fake-code", state: urlRes.json.state, redirectUri: "http://localhost/callback" },
      { cookie: cookieOf(urlRes.setCookie) },
    );
    expect(callback.status).toBe(200);
    return cookieOf(callback.setCookie);
  }

  async function counts() {
    const [s, p, m, r, e] = await Promise.all([
      db.select().from(schools),
      db.select().from(persons),
      db.select().from(memberships),
      db.select().from(productRoles),
      db.select().from(productEntitlements),
    ]);
    return {
      schools: s.length,
      persons: p.length,
      memberships: m.length,
      roles: r.length,
      entitlements: e.length,
    };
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

    const config = loadAuthConfig({
      JWT_SECRET: SECRET,
      GOOGLE_CLIENT_ID: "test-client-id",
      GOOGLE_CLIENT_SECRET: "test-client-secret",
    });
    const app = createApp({
      auth: { store: createAuthStore(db), config, googleClient: fakeGoogle },
    });
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("server has no port");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
    await queryClient.end();
  });

  it("creates the first school and administrator, who can sign in and reach the schedule context", async () => {
    const result = await setupSchool(db, {
      slug: "first-school",
      schoolName: "第一学校",
      adminEmail: ADMIN_EMAIL,
      adminName: "管理者",
      schoolType: "compulsory",
    });
    schoolId = result.schoolId;
    expect(result.adminCreated).toBe(true);
    expect(result.schoolType).toBe("compulsory");

    // The school row carries the type, and the type's grades and
    // day patterns were created with it (Issue #158).
    const schoolRows = await db.select().from(schools);
    expect(schoolRows[0]?.schoolType).toBe("compulsory");
    const gradeRows = await db.select().from(grades);
    expect(gradeRows.map((g) => g.name)).toEqual([
      "1年",
      "2年",
      "3年",
      "4年",
      "5年",
      "6年",
      "7年",
      "8年",
      "9年",
    ]);
    const patternRows = await db.select().from(dayPatterns);
    expect(patternRows.map((p) => p.code).sort()).toEqual(["短縮", "通常"]);
    const periodRows = await db.select().from(dayPatternPeriods);
    expect(periodRows).toHaveLength(8 + 6);

    // The person is registered by email only: no password, no Google
    // id, nothing secret for the command to print or log.
    const personRows = await db.select().from(persons);
    expect(personRows).toHaveLength(1);
    expect(personRows[0]?.passwordHash).toBeNull();
    expect(personRows[0]?.googleId).toBeNull();

    // Both products are initialised (Issue #410): the administrator
    // is Admin of each on the one membership, and each has an active
    // open-ended entitlement with the same plan and start.
    const membershipRows = await db.select().from(memberships);
    expect(membershipRows).toHaveLength(1);
    const roleRows = await db.select().from(productRoles);
    expect(roleRows.map((r) => [r.product, r.role, r.membershipId]).sort()).toEqual([
      ["schedule", "Admin", membershipRows[0]?.id],
      ["timetable", "Admin", membershipRows[0]?.id],
    ]);
    const entitlementRows = await db.select().from(productEntitlements);
    expect(entitlementRows.map((e) => e.product).sort()).toEqual(["schedule", "timetable"]);
    for (const e of entitlementRows) {
      expect(e).toMatchObject({ schoolId, plan: "standard", status: "active", endsOn: null });
      expect(e.startsOn).toBe(todayString());
    }

    const auditRows = await db.select().from(auditLog);
    const setupAudit = auditRows.find((r) => r.action === "setup.school");
    expect(setupAudit?.summary).toContain("時間割");

    // First sign-in is Google with the registered email (the platform
    // links the Google id on the verified email), the one school is
    // chosen automatically, and the schedule context answers 200 with
    // the Admin role instead of 403.
    const cookie = await googleLogin(ADMIN_EMAIL, "google-admin-1");
    const context = await get("/platform/api/v1/auth/context?product=schedule", { cookie });
    expect(context.status).toBe(200);
    expect(context.json.userId).toBe(result.adminPersonId);
    expect(context.json.role).toBe("Admin");
    // The product services read the school's type from the context
    // (Issue #158).
    expect(context.json.schoolType).toBe("compulsory");
    const timetable = await get("/platform/api/v1/auth/context?product=timetable", { cookie });
    expect(timetable.status).toBe(200);
    expect(timetable.json.role).toBe("Admin");

    const linked = await db.select().from(persons);
    expect(linked[0]?.googleId).toBe("google-admin-1");
  });

  it("refuses a second run with the same slug and changes nothing, timetable rows included", async () => {
    const before = await counts();
    // One role and one entitlement per product from the first run.
    expect(before).toMatchObject({ schools: 1, roles: 2, entitlements: 2 });
    await expect(
      setupSchool(db, {
        slug: "first-school",
        schoolName: "別の学校",
        adminEmail: "other@example.jp",
        adminName: "別人",
        schoolType: "elementary",
      }),
    ).rejects.toThrow(/既に使われています/);
    expect(await counts()).toEqual(before);
  });

  it("runs as a CLI on an empty-schema database without printing any secret", async () => {
    const tsxCli = fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url));
    const script = fileURLToPath(new URL("../src/setup/setupSchool.ts", import.meta.url));
    const env = { ...process.env, PLATFORM_DATABASE_URL: url as string };
    const args = [
      tsxCli,
      script,
      "--slug",
      "cli-school",
      "--name",
      "CLI学校",
      "--admin-email",
      CLI_ADMIN_EMAIL,
      "--admin-name",
      "CLI管理者",
      "--school-type",
      "elementary",
    ];

    const { stdout, stderr } = await execFileAsync(process.execPath, args, { env });
    const output = `${stdout}\n${stderr}`;
    expect(output).toContain("cli-school");
    expect(output).toContain(CLI_ADMIN_EMAIL);
    expect(output).toContain("行事予定の契約: schedule / plan=standard / active");
    expect(output).toContain("時間割の契約: timetable / plan=standard / active");
    expect(output).toContain("管理者の役割: schedule=Admin / timetable=Admin");
    // No credential material exists to leak; assert the shapes anyway:
    // no JWT-looking string and no bearer token in the output.
    expect(output).not.toMatch(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\./);
    expect(output).not.toContain("Bearer");

    // The CLI-created administrator can also sign in and is Admin.
    const cookie = await googleLogin(CLI_ADMIN_EMAIL, "google-cli-admin-1");
    const context = await get("/platform/api/v1/auth/context?product=schedule", { cookie });
    expect(context.status).toBe(200);
    expect(context.json.role).toBe("Admin");

    // A repeated CLI run with the same slug fails cleanly.
    let failureCode: number | undefined;
    let failureStderr = "";
    await execFileAsync(process.execPath, args, { env }).catch(
      (err: { code?: number; stderr?: string }) => {
        failureCode = err.code;
        failureStderr = err.stderr ?? "";
      },
    );
    expect(failureCode).toBe(1);
    expect(failureStderr).toContain("既に使われています");
    const cliSchools = (await db.select().from(schools)).filter((s) => s.slug === "cli-school");
    expect(cliSchools).toHaveLength(1);
    expect(schoolId).not.toBe("");
  }, 60_000);

  it("gives the timetable entitlement the plan named for the school", async () => {
    const result = await setupSchool(db, {
      slug: "plan-school",
      schoolName: "プラン学校",
      adminEmail: "plan@example.jp",
      adminName: "管理者",
      schoolType: "elementary",
      plan: "trial",
    });
    const rows = await db
      .select()
      .from(productEntitlements)
      .where(eq(productEntitlements.schoolId, result.schoolId));
    expect(rows.map((e) => [e.product, e.plan]).sort()).toEqual([
      ["schedule", "trial"],
      ["timetable", "trial"],
    ]);
  });

  it("adds a platform operator in the same shape and refuses a duplicate", async () => {
    const store = createAuthStore(db);
    const added = await setupPlatformAdmin(db, { email: "operator@example.jp", name: "運営者" });
    expect(added.personCreated).toBe(true);
    expect(await store.isPlatformAdmin(added.personId)).toBe(true);

    const auditRows = await db.select().from(auditLog);
    expect(auditRows.map((r) => r.action)).toContain("setup.platform_admin");

    await expect(
      setupPlatformAdmin(db, { email: "operator@example.jp", name: "運営者" }),
    ).rejects.toThrow(/既に運営者として登録されています/);

    // An existing person is reused, not duplicated.
    const reused = await setupPlatformAdmin(db, { email: ADMIN_EMAIL });
    expect(reused.personCreated).toBe(false);
    expect(await store.isPlatformAdmin(reused.personId)).toBe(true);
  });

  // Issue #158: the school type and the masters a school starts with.
  async function mastersOf(targetSchoolId: string) {
    const [gradeRows, patternRows, periodRows] = await Promise.all([
      db.select().from(grades).where(eq(grades.schoolId, targetSchoolId)),
      db.select().from(dayPatterns).where(eq(dayPatterns.schoolId, targetSchoolId)),
      db.select().from(dayPatternPeriods).where(eq(dayPatternPeriods.schoolId, targetSchoolId)),
    ]);
    return { gradeRows, patternRows, periodRows };
  }

  function firstLessonMinutes(periods: { period: number; startsAt: string; endsAt: string }[]) {
    const first = periods.find((p) => p.period === 1);
    if (!first) throw new Error("no first lesson");
    const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    return toMin(first.endsAt) - toMin(first.startsAt);
  }

  it("creates each school type's grades and day patterns, without mixing schools", async () => {
    const cases = [
      { slug: "elem-school", type: "elementary", grades: 6, lesson: 45 },
      { slug: "junior-school", type: "junior_high", grades: 3, lesson: 50 },
      { slug: "comp-school", type: "compulsory", grades: 9, lesson: 45 },
    ] as const;
    for (const c of cases) {
      const result = await setupSchool(db, {
        slug: c.slug,
        schoolName: `${c.slug}校`,
        adminEmail: `${c.slug}@example.jp`,
        adminName: "管理者",
        schoolType: c.type,
      });
      expect(result.schoolType).toBe(c.type);

      const { gradeRows, patternRows, periodRows } = await mastersOf(result.schoolId);
      // Every master row belongs to this school alone, so two
      // schools' grades and patterns never mix.
      expect(gradeRows).toHaveLength(c.grades);
      expect(gradeRows.map((g) => g.sortOrder)).toEqual(
        Array.from({ length: c.grades }, (_, i) => i + 1),
      );
      expect(patternRows.map((p) => p.kind).sort()).toEqual(["normal", "shortened"]);
      const normal = patternRows.find((p) => p.kind === "normal");
      if (!normal) throw new Error("no normal pattern");
      const normalPeriods = periodRows.filter((p) => p.dayPatternId === normal.id);
      expect(normalPeriods.map((p) => p.period).sort((a, b) => a - b)).toEqual([
        0, 1, 2, 3, 4, 5, 6, 99,
      ]);
      expect(firstLessonMinutes(normalPeriods)).toBe(c.lesson);
      const shortened = patternRows.find((p) => p.kind === "shortened");
      if (!shortened) throw new Error("no shortened pattern");
      const shortenedPeriods = periodRows.filter((p) => p.dayPatternId === shortened.id);
      expect(shortenedPeriods.map((p) => p.period).sort((a, b) => a - b)).toEqual([
        0, 1, 2, 3, 4, 5,
      ]);
    }
  });

  it("records outbox change events for the grades and day patterns a school starts with", async () => {
    const result = await setupSchool(db, {
      slug: "outbox-school",
      schoolName: "outbox学校",
      adminEmail: "outbox@example.jp",
      adminName: "管理者",
      schoolType: "elementary",
    });
    const { gradeRows, patternRows } = await mastersOf(result.schoolId);

    const events = await db.select().from(outbox).where(eq(outbox.schoolId, result.schoolId));
    const gradeEvents = events.filter((e) => e.kind === "grade");
    const patternEvents = events.filter((e) => e.kind === "day_pattern");
    // One event per grade and per day pattern (the periods ride
    // with their pattern), each the revision-1 upsert a master
    // write through masters.ts would have recorded, so a product
    // refetching through /changes receives the masters this school
    // was created with.
    expect(events).toHaveLength(gradeRows.length + patternRows.length);
    expect(gradeEvents.map((e) => e.entityId).sort()).toEqual(gradeRows.map((g) => g.id).sort());
    expect(patternEvents.map((e) => e.entityId).sort()).toEqual(
      patternRows.map((p) => p.id).sort(),
    );
    for (const e of events) {
      expect(e.revision).toBe(1);
      expect(e.op).toBe("upsert");
      expect(e.actorUserId).toBe(result.adminPersonId);
      expect(e.actorVia).toBe("platform");
    }
  });

  it("refuses a missing or unknown school type and creates nothing", async () => {
    const before = {
      ...(await counts()),
      grades: (await db.select().from(grades)).length,
      patterns: (await db.select().from(dayPatterns)).length,
    };
    for (const bad of ["", "high_school", "小学校"]) {
      await expect(
        setupSchool(db, {
          slug: "no-type-school",
          schoolName: "校種なし学校",
          adminEmail: "no-type@example.jp",
          adminName: "管理者",
          schoolType: bad,
        }),
      ).rejects.toThrow(/校種/);
    }
    const after = {
      ...(await counts()),
      grades: (await db.select().from(grades)).length,
      patterns: (await db.select().from(dayPatterns)).length,
    };
    expect(after).toEqual(before);
  });

  it("setupSchoolType records only the type of an existing school", async () => {
    const created = await setupSchool(db, {
      slug: "type-later-school",
      schoolName: "後付け学校",
      adminEmail: "type-later@example.jp",
      adminName: "管理者",
      schoolType: "elementary",
    });
    const before = await mastersOf(created.schoolId);
    expect(before.gradeRows).toHaveLength(6);

    const result = await setupSchoolType(db, {
      slug: "type-later-school",
      schoolType: "junior_high",
    });
    expect(result.schoolId).toBe(created.schoolId);
    expect(result.schoolType).toBe("junior_high");

    const schoolRows = await db
      .select()
      .from(schools)
      .where(eq(schools.schoolId, created.schoolId));
    expect(schoolRows[0]?.schoolType).toBe("junior_high");

    // The masters are untouched: still the elementary set the school
    // was created with, not the junior-high set the type now names.
    const after = await mastersOf(created.schoolId);
    expect(after.gradeRows).toEqual(before.gradeRows);
    expect(after.patternRows).toEqual(before.patternRows);
    expect(after.periodRows).toEqual(before.periodRows);

    const auditRows = await db.select().from(auditLog);
    expect(auditRows.map((r) => r.action)).toContain("setup.school_type");

    await expect(
      setupSchoolType(db, { slug: "no-such-school", schoolType: "elementary" }),
    ).rejects.toThrow(/見つかりません/);
    await expect(
      setupSchoolType(db, { slug: "type-later-school", schoolType: "high_school" }),
    ).rejects.toThrow(/校種/);
  });

  it("answers a null school type in the context for a school that has none", async () => {
    const created = await setupSchool(db, {
      slug: "untyped-school",
      schoolName: "校種未設定学校",
      adminEmail: "untyped@example.jp",
      adminName: "管理者",
      schoolType: "elementary",
    });
    // A school created before the type existed: the row's type is
    // null, and the context must say so rather than guess.
    await db
      .update(schools)
      .set({ schoolType: null })
      .where(eq(schools.schoolId, created.schoolId));

    const cookie = await googleLogin("untyped@example.jp", "google-untyped-1");
    const context = await get("/platform/api/v1/auth/context?product=schedule", { cookie });
    expect(context.status).toBe(200);
    expect(context.json.schoolType).toBeNull();
  });
});
