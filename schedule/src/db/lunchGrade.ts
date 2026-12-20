import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "./client.js";
import { itemDefinitions as items } from "./schema.js";
export { createDb } from "./client.js";

/** Preserve the school's item id, options, daily values and any custom axis. */
export async function runLunchGrade(db: Db, schoolId: string, dryRun = false) {
  const eligible = and(
    eq(items.schoolId, schoolId),
    eq(items.key, "lunch"),
    eq(items.valueType, "symbol"),
    eq(items.granularity, "day"),
    isNull(items.targetGroupId),
    isNull(items.targetPlatformAxis),
  );
  const rows = dryRun
    ? await db.select({ id: items.id }).from(items).where(eligible)
    : await db
        .update(items)
        .set({ targetPlatformAxis: "grade" })
        .where(eligible)
        .returning({ id: items.id });
  return rows.length;
}
