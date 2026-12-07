import { z } from "zod";
import type { DayScheduleKind } from "./codes.js";
import type { DayPatternPeriod } from "./masters.js";

/**
 * 校種 (school type) and the masters a new school starts with
 * (Issue #158, schedule DESIGN §4.1 / §5.1).
 *
 * The type lives here — not in the platform — because both the
 * platform (which stores it on the school and seeds the masters at
 * setup) and the products (which read it through the auth context)
 * need the same values, and Issue #159 reuses these same initial
 * masters for existing schools that have none yet. The values are a
 * starting point a school then edits as its own masters; nothing
 * here is applied twice or written back over a school's edits.
 */

export const schoolTypeSchema = z.enum(["elementary", "junior_high", "compulsory"]);
export type SchoolType = z.infer<typeof schoolTypeSchema>;

export const SCHOOL_TYPES: readonly SchoolType[] = ["elementary", "junior_high", "compulsory"];

export const SCHOOL_TYPE_LABELS: Record<SchoolType, string> = {
  elementary: "小学校",
  junior_high: "中学校",
  compulsory: "義務教育学校",
};

/** One grade a school of this type starts with (名前・並び順・課程). */
export interface DefaultGrade {
  name: string;
  sortOrder: number;
  /** The school's grouping （前期課程・後期課程）, if the type has one. */
  stage: string | null;
}

/** One day pattern (with its periods) a school of this type starts with. */
export interface DefaultDayPattern {
  /** The school's own short code （通常・短縮）. */
  code: string;
  name: string;
  kind: DayScheduleKind;
  periods: DayPatternPeriod[];
}

function gradeRange(count: number, stageOf?: (n: number) => string | null): DefaultGrade[] {
  return Array.from({ length: count }, (_, i) => {
    const n = i + 1;
    return { name: `${n}年`, sortOrder: n, stage: stageOf ? stageOf(n) : null };
  });
}

/**
 * The grades of each school type: 小学校 1〜6年, 中学校 1〜3年,
 * 義務教育学校 1〜9年. A compulsory-education school groups its
 * grades into 前期課程 (1〜6年) and 後期課程 (7〜9年); the other
 * types have no grouping.
 */
export function defaultGradesFor(schoolType: SchoolType): DefaultGrade[] {
  switch (schoolType) {
    case "elementary":
      return gradeRange(6);
    case "junior_high":
      return gradeRange(3);
    case "compulsory":
      return gradeRange(9, (n) => (n <= 6 ? "前期課程" : "後期課程"));
  }
}

function band(period: number, label: string, startsAt: string, endsAt: string): DayPatternPeriod {
  return { period, label, startsAt, endsAt };
}

function lesson(period: number, startsAt: string, endsAt: string): DayPatternPeriod {
  return band(period, `${period}限`, startsAt, endsAt);
}

/**
 * The two day patterns every type starts with: a 通常日課 (morning
 * band, lessons, after-school band) and a 短縮日課 (five lessons).
 * Lesson length is the type's usual one — 45 minutes in elementary
 * and compulsory-education schools, 50 in junior high — and the
 * shortened day shortens the lessons as well. The times are common
 * values a school adjusts to its own day; they are a draft to edit,
 * not a rule.
 */
export function defaultDayPatternsFor(schoolType: SchoolType): DefaultDayPattern[] {
  const juniorHigh = schoolType === "junior_high";
  const normal: DefaultDayPattern = {
    code: "通常",
    name: "通常日課",
    kind: "normal",
    periods: juniorHigh
      ? [
          band(0, "朝", "08:15", "08:30"),
          lesson(1, "08:45", "09:35"),
          lesson(2, "09:45", "10:35"),
          lesson(3, "10:45", "11:35"),
          lesson(4, "11:45", "12:35"),
          lesson(5, "13:25", "14:15"),
          lesson(6, "14:25", "15:15"),
          band(99, "放課後", "15:25", "16:15"),
        ]
      : [
          band(0, "朝", "08:15", "08:30"),
          lesson(1, "08:45", "09:30"),
          lesson(2, "09:40", "10:25"),
          lesson(3, "10:45", "11:30"),
          lesson(4, "11:40", "12:25"),
          lesson(5, "13:25", "14:10"),
          lesson(6, "14:20", "15:05"),
          band(99, "放課後", "15:15", "16:00"),
        ],
  };
  const shortened: DefaultDayPattern = {
    code: "短縮",
    name: "短縮日課",
    kind: "shortened",
    periods: juniorHigh
      ? [
          band(0, "朝", "08:15", "08:30"),
          lesson(1, "08:40", "09:25"),
          lesson(2, "09:35", "10:20"),
          lesson(3, "10:30", "11:15"),
          lesson(4, "11:25", "12:10"),
          lesson(5, "13:00", "13:45"),
        ]
      : [
          band(0, "朝", "08:15", "08:30"),
          lesson(1, "08:40", "09:20"),
          lesson(2, "09:30", "10:10"),
          lesson(3, "10:25", "11:05"),
          lesson(4, "11:15", "11:55"),
          lesson(5, "12:45", "13:25"),
        ],
  };
  return [normal, shortened];
}
