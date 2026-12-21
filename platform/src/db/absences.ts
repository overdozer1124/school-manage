import { and, or, asc, eq, gte, lte, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import {
  defaultDayType,
  defaultLeaveSubdivisions,
  leaveSlotsDaySpan,
  leaveSlotsHoursProblem,
  validateLeaveSlotsTime,
  type Absence,
  type AbsenceInput,
  type AbsenceSubdivisionInput,
  type AbsenceSubdivisionRecord,
  type Certainty,
  type ChangeEvent,
  type LeaveSlot,
} from "@school-manage/calendar-types";
import {
  RevisionConflictError,
  RevisionedRowNotFoundError,
  deleteRevisioned,
  saveWithChange,
  updateRevisioned,
  type RevisionedTable,
} from "./changes.js";
import { softDeleteAttachmentsForOwner } from "./attachments.js";
import type { Db } from "./client.js";
import {
  absenceSubdivisions,
  absences,
  dayPatterns,
  dayPatternPeriods,
  dayRecords,
  holidays,
  leaveSlots,
  roles,
  staffMembers,
  type AbsenceRow,
  type AbsenceSubdivisionRow,
  type LeaveSlotRow,
} from "./schema.js";

/**
 * The staff absences and the schools' subdivision definitions
 * (Issue #25, DESIGN-INTEGRATION 2.3 / 8-1-1, DESIGN-AUTH-TENANCY
 * 4.5 / 4.6). Every write goes through the #21 helpers, so the row
 * and its outbox event commit together, and updates are guarded by
 * the revision optimistic lock. Reads are scoped to one school.
 *
 * The certainty decision — whose save may confirm, whose save is
 * always tentative — belongs to the routes, which know the caller's
 * roles; the store receives the certainty to store and keeps the
 * confirmation stamps consistent with it:
 * - tentative: confirmed_by / confirmed_at are cleared;
 * - confirmed, newly: the actor and the moment are stamped;
 * - confirmed, already confirmed: the original stamps stay.
 * The table's absences_confirmation_stamps check is the second line
 * of defence.
 *
 * The subdivision an absence names is private (4.5), so a 409 never
 * carries the full record: absenceConflictLatest picks the fields a
 * client needs to show "someone else changed this", as the events
 * store does.
 */

type Actor = ChangeEvent["actor"];
type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** The absence or subdivision does not exist in this school (404). */
export class AbsenceNotFoundError extends Error {
  constructor(
    readonly entryKind: "absence" | "absence_subdivision",
    id: string,
  ) {
    super(`${entryKind} not found: ${id}`);
    this.name = "AbsenceNotFoundError";
  }
}

/** The write conflicts with the current state (409). The optional
 *  code names which conflict it was, for answers that must tell
 *  two 409s apart (Issue #91: a subdivision delete refused
 *  because an absence still uses it, versus an update refused
 *  because it would move a used subdivision's key). */
export class AbsenceConflictError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "AbsenceConflictError";
  }
}

/**
 * The write points at data that is not in this school (400) — a staff
 * member of another school, or a subdivision key the school has not
 * defined under that kind.
 */
export class AbsenceReferenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AbsenceReferenceError";
  }
}

/**
 * What a 409 answer may carry about the current absence. The
 * subdivision and the texts (purpose, note, location) stay out: the subdivision is
 * private (4.5) and the texts are the owner's own words.
 */
export interface AbsenceConflictLatest {
  id: string;
  revision: number;
  staffId: string;
  fromDate: string;
  toDate: string;
  kind: Absence["kind"];
  certainty: Certainty;
  updatedBy: string;
  updatedVia: Absence["updatedVia"];
}

export function absenceConflictLatest(record: Absence): AbsenceConflictLatest {
  return {
    id: record.id,
    revision: record.revision,
    staffId: record.staffId,
    fromDate: record.fromDate,
    toDate: record.toDate,
    kind: record.kind,
    certainty: record.certainty,
    updatedBy: record.updatedBy,
    updatedVia: record.updatedVia,
  };
}

/** The same filtered summary, built from a raw absences row (the
 *  shape deleteRevisioned re-reads when a delete matches nothing):
 *  the subdivision and the texts stay out of a delete's
 *  409 exactly as they stay out of an update's. */
function absenceConflictLatestFromRow(row: AbsenceRow): AbsenceConflictLatest {
  return absenceConflictLatest(absenceToRecord(row));
}

