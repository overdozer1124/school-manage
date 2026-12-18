import { z } from "zod";
import {
  dateStringSchema,
  dutyApplicablePeriodSchema,
  dutyGranularitySchema,
  weekdaySchema,
} from "@school-manage/calendar-types";

/**
 * Payload shapes for the duty actions (Issue #30). The granularity
 * and applicable-period enums are the shared ones from
 * @school-manage/calendar-types (DESIGN schedule 4.7); the database
 * holds the same lists as check constraints. Dates are the shared
 * YYYY-MM-DD schema, so a malformed date is refused before any
 * logic runs.
 */
const nonEmptyString = z.string().min(1);

export const rotationRuleInputSchema = z.object({
  /** The roster, in rotation order: platform staff-master ids. */
  personIds: z.array(nonEmptyString),
  /** Weekdays the holder changes on; null advances at every cell. */
  changeWeekdays: z.array(weekdaySchema).nullable().optional(),
});
export type RotationRuleInput = z.infer<typeof rotationRuleInputSchema>;

/**
 * One named season of a duty definition (Issue #215): a date
 * range with its own roster (the season's lottery order) and an
 * optional granularity of its own — only the two per-day
 * granularities can vary by season; null follows the
 * definition's granularity.
 */
export const dutyPeriodInputSchema = z
  .object({
    id: nonEmptyString,
    name: nonEmptyString,
    startsOn: dateStringSchema,
    endsOn: dateStringSchema,
    /** The season's roster, in its own order: staff-master ids. */
    personIds: z.array(nonEmptyString),
    granularity: z.enum(["day", "am_pm"]).nullable().optional(),
    sort: z.number().int().optional(),
  })
  .refine((v) => v.startsOn <= v.endsOn, {
    message: "a duty period's startsOn must not be after its endsOn",
  });
export type DutyPeriodInput = z.infer<typeof dutyPeriodInputSchema>;

export const dutyDefinitionInputSchema = z
  .object({
    id: nonEmptyString,
    name: nonEmptyString,
    granularity: dutyGranularitySchema,
    applicablePeriod: dutyApplicablePeriodSchema,
    /** The custom_range bounds; ignored by the other period kinds. */
    applicableStartsOn: dateStringSchema.nullable().optional(),
    applicableEndsOn: dateStringSchema.nullable().optional(),
    /** The axis of a students' duty; null is a staff duty. */
    targetGroupId: nonEmptyString.nullable().optional(),
    sort: z.number().int().optional(),
    /** The stop switch (Issue #86), as on item definitions and
     *  locations: false stops the duty without deleting it. */
    isActive: z.boolean().optional(),
    /** When given, replaces the definition's rotation rule
     *  wholesale; null clears it (no automatic generation). */
    rotation: rotationRuleInputSchema.nullable().optional(),
    /** When given, replaces the definition's seasons (Issue
     *  #215's duty periods) wholesale; omitted leaves them. */
    periods: z.array(dutyPeriodInputSchema).optional(),
  })
  .refine(
    (v) =>
      !v.applicableStartsOn || !v.applicableEndsOn || v.applicableStartsOn <= v.applicableEndsOn,
    { message: "applicableStartsOn must not be after applicableEndsOn" },
  );
export type DutyDefinitionInput = z.infer<typeof dutyDefinitionInputSchema>;

export const deleteDutyInputSchema = z.object({
  id: nonEmptyString,
});

const rangeFields = {
  dutyDefinitionId: nonEmptyString,
  from: dateStringSchema,
  to: dateStringSchema,
};

const rangeRefine = (v: { from: string; to: string }) => v.from <= v.to;

export const getDutyAssignmentsInputSchema = z
  .object({
    ...rangeFields,
    dutyDefinitionId: nonEmptyString.optional(),
  })
  .refine(rangeRefine, { message: "from must not be after to" });
export type GetDutyAssignmentsInput = z.infer<typeof getDutyAssignmentsInputSchema>;

/**
 * A manual assignment. personId and targetId name the holder (a
 * staff member, or a target of the duty's axis); both null clears
 * the cell instead — the way to undo a manual set, since there is
 * no separate delete action in 4.4's list.
 */
export const setDutyAssignmentInputSchema = z.object({
  dutyDefinitionId: nonEmptyString,
  date: dateStringSchema,
  slot: nonEmptyString,
  personId: nonEmptyString.nullable().optional(),
  targetId: nonEmptyString.nullable().optional(),
  note: z.string().nullable().optional(),
});
export type SetDutyAssignmentInput = z.infer<typeof setDutyAssignmentInputSchema>;

/**
 * A rotation preview / apply over a range. slots names the period
 * numbers for a period-granularity duty (its fixed slot list is
 * empty: the periods belong to the day pattern); the other
 * granularities derive their slots and ignore this.
 */
