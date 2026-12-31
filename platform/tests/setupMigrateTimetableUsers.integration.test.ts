import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { todayString } from "../src/auth/membership.js";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import {
  auditLog,
  memberships,
  persons,
  productEntitlements,
  productRoles,
  schools,
  staffMembers,
} from "../src/db/schema.js";
import { migrateTimetableUsers } from "../src/db/setup.js";
import { readTimetableUsers } from "../src/db/timetableSource.js";
import { parseMigrateArgs } from "../src/setup/migrateTimetableUsers.js";

// Moving the timetable's users onto the platform (Issue #412,
// setup:migrate-timetable-users) against a real Postgres. Runs only
// when PLATFORM_DATABASE_URL is set (see vitest.config.ts).
const url = process.env.PLATFORM_DATABASE_URL;

const execFileAsync = promisify(execFile);

/**
 * The stand-in for the timetable database: a second test database
 * next to the platform's own (docker/postgres/init.sh creates it).
 * Its URL is always derived, never taken from the environment: a
 * TIMETABLE_DATABASE_URL set there may point at real data.
 */
async function timetableTestUrl(): Promise<string> {
  const base = new URL(url as string);
  const dbName = `${base.pathname.replace(/^\//, "")}_timetable_src`;
  const admin = postgres(url as string, { max: 1 });
  try {
    const found = await admin`select 1 from pg_database where datname = ${dbName}`;
    // A login role without CREATEDB fails here, naming the database.
    if (found.length === 0) await admin.unsafe(`create database "${dbName}"`);
  } finally {
    await admin.end();
  }
  base.pathname = `/${dbName}`;
  return base.toString();
}

describe("setup:migrate-timetable-users arguments (Issue #412)", () => {
  it("is a dry run unless --apply is given, and refuses anything unclear", () => {
    expect(parseMigrateArgs([])).toEqual({ apply: false });
    expect(parseMigrateArgs(["--dry-run"])).toEqual({ apply: false });
    expect(parseMigrateArgs(["--apply", "--map-out", "/x/map.md"])).toEqual({
      apply: true,
      mapOut: "/x/map.md",
    });
    expect(() => parseMigrateArgs(["--apply", "--dry-run"])).toThrow(/同時/);
    expect(() => parseMigrateArgs(["--aply"])).toThrow(/引数/);
    expect(() => parseMigrateArgs(["--map-out", "--apply"])).toThrow(/--map-out/);
  });
});