function pgCode(error: unknown): string | undefined {
  const e = error as { code?: string; cause?: { code?: string } } | null;
  return e?.code ?? e?.cause?.code;
}

function mapAbsenceWriteError(error: unknown, context: "write" | "remove"): never {
  const code = pgCode(error);
  if (code === "23505") {
    throw new AbsenceConflictError("an absence with the same id already exists in this school");
  }
  if (code === "23503") {
    if (context === "remove") {
      throw new AbsenceConflictError("this absence is still referenced by other data");
    }
    throw new AbsenceReferenceError("this absence references data that is not in this school");
  }
  throw error;
}

function mapSubdivisionWriteError(error: unknown, context: "create" | "update" | "remove"): never {
  const code = pgCode(error);
  if (code === "23505") {
    throw new AbsenceConflictError(
      "a subdivision with the same id or the same kind and key already exists in this school",
      "duplicate",
    );
  }
  if (code === "23503") {
    // The composite foreign key from absences guards the key: a
    // delete of a used subdivision and an update that moves a
    // used subdivision's key both land here, and the answer
    // names which one it was (Issue #91) — before, the update
    // fell through to a 500. A create names no key an absence
    // can already use, so its 23503 stays unmapped.
    if (context === "remove") {
      throw new AbsenceConflictError("this subdivision is still used by an absence", "in_use");
    }
    if (context === "update") {
      throw new AbsenceConflictError(
        "this subdivision's key cannot be changed while an absence uses it",
        "key_in_use",
      );
    }
  }
  throw error;
}

interface LooseSource {
  select(): {
    from(table: PgTable): {
      where(cond: ReturnType<typeof and>): Promise<Record<string, unknown>[]>;
    };
  };
  insert(table: PgTable): {
    values(values: Record<string, unknown>): {
      returning(): Promise<Record<string, unknown>[]>;
    };
  };
  delete(table: PgTable): {
    where(cond: ReturnType<typeof and>): Promise<unknown>;
  };
}

function absenceToRecord(row: AbsenceRow): Absence {
  return {
    schoolId: row.schoolId,
    id: row.id,
    revision: row.revision,
    updatedBy: row.updatedBy,
    updatedVia: row.updatedVia,
    staffId: row.staffId,
    fromDate: row.fromDate,
    toDate: row.toDate,
    time: row.time as Absence["time"],
    kind: row.kind as Absence["kind"],
    certainty: row.certainty as Certainty,
    purpose: row.purpose,
    note: row.note,
    location: row.location,
    roleId: row.roleId,
    groupId: row.groupId,
    textColor: row.textColor as Absence["textColor"],
    bold: row.bold,
    badgeId: row.badgeId,
    ...(row.movedFrom ? { movedFrom: row.movedFrom } : {}),
    ...(row.cancelled ? { cancelled: true } : {}),
    createdBy: row.createdBy,
    confirmedBy: row.confirmedBy,
    confirmedAt: row.confirmedAt ? row.confirmedAt.toISOString() : null,
    subdivisionKey: row.subdivisionKey,
  };
}

function subdivisionToRecord(row: AbsenceSubdivisionRow): AbsenceSubdivisionRecord {
  return {
    schoolId: row.schoolId,
    id: row.id,
    revision: row.revision,
    updatedBy: row.updatedBy,
    updatedVia: row.updatedVia,
    code: row.code as AbsenceSubdivisionRecord["code"],
    key: row.key,
    label: row.label,
    sort: row.sort,
    visibleToStaff: row.visibleToStaff,
  };
}

export interface AbsenceStore {
  /** The school's absences overlapping [from, to], by start date. */
  listRange(
    schoolId: string,
    range: { from: string; to: string; includeMoved?: boolean },
  ): Promise<Absence[]>;
  /** The school's absences still waiting for confirmation （確認待ち,
   *  4.6), by start date. */
  listPending(schoolId: string): Promise<Absence[]>;
  /** One absence, or undefined when the school has none by that id. */
  get(schoolId: string, id: string): Promise<Absence | undefined>;
  /** The earliest absence's first day in this school, or null
   *  when the school has none. The schedule's year list takes
   *  its lower bound from the oldest record anywhere (Issue
   *  #252 review), as the events store's earliestDate. */
  earliestDate(schoolId: string): Promise<string | null>;
  /** How many of the school's absences carry this badge (Issue
   *  #251), as the events store's countBadgeUsage. */
  countBadgeUsage(schoolId: string, badgeId: string): Promise<number>;
  /** Takes this badge off every absence of the school that
   *  carries it, returning how many were cleared (Issue #251),
   *  as the events store's clearBadge. */
  clearBadge(schoolId: string, badgeId: string): Promise<number>;
  create(input: AbsenceInput, actor: Actor, certainty: Certainty): Promise<Absence>;
  update(
    input: AbsenceInput & { revision: number },
    actor: Actor,
    certainty: Certainty,
  ): Promise<Absence>;
  /** Marks the absence confirmed, stamping the confirmer (4.6). An
   *  already-confirmed absence is returned as it stands. */
  confirm(schoolId: string, id: string, expectedRevision: number, actor: Actor): Promise<Absence>;
  remove(schoolId: string, id: string, expectedRevision: number, actor: Actor): Promise<void>;
}

