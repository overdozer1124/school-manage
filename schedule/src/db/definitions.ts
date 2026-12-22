import { and, asc, eq, sql } from "drizzle-orm";
import type { Db } from "./client.js";
import type { NameMarkStyle } from "@school-manage/calendar-types";
import {
  badgeDefinitions,
  dailyValues,
  itemDefinitions,
  itemOptions,
  locations,
  schoolSettings,
  targetGroups,
  targets,
  viewColumns,
  viewDefinitions,
  type BadgeDefinitionRow,
  type ItemDefinitionRow,
  type ItemOptionRow,
  type LocationRow,
  type SchoolSettingsRow,
  type TargetGroupRow,
  type TargetRow,
} from "./schema.js";
import { PlatformRelayError } from "../platformClient.js";
import { PRESETS, type Preset } from "../definitions/presets.js";
import type {
  BadgeDefinitionInput,
  ItemDefinitionInput,
  LocationInput,
  PresetKey,
  TargetGroupInput,
  TargetInput,
} from "../definitions/types.js";

/**
 * The definition store (Issue #27): item definitions, target axes,
 * locations, per-school settings and preset application. Every query
 * carries the school_id condition (DESIGN-AUTH-TENANCY 3.3); the
 * composite foreign keys in the schema are the second line of
 * defence. Multi-row writes (an item with its options, a preset) run
 * in one transaction so a failure cannot leave half a definition.
 */

function pgErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current != null; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/**
 * The name of the constraint a Postgres error blames, when the
 * driver reports one (postgres.js exposes it as `constraint_name`,
 * node-postgres as `constraint`). Two unique violations share the
 * 23505 code, so the constraint name is what tells them apart.
 */
