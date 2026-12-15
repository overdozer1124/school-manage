import { z } from "zod";
import { dayScheduleKindSchema, dayTypeSchema, nonEmptyString, productSchema } from "./codes.js";
import { dateStringSchema, timeStringSchema, timeToMinutes } from "./time.js";

/** Shared masters (2.4). App-specific leftovers (a timetable's subjects,
 *  a schedule's duty roster) stay in each app; these are the shared core. */

const masterBase = { schoolId: nonEmptyString, id: nonEmptyString };

/** 教職員. personId links to the platform person (login user), if any.
 *  active=false keeps the row (and the references to it) while taking
 *  the person out of new assignments. */
export const staffMemberSchema = z.object({
  ...masterBase,
  name: nonEmptyString,
  shortName: nonEmptyString,
  sortOrder: z.number().int(),
  active: z.boolean(),
  personId: nonEmptyString.nullable(),
});
export type StaffMember = z.infer<typeof staffMemberSchema>;

/** 学年. stage is the school-specific grouping (前期課程など), if any. */
export const gradeSchema = z.object({
  ...masterBase,
  name: nonEmptyString,
  sortOrder: z.number().int(),
  stage: nonEmptyString.nullable(),
});
export type Grade = z.infer<typeof gradeSchema>;

/** クラス. */
export const schoolClassSchema = z.object({
  ...masterBase,
  gradeId: nonEmptyString,
  name: nonEmptyString,
  sortOrder: z.number().int(),
});
export type SchoolClass = z.infer<typeof schoolClassSchema>;

/** 特別支援学級. */
export const specialNeedsClassSchema = z.object({
  ...masterBase,
  name: nonEmptyString,
  sortOrder: z.number().int(),
});
export type SpecialNeedsClass = z.infer<typeof specialNeedsClassSchema>;

/**
 * One period of a day pattern, as master data: unlike periodTimeSchema
 * (the lesson periods a calendar time can cover), a pattern may carry
 * the out-of-range bands schools timetable by number — 0 is the
 * morning band, 99 the after-school band — and every band has a
 * display label （朝・放課後など）.
 */
export const dayPatternPeriodSchema = z
  .object({
    period: z.number().int().min(0),
    label: nonEmptyString,
    startsAt: timeStringSchema,
    endsAt: timeStringSchema,
  })
  .refine((v) => timeToMinutes(v.endsAt) > timeToMinutes(v.startsAt), {
    message: "a period must end after it starts",
  });
export type DayPatternPeriod = z.infer<typeof dayPatternPeriodSchema>;

const dayPatternFields = {
  ...masterBase,
  /** The school's own short code for the pattern (A, B, 普, A7…). */
  code: nonEmptyString,
  name: nonEmptyString,
  kind: dayScheduleKindSchema,
  periods: z.array(dayPatternPeriodSchema).min(1),
};

const uniquePeriodNumbers = {
  message: "period numbers must be unique within a day pattern",
};
function hasUniquePeriodNumbers(v: { periods: { period: number }[] }): boolean {
  return new Set(v.periods.map((p) => p.period)).size === v.periods.length;
}

/** 日課パターンと時限の時刻. Period numbers must be unique. */
export const dayPatternSchema = z
  .object(dayPatternFields)
  .refine(hasUniquePeriodNumbers, uniquePeriodNumbers);
export type DayPattern = z.infer<typeof dayPatternSchema>;

/**
 * A master as the platform stores and returns it: the master fields
 * plus the shared entity meta (revision locking and the last-writer
 * stamp, 3.1). The platform masters API speaks in these record
 * shapes; an update sends the record back with the revision the
 * client last saw.
 */
const masterRecordMeta = {
  revision: z.number().int().min(1),
  updatedBy: nonEmptyString,
  updatedVia: productSchema,
};

export const staffMemberRecordSchema = staffMemberSchema.extend(masterRecordMeta);
export type StaffMemberRecord = z.infer<typeof staffMemberRecordSchema>;

export const gradeRecordSchema = gradeSchema.extend(masterRecordMeta);
export type GradeRecord = z.infer<typeof gradeRecordSchema>;

export const schoolClassRecordSchema = schoolClassSchema.extend(masterRecordMeta);
export type SchoolClassRecord = z.infer<typeof schoolClassRecordSchema>;

export const specialNeedsClassRecordSchema = specialNeedsClassSchema.extend(masterRecordMeta);
export type SpecialNeedsClassRecord = z.infer<typeof specialNeedsClassRecordSchema>;

/**
 * The stored pattern's fields, as the platform returns them: the
 * periods rule is looser here than on input. A pattern whose
 * period rows are gone (a direct database edit, an import) still
 * has to read back — with zero periods — so one such row cannot
 * fail the whole masters list; it stays in the list, visible for
 * an admin to fix. Creating and updating still require at least
 * one period (dayPatternSchema above). The inferred type is the
 * same either way (DayPatternPeriod[]), so the types of the apps
 * consuming calendar-types do not change.
 */
const dayPatternRecordFields = {
  ...dayPatternFields,
  periods: z.array(dayPatternPeriodSchema),
};

export const dayPatternRecordSchema = z
  .object({ ...dayPatternRecordFields, ...masterRecordMeta })
  .refine(hasUniquePeriodNumbers, uniquePeriodNumbers);
export type DayPatternRecord = z.infer<typeof dayPatternRecordSchema>;

