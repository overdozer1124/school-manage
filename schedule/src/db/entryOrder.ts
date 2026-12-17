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
 * - The working sequence is the saved one with the sent-but-
 *   unsaved entries appended (a newly added entry starts at
 *   the end of its day, as the Issue specifies).
 * - Within that working sequence, the slots the sent entries
 *   occupy are refilled in the sent order. Entries not sent
 *   keep their exact positions; a sent entry — saved or new —
 *   can move anywhere among the sent entries' slots, so a
 *   line added after the day was ordered can still be moved
 *   to the front in the same save.
 *
 * A staff sender sees the whole day, so for it the merge is
 * exactly a replacement.
 */
export function mergeEntryOrder(saved: readonly EntryRef[], sent: readonly EntryRef[]): EntryRef[] {
  const sentKeys = new Set(sent.map(refKey));
  const savedKeys = new Set(saved.map(refKey));
  const extended = [...saved, ...sent.filter((entry) => !savedKeys.has(refKey(entry)))];
  const slots = extended.flatMap((entry, i) => (sentKeys.has(refKey(entry)) ? [i] : []));
  const merged = [...extended];
  slots.forEach((slot, j) => {
    const entry = sent[j];
    if (entry) merged[slot] = entry;
  });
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

/**
 * Replaces, within a day's saved sequence, only the entries a
 * sender's sequence is authoritative for — its `scope` — and
 * leaves every other entry at its exact position (Issue #224
 * re-review, 必須1). The undo of a reorder restores the
 * sequence its own view of the day held; a family table's view
 * never held the staff-only entries, so a plain replacement
 * would erase their positions. The scope names the entries
 * the sender's before/after sequences covered: the slots they
 * occupy in the working sequence (the saved one, with sent
 * entries not yet saved appended, as in the merge) are
 * refilled with the sent sequence in order; a slot the sent
 * sequence does not fill collapses (the entry leaves the
 * sequence — that is how an undo takes an order away), and
 * sent entries left over after the slots run out land just
 * after the last filled slot. When the scope covers the whole
 * day, this is exactly a replacement.
 */
export function replaceScopedEntryOrder(
  saved: readonly EntryRef[],
  sent: readonly EntryRef[],
  scope: readonly EntryRef[],
): EntryRef[] {
  const scopeKeys = new Set(scope.map(refKey));
  const savedKeys = new Set(saved.map(refKey));
  const extended = [...saved, ...sent.filter((entry) => !savedKeys.has(refKey(entry)))];
  const result: EntryRef[] = [];
  let j = 0;
  let lastFilled = -1;
  for (const entry of extended) {
    if (!scopeKeys.has(refKey(entry))) {
      result.push(entry);
      continue;
    }
    const next = sent[j];
    if (next) {
      result.push(next);
      j++;
      lastFilled = result.length - 1;
    }
    // No sent entry left for this slot: the slot collapses.
  }
  if (j < sent.length) {
    const rest = sent.slice(j);
    if (lastFilled >= 0) result.splice(lastFilled + 1, 0, ...rest);
    else result.push(...rest);
  }
  return result;
}

/** Replaces one day's saved sequence with exactly the given
 *  one, in a single transaction like the merge above — an
 *  empty sequence clears the day's order altogether. The
 *  merge can never do this (a sender's silence about an entry
 *  keeps its place), so the undo of a reorder (Issue #224),
 *  which must stand the day exactly as it stood before, asks
 *  for the replacement by name. Only the screen's undo calls
 *  this; a day-to-day save keeps merging. */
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

/** Stores a scoped replacement (replaceScopedEntryOrder) of
 *  one day's saved sequence, in a single transaction like the
 *  saves above: the day's rows are read, the scoped rule is
 *  applied, and the result is written back with positions
 *  0..n-1. */
export async function replaceScopedDayEntryOrder(
  db: Db,
  schoolId: string,
  date: string,
  entries: readonly EntryRef[],
  scope: readonly EntryRef[],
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
    const replaced = replaceScopedEntryOrder(saved, entries, scope);
    await tx
      .delete(dayEntryOrders)
      .where(and(eq(dayEntryOrders.schoolId, schoolId), eq(dayEntryOrders.date, date)));
    if (replaced.length > 0) {
      await tx.insert(dayEntryOrders).values(
        replaced.map((entry, i) => ({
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