function pgErrorConstraint(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current != null; depth += 1) {
    const fields = current as { constraint_name?: unknown; constraint?: unknown };
    if (typeof fields.constraint_name === "string") return fields.constraint_name;
    if (typeof fields.constraint === "string") return fields.constraint;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

export interface TargetGroupWithTargets extends TargetGroupRow {
  targets: TargetRow[];
}

export interface ItemDefinitionWithOptions extends ItemDefinitionRow {
  options: ItemOptionRow[];
}

export interface DefinitionSet {
  settings: SchoolSettingsRow | null;
  targetGroups: TargetGroupWithTargets[];
  itemDefinitions: ItemDefinitionWithOptions[];
  locations: LocationRow[];
  badges: BadgeDefinitionRow[];
}

/** An item's 入力時の補足 as stored (Issue #249): trimmed, and
 *  an empty line is no line. Undefined stays undefined — the
 *  caller keeps what is stored. */
function inputHintOf(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

export async function getDefinitionSet(db: Db, schoolId: string): Promise<DefinitionSet> {
  const [settingsRows, groupRows, targetRows, itemRows, optionRows, locationRows, badgeRows] =
    await Promise.all([
      db.select().from(schoolSettings).where(eq(schoolSettings.schoolId, schoolId)),
      db
        .select()
        .from(targetGroups)
        .where(eq(targetGroups.schoolId, schoolId))
        .orderBy(asc(targetGroups.sort), asc(targetGroups.key)),
      db
        .select()
        .from(targets)
        .where(eq(targets.schoolId, schoolId))
        .orderBy(asc(targets.sort), asc(targets.name)),
      db
        .select()
        .from(itemDefinitions)
        .where(eq(itemDefinitions.schoolId, schoolId))
        .orderBy(asc(itemDefinitions.sort), asc(itemDefinitions.key)),
      db
        .select()
        .from(itemOptions)
        .where(eq(itemOptions.schoolId, schoolId))
        .orderBy(asc(itemOptions.sort), asc(itemOptions.code)),
      db
        .select()
        .from(locations)
        .where(eq(locations.schoolId, schoolId))
        .orderBy(asc(locations.sort), asc(locations.name)),
      db
        .select()
        .from(badgeDefinitions)
        .where(eq(badgeDefinitions.schoolId, schoolId))
        .orderBy(asc(badgeDefinitions.sort), asc(badgeDefinitions.label)),
    ]);
  return {
    settings: settingsRows[0] ?? null,
    targetGroups: groupRows.map((group) => ({
      ...group,
      targets: targetRows.filter((t) => t.targetGroupId === group.id),
    })),
    itemDefinitions: itemRows.map((item) => ({
      ...item,
      options: optionRows.filter((o) => o.itemDefinitionId === item.id),
    })),
    locations: locationRows,
    badges: badgeRows,
  };
}

export async function upsertTargetGroup(
  db: Db,
  schoolId: string,
  input: TargetGroupInput,
): Promise<TargetGroupRow> {
  try {
    const rows = await db
      .insert(targetGroups)
      .values({ schoolId, id: input.id, key: input.key, name: input.name, sort: input.sort ?? 0 })
      .onConflictDoUpdate({
        target: [targetGroups.schoolId, targetGroups.id],
        set: { key: input.key, name: input.name, sort: input.sort ?? 0 },
      })
      .returning();
    return rows[0] as TargetGroupRow;
  } catch (error) {
    if (pgErrorCode(error) === "23505") {
      throw new Error(`target group key already exists in this school: ${input.key}`);
    }
    throw error;
  }
}

export async function deleteTargetGroup(db: Db, schoolId: string, id: string): Promise<boolean> {
  try {
    const rows = await db
      .delete(targetGroups)
      .where(and(eq(targetGroups.schoolId, schoolId), eq(targetGroups.id, id)))
      .returning();
    return rows.length > 0;
  } catch (error) {
    if (pgErrorCode(error) === "23503") {
      throw new Error(`target group is in use and cannot be deleted: ${id}`);
    }
    throw error;
  }
}

export async function upsertTarget(
  db: Db,
  schoolId: string,
  input: TargetInput,
): Promise<TargetRow> {
  const rows = await db
    .insert(targets)
    .values({
      schoolId,
      id: input.id,
      targetGroupId: input.targetGroupId,
      code: input.code ?? null,
      name: input.name,
      sort: input.sort ?? 0,
      parentTargetId: input.parentTargetId ?? null,
    })
    .onConflictDoUpdate({
      target: [targets.schoolId, targets.id],
      set: {
        targetGroupId: input.targetGroupId,
        code: input.code ?? null,
        name: input.name,
        sort: input.sort ?? 0,
        parentTargetId: input.parentTargetId ?? null,
      },
    })
    .returning();
  return rows[0] as TargetRow;
}

export async function deleteTarget(db: Db, schoolId: string, id: string): Promise<boolean> {
  try {
    const rows = await db
      .delete(targets)
      .where(and(eq(targets.schoolId, schoolId), eq(targets.id, id)))
      .returning();
    return rows.length > 0;
  } catch (error) {
    if (pgErrorCode(error) === "23503") {
      throw new Error(`target is in use and cannot be deleted: ${id}`);
    }
    throw error;
  }
}

export async function upsertItemDefinition(
  db: Db,
  schoolId: string,
  input: ItemDefinitionInput,
): Promise<ItemDefinitionWithOptions> {
  try {
    return await db.transaction(async (tx) => {
      // Guards for items that already carry daily values (PR #58
      // review, recommendations 1 and 2). They run inside the
      // transaction, before any row is touched, so a refused update
      // leaves the definition and its options exactly as they were.
      const existingRows = await tx
        .select()
        .from(itemDefinitions)
        .where(and(eq(itemDefinitions.schoolId, schoolId), eq(itemDefinitions.id, input.id)));
      const existing = existingRows[0];
      if (existing) {
        const valueRows = await tx
          .select({ valueOptionId: dailyValues.valueOptionId })
          .from(dailyValues)
          .where(
            and(eq(dailyValues.schoolId, schoolId), eq(dailyValues.itemDefinitionId, input.id)),
          );
        if (valueRows.length > 0) {
          // Recommendation 2: changing the value type or the axis
          // would strand the existing rows under the old type's
          // columns or the old target keys, so refuse while any
          // daily value exists for this item.
          const changedFields: string[] = [];
          if (existing.valueType !== input.valueType) {
            changedFields.push(`valueType (${existing.valueType} -> ${input.valueType})`);
          }
          if ((existing.targetGroupId ?? null) !== (input.targetGroupId ?? null)) {
            changedFields.push(
              `targetGroupId (${existing.targetGroupId ?? "none"} -> ${input.targetGroupId ?? "none"})`,
            );
          }
          if ((existing.targetPlatformAxis ?? null) !== (input.targetPlatformAxis ?? null)) {
            changedFields.push(
              `targetPlatformAxis (${existing.targetPlatformAxis ?? "none"} -> ${input.targetPlatformAxis ?? "none"})`,
            );
          }
          if (changedFields.length > 0) {
            throw new Error(
              `item definition has daily values and cannot change ${changedFields.join(", ")}: ${input.id}`,
            );
          }
          // Recommendation 1: value_option_id has no foreign key
          // (see Issue #28), so replacing the option list could
          // silently drop an option a daily value still points at.
          // Refuse when an in-use option id disappears from the
          // new list, naming the option (id and current code).
          if (input.options) {
            const newOptionIds = new Set(input.options.map((o) => o.id));
            const usedOptionIds = [
              ...new Set(
                valueRows.map((r) => r.valueOptionId).filter((id): id is string => id !== null),
              ),
            ].filter((id) => !newOptionIds.has(id));
            if (usedOptionIds.length > 0) {
              const currentOptions = await tx
                .select()
                .from(itemOptions)
                .where(
                  and(
                    eq(itemOptions.schoolId, schoolId),
                    eq(itemOptions.itemDefinitionId, input.id),
                  ),
                );
              const codeById = new Map(currentOptions.map((o) => [o.id, o.code]));
              const named = usedOptionIds.map((id) => {
                const code = codeById.get(id);
                return code ? `${id} (code "${code}")` : id;
              });
              throw new Error(
                `item option is in use by daily values and cannot be removed: ${named.join(", ")}`,
              );
            }
          }
        }
      }
      const rows = await tx
        .insert(itemDefinitions)
        .values({
          schoolId,
          id: input.id,
          key: input.key,
          name: input.name,
          valueType: input.valueType,
          targetGroupId: input.targetGroupId ?? null,
          targetPlatformAxis: input.targetPlatformAxis ?? null,
          granularity: input.granularity,
          defaultVisibility: input.defaultVisibility,
          isAggregatable: input.isAggregatable ?? false,
          sort: input.sort ?? 0,
          isActive: input.isActive ?? true,
          inputHint: inputHintOf(input.inputHint) ?? null,
        })
        .onConflictDoUpdate({
          target: [itemDefinitions.schoolId, itemDefinitions.id],
          set: {
            key: input.key,
            name: input.name,
            valueType: input.valueType,
            targetGroupId: input.targetGroupId ?? null,
            targetPlatformAxis: input.targetPlatformAxis ?? null,
            granularity: input.granularity,
            defaultVisibility: input.defaultVisibility,
            isAggregatable: input.isAggregatable ?? false,
            sort: input.sort ?? 0,
            isActive: input.isActive ?? true,
            // Sent nothing, the stored hint stays (Issue #249).
            inputHint:
              input.inputHint === undefined
                ? itemDefinitions.inputHint
                : (inputHintOf(input.inputHint) ?? null),
          },
        })
        .returning();
      const item = rows[0] as ItemDefinitionRow;
      if (input.options) {
        await tx
          .delete(itemOptions)
          .where(
            and(eq(itemOptions.schoolId, schoolId), eq(itemOptions.itemDefinitionId, item.id)),
          );
        if (input.options.length > 0) {
          await tx.insert(itemOptions).values(
            input.options.map((o) => ({
              schoolId,
              id: o.id,
              itemDefinitionId: item.id,
              code: o.code,
              label: o.label,
              meaning: o.meaning ?? null,
              colorHint: o.colorHint ?? null,
              countsAs: o.countsAs ?? null,
              sort: o.sort ?? 0,
            })),
          );
        }
      }
      const options = await tx
        .select()
        .from(itemOptions)
        .where(and(eq(itemOptions.schoolId, schoolId), eq(itemOptions.itemDefinitionId, item.id)))
        .orderBy(asc(itemOptions.sort), asc(itemOptions.code));
      return { ...item, options };
    });
  } catch (error) {
    if (pgErrorCode(error) === "23505") {
      // Tell the caller which uniqueness rule fired: the item's own
      // key, an option id already used by another item of this
      // school, or a duplicate option code within this item.
      const constraint = pgErrorConstraint(error) ?? "";
      if (constraint.startsWith("item_options_school_id_id_pk")) {
        throw new Error("an item option id already exists in this school (used by another item)");
      }
      if (constraint.startsWith("item_options")) {
        throw new Error(`item option code already exists for this item definition: ${input.key}`);
      }
      throw new Error(`item definition key already exists in this school: ${input.key}`);
    }
    throw error;
  }
}

export async function deleteItemDefinition(db: Db, schoolId: string, id: string): Promise<boolean> {
  try {
    const rows = await db
      .delete(itemDefinitions)
      .where(and(eq(itemDefinitions.schoolId, schoolId), eq(itemDefinitions.id, id)))
      .returning();
    return rows.length > 0;
  } catch (error) {
    if (pgErrorCode(error) === "23503") {
      // The item's own rows (options, daily values, event values)
      // cascade, so the one reference that refuses is a view
      // column (view_columns_item_fk is no action by design: a
      // view must not silently lose a column). The refusal is a
      // 409 carrying the reason and the views that use the item,
      // in the same shape as the view deletion refusal in
      // db/views.ts, so it reaches the screen as-is instead of
      // surfacing as an opaque 500 (Issue #88).
      const usedBy = await db
        .select({ name: viewDefinitions.name })
        .from(viewColumns)
        .innerJoin(
          viewDefinitions,
          and(
            eq(viewDefinitions.schoolId, viewColumns.schoolId),
            eq(viewDefinitions.id, viewColumns.viewDefinitionId),
          ),
        )
        .where(and(eq(viewColumns.schoolId, schoolId), eq(viewColumns.itemDefinitionId, id)))
        .orderBy(asc(viewDefinitions.name));
      const names = [...new Set(usedBy.map((row) => row.name))];
      throw new PlatformRelayError({
        status: 409,
        body: {
          error:
            names.length > 0
              ? `この項目はビューで使われているので削除できません（使われているビュー：${names.join("、")}）`
              : "この項目はビューで使われているので削除できません",
        },
      });
    }
    throw error;
  }
}

export async function upsertLocation(
  db: Db,
  schoolId: string,
  input: LocationInput,
): Promise<LocationRow> {
  const rows = await db
    .insert(locations)
    .values({
      schoolId,
      id: input.id,
      name: input.name,
      kind: input.kind ?? null,
      sort: input.sort ?? 0,
      isActive: input.isActive ?? true,
    })
    .onConflictDoUpdate({
      target: [locations.schoolId, locations.id],
      set: {
        name: input.name,
        kind: input.kind ?? null,
        sort: input.sort ?? 0,
        isActive: input.isActive ?? true,
      },
    })
    .returning();
  return rows[0] as LocationRow;
}

export async function deleteLocation(db: Db, schoolId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(locations)
    .where(and(eq(locations.schoolId, schoolId), eq(locations.id, id)))
    .returning();
  return rows.length > 0;
}

/** The badge words a school starts with (Issue #251, 論点1):
 *  「確認」 in blue and 「重要！」 in red, the Issue's own example
 *  colours. Their ids are fixed words, so a re-run of the
 *  seeding names the same rows. */
export const DEFAULT_BADGE_DEFINITIONS: {
  id: string;
  label: string;
  color: string;
  sort: number;
}[] = [
  { id: "badge-confirm", label: "確認", color: "blue", sort: 1 },
  { id: "badge-important", label: "重要！", color: "red", sort: 2 },
];

/**
 * Seeds the school's badge definitions with the first words,
 * once (Issue #251): a school that has never been seeded gets
 * 確認 and 重要！; the seeded marker on the school settings is
 * what keeps the words from coming back under an admin who
 * deleted them on purpose. Runs in one transaction, and the
 * marker's upsert creates the settings row for a school that
 * has none yet.
 */
export async function ensureBadgeSeeds(db: Db, schoolId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const settingsRows = await tx
      .select()
      .from(schoolSettings)
      .where(eq(schoolSettings.schoolId, schoolId));
    if (settingsRows[0]?.badgesSeededAt) return;
    for (const badge of DEFAULT_BADGE_DEFINITIONS) {
      await tx
        .insert(badgeDefinitions)
        .values({ schoolId, ...badge })
        .onConflictDoNothing();
    }
    await tx
      .insert(schoolSettings)
      .values({ schoolId, badgesSeededAt: new Date() })
      .onConflictDoUpdate({
        target: schoolSettings.schoolId,
        set: { badgesSeededAt: new Date() },
      });
  });
}