describe.skipIf(!url)("setup:migrate-timetable-users (Issue #412)", () => {
  let db: Db;
  let queryClient: ReturnType<typeof postgres>;
  let source: ReturnType<typeof postgres>;
  let sourceUrl: string;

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

    sourceUrl = await timetableTestUrl();
    source = postgres(sourceUrl, { max: 1, onnotice: () => {} });
    await source.unsafe(`
      drop table if exists users;
      create table users (
        school_id text not null,
        user_id text not null,
        name text not null,
        email text not null,
        role text not null,
        password_hash text,
        google_id text,
        teacher_id text,
        membership_approved_at timestamptz,
        primary key (school_id, user_id)
      )`);
  });

  afterAll(async () => {
    await source.unsafe("drop table if exists users");
    await source.end();
    await queryClient.end();
  });

  beforeEach(async () => {
    await source`truncate users`;
    await queryClient`truncate schools, persons, audit_log cascade`;
    await db.insert(schools).values([
      { schoolId: "uuid-a", slug: "school-a", name: "A校" },
      { schoolId: "uuid-b", slug: "school-b", name: "B校" },
    ]);
  });

  let nextUser = 0;
  /** One timetable row; the defaults are an approved Editor. */
  async function user(
    email: string,
    row: Partial<{
      school: string;
      name: string;
      role: string;
      hash: string | null;
      google: string | null;
      teacher: string | null;
      approved: boolean;
    }> = {},
  ) {
    nextUser += 1;
    await source`
      insert into users values (
        ${row.school ?? "school-a"}, ${`u${nextUser}`}, ${row.name ?? "先生"}, ${email},
        ${row.role ?? "Editor"}, ${row.hash ?? null}, ${row.google ?? null},
        ${row.teacher ?? null}, ${(row.approved ?? true) ? new Date() : null}
      )`;
  }

  /** A person the platform already has, with a schedule role. */
  async function platformPerson(
    id: string,
    membership: Partial<typeof memberships.$inferInsert> = {},
    person: Partial<typeof persons.$inferInsert> = {},
  ) {
    await db.insert(persons).values({
      id,
      email: `${id}@example.jp`,
      displayName: `platform ${id}`,
      ...person,
    });
    await db.insert(memberships).values({
      id: `m-${id}`,
      schoolId: "uuid-a",
      personId: id,
      status: "approved",
      ...membership,
    });
    await db.insert(productRoles).values({
      id: `r-${id}`,
      schoolId: "uuid-a",
      membershipId: `m-${id}`,
      product: "schedule",
      role: "Viewer",
    });
  }

  async function run(apply = true) {
    return migrateTimetableUsers(db, { rows: await readTimetableUsers(sourceUrl), apply });
  }

  async function snapshot() {
    return {
      persons: await db.select().from(persons).orderBy(persons.id),
      memberships: await db.select().from(memberships).orderBy(memberships.id),
      roles: await db.select().from(productRoles).orderBy(productRoles.id),
      entitlements: await db.select().from(productEntitlements),
    };
  }

  async function personOf(email: string) {
    return (await db.select().from(persons)).find((p) => p.email === email);
  }

  it("writes nothing in a dry run, and predicts what the real run does", async () => {
    await platformPerson("both");
    await user("both@example.jp");
    await user("new@example.jp", { hash: "hash-1", google: "g-1" });
    await user("new@example.jp", { school: "school-b", hash: "hash-1", google: "g-1" });
    await user("x@example.jp", { school: "elsewhere" });
    const before = await snapshot();

    const dry = await run(false);
    expect(dry.applied).toBe(false);
    expect(await snapshot()).toEqual(before);
    expect(await db.select().from(auditLog)).toEqual([]);
    expect(dry.people).toEqual({
      both: 1,
      timetableOnly: 1,
      localAccount: 0,
      unknownSchoolOnly: 1,
    });
    expect(dry.created).toEqual({ persons: 1, memberships: 2, roles: 3 });
    expect(dry.mappings.map((m) => [m.email, m.personId])).toEqual([
      ["both@example.jp", "both"],
      ["new@example.jp", null],
      ["new@example.jp", null],
    ]);

    const real = await run();
    expect({ ...real, applied: false, mappings: [] }).toEqual({ ...dry, mappings: [] });
    const audits = await db.select().from(auditLog);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: "setup.migrate_timetable_users", personId: null });
    expect(audits[0]?.summary).toContain("人=1・所属=2・時間割の役割=3");
    expect(audits[0]?.summary).not.toContain("@");
  });

  it("adds only a membership and a timetable role to someone the platform has", async () => {
    await db.insert(staffMembers).values({
      schoolId: "uuid-a",
      id: "staff-1",
      name: "教職員",
      shortName: "教",
      sortOrder: 1,
      revision: 1,
      updatedBy: "both",
      updatedVia: "platform",
    });
    await platformPerson("both", { teacherId: "staff-1" }, { passwordHash: "platform-hash" });
    await user("BOTH@example.jp", { role: "Admin", hash: "tt", google: "g", teacher: "t-1" });
    await user("both@example.jp", { school: "school-b", role: "Viewer", hash: "tt2" });
    const before = await snapshot();

    const result = await run();
    expect(result.people.both).toBe(1);
    expect(result.conflicts).toEqual([]);
    expect(result.created).toEqual({ persons: 0, memberships: 1, roles: 2 });
    expect(result.passwords.both).toMatchObject({ withPlatformPassword: 1, hashesDiffer: 1 });
    expect(result.mappings).toMatchObject([
      { schoolSlug: "school-a", personId: "both", role: "Admin", teacherId: "t-1", changed: true },
      { schoolSlug: "school-b", personId: "both", role: "Viewer", teacherId: null, changed: true },
    ]);

    const after = await snapshot();
    // The person, the membership and the schedule role are untouched.
    expect(after.persons).toEqual(before.persons);
    expect(after.memberships.find((m) => m.id === "m-both")).toEqual(before.memberships[0]);
    expect(after.roles.filter((r) => r.product === "schedule")).toEqual(before.roles);
    const added = after.memberships.find((m) => m.schoolId === "uuid-b");
    expect(added).toMatchObject({
      personId: "both",
      status: "approved",
      startsOn: todayString(),
      endsOn: null,
      teacherId: null,
    });
    expect(added?.approvedAt).not.toBeNull();
    expect(
      after.roles.filter((r) => r.product === "timetable").map((r) => [r.membershipId, r.role]),
    ).toEqual(
      expect.arrayContaining([
        ["m-both", "Admin"],
        [added?.id, "Viewer"],
      ]),
    );

    const again = await run();
    expect(again.created).toEqual({ persons: 0, memberships: 0, roles: 0 });
    expect(again.unchanged).toBe(2);
    expect(again.mappings.map((m) => m.changed)).toEqual([false, false]);
    expect(await snapshot()).toEqual(after);
  });

  it("creates someone only the timetable has, with their login means as they are", async () => {
    await user("new@example.jp", { name: "新しい先生", hash: "$2b$10$x", google: "g-new" });
    // A row that has no Google id yet does not disagree with one that has.
    await user("New@example.jp", {
      school: "school-b",
      name: "新しい先生",
      role: "Admin",
      hash: "$2b$10$x",
      teacher: "t-9",
    });
    const result = await run();
    expect(result.passwords.timetableOnly.hashesEqual).toBe(1);

    const person = await personOf("new@example.jp");
    expect(person).toMatchObject({
      displayName: "新しい先生",
      passwordHash: "$2b$10$x",
      googleId: "g-new",
      passwordChangeRequired: false,
      passwordScopeRestricted: false,
    });
    const { memberships: rows, roles } = await snapshot();
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).toMatchObject({
        personId: person?.id,
        status: "approved",
        startsOn: todayString(),
        endsOn: null,
        teacherId: null,
      });
    }
    expect(roles.map((r) => [r.schoolId, r.product, r.role]).sort()).toEqual([
      ["uuid-a", "timetable", "Editor"],
      ["uuid-b", "timetable", "Admin"],
    ]);
    expect(result.mappings.map((m) => m.teacherId)).toEqual([null, "t-9"]);

    const after = await snapshot();
    expect((await run()).people).toMatchObject({ both: 1, timetableOnly: 0 });
    expect(await snapshot()).toEqual(after);
  });

  it("never chooses between passwords that differ (M1)", async () => {
    await user("google@example.jp", { hash: "h1", google: "g-1" });
    await user("google@example.jp", { school: "school-b", hash: "h2", google: "g-1" });
    await user("nogoogle@example.jp", { hash: "h1" });
    await user("nogoogle@example.jp", { school: "school-b", hash: "h2" });
    const result = await run();
    expect(result.passwords.timetableOnly).toEqual({
      single: 0,
      hashesEqual: 0,
      differToGoogle: 1,
      differExcluded: 1,
      noPassword: 0,
    });
    expect(await personOf("google@example.jp")).toMatchObject({
      passwordHash: null,
      googleId: "g-1",
    });
    expect(await personOf("nogoogle@example.jp")).toBeUndefined();
    expect(result.conflicts).toEqual([
      { kind: "password-mismatch", email: "nogoogle@example.jp", schoolSlug: null },
    ]);
  });

  it("leaves conflicting people and schools out, and moves everyone else", async () => {
    await platformPerson("holder", {}, { googleId: "g-taken" });
    await platformPerson("suspended", { status: "suspended" });
    await platformPerson("left", { startsOn: "2020-04-01", endsOn: "2021-03-31" });
    await platformPerson("invited", { status: "invited" });
    await platformPerson("role");
    await db.insert(productRoles).values({
      id: "r-role-tt",
      schoolId: "uuid-a",
      membershipId: "m-role",
      product: "timetable",
      role: "Viewer",
    });
    const before = await snapshot();

    await user("c-google@example.jp", { google: "g-1" });
    await user("c-google@example.jp", { school: "school-b", google: "g-2" });
    await user("c-name@example.jp", { name: "山田" });
    await user("c-name@example.jp", { school: "school-b", name: "鈴木" });
    await user("c-taken@example.jp", { google: "g-taken" });
    await user("c-shared1@example.jp", { google: "g-shared" });
    await user("c-shared2@example.jp", { google: "g-shared" });
    await user("c-dup@example.jp", { role: "Editor" });
    await user("c-dup@example.jp", { role: "Viewer" });
    await user("c-unknown-role@example.jp", { role: "Owner" });
    await user("suspended@example.jp");
    // Only the school with the conflict is left out.
    await user("suspended@example.jp", { school: "school-b" });
    await user("left@example.jp");
    await user("invited@example.jp");
    await user("role@example.jp", { role: "Admin" });
    await user("z-fine@example.jp");

    const result = await run();
    expect(
      result.conflicts.map((c) => [c.email.split("@")[0], c.kind, c.schoolSlug]).sort(),
    ).toEqual([
      ["c-dup", "duplicate-rows", "school-a"],
      ["c-google", "google-id-mismatch", null],
      ["c-name", "name-mismatch", null],
      ["c-shared1", "person-not-unique", null],
      ["c-shared2", "person-not-unique", null],
      ["c-taken", "person-not-unique", null],
      ["c-unknown-role", "unknown-role", "school-a"],
      ["invited", "membership-inactive", "school-a"],
      ["left", "membership-inactive", "school-a"],
      ["role", "role-mismatch", "school-a"],
      ["suspended", "membership-inactive", "school-a"],
    ]);

    const after = await snapshot();
    expect(after.persons.filter((p) => p.email.startsWith("c-"))).toEqual([]);
    expect(await personOf("z-fine@example.jp")).toBeDefined();
    expect(result.created).toEqual({ persons: 1, memberships: 2, roles: 2 });
    // Every row that was there is exactly as it was.
    expect(after.persons).toEqual(expect.arrayContaining(before.persons));
    expect(after.memberships).toEqual(expect.arrayContaining(before.memberships));
    expect(after.roles).toEqual(expect.arrayContaining(before.roles));
    expect(after.memberships.filter((m) => m.personId === "suspended")).toHaveLength(2);
  });

  it("does not touch local accounts, the system school, unapproved rows or platform-only people", async () => {
    await platformPerson("only-platform");
    await platformPerson("unapproved");
    await user("a@stage4.local");
    await user("not-an-address");
    await user("root@example.jp", { school: "system", role: "SuperAdmin" });
    await user("unapproved@example.jp", { approved: false });
    await user("else@example.jp", { school: "elsewhere" });
    const before = await snapshot();

    const result = await run();
    expect(await snapshot()).toEqual(before);
    expect(result.people).toEqual({
      both: 0,
      timetableOnly: 0,
      localAccount: 2,
      unknownSchoolOnly: 1,
    });
    expect(result.skippedRows).toEqual({ system: 1, unapproved: 1 });
    expect(result.unknownSchools).toEqual([{ slug: "elsewhere", rows: 1 }]);
    expect(result.mappings).toEqual([]);
  });

  it("picks the current enrolment of someone who came back", async () => {
    await platformPerson("back", { startsOn: "2020-04-01", endsOn: "2021-03-31" });
    await db.insert(memberships).values({
      id: "m-now",
      schoolId: "uuid-a",
      personId: "back",
      status: "approved",
      startsOn: "2024-04-01",
    });
    await user("back@example.jp");
    const result = await run();
    expect(result.created).toEqual({ persons: 0, memberships: 0, roles: 1 });
    const role = await db.select().from(productRoles).where(eq(productRoles.product, "timetable"));
    expect(role).toMatchObject([{ membershipId: "m-now", role: "Editor" }]);
  });

  it("runs as a CLI: dry by default, then --apply, with the map outside the repository", async () => {
    const tsxCli = fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url));
    const script = fileURLToPath(
      new URL("../src/setup/setupMigrateTimetableUsers.ts", import.meta.url),
    );
    const cli = (args: string[], timetableUrl = sourceUrl) =>
      execFileAsync(process.execPath, [tsxCli, script, ...args], {
        env: {
          ...process.env,
          PLATFORM_DATABASE_URL: url as string,
          TIMETABLE_DATABASE_URL: timetableUrl,
        },
      });
    await user("cli@example.jp", { hash: "secret-hash", teacher: "t|1" });
    await user("dup@example.jp", { name: "甲" });
    await user("dup@example.jp", { school: "school-b", name: "乙" });
    const sourceBefore = await source`select * from users order by user_id`;

    const dir = await mkdtemp(join(tmpdir(), "tt-map-"));
    try {
      const map = join(dir, "map.md");
      const dry = await cli(["--map-out", map]);
      expect(dry.stdout).toContain("ドライラン");
      expect(dry.stdout).toContain("(B) 時間割側だけの人: 2 人");
      expect(dry.stdout).toContain("競合: 1 件");
      expect(await personOf("cli@example.jp")).toBeUndefined();
      expect(await readFile(map, "utf8")).toContain(
        "| cli@example.jp |  | Editor | t\\|1 | 追加予定 |",
      );

      const applied = await cli(["--apply", "--map-out", map]);
      expect(applied.stdout).toContain("本実行");
      const person = await personOf("cli@example.jp");
      const written = await readFile(map, "utf8");
      expect(written).toContain(`| cli@example.jp | ${person?.id} | Editor | t\\|1 | 追加 |`);
      expect(written).toContain("| dup@example.jp |  | 名前が");
      expect((await stat(map)).mode & 0o777).toBe(0o600);
      for (const output of [dry.stdout, applied.stdout, written]) {
        expect(output).not.toContain("secret-hash");
      }
      expect(dry.stdout + applied.stdout).not.toContain("@example.jp");

      const before = await snapshot();
      const inside = fileURLToPath(new URL("../map.md", import.meta.url));
      await expect(cli(["--apply", "--map-out", inside])).rejects.toMatchObject({
        code: 1,
        stderr: expect.stringContaining("リポジトリの中には書けません"),
      });
      await expect(cli(["--apply"], "")).rejects.toMatchObject({
        code: 1,
        stderr: expect.stringContaining("TIMETABLE_DATABASE_URL"),
      });
      expect(await snapshot()).toEqual(before);
      expect(await source`select * from users order by user_id`).toEqual(sourceBefore);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
