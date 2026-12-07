import type { Server } from "node:http";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadAuthConfig, type AuthConfig } from "../src/auth/config.js";
import type { GoogleAuthClient, GoogleProfile } from "../src/auth/google.js";
import { createAuthStore } from "../src/db/authStore.js";
import { createDb, type Db } from "../src/db/client.js";
import { createMembershipAdminStore } from "../src/db/membershipAdmin.js";
import { runMigrations } from "../src/db/migrate.js";
import { auditLog, persons } from "../src/db/schema.js";
import { eq } from "drizzle-orm";
import { setupSchool } from "../src/db/setup.js";

// Lifting the school scope in a Google session (Issue #143)
// against a real Postgres and the real HTTP app, with a fake
// Google client. Issue #140 left one gap: the administrator who
// set a person's password can complete the forced change
// themselves, after which the person knows no password at all —
// yet the re-set that lifts the scope (a self-service setPassword
// in a Google session) demanded the current password, so the one
// route out was locked. While the password is scoped, a Google
// session is itself the proof of the person, so no current
// password is asked there. A password session is not exempt: it
// rests on the scoped password, so the current password is still
// required, and even a successful re-set there keeps the scope.
// Runs only when PLATFORM_DATABASE_URL is set (see vitest.config.ts).
const url = process.env.PLATFORM_DATABASE_URL;

const SECRET = "integration-test-secret";
const ADMIN_A = "admin-a143@example.jp";
const ADMIN_B = "admin-b143@example.jp";
const LIFT = "lift143@example.jp";
const KEEP = "keep143@example.jp";