export async function upsertBadgeDefinition(
  db: Db,
  schoolId: string,
  input: BadgeDefinitionInput,
): Promise<BadgeDefinitionRow> {
  const rows = await db
    .insert(badgeDefinitions)
    .values({
      schoolId,
      id: input.id,
      label: input.label,
      color: input.color,
      sort: input.sort ?? 0,
    })
    .onConflictDoUpdate({
      target: [badgeDefinitions.schoolId, badgeDefinitions.id],
      set: { label: input.label, color: input.color, sort: input.sort ?? 0 },
    })
    .returning();
  return rows[0] as BadgeDefinitionRow;
}

/** How many of the school's daily values wear this badge. */
export async function countDailyValueBadgeUsage(
  db: Db,
  schoolId: string,
  badgeId: string,
): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(dailyValues)
    .where(and(eq(dailyValues.schoolId, schoolId), eq(dailyValues.badgeId, badgeId)));
  return rows[0]?.count ?? 0;
}

/**
 * Deletes a badge definition and takes the badge off this
 * product's own entries in the same transaction (Issue #251):
 * the daily values wearing it lose the badge, so no value is
 * left naming a definition that is gone (the composite foreign
 * key would refuse the delete otherwise). The platform's
 * events and absences are cleared by the caller through the
 * platform API before this runs. Returns how many daily values
 * were cleared, and whether the definition was there.
 */
