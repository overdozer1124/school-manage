import { addDays, weekdayOf } from "@school-manage/calendar-types";
import type { BootstrapData, RangeDayData, ViewColumnData, ViewDefinitionData } from "./types";

/**
 * The staff-room board's rules (Issue #372), apart from its
 * drawing (BoardApp.tsx): which day it shows, which table it
 * reads, where each column stands, and its addresses.
 *
 * The board is the signed-in schedule page itself, opened with
 * `?board=today` or `?board=next`: the two monitors each keep
 * their own address, and a login on the way returns to it.
 */
export type BoardMode = "today" | "next";

/** The board the address asks for, or null for the ordinary
 *  screen. A value the board does not know reads as today. */
export function boardModeOf(search: string): BoardMode | null {
  const value = new URLSearchParams(search).get("board");
  if (value === null) return null;
  return value === "next" ? "next" : "today";
}

/** The address's query for a board; the page's other parameters
 *  stay. Without a view the board picks the table itself. */
export function boardSearch(search: string, mode: BoardMode, viewId: string | null): string {
  const params = new URLSearchParams(search);
  params.set("board", mode);
  if (viewId) params.set("view", viewId);
  else params.delete("view");
  return `?${params.toString()}`;
}

/** The way back from a board to the ordinary screen. */
export function boardExitHref(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.delete("board");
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
  /** Beside the date: the duties and the leave. */
  head: ViewColumnData[];
  /** The two wide panes: the events and 職員動静. */
  main: ViewColumnData[];
  /** Everything else, in the strip under them. */
  strip: ViewColumnData[];
}

/** Every column of the table, none left out, in the table's own
 *  order inside each place. */
export function boardColumns(
  view: Pick<ViewDefinitionData, "columns">,
  bootstrap: Pick<BootstrapData, "itemDefinitions" | "kindTemplates">,
): BoardColumns {
  const placed: BoardColumns = { head: [], main: [], strip: [] };
  for (const column of [...view.columns].sort((a, b) => a.sort - b.sort)) {
    const item = bootstrap.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
    const entryKey =
      column.sourceKind === "daily_item" && item?.valueType === "event_list" ? item.key : null;
    const isLeave =
      entryKey !== null &&
      bootstrap.kindTemplates.some(
        (t) => t.kindCode === "leave" && (t.key === entryKey || t.kindCode === entryKey),
      );
    if (column.sourceKind === "duty" || isLeave) placed.head.push(column);
    else if (column.sourceKind === "event_category" || entryKey === "staff_movement")
      placed.main.push(column);
    else placed.strip.push(column);
  }
  return placed;
}
