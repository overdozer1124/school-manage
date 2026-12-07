import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import {
  SCHOOL_TYPE_LABELS,
  defaultDayPatternsFor,
  defaultGradesFor,
  schoolTypeSchema,
  type SchoolType,
} from "@school-manage/calendar-types";
import { createAbsenceSubdivisionStore } from "./absences.js";
import { appendChange } from "./changes.js";
import type { Db } from "./client.js";
import {
  auditLog,
  dayPatternPeriods,
  dayPatterns,
  grades,
  memberships,
  persons,
  platformAdmins,
  productEntitlements,
  productRoles,
  schools,
} from "./schema.js";
import { todayString } from "../auth/membership.js";

/**
 * The first-run bootstrap (Issue #127, DESIGN-AUTH-TENANCY §0 D-2,
 * §4.1/§4.2, DESIGN-INTEGRATION §8-2-1). On an empty database nothing
 * can create the first school, person, membership or entitlement yet
 * (every API path needs a signed-in administrator), so the operator
 * runs these commands on the server instead. There is deliberately no
 * screen for this.
 *
 * Login means: the commands register the person by email only — no
 * password is generated, accepted as an argument, printed, or logged,
 * and no token is issued. This follows school-timetable's flow, where
 * an account is created with an email address and the first sign-in is
 * Google (setPassword there is an in-session operation for after that
 * first sign-in). The platform's Google login already links the
 * Google id to the person whose email Google has verified
 * (auth/service.ts loginWithGoogle), so the registered administrator
 * can sign in as soon as the command has run.
 */

export class SetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SetupError";
  }
}

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+$/;

function requireSlug(slug: string): string {
  const value = slug.trim();
  if (!SLUG_PATTERN.test(value) || value.length > 64) {
    throw new SetupError("slug は半角小文字・数字・ハイフンで始まる64文字以内で指定してください");
  }
  return value;
}

function requireEmail(email: string): string {
  const value = email.trim();
  if (!EMAIL_PATTERN.test(value)) {
    throw new SetupError("メールアドレスの形が正しくありません");
  }
  return value;
}

function requireText(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new SetupError(`${label}を指定してください`);
  return trimmed;
}

/**
 * The school type is required (Issue #158): a missing or unknown
 * value refuses the whole run before anything is written, because
 * the type decides the grades and day patterns the school starts
 * with, and a school created without one cannot be told apart from
 * the schools that predate the type.
 */