export async function deleteBadgeDefinition(
  db: Db,
  schoolId: string,
  id: string,
): Promise<{ deleted: boolean; dailyValuesCleared: number }> {
  return db.transaction(async (tx) => {
    const cleared = await tx
      .update(dailyValues)
      .set({ badgeId: null })
      .where(and(eq(dailyValues.schoolId, schoolId), eq(dailyValues.badgeId, id)))
      .returning({ id: dailyValues.id });
    const rows = await tx
      .delete(badgeDefinitions)
      .where(and(eq(badgeDefinitions.schoolId, schoolId), eq(badgeDefinitions.id, id)))
      .returning();
    return { deleted: rows.length > 0, dailyValuesCleared: cleared.length };
  });
}

export async function saveSettings(
  db: Db,
  schoolId: string,
  inputOpener: "popover" | "modal",
  dutyConflictAbsenceKinds?: string[] | null,
  spanStyle?: "line" | "arrow" | "frame",
  requestVisibility?: "requester_and_editors" | "all_staff",
  nameMarkStyle?: NameMarkStyle,
): Promise<SchoolSettingsRow> {
  // The conflict-kinds setting (Issue #31) is only written when
  // the caller names it: saveSettings also serves callers that
  // know nothing about it, and an omitted field must not reset a
  // school's choice back to "every kind counts".
  const set: Partial<SchoolSettingsRow> = { inputOpener, updatedAt: new Date() };
  const values: Partial<SchoolSettingsRow> & { schoolId: string } = { schoolId, inputOpener };
  if (dutyConflictAbsenceKinds !== undefined) {
    set.dutyConflictAbsenceKinds = dutyConflictAbsenceKinds;
    values.dutyConflictAbsenceKinds = dutyConflictAbsenceKinds;
  }
  // The span drawing (Issue #267) likewise: written only when
  // named, so a save from the input settings keeps it.
  if (spanStyle !== undefined) {
    set.spanStyle = spanStyle;
    values.spanStyle = spanStyle;
  }
  // The request visibility (Issue #266) follows the same rule:
  // only a caller who names it changes it.
  if (requestVisibility !== undefined) {
    set.requestVisibility = requestVisibility;
    values.requestVisibility = requestVisibility;
  }
  // The name frame (Issue #317) too: only a caller who names
  // it changes it.
  if (nameMarkStyle !== undefined) {
    set.nameMarkStyle = nameMarkStyle;
    values.nameMarkStyle = nameMarkStyle;
  }
  const rows = await db
    .insert(schoolSettings)
    .values(values)
    .onConflictDoUpdate({
      target: schoolSettings.schoolId,
      set,
    })
    .returning();
  return rows[0] as SchoolSettingsRow;
}

