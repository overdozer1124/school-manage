import { z } from "zod";
import { isValidTimeString, timeToMinutes } from "./time.js";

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
 * The start of an entry's time, in minutes after midnight, when
 * the time is a clock time (Issue #228): the one shape the
 * entry order sorts by. Every other shape — a half day, a
 * period range, leave slots, an all-day entry, a missing or
 * misshapen time — returns null: those entries carry no clock
 * start to sort by, so they stand as untimed entries below the
 * timed ones. The value is read in its stored shape (events
 * and absences both carry `time` as a CalendarTime), without
 * validation beyond the clock start itself.
 */
export function clockStartMinutes(time: unknown): number | null {
  if (typeof time !== "object" || time === null) return null;
  const t = time as Record<string, unknown>;
  if (t["kind"] !== "clock") return null;
  const startsAt = t["startsAt"];
  if (typeof startsAt !== "string" || !isValidTimeString(startsAt)) return null;
  return timeToMinutes(startsAt);
}

/**
 * Arrange one day's entries in their reading order — the one
 * rule every consumer of a day's entries (the staff and
 * audience tables, the public view, the printed publications)
 * applies, so the order reads the same everywhere.
 *
 * Timed entries — the ones `startOf` gives a clock start
 * (Issue #228) — come first, in start-time order, whatever the
 * saved order says: a clock time always outranks the hand
 * order. Entries that start at the same time keep the order
 * the saved-order rule below gives them, so a hand order still
 * speaks inside one start time. Untimed entries follow, in
 * that same saved-order arrangement. Without `startOf`, every
 * entry is untimed and the rule is the saved order alone.
 *
 * The saved-order arrangement (Issue #178): the entries the
 * saved order names come first, in the saved sequence, and
 * every entry it does not name keeps its given (current) order
 * after them — so an entry added after the day was last ordered
 * lands at the end, and an entry whose subject was deleted
 * simply drops out. With no saved order the list is returned
 * as given.
 */
export function applyEntryOrder<T>(
  entries: readonly T[],
  refOf: (entry: T) => EntryRef,
  saved: readonly EntryRef[],
  startOf?: (entry: T) => number | null,
): T[] {
  const base = arrangeBySavedOrder(entries, refOf, saved);
  if (!startOf) return base;
  const timed: { entry: T; at: number; start: number }[] = [];
  const untimed: T[] = [];
  base.forEach((entry, at) => {
    const start = startOf(entry);
    if (start === null) untimed.push(entry);
    else timed.push({ entry, at, start });
  });
  if (timed.length === 0) return base;
  timed.sort((a, b) => a.start - b.start || a.at - b.at);
  return [...timed.map((t) => t.entry), ...untimed];
}

/** The saved-order arrangement of Issue #178, on its own. */
function arrangeBySavedOrder<T>(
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
