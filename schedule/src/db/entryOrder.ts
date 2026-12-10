import { and, asc, eq, gte, lte } from "drizzle-orm";
import type { EntryRef } from "@school-manage/calendar-types";
import type { Db } from "./client.js";
import { dayEntryOrders } from "./schema.js";

/**
 * The day entry order store (Issue #178): one day's chosen
 * sequence of cell entries (events and absences together),
 * held on the schedule side so the platform's records stay
 * untouched. Reading returns each day's refs in position
 * order; writing merges one day's sent sequence into the
 * saved one in a single transaction, so a half-written order
 * (with gaps or duplicated positions) can never be read back.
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

const refKey = (entry: EntryRef): string => `${entry.kind}:${entry.id}`;

/**
 * Merges a sent sequence into a day's saved one (Issue #178
 * review). A sender sees only its own audience's entries — a
 * family table never carries staff-only events or absences —
 * so a save must not erase the positions of entries it never
 * sent. The rule:
 *
 * - Entries the sender sent keep the sent relative order, in
 *   the slots the sent entries already occupied in the saved
 *   sequence.
 * - Entries not sent keep their exact saved positions.
 * - Sent entries with no saved position yet append at the
 *   end, in sent order (a new entry lands last, as the Issue
 *   specifies).
 *
 * A staff sender sees the whole day, so for it the merge is
 * exactly a replacement.
 */
export function mergeEntryOrder(saved: readonly EntryRef[], sent: readonly EntryRef[]): EntryRef[] {
  const sentKeys = new Set(sent.map(refKey));
  const savedKeys = new Set(saved.map(refKey));
  const slots: number[] = [];
  saved.forEach((entry, i) => {
    if (sentKeys.has(refKey(entry))) slots.push(i);
  });
  const sentInSaved = sent.filter((entry) => savedKeys.has(refKey(entry)));
  const merged = [...saved];
  slots.forEach((slot, j) => {
    const entry = sentInSaved[j];
    if (entry) merged[slot] = entry;
  });
  for (const entry of sent) {
    if (!savedKeys.has(refKey(entry))) merged.push(entry);
  }
  return merged;
}

/** Merges the given sequence into one day's saved sequence
 *  (mergeEntryOrder) and stores the result in a single
 *  transaction: the day's rows are deleted and the merged
 *  sequence inserted with positions 0..n-1. */
export async function mergeDayEntryOrder(
  db: Db,
  schoolId: string,
  date: string,
  entries: readonly EntryRef[],
): Promise<void> {
  await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(dayEntryOrders)
      .where(and(eq(dayEntryOrders.schoolId, schoolId), eq(dayEntryOrders.date, date)))
      .orderBy(asc(dayEntryOrders.position));
    const saved: EntryRef[] = rows.map((row) => ({
      kind: row.subjectKind as EntryRef["kind"],
      id: row.subjectId,
    }));
    const merged = mergeEntryOrder(saved, entries);
    await tx
      .delete(dayEntryOrders)
      .where(and(eq(dayEntryOrders.schoolId, schoolId), eq(dayEntryOrders.date, date)));
    if (merged.length > 0) {
      await tx.insert(dayEntryOrders).values(
        merged.map((entry, i) => ({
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