export interface ApplyPresetSummary {
  preset: PresetKey;
  insertedTargetGroups: number;
  insertedTargets: number;
  insertedItemDefinitions: number;
  /** Keys of preset items that already existed and were left untouched. */
  skippedItemKeys: string[];
  /**
   * Keys of preset target groups the school already had under its
   * own id; the preset's targets and items were re-pointed at the
   * school's group instead of the preset id.
   */
  skippedTargetGroupKeys: string[];
  /**
   * Ids of preset targets that already existed (same id, or same
   * code within the resolved group) and were left untouched.
   */
  skippedTargetIds: string[];
}

/**
 * Applies a preset (DESIGN schedule 5.1): inserts the groups,
 * targets, items and options the school does not have yet, and
 * never overwrites an existing definition. Records the application
 * on school_settings.
 *
 * Existing rows are matched by key, not only by id: a school may
 * already have an axis with the preset's key under its own id (a
 * club axis created from the management screen, say). The preset's
 * targets and items then point at the school's existing group id —
 * inserting the preset id alongside would either duplicate the key
 * or leave the references pointing at a row that was never inserted
 * (PR #56 review, mandatory 1). Targets are matched the same way,
 * by id or by code within the resolved group, and a preset target's
 * parent reference is re-pointed at the resolved target id.
 */
