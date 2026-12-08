import { z } from "zod";

/**
 * Fixed semantic codes (DESIGN-INTEGRATION 8-1-1). The timetable only ever
 * looks at these few codes. A school may define its own subdivisions under
 * a fixed code (for example "年休" under "leave"); see subdivisionSchema.
 * Only APIs that exist in both zod 3 and zod 4 are used in this package,
 * so it can be consumed by school-timetable (zod 3) as well.
 */

const code = <const T extends readonly [string, ...string[]]>(values: T) => z.enum(values);

/** 日の種別：授業日／休業日／長期休業／登校日／行事日 */
export const dayTypeSchema = code([
  "class_day",
  "closed_day",
  "long_vacation",
  "attendance_day",
  "event_day",
]);
export type DayType = z.infer<typeof dayTypeSchema>;

/** 日課の種類：通常／短縮／考査／特別 */
export const dayScheduleKindSchema = code(["normal", "shortened", "exam", "special"]);
export type DayScheduleKind = z.infer<typeof dayScheduleKindSchema>;

/** 祝日・休業日の種類：祝日／振替／学校休業日／閉庁日 (schedule DESIGN 4.1). */
export const holidayKindSchema = code([
  "national_holiday",
  "substitute_holiday",
  "school_closed_day",
  "office_closed_day",
]);
export type HolidayKind = z.infer<typeof holidayKindSchema>;

/** 不在の種類 (matches school-timetable lesson_cover_cases.absence_type). */
export const absenceKindSchema = code(["business_trip", "training", "leave", "other"]);
export type AbsenceKind = z.infer<typeof absenceKindSchema>;

/** 行事の種別：行事／会議／考査／〆切／その他 */
export const eventKindSchema = code(["event", "meeting", "exam", "deadline", "other"]);
export type EventKind = z.infer<typeof eventKindSchema>;

/** 影響の種類 (DESIGN-INTEGRATION 2.2). */
export const impactKindSchema = code(["block_periods", "replace_periods", "room_use"]);
export type ImpactKind = z.infer<typeof impactKindSchema>;

/** 公開範囲：職員のみ／保護者・生徒／公開 (schedule DESIGN: visibility).
 *  Issue #163 merged the former guardian and student reaches into
 *  the single family reach: what a school hands to students reaches
 *  their guardians too, and nothing is ever addressed to one of the
 *  two alone. */
export const visibilitySchema = code(["staff_only", "family", "public"]);
export type Visibility = z.infer<typeof visibilitySchema>;

/** 日付の確度：日確定／期間／月のみ確定／時期未定 (schedule DESIGN 4.5). */
export const datePrecisionSchema = code(["day", "range", "month", "undecided"]);
export type DatePrecision = z.infer<typeof datePrecisionSchema>;

/** 確定度：仮／確定 (DESIGN-AUTH-TENANCY D-6). */
export const certaintySchema = code(["tentative", "confirmed"]);
export type Certainty = z.infer<typeof certaintySchema>;

/** Which product a change was made from (updated_via / event actor). */
export const productSchema = code(["platform", "schedule", "timetable"]);
export type Product = z.infer<typeof productSchema>;

/** Weekday, used by weekday_swap. */
export const weekdaySchema = code(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);
export type Weekday = z.infer<typeof weekdaySchema>;

export const nonEmptyString = z.string().min(1);

/**
 * A school-specific subdivision under a fixed code:
 * `{ code, key, label }`, for example `{ code: "leave", key: "annual",
 * label: "年休" }`. `key` is stable within the school; `label` is the
 * school's own wording.
 */
export const subdivisionSchema = <C extends z.ZodTypeAny>(codeSchema: C) =>
  z.object({
    code: codeSchema,
    key: nonEmptyString,
    label: nonEmptyString,
  });

export const absenceSubdivisionSchema = subdivisionSchema(absenceKindSchema);
export type AbsenceSubdivision = z.infer<typeof absenceSubdivisionSchema>;

/**
 * The initial subdivisions of "leave" every school starts from
 * (schedule DESIGN 6.5, Araki's list of 2026-11-06). A school applies
 * them to its own subdivision definitions and may then rename, add
 * or remove entries; the keys are the stable part other data refers
 * to, so they are fixed here once.
 */
export const defaultLeaveSubdivisions: readonly AbsenceSubdivision[] = [
  { code: "leave", key: "annual", label: "年休" },
  { code: "leave", key: "sick", label: "病休" },
  { code: "leave", key: "special", label: "特休" },
  { code: "leave", key: "summer_special", label: "夏特" },
  { code: "leave", key: "nursing", label: "看護" },
  { code: "leave", key: "duty_exempt", label: "職専免" },
  { code: "leave", key: "compensatory", label: "振休" },
  { code: "leave", key: "other", label: "その他" },
];
