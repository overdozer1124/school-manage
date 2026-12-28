/** The fewest lines a day's leave cell holds before any of them
 *  gather (Issue #387, 要件5): an ordinary day of one or two
 *  leaves reads as it always has. */
export const LEAVE_GATHER_MIN = 3;

/** What a leave's line says around the name: the leading time and
 *  the classification, each as the line shows it. */
export interface LeaveLineWords {
  time: string;
  label: string;
}

/**
 * A leave cell's lines gathered for the staff month table and its
 * issued document (Issue #387): the lines that show the same time
 * and the same classification make one line with their names in a
 * row, by the same key the staff-room board gathers with (Issue
 * #386). Only what the lines show is compared, so gathering tells a
 * reader nothing the separate lines did not.
 *
 * A gathered line stands where its first member stood and its
 * members keep their order, so the day's reading order (Issues #178
 * and #228) holds. `wordsOf` gives null for a line that is no leave
 * record, which stays alone. `cellLines` counts every line of the
 * cell, those the caller draws elsewhere (a leave across several
 * days, Issue #267) included.
 */
export function gatherLeaveLines<T>(
  lines: readonly T[],
  wordsOf: (line: T) => LeaveLineWords | null,
  cellLines = lines.length,
): T[][] {
  if (cellLines < LEAVE_GATHER_MIN) return lines.map((line) => [line]);
  const gathered = new Map<string, T[]>();
  const groups: T[][] = [];
  for (const line of lines) {
    const words = wordsOf(line);
    const key = words && `${words.time.trimEnd()}\n${words.label}`;
    const group = key === null ? undefined : gathered.get(key);
    if (group) {
      group.push(line);
      continue;
    }
    const opened = [line];
    groups.push(opened);
    if (key !== null) gathered.set(key, opened);
  }
  return groups;
}
