import { z } from "zod";
import {
  dateStringSchema,
  entryRefSchema,
  type DayGanttEntries,
  type DutyConflict,
  type EntryRef,
} from "@school-manage/calendar-types";
import type { DutyWarning } from "../duties/types.js";
import type { ViewMonthNote } from "../db/monthNotes.js";
import type { DailyValueRow, DutyAssignmentRow, EventValueRow } from "../db/schema.js";
import type { ViewDefinitionWithColumns } from "../db/views.js";

export type { ViewMonthNote };

/**
 * Payload shapes for the range actions (Issue #33). The cookie is a
 * named field, as in the event relay (Issue #29): the actions layer
 * has no HTTP layer yet, and the platform reads are made with the
 * caller's own session, forwarded as-is.
 */
const nonEmptyString = z.string().min(1);

export const getRangeInputSchema = z
  .object({
    from: dateStringSchema,
    to: dateStringSchema,
    viewId: nonEmptyString,
    cookie: nonEmptyString,
  })
  .refine((v) => v.from <= v.to, { message: "from must be on or before to" });
export type GetRangeInput = z.infer<typeof getRangeInputSchema>;

/** One day's replacement entry order (Issue #178): the day's
 *  whole sequence of cell entries, written in one go so the
 *  stored order can never be half-applied. The cap is a
 *  sanity bound — a day's cells hold far fewer entries. */
export const setDayEntryOrderInputSchema = z
  .object({
    date: dateStringSchema,
    entries: z
      .array(entryRefSchema)
      .max(500)
      // The same entry twice has no meaning in a sequence, and
      // would only surface later as a primary-key clash (500);
      // refuse it here as a 400 instead (Issue #178 review).
      .refine(
        (entries) =>
          new Set(entries.map((entry) => `${entry.kind}:${entry.id}`)).size === entries.length,
        { message: "entries must not repeat an entry" },
      ),
    // Issue #224: the undo of a reorder must stand the day
    // exactly as it stood before, which the merge cannot do (it
    // keeps the places of entries a sender never named, and an
    // empty sequence changes nothing). A save that names this
    // flag replaces the day's sequence with exactly the sent
    // one — an empty sequence clears the day's order. Only the
    // screen's undo sends it; day-to-day saves keep merging.
    replace: z.boolean().optional(),
    // Issue #224 re-review （必須1): with `replace`, the undo
    // names the scope its sequence is authoritative for —
    // the entries its own view of the day covered. The
    // replacement then rewrites only those entries' slots and
    // keeps the positions of entries the sender never saw (a
    // family table's undo must not erase a staff-only entry's
    // place).
    scope: z
      .array(entryRefSchema)
      .max(500)
      .refine(
        (scope) => new Set(scope.map((entry) => `${entry.kind}:${entry.id}`)).size === scope.length,
        { message: "scope must not repeat an entry" },
      )
      .optional(),
    cookie: nonEmptyString,
  })
  // Issue #224 re-review （任意の点）: a replacement without a
  // scope is the one remaining door that could erase the
  // positions of entries the sender never saw, and no sender
  // needs it — the undo always names the scope of the view
  // its step was taken in. Refuse it here, as a 400.
  .refine((input) => !input.replace || input.scope !== undefined, {
    message: "a replacement must name its scope",
  })
  // The same hardening for the sequence a scoped replacement
  // sends: an entry outside the named scope would be stored
  // twice over (its saved place and the sent one) and surface
  // as a primary-key clash (500). Every entry sent must stand
  // within the scope the save names.
  .refine(
    (input) => {
      if (!input.scope) return true;
      const scopeKeys = new Set(input.scope.map((entry) => `${entry.kind}:${entry.id}`));
      return input.entries.every((entry) => scopeKeys.has(`${entry.kind}:${entry.id}`));
    },
    { message: "entries must stay within the named scope" },
  );
export type SetDayEntryOrderInput = z.infer<typeof setDayEntryOrderInputSchema>;

export const getBootstrapInputSchema = z.object({
  cookie: nonEmptyString,
});
export type GetBootstrapInput = z.infer<typeof getBootstrapInputSchema>;

/** The one-day gantt's request (Issue #395). */
export const getDayGanttInputSchema = z.object({
  date: dateStringSchema,
  cookie: nonEmptyString,
});
export type GetDayGanttInput = z.infer<typeof getDayGanttInputSchema>;

/** The one-day gantt's answer (Issue #395). Every field is named
 *  here or in DayGanttEntries: no platform record is passed on
 *  whole, so what a leave is for has no way onto the screen. */
