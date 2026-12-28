import { addDays, isValidDateString, weekdayOf } from "@school-manage/calendar-types";
import type { CellEntry } from "./cells";
import {
  absenceTimeText,
  dayPeriodBands,
  entryClockSpan,
  eventTimeText,
  personLineParts,
  staffNameOf,
} from "./lib";
import type { BootstrapData, RangeDayData, ViewColumnData, ViewDefinitionData } from "./types";

/**
 * The staff-room board's rules (Issue #372), apart from its
 * drawing (BoardApp.tsx): which day it shows, which table it
 * reads, where each column stands, and its addresses.
 *
 * The board is the signed-in schedule page itself, opened with
 * `?board=today` or `?board=next`: the two monitors each keep
 * their own address, and a login on the way returns to it.
 * `?board=date&date=YYYY-MM-DD` opens one named day (Issue #392),
 * which stays whatever the clock says.
 */
export type BoardMode = "today" | "next" | "date";

/** The day a `?board=date` address names, or null when it names
 *  none: no date, another form, or a day no calendar has. */
export function boardDateOf(search: string): string | null {
  const params = new URLSearchParams(search);
  const date = params.get("date");
  return params.get("board") === "date" && date !== null && isValidDateString(date) ? date : null;
}

/** The board the address asks for, or null for the ordinary
 *  screen. A value the board does not know reads as today, and so
 *  does a date board without a day it can show. */
export function boardModeOf(search: string): BoardMode | null {
  const value = new URLSearchParams(search).get("board");
  if (value === null) return null;
  if (value === "next") return "next";
  return boardDateOf(search) === null ? "today" : "date";
}

/** The address's query for a board; the page's other parameters
 *  stay. Without a view the board picks the table itself. `date` is
 *  the date board's day, and the other boards' addresses drop it. */
export function boardSearch(
  search: string,
  mode: BoardMode,
  viewId: string | null,
  date: string | null = null,
): string {
  const params = new URLSearchParams(search);
  params.set("board", mode);
  if (mode === "date" && date) params.set("date", date);
  else params.delete("date");
  if (viewId) params.set("view", viewId);
  else params.delete("view");
  return `?${params.toString()}`;
}

/** The way back from a board to the ordinary screen. */
export function boardExitHref(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.delete("board");
  params.delete("date");
  params.delete("view");
  const rest = params.toString();
  return rest ? `${pathname}?${rest}` : pathname;
}

/** How many days ahead of today the board reads. Reading past
 *  the shown day lets the midnight change draw at once, from
 *  what is already here. */
export const BOARD_READ_DAYS = 14;
/** The second, longer read when those days hold no working day. */
export const BOARD_LONG_READ_DAYS = 92;

const isWeekend = (date: string): boolean => {
  const weekday = weekdayOf(date);
  return weekday === "sat" || weekday === "sun";
};

/**
 * Whether the staff work on a day, read off the day the range
 * reports (the server already folds the holiday list and the
 * weekday default into dayType when the school recorded nothing):
 *
 * - a closed day: no.
 * - a long vacation: pupils are off but the office is open, so
 *   its weekdays count, and its weekends and listed holidays
 *   (national, school-closed, office-closed) do not — the rule the
 *   duty periods follow (calendar-types' isDutyDayInPeriod).
 * - a class, attendance or event day: yes, a Saturday included —
 *   the school's own record wins over the weekday.
 * - no type, or one this screen does not know: the weekday rule,
 *   less the listed holidays.
 */
export function isWorkingDay(day: Pick<RangeDayData, "date" | "day" | "holidays">): boolean {
  switch (day.day["dayType"]) {
    case "closed_day":
      return false;
    case "class_day":
    case "attendance_day":
    case "event_day":
      return true;
    default:
      return !isWeekend(day.date) && day.holidays.length === 0;
  }
}

/** The first working day after today among the days read, or
 *  null when they hold none. */
