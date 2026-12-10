import { and, asc, eq, gte, lte } from "drizzle-orm";
import type { EntryRef } from "@school-manage/calendar-types";
import type { Db } from "./client.js";
import { dayEntryOrders } from "./schema.js";

/**
 * The day entry order store (Issue #178): one day's chosen
 * sequence of cell entries (events and absences together),
 * held on the schedule side so the platform's records stay
 * untouched. Reading returns each day's refs in position
 * order; writing replaces one day's whole sequence in a
 * single transaction, so a half-written order (with gaps or
 * duplicated positions) can never be read back.
 */

export interface DayEntryOrder {
  date: string;
  entries: EntryRef[];
}

/** Every saved order for the days from fromDate to toDate
 *  (both inclusive), each day's entries in their saved
 *  sequence. Days never ordered are absent. */
export async function getDayEntryOrders(
  db: Db,
  schoolId: string,
  fromDate: string,
  toDate: string,
): Promise<DayEntryOrder[]> {
  const rows = await db
    .select()
    .from(dayEntryOrders)
    .where(
      and(
        eq(dayEntryOrders.schoolId, schoolId),
        gte(dayEntryOrders.date, fromDate),
        lte(dayEntryOrders.date, toDate),
      ),
    )
    .orderBy(asc(dayEntryOrders.date), asc(dayEntryOrders.position));
  const byDate = new Map<string, EntryRef[]>();
  for (const row of rows) {
    const list = byDate.get(row.date) ?? [];
    list.push({
      kind: row.subjectKind as EntryRef["kind"],
      id: row.subjectId,
    });
    byDate.set(row.date, list);
  }
  return [...byDate.entries()].map(([date, entries]) => ({ date, entries }));
}

/** Replaces one day's saved sequence with the given one, in
 *  a single transaction: the day's rows are deleted and the
 *  new sequence inserted with positions 0..n-1. An empty
 *  sequence clears the day's order (the day falls back to the
 *  current order). */
export async function replaceDayEntryOrder(
  db: Db,
  schoolId: string,
  date: string,
  entries: readonly EntryRef[],
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .delete(dayEntryOrders)
      .where(and(eq(dayEntryOrders.schoolId, schoolId), eq(dayEntryOrders.date, date)));
    if (entries.length > 0) {
      await tx.insert(dayEntryOrders).values(
        entries.map((entry, i) => ({
          schoolId,
          date,
          subjectKind: entry.kind,
          subjectId: entry.id,
          position: i,
        })),
      );
    }
  });
}
