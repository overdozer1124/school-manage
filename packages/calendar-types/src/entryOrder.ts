import { z } from "zod";

/**
 * A day's saved entry order (Issue #178): the reader-facing
 * sequence of one day's cell entries — events and absences
 * together — as chosen by the school's staff. The order is a
 * display fact of the schedule product only: the platform's
 * events and absences carry no order of their own, and the
 * schedule side stores the sequence per day (see the schedule
 * package's day_entry_orders table).
 *
 * An entry is identified by its kind and id together: events
 * and absences live in different platform tables, so the same
 * id could in principle appear in both.
 */
export const entryRefSchema = z.object({
  kind: z.enum(["event", "absence"]),
  id: z.string().min(1),
});
export type EntryRef = z.infer<typeof entryRefSchema>;

/**
 * Apply a day's saved order to a list of entries: the entries
 * the saved order names come first, in the saved sequence, and
 * every entry it does not name keeps its given (current) order
 * after them — so an entry added after the day was last ordered
 * lands at the end, and an entry whose subject was deleted
 * simply drops out. With no saved order the list is returned
 * as given. Every consumer of a day's entries (the staff and
 * audience tables, the public view, the printed publications)
 * applies this one rule, so the order reads the same
 * everywhere.
 */
export function applyEntryOrder<T>(
  entries: readonly T[],
  refOf: (entry: T) => EntryRef,
  saved: readonly EntryRef[],
): T[] {
  if (saved.length === 0) return [...entries];
  const position = new Map<string, number>();
  saved.forEach((ref, i) => {
    const key = `${ref.kind}:${ref.id}`;
    if (!position.has(key)) position.set(key, i);
  });
  const named: { entry: T; at: number }[] = [];
  const rest: T[] = [];
  for (const entry of entries) {
    const ref = refOf(entry);
    const at = position.get(`${ref.kind}:${ref.id}`);
    if (at === undefined) rest.push(entry);
    else named.push({ entry, at });
  }
  named.sort((a, b) => a.at - b.at);
  return [...named.map((n) => n.entry), ...rest];
}
