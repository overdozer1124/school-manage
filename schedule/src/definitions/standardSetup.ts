import type { SchoolType } from "@school-manage/calendar-types";
import { PRESETS, type Preset } from "./presets.js";
import type { PresetKey } from "./types.js";

/**
 * The standard configuration of each school type (Issue #159;
 * contents: Issue #157 範囲 2). The item / target-axis half is a
 * preset: elementary schools take the shipped `elementary_bus`,
 * junior-high schools take `junior_high` plus the staff items the
 * staff month table needs （職員動静・〆切・休暇 — the junior-high
 * preset predates them), and compulsory-education schools take the new
 * `compulsory` preset. The view half lives in calendar-types
 * (`standardViewsFor`), shared with the screens' development
 * adapter; the duty, kind templates and leave subdivisions are
 * the same for every type.
 */

/** A school with no recorded type is set up as an elementary school. */
export function resolvedSchoolType(schoolType: SchoolType | null): SchoolType {
  return schoolType ?? "elementary";
}

export function standardPresetKeyFor(schoolType: SchoolType): PresetKey {
  switch (schoolType) {
    case "elementary":
      return "elementary_bus";
    case "junior_high":
      return "junior_high";
    case "compulsory":
      return "compulsory";
  }
}

/**
 * The preset a standard application inserts for one school type.
 * For junior high the staff items are borrowed from the
 * elementary preset under their shipped ids and keys, at the
 * sorts the staff columns expect （職員動静 7, 〆切 8, 休暇 9 —
 * the last added by Issue #217 — after 最終下校）.
 */
export function standardPresetFor(schoolType: SchoolType): Preset {
  const key = standardPresetKeyFor(schoolType);
  const preset = PRESETS[key];
  if (schoolType !== "junior_high") return preset;
  const staffSorts: Record<string, number> = { staff_movement: 7, deadline: 8, leave: 9 };
  const staffItems = PRESETS.elementary_bus.itemDefinitions.filter(
    (item) => item.key in staffSorts,
  );
  return {
    ...preset,
    itemDefinitions: [
      ...preset.itemDefinitions,
      ...staffItems.map((item) => ({
        ...item,
        sort: staffSorts[item.key] ?? item.sort,
      })),
    ],
  };
}
