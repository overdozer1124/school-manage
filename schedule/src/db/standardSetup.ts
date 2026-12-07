import { randomUUID } from "node:crypto";
import { and, count, eq, sql } from "drizzle-orm";
import {
  STANDARD_DUTY_ID,
  STANDARD_DUTY_NAME,
  standardViewsFor,
  type SchoolType,
} from "@school-manage/calendar-types";
import type { Db } from "./client.js";
import {
  auditLog,
  dutyDefinitions,
  itemDefinitions,
  targetGroups,
  viewColumns,
  viewDefinitions,
} from "./schema.js";
import { applyPresetInTx, type ApplyPresetSummary } from "./definitions.js";
import { applyDefaultKindTemplatesInTx } from "./kindTemplates.js";
import {
  resolvedSchoolType,
  standardPresetFor,
  standardPresetKeyFor,
} from "../definitions/standardSetup.js";

/**
 * The standard-setup store (Issue #159): one application of a
 * school type's standard configuration — the type's preset (items
 * and target axes), the 日番 duty, the default kind templates and
 * the standard views — as ONE transaction on this database, so a
 * failure anywhere leaves nothing behind.
 *
 * The rule is the presets' rule (Issue #27): insert only what is
 * missing, never overwrite what the school has. Items and axes
 * are matched by key (inside applyPreset), views by name, the
 * duty by id or name, templates by key. Re-applying is therefore
 * a no-op apart from the audit row, and a school's renamed or
 * home-made definitions survive an explicit application.
 *
 * Concurrency: the transaction opens with a per-school advisory
 * lock (the key is this module's own namespace string), so two
 * simultaneous first opens of the same school serialize; the
 * second re-reads the counts inside the lock and, for the
 * automatic entry, finds the school no longer empty. The action
 * layer adds a per-process lock on top (see src/standardSetup.ts).
 */

export type StandardSetupEntry = "auto" | "manual" | "command";

export interface StandardSetupSummary {
  /** The type actually applied (a null type resolves to elementary). */
  schoolType: SchoolType;
  preset: ApplyPresetSummary["preset"];
  insertedTargetGroups: number;
  insertedTargets: number;
  insertedItemDefinitions: number;
  skippedItemKeys: string[];
  insertedViews: number;
  skippedViewNames: string[];
  insertedDutyDefinitions: number;
  insertedKindTemplates: number;
}

/** How many item definitions and views (archived included) a school has. */
export async function countDefinitions(
  db: Db,
  schoolId: string,
): Promise<{ items: number; views: number }> {
  const [itemRows, viewRows] = await Promise.all([
    db
      .select({ value: count() })
      .from(itemDefinitions)
      .where(eq(itemDefinitions.schoolId, schoolId)),
    db
      .select({ value: count() })
      .from(viewDefinitions)
      .where(eq(viewDefinitions.schoolId, schoolId)),
  ]);
  return { items: itemRows[0]?.value ?? 0, views: viewRows[0]?.value ?? 0 };
}

export interface ApplyStandardSetupOptions {
  entry: StandardSetupEntry;
  /** The platform person id of the caller, for the audit row (null for the operator command's system runs). */
  actorPersonId: string | null;
  /**
   * The automatic entry's guard: apply only when the school still
   * has no item definitions and no views at all (checked again
   * inside the lock). Returns null when the guard refuses.
   */
  onlyIfEmpty?: boolean;
}