export interface AbsenceSubdivisionStore {
  /** The school's subdivision definitions, by kind, then the
   *  school's own sort order, then key (Issue #91). */
  list(schoolId: string): Promise<AbsenceSubdivisionRecord[]>;
  get(schoolId: string, id: string): Promise<AbsenceSubdivisionRecord | undefined>;
  create(input: AbsenceSubdivisionInput, actor: Actor): Promise<AbsenceSubdivisionRecord>;
  update(
    input: AbsenceSubdivisionInput & { revision: number },
    actor: Actor,
  ): Promise<AbsenceSubdivisionRecord>;
  remove(schoolId: string, id: string, expectedRevision: number, actor: Actor): Promise<void>;
  /**
   * Applies the initial leave subdivisions (schedule DESIGN 6.5),
   * insert-missing-only like the schedule presets: definitions the
   * school already has — by kind and key — are left exactly as they
   * are. Returns the definitions this call created.
   */
  applyDefaults(schoolId: string, actor: Actor): Promise<AbsenceSubdivisionRecord[]>;
}

/** The staff member an absence is about must be this school's. */
async function assertStaff(source: LooseSource, schoolId: string, staffId: string): Promise<void> {
  const rows = await source
    .select()
    .from(staffMembers as unknown as PgTable)
    .where(and(eq(staffMembers.schoolId, schoolId), eq(staffMembers.id, staffId)));
  if (rows.length === 0) {
    throw new AbsenceReferenceError(`staff member not in this school: ${staffId}`);
  }
}

/** A named role must be this school's (Issue #204). */
async function assertRole(
  source: LooseSource,
  schoolId: string,
  roleId: string | null | undefined,
): Promise<void> {
  if (roleId === null || roleId === undefined) return;
  const rows = await source
    .select()
    .from(roles as unknown as PgTable)
    .where(and(eq(roles.schoolId, schoolId), eq(roles.id, roleId)));
  if (rows.length === 0) {
    throw new AbsenceReferenceError(`role not in this school: ${roleId}`);
  }
}

/** A named subdivision must be defined by this school under the kind. */
async function assertSubdivision(
  source: LooseSource,
  schoolId: string,
  kind: Absence["kind"],
  subdivisionKey: string | null,
): Promise<void> {
  if (subdivisionKey === null) return;
  const rows = await source
    .select()
    .from(absenceSubdivisions as unknown as PgTable)
    .where(
      and(
        eq(absenceSubdivisions.schoolId, schoolId),
        eq(absenceSubdivisions.code, kind),
        eq(absenceSubdivisions.key, subdivisionKey),
      ),
    );
  if (rows.length === 0) {
    throw new AbsenceReferenceError(
      `subdivision not defined in this school: ${kind}/${subdivisionKey}`,
    );
  }
}