export function nextWorkingDay(
  days: readonly Pick<RangeDayData, "date" | "day" | "holidays">[],
  today: string,
): string | null {
  return days.find((day) => day.date > today && isWorkingDay(day))?.date ?? null;
}

/** The next Monday-to-Friday date: the reserve when the calendar
 *  names no working day at all. */
export function nextWeekday(today: string): string {
  let date = addDays(today, 1);
  while (isWeekend(date)) date = addDays(date, 1);
  return date;
}

/** The table the board reads: the one the address names, else the
 *  first staff rows table, else any staff table, else the first
 *  listed one. Archived tables are never shown. */
export function boardViewOf(
  views: readonly ViewDefinitionData[],
  requestedId: string | null,
): ViewDefinitionData | null {
  const listed = views.filter((v) => !v.isArchived);
  const staff = listed.filter((v) => v.audience === "staff");
  return (
    listed.find((v) => v.id === requestedId) ??
    staff.find((v) => v.layout === "month_rows" || v.layout === "week_rows") ??
    staff[0] ??
    listed[0] ??
    null
  );
}

/** Where the board stands each of the table's columns. */
export interface BoardColumns {
  /** Beside the date: the duties first, next to it (Issue #386),
   *  then the leave. */
  head: ViewColumnData[];
  /** The two wide panes: the events and 職員動静. */
  main: ViewColumnData[];
  /** Everything else, in the strip under them. */
  strip: ViewColumnData[];
}

const entryKeyOf = (
  column: ViewColumnData,
  bootstrap: Pick<BootstrapData, "itemDefinitions">,
): string | null => {
  const item = bootstrap.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
  return column.sourceKind === "daily_item" && item?.valueType === "event_list" ? item.key : null;
};

/** Whether a column is the leave column. */
export function isLeaveColumn(
  column: ViewColumnData,
  bootstrap: Pick<BootstrapData, "itemDefinitions" | "kindTemplates">,
): boolean {
  const key = entryKeyOf(column, bootstrap);
  return (
    key !== null &&
    bootstrap.kindTemplates.some(
      (t) => t.kindCode === "leave" && (t.key === key || t.kindCode === key),
    )
  );
}

/** Every column of the table, none left out, in the table's own
 *  order inside each place — but for the duties, which lead the
 *  head whatever the table's order. */
export function boardColumns(
  view: Pick<ViewDefinitionData, "columns">,
  bootstrap: Pick<BootstrapData, "itemDefinitions" | "kindTemplates">,
): BoardColumns {
  const placed: BoardColumns = { head: [], main: [], strip: [] };
  for (const column of [...view.columns].sort((a, b) => a.sort - b.sort)) {
    if (column.sourceKind === "duty" || isLeaveColumn(column, bootstrap)) placed.head.push(column);
    else if (
      column.sourceKind === "event_category" ||
      entryKeyOf(column, bootstrap) === "staff_movement"
    )
      placed.main.push(column);
    else placed.strip.push(column);
  }
  const isDuty = (column: ViewColumnData) => column.sourceKind === "duty";
  placed.head = [...placed.head.filter(isDuty), ...placed.head.filter((c) => !isDuty(c))];
  return placed;
}

/** One line of the board's leave panel (Issue #386). */
export interface BoardLeaveLine {
  /** The time the line opens with (「12:55〜16:40」), or "". */
  time: string;
  /** The classification (「年休1日」「年休⑤」), or "" when the
   *  reader may not see it. */
  label: string;
  /** Those the time and the classification hold for. */
  people: { name: string; record: Record<string, unknown> }[];
  /** An entry that is no leave record (a name or a title typed in
   *  provisionally): it has no classification to gather by and
   *  keeps the tables' own line. The other fields are then empty. */
  entry: CellEntry | null;
}

/** Where a line stands among the day's: its start and end in
 *  minutes, read off the time it shows; null without one. */