let fakeProfile: GoogleProfile = {
  googleId: "google-admin-a143",
  email: ADMIN_A,
  emailVerified: true,
  name: "管理者A",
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

describe.skipIf(!url)("password scope lift in a Google session (Issue #143)", () => {
  let db: Db;
  let queryClient: ReturnType<typeof postgres>;
  let server: Server;
  let baseUrl: string;
  let schoolA = "";
  let schoolB = "";

  interface Body {
    membershipId?: string;
    personId?: string;
    error?: string;
    success?: boolean;
    passwordChangeRequired?: boolean;
    schoolSelectionRequired?: boolean;
    hasPassword?: boolean;
    passwordScopeRestricted?: boolean;
    googleSession?: boolean;
    schoolId?: string;
    school?: { schoolId: string };
    schools?: { schoolId: string }[];
  }

  async function request(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; json: Body; setCookie: string }> {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return {
      status: res.status,
      json: (await res.json().catch(() => null)) as Body,
      setCookie: res.headers.get("set-cookie") ?? "",
    };
  }

  function cookieOf(setCookie: string): string {
    return setCookie.split(";")[0] as string;
  }

  async function googleLogin(email: string, googleId: string): Promise<string> {
    fakeProfile = { googleId, email, emailVerified: true, name: "ログイン者" };
    const urlRes = await request("POST", "/platform/api/v1/auth/google/url", {
      redirectUri: "http://localhost/callback",
    });
    expect(urlRes.status).toBe(200);
    const state = (urlRes.json as unknown as { state?: string }).state;
    const callback = await request(
      "POST",
      "/platform/api/v1/auth/google/callback",
      { code: "fake-code", state, redirectUri: "http://localhost/callback" },
      { cookie: cookieOf(urlRes.setCookie) },
    );
    expect(callback.status).toBe(200);
    return cookieOf(callback.setCookie);
  }

  // A Google login that ends in a session: when several schools are
  // candidates the callback answers with the selection step, which
  // this completes for the given school.
  async function googleSession(
    email: string,
    googleId: string,
    schoolId?: string,
  ): Promise<{ cookie: string; offered: string[] }> {
    fakeProfile = { googleId, email, emailVerified: true, name: "ログイン者" };
    const urlRes = await request("POST", "/platform/api/v1/auth/google/url", {
      redirectUri: "http://localhost/callback",
    });
    expect(urlRes.status).toBe(200);
    const state = (urlRes.json as unknown as { state?: string }).state;
    const callback = await request(
      "POST",
      "/platform/api/v1/auth/google/callback",
      { code: "fake-code", state, redirectUri: "http://localhost/callback" },
      { cookie: cookieOf(urlRes.setCookie) },
    );
    expect(callback.status).toBe(200);
    const offered = (callback.json.schools ?? []).map((s) => s.schoolId);
    if (!callback.json.schoolSelectionRequired) {
      return { cookie: cookieOf(callback.setCookie), offered };
    }
    const chosen = await request(
      "POST",
      "/platform/api/v1/auth/select-school",
      { schoolId: schoolId as string },
      { cookie: cookieOf(callback.setCookie) },
    );
    expect(chosen.status).toBe(200);
    return { cookie: cookieOf(chosen.setCookie), offered };
  }

  async function inviteAndApprove(
    adminCookie: string,
    email: string,
    name: string,
  ): Promise<{ membershipId: string; personId: string }> {
    const invite = await request(
      "POST",
      "/platform/api/v1/members/invite",
      { email, name, roles: [{ product: "schedule", role: "Editor" }] },
      { cookie: adminCookie },
    );
    expect(invite.status).toBe(201);
    const approve = await request(
      "POST",
      `/platform/api/v1/members/${invite.json.membershipId}/approve`,
      {},
      { cookie: adminCookie },
    );
    expect(approve.status).toBe(200);
    return {
      membershipId: invite.json.membershipId as string,
      personId: invite.json.personId as string,
    };
  }

  async function flagOf(personId: string): Promise<boolean> {
    const rows = await db.select().from(persons).where(eq(persons.id, personId));
    return rows[0]?.passwordChangeRequired ?? false;
  }

  async function scopeOf(
    personId: string,
  ): Promise<{ restricted: boolean; schoolId: string | null }> {
    const rows = await db.select().from(persons).where(eq(persons.id, personId));
    return {
      restricted: rows[0]?.passwordScopeRestricted ?? false,
      schoolId: rows[0]?.passwordScopeSchoolId ?? null,
    };
  }

  // The administrator sets the person's password and then walks
  // the forced change themselves: the mark clears, the scope
  // stays, and the person knows neither password.
  async function adminSetsAndCompletesChange(
    adminCookie: string,
    personId: string,
    email: string,
    adminPassword: string,
    changedPassword: string,
  ): Promise<void> {
    const set = await request(
      "POST",
      "/platform/api/v1/auth/set-password",
      { personId, newPassword: adminPassword },
      { cookie: adminCookie },
    );
    expect(set.status).toBe(200);
    expect(await flagOf(personId)).toBe(true);
    const handedOver = await request("POST", "/platform/api/v1/auth/login", {
      email,
      password: adminPassword,
    });
    expect(handedOver.status).toBe(200);
    expect(handedOver.json.passwordChangeRequired).toBe(true);
    const completed = await request(
      "POST",
      "/platform/api/v1/auth/set-password",
      { newPassword: changedPassword },
      { cookie: cookieOf(handedOver.setCookie) },
    );
    expect(completed.status).toBe(200);
    expect(await flagOf(personId)).toBe(false);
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

    const a = await setupSchool(db, {
      slug: "school-a143",
      schoolName: "A校",
      adminEmail: ADMIN_A,
      adminName: "管理者A",
      schoolType: "elementary",
    });
    schoolA = a.schoolId;
    const b = await setupSchool(db, {
      slug: "school-b143",
      schoolName: "B校",
      adminEmail: ADMIN_B,
      adminName: "管理者B",
      schoolType: "junior_high",
    });
    schoolB = b.schoolId;

    const config: AuthConfig = loadAuthConfig({
      JWT_SECRET: SECRET,
      GOOGLE_CLIENT_ID: "test-client-id",
      GOOGLE_CLIENT_SECRET: "test-client-secret",
    });
    const app = createApp({
      auth: { store: createAuthStore(db), config, googleClient: fakeGoogle },
      members: {
        config,
        authStore: createAuthStore(db),
        membershipStore: createMembershipAdminStore(db),
      },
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

  it("lets the person re-set in a Google session without the current password and opens school B", async () => {
    const adminA = await googleLogin(ADMIN_A, "google-admin-a143");
    const invited = await inviteAndApprove(adminA, LIFT, "教員");
    const personId = invited.personId;

    // The administrator sets the password and completes the change
    // step themselves: the person is left with a scoped password
    // they have never known.
    await adminSetsAndCompletesChange(adminA, personId, LIFT, "admin-set-lift-1", "admin-chosen-2");
    expect(await scopeOf(personId)).toEqual({ restricted: true, schoolId: schoolA });

    // The person joins school B as well.
    const adminB = await googleLogin(ADMIN_B, "google-admin-b143");
    await inviteAndApprove(adminB, LIFT, "教員");

    // Their own Google login is untouched: both schools are
    // offered, and /me reports the scope and the Google session —
    // and nothing about which school the scope names.
    const session = await googleSession(LIFT, "google-lift143", schoolA);
    expect(session.offered.sort()).toEqual([schoolA, schoolB].sort());
    const me = await request("GET", "/platform/api/v1/auth/me", undefined, {
      cookie: session.cookie,
    });
    expect(me.status).toBe(200);
    expect(me.json.hasPassword).toBe(true);
    expect(me.json.passwordScopeRestricted).toBe(true);
    expect(me.json.googleSession).toBe(true);
    expect(JSON.stringify(me.json)).not.toContain("passwordScopeSchoolId");

    // The re-set that used to be locked: no current password is
    // sent at all, and it succeeds because the Google session is
    // the proof.
    const reset = await request(
      "POST",
      "/platform/api/v1/auth/set-password",
      { newPassword: "lift-pass-3" },
      { cookie: session.cookie },
    );
    expect(reset.status).toBe(200);
    expect(await flagOf(personId)).toBe(false);
    expect(await scopeOf(personId)).toEqual({ restricted: false, schoolId: null });

    // The exemption is narrow: with the scope gone, the same
    // Google session is an ordinary owner's change again and the
    // current password is required once more.
    const again = await request(
      "POST",
      "/platform/api/v1/auth/set-password",
      { newPassword: "lift-pass-4" },
      { cookie: session.cookie },
    );
    expect(again.status).toBe(400);

    // The re-set password opens school B like any password the
    // person chose themselves.
    const login = await request("POST", "/platform/api/v1/auth/login", {
      email: LIFT,
      password: "lift-pass-3",
    });
    expect(login.status).toBe(200);
    expect(login.json.schoolSelectionRequired).toBe(true);
    expect((login.json.schools ?? []).map((s) => s.schoolId).sort()).toEqual(
      [schoolA, schoolB].sort(),
    );
    const chosen = await request(
      "POST",
      "/platform/api/v1/auth/select-school",
      { schoolId: schoolB },
      { cookie: cookieOf(login.setCookie) },
    );
    expect(chosen.status).toBe(200);
    expect(chosen.json.school?.schoolId).toBe(schoolB);
    const context = await request(
      "GET",
      "/platform/api/v1/auth/context?product=schedule",
      undefined,
      { cookie: cookieOf(chosen.setCookie) },
    );
    expect(context.status).toBe(200);
    expect(context.json.schoolId).toBe(schoolB);

    // The re-set is audited under the person's own action, and no
    // password ever appears in an audit summary.
    const rows = await db.select().from(auditLog);
    const own = rows.filter((r) => r.personId === personId && r.action === "auth.password.set");
    expect(own.length).toBeGreaterThan(0);
    for (const row of rows) {
      for (const password of ["admin-set-lift-1", "admin-chosen-2", "lift-pass-3"]) {
        expect(row.summary).not.toContain(password);
      }
    }
  });

  it("still requires the current password in a password session, and the scope stays", async () => {
    const adminA = await googleLogin(ADMIN_A, "google-admin-a143");
    const invited = await inviteAndApprove(adminA, KEEP, "教員2");
    const personId = invited.personId;

    await adminSetsAndCompletesChange(adminA, personId, KEEP, "admin-set-keep-1", "keep-pass-2");
    expect(await scopeOf(personId)).toEqual({ restricted: true, schoolId: schoolA });

    // A session that rests on the scoped password itself.
    const login = await request("POST", "/platform/api/v1/auth/login", {
      email: KEEP,
      password: "keep-pass-2",
    });
    expect(login.status).toBe(200);
    expect(login.json.school?.schoolId).toBe(schoolA);
    const session = cookieOf(login.setCookie);
    const me = await request("GET", "/platform/api/v1/auth/me", undefined, {
      cookie: session,
    });
    expect(me.status).toBe(200);
    expect(me.json.passwordScopeRestricted).toBe(true);
    expect(me.json.googleSession).toBe(false);

    // No current password: refused, and nothing moves.
    const missing = await request(
      "POST",
      "/platform/api/v1/auth/set-password",
      { newPassword: "keep-pass-3" },
      { cookie: session },
    );
    expect(missing.status).toBe(400);
    expect(await scopeOf(personId)).toEqual({ restricted: true, schoolId: schoolA });

    // A wrong current password: refused, and nothing moves.
    const wrong = await request(
      "POST",
      "/platform/api/v1/auth/set-password",
      { currentPassword: "not-the-password", newPassword: "keep-pass-3" },
      { cookie: session },
    );
    expect(wrong.status).toBe(401);
    expect(await scopeOf(personId)).toEqual({ restricted: true, schoolId: schoolA });

    // With the current password the change itself goes through —
    // but a password session cannot lift the scope, so school B
    // (joined afterwards) stays out of reach for this password.
    const changed = await request(
      "POST",
      "/platform/api/v1/auth/set-password",
      { currentPassword: "keep-pass-2", newPassword: "keep-pass-3" },
      { cookie: session },
    );
    expect(changed.status).toBe(200);
    expect(await scopeOf(personId)).toEqual({ restricted: true, schoolId: schoolA });
    const adminB = await googleLogin(ADMIN_B, "google-admin-b143");
    await inviteAndApprove(adminB, KEEP, "教員2");
    const loginB = await request("POST", "/platform/api/v1/auth/login", {
      email: KEEP,
      password: "keep-pass-3",
      schoolId: schoolB,
    });
    expect(loginB.status).toBe(403);
    expect(loginB.setCookie).not.toContain("platform_session=");
  });
});
