import { randomUUID } from "node:crypto";
import {
  defaultGradesFor,
  defaultDayPatternsFor,
  defaultLeaveSubdivisions,
  schoolTypeSchema,
} from "@school-manage/calendar-types";
import type { SchoolType } from "@school-manage/calendar-types";
import postgres from "postgres";
import type { Sql } from "postgres";
import { applyStandardSetup, type StandardSetupSummary } from "./standardSetup.js";
import { createDb, type Db } from "./client.js";
import { resolvedSchoolType } from "../definitions/standardSetup.js";

/**
 * The operator command's data work (Issue #159): the platform
 * half of `setup:standard` writes the shared masters (grades,
 * day patterns, absence subdivisions) straight into the platform
 * database — the command has no user's cookie, so it cannot go
 * through the platform API — under the platform's own discipline
 * (rows and outbox change events in one transaction, serialized
 * by the outbox advisory lock), with the schedule product named
 * as the actor channel. It lives in the db layer, where raw
 * database access is allowed; src/setup/setupStandard.ts is the
 * thin command-line wrapper.
 */

/** The platform's outbox advisory lock (platform/src/db/changes.ts). */
const PLATFORM_OUTBOX_LOCK = 727001;

export class SetupStandardError extends Error {}

export interface SetupStandardResult {
  schoolId: string;
  schoolType: SchoolType;
  mastersCreated: { grades: number; dayPatterns: number };
  subdivisionsCreated: number;
  summary: StandardSetupSummary;
}

/** A postgres client for the platform database (CLI use). */
export function createPlatformSql(databaseUrl: string): Sql {
  return postgres(databaseUrl, { max: 1 });
}

/** The schedule database handle (CLI use), with its close. */
export function createScheduleDb(): { db: Db; close: () => Promise<void> } {
  const { db, queryClient } = createDb();
  return { db, close: () => queryClient.end() };
}

interface PlatformSchoolRow {
  school_id: string;
  school_type: string | null;
}

/** The stored type, read defensively: anything outside the
 *  enum (including null) means "not chosen" and resolves to
 *  the elementary set downstream. */
function schoolTypeOf(school: PlatformSchoolRow): SchoolType | null {
  const parsed = schoolTypeSchema.safeParse(school.school_type);
  return parsed.success ? parsed.data : null;
}

async function applyPlatformMasters(
  platformSql: Sql,
  school: PlatformSchoolRow,
): Promise<{ grades: number; dayPatterns: number; subdivisions: number }> {
  const schoolId = school.school_id;
  const type = resolvedSchoolType(schoolTypeOf(school));
  return platformSql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${PLATFORM_OUTBOX_LOCK})`;
    // The actor is the school's schedule administrator (the
    // person the standard setup is applied for); fall back to
    // any approved member. No member at all: refuse rather than
    // write unattributed master rows.
    const actors = await tx<{ person_id: string }[]>`
      select m.person_id from memberships m
      left join product_roles r on r.membership_id = m.id and r.product = 'schedule'
      where m.school_id = ${schoolId} and m.status = 'approved'
      order by (r.role = 'Admin') desc nulls last, m.person_id
      limit 1`;
    const actor = actors[0]?.person_id;
    if (!actor) {
      throw new SetupStandardError(
        "学校に承認済みのメンバーがいないため、学年・日課を作る担当者を決められません",
      );
    }
    const outbox = async (kind: string, entityId: string) => {
      await tx`
        insert into outbox (school_id, kind, entity_id, revision, op, actor_user_id, actor_via)
        values (${schoolId}, ${kind}, ${entityId}, 1, 'upsert', ${actor}, 'schedule')`;
    };

    let grades = 0;
    const existingGrades = await tx`select id from grades where school_id = ${schoolId} limit 1`;
    if (existingGrades.length === 0) {
      for (const grade of defaultGradesFor(type)) {
        const id = randomUUID();
        await tx`
          insert into grades (school_id, id, name, sort_order, stage, revision, updated_by, updated_via)
          values (${schoolId}, ${id}, ${grade.name}, ${grade.sortOrder}, ${grade.stage}, 1, ${actor}, 'schedule')`;
        await outbox("grade", id);
        grades += 1;
      }
    }

    let dayPatterns = 0;
    const existingPatterns =
      await tx`select id from day_patterns where school_id = ${schoolId} limit 1`;
    if (existingPatterns.length === 0) {
      for (const pattern of defaultDayPatternsFor(type)) {
        const id = randomUUID();
        await tx`
          insert into day_patterns (school_id, id, kind, code, name, revision, updated_by, updated_via)
          values (${schoolId}, ${id}, ${pattern.kind}, ${pattern.code}, ${pattern.name}, 1, ${actor}, 'schedule')`;
        for (const period of pattern.periods) {
          await tx`
            insert into day_pattern_periods (school_id, id, day_pattern_id, period, label, starts_at, ends_at)
            values (${schoolId}, ${randomUUID()}, ${id}, ${period.period}, ${period.label}, ${period.startsAt}, ${period.endsAt})`;
        }
        await outbox("day_pattern", id);
        dayPatterns += 1;
      }
    }

    let subdivisions = 0;
    const existingSubs = await tx<{ key: string }[]>`
      select key from absence_subdivisions where school_id = ${schoolId} and code = 'leave'`;
    const have = new Set(existingSubs.map((row) => row.key));
    let sort = 0;
    for (const sub of defaultLeaveSubdivisions) {
      sort += 10;
      if (have.has(sub.key)) continue;
      const id = `default-${sub.code}-${sub.key}`;
      await tx`
        insert into absence_subdivisions (school_id, id, code, key, label, sort, revision, updated_by, updated_via)
        values (${schoolId}, ${id}, ${sub.code}, ${sub.key}, ${sub.label}, ${sort}, 1, ${actor}, 'schedule')
        on conflict do nothing`;
      await outbox("absence_subdivision", id);
      subdivisions += 1;
    }
    return { grades, dayPatterns, subdivisions };
  });
}

/**
 * Apply the standard setup to the school named by `slug`: the
 * platform masters first (its own transaction), then the
 * schedule-side definitions (one transaction). Safe to run
 * twice — the second run inserts nothing.
 */
export async function runSetupStandard(
  scheduleDb: Db,
  platformSql: Sql,
  slug: string,
): Promise<SetupStandardResult> {
  const rows = await platformSql<PlatformSchoolRow[]>`
    select school_id, school_type from schools where slug = ${slug} limit 1`;
  const school = rows[0];
  if (!school) {
    throw new SetupStandardError(`slug が ${slug} の学校が共通基盤に見つかりません`);
  }
  const type = resolvedSchoolType(schoolTypeOf(school));
  const masters = await applyPlatformMasters(platformSql, school);
  const summary = await applyStandardSetup(scheduleDb, school.school_id, schoolTypeOf(school), {
    entry: "command",
    actorPersonId: null,
  });
  if (!summary) {
    // The command path never passes onlyIfEmpty, so a null
    // summary cannot occur; keep the type honest anyway.
    throw new SetupStandardError("標準構成の適用に失敗しました");
  }
  return {
    schoolId: school.school_id,
    schoolType: type,
    mastersCreated: { grades: masters.grades, dayPatterns: masters.dayPatterns },
    subdivisionsCreated: masters.subdivisions,
    summary,
  };
}
