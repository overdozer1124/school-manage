/** Only movedFrom is stored. The old day's display copy keeps the
 * real dates and id so opening its detail edits the actual entry. */
export function movementOrigin(
  record: Record<string, unknown>,
  start: string,
): { date: string; record: Record<string, unknown> } | null {
  const from = record["movedFrom"];
  if (typeof from !== "string" || from === start) return null;
  return { date: from, record: { ...record, movementOrigin: true } };
}

export interface EntryMarks {
  cancelled?: boolean;
  movement?: { origin: boolean; label: string };
}

export function entryMarks(record: Record<string, unknown>): EntryMarks {
  const marks: EntryMarks = record["cancelled"] === true ? { cancelled: true } : {};
  const start = record["startsOn"] ?? record["fromDate"];
  const from = record["movedFrom"];
  if (
    typeof from !== "string" ||
    from === start ||
    record["datePrecision"] === "month" ||
    record["datePrecision"] === "undecided"
  )
    return marks;
  const origin = record["movementOrigin"] === true;
  const date = origin ? start : from;
  if (typeof date !== "string") return marks;
  const md = `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
  marks.movement = { origin, label: origin ? `→ ${md}へ移動` : `${md}から移動` };
  return marks;
}