export async function applyPreset(
  db: Db,
  schoolId: string,
  presetKey: PresetKey,
): Promise<ApplyPresetSummary> {
  return db.transaction(async (tx) => applyPresetInTx(tx, schoolId, PRESETS[presetKey]));
}

/** The transaction type of this database handle. */
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * applyPreset's body, on a caller-provided transaction: the
 * standard setup (Issue #159) applies a preset as one part of a
 * larger single transaction (preset, duty, kind templates, views
 * and the audit row land together or not at all).
 */
export async function applyPresetInTx(
  tx: Tx,
  schoolId: string,
  preset: Preset,
): Promise<ApplyPresetSummary> {
  const presetKey = preset.key;
  {
    let insertedTargetGroups = 0;
    let insertedTargets = 0;
    let insertedItemDefinitions = 0;
    const skippedItemKeys: string[] = [];
    const skippedTargetGroupKeys: string[] = [];
    const skippedTargetIds: string[] = [];

    const existingGroups = await tx
      .select()
      .from(targetGroups)
      .where(eq(targetGroups.schoolId, schoolId));
    const existingTargets = await tx.select().from(targets).where(eq(targets.schoolId, schoolId));
    const groupIdByKey = new Map(existingGroups.map((g) => [g.key, g.id]));
    const groupIds = new Set(existingGroups.map((g) => g.id));

    // Resolve every preset group to the id its targets and items
    // must reference: the school's own row when the key already
    // exists, otherwise the preset row inserted here.
    const resolvedGroupId = new Map<string, string>();
    for (const { group } of preset.targetGroups) {
      const byKey = groupIdByKey.get(group.key);
      if (byKey !== undefined) {
        resolvedGroupId.set(group.id, byKey);
        if (byKey !== group.id) skippedTargetGroupKeys.push(group.key);
        continue;
      }
      if (groupIds.has(group.id)) {
        // A row with the preset id but another key: references to
        // the preset id still land on a real row, so keep it.
        resolvedGroupId.set(group.id, group.id);
        skippedTargetGroupKeys.push(group.key);
        continue;
      }
      await tx.insert(targetGroups).values({
        schoolId,
        id: group.id,
        key: group.key,
        name: group.name,
        sort: group.sort ?? 0,
      });
      insertedTargetGroups += 1;
      groupIdByKey.set(group.key, group.id);
      groupIds.add(group.id);
      resolvedGroupId.set(group.id, group.id);
    }

    // Targets, matched within their resolved group by id or code.
    const resolvedTargetId = new Map<string, string>();
    for (const { group, targets: presetTargets } of preset.targetGroups) {
      const groupId = resolvedGroupId.get(group.id) as string;
      for (const target of presetTargets) {
        const existing =
          existingTargets.find((t) => t.targetGroupId === groupId && t.id === target.id) ??
          (target.code != null
            ? existingTargets.find((t) => t.targetGroupId === groupId && t.code === target.code)
            : undefined) ??
          existingTargets.find((t) => t.id === target.id);
        if (existing) {
          resolvedTargetId.set(target.id, existing.id);
          skippedTargetIds.push(target.id);
          continue;
        }
        const insertedTarget = await tx
          .insert(targets)
          .values({
            schoolId,
            id: target.id,
            targetGroupId: groupId,
            code: target.code ?? null,
            name: target.name,
            sort: target.sort ?? 0,
            parentTargetId: target.parentTargetId
              ? (resolvedTargetId.get(target.parentTargetId) ?? target.parentTargetId)
              : null,
          })
          .returning();
        const row = insertedTarget[0] as TargetRow;
        existingTargets.push(row);
        resolvedTargetId.set(target.id, row.id);
        insertedTargets += 1;
      }
    }

    for (const item of preset.itemDefinitions) {
      const inserted = await tx
        .insert(itemDefinitions)
        .values({
          schoolId,
          id: item.id,
          key: item.key,
          name: item.name,
          valueType: item.valueType,
          targetGroupId: item.targetGroupId
            ? (resolvedGroupId.get(item.targetGroupId) ?? item.targetGroupId)
            : null,
          targetPlatformAxis: item.targetPlatformAxis ?? null,
          granularity: item.granularity,
          defaultVisibility: item.defaultVisibility,
          isAggregatable: item.isAggregatable ?? false,
          sort: item.sort ?? 0,
          isActive: item.isActive ?? true,
        })
        .onConflictDoNothing()
        .returning();
      if (inserted.length === 0) {
        skippedItemKeys.push(item.key);
        continue;
      }
      insertedItemDefinitions += 1;
      if (item.options && item.options.length > 0) {
        await tx
          .insert(itemOptions)
          .values(
            item.options.map((o) => ({
              schoolId,
              id: o.id,
              itemDefinitionId: item.id,
              code: o.code,
              label: o.label,
              meaning: o.meaning ?? null,
              colorHint: o.colorHint ?? null,
              countsAs: o.countsAs ?? null,
              sort: o.sort ?? 0,
            })),
          )
          .onConflictDoNothing();
      }
    }

    await tx
      .insert(schoolSettings)
      .values({ schoolId, presetKey, presetAppliedAt: new Date() })
      .onConflictDoUpdate({
        target: schoolSettings.schoolId,
        set: { presetKey, presetAppliedAt: new Date(), updatedAt: new Date() },
      });

    return {
      preset: presetKey,
      insertedTargetGroups,
      insertedTargets,
      insertedItemDefinitions,
      skippedItemKeys,
      skippedTargetGroupKeys,
      skippedTargetIds,
    };
  }
}
