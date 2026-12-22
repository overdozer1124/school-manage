import { z } from "zod";
import {
  absenceKindSchema,
  nameMarkStyleSchema,
  requestVisibilitySchema,
  spanStyleSchema,
} from "@school-manage/calendar-types";

/**
 * Payload shapes for the definition actions (Issue #27). The enums
 * mirror the design: value types and granularity from DESIGN schedule
 * 4.4, visibilities from 4.5, platform axes from DESIGN-INTEGRATION
 * 2.4 (the shared masters an item can vary over). The database holds
 * the same lists as check constraints, so a value that slips past a
 * caller still cannot be stored.
 */
const nonEmptyString = z.string().min(1);

export const valueTypeSchema = z.enum([
  "text",
  "event_list",
  "time",
  "time_range",
  "symbol",
  "code",
  "person",
  "persons",
  "number",
  "boolean",
  "target_time_map",
]);
export type ValueType = z.infer<typeof valueTypeSchema>;

export const granularitySchema = z.enum(["day", "am_pm", "period", "week", "month"]);
export type Granularity = z.infer<typeof granularitySchema>;

export const visibilitySchema = z.enum(["staff_only", "family", "public"]);
export type Visibility = z.infer<typeof visibilitySchema>;

/** An axis whose entries live in the platform's shared masters. */
export const platformAxisSchema = z.enum(["grade", "class", "special_needs_class"]);
export type PlatformAxis = z.infer<typeof platformAxisSchema>;

export const targetGroupInputSchema = z.object({
  id: nonEmptyString,
  key: nonEmptyString,
  name: nonEmptyString,
  sort: z.number().int().optional(),
});
export type TargetGroupInput = z.infer<typeof targetGroupInputSchema>;

export const targetInputSchema = z.object({
  id: nonEmptyString,
  targetGroupId: nonEmptyString,
  code: nonEmptyString.nullable().optional(),
  name: nonEmptyString,
  sort: z.number().int().optional(),
  parentTargetId: nonEmptyString.nullable().optional(),
});
export type TargetInput = z.infer<typeof targetInputSchema>;

export const itemOptionInputSchema = z.object({
  id: nonEmptyString,
  code: nonEmptyString,
  label: nonEmptyString,
  meaning: z.string().nullable().optional(),
  colorHint: z.string().nullable().optional(),
  countsAs: z.record(z.string(), z.unknown()).nullable().optional(),
  sort: z.number().int().optional(),
});
export type ItemOptionInput = z.infer<typeof itemOptionInputSchema>;

export const itemDefinitionInputSchema = z
  .object({
    id: nonEmptyString,
    key: nonEmptyString,
    name: nonEmptyString,
    valueType: valueTypeSchema,
    targetGroupId: nonEmptyString.nullable().optional(),
    targetPlatformAxis: platformAxisSchema.nullable().optional(),
    granularity: granularitySchema,
    defaultVisibility: visibilitySchema,
    isAggregatable: z.boolean().optional(),
    sort: z.number().int().optional(),
    isActive: z.boolean().optional(),
    // 入力時の補足 (Issue #249): sent nothing, the stored line
    // stays — a reorder that sends the row back keeps it; null
    // or an empty string clears it.
    inputHint: z.string().max(200).nullable().optional(),
    options: z.array(itemOptionInputSchema).optional(),
  })
  .refine((v) => !(v.targetGroupId && v.targetPlatformAxis), {
    message: "an item varies over a platform axis or an app target group, not both",
  });
export type ItemDefinitionInput = z.infer<typeof itemDefinitionInputSchema>;

export const locationInputSchema = z.object({
  id: nonEmptyString,
  name: nonEmptyString,
  kind: z.string().nullable().optional(),
  sort: z.number().int().optional(),
  isActive: z.boolean().optional(),
});
export type LocationInput = z.infer<typeof locationInputSchema>;

/** A badge definition as the settings screen sends it (Issue
 *  #251): the word and its colour — a symbol of calendar-types'
 *  entryTextColorSchema, the fixed palette of Issue #250, which
 *  the database's check constraint repeats. */
export const badgeDefinitionInputSchema = z.object({
  id: nonEmptyString,
  label: nonEmptyString.max(20),
  color: z.enum(["red", "blue", "green", "orange", "purple", "pink"]),
  sort: z.number().int().optional(),
});
export type BadgeDefinitionInput = z.infer<typeof badgeDefinitionInputSchema>;

/** Naming one badge definition for the usage count the
 *  delete's confirmation shows: the id, and the caller's cookie
 *  for the platform half of the count, riding as a named field
 *  as in every relay input. */
export const badgeUsageInputSchema = z.object({
  id: nonEmptyString,
  cookie: nonEmptyString,
});
export type BadgeUsageInput = z.infer<typeof badgeUsageInputSchema>;

/** Deleting one badge definition: the id, and the caller's
 *  cookie for the platform half of the clearing. */
export const deleteBadgeDefinitionInputSchema = z.object({
  id: nonEmptyString,
  cookie: nonEmptyString,
});
export type DeleteBadgeDefinitionInput = z.infer<typeof deleteBadgeDefinitionInputSchema>;

export const inputOpenerSchema = z.enum(["popover", "modal"]);
export type InputOpener = z.infer<typeof inputOpenerSchema>;

export const saveSettingsInputSchema = z.object({
  inputOpener: inputOpenerSchema,
  /**
   * The absence kinds that count for duty-conflict detection
   * (Issue #31). Optional: leaving it out keeps the stored value;
   * null counts every kind, a list counts only those kinds.
   */
  dutyConflictAbsenceKinds: z.array(absenceKindSchema).nullable().optional(),
  /**
   * How an entry covering several days stands in the tables
   * (Issue #267). Optional like the kinds above: leaving it out
   * keeps the stored drawing.
   */
  spanStyle: spanStyleSchema.optional(),
  /**
   * Who may see the staff's requests (Issue #266 論点4).
   * Optional like the conflict kinds: leaving it out keeps the
   * stored value.
   */
  requestVisibility: requestVisibilitySchema.optional(),
  /**
   * How the 【名前】 at the head of a title is drawn (Issue
   * #317). Optional like the span drawing: leaving it out keeps
   * the stored frame.
   */
  nameMarkStyle: nameMarkStyleSchema.optional(),
});
export type SaveSettingsInput = z.infer<typeof saveSettingsInputSchema>;

export const presetKeySchema = z.enum([
  "elementary_no_bus",
  "elementary_bus",
  "junior_high",
  "compulsory",
]);
export type PresetKey = z.infer<typeof presetKeySchema>;

export const applyPresetInputSchema = z.object({
  preset: presetKeySchema,
});
export type ApplyPresetInput = z.infer<typeof applyPresetInputSchema>;

export const deleteInputSchema = z.object({
  id: nonEmptyString,
});