function shownSpan(
  time: string,
  record: Record<string, unknown>,
  day: RangeDayData,
  bootstrap: BootstrapData,
): [number, number] | null {
  if (time === "") return null;
  if (time === "午前") return [0, 12 * 60];
  if (time === "午後") return [12 * 60, 24 * 60];
  const clock = /^(\d{1,2}):(\d{2})〜(?:(\d{1,2}):(\d{2}))?$/.exec(time);
  if (clock) {
    const [, h, m, endH, endM] = clock;
    return [Number(h) * 60 + Number(m), endH ? Number(endH) * 60 + Number(endM) : 24 * 60];
  }
  // A span of periods, by the day's own timetable.
  const span = entryClockSpan(record, dayPeriodBands(bootstrap, day));
  return span ? [span.start, span.end] : [24 * 60, 24 * 60];
}

/**
 * The leave column's lines (cells.tsx's entryCellLines) gathered
 * for the board (Issue #386): leaves that show the same time and
 * the same classification stand in one line with their names in a
 * row. Both come from the parts the tables compose the line from,
 * and only what the line shows is compared, so gathering tells the
 * room nothing the separate lines did not.
 *
 * The lines without a time — the whole days — come first, then the
 * timed ones by start, the earlier end first on a tie. Lines that
 * tie, and the names inside a line, keep the tables' order, the
 * day's saved order included.
 */
export function boardLeaveLines(
  lines: readonly CellEntry[],
  day: RangeDayData,
  bootstrap: BootstrapData,
  showTime: boolean,
): BoardLeaveLine[] {
  const gathered = new Map<string, BoardLeaveLine>();
  const placed: { line: BoardLeaveLine; span: [number, number] | null }[] = [];
  for (const entry of lines) {
    const { record } = entry;
    const parts = entry.kind === "absence" ? personLineParts(record, bootstrap, showTime) : null;
    if (!parts) {
      const timeText = entry.kind === "event" ? eventTimeText : absenceTimeText;
      placed.push({
        line: { time: "", label: "", people: [], entry },
        span: shownSpan(timeText(record, showTime).trimEnd(), record, day, bootstrap),
      });
      continue;
    }
    const time = parts.time.trimEnd();
    const staffId = record["staffId"];
    const person = {
      name: typeof staffId === "string" ? staffNameOf(bootstrap, staffId) : "（不明）",
      record,
    };
    const key = `${time}\n${parts.label}`;
    const line = gathered.get(key);
    if (line) {
      line.people.push(person);
      continue;
    }
    const opened: BoardLeaveLine = { time, label: parts.label, people: [person], entry: null };
    gathered.set(key, opened);
    placed.push({ line: opened, span: shownSpan(time, record, day, bootstrap) });
  }
  const none: [number, number] = [-1, -1];
  return placed
    .sort((a, b) => {
      const [startA, endA] = a.span ?? none;
      const [startB, endB] = b.span ?? none;
      return startA - startB || endA - endB;
    })
    .map(({ line }) => line);
}

/** The smallest text the board draws. */
export const BOARD_MIN_PX = 14;

/** The leave panel's text against the board's, step by step. */
const LEAVE_STEPS = [1, 0.9, 0.8, 0.7, 0.6] as const;

/** The text sizes (px) the leave panel tries on a board drawn at
 *  `boardSize`, the largest first: six tenths of the board's text at
 *  the least, and never under BOARD_MIN_PX. */
export function boardLeaveSizes(boardSize: number): number[] {
  const sizes = LEAVE_STEPS.map((step) => Math.max(BOARD_MIN_PX, Math.round(boardSize * step)));
  return [...new Set(sizes)];
}

/** How the leave panel is drawn. */
export interface BoardLeaveFit {
  size: number;
  /** Its lines stand in two columns. */
  two: boolean;
}

/** The first of the panel's drawings that `fits`: one column at
 *  each size, then two columns at each. Null when none does. */
export function boardLeaveFit(
  boardSize: number,
  fits: (fit: BoardLeaveFit) => boolean,
): BoardLeaveFit | null {
  for (const two of [false, true]) {
    for (const size of boardLeaveSizes(boardSize)) {
      if (fits({ size, two })) return { size, two };
    }
  }
  return null;
}