function requireSchoolType(value: string | undefined): SchoolType {
  const parsed = schoolTypeSchema.safeParse(value?.trim());
  if (!parsed.success) {
    throw new SetupError(
      "校種（--school-type）は elementary（小学校）/ junior_high（中学校）/ compulsory（義務教育学校）のいずれかを指定してください",
    );
  }
  return parsed.data;
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

async function findPersonByEmail(tx: Tx, email: string) {
  const rows = await tx
    .select()
    .from(persons)
    .where(sql`lower(${persons.email}) = ${email.toLowerCase()}`)
    .limit(1);
  return rows[0];
}

async function findOrCreatePerson(
  tx: Tx,
  email: string,
  displayName: string | undefined,
): Promise<{ personId: string; created: boolean }> {
  const existing = await findPersonByEmail(tx, email);
  if (existing) return { personId: existing.id, created: false };
  if (!displayName) {
    throw new SetupError("新しい人を登録するには名前（--name / --admin-name）が必要です");
  }
  const personId = randomUUID();
  await tx.insert(persons).values({ id: personId, email, displayName });
  return { personId, created: true };
}

/**
 * Inserts a school type's grades (calendar-types' defaults) in the
 * caller's transaction, each row together with its outbox change
 * event — the discipline of every master write (masters.ts,
 * DESIGN-INTEGRATION §7.1). Shared by setupSchool (a new school
 * starts with its type's masters) and setupSchoolMasters (an
 * existing school that has none yet). The values themselves live
 * in calendar-types, so every path seeds from the same source.
 * Returns how many were inserted.
 */
async function insertDefaultGrades(
  tx: Tx,
  schoolId: string,
  schoolType: SchoolType,
  actorPersonId: string,
): Promise<number> {
  const actor = { userId: actorPersonId, via: "platform" as const };
  let inserted = 0;
  for (const grade of defaultGradesFor(schoolType)) {
    const gradeId = randomUUID();
    await tx.insert(grades).values({
      schoolId,
      id: gradeId,
      name: grade.name,
      sortOrder: grade.sortOrder,
      stage: grade.stage,
      revision: 1,
      updatedBy: actorPersonId,
      updatedVia: "platform",
    });
    await appendChange(tx, {
      schoolId,
      kind: "grade",
      entityId: gradeId,
      revision: 1,
      op: "upsert",
      actor,
    });
    inserted += 1;
  }
  return inserted;
}

/**
 * The day-pattern half of insertDefaultGrades: the type's two
 * patterns with their periods. The periods are part of their day
 * pattern, so the change event is per pattern, as in masters.ts.
 */
async function insertDefaultDayPatterns(
  tx: Tx,
  schoolId: string,
  schoolType: SchoolType,
  actorPersonId: string,
): Promise<number> {
  const actor = { userId: actorPersonId, via: "platform" as const };
  let inserted = 0;
  for (const pattern of defaultDayPatternsFor(schoolType)) {
    const dayPatternId = randomUUID();
    await tx.insert(dayPatterns).values({
      schoolId,
      id: dayPatternId,
      kind: pattern.kind,
      code: pattern.code,
      name: pattern.name,
      revision: 1,
      updatedBy: actorPersonId,
      updatedVia: "platform",
    });
    await tx.insert(dayPatternPeriods).values(
      pattern.periods.map((p) => ({
        schoolId,
        id: randomUUID(),
        dayPatternId,
        period: p.period,
        label: p.label,
        startsAt: p.startsAt,
        endsAt: p.endsAt,
      })),
    );
    await appendChange(tx, {
      schoolId,
      kind: "day_pattern",
      entityId: dayPatternId,
      revision: 1,
      op: "upsert",
      actor,
    });
    inserted += 1;
  }
  return inserted;
}

export interface SetupSchoolInput {
  slug: string;
  schoolName: string;
  adminEmail: string;
  adminName?: string;
  /** Entitlement plan for the schedule product (default "standard"). */
  plan?: string;
  /**
   * The school's 校種 (Issue #158): one of elementary / junior_high /
   * compulsory. Required — a missing or unknown value refuses the
   * run before anything is written.
   */
  schoolType: string;
}

export interface SetupSchoolResult {
  schoolId: string;
  slug: string;
  schoolName: string;
  adminPersonId: string;
  adminEmail: string;
  adminCreated: boolean;
  plan: string;
  schoolType: SchoolType;
}

/**
 * Creates the first school and its administrator in one transaction:
 * the school, the administrator's person row (email only) with an
 * approved membership, the schedule product role Admin on that
 * membership, and an active schedule entitlement starting today. The
 * school also starts with its type's grades and day patterns
 * (calendar-types' defaults, Issue #158), created in the same
 * transaction as the school itself, so a school is never seen
 * without the masters its type promises. A slug that is already
 * taken refuses the whole run before anything is written, so a
 * repeated run changes nothing.
 */
export async function setupSchool(db: Db, input: SetupSchoolInput): Promise<SetupSchoolResult> {
  const slug = requireSlug(input.slug);
  const schoolName = requireText(input.schoolName, "学校名");
  const adminEmail = requireEmail(input.adminEmail);
  const plan = (input.plan ?? "standard").trim() || "standard";
  const schoolType = requireSchoolType(input.schoolType);

  return db.transaction(async (tx) => {
    const taken = await tx.select().from(schools).where(eq(schools.slug, slug)).limit(1);
    if (taken.length > 0) {
      throw new SetupError(`slug "${slug}" は既に使われています`);
    }

    const admin = await findOrCreatePerson(tx, adminEmail, input.adminName?.trim() || undefined);

    const schoolId = randomUUID();
    await tx.insert(schools).values({ schoolId, slug, name: schoolName, schoolType });

    // The type's initial masters (Issue #158): the grades and the
    // two day patterns with their periods, stamped as written by
    // the platform on behalf of the administrator the command just
    // registered. Each row commits together with its outbox change
    // event (insertDefaultGrades / insertDefaultDayPatterns), so
    // products refetching through /changes receive the grades and
    // day patterns a school starts with.
    await insertDefaultGrades(tx, schoolId, schoolType, admin.personId);
    await insertDefaultDayPatterns(tx, schoolId, schoolType, admin.personId);

    const membershipId = randomUUID();
    await tx.insert(memberships).values({
      id: membershipId,
      schoolId,
      personId: admin.personId,
      status: "approved",
      approvedAt: new Date(),
    });

    await tx.insert(productRoles).values({
      id: randomUUID(),
      schoolId,
      membershipId,
      product: "schedule",
      role: "Admin",
    });

    await tx.insert(productEntitlements).values({
      id: randomUUID(),
      schoolId,
      product: "schedule",
      plan,
      status: "active",
      startsOn: todayString(),
    });

    await tx.insert(auditLog).values({
      id: randomUUID(),
      schoolId,
      personId: admin.personId,
      action: "setup.school",
      target: "school",
      summary: `最初の学校を作成（slug=${slug}、校種=${SCHOOL_TYPE_LABELS[schoolType]}、管理者=${adminEmail}）`,
    });

    return {
      schoolId,
      slug,
      schoolName,
      adminPersonId: admin.personId,
      adminEmail,
      adminCreated: admin.created,
      plan,
      schoolType,
    };
  });
}

export interface SetupSchoolTypeInput {
  slug: string;
  /** The school type to record: elementary / junior_high / compulsory. */
  schoolType: string;
}

export interface SetupSchoolTypeResult {
  schoolId: string;
  slug: string;
  schoolType: SchoolType;
}

/**
 * Records the school type of a school that already exists (Issue
 * #158) — the schools created before the type existed, whose
 * school_type is still null. Only the type is written: the school's
 * masters are its own by now, so no grades or day patterns are
 * created or touched here (Issue #159 seeds the schedule-side
 * defaults for such schools from the type this command records).
 * An unknown slug refuses the run.
 */
export async function setupSchoolType(
  db: Db,
  input: SetupSchoolTypeInput,
): Promise<SetupSchoolTypeResult> {
  const slug = requireSlug(input.slug);
  const schoolType = requireSchoolType(input.schoolType);

  return db.transaction(async (tx) => {
    const rows = await tx.select().from(schools).where(eq(schools.slug, slug)).limit(1);
    const school = rows[0];
    if (!school) {
      throw new SetupError(`slug "${slug}" の学校が見つかりません`);
    }

    await tx.update(schools).set({ schoolType }).where(eq(schools.schoolId, school.schoolId));

    await tx.insert(auditLog).values({
      id: randomUUID(),
      schoolId: school.schoolId,
      action: "setup.school_type",
      target: "school",
      summary: `学校の校種を設定（slug=${slug}、校種=${SCHOOL_TYPE_LABELS[schoolType]}）`,
    });

    return { schoolId: school.schoolId, slug, schoolType };
  });
}

export interface SetupSchoolMastersInput {
  slug: string;
}

export interface SetupSchoolMastersResult {
  schoolId: string;
  slug: string;
  /** The type the masters were seeded from (a school with no
   *  recorded type is seeded as an elementary school). */
  schoolType: SchoolType;
  gradesCreated: number;
  dayPatternsCreated: number;
  subdivisionsCreated: number;
}

/**
 * Seeds an existing school's shared masters (Issue #159): the
 * school type's grades and day patterns for a school that has
 * none of that kind yet — the schools created before setup:school
 * learned to start a school with them — plus the default leave
 * subdivisions. A kind the school already has is left exactly as
 * it is, so a repeated run inserts nothing.
 *
 * This is the platform half of the standard setup, and it lives
 * here because the masters are the platform's own tables: the
 * schedule product's operator command never writes into this
 * database (DESIGN-INTEGRATION §8-3-2). The writes follow the
 * platform's own discipline — setupSchool's helpers for the
 * grades and day patterns (row and outbox change event in one
 * transaction) and the absence subdivision store's applyDefaults
 * for the subdivisions — so a master seeded here is
 * indistinguishable from one the school started with or an
 * administrator created on screen. The rows are attributed to
 * the school's schedule administrator (an approved member with
 * the schedule Admin role, else any approved member); a school
 * with no approved member at all is refused, rather than writing
 * unattributed master rows.
 *
 * The schedule half of the standard setup is the schedule
 * product's own setup:standard command, which takes this
 * command's school_id and school type as its arguments
 * (docs/OPERATIONS.md).
 */
export async function setupSchoolMasters(
  db: Db,
  input: SetupSchoolMastersInput,
): Promise<SetupSchoolMastersResult> {
  const slug = requireSlug(input.slug);

  const seeded = await db.transaction(async (tx) => {
    const rows = await tx.select().from(schools).where(eq(schools.slug, slug)).limit(1);
    const school = rows[0];
    if (!school) {
      throw new SetupError(`slug "${slug}" の学校が見つかりません`);
    }
    // A school with no recorded type (or, defensively, a value
    // outside the enum) is seeded as an elementary school — the
    // same resolution the schedule side applies.
    const parsedType = schoolTypeSchema.safeParse(school.schoolType);
    const schoolType: SchoolType = parsedType.success ? parsedType.data : "elementary";

    const memberRows = await tx
      .select({ personId: memberships.personId, role: productRoles.role })
      .from(memberships)
      .leftJoin(
        productRoles,
        and(eq(productRoles.membershipId, memberships.id), eq(productRoles.product, "schedule")),
      )
      .where(and(eq(memberships.schoolId, school.schoolId), eq(memberships.status, "approved")));
    const actorPersonId = (memberRows.find((row) => row.role === "Admin") ?? memberRows[0])
      ?.personId;
    if (!actorPersonId) {
      throw new SetupError(
        "学校に承認済みのメンバーがいないため、学年・日課を作る担当者を決められません",
      );
    }

    let gradesCreated = 0;
    const gradeRows = await tx
      .select({ id: grades.id })
      .from(grades)
      .where(eq(grades.schoolId, school.schoolId))
      .limit(1);
    if (gradeRows.length === 0) {
      gradesCreated = await insertDefaultGrades(tx, school.schoolId, schoolType, actorPersonId);
    }

    let dayPatternsCreated = 0;
    const patternRows = await tx
      .select({ id: dayPatterns.id })
      .from(dayPatterns)
      .where(eq(dayPatterns.schoolId, school.schoolId))
      .limit(1);
    if (patternRows.length === 0) {
      dayPatternsCreated = await insertDefaultDayPatterns(
        tx,
        school.schoolId,
        schoolType,
        actorPersonId,
      );
    }

    return {
      schoolId: school.schoolId,
      schoolType,
      actorPersonId,
      gradesCreated,
      dayPatternsCreated,
    };
  });

  // The default leave subdivisions, through the subdivision
  // store's own applyDefaults (each create is a master write with
  // its change event, as on screen). Idempotent, like the rest.
  const createdSubdivisions = await createAbsenceSubdivisionStore(db).applyDefaults(
    seeded.schoolId,
    { userId: seeded.actorPersonId, via: "platform" },
  );

  await db.insert(auditLog).values({
    id: randomUUID(),
    schoolId: seeded.schoolId,
    personId: seeded.actorPersonId,
    action: "setup.school_masters",
    target: "school",
    summary: `既存の学校に共通マスタを用意（slug=${slug}、校種=${SCHOOL_TYPE_LABELS[seeded.schoolType]}、学年=${seeded.gradesCreated}件・日課=${seeded.dayPatternsCreated}件・休暇の分類=${createdSubdivisions.length}件を追加）`,
  });

  return {
    schoolId: seeded.schoolId,
    slug,
    schoolType: seeded.schoolType,
    gradesCreated: seeded.gradesCreated,
    dayPatternsCreated: seeded.dayPatternsCreated,
    subdivisionsCreated: createdSubdivisions.length,
  };
}

export interface SetupPlatformAdminInput {
  email: string;
  /** Required when the email does not belong to an existing person. */
  name?: string;
}

export interface SetupPlatformAdminResult {
  personId: string;
  email: string;
  personCreated: boolean;
}

/**
 * Adds a person to platform_admins (the platform operators), in the
 * same shape as setupSchool: the person is found by email or
 * registered with email only, and a person who is already an operator
 * is refused without changing anything.
 */
export async function setupPlatformAdmin(
  db: Db,
  input: SetupPlatformAdminInput,
): Promise<SetupPlatformAdminResult> {
  const email = requireEmail(input.email);

  return db.transaction(async (tx) => {
    const person = await findOrCreatePerson(tx, email, input.name?.trim() || undefined);

    const existing = await tx
      .select()
      .from(platformAdmins)
      .where(eq(platformAdmins.personId, person.personId))
      .limit(1);
    if (existing.length > 0) {
      throw new SetupError(`${email} は既に運営者として登録されています`);
    }

    await tx.insert(platformAdmins).values({ personId: person.personId });

    await tx.insert(auditLog).values({
      id: randomUUID(),
      personId: person.personId,
      action: "setup.platform_admin",
      target: "platform_admin",
      summary: `運営者を追加（${email}）`,
    });

    return { personId: person.personId, email, personCreated: person.created };
  });
}