export const rotationRangeInputSchema = z
  .object({
    ...rangeFields,
    slots: z.array(nonEmptyString).optional(),
  })
  .refine(rangeRefine, { message: "from must not be after to" });
export type RotationRangeInput = z.infer<typeof rotationRangeInputSchema>;

/**
 * The day-type rebuild (Issue #215, 論点2): re-lays the automatic
 * assignments of one duty definition — or of every definition
 * the day types can move — from tomorrow onward. No dates are
 * named: the range is the server's to derive (tomorrow, in
 * Japan, to the definition's last standing assignment).
 */
export const rebuildDutyAssignmentsInputSchema = z.object({
  dutyDefinitionId: nonEmptyString.optional(),
});
export type RebuildDutyAssignmentsInput = z.infer<typeof rebuildDutyAssignmentsInputSchema>;

/**
 * One duty warning (Issue #215, 論点3・論点5): a derived note
 * shown beside the duty conflicts, never a block. The conflicts
 * themselves stay the shared derivation's business; these are
 * the schedule screen's own observations about standing rows
 * and season records.
 *
 * - manual_on_day_off: a manual / swap row names a holder on a
 *   day the duty is not in force (the day became a day off).
 * - manual_near_duplicate: after a rebuild, the person of a
 *   manual / swap row also stands in an automatic row within a
 *   day of it.
 * - period_not_recorded: days inside a duty period are not
 *   recorded as a long vacation (the period's dates choose the
 *   season's list, but the school's day records disagree).
 */
export interface DutyWarning {
  kind: "manual_on_day_off" | "manual_near_duplicate" | "period_not_recorded";
  dutyDefinitionId: string;
  dutyName: string;
  /** The day the warning is about (for period_not_recorded,
   *  the first mismatching day of the period in the range). */
  date: string;
  personId: string | null;
  /** The season's name (period_not_recorded only). */
  periodName: string | null;
  /** How many days the warning covers (period_not_recorded:
   *  the mismatching days in the range; otherwise 1). */
  dayCount: number;
}

// ---------- Duty changes and conflicts (Issue #31) -----------------

export const dutyChangeKindSchema = z.enum(["swap", "substitute", "reassign"]);
export type DutyChangeKind = z.infer<typeof dutyChangeKindSchema>;

/**
 * A proposed duty change. A swap names the other assignment (the
 * two must belong to the same duty; the store checks); a
 * substitute or reassignment names the person who takes over.
 * Exactly the fields of the kind are required — the refinement
 * refuses the other shapes here, before any row is read.
 */
export const proposeDutyChangeInputSchema = z
  .object({
    kind: dutyChangeKindSchema,
    assignmentAId: nonEmptyString,
    assignmentBId: nonEmptyString.nullable().optional(),
    toPersonId: nonEmptyString.nullable().optional(),
    reason: z.string().optional(),
  })
  .refine((v) => v.kind !== "swap" || (v.assignmentBId != null && v.toPersonId == null), {
    message: "a swap names assignmentBId (and no toPersonId)",
  })
  .refine((v) => v.kind === "swap" || (v.toPersonId != null && v.assignmentBId == null), {
    message: "a substitute / reassign names toPersonId (and no assignmentBId)",
  });
export type ProposeDutyChangeInput = z.infer<typeof proposeDutyChangeInputSchema>;

export const dutyChangeIdInputSchema = z.object({
  id: nonEmptyString,
});
export type DutyChangeIdInput = z.infer<typeof dutyChangeIdInputSchema>;

export const getDutyChangesInputSchema = z.object({
  dutyDefinitionId: nonEmptyString.optional(),
});
export type GetDutyChangesInput = z.infer<typeof getDutyChangesInputSchema>;

/** A conflict read over a range, optionally for one duty. */
export const getDutyConflictsInputSchema = z
  .object({
    from: dateStringSchema,
    to: dateStringSchema,
    dutyDefinitionId: nonEmptyString.optional(),
  })
  .refine(rangeRefine, { message: "from must not be after to" });
export type GetDutyConflictsInput = z.infer<typeof getDutyConflictsInputSchema>;

/**
 * Recording that an assignment × absence conflict was reviewed
 * and is left as it is. The absence is a platform record named by
 * id; there is nothing in this database to check it against.
 */
export const waiveConflictInputSchema = z.object({
  assignmentId: nonEmptyString,
  absenceId: nonEmptyString,
  reason: z.string().optional(),
});
export type WaiveConflictInput = z.infer<typeof waiveConflictInputSchema>;

/** The takeover candidates for one assignment's holder. */
export const getDutyChangeCandidatesInputSchema = z.object({
  assignmentId: nonEmptyString,
});
export type GetDutyChangeCandidatesInput = z.infer<typeof getDutyChangeCandidatesInputSchema>;
