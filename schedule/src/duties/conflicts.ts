import {
  addDays,
  datesInRange,
  deriveDutyConflicts,
  dutyAppliesOn,
  resolveDayFacts,
  weekStartOf,
  type DutyApplicablePeriod,
  type DutyAssignmentFact,
  type DutyConflict,
  type DutyDayFacts,
  type DutyExpectedCell,
  type DutyOrigin,
  type Weekday,
} from "@school-manage/calendar-types";
import * as store from "../db/duties.js";
import * as changeStore from "../db/dutyChanges.js";
import type { DutyAssignmentRow } from "../db/schema.js";
import { tenantDb } from "../db/tenant.js";
import { expandLeaveSlotsAbsences } from "./leaveSlotsExpansion.js";
import type { DutyPlatformSource } from "./platformSource.js";
import type { DutyWarning } from "./types.js";

/** The database handle type, taken from tenantDb so this module
 *  never imports the raw client (kept behind src/db by lint). */
type Db = Parameters<typeof tenantDb>[0];

/**
 * Facts for every date a plan touches: one platform read. The
 * day type follows the table screen's rule (Issue #215): the
 * recorded type, else the holiday list as a closed day, else
 * the weekday default — the duty side reads the holiday list
 * too, as the table does. A definition whose answer the
 * calendar cannot change (all_year / custom_range with no
 * periods: their period days are judged by the day type) makes
 * no platform read at all.
 */
export async function factsFor(
  platform: DutyPlatformSource | undefined,
  schoolId: string,
  definition: store.DutyDefinitionWithRule,
  range: { from: string; to: string },
): Promise<(date: string) => DutyDayFacts> {
  if (
    (definition.applicablePeriod === "all_year" ||
      definition.applicablePeriod === "custom_range") &&
    definition.periods.length === 0
  ) {
    // The calendar cannot change the answer, so no platform
    // read is needed (or made).
    return (date) => resolveDayFacts(date, undefined, []);
  }
  if (!platform) {
    throw new Error(
      `applicable period "${definition.applicablePeriod}" needs the platform calendar, which is not configured`,
    );
  }
  const [days, holidays, terms] = await Promise.all([
    platform.listCalendarDays(schoolId, range),
    platform.listHolidays(schoolId, range),
    definition.applicablePeriod === "term" ? platform.listTerms(schoolId) : Promise.resolve([]),
  ]);
  const recorded = new Map(days.map((d) => [d.date, d.dayType]));
  const holidayDates = new Set(holidays.map((h) => h.date));
  return (date) => resolveDayFacts(date, recorded.get(date), terms, holidayDates.has(date));
}

/** A stored assignment as conflict derivation / candidate ranking
 *  reads it (the origin string the database holds is the shared
 *  enum by check constraint). */
export function toAssignmentFact(row: DutyAssignmentRow): DutyAssignmentFact {
  return {
    id: row.id,
    dutyDefinitionId: row.dutyDefinitionId,
    date: row.date,
    slot: row.slot,
    personId: row.personId,
    origin: row.origin as DutyOrigin,
  };
}

/**
 * The duty conflicts of one range, derived in this one place
 * (Issue #69): the definitions, assignments, absences, waivers
 * and the school's counted absence kinds are read, the cells the
 * definitions are in force on are assembled, and
 * deriveDutyConflicts does the rest. getDutyConflicts (Issue #31)
 * and getRange (Issue #33) both call this, so the same range
 * yields the same conflicts through either read. Without a
 * platform source there is nothing honest to derive from, so
 * this refuses — it never silently returns an empty list.
 */
export async function deriveDutyConflictsForRange(
  db: Db,
  platform: DutyPlatformSource | undefined,
  schoolId: string,
  range: { from: string; to: string },
): Promise<DutyConflict[]> {
  if (!platform) {
    throw new Error("conflict derivation needs the platform source, which is not configured");
  }
  const [definitions, assignments, rawAbsences, waivers, absenceKinds] = await Promise.all([
    store.getDutyDefinitions(db, schoolId),
    // A week assignment opening before the range still covers
    // its first days, so the read window opens a week early;
    // derivation expands it and keeps only in-range days.
    store.getAssignments(db, schoolId, { from: addDays(range.from, -7), to: range.to }),
    platform.listAbsences(schoolId, range),
    changeStore.listWaivers(db, schoolId),
    changeStore.getConflictAbsenceKinds(db, schoolId),
  ]);
  // A leave taken by slots (Issue #202) derives from the
  // clock ranges its slots and added hours cover.
  const absences = await expandLeaveSlotsAbsences(platform, schoolId, rawAbsences, range);
  const expectedCells: DutyExpectedCell[] = [];
  for (const definition of definitions) {
    // A stopped duty (Issue #86) is not in force: it demands no
    // holders, so it contributes no expected cells and never
    // raises an "unassigned" conflict. Its standing assignments
    // still take part in the absence / double derivation inside
    // deriveDutyConflicts, which reads the assignment rows
    // themselves — those conflicts are facts about records that
    // remain on display, and the waiver flow stays open for them.
    if (!definition.isActive) continue;
    const factsOf = await factsFor(platform, schoolId, definition, range);
    const periodLike = {
      applicablePeriod: definition.applicablePeriod as DutyApplicablePeriod,
      startsOn: definition.applicableStartsOn,
      endsOn: definition.applicableEndsOn,
    };
    const applies = (date: string): boolean => dutyAppliesOn(periodLike, date, factsOf(date));
    if (definition.granularity === "day" || definition.granularity === "am_pm") {
      // The cells a date expects follow the shared per-date
      // rule (Issue #215): the applicable period, the duty
      // periods' own days, and the granularity in force on the
      // date — the same cells a rotation would fill.
      for (const date of datesInRange(range.from, range.to)) {
        for (const slot of store.dutyCellsForDate(definition, date, factsOf(date))) {
          expectedCells.push({ dutyDefinitionId: definition.id, date, slot });
        }
      }
    } else if (definition.granularity === "week") {
      const weekStart = (definition.rotation?.changeWeekdays?.[0] as Weekday | undefined) ?? "mon";
      for (
        let date = weekStartOf(range.from, weekStart);
        date <= range.to;
        date = addDays(date, 7)
      ) {
        if (applies(date)) {
          expectedCells.push({ dutyDefinitionId: definition.id, date, slot: "week" });
        }
      }
    }
    // Period duties name their slots through the day pattern,
    // which this layer does not read (the same reason a period
    // rotation takes its slots as input, Issue #30): their
    // unassigned cells are not derived here.
  }
  return deriveDutyConflicts({
    from: range.from,
    to: range.to,
    assignments: assignments.map(toAssignmentFact),
    absences,
    waivers,
    absenceKinds,
    expectedCells,
    dutyNames: Object.fromEntries(definitions.map((d) => [d.id, d.name])),
  });
}