export interface DayGanttResult extends DayGanttEntries {
  date: string;
  /** What the heading and the periods' clock times are read from;
   *  the day's own note is left out. */
  day: { dayType: string; dayTypeLabel: string | null; dayScheduleId: string | null };
  holidays: { name: string }[];
}

/**
 * The longest range one getRange call may span: one year. A school
 * year (April 1 to the next March 31) is 365 days, or 366 when it
 * contains a February 29, so 366 admits every single school year —
 * which matters because the platform returns undecided events only
 * to a range that covers their whole school year.
 */
export const MAX_RANGE_DAYS = 366;

/**
 * One day of a range, bundled (DESIGN schedule 4.6: the month table
 * is events + daily values + duty assignments joined by date; the
 * join is computed per read and never stored). `day` is always
 * filled. When the platform has a recorded day for the date it is
 * that record, marked `source: "recorded"`. When the school has
 * recorded none, getRange synthesizes the default day (marked
 * `source: "default"`), so the rule lives in this one read instead
 * of being re-derived by every screen: a date on the platform's
 * holiday list is a closed day, and any other date takes Issue
 * #23's weekday default (a class day on a weekday, a closed day on
 * a weekend). A synthesized day carries the day's own fields only —
 * there is no record, so it has no identity or revision. Platform
 * records (holidays, events, absences) travel in the platform's own
 * shape, untouched: the privacy shaping is the platform's and is
 * passed through, never widened or narrowed here
 * (DESIGN-INTEGRATION 10).
 */
export interface RangeDay {
  date: string;
  day: Record<string, unknown>;
  holidays: Record<string, unknown>[];
  events: Record<string, unknown>[];
  absences: Record<string, unknown>[];
  /** The day's saved entry order (Issue #178): the sequence
   *  the school's staff chose for the day's cell entries,
   *  empty when the day was never ordered. Consumers apply
   *  the shared applyEntryOrder rule to their entry lists. */
  entryOrder: EntryRef[];
  dailyValues: DailyValueRow[];
  dutyAssignments: DutyAssignmentRow[];
}

/**
 * Events whose date is not a day: month precision (only the month
 * is fixed) grouped under that month, and undecided events (only
 * the school year is fixed) under `month: null`. DESIGN schedule
 * 5.2 scenario 9: a month table shows these at its end as that
 * month's undecided events, apart from the days. The platform
 * returns undecided events only when the range covers their whole
 * school year, so a shorter range simply has none to group.
 */
export interface RangeUndecided {
  month: string | null;
  events: Record<string, unknown>[];
}

export interface RangeResult {
  /** The view definition, its columns already filtered to what
   *  the view's audience may see (Issue #32's pure functions). */
  view: ViewDefinitionWithColumns;
  from: string;
  to: string;
  days: RangeDay[];
  undecided: RangeUndecided[];
  /** The additional items (this database) of the events and
   *  absences in the result, joined by the screens on subjectId.
   *  Filtered like the rest of the range: an item the view's
   *  audience may not see contributes no values, and an absence
   *  the platform showed in its restricted shape (no purpose)
   *  contributes none either — the getEventValues rule. */
  eventValues: EventValueRow[];
  /**
   * Duty conflicts (assignment × absence overlaps and the rest of
   * DESIGN schedule 4.7.2), derived by the same shared function
   * getDutyConflicts uses (Issue #31's derivation, wired in by
   * Issue #69), so a staff view's range carries exactly the
   * conflicts of its period. Duties belong to staff views only
   * (DESIGN-AUTH-TENANCY 4.5): a non-staff view's list is always
   * empty, and no absence read is made for it.
   */
  conflicts: DutyConflict[];
  /**
   * Duty warnings (Issue #215, 論点3・論点5): the derived
   * notes shown beside the conflicts — manual rows left on
   * days off, automatic rows beside the same person's manual
   * row, and duty periods whose days are not recorded as a
   * long vacation. Staff views only, like the conflicts; a
   * non-staff view's list is always empty.
   */
  dutyWarnings: DutyWarning[];
  /**
   * The view's monthly accompanying notes (Issue #46; DESIGN
   * schedule 7) for the months this range covers: the student
   * table's 生活目標・健康目標， carried on the range so the
   * screen's header and the issued document are drawn from the
   * same bundle as the days. The notes are the view's own
   * accompanying information — written for students to read — so
   * every audience's range carries them, the public bundle
   * included; a month nobody wrote notes for is absent.
   */
  monthNotes: ViewMonthNote[];
}
