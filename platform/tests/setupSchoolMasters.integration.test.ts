import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { defaultLeaveSubdivisions } from "@school-manage/calendar-types";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import {
  absenceSubdivisions,
  auditLog,
  dayPatternPeriods,
  dayPatterns,
  grades,
  outbox,
  schools,
} from "../src/db/schema.js";
import { setupSchool, setupSchoolMasters } from "../src/db/setup.js";

// Seeding an existing school's shared masters (Issue #159,
// setup:school-masters) against a real Postgres with the real
// migrations — the command runs against the production schema,
// not a hand-written stand-in. Runs only when
// PLATFORM_DATABASE_URL is set (see vitest.config.ts).
const url = process.env.PLATFORM_DATABASE_URL;

const execFileAsync = promisify(execFile);

describe.skipIf(!url)("setup:school-masters (Issue #159)", () => {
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

  /**
   * Turns a school setup:school just created back into a school
   * from before the masters existed: no grades, no day patterns,
   * no subdivisions, and none of their change events.
   */
  async function wipeMasters(schoolId: string) {
    await db.delete(dayPatternPeriods).where(eq(dayPatternPeriods.schoolId, schoolId));
    await db.delete(dayPatterns).where(eq(dayPatterns.schoolId, schoolId));
    await db.delete(grades).where(eq(grades.schoolId, schoolId));
    await db.delete(absenceSubdivisions).where(eq(absenceSubdivisions.schoolId, schoolId));
    await db.delete(outbox).where(eq(outbox.schoolId, schoolId));
  }

  async function mastersOf(schoolId: string) {
    const [gradeRows, patternRows, periodRows, subdivisionRows] = await Promise.all([
      db.select().from(grades).where(eq(grades.schoolId, schoolId)),
      db.select().from(dayPatterns).where(eq(dayPatterns.schoolId, schoolId)),
      db.select().from(dayPatternPeriods).where(eq(dayPatternPeriods.schoolId, schoolId)),
      db.select().from(absenceSubdivisions).where(eq(absenceSubdivisions.schoolId, schoolId)),
    ]);
    return { gradeRows, patternRows, periodRows, subdivisionRows };
  }

  it("seeds each school type's masters for a school that has none", async () => {
    const cases = [
      { slug: "masters-elem", type: "elementary", grades: 6 },
      { slug: "masters-junior", type: "junior_high", grades: 3 },
      { slug: "masters-comp", type: "compulsory", grades: 9 },
    ] as const;
    for (const c of cases) {
      const created = await setupSchool(db, {
        slug: c.slug,
        schoolName: `${c.slug}校`,
        adminEmail: `${c.slug}@example.jp`,
        adminName: "管理者",
        schoolType: c.type,
      });
      await wipeMasters(created.schoolId);

      const result = await setupSchoolMasters(db, { slug: c.slug });
      expect(result.schoolId).toBe(created.schoolId);
      expect(result.schoolType).toBe(c.type);
      expect(result.gradesCreated).toBe(c.grades);
      expect(result.dayPatternsCreated).toBe(2);
      expect(result.subdivisionsCreated).toBe(defaultLeaveSubdivisions.length);

      const { gradeRows, patternRows, periodRows, subdivisionRows } = await mastersOf(
        created.schoolId,
      );
      expect(gradeRows).toHaveLength(c.grades);
      expect(gradeRows.map((g) => g.sortOrder)).toEqual(
        Array.from({ length: c.grades }, (_, i) => i + 1),
      );
      expect(patternRows.map((p) => p.kind).sort()).toEqual(["normal", "shortened"]);
      expect(periodRows).toHaveLength(8 + 6);
      expect(subdivisionRows.map((s) => s.id).sort()).toEqual(
        defaultLeaveSubdivisions.map((d) => `default-${d.code}-${d.key}`).sort(),
      );

      // Every seeded row carries its outbox change event, stamped
      // as the platform writing on behalf of the school's
      // administrator — the same shape setup:school produces.
      const events = await db.select().from(outbox).where(eq(outbox.schoolId, created.schoolId));
      const byKind = (kind: string) => events.filter((e) => e.kind === kind);
      expect(
        byKind("grade")
          .map((e) => e.entityId)
          .sort(),
      ).toEqual(gradeRows.map((g) => g.id).sort());
      expect(
        byKind("day_pattern")
          .map((e) => e.entityId)
          .sort(),
      ).toEqual(patternRows.map((p) => p.id).sort());
      expect(
        byKind("absence_subdivision")
          .map((e) => e.entityId)
          .sort(),
      ).toEqual(subdivisionRows.map((s) => s.id).sort());
      for (const e of events) {
        expect(e.revision).toBe(1);
        expect(e.op).toBe("upsert");
        expect(e.actorUserId).toBe(created.adminPersonId);
        expect(e.actorVia).toBe("platform");
      }

      const auditRows = await db
        .select()
        .from(auditLog)
        .where(eq(auditLog.schoolId, created.schoolId));
      expect(auditRows.map((r) => r.action)).toContain("setup.school_masters");
    }
  });

  it("treats a school with no recorded type as elementary", async () => {
    const created = await setupSchool(db, {
      slug: "masters-untyped",
      schoolName: "校種未設定校",
      adminEmail: "masters-untyped@example.jp",
      adminName: "管理者",
      schoolType: "junior_high",
    });
    // A school created before the type existed: null type, and
    // none of the masters either.
    await db
      .update(schools)
      .set({ schoolType: null })
      .where(eq(schools.schoolId, created.schoolId));
    await wipeMasters(created.schoolId);

    const result = await setupSchoolMasters(db, { slug: "masters-untyped" });
    expect(result.schoolType).toBe("elementary");
    expect(result.gradesCreated).toBe(6);
    const { gradeRows } = await mastersOf(created.schoolId);
    expect(gradeRows).toHaveLength(6);
  });

  it("creates nothing of a kind the school already has", async () => {
    const created = await setupSchool(db, {
      slug: "masters-full",
      schoolName: "マスタあり校",
      adminEmail: "masters-full@example.jp",
      adminName: "管理者",
      schoolType: "elementary",
    });
    const before = await mastersOf(created.schoolId);
    expect(before.gradeRows).toHaveLength(6);
    expect(before.subdivisionRows).toHaveLength(0);

    // The grades and day patterns are the school's own by now and
    // stay untouched; only the subdivisions (which setup:school
    // never seeded) are filled in.
    const first = await setupSchoolMasters(db, { slug: "masters-full" });
    expect(first.gradesCreated).toBe(0);
    expect(first.dayPatternsCreated).toBe(0);
    expect(first.subdivisionsCreated).toBe(defaultLeaveSubdivisions.length);
    const afterFirst = await mastersOf(created.schoolId);
    expect(afterFirst.gradeRows.map((g) => g.id)).toEqual(before.gradeRows.map((g) => g.id));
    expect(afterFirst.patternRows.map((p) => p.id)).toEqual(before.patternRows.map((p) => p.id));

    // A second run inserts nothing at all.
    const second = await setupSchoolMasters(db, { slug: "masters-full" });
    expect(second.gradesCreated).toBe(0);
    expect(second.dayPatternsCreated).toBe(0);
    expect(second.subdivisionsCreated).toBe(0);

    // Kind by kind: a school with grades but no day patterns gets
    // only the patterns.
    const partial = await setupSchool(db, {
      slug: "masters-partial",
      schoolName: "日課なし校",
      adminEmail: "masters-partial@example.jp",
      adminName: "管理者",
      schoolType: "junior_high",
    });
    await db.delete(dayPatternPeriods).where(eq(dayPatternPeriods.schoolId, partial.schoolId));
    await db.delete(dayPatterns).where(eq(dayPatterns.schoolId, partial.schoolId));
    const partialResult = await setupSchoolMasters(db, { slug: "masters-partial" });
    expect(partialResult.gradesCreated).toBe(0);
    expect(partialResult.dayPatternsCreated).toBe(2);
  });

  it("keeps schools apart: seeding one school leaves the other empty", async () => {
    const a = await setupSchool(db, {
      slug: "masters-iso-a",
      schoolName: "分離A校",
      adminEmail: "masters-iso-a@example.jp",
      adminName: "管理者",
      schoolType: "elementary",
    });
    const b = await setupSchool(db, {
      slug: "masters-iso-b",
      schoolName: "分離B校",
      adminEmail: "masters-iso-b@example.jp",
      adminName: "管理者",
      schoolType: "junior_high",
    });
    await wipeMasters(a.schoolId);
    await wipeMasters(b.schoolId);

    await setupSchoolMasters(db, { slug: "masters-iso-a" });
    const aMasters = await mastersOf(a.schoolId);
    expect(aMasters.gradeRows).toHaveLength(6);
    const bMasters = await mastersOf(b.schoolId);
    expect(bMasters.gradeRows).toHaveLength(0);
    expect(bMasters.patternRows).toHaveLength(0);
    expect(bMasters.subdivisionRows).toHaveLength(0);
  });

  it("refuses an unknown slug", async () => {
    await expect(setupSchoolMasters(db, { slug: "no-such-school" })).rejects.toThrow(
      /見つかりません/,
    );
  });

  it("runs as a CLI and prints the school id and type the schedule command takes", async () => {
    const created = await setupSchool(db, {
      slug: "masters-cli",
      schoolName: "CLI校",
      adminEmail: "masters-cli@example.jp",
      adminName: "管理者",
      schoolType: "junior_high",
    });
    await wipeMasters(created.schoolId);

    const tsxCli = fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url));
    const script = fileURLToPath(new URL("../src/setup/setupSchoolMasters.ts", import.meta.url));
    const env = { ...process.env, PLATFORM_DATABASE_URL: url as string };
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [tsxCli, script, "--slug", "masters-cli"],
      { env },
    );
    const output = `${stdout}\n${stderr}`;
    expect(output).toContain(`school_id: ${created.schoolId}`);
    expect(output).toContain("school_type: junior_high（中学校）");
    expect(output).not.toMatch(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\./);

    const { gradeRows, patternRows } = await mastersOf(created.schoolId);
    expect(gradeRows).toHaveLength(3);
    expect(patternRows).toHaveLength(2);
  }, 60_000);
});