/** Every date in [from, to], ascending. */
function eachDate(from: string, to: string): string[] {
  const dates: string[] = [];
  const cursor = new Date(`${from}T00:00:00Z`);
  const last = new Date(`${to}T00:00:00Z`);
  while (cursor <= last) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

/**
 * The platform's own check of a leave_slots time (Issue #202):
 * the same rules the client offers by (calendar-types
 * validateLeaveSlotsTime), judged here so a write that bypasses
 * the client cannot store a slot the school has not defined, a
 * slot retired out of the choices, a slot the subdivision does
 * not allow, a pair of slots whose times overlap, or a slot that
 * does not fit one of the days the absence spans. A day's type
 * follows the one rule the products share: the recorded type, a
 * closed day for a date on the holiday list, the weekday default
 * otherwise.
 */
async function assertLeaveSlotsTime(source: LooseSource, input: AbsenceInput): Promise<void> {
  if (input.time.kind !== "leave_slots") return;
  if (input.kind !== "leave" || input.subdivisionKey === null) {
    throw new AbsenceReferenceError("a leave_slots time needs a leave with a subdivision");
  }
  const slotRows = (await source
    .select()
    .from(leaveSlots as unknown as PgTable)
    .where(eq(leaveSlots.schoolId, input.schoolId))) as unknown as LeaveSlotRow[];
  const slots: LeaveSlot[] = slotRows.map((r) => ({
    schoolId: r.schoolId,
    id: r.id,
    name: r.name,
    mark: r.mark,
    startsAt: r.startsAt as LeaveSlot["startsAt"],
    endsAt: r.endsAt as LeaveSlot["endsAt"],
    dayTypes: r.dayTypes as LeaveSlot["dayTypes"],
    subdivisionKeys: r.subdivisionKeys,
    sortOrder: r.sortOrder,
    active: r.active,
  }));
  const spans = new Map<string, ReturnType<typeof leaveSlotsDaySpan>>();
  if (input.time.hoursBefore !== null || input.time.hoursAfter !== null) {
    const patterns = (await source
      .select()
      .from(dayPatterns as unknown as PgTable)
      .where(
        eq(dayPatterns.schoolId, input.schoolId),
      )) as unknown as (typeof dayPatterns.$inferSelect)[];
    const periods = (await source
      .select()
      .from(dayPatternPeriods as unknown as PgTable)
      .where(
        eq(dayPatternPeriods.schoolId, input.schoolId),
      )) as unknown as (typeof dayPatternPeriods.$inferSelect)[];
    // Match the master list and dayPeriodBands fallback on days without a schedule.
    for (const pattern of patterns.sort(
      (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name),
    )) {
      spans.set(
        pattern.id,
        leaveSlotsDaySpan(periods.filter((p) => p.dayPatternId === pattern.id)),
      );
    }
  }
  const dayRows = (await source
    .select()
    .from(dayRecords as unknown as PgTable)
    .where(
      and(
        eq(dayRecords.schoolId, input.schoolId),
        gte(dayRecords.date, input.fromDate),
        lte(dayRecords.date, input.toDate),
      ),
    )) as unknown as { date: string; dayType: string; dayScheduleId: string | null }[];
  const holidayRows = (await source
    .select()
    .from(holidays as unknown as PgTable)
    .where(
      and(
        eq(holidays.schoolId, input.schoolId),
        gte(holidays.date, input.fromDate),
        lte(holidays.date, input.toDate),
      ),
    )) as unknown as { date: string }[];
  const recorded = new Map(dayRows.map((r) => [r.date, r]));
  const onHolidayList = new Set(holidayRows.map((r) => r.date));
  for (const date of eachDate(input.fromDate, input.toDate)) {
    const dayType =
      recorded.get(date)?.dayType ??
      (onHolidayList.has(date) ? "closed_day" : defaultDayType(date));
    const problems = validateLeaveSlotsTime(input.time, slots, {
      dayType: dayType as LeaveSlot["dayTypes"][number],
      subdivisionKey: input.subdivisionKey,
    });
    const scheduled = recorded.get(date)?.dayScheduleId;
    const patternId = scheduled && spans.has(scheduled) ? scheduled : spans.keys().next().value;
    const problem = leaveSlotsHoursProblem(
      input.time,
      slots,
      patternId ? (spans.get(patternId) ?? null) : null,
    );
    if (problem) problems.push(problem);
    if (problems.length > 0) {
      throw new AbsenceReferenceError(
        `leave_slots does not hold on ${date}: ${problems
          .map((p) => (p.slotId ? `${p.code} (${p.slotId})` : p.code))
          .join("; ")}`,
      );
    }
  }
}

export function createAbsenceStore(db: Db): AbsenceStore {
  async function loadRecord(
    source: Db | Transaction,
    schoolId: string,
    id: string,
  ): Promise<Absence | undefined> {
    const rows = (await (source as unknown as LooseSource)
      .select()
      .from(absences as unknown as PgTable)
      .where(and(eq(absences.schoolId, schoolId), eq(absences.id, id)))) as unknown as
      AbsenceRow[] | [];
    return rows[0] ? absenceToRecord(rows[0]) : undefined;
  }

  return {
    async listRange(schoolId, range) {
      const rows = await db
        .select()
        .from(absences)
        .where(
          and(
            eq(absences.schoolId, schoolId),
            or(
              and(lte(absences.fromDate, range.to), gte(absences.toDate, range.from)),
              range.includeMoved
                ? and(gte(absences.movedFrom, range.from), lte(absences.movedFrom, range.to))
                : undefined,
            ),
          ),
        )
        .orderBy(asc(absences.fromDate), asc(absences.staffId), asc(absences.id));
      return rows.map(absenceToRecord);
    },

    async listPending(schoolId) {
      const rows = await db
        .select()
        .from(absences)
        .where(and(eq(absences.schoolId, schoolId), eq(absences.certainty, "tentative")))
        .orderBy(asc(absences.fromDate), asc(absences.staffId), asc(absences.id));
      return rows.map(absenceToRecord);
    },

    async get(schoolId, id) {
      return loadRecord(db, schoolId, id);
    },

    async earliestDate(schoolId) {
      const rows = await db
        .select({ earliest: sql<string | null>`min(${absences.fromDate})` })
        .from(absences)
        .where(eq(absences.schoolId, schoolId));
      return rows[0]?.earliest ?? null;
    },

    async countBadgeUsage(schoolId, badgeId) {
      const rows = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(absences)
        .where(and(eq(absences.schoolId, schoolId), eq(absences.badgeId, badgeId)));
      return rows[0]?.count ?? 0;
    },

    async clearBadge(schoolId, badgeId) {
      const rows = await db
        .update(absences)
        .set({ badgeId: null })
        .where(and(eq(absences.schoolId, schoolId), eq(absences.badgeId, badgeId)))
        .returning({ id: absences.id });
      return rows.length;
    },

    async create(input, actor, certainty) {
      try {
        return await saveWithChange(
          db,
          {
            schoolId: input.schoolId,
            kind: "absence",
            entityId: input.id,
            revision: 1,
            op: "upsert",
            actor,
          },
          async (tx) => {
            const source = tx as unknown as LooseSource;
            await assertStaff(source, input.schoolId, input.staffId);
            await assertSubdivision(source, input.schoolId, input.kind, input.subdivisionKey);
            await assertRole(source, input.schoolId, input.roleId);
            await assertLeaveSlotsTime(source, input);
            const confirmed = certainty === "confirmed";
            const inserted = await source
              .insert(absences as unknown as PgTable)
              .values({
                schoolId: input.schoolId,
                id: input.id,
                staffId: input.staffId,
                fromDate: input.fromDate,
                toDate: input.toDate,
                time: input.time,
                kind: input.kind,
                subdivisionKey: input.subdivisionKey,
                purpose: input.purpose,
                note: input.note,
                location: input.location,
                roleId: input.roleId ?? null,
                groupId: input.groupId ?? null,
                // A create that does not send the style reads as
                // plain (Issue #250, the purpose arrangement).
                textColor: input.textColor ?? null,
                bold: input.bold ?? false,
                movedFrom: input.movedFrom ?? null,
                cancelled: input.kind === "business_trip" && input.cancelled === true,
                // A create that does not send a badge reads as
                // no badge (Issue #251, the same arrangement).
                badgeId: input.badgeId ?? null,
                certainty,
                createdBy: actor.userId,
                confirmedBy: confirmed ? actor.userId : null,
                confirmedAt: confirmed ? new Date() : null,
                revision: 1,
                updatedBy: actor.userId,
                updatedVia: actor.via,
              })
              .returning();
            return absenceToRecord(inserted[0] as unknown as AbsenceRow);
          },
        );
      } catch (error) {
        if (error instanceof AbsenceReferenceError) throw error;
        mapAbsenceWriteError(error, "write");
      }
    },

    async update(input, actor, certainty) {
      try {
        return await saveWithChange(
          db,
          (updated: Absence) => ({
            schoolId: input.schoolId,
            kind: "absence" as const,
            entityId: input.id,
            revision: updated.revision,
            op: "upsert" as const,
            actor,
          }),
          async (tx) => {
            const existing = await loadRecord(tx, input.schoolId, input.id);
            if (!existing) throw new AbsenceNotFoundError("absence", input.id);
            const source = tx as unknown as LooseSource;
            await assertStaff(source, input.schoolId, input.staffId);
            await assertSubdivision(source, input.schoolId, input.kind, input.subdivisionKey);
            await assertRole(source, input.schoolId, input.roleId);
            await assertLeaveSlotsTime(source, input);
            // The confirmation stamps follow the stored certainty:
            // tentative clears them, staying confirmed keeps the
            // original confirmer, becoming confirmed stamps the actor.
            // The record carries the kept stamp as an ISO string, so
            // it goes back into a Date for the timestamp column.
            const stamps =
              certainty === "tentative"
                ? { confirmedBy: null, confirmedAt: null }
                : existing.certainty === "confirmed"
                  ? {
                      confirmedBy: existing.confirmedBy,
                      confirmedAt: existing.confirmedAt ? new Date(existing.confirmedAt) : null,
                    }
                  : { confirmedBy: actor.userId, confirmedAt: new Date() };
            try {
              const updated = (await updateRevisioned(tx, absences as unknown as RevisionedTable, {
                schoolId: input.schoolId,
                id: input.id,
                expectedRevision: input.revision,
                actor,
                set: {
                  staffId: input.staffId,
                  fromDate: input.fromDate,
                  toDate: input.toDate,
                  time: input.time,
                  kind: input.kind,
                  subdivisionKey: input.subdivisionKey,
                  purpose: input.purpose,
                  note: input.note,
                  location: input.location,
                  // An omitted roleId / groupId keeps the stored
                  // value (Issue #204, the purpose arrangement of
                  // Issue #200); an explicit null clears it.
                  roleId: input.roleId === undefined ? existing.roleId : input.roleId,
                  groupId: input.groupId === undefined ? existing.groupId : input.groupId,
                  // The style takes the same arrangement (Issue
                  // #250): an omitted colour / bold flag keeps
                  // the stored one; an explicit null / false
                  // still clears it.
                  textColor: input.textColor === undefined ? existing.textColor : input.textColor,
                  movedFrom:
                    input.kind === "business_trip"
                      ? input.movedFrom === undefined
                        ? existing.movedFrom
                        : input.movedFrom
                      : null,
                  cancelled:
                    input.kind === "business_trip" && (input.cancelled ?? existing.cancelled),
                  bold: input.bold === undefined ? existing.bold : input.bold,
                  // The badge takes the same arrangement (Issue
                  // #251): an omitted badge keeps the stored one;
                  // an explicit null clears it.
                  badgeId: input.badgeId === undefined ? existing.badgeId : input.badgeId,
                  certainty,
                  ...stamps,
                } as never,
              })) as unknown as AbsenceRow;
              return absenceToRecord(updated);
            } catch (error) {
              if (error instanceof RevisionConflictError) {
                throw new RevisionConflictError(absenceConflictLatest(existing));
              }
              throw error;
            }
          },
        );
      } catch (error) {
        if (
          error instanceof AbsenceNotFoundError ||
          error instanceof AbsenceReferenceError ||
          error instanceof RevisionConflictError
        ) {
          throw error;
        }
        mapAbsenceWriteError(error, "write");
      }
    },

    async confirm(schoolId, id, expectedRevision, actor) {
      const existing = await loadRecord(db, schoolId, id);
      if (!existing) throw new AbsenceNotFoundError("absence", id);
      if (existing.revision !== expectedRevision) {
        throw new RevisionConflictError(absenceConflictLatest(existing));
      }
      if (existing.certainty === "confirmed") return existing;
      try {
        return await saveWithChange(
          db,
          (updated: Absence) => ({
            schoolId,
            kind: "absence" as const,
            entityId: id,
            revision: updated.revision,
            op: "upsert" as const,
            actor,
          }),
          async (tx) => {
            const current = await loadRecord(tx, schoolId, id);
            if (!current) throw new AbsenceNotFoundError("absence", id);
            try {
              const updated = (await updateRevisioned(tx, absences as unknown as RevisionedTable, {
                schoolId,
                id,
                expectedRevision,
                actor,
                set: {
                  certainty: "confirmed",
                  confirmedBy: actor.userId,
                  confirmedAt: new Date(),
                } as never,
              })) as unknown as AbsenceRow;
              return absenceToRecord(updated);
            } catch (error) {
              if (error instanceof RevisionConflictError) {
                throw new RevisionConflictError(absenceConflictLatest(current));
              }
              throw error;
            }
          },
        );
      } catch (error) {
        if (error instanceof AbsenceNotFoundError || error instanceof RevisionConflictError) {
          throw error;
        }
        mapAbsenceWriteError(error, "write");
      }
    },

    async remove(schoolId, id, expectedRevision, actor) {
      try {
        await saveWithChange(
          db,
          {
            schoolId,
            kind: "absence",
            entityId: id,
            revision: expectedRevision + 1,
            op: "delete",
            actor,
          },
          async (tx) => {
            // The delete carries the revision (deleteRevisioned,
            // Issues #59 / #72): an update committed in between is
            // never deleted along with the stale row. The 409 body
            // stays filtered through absenceConflictLatest, also for
            // the row deleteRevisioned re-reads.
            try {
              await deleteRevisioned(tx, absences as unknown as RevisionedTable, {
                schoolId,
                id,
                expectedRevision,
                formatLatest: (row) => absenceConflictLatestFromRow(row as unknown as AbsenceRow),
              });
            } catch (error) {
              if (error instanceof RevisionedRowNotFoundError) {
                throw new AbsenceNotFoundError("absence", id);
              }
              throw error;
            }
            // The absence's attachments go with it (Issue #253
            // 論点2): soft-deleted in this transaction, so the undo
            // that re-creates the absence can restore them by id.
            await softDeleteAttachmentsForOwner(tx, schoolId, "absence", id);
          },
        );
      } catch (error) {
        if (error instanceof AbsenceNotFoundError || error instanceof RevisionConflictError) {
          throw error;
        }
        mapAbsenceWriteError(error, "remove");
      }
    },
  };
}

/**
 * The sort values apply-defaults stamps on the shipped leave
 * subdivisions (Issue #91), in steps of ten: the order a school
 * office reads them in — 年休 first as the everyday leave, then
 * the special leaves （特休・夏特）, 病休 and 看護， then 振休
 * (taken against work already done) and 職専免 (an exemption
 * rather than a leave), and その他 last, instead of the key's
 * alphabetical order that put その他 in the middle. Rows a
 * school already has keep their stored sort: apply-defaults is
 * insert-missing-only, so a school that reordered its list is
 * never renumbered by reapplying the defaults.
 */
const defaultSubdivisionSorts: ReadonlyMap<string, number> = new Map(
  [
    "annual",
    "special",
    "summer_special",
    "sick",
    "nursing",
    "compensatory",
    "duty_exempt",
    "other",
  ].map((key, index) => [key, (index + 1) * 10] as const),
);

export function createAbsenceSubdivisionStore(db: Db): AbsenceSubdivisionStore {
  async function loadRecord(
    source: Db | Transaction,
    schoolId: string,
    id: string,
  ): Promise<AbsenceSubdivisionRecord | undefined> {
    const rows = (await (source as unknown as LooseSource)
      .select()
      .from(absenceSubdivisions as unknown as PgTable)
      .where(
        and(eq(absenceSubdivisions.schoolId, schoolId), eq(absenceSubdivisions.id, id)),
      )) as unknown as AbsenceSubdivisionRow[] | [];
    return rows[0] ? subdivisionToRecord(rows[0]) : undefined;
  }

  const store: AbsenceSubdivisionStore = {
    async list(schoolId) {
      const rows = await db
        .select()
        .from(absenceSubdivisions)
        .where(eq(absenceSubdivisions.schoolId, schoolId))
        .orderBy(
          asc(absenceSubdivisions.code),
          asc(absenceSubdivisions.sort),
          asc(absenceSubdivisions.key),
        );
      return rows.map(subdivisionToRecord);
    },

    async get(schoolId, id) {
      return loadRecord(db, schoolId, id);
    },

    async create(input, actor) {
      try {
        return await saveWithChange(
          db,
          {
            schoolId: input.schoolId,
            kind: "absence_subdivision",
            entityId: input.id,
            revision: 1,
            op: "upsert",
            actor,
          },
          async (tx) => {
            // A create that names no sort goes after its kind's
            // current entries (Issue #91), one step of ten past
            // the last one, like the values apply-defaults and
            // the migration's backfill write.
            let sort = input.sort;
            if (sort === undefined) {
              const siblings = (await (tx as unknown as LooseSource)
                .select()
                .from(absenceSubdivisions as unknown as PgTable)
                .where(
                  and(
                    eq(absenceSubdivisions.schoolId, input.schoolId),
                    eq(absenceSubdivisions.code, input.code),
                  ),
                )) as unknown as AbsenceSubdivisionRow[];
              sort = siblings.reduce((max, row) => Math.max(max, row.sort), 0) + 10;
            }
            const inserted = await (tx as unknown as LooseSource)
              .insert(absenceSubdivisions as unknown as PgTable)
              .values({
                schoolId: input.schoolId,
                id: input.id,
                code: input.code,
                key: input.key,
                label: input.label,
                sort,
                // A create that names no visibility stores the
                // default: hidden (Issue #203).
                visibleToStaff: input.visibleToStaff ?? false,
                revision: 1,
                updatedBy: actor.userId,
                updatedVia: actor.via,
              })
              .returning();
            return subdivisionToRecord(inserted[0] as unknown as AbsenceSubdivisionRow);
          },
        );
      } catch (error) {
        mapSubdivisionWriteError(error, "create");
      }
    },

    async update(input, actor) {
      try {
        return await saveWithChange(
          db,
          (updated: AbsenceSubdivisionRecord) => ({
            schoolId: input.schoolId,
            kind: "absence_subdivision" as const,
            entityId: input.id,
            revision: updated.revision,
            op: "upsert" as const,
            actor,
          }),
          async (tx) => {
            const existing = await loadRecord(tx, input.schoolId, input.id);
            if (!existing) throw new AbsenceNotFoundError("absence_subdivision", input.id);
            try {
              const updated = (await updateRevisioned(
                tx,
                absenceSubdivisions as unknown as RevisionedTable,
                {
                  schoolId: input.schoolId,
                  id: input.id,
                  expectedRevision: input.revision,
                  actor,
                  set: {
                    code: input.code,
                    key: input.key,
                    label: input.label,
                    // An update that names no sort keeps the
                    // stored order (Issue #91).
                    sort: input.sort ?? existing.sort,
                    // An update that names no visibility keeps
                    // the stored setting (Issue #203): a rename
                    // or a reorder never flips it by accident.
                    visibleToStaff: input.visibleToStaff ?? existing.visibleToStaff,
                  } as never,
                },
              )) as unknown as AbsenceSubdivisionRow;
              return subdivisionToRecord(updated);
            } catch (error) {
              if (error instanceof RevisionConflictError) {
                throw new RevisionConflictError(existing);
              }
              throw error;
            }
          },
        );
      } catch (error) {
        if (error instanceof AbsenceNotFoundError || error instanceof RevisionConflictError) {
          throw error;
        }
        mapSubdivisionWriteError(error, "update");
      }
    },

    async remove(schoolId, id, expectedRevision, actor) {
      try {
        await saveWithChange(
          db,
          {
            schoolId,
            kind: "absence_subdivision",
            entityId: id,
            revision: expectedRevision + 1,
            op: "delete",
            actor,
          },
          async (tx) => {
            // The delete carries the revision (deleteRevisioned,
            // Issues #59 / #72), as for the absences above.
            // Subdivisions carry no private fields, so the 409
            // carries the full record. A subdivision an absence
            // still names is refused by the foreign key (23503),
            // mapped below exactly as before — no rows are removed
            // ahead of the delete.
            try {
              await deleteRevisioned(tx, absenceSubdivisions as unknown as RevisionedTable, {
                schoolId,
                id,
                expectedRevision,
                formatLatest: (row) => subdivisionToRecord(row as unknown as AbsenceSubdivisionRow),
              });
            } catch (error) {
              if (error instanceof RevisionedRowNotFoundError) {
                throw new AbsenceNotFoundError("absence_subdivision", id);
              }
              throw error;
            }
          },
        );
      } catch (error) {
        if (error instanceof AbsenceNotFoundError || error instanceof RevisionConflictError) {
          throw error;
        }
        mapSubdivisionWriteError(error, "remove");
      }
    },

    async applyDefaults(schoolId, actor) {
      const existing = await store.list(schoolId);
      const have = new Set(existing.map((row) => `${row.code}/${row.key}`));
      const created: AbsenceSubdivisionRecord[] = [];
      for (const def of defaultLeaveSubdivisions) {
        if (have.has(`${def.code}/${def.key}`)) continue;
        created.push(
          await store.create(
            {
              schoolId,
              id: `default-${def.code}-${def.key}`,
              code: def.code,
              key: def.key,
              label: def.label,
              sort: defaultSubdivisionSorts.get(def.key),
            },
            actor,
          ),
        );
      }
      return created;
    },
  };
  return store;
}
