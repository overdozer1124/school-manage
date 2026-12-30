import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { todayString } from "../src/auth/membership.js";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import {
  auditLog,
  dayPatterns,
  grades,
  memberships,
  outbox,
  persons,
  productEntitlements,
  productRoles,
  schools,
} from "../src/db/schema.js";
import { setupRegisterSchool, setupSchool } from "../src/db/setup.js";

// Registering a school that exists only in the timetable product
// (Issue #410, setup:register-school) against a real Postgres. Runs
// only when PLATFORM_DATABASE_URL is set (see vitest.config.ts).
const url = process.env.PLATFORM_DATABASE_URL;

const execFileAsync = promisify(execFile);

describe.skipIf(!url)("setup:register-school (Issue #410)", () => {
  let db: Db;
  let queryClient: ReturnType<typeof postgres>;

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
  });

  afterAll(async () => {
    await queryClient.end();
  });

  /** Every row the command could touch, except the audit log. */
  async function snapshot() {
    return {
      schools: await db.select().from(schools).orderBy(schools.schoolId),
      persons: await db.select().from(persons).orderBy(persons.id),
      memberships: await db.select().from(memberships).orderBy(memberships.id),
      roles: await db.select().from(productRoles).orderBy(productRoles.id),
      entitlements: await db.select().from(productEntitlements).orderBy(productEntitlements.id),
      grades: await db.select().from(grades).orderBy(grades.id),
      dayPatterns: await db.select().from(dayPatterns).orderBy(dayPatterns.id),
      outbox: await db.select().from(outbox).orderBy(outbox.seq),
    };
  }

  async function rowsOf(schoolId: string) {
    const all = await snapshot();
    const own = <T extends { schoolId: string }>(rows: T[]) =>
      rows.filter((r) => r.schoolId === schoolId);
    return {
      schools: own(all.schools),
      memberships: own(all.memberships),
      roles: own(all.roles),
      entitlements: own(all.entitlements),
      grades: own(all.grades),
      dayPatterns: own(all.dayPatterns),
      outbox: own(all.outbox),
    };
  }

  async function auditsOf(schoolId: string) {
    return db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.schoolId, schoolId), eq(auditLog.action, "setup.register_school")))
      .orderBy(auditLog.createdAt);
  }

  const newSchool = { slug: "reg-new", schoolName: "登録中学校", schoolType: "junior_high" };

  it("registers a new school with only the timetable entitlement", async () => {
    const result = await setupRegisterSchool(db, newSchool);
    expect(result.slug).toBe("reg-new");
    expect(result.created).toHaveLength(2);
    expect(result.notes).toEqual([]);

    const rows = await rowsOf(result.schoolId);
    expect(rows.schools).toMatchObject([
      { slug: "reg-new", name: "登録中学校", schoolType: "junior_high" },
    ]);
    expect(rows.entitlements).toHaveLength(1);
    expect(rows.entitlements[0]).toMatchObject({
      product: "timetable",
      plan: "standard",
      status: "active",
      startsOn: todayString(),
      endsOn: null,
    });
    // No schedule role or entitlement, no masters, nobody enrolled.
    expect(rows).toMatchObject({
      memberships: [],
      roles: [],
      grades: [],
      dayPatterns: [],
      outbox: [],
    });
    expect(await db.select().from(persons)).toEqual([]);

    const audits = await auditsOf(result.schoolId);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.summary).toContain("学校・時間割の契約");
  });

  it("changes nothing on a repeated run", async () => {
    const before = await snapshot();
    const result = await setupRegisterSchool(db, newSchool);
    expect(result.created).toEqual([]);
    expect(result.schoolId).toBe(before.schools[0]?.schoolId);
    expect(await snapshot()).toEqual(before);
    expect((await auditsOf(result.schoolId)).at(-1)?.summary).toContain("作成=なし");
  });

  it("refuses a registered slug whose name or type differs, and an unset type", async () => {
    await db.insert(schools).values({ schoolId: "untyped", slug: "reg-untyped", name: "未設定校" });
    const before = await snapshot();
    const audits = (await db.select().from(auditLog)).length;
    for (const input of [
      { ...newSchool, schoolName: "別の中学校" },
      { ...newSchool, schoolType: "elementary" },
      { slug: "reg-untyped", schoolName: "未設定校", schoolType: "junior_high" },
    ]) {
      await expect(
        setupRegisterSchool(db, { ...input, adminEmail: "x@example.jp", adminName: "誰か" }),
      ).rejects.toThrow(/一致しません/);
    }
    expect(await snapshot()).toEqual(before);
    expect(await db.select().from(auditLog)).toHaveLength(audits);
  });

  it("refuses bad arguments and creates nothing", async () => {
    const before = await snapshot();
    const input = { ...newSchool, slug: "reg-bad" };
    await expect(setupRegisterSchool(db, { ...input, schoolType: "high" })).rejects.toThrow(/校種/);
    await expect(setupRegisterSchool(db, { ...input, schoolName: " " })).rejects.toThrow(/学校名/);
    await expect(setupRegisterSchool(db, { ...input, adminName: "名前だけ" })).rejects.toThrow(
      /--admin-email/,
    );
    // A new person needs a name; the school made earlier in the same
    // transaction must not survive the refusal.
    await expect(
      setupRegisterSchool(db, { ...input, adminEmail: "nameless@example.jp" }),
    ).rejects.toThrow(/名前/);
    expect(await snapshot()).toEqual(before);
  });

  it("adds only the timetable entitlement to a school the platform already has", async () => {
    const existing = await setupSchool(db, {
      slug: "reg-existing",
      schoolName: "既存校",
      adminEmail: "existing@example.jp",
      adminName: "管理者",
      schoolType: "compulsory",
    });
    // Back to the shape setup:school left before Issue #410.
    await db
      .delete(productEntitlements)
      .where(
        and(
          eq(productEntitlements.schoolId, existing.schoolId),
          eq(productEntitlements.product, "timetable"),
        ),
      );
    const before = await rowsOf(existing.schoolId);

    const result = await setupRegisterSchool(db, {
      slug: "reg-existing",
      schoolName: "既存校",
      schoolType: "compulsory",
    });
    expect(result.schoolId).toBe(existing.schoolId);
    expect(result.created).toHaveLength(1);

    const after = await rowsOf(existing.schoolId);
    expect(after.entitlements.map((e) => e.product).sort()).toEqual(["schedule", "timetable"]);
    expect({
      ...after,
      entitlements: after.entitlements.filter((e) => e.product === "schedule"),
    }).toEqual(before);
  });

  it("keeps an entitlement that was closed, and says so", async () => {
    const input = { slug: "reg-closed", schoolName: "終了校", schoolType: "elementary" };
    const { schoolId } = await setupRegisterSchool(db, input);
    await db
      .update(productEntitlements)
      .set({ status: "suspended" })
      .where(eq(productEntitlements.schoolId, schoolId));
    const before = await snapshot();
    const result = await setupRegisterSchool(db, input);
    expect(result.created).toEqual([]);
    expect(result.notes).toEqual([expect.stringContaining("時間割の契約")]);
    expect(await snapshot()).toEqual(before);
  });

  it("adds an administrator for the timetable only when one is named", async () => {
    const input = { ...newSchool, adminEmail: "reg-admin@example.jp", adminName: "登録管理者" };
    const result = await setupRegisterSchool(db, input);
    expect(result.created).toHaveLength(3);

    const person = (await db.select().from(persons)).find((p) => p.email === input.adminEmail);
    expect(person).toMatchObject({
      displayName: "登録管理者",
      passwordHash: null,
      googleId: null,
    });
    const rows = await rowsOf(result.schoolId);
    expect(rows.memberships).toMatchObject([{ personId: person?.id, status: "approved" }]);
    expect(rows.memberships[0]?.approvedAt).not.toBeNull();
    expect(rows.roles).toMatchObject([
      { membershipId: rows.memberships[0]?.id, product: "timetable", role: "Admin" },
    ]);
    expect(rows.entitlements.map((e) => e.product)).toEqual(["timetable"]);

    // The person is found by email whatever its case, and nothing
    // is added twice.
    const before = await snapshot();
    const again = await setupRegisterSchool(db, { ...input, adminEmail: "REG-Admin@example.jp" });
    expect(again.created).toEqual([]);
    expect(await snapshot()).toEqual(before);
  });

  it("keeps an existing membership and role as they are, and says so", async () => {
    const input = { ...newSchool, adminEmail: "reg-admin@example.jp" };
    const { schoolId } = await setupRegisterSchool(db, input);
    await db
      .update(memberships)
      .set({ status: "suspended" })
      .where(eq(memberships.schoolId, schoolId));
    await db
      .update(productRoles)
      .set({ role: "Viewer" })
      .where(eq(productRoles.schoolId, schoolId));
    const before = await snapshot();
    const result = await setupRegisterSchool(db, input);
    expect(result.created).toEqual([]);
    expect(result.notes).toEqual([
      expect.stringContaining("管理者の所属"),
      expect.stringContaining("Viewer"),
    ]);
    expect(await snapshot()).toEqual(before);
  });

  it("runs as a CLI: registers, then reports no change, then refuses a mismatch", async () => {
    const tsxCli = fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url));
    const script = fileURLToPath(new URL("../src/setup/setupRegisterSchool.ts", import.meta.url));
    const env = { ...process.env, PLATFORM_DATABASE_URL: url as string };
    const run = (name: string) =>
      execFileAsync(
        process.execPath,
        [tsxCli, script, "--slug", "reg-cli", "--name", name, "--school-type", "junior_high"],
        { env },
      );

    const first = await run("CLI中学校");
    const school = (await db.select().from(schools)).find((s) => s.slug === "reg-cli");
    expect(first.stdout).toContain(`school_id: ${school?.schoolId}`);
    expect(first.stdout).toContain("slug: reg-cli");
    expect(first.stdout).toContain("作成: 学校");
    expect(first.stdout).toContain("作成: 時間割の契約");

    const second = await run("CLI中学校");
    expect(second.stdout).toContain("登録済み（変更なし）");
    expect(second.stdout).toContain(`school_id: ${school?.schoolId}`);
    expect(second.stdout).not.toContain("作成:");

    await expect(run("別の学校")).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining("一致しません"),
    });
  }, 60_000);
});