/**
 * One of a school's leave slots （区分， Issue #202): a named
 * division of the leave day — 年休① 8:10〜12:55 and its kin —
 * whose set differs by municipality, so the school keeps its
 * own as a shared master, next to the leave subdivisions it
 * refines. A slot carries the short mark the table display
 * appends to the classification's name (「年休②③」), the clock
 * range it covers, the day types it may be taken on （授業日 /
 * 長期休業 …) and the subdivisions it may be taken under —
 * chosen per slot, with 年休 (the key "annual") the only one a
 * new slot starts from, which the input screen pre-selects;
 * the schema itself takes the list as sent. No defaults are
 * shipped (Araki's decision): a school defines its own slots
 * from nothing. active=false retires a slot without deleting
 * it: absences that name it keep reading, and it leaves the
 * choices for new ones. The slot's mark and clock range are
 * staff information (the table line is built from them); the
 * name names a classification, so the detail screens show it
 * only to a reader who may see the classification (Issue #202
 * 直す内容4).
 */
const leaveSlotFields = {
  ...masterBase,
  name: nonEmptyString,
  mark: nonEmptyString,
  startsAt: timeStringSchema,
  endsAt: timeStringSchema,
  dayTypes: z.array(dayTypeSchema).min(1),
  subdivisionKeys: z.array(nonEmptyString).min(1),
  sortOrder: z.number().int(),
  active: z.boolean(),
};

const leaveSlotEndsAfterItStarts = {
  message: "a leave slot must end after it starts",
  path: ["endsAt"],
};
function hasLeaveSlotEndAfterStart(v: { startsAt: string; endsAt: string }): boolean {
  return timeToMinutes(v.endsAt) > timeToMinutes(v.startsAt);
}

// The fields are held apart from the schemas (the dayPatternFields
// pattern above) because the record schema cannot be built by
// extending the refined input schema: zod 3's .refine wraps the
// object in ZodEffects, which has no .extend. Both schemas take
// the same fields and the same end-after-start rule.
export const leaveSlotSchema = z
  .object(leaveSlotFields)
  .refine(hasLeaveSlotEndAfterStart, leaveSlotEndsAfterItStarts);
export type LeaveSlot = z.infer<typeof leaveSlotSchema>;

export const leaveSlotRecordSchema = z
  .object({ ...leaveSlotFields, ...masterRecordMeta })
  .refine(hasLeaveSlotEndAfterStart, leaveSlotEndsAfterItStarts);
export type LeaveSlotRecord = z.infer<typeof leaveSlotRecordSchema>;

/**
 * One of a school's roles （役職， Issue #204): a named post —
 * 教務主任， 学年主任 and their kin — kept as a shared master so
 * the staff-movement input can offer the post beside the staff
 * names. A role carries the name, the short form （略称） the
 * table and the choices show where space is short, the school's
 * display order, and whether it is in force: active=false
 * retires a role without deleting it, so the absences and the
 * assignments that name it keep reading while it leaves the
 * choices for new ones. No defaults are shipped: a school
 * defines its own posts here.
 */
const roleFields = {
  ...masterBase,
  name: nonEmptyString,
  shortName: nonEmptyString,
  sortOrder: z.number().int(),
  active: z.boolean(),
};

export const roleSchema = z.object(roleFields);
export type Role = z.infer<typeof roleSchema>;

export const roleRecordSchema = z.object({ ...roleFields, ...masterRecordMeta });
export type RoleRecord = z.infer<typeof roleRecordSchema>;

/**
 * The link between a role and the staff member who holds it
 * （役職⇔人の結び付き, Issue #204): one row per holder, so a
 * role may have several holders and one person may hold several
 * roles （兼任）. The link carries a period — fromDate, and
 * toDate or null while it runs — so a personnel change keeps
 * the past readable: who held the post on a given day is the
 * link whose period covers that day. Whether a day's holder is
 * the one an absence names is judged from these rows, never
 * from the role alone.
 */
const roleAssignmentFields = {
  ...masterBase,
  roleId: nonEmptyString,
  staffId: nonEmptyString,
  fromDate: dateStringSchema,
  toDate: dateStringSchema.nullable(),
};

const roleAssignmentEndsAfterItStarts = {
  message: "a role assignment must not end before it starts",
  path: ["toDate"],
};
function hasRoleAssignmentPeriodInOrder(v: { fromDate: string; toDate: string | null }): boolean {
  return v.toDate === null || v.toDate >= v.fromDate;
}

export const roleAssignmentSchema = z
  .object(roleAssignmentFields)
  .refine(hasRoleAssignmentPeriodInOrder, roleAssignmentEndsAfterItStarts);
export type RoleAssignment = z.infer<typeof roleAssignmentSchema>;

export const roleAssignmentRecordSchema = z
  .object({ ...roleAssignmentFields, ...masterRecordMeta })
  .refine(hasRoleAssignmentPeriodInOrder, roleAssignmentEndsAfterItStarts);
export type RoleAssignmentRecord = z.infer<typeof roleAssignmentRecordSchema>;

/** The assignment in force for a role on a day: the link whose
 *  period covers the day. Pure, so every reader (the input's
 *  candidate order, the detail screen's holder list, the
 *  re-assignment candidates) judges "who holds this post on
 *  that day" the same way. */
export function roleAssignmentCovers(
  assignment: Pick<RoleAssignment, "fromDate" | "toDate">,
  date: string,
): boolean {
  return assignment.fromDate <= date && (assignment.toDate === null || date <= assignment.toDate);
}