export async function applyStandardSetup(
  db: Db,
  schoolId: string,
  schoolType: SchoolType | null,
  options: ApplyStandardSetupOptions,
): Promise<StandardSetupSummary | null> {
  const type = resolvedSchoolType(schoolType);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"standard-setup:" + schoolId}))`);

    if (options.onlyIfEmpty) {
      const [itemRows, viewRows] = await Promise.all([
        tx
          .select({ value: count() })
          .from(itemDefinitions)
          .where(eq(itemDefinitions.schoolId, schoolId)),
        tx
          .select({ value: count() })
          .from(viewDefinitions)
          .where(eq(viewDefinitions.schoolId, schoolId)),
      ]);
      if ((itemRows[0]?.value ?? 0) > 0 || (viewRows[0]?.value ?? 0) > 0) return null;
    }

    const presetSummary = await applyPresetInTx(tx, schoolId, standardPresetFor(type));

    // The student table's items reach students: the preset ships
    // 給食・下校時刻 (and 中学校's 部活動・最終下校） with guardian
    // reach, which a student-audience read filters out — the
    // standard student view would show the columns but never a
    // value. A school that turns the student table on widens
    // those items to student reach (the development fixture does
    // the same), so the standard application does it for the
    // items IT inserted. An item the school already had keeps
    // its visibility exactly as it is.
    const studentItemKeys = new Set(
      (standardViewsFor(type).find((v) => v.audience === "student")?.columns ?? [])
        .filter((c) => c.sourceKind === "daily_item" && c.itemKey)
        .map((c) => c.itemKey as string),
    );
    const skippedKeys = new Set(presetSummary.skippedItemKeys);
    for (const item of standardPresetFor(type).itemDefinitions) {
      if (!studentItemKeys.has(item.key) || skippedKeys.has(item.key)) continue;
      await tx
        .update(itemDefinitions)
        .set({ defaultVisibility: "student" })
        .where(and(eq(itemDefinitions.schoolId, schoolId), eq(itemDefinitions.key, item.key)));
    }

    // The duty: one 日番， day granularity, all year, no rotation
    // rule (the roster starts empty). Matched by id or by name —
    // a school that made its own 日番 keeps it.
    const existingDuties = await tx
      .select()
      .from(dutyDefinitions)
      .where(eq(dutyDefinitions.schoolId, schoolId));
    let dutyId =
      existingDuties.find((d) => d.id === STANDARD_DUTY_ID)?.id ??
      existingDuties.find((d) => d.name === STANDARD_DUTY_NAME)?.id ??
      null;
    let insertedDutyDefinitions = 0;
    if (!dutyId) {
      await tx.insert(dutyDefinitions).values({
        schoolId,
        id: STANDARD_DUTY_ID,
        name: STANDARD_DUTY_NAME,
        granularity: "day",
        applicablePeriod: "all_year",
        sort: 1,
      });
      dutyId = STANDARD_DUTY_ID;
      insertedDutyDefinitions = 1;
    }

    const insertedKindTemplates = await applyDefaultKindTemplatesInTx(tx, schoolId);

    // The views, matched by name. Columns name their items by key,
    // resolved against the school's definitions as they now stand
    // (the preset application above has just filled the missing
    // ones; a key the school does not hold at all — its item was
    // renamed away from the standard key — leaves that one column
    // out instead of failing the whole application).
    const itemRows = await tx
      .select()
      .from(itemDefinitions)
      .where(eq(itemDefinitions.schoolId, schoolId));
    const itemIdByKey = new Map(itemRows.map((row) => [row.key, row.id]));
    const groupRows = await tx
      .select()
      .from(targetGroups)
      .where(eq(targetGroups.schoolId, schoolId));
    const groupIdByKey = new Map(groupRows.map((row) => [row.key, row.id]));
    const existingViews = await tx
      .select()
      .from(viewDefinitions)
      .where(eq(viewDefinitions.schoolId, schoolId));
    const existingViewNames = new Set(existingViews.map((v) => v.name));
    const existingViewIds = new Set(existingViews.map((v) => v.id));

    let insertedViews = 0;
    const skippedViewNames: string[] = [];
    for (const view of standardViewsFor(type)) {
      // Matched by name — and by id: a school that renamed the
      // standard view still holds its id, and re-inserting the
      // standard name under that id would collide (and would
      // undo the rename in spirit). Either match leaves the
      // school's view exactly as it is.
      if (existingViewNames.has(view.name) || existingViewIds.has(view.id)) {
        skippedViewNames.push(view.name);
        continue;
      }
      await tx.insert(viewDefinitions).values({
        schoolId,
        id: view.id,
        name: view.name,
        layout: view.layout,
        layoutParams: view.layoutParams ?? null,
        audience: view.audience,
        periodScope: view.periodScope,
      });
      const columns: (typeof viewColumns.$inferInsert)[] = [];
      for (const column of view.columns) {
        const base = {
          schoolId,
          id: `${view.id}-${column.sourceKind === "daily_item" ? column.itemKey : column.sourceKind === "duty" ? "duty" : "events"}`,
          viewDefinitionId: view.id,
          sourceKind: column.sourceKind,
          groupSameValues: true,
          sort: column.sort,
        };
        if (column.sourceKind === "event_category") {
          columns.push({
            ...base,
            itemDefinitionId: null,
            dutyDefinitionId: null,
            targetGroupId: null,
          });
          continue;
        }
        if (column.sourceKind === "duty") {
          columns.push({
            ...base,
            itemDefinitionId: null,
            dutyDefinitionId: dutyId,
            targetGroupId: null,
          });
          continue;
        }
        const itemId = column.itemKey ? itemIdByKey.get(column.itemKey) : undefined;
        if (!itemId) continue;
        const groupId = column.targetGroupKey
          ? (groupIdByKey.get(column.targetGroupKey) ?? null)
          : null;
        if (column.targetGroupKey && !groupId) continue;
        columns.push({
          ...base,
          itemDefinitionId: itemId,
          dutyDefinitionId: null,
          targetGroupId: groupId,
        });
      }
      if (columns.length > 0) {
        await tx.insert(viewColumns).values(columns);
      }
      insertedViews += 1;
    }

    const summary: StandardSetupSummary = {
      schoolType: type,
      preset: standardPresetKeyFor(type),
      insertedTargetGroups: presetSummary.insertedTargetGroups,
      insertedTargets: presetSummary.insertedTargets,
      insertedItemDefinitions: presetSummary.insertedItemDefinitions,
      skippedItemKeys: presetSummary.skippedItemKeys,
      insertedViews,
      skippedViewNames,
      insertedDutyDefinitions,
      insertedKindTemplates,
    };

    await tx.insert(auditLog).values({
      id: randomUUID(),
      schoolId,
      personId: options.actorPersonId,
      action: "standard_setup.apply",
      target: "standard_setup",
      summary: JSON.stringify({ entry: options.entry, ...summary }),
    });

    return summary;
  });
}
