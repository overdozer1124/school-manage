import { describe, expect, it } from "vitest";
import {
  SCHOOL_TYPE_LABELS,
  SCHOOL_TYPES,
  dayPatternSchema,
  defaultDayPatternsFor,
  defaultGradesFor,
  schoolTypeSchema,
  timeToMinutes,
} from "../src/index.js";

// The school types and the masters a new school starts with
// (Issue #158): the platform seeds these at setup and Issue #159
// reuses them, so the shapes are pinned here once.
describe("schoolTypeSchema", () => {
  it("accepts exactly the three school types, with Japanese labels", () => {
    expect(SCHOOL_TYPES).toEqual(["elementary", "junior_high", "compulsory"]);
    for (const type of SCHOOL_TYPES) {
      expect(schoolTypeSchema.parse(type)).toBe(type);
    }
    expect(SCHOOL_TYPE_LABELS).toEqual({
      elementary: "小学校",
      junior_high: "中学校",
      compulsory: "義務教育学校",
    });
    expect(schoolTypeSchema.safeParse("high_school").success).toBe(false);
    expect(schoolTypeSchema.safeParse("").success).toBe(false);
  });
});

describe("defaultGradesFor", () => {
  it("gives each type its grade span", () => {
    expect(defaultGradesFor("elementary").map((g) => g.name)).toEqual([
      "1年",
      "2年",
      "3年",
      "4年",
      "5年",
      "6年",
    ]);
    expect(defaultGradesFor("junior_high").map((g) => g.name)).toEqual(["1年", "2年", "3年"]);
    expect(defaultGradesFor("compulsory").map((g) => g.name)).toEqual([
      "1年",
      "2年",
      "3年",
      "4年",
      "5年",
      "6年",
      "7年",
      "8年",
      "9年",
    ]);
  });

  it("groups only the compulsory grades into 前期課程・後期課程", () => {
    const compulsory = defaultGradesFor("compulsory");
    expect(compulsory.slice(0, 6).every((g) => g.stage === "前期課程")).toBe(true);
    expect(compulsory.slice(6).every((g) => g.stage === "後期課程")).toBe(true);
    for (const type of ["elementary", "junior_high"] as const) {
      expect(defaultGradesFor(type).every((g) => g.stage === null)).toBe(true);
    }
    for (const type of SCHOOL_TYPES) {
      expect(defaultGradesFor(type).map((g) => g.sortOrder)).toEqual(
        defaultGradesFor(type).map((_, i) => i + 1),
      );
    }
  });
});

describe("defaultDayPatternsFor", () => {
  it("gives every type a 通常日課 and a 短縮日課 that satisfy the day pattern schema", () => {
    for (const type of SCHOOL_TYPES) {
      const patterns = defaultDayPatternsFor(type);
      expect(patterns.map((p) => [p.code, p.name, p.kind])).toEqual([
        ["通常", "通常日課", "normal"],
        ["短縮", "短縮日課", "shortened"],
      ]);
      for (const pattern of patterns) {
        const parsed = dayPatternSchema.parse({
          schoolId: "school-1",
          id: `pattern-${pattern.code}`,
          ...pattern,
        });
        expect(parsed.periods.length).toBeGreaterThan(0);
      }
    }
  });

  it("shapes the normal day as 朝・1〜6限・放課後 and the shortened day as 朝・1〜5限", () => {
    for (const type of SCHOOL_TYPES) {
      const [normal, shortened] = defaultDayPatternsFor(type);
      expect(normal?.periods.map((p) => p.period)).toEqual([0, 1, 2, 3, 4, 5, 6, 99]);
      expect(normal?.periods[0]?.label).toBe("朝");
      expect(normal?.periods.at(-1)?.label).toBe("放課後");
      expect(shortened?.periods.map((p) => p.period)).toEqual([0, 1, 2, 3, 4, 5]);
    }
  });

  it("uses 45-minute lessons outside junior high and 50-minute lessons in it", () => {
    const firstLessonMinutes = (type: (typeof SCHOOL_TYPES)[number]) => {
      const first = defaultDayPatternsFor(type)[0]?.periods.find((p) => p.period === 1);
      if (!first) throw new Error("no first lesson");
      return timeToMinutes(first.endsAt) - timeToMinutes(first.startsAt);
    };
    expect(firstLessonMinutes("elementary")).toBe(45);
    expect(firstLessonMinutes("compulsory")).toBe(45);
    expect(firstLessonMinutes("junior_high")).toBe(50);
  });
});