/**
 * The duty warnings of one range (Issue #215, 論点3・論点5),
 * derived beside the conflicts: standing manual / swap rows the
 * calendar has left on days the duty no longer runs, automatic
 * rows that landed within a day of the same person's manual
 * row, and duty periods whose days the school has not recorded
 * as a long vacation. Like the conflicts, they are recomputed
 * from the records of the moment and never stored; unlike the
 * conflicts they are this screen's own observations, so they
 * travel as their own list rather than as conflict kinds.
 */
export async function deriveDutyWarningsForRange(
  db: Db,
  platform: DutyPlatformSource | undefined,
  schoolId: string,
  range: { from: string; to: string },
): Promise<DutyWarning[]> {
  if (!platform) {
    throw new Error("duty warnings need the platform source, which is not configured");
  }
  const [definitions, assignments] = await Promise.all([
    store.getDutyDefinitions(db, schoolId),
    // A day either side: the near-duplicate warning looks at
    // the manual rows neighbouring an automatic one.
    store.getAssignments(db, schoolId, {
      from: addDays(range.from, -1),
      to: addDays(range.to, 1),
    }),
  ]);
  const warnings: DutyWarning[] = [];
  for (const definition of definitions) {
    if (!definition.isActive) continue;
    const factsOf = await factsFor(platform, schoolId, definition, range);
    const rows = assignments.filter((a) => a.dutyDefinitionId === definition.id);
    const inRange = (date: string): boolean => range.from <= date && date <= range.to;
    if (definition.granularity === "day" || definition.granularity === "am_pm") {
      for (const row of rows) {
        if (!inRange(row.date) || row.personId === null) continue;
        if (row.origin !== "auto") {
          // A manual / swap row naming a holder on a day the
          // duty is not in force: the day became a day off
          // after the row was placed. The row stays — the
          // warning is the school's cue to look at it.
          if (store.dutyCellsForDate(definition, row.date, factsOf(row.date)).length === 0) {
            warnings.push({
              kind: "manual_on_day_off",
              dutyDefinitionId: definition.id,
              dutyName: definition.name,
              date: row.date,
              personId: row.personId,
              periodName: null,
              dayCount: 1,
            });
          }
          continue;
        }
        // An automatic row whose person also holds a manual /
        // swap row within a day: the rebuild kept the manual
        // row (as it must) and the cycle landed on the same
        // person right beside it.
        const near = rows.some(
          (other) =>
            other.origin !== "auto" &&
            other.personId === row.personId &&
            (other.date === addDays(row.date, -1) ||
              other.date === row.date ||
              other.date === addDays(row.date, 1)),
        );
        if (near) {
          warnings.push({
            kind: "manual_near_duplicate",
            dutyDefinitionId: definition.id,
            dutyName: definition.name,
            date: row.date,
            personId: row.personId,
            periodName: null,
            dayCount: 1,
          });
        }
      }
    }
    for (const period of definition.periods) {
      const from = period.startsOn < range.from ? range.from : period.startsOn;
      const to = period.endsOn > range.to ? range.to : period.endsOn;
      if (from > to) continue;
      const mismatched = datesInRange(from, to).filter((date) => {
        const dayType = factsOf(date).dayType;
        return dayType === "class_day" || dayType === "event_day" || dayType === "attendance_day";
      });
      if (mismatched.length > 0) {
        warnings.push({
          kind: "period_not_recorded",
          dutyDefinitionId: definition.id,
          dutyName: definition.name,
          date: mismatched[0] as string,
          personId: null,
          periodName: period.name,
          dayCount: mismatched.length,
        });
      }
    }
  }
  warnings.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.dutyDefinitionId.localeCompare(b.dutyDefinitionId) ||
      a.kind.localeCompare(b.kind),
  );
  return warnings;
}
