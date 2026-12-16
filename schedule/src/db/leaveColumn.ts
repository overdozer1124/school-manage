import { and, asc, eq, gt } from "drizzle-orm";
import type { Db } from "./client.js";
import { itemDefinitions, viewColumns, viewDefinitions } from "./schema.js";

export { createDb } from "./client.js";

/**
 * The data work of the setup:leave-column operator command
 * (Issue #217). The leave column joined the standard
 * configuration with that Issue — the 休暇 item in the presets,
 * and a leave column right of 職員動静 in the standard staff
 * views — but a school set up before it keeps the configuration
 * it was set up with. This command brings such a school up to
 * the standard: it adds the 休暇 item if the school has none,
 * and in every view that carries a 職員動静 column, a leave
 * column immediately right of it (the columns after it move one
 * step right). Views without a 職員動静 column are not touched,
 * and running the command again adds nothing.
 */

export class LeaveColumnError extends Error {}

export interface LeaveColumnViewResult {
  viewId: string;
  viewName: string;
  action: "insert" | "already" | "no_staff_movement";
  /** The sort the leave column stands at (action "insert" /
   *  "already"). */
  sort?: number;
}

export interface LeaveColumnResult {
  schoolId: string;
  dryRun: boolean;
  /** The leave item's value type: "event_list" for an item this
   *  command adds, and the type on record for one the school
   *  already holds — named in the result so the command's output
   *  can show it, because an existing item of another type does
   *  not act as a leave column (Issue #217 review). */
  item: { id: string; action: "insert" | "existing"; valueType: string };
  views: LeaveColumnViewResult[];
}

/** The shipped leave item's id; a school that already holds an
 *  item under it (under another key) gets a suffixed one. */
const LEAVE_ITEM_ID = "item-leave";

export async function runLeaveColumn(
  db: Db,
  schoolId: string,
  options: { dryRun?: boolean } = {},
): Promise<LeaveColumnResult> {
  const dryRun = options.dryRun ?? false;
  const items = await db
    .select()
    .from(itemDefinitions)
    .where(eq(itemDefinitions.schoolId, schoolId))
    .orderBy(asc(itemDefinitions.sort));
  const movement = items.find((i) => i.key === "staff_movement") ?? null;
  const existingLeave = items.find((i) => i.key === "leave") ?? null;

  let leaveItemId = existingLeave?.id ?? LEAVE_ITEM_ID;
  if (!existingLeave && items.some((i) => i.id === LEAVE_ITEM_ID)) {
    let suffix = 2;
    while (items.some((i) => i.id === `${LEAVE_ITEM_ID}-${suffix}`)) suffix += 1;
    leaveItemId = `${LEAVE_ITEM_ID}-${suffix}`;
  }
  const itemAction: LeaveColumnResult["item"]["action"] = existingLeave ? "existing" : "insert";
  const itemValueType = existingLeave?.valueType ?? "event_list";
  const itemSort = items.reduce((max, i) => Math.max(max, i.sort), 0) + 1;

  const views = await db
    .select()
    .from(viewDefinitions)
    .where(eq(viewDefinitions.schoolId, schoolId))
    .orderBy(asc(viewDefinitions.id));
  const columns = await db
    .select()
    .from(viewColumns)
    .where(eq(viewColumns.schoolId, schoolId))
    .orderBy(asc(viewColumns.sort));

  const viewResults: LeaveColumnViewResult[] = [];
  interface PlannedInsert {
    viewId: string;
    movementSort: number;
    leaveSort: number;
    /** The new column's id: `${viewId}-leave`, suffixed when
     *  another column already holds it (as the item's id above
     *  is), so the insert never fails on the key. */
    columnId: string;
  }
  const planned: PlannedInsert[] = [];
  const usedColumnIds = new Set(columns.map((c) => c.id));
  for (const view of views) {
    const viewColumnsOf = columns.filter((c) => c.viewDefinitionId === view.id);
    const movementColumn = movement
      ? viewColumnsOf.find(
          (c) => c.sourceKind === "daily_item" && c.itemDefinitionId === movement.id,
        )
      : undefined;
    if (!movementColumn) {
      viewResults.push({ viewId: view.id, viewName: view.name, action: "no_staff_movement" });
      continue;
    }
    const leaveColumn = viewColumnsOf.find(
      (c) => c.sourceKind === "daily_item" && c.itemDefinitionId === leaveItemId,
    );
    if (leaveColumn) {
      viewResults.push({
        viewId: view.id,
        viewName: view.name,
        action: "already",
        sort: leaveColumn.sort,
      });
      continue;
    }
    const leaveSort = movementColumn.sort + 1;
    viewResults.push({ viewId: view.id, viewName: view.name, action: "insert", sort: leaveSort });
    let columnId = `${view.id}-leave`;
    if (usedColumnIds.has(columnId)) {
      let suffix = 2;
      while (usedColumnIds.has(`${columnId}-${suffix}`)) suffix += 1;
      columnId = `${columnId}-${suffix}`;
    }
    usedColumnIds.add(columnId);
    planned.push({ viewId: view.id, movementSort: movementColumn.sort, leaveSort, columnId });
  }

  if (!dryRun) {
    await db.transaction(async (tx) => {
      if (!existingLeave) {
        await tx.insert(itemDefinitions).values({
          schoolId,
          id: leaveItemId,
          key: "leave",
          name: "休暇",
          valueType: "event_list",
          granularity: "day",
          defaultVisibility: "staff_only",
          sort: itemSort,
        });
      }
      for (const plan of planned) {
        // Make room: every column right of 職員動静 moves one
        // step right, then the leave column takes the place
        // immediately right of it.
        const shifting = await tx
          .select()
          .from(viewColumns)
          .where(
            and(
              eq(viewColumns.schoolId, schoolId),
              eq(viewColumns.viewDefinitionId, plan.viewId),
              gt(viewColumns.sort, plan.movementSort),
            ),
          )
          .orderBy(asc(viewColumns.sort));
        for (const column of shifting) {
          await tx
            .update(viewColumns)
            .set({ sort: column.sort + 1 })
            .where(and(eq(viewColumns.schoolId, schoolId), eq(viewColumns.id, column.id)));
        }
        await tx.insert(viewColumns).values({
          schoolId,
          id: plan.columnId,
          viewDefinitionId: plan.viewId,
          sourceKind: "daily_item",
          itemDefinitionId: leaveItemId,
          sort: plan.leaveSort,
        });
      }
    });
  }

  return {
    schoolId,
    dryRun,
    item: { id: leaveItemId, action: itemAction, valueType: itemValueType },
    views: viewResults,
  };
}
