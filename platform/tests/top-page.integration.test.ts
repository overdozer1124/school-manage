import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadAuthConfig } from "../src/auth/config.js";
import { hashPassword } from "../src/auth/tokens.js";
import { createAuthStore } from "../src/db/authStore.js";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { memberships, persons, platformAdmins, schools } from "../src/db/schema.js";
import { tenantDb } from "../src/db/tenant.js";

// The top page's judgment (Issue #366) against a real Postgres and
// real logins: a signed-in person chooses between their school's
// schedule and timetable (Issue #370), everyone else reads the
// introduction. Runs only when PLATFORM_DATABASE_URL is set
// (see vitest.config.ts).
const url = process.env.PLATFORM_DATABASE_URL;

const TOP_HTML = "<!doctype html><title>紹介ページ</title>\n";
const CHOOSE_HTML =
  "<!doctype html><p>__SCHOOL_NAME__</p><a>/__SCHOOL_SLUG__/schedule/</a><a>/__SCHOOL_SLUG__/timetable/</a>\n";
const PASSWORD = "top-page-pass-1";

describe.skipIf(!url)("GET / by session", () => {
  let db: Db;
  let queryClient: ReturnType<typeof postgres>;
  let server: Server;
  let baseUrl: string;
  let distDir: string;

  /** Logs in and returns the cookies the browser would then hold. */
  async function login(email: string): Promise<string> {
    const res = await fetch(`${baseUrl}/platform/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    expect(res.status).toBe(200);
    return res.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";")[0] as string)
      .filter((pair) => !pair.endsWith("="))
      .join("; ");
  }

  function open(cookie?: string): Promise<Response> {
    return fetch(`${baseUrl}/`, { redirect: "manual", headers: cookie ? { cookie } : {} });
  }

  async function expectIntroduction(res: Response): Promise<void> {
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toBe(TOP_HTML);
  }

  async function expectChoice(res: Response, name: string, slug: string): Promise<void> {
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toBe(
      `<!doctype html><p>${name}</p><a>/${slug}/schedule/</a><a>/${slug}/timetable/</a>\n`,
    );
  }

  beforeAll(async () => {
    const admin = postgres(url as string, { max: 1 });
    await admin.unsafe("drop schema public cascade");
    await admin.unsafe("create schema public");
    await admin.unsafe("drop schema if exists drizzle cascade");
    await admin.end();

    ({ db, queryClient } = createDb(url));
    await runMigrations(db);

    await db.insert(schools).values([
      { schoolId: "school-a", slug: "school-a", name: "A校" },
      { schoolId: "school-b", slug: "school-b", name: "B校" },
      { schoolId: "school-noslug", slug: null, name: "slugなし校" },
    ]);
    const passwordHash = await hashPassword(PASSWORD);
    const people: [string, string[]][] = [
      ["single", ["school-a"]],
      ["multi", ["school-a", "school-b"]],
      ["noslug", ["school-noslug"]],
      ["leaving", ["school-a"]],
      ["operator", ["school-a"]],
      ["bare-operator", []],
    ];
    for (const [name, schoolIds] of people) {
      await db
        .insert(persons)
        .values({ id: name, email: `${name}@example.jp`, displayName: name, passwordHash });
      for (const schoolId of schoolIds) {
        await tenantDb(db, schoolId).insert(memberships, {
          id: `${name}-${schoolId}`,
          personId: name,
          status: "approved",
        });
      }
    }

    await db
      .insert(platformAdmins)
      .values([{ personId: "operator" }, { personId: "bare-operator" }]);

    distDir = mkdtempSync(path.join(tmpdir(), "top-page-"));
    writeFileSync(path.join(distDir, "top.html"), TOP_HTML);
    writeFileSync(path.join(distDir, "choose.html"), CHOOSE_HTML);
    server = createApp({
      auth: {
        store: createAuthStore(db),
        config: loadAuthConfig({ JWT_SECRET: "top-page-test-secret" }),
      },
      loginClientDistDir: distDir,
    }).listen(0);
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
    rmSync(distDir, { recursive: true, force: true });
  });

  it("shows the introduction without a session", async () => {
    await expectIntroduction(await open());
  });

  it("offers a signed-in person their school's two pages, every time", async () => {
    const cookie = await login("single@example.jp");
    await expectChoice(await open(cookie), "A校", "school-a");
    await expectChoice(await open(cookie), "A校", "school-a");
  });

  it("offers an operator with a school the same choice", async () => {
    await expectChoice(await open(await login("operator@example.jp")), "A校", "school-a");
  });

  it("gives an operator without a school no session, so the introduction", async () => {
    const res = await fetch(`${baseUrl}/platform/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "bare-operator@example.jp", password: PASSWORD }),
    });
    expect(res.status).toBe(403);
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("follows the session's school for a person at several, once one is chosen", async () => {
    const selection = await login("multi@example.jp");
    // Not signed in yet: the selection cookie is no session.
    await expectIntroduction(await open(selection));

    const chosen = await fetch(`${baseUrl}/platform/api/v1/auth/select-school`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: selection },
      body: JSON.stringify({ schoolId: "school-b" }),
    });
    expect(chosen.status).toBe(200);
    const session = chosen.headers.getSetCookie()[0]?.split(";")[0];
    await expectChoice(await open(session), "B校", "school-b");
  });

  it("does not loop for a school without a slug", async () => {
    const res = await open(await login("noslug@example.jp"));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/platform/login");
  });

  it("shows the introduction when the session can no longer be used", async () => {
    const cookie = await login("leaving@example.jp");
    await expectChoice(await open(cookie), "A校", "school-a");
    await tenantDb(db, "school-a").update(
      memberships,
      { status: "suspended" },
      eq(memberships.id, "leaving-school-a"),
    );
    await expectIntroduction(await open(cookie));
  });

  it("shows the introduction for a cookie that is not a session", async () => {
    await expectIntroduction(await open("platform_session=not-a-token"));
    await expectIntroduction(await open("platform_session=%E0%A4%A"));
  });
});
