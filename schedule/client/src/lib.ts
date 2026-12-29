import { entryMarks, normalizeName, type EntryMarks } from "@school-manage/calendar-types";
import {
  ENTRY_TEXT_COLOR_HEX,
  addDays,
  calendarTimeToPeriods,
  datesInRange,
  formatGroupedValues,
  groupSameValues,
  isGradeLunch,
  lunchDisplayRows,
  isValidTimeString,
  clockWholeHours,
  leaveSlotsClockRanges,
  leaveSlotsDaySpan,
  leaveSlotsDisplayText,
  leaveSlotsTimePrefix,
  timeToMinutes,
  weekStartOf as firstDayOfWeek,
  weekdayOf,
  type CalendarTime,
  type LeaveSlotLike,
  type LeaveSlotsTime,
  type Weekday,
} from "@school-manage/calendar-types";
import type {
  BadgeDefinitionData,
  BootstrapData,
  DailyValueData,
  DutyConflictData,
  ItemDefinitionData,
  KindTemplateData,
  MasterEntry,
  RangeData,
  RangeDayData,
  RoleAssignmentData,
  RoleData,
  TargetGroupData,
  TargetRefData,
  ViewColumnData,
  ViewDefinitionData,
} from "./types";

/**
 * Pure helpers for the schedule screens (Issue #34), ported from the
 * prototype's client/src/lib.ts (school-schedule, frozen) and
 * rewritten for this implementation's data shapes: ids are strings,
 * dates are YYYY-MM-DD text, and the shared date functions come from
 * @school-manage/calendar-types instead of being re-derived here.
 * The prototype's input-side helpers (quick add, drag, entitlements)
 * are not ported: input arrives with the following issues.
 */

export { addDays, datesInRange };

export const WEEKDAY_LABELS: Record<string, string> = {
  sun: "日",
  mon: "月",
  tue: "火",
  wed: "水",
  thu: "木",
  fri: "金",
  sat: "土",
};

export function weekdayLabel(date: string): string {
  return WEEKDAY_LABELS[weekdayOf(date)] ?? "";
}

/** "2026-11-15" -> "2026年11月" */
export function monthLabel(anchor: string): string {
  return `${anchor.slice(0, 4)}年${Number(anchor.slice(5, 7))}月`;
}

/** "2026-11-15" -> "11/15", for a view that hides the weekday. */
export function dateOnlyLabel(date: string): string {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
}

/** "2026-11-15" -> "11/15（日）" */
export function dayLabel(date: string): string {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}（${weekdayLabel(date)}）`;
}

/** Today on this device, as "YYYY-MM-DD" in local time — the
 *  date the rows tables mark as today. */
export function localToday(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** "2026-11-15" -> "2026年度" (the school year the date belongs to) */
export function yearLabel(anchor: string): string {
  return `${schoolYearOf(anchor)}年度`;
}

/** The twelve months of a school year, April first, as
 *  { year, month } pairs: April–December of the school year,
 *  then January–March of the next calendar year. */
export function schoolYearMonths(schoolYear: number): { year: number; month: number }[] {
  const months: { year: number; month: number }[] = [];
  for (let i = 0; i < 12; i++) {
    const month = 4 + i;
    months.push(
      month <= 12 ? { year: schoolYear, month } : { year: schoolYear + 1, month: month - 12 },
    );
  }
  return months;
}

/**
 * An instant the server recorded (an ISO string, in UTC) shown
 * as "2026-11-17 06:51" in local time — the reader's own zone,
 * which for this app's schools is Japan's. The instant is
 * converted, never sliced out of the string: slicing shows the
 * UTC wall clock, nine hours behind the school's day (Issue #41
 * review). The optional zone exists for tests, which pin a zone
 * and so read the same answer on any machine; the screens pass
 * nothing and get the browser's zone. An unparseable value is
 * returned as it came rather than rendered as NaN parts.
 */
export function formatIssuedAt(iso: string, timeZone?: string): string {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return iso;
  const parts = new Intl.DateTimeFormat("ja-JP", {
    ...(timeZone ? { timeZone } : {}),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}`;
}

export function monthStartOf(anchor: string): string {
  return `${anchor.slice(0, 7)}-01`;
}

export function monthEndOf(anchor: string): string {
  // Last day of the month: the first of the next month minus one day.
  return addDays(addMonths(monthStartOf(anchor), 1), -1);
}

export function addMonths(anchor: string, n: number): string {
  const [y, m] = [Number(anchor.slice(0, 4)), Number(anchor.slice(5, 7))];
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${ny}-${String(nm).padStart(2, "0")}-01`;
}

/** Monday-start week containing the date (the school setting's
 *  default week start; layout_params may override it later). */
export function weekStartOf(anchor: string): string {
  const labels = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  const idx = labels.indexOf(weekdayOf(anchor));
  return addDays(anchor, -((idx + 6) % 7));
}

/** How many days an L2 view spans: layout_params.days, else the
 *  period scope (week = 7, two_weeks = 14), else 7. */
export function weekSpanOf(view: ViewDefinitionData): number {
  const days = view.layoutParams?.["days"];
  if (typeof days === "number" && (days === 7 || days === 14)) return days;
  return view.periodScope === "two_weeks" ? 14 : 7;
}

const WEEKDAY_ORDER: Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/**
 * The weekday a calendar_grid view's weeks start on (Issue #43):
 * the view's layout_params.weekStart — the layout parameter the
 * design names for it (§4.8's layout_params_json: 週の開始曜日）.
 * A weekday code ("mon") reads as itself; a number reads as the
 * JS weekday number (0 = Sunday … 6 = Saturday), with 7 also
 * Sunday, its ISO reading — the two conventions agree on 1–6,
 * Monday to Saturday. Anything else falls back to Monday, the
 * school default the rows layouts already keep (weekStartOf
 * above).
 */
export function gridWeekStart(view: ViewDefinitionData): Weekday {
  const raw = view.layoutParams?.["weekStart"];
  if (typeof raw === "string" && (WEEKDAY_ORDER as string[]).includes(raw)) {
    return raw as Weekday;
  }
  if (typeof raw === "number" && Number.isInteger(raw)) {
    if (raw === 7) return "sun";
    if (raw >= 0 && raw <= 6) return WEEKDAY_ORDER[raw] as Weekday;
  }
  return "mon";
}

/**
 * The [from, to] a calendar_grid view asks getRange for: the
 * anchor's month, padded out to whole weeks — from the week's
 * first day (the view's week start) of the week holding the 1st,
 * to the last day of the week holding the month's end. The grid
 * draws those padding days as the neighbouring months' days, so
 * they have to be in the bundle.
 */
export function calendarGridRange(
  view: ViewDefinitionData,
  anchor: string,
): { from: string; to: string } {
  const start = gridWeekStart(view);
  const from = firstDayOfWeek(monthStartOf(anchor), start);
  const to = addDays(firstDayOfWeek(monthEndOf(anchor), start), 6);
  return { from, to };
}

/** The grid's weeks: the padded month as rows of seven dates,
 *  each row starting on the view's week-start weekday. */
export function calendarWeeks(view: ViewDefinitionData, anchor: string): string[][] {
  const { from, to } = calendarGridRange(view, anchor);
  const dates = datesInRange(from, to);
  const weeks: string[][] = [];
  for (let i = 0; i < dates.length; i += 7) weeks.push(dates.slice(i, i + 7));
  return weeks;
}

/** The [from, to] a week_timeline view asks getRange for: the
 *  seven days of the anchor's week, starting on the view's
 *  week-start weekday — the same setting the calendar grid
 *  reads (gridWeekStart), Monday by default. */
export function timelineRange(
  view: ViewDefinitionData,
  anchor: string,
): { from: string; to: string } {
  const from = firstDayOfWeek(anchor, gridWeekStart(view));
  return { from, to: addDays(from, 6) };
}

/**
 * The [from, to] a transposed view asks getRange for (Issue
 * #45): the days are the table's columns, so the span is the
 * view's period scope — a week or two weeks from the week's
 * first day, the anchor's month, or the whole school year.
 * The month is the scope the club tables are kept in (the
 * prototype drew the displayed month), and it is the fallback
 * for a view that names no scope.
 */
export function transposedRange(
  view: ViewDefinitionData,
  anchor: string,
): { from: string; to: string } {
  if (view.periodScope === "week" || view.periodScope === "two_weeks") {
    const from = weekStartOf(anchor);
    return { from, to: addDays(from, weekSpanOf(view) - 1) };
  }
  if (view.periodScope === "year") {
    const year = schoolYearOf(anchor);
    return { from: `${year}-04-01`, to: `${year + 1}-03-31` };
  }
  return { from: monthStartOf(anchor), to: monthEndOf(anchor) };
}

/** The [from, to] a view asks getRange for, from the anchor date. */
export function rangeFor(view: ViewDefinitionData, anchor: string): { from: string; to: string } {
  if (view.layout === "transposed") {
    return transposedRange(view, anchor);
  }
  if (view.layout === "week_rows") {
    const from = weekStartOf(anchor);
    return { from, to: addDays(from, weekSpanOf(view) - 1) };
  }
  if (view.layout === "week_timeline") {
    return timelineRange(view, anchor);
  }
  if (view.layout === "calendar_grid") {
    return calendarGridRange(view, anchor);
  }
  if (view.layout === "year_columns") {
    // The whole school year the anchor belongs to, April 1 to
    // March 31 — 365 days, 366 in a year holding a February 29,
    // which is exactly the range read's cap (Issue #42).
    const year = schoolYearOf(anchor);
    return { from: `${year}-04-01`, to: `${year + 1}-03-31` };
  }
  if (view.layout === "two_column") {
    // The two-column student table (Issue #46) covers one
    // month, like month_rows: the two columns are the month's
    // two halves, not two periods.
    return { from: monthStartOf(anchor), to: monthEndOf(anchor) };
  }
  // month_rows (and any other layout shown as rows for now)
  return { from: monthStartOf(anchor), to: monthEndOf(anchor) };
}

/**
 * The period one publication of this view covers (Issue #49):
 * the span the 発行・印刷 panel issues for the anchor the
 * screen is showing. For the rows tables, the two-column table
 * and the month calendar it is exactly one calendar month —
 * the calendar's screen range is padded out to whole weeks,
 * but a publication covers the month itself, its document
 * drawing the padding days blank. For a week table it is the
 * displayed week span; for a year table the whole school year.
 * The server validates the same rules per layout.
 */
export function publicationPeriodFor(
  view: ViewDefinitionData,
  anchor: string,
): { from: string; to: string } {
  if (view.layout === "week_rows" || view.layout === "year_columns") {
    return rangeFor(view, anchor);
  }
  return { from: monthStartOf(anchor), to: monthEndOf(anchor) };
}

/** The issued period as the panel names it (Issue #49): a week
 *  table's span of days (the last day shortened while it stays
 *  in the same year, as the document's header names it), a year
 *  table's school year, a month-shaped table's month. */
export function publicationPeriodLabel(
  view: ViewDefinitionData,
  period: { from: string; to: string },
): string {
  if (view.layout === "week_rows") {
    const from = `${period.from.slice(0, 4)}年${Number(period.from.slice(5, 7))}月${Number(period.from.slice(8, 10))}日`;
    const to =
      period.from.slice(0, 4) === period.to.slice(0, 4)
        ? `${Number(period.to.slice(5, 7))}月${Number(period.to.slice(8, 10))}日`
        : `${period.to.slice(0, 4)}年${Number(period.to.slice(5, 7))}月${Number(period.to.slice(8, 10))}日`;
    return `${from}〜${to}`;
  }
  if (view.layout === "year_columns") return yearLabel(period.from);
  return monthLabel(period.from);
}

/** The period a stored publication covers (Issue #49): its
 *  recorded span, or — for a version issued before spans were
 *  recorded — its target month, first day to last. */
export function publicationPeriodOf(pub: {
  targetMonth: string;
  rangeFrom: string | null;
  rangeTo: string | null;
}): { from: string; to: string } {
  if (pub.rangeFrom && pub.rangeTo) return { from: pub.rangeFrom, to: pub.rangeTo };
  return { from: `${pub.targetMonth}-01`, to: monthEndOf(`${pub.targetMonth}-01`) };
}

/** The school years the version history's month filter offers
 *  (Issue #376), oldest first: the year on screen and every
 *  year a version was issued for. Each is offered whole, so
 *  any issued month can be picked, whichever year it is in. */
export function publicationFilterYears(
  publications: readonly { targetMonth: string }[],
  periodFrom: string,
): number[] {
  const years = new Set([schoolYearOf(periodFrom)]);
  for (const pub of publications) years.add(schoolYearOf(pub.targetMonth));
  return [...years].sort((a, b) => a - b);
}

// ---- the period move in the tables' heads (Issue #242) ----------

/**
 * The month word of the head's period move: the month alone
 * inside the school year the reader stands in, and with its
 * calendar year outside it (Issue #242 論点1) — a month of the
 * current school year needs no year to be told from any other,
 * and a month of another year carries one so it is not mistaken
 * for this year's.
 */
export function monthNavLabel(anchor: string, today: string): string {
  const month = Number(anchor.slice(5, 7));
  return schoolYearOf(anchor) === schoolYearOf(today)
    ? `${month}月`
    : `${anchor.slice(0, 4)}年${month}月`;
}

/** The week forms' head word (Issue #242): the span's two ends
 *  as M/D — "12/14〜12/20". */
export function weekNavLabel(from: string, to: string): string {
  const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
  return `${md(from)}〜${md(to)}`;
}

/** The timeline's head word (Issue #242): its week's first day
 *  — "12/14〜". */
export function timelineNavLabel(from: string): string {
  return `${Number(from.slice(5, 7))}/${Number(from.slice(8, 10))}〜`;
}

/** The anchor a month picked in the head's list moves the
 *  display to: the month's first day. A month-shaped table
 *  shows that month; a week-shaped one shows the week holding
 *  its first day — the month's first week (Issue #242 論点2). */
export function anchorForPickedMonth(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}-01`;
}

/** The anchor a school year picked in the head's list moves
 *  the display to: the year's first day, April 1. */
export function anchorForPickedYear(schoolYear: number): string {
  return `${schoolYear}-04-01`;
}

/**
 * Which period shape a view's head navigation works in (Issues
 * #242 / #252): month-shaped tables step and pick by month,
 * week-shaped ones by week, year-shaped ones by school year. The
 * transposed table follows its period scope, as its range does.
 */
export function periodFormOf(view: ViewDefinitionData): "month" | "week" | "year" {
  if (view.layout === "transposed") {
    // The transposed table's axis is its period scope, the
    // same reading transposedRange makes.
    if (view.periodScope === "week" || view.periodScope === "two_weeks") return "week";
    if (view.periodScope === "year") return "year";
    return "month";
  }
  switch (view.layout) {
    case "week_rows":
    case "week_timeline":
      return "week";
    case "year_columns":
      return "year";
    default:
      return "month";
  }
}

/**
 * The anchor after switching only the school year (Issue #252
 * 論点4): the month stays the same. Month-shaped tables go to the
 * same month of the picked year; week-shaped tables keep their
 * week's position within the month (the nth week from the week
 * containing the month's first day); year-shaped tables open the
 * picked year from its April.
 *
 * The anchor itself always lands inside the picked month: the
 * screens read the shown school year and month back off the
 * anchor, so a week start spilling into the neighbouring month
 * would name the wrong year and month in the head. Any day of
 * the intended week that lies in the month names the same week
 * to the range, so the week's start is clamped into the month —
 * a first week starting in the previous month lands on the 1st,
 * and a sixth week the picked month has not got lands on its
 * last day, a day of its final week.
 */
export function anchorForYearSwitch(
  view: ViewDefinitionData,
  anchor: string,
  schoolYear: number,
): string {
  const form = periodFormOf(view);
  if (form === "year") return anchorForPickedYear(schoolYear);
  const month = Number(anchor.slice(5, 7));
  // The calendar year the month falls in within the picked school
  // year: April–December of the year itself, January–March of the
  // next.
  const calendarYear = month >= 4 ? schoolYear : schoolYear + 1;
  const first = `${calendarYear}-${String(month).padStart(2, "0")}-01`;
  if (form === "month") return first;
  // The week's start weekday is the one the view's own range
  // reads: the timeline's setting (gridWeekStart), Monday for
  // the week rows and the transposed week scopes, whose ranges
  // stand on the local weekStartOf.
  const start: Weekday = view.layout === "week_timeline" ? gridWeekStart(view) : "mon";
  const anchorWeek = firstDayOfWeek(anchor, start);
  const firstWeek = firstDayOfWeek(monthStartOf(anchor), start);
  const weekIndex = Math.round((Date.parse(anchorWeek) - Date.parse(firstWeek)) / 604_800_000);
  const candidate = addDays(firstDayOfWeek(first, start), weekIndex * 7);
  if (candidate < first) return first;
  const last = monthEndOf(first);
  if (candidate > last) return last;
  return candidate;
}

/**
 * The school years the year list offers (Issue #252 論点3): from
 * the oldest school year with records — the bootstrap's
 * firstSchoolYear, when the school has any — through the school
 * year after the current one, so next year's events can be
 * entered during this one. With no records yet, only the current
 * and next years stand.
 */
export function schoolYearListRange(
  firstSchoolYear: number | null | undefined,
  today: string,
): { from: number; to: number } {
  const current = schoolYearOf(today);
  const from = firstSchoolYear != null && firstSchoolYear < current ? firstSchoolYear : current;
  return { from, to: current + 1 };
}

/** Step the anchor by one period of the view's layout. */
export function stepAnchor(view: ViewDefinitionData, anchor: string, dir: 1 | -1): string {
  if (view.layout === "week_rows") return addDays(anchor, dir * weekSpanOf(view));
  if (view.layout === "week_timeline") return addDays(anchor, dir * 7);
  if (view.layout === "year_columns") return addMonths(anchor, dir * 12);
  if (view.layout === "transposed") {
    // Step by the span the table shows: its period scope.
    if (view.periodScope === "week" || view.periodScope === "two_weeks") {
      return addDays(anchor, dir * weekSpanOf(view));
    }
    if (view.periodScope === "year") return addMonths(anchor, dir * 12);
    return addMonths(anchor, dir);
  }
  // month_rows, calendar_grid and two_column all step by months.
  return addMonths(anchor, dir);
}

// ---- day classification (DESIGN schedule 9.1) ---------------------

/**
 * How a day is marked in the table. Colour is never the only signal:
 * Saturdays carry （土）, Sundays and holidays carry （日）/ the
 * holiday's name, and the day type is named in the sub-line, so
 * a monochrome print still tells the days apart. The one day type
 * the sub-line leaves out is 休業日 (Issue #315, ODN's decision):
 * nearly every weekend carries it, so the word stood under most
 * dates and said little; the row's tint still marks the closed
 * day, and the 日の種別 column (dayAttributeText) still names it.
 */
export interface DayMark {
  /** CSS class key: "sat" | "sun" | "holiday" | "" */
  kind: "sat" | "sun" | "holiday" | "";
  /** Text shown under the date: holiday names, the day type label,
   *  the day-pattern code — the non-colour signal. */
  sub: string;
  closed: boolean;
}

const DAY_TYPE_LABELS: Record<string, string> = {
  class_day: "",
  event_day: "行事日",
  exam_day: "試験日",
  closed_day: "休業日",
  long_vacation: "長期休業",
  make_up_day: "振替授業日",
};

/** The day types the date's sub-line does not name (Issue #315):
 *  休業日 alone. The other words — 行事日, 試験日, 長期休業,
 *  振替授業日 — and the holiday names, the school's own label and
 *  the day-pattern code stand as before. The publications keep
 *  the same rule (publications/render.ts dayMark). */
const DATE_SUB_HIDDEN_DAY_TYPES = new Set(["closed_day"]);

export function dayMark(
  day: RangeDayData,
  dayPatterns: BootstrapData["masters"]["dayPatterns"],
  /** Whether the view tells Saturdays and Sundays apart by
   *  colour (Issue #249, point 6). Off, a plain Saturday or
   *  Sunday takes no colour; a holiday keeps its red, as the
   *  holiday is the day's meaning, not its weekday. */
  options: { weekendColor?: boolean } = {},
): DayMark {
  const weekday = weekdayOf(day.date);
  const holidayNames = day.holidays
    .map((h) => (typeof h["name"] === "string" ? (h["name"] as string) : null))
    .filter((n): n is string => n !== null);
  const isHoliday = holidayNames.length > 0;
  const dayType = typeof day.day["dayType"] === "string" ? (day.day["dayType"] as string) : null;
  const parts: string[] = [...holidayNames];
  if (dayType && DAY_TYPE_LABELS[dayType] && !DATE_SUB_HIDDEN_DAY_TYPES.has(dayType))
    parts.push(DAY_TYPE_LABELS[dayType] as string);
  const label =
    typeof day.day["dayTypeLabel"] === "string" ? (day.day["dayTypeLabel"] as string) : null;
  if (label) parts.push(label);
  const scheduleId =
    typeof day.day["dayScheduleId"] === "string" ? (day.day["dayScheduleId"] as string) : null;
  if (scheduleId) {
    const pattern = dayPatterns.find((p) => p.id === scheduleId);
    if (pattern?.code) parts.push(`${pattern.code}日課`);
  }
  const weekendColor = options.weekendColor !== false;
  const kind: DayMark["kind"] = isHoliday
    ? "holiday"
    : !weekendColor
      ? ""
      : weekday === "sun"
        ? "holiday"
        : weekday === "sat"
          ? "sat"
          : "";
  return {
    kind,
    sub: parts.join(" "),
    closed:
      dayType === "closed_day" || dayType === "long_vacation" || isHoliday || weekday === "sun",
  };
}

// ---- cell values ---------------------------------------------------

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * One entry's text style (Issue #250): a colour from the fixed
 * palette — carried as its symbol, the shades living in the
 * stylesheet — or null for the plain colour, and bold or not.
 * Events and absences carry it on the platform record; a daily
 * value carries it on its row. The style is presentation only:
 * it never changes a line's text, only the classes the line is
 * drawn with.
 */
export interface EntryStyle {
  textColor: string | null;
  bold: boolean;
  movement?: EntryMarks["movement"];
  cancelled?: boolean;
}

export const PLAIN_ENTRY_STYLE: EntryStyle = { textColor: null, bold: false };

/** The style a platform record (an event or an absence) carries;
 *  a record shaped before the field existed reads as plain, and
 *  a colour outside the fixed palette — the stylesheet has no
 *  shade for it — reads as no colour. */
export function entryStyleOf(record: Record<string, unknown>): EntryStyle {
  const raw = stringField(record, "textColor");
  return {
    textColor: raw !== null && raw in ENTRY_TEXT_COLOR_HEX ? raw : null,
    bold: record["bold"] === true,
    ...entryMarks(record),
  };
}

/** The style one daily value carries. */
export function dailyValueStyleOf(value: DailyValueData): EntryStyle {
  return { textColor: value.textColor ?? null, bold: value.bold === true };
}

/**
 * The badge an entry wears (Issue #251): the id of one of the
 * school's badge definitions, carried on the platform record
 * (events and absences) and on the daily value's row alike, or
 * null for no badge. The word and its colour live on the
 * definition; the tables resolve the id where they draw.
 */
export function entryBadgeIdOf(record: Record<string, unknown>): string | null {
  return stringField(record, "badgeId");
}

/** The badge one daily value wears: the row's own id. */
export function dailyValueBadgeIdOf(value: DailyValueData): string | null {
  return value.badgeId ?? null;
}

/** A badge id resolved against the school's definitions: the
 *  definition it names, or null when it names none of them —
 *  a definition deleted since (the delete clears the entries,
 *  so this is a stale bundle's caution) or a colour outside
 *  the fixed palette, which the stylesheet has no frame for. */
export function badgeDefinitionOf(
  bootstrap: BootstrapData,
  badgeId: string | null,
): BadgeDefinitionData | null {
  if (badgeId === null) return null;
  const found = (bootstrap.badges ?? []).find((b) => b.id === badgeId);
  if (!found || !(found.color in ENTRY_TEXT_COLOR_HEX)) return null;
  return found;
}

export function badgesEqual(a: BadgeDefinitionData | null, b: BadgeDefinitionData | null): boolean {
  return a?.id === b?.id;
}

export function entryStylesEqual(a: EntryStyle, b: EntryStyle): boolean {
  return a.textColor === b.textColor && a.bold === b.bold;
}

/** The stylesheet classes a style draws with: the colour's class
 *  and the bold class, either possibly absent. */
export function entryStyleClassName(style: EntryStyle): string {
  const classes: string[] = [];
  if (style.textColor) classes.push(`entry-color-${style.textColor}`);
  if (style.bold) classes.push("entry-bold");
  return classes.join(" ");
}

/** The display text of one event record, as the platform shapes it. */
export function eventTitle(event: Record<string, unknown>): string {
  return stringField(event, "title") ?? stringField(event, "kindLabel") ?? "（無題）";
}

/**
 * A short time prefix for an event ("9:00〜 " etc.), when it has
 * one. A start-only clock time carries the wave dash with no end
 * after it (Issue #191), so its line reads the way a range's does
 * and the title column the stylesheet draws from the prefix (the
 * .entry-time box) is the same width on every timed line.
 * `showTime` is the view's showEventTime (below): a view that
 * hides event times gets no prefix at all, and the entry reads
 * by its title alone.
 */
export function eventTimeText(event: Record<string, unknown>, showTime = true): string {
  if (!showTime) return "";
  const time = event["time"];
  if (typeof time !== "object" || time === null) return "";
  const t = time as Record<string, unknown>;
  if (t["kind"] === "clock" && typeof t["startsAt"] === "string") {
    return typeof t["endsAt"] === "string"
      ? `${t["startsAt"]}〜${t["endsAt"]} `
      : `${t["startsAt"]}〜 `;
  }
  if (t["kind"] === "half_day") return t["half"] === "pm" ? "午後 " : "午前 ";
  return "";
}

/**
 * The leading time of one absence's line (Issue #225): the
 * events' rule (eventTimeText) carried over to absences — a
 * clock time or range, a half day as 「午前」「午後」 — and, for
 * absences only, a span of periods as 「2〜4限」 (a single period
 * as 「3限」), because which lessons a person misses is the
 * point of the line. An all-day absence carries no prefix, and
 * slot times are formatted with the master in absenceLineTextWithName. One record
 * holds one time for its whole span of days, so a multi-day
 * absence reads with the same time on every day.
 */
export function absenceTimeText(absence: Record<string, unknown>, showTime = true): string {
  if (!showTime) return "";
  const time = recordTime(absence);
  if (!time) return "";
  if (time.kind === "clock") {
    return time.endsAt ? `${time.startsAt}〜${time.endsAt} ` : `${time.startsAt}〜 `;
  }
  if (time.kind === "half_day") return time.half === "pm" ? "午後 " : "午前 ";
  if (time.kind === "periods") {
    return time.from === time.to ? `${time.from}限 ` : `${time.from}〜${time.to}限 `;
  }
  return "";
}

/**
 * Whether a view shows entries' times (Issue #191): the view's
 * layout_params.showEventTime, a per-view choice made on the
 * settings 表 screen. It governs the absences' times as well
 * as the events' (Issue #225). A view that never said — every
 * view made before the setting existed — shows them, as it
 * always has.
 */
export function showEventTimeOf(view: ViewDefinitionData): boolean {
  return view.layoutParams?.["showEventTime"] !== false;
}

/**
 * Whether a view shows the weekday beside each date (Issue
 * #249, point 6): layout_params.showWeekday, chosen on the
 * settings 表 screen. A view that never said shows it, as
 * every view always has. The calendar's weekday heads are its
 * columns' names and always stay.
 */
export function showWeekdayOf(view: ViewDefinitionData): boolean {
  return view.layoutParams?.["showWeekday"] !== false;
}

/**
 * Whether a view colours Saturdays and Sundays (Issue #249,
 * point 6): layout_params.weekendColor. A view that never said
 * colours them, as it always has. Holidays keep their colour
 * either way (dayMark).
 */
export function weekendColorOf(view: ViewDefinitionData): boolean {
  return view.layoutParams?.["weekendColor"] !== false;
}

/**
 * Whether a calendar_grid view caps each day cell to
 * MAX_CELL_ENTRIES lines and folds the rest into 「他○件」
 * (Issue #310): layout_params.truncateEntries, chosen on the
 * settings 表 screen. Unlike the switches above, a view that
 * never said shows every entry in full; truncation applies only
 * when the view explicitly asks for it (`=== true`).
 */
export function truncateEntriesOf(view: ViewDefinitionData): boolean {
  return view.layoutParams?.["truncateEntries"] === true;
}

/** The layouts whose dated column may stay pinned at the left
 *  edge (Issue #315): the month and week rows and the
 *  two-column table. The year table is not one — its dated
 *  column repeats in each of its twelve month blocks. */
export const PIN_DATE_COLUMN_LAYOUTS: ReadonlySet<string> = new Set([
  "month_rows",
  "week_rows",
  "two_column",
]);

/**
 * Whether a view keeps its dated column pinned at the left edge
 * while the table scrolls sideways (Issue #315):
 * layout_params.pinDateColumn, chosen on the settings 表
 * screen. A view that never said pins it (ODN's decision); a
 * layout without a single dated column never does.
 */
export function pinDateColumnOf(view: ViewDefinitionData): boolean {
  return PIN_DATE_COLUMN_LAYOUTS.has(view.layout) && view.layoutParams?.["pinDateColumn"] !== false;
}

/** The text one daily value shows, before any target grouping. */
export function dailyValueText(value: DailyValueData, item: ItemDefinitionData): string {
  if (value.valueOptionId) {
    const option = item.options.find((o) => o.id === value.valueOptionId);
    if (option) return option.label;
  }
  if (value.valueTime) {
    return value.valueTimeEnd ? `${value.valueTime}〜${value.valueTimeEnd}` : value.valueTime;
  }
  if (value.valueText) return value.valueText;
  if (value.valueNumber !== null) return String(value.valueNumber);
  if (value.valueBoolean !== null) return value.valueBoolean ? "○" : "×";
  return "";
}

/** Which target a daily value belongs to, as a display name. */
function targetNameOf(
  value: DailyValueData,
  item: ItemDefinitionData,
  bootstrap: BootstrapData,
): string | null {
  if (value.targetRef) {
    if (value.targetRef.axis === "grade") {
      return bootstrap.masters.grades.find((g) => g.id === value.targetRef?.id)?.name ?? null;
    }
    if (value.targetRef.axis === "app") {
      for (const group of bootstrap.targetGroups) {
        const target = group.targets.find((t) => t.id === value.targetRef?.id);
        if (target) return target.shortName ?? target.name;
      }
      return null;
    }
    return null;
  }
  if (value.targetId) {
    for (const group of bootstrap.targetGroups) {
      const target = group.targets.find((t) => t.id === value.targetId);
      if (target) return target.shortName ?? target.name;
    }
    return null;
  }
  void item;
  return null;
}

/** The ordered target entries of an item's axis, for grouping. */
export function axisEntries(
  item: ItemDefinitionData,
  bootstrap: BootstrapData,
): { id: string; name: string }[] {
  if (item.targetGroupId) {
    const group: TargetGroupData | undefined = bootstrap.targetGroups.find(
      (g) => g.id === item.targetGroupId,
    );
    return (group?.targets ?? []).map((t) => ({ id: t.id, name: t.shortName ?? t.name }));
  }
  if (item.targetPlatformAxis === "grade") {
    return bootstrap.masters.grades.map((g) => ({ id: g.id, name: g.name ?? g.id }));
  }
  return [];
}

/** One 課程 of the grade axis (Issue #319): the stage's name as
 *  the grade master records it, or null for the grades that
 *  carry none, and its grades in the axis's order. */
export interface GradeStageGroup {
  stage: string | null;
  entries: { id: string; name: string }[];
}

/**
 * The grade axis's 課程 groups, read from the grade master's
 * own stage data (Issue #319) rather than from the grades'
 * positions. Null when no grade of the axis carries a stage —
 * a school without 課程 data shows no 課程 headings at all.
 * Grades sharing a stage form one group, the groups in the
 * order their first grade appears and the grades in the axis's
 * order within each; when only some grades carry a stage, the
 * ones that carry none gather in a last group whose stage is
 * null, so they never read as part of the group above them.
 */
export function gradeStageGroups(
  entries: { id: string; name: string }[],
  bootstrap: BootstrapData,
): GradeStageGroup[] | null {
  const stageOf = new Map<string, string>();
  for (const grade of bootstrap.masters.grades) {
    const stage = typeof grade.stage === "string" ? grade.stage.trim() : "";
    if (stage) stageOf.set(grade.id, stage);
  }
  if (!entries.some((entry) => stageOf.has(entry.id))) return null;
  const groups: GradeStageGroup[] = [];
  const unstaged: { id: string; name: string }[] = [];
  for (const entry of entries) {
    const stage = stageOf.get(entry.id);
    if (!stage) {
      unstaged.push(entry);
      continue;
    }
    let group = groups.find((g) => g.stage === stage);
    if (!group) {
      group = { stage, entries: [] };
      groups.push(group);
    }
    group.entries.push(entry);
  }
  if (unstaged.length > 0) groups.push({ stage: null, entries: unstaged });
  return groups;
}

/**
 * The transposed table's reading of a view (Issue #45; DESIGN
 * schedule 4.8: layout=transposed ＋ the view's target axis):
 * the rows are the members of one target axis, the columns are
 * the days, and each cell is that target's daily value — the
 * same per-target DailyValue the rows tables group into one
 * cell under 4.8.2, ungrouped here because each row is one
 * target already. The axis is the first of the view's daily
 * items that ranges over an axis (the prototype's reading),
 * whether or not any target is registered on it yet — an axis
 * with no targets yet is still the view's axis, and the table
 * says so instead of claiming the view has no axis item;
 * daily items on that same axis are drawn with it, and items
 * on another axis — or on none — cannot be rows of this table
 * and are named under it instead of being dropped silently.
 */
export interface TransposedModel {
  /** The item whose axis the rows are. */
  axisItem: ItemDefinitionData;
  /** The row axis's name （部活動 / 学年 / …). */
  axisLabel: string;
  /** The rows, in the axis's own order. */
  entries: { id: string; name: string }[];
  /** The daily-item columns drawn in the cells: the ones whose
   *  items range over the row axis. */
  shown: { column: ViewColumnData; item: ItemDefinitionData }[];
  /** The view's other daily items, not drawn in this table. */
  others: ItemDefinitionData[];
}

export function transposedModel(
  bootstrap: BootstrapData,
  columns: ViewColumnData[],
): TransposedModel | null {
  const daily = [...columns]
    .sort((a, b) => a.sort - b.sort)
    .filter((c) => c.sourceKind === "daily_item")
    .map((column) => ({
      column,
      item: bootstrap.itemDefinitions.find((i) => i.id === column.itemDefinitionId) ?? null,
    }))
    .filter((x): x is { column: ViewColumnData; item: ItemDefinitionData } => x.item !== null);
  const axis = daily.find(
    ({ item }) => item.targetGroupId !== null || item.targetPlatformAxis !== null,
  );
  if (!axis) return null;
  const onAxis = (item: ItemDefinitionData) =>
    item.targetGroupId === axis.item.targetGroupId &&
    item.targetPlatformAxis === axis.item.targetPlatformAxis;
  const group = axis.item.targetGroupId
    ? bootstrap.targetGroups.find((g) => g.id === axis.item.targetGroupId)
    : null;
  return {
    axisItem: axis.item,
    axisLabel: group?.name ?? (axis.item.targetPlatformAxis === "grade" ? "学年" : axis.item.name),
    entries: axisEntries(axis.item, bootstrap),
    shown: daily.filter(({ item }) => onAxis(item)),
    others: daily.filter(({ item }) => !onAxis(item)).map(({ item }) => item),
  };
}

/** The target ids one event record names as its targets — the
 *  platform keeps them as target references ({ axis, id } /
 *  { axis: "app", app, axisKey, id }), and the transposed table
 *  reads the ids alone: a target's id is unique across axes. */
export function eventTargetIds(event: Record<string, unknown>): string[] {
  const targets = event["targets"];
  if (!Array.isArray(targets)) return [];
  const ids: string[] = [];
  for (const target of targets) {
    if (typeof target !== "object" || target === null) continue;
    const id = (target as Record<string, unknown>)["id"];
    if (typeof id === "string") ids.push(id);
  }
  return ids;
}

/**
 * The parts of one daily_item cell. Values that belong to targets are
 * grouped with the shared pure functions of Issue #32
 * (groupSameValues / formatGroupedValues, DESIGN schedule 4.8.2)
 * unless the column switches grouping off; values without a target
 * are listed plainly.
 */
/** One part of a daily_item cell, with the text style of the
 *  value (or of the group's values) it stands for (Issue #250),
 *  and the badge it wears (Issue #251). */
export interface DailyCellPart {
  text: string;
  style: EntryStyle;
  badge: BadgeDefinitionData | null;
}

export function dailyCellParts(
  day: RangeDayData,
  column: ViewColumnData,
  bootstrap: BootstrapData,
): string[] {
  return dailyCellStyledParts(day, column, bootstrap).map((p) => p.text);
}

export function hasDailyBase(item: ItemDefinitionData) {
  return (
    isGradeLunch(item) ||
    (item.key === "dismissal" && item.targetPlatformAxis === "grade") ||
    (item.key === "bus" && !!item.targetGroupId)
  );
}

function displayRows(day: RangeDayData, item: ItemDefinitionData, bootstrap: BootstrapData) {
  const stored = day.dailyValues.filter((v) => v.itemDefinitionId === item.id);
  if (isGradeLunch(item)) return lunchDisplayRows(stored, axisEntries(item, bootstrap));
  const base = plainDailyValue(day, item);
  if (!hasDailyBase(item) || !base || stored.length === 1) return stored;
  const overrides = stored.filter((row) => row !== base);
  for (const entry of axisEntries(item, bootstrap)) {
    if (dailyValueForTarget(day, item, entry.id)) continue;
    const targetRef = targetRefForTarget(item, bootstrap, entry.id);
    if (targetRef) overrides.push({ ...base, targetRef });
  }
  return overrides;
}

/** The parts of one daily_item cell, each with its style. The
 *  grouping of Issue #32 never spans two styles (Issue #250):
 *  targets whose values agree but whose styles differ stand in
 *  separate groups — 「1年 14:30／2年 14:30」 with only the second
 *  bold — so the axis entries are grouped within runs of one
 *  style, each run through the shared grouping as before. */
export function dailyCellStyledParts(
  day: RangeDayData,
  column: ViewColumnData,
  bootstrap: BootstrapData,
): DailyCellPart[] {
  const item = bootstrap.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
  if (!item) return [];
  const values = displayRows(day, item, bootstrap);
  if (values.length === 0) return [];
  const plain = values.filter((v) => targetNameOf(v, item, bootstrap) === null);
  const targeted = values.filter((v) => targetNameOf(v, item, bootstrap) !== null);
  const parts: DailyCellPart[] = plain.map((v) => ({
    text: dailyValueText(v, item),
    style: dailyValueStyleOf(v),
    badge: badgeDefinitionOf(bootstrap, dailyValueBadgeIdOf(v)),
  }));
  if (targeted.length > 0) {
    const byTarget = new Map<
      string,
      { text: string; style: EntryStyle; badge: BadgeDefinitionData | null }
    >();
    for (const v of targeted) {
      const name = targetNameOf(v, item, bootstrap);
      if (name)
        byTarget.set(name, {
          text: dailyValueText(v, item),
          style: dailyValueStyleOf(v),
          badge: badgeDefinitionOf(bootstrap, dailyValueBadgeIdOf(v)),
        });
    }
    const entries = axisEntries(item, bootstrap)
      .filter((e) => byTarget.has(e.name))
      .map((e) => ({
        name: e.name,
        value: byTarget.get(e.name)?.text ?? null,
        style: byTarget.get(e.name)?.style ?? PLAIN_ENTRY_STYLE,
        badge: byTarget.get(e.name)?.badge ?? null,
      }));
    // Targets the axis list does not know keep their own line.
    const known = new Set(entries.map((e) => e.name));
    for (const [name, cell] of byTarget) {
      if (!known.has(name))
        entries.push({ name, value: cell.text, style: cell.style, badge: cell.badge });
    }
    let run: typeof entries = [];
    const flush = () => {
      if (run.length === 0) return;
      const style = (run[0] as (typeof entries)[number]).style;
      const badge = (run[0] as (typeof entries)[number]).badge;
      if (column.lineBreakParts) {
        // One part per group (Issue #240): the groups stand as
        // their own parts, so the join below puts each on its
        // own line and no "／" appears.
        for (const g of groupSameValues(run, { groupSameValues: column.groupSameValues })) {
          parts.push({ text: `${g.label} ${g.value}`, style, badge });
        }
      } else {
        parts.push({
          text: formatGroupedValues(run, { groupSameValues: column.groupSameValues }),
          style,
          badge,
        });
      }
      run = [];
    };
    for (const entry of entries) {
      if (
        run.length > 0 &&
        (!entryStylesEqual((run[0] as typeof entry).style, entry.style) ||
          !badgesEqual((run[0] as typeof entry).badge, entry.badge))
      )
        flush();
      run.push(entry);
    }
    flush();
  }
  return parts.filter((p) => p.text !== "");
}

/**
 * The text of one daily_item cell: the parts joined by "／", or —
 * a column that asks for it (Issue #240) — one part per line,
 * joined by newlines, which SegmentedText (cellText.tsx) draws
 * as lines of their own.
 */
export function dailyCellText(
  day: RangeDayData,
  column: ViewColumnData,
  bootstrap: BootstrapData,
): string {
  return dailyCellParts(day, column, bootstrap).join(column.lineBreakParts ? "\n" : "／");
}

/** The text of one duty cell: the holders' names, by slot. */
export function dutyCellText(
  day: RangeDayData,
  column: ViewColumnData,
  bootstrap: BootstrapData,
): string {
  const assignments = day.dutyAssignments.filter(
    (a) => a.dutyDefinitionId === column.dutyDefinitionId,
  );
  if (assignments.length === 0) return "";
  const slotOrder = ["am", "pm", "all_day", "week"];
  const sorted = [...assignments].sort(
    (a, b) => slotOrder.indexOf(a.slot) - slotOrder.indexOf(b.slot),
  );
  return sorted
    .map((a) => {
      const name = staffName(bootstrap, a.personId);
      if (a.slot === "am") return `午前 ${name}`;
      if (a.slot === "pm") return `午後 ${name}`;
      return name;
    })
    .join("／");
}

/** A staff member's display name; an empty cell reads （未定）. */
export function staffName(bootstrap: BootstrapData, personId: string | null): string {
  if (!personId) return "（未定）";
  return bootstrap.masters.staff.find((s) => s.id === personId)?.name ?? personId;
}

const ABSENCE_KIND_LABELS: Record<string, string> = {
  business_trip: "出張",
  training: "研修",
  leave: "休暇",
  other: "不在",
};

/** The display label of an absence kind (出張 / 研修 / 休暇). */
export function absenceKindLabel(kind: string | null): string {
  return (kind && ABSENCE_KIND_LABELS[kind]) || "不在";
}

/** The display label of a duty slot: 午前 / 午後 / 週 / ○限. An
 *  all-day slot carries no label — it is the unmarked case. */
export function slotLabel(slot: string): string {
  if (slot === "am") return "午前";
  if (slot === "pm") return "午後";
  if (slot === "week") return "週";
  if (slot === "all_day") return "";
  return `${slot}限`;
}

/**
 * One line of a duty cell (Issue #38): the holder's name, the
 * swapped mark when a change was applied to the row (origin
 * "swap" — the table shows that a change happened, never the
 * history itself, DESIGN schedule 4.7.1), and the warning text
 * when a derived conflict touches the assignment. A conflict from
 * a not-yet-confirmed absence says so （仮の…), so a tentative
 * absence is told apart from a confirmed one (DESIGN-AUTH-TENANCY
 * 4.6). An applicable cell with no assignment stands as its own
 * line, marked 未割当.
 */
export interface DutyCellLine {
  assignmentId: string | null;
  /** The staff member who holds it; null for an unassigned line
   *  and for a holder who is not staff. */
  personId: string | null;
  slot: string;
  text: string;
  swapped: boolean;
  warning: string | null;
}

export function dutyCellLines(
  day: RangeDayData,
  column: ViewColumnData,
  bootstrap: BootstrapData,
  conflicts: DutyConflictData[],
): DutyCellLine[] {
  const cellConflicts = conflicts.filter(
    (c) => c.dutyDefinitionId === column.dutyDefinitionId && c.date === day.date,
  );
  const warningFor = (assignmentId: string): string | null => {
    const conflict = cellConflicts.find(
      (c) => c.assignmentId === assignmentId || c.otherAssignmentId === assignmentId,
    );
    if (!conflict) return null;
    if (conflict.kind === "double") return "当番が二重です";
    if (conflict.kind === "absence") {
      const label = absenceKindLabel(conflict.absenceKind);
      return conflict.certainty === "tentative"
        ? `仮の${label}と重なっています`
        : `${label}と重なっています`;
    }
    return null;
  };
  const slotOrder = ["am", "pm", "all_day", "week"];
  const assignments = [...day.dutyAssignments]
    .filter((a) => a.dutyDefinitionId === column.dutyDefinitionId)
    .sort((a, b) => slotOrder.indexOf(a.slot) - slotOrder.indexOf(b.slot));
  const lines: DutyCellLine[] = assignments.map((a) => {
    const prefix = a.slot === "am" ? "午前 " : a.slot === "pm" ? "午後 " : "";
    return {
      assignmentId: a.id,
      personId: a.personId,
      slot: a.slot,
      text: `${prefix}${staffName(bootstrap, a.personId)}`,
      swapped: a.origin === "swap",
      warning: warningFor(a.id),
    };
  });
  for (const conflict of cellConflicts) {
    if (conflict.kind !== "unassigned") continue;
    if (lines.some((line) => line.slot === conflict.slot)) continue;
    const label = slotLabel(conflict.slot);
    lines.push({
      assignmentId: null,
      personId: null,
      slot: conflict.slot,
      text: label,
      swapped: false,
      warning: "未割当です",
    });
  }
  return lines;
}

/** The text of one event_category cell: the events it is given,
 *  in the order they stand. Which of the day's events those are
 *  is the column's own narrowing (cells' eventColumnEvents:
 *  no provisional entries, no kind a sibling column claims),
 *  applied by every caller — the read-only tables included;
 *  absence records are not events and are never among them. */
export function eventCellLines(day: RangeDayData, showTime = true): string[] {
  return eventCellStyledLines(day, showTime).map((line) => line.text);
}

/** The same lines with each event's text style (Issue #250):
 *  a styled line draws in its colour / bold, its text unchanged.
 *  Each line carries the event's badge too (Issue #251),
 *  resolved against the bootstrap's definitions. */
export function eventCellStyledLines(
  day: RangeDayData,
  showTime = true,
  bootstrap?: BootstrapData,
): DailyCellPart[] {
  return day.events.map((e) => ({
    text: `${eventTimeText(e, showTime)}${eventTitle(e)}`,
    style: entryStyleOf(e),
    badge: bootstrap ? badgeDefinitionOf(bootstrap, entryBadgeIdOf(e)) : null,
  }));
}

/** The span of one event record, from its startsOn / endsOn.
 *  Null when the record carries no usable span (a month-precision
 *  or undecided event never reaches a day's events, so what is
 *  here is day / range precision). */
export function eventSpan(event: Record<string, unknown>): { start: string; end: string } | null {
  const origin = stringField(event, "movedFrom");
  if (event["movementOrigin"] && origin) return { start: origin, end: origin };
  const start = stringField(event, "startsOn");
  const end = stringField(event, "endsOn");
  if (!start || !end || end < start) return null;
  return { start, end };
}

/** Whole days from one date to another (negative when the
 *  second date is the earlier one). Dates are YYYY-MM-DD text,
 *  so the count is a plain UTC day difference. */
export function dayDiff(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

/**
 * The record of an event moved by drag & drop (Issue #50;
 * DESIGN schedule 6.2-4.1): the same record with its span
 * shifted so the grabbed day lands on the drop day. The whole
 * span moves — a multi-day event keeps its length — and every
 * other field (time, assignees, and the revision the update is
 * offered against) is the record's own, untouched. Null when
 * there is nothing to move: the record carries no usable span,
 * or the drop day is the grabbed day itself.
 */
export function movedEventRecord(
  event: Record<string, unknown>,
  grabDate: string,
  dropDate: string,
): Record<string, unknown> | null {
  if (event["movementOrigin"]) return null;
  const span = eventSpan(event);
  if (!span) return null;
  const delta = dayDiff(grabDate, dropDate);
  if (delta === 0) return null;
  return { ...event, startsOn: addDays(span.start, delta), endsOn: addDays(span.end, delta) };
}

/** The span of one absence record, from its fromDate / toDate. */
export function absenceSpan(
  absence: Record<string, unknown>,
): { start: string; end: string } | null {
  const origin = stringField(absence, "movedFrom");
  if (absence["movementOrigin"] && origin) return { start: origin, end: origin };
  const start = stringField(absence, "fromDate");
  const end = stringField(absence, "toDate");
  if (!start || !end || end < start) return null;
  return { start, end };
}

/** The record of an absence moved by drag & drop (Issue #267,
 *  論点5 — a period drawn across its days moves as a whole, the
 *  absence's like the event's): the same record with its
 *  fromDate / toDate shifted so the grabbed day lands on the
 *  drop day. Null when there is nothing to move. */
export function movedAbsenceRecord(
  absence: Record<string, unknown>,
  grabDate: string,
  dropDate: string,
): Record<string, unknown> | null {
  if (absence["movementOrigin"]) return null;
  const span = absenceSpan(absence);
  if (!span) return null;
  const delta = dayDiff(grabDate, dropDate);
  if (delta === 0) return null;
  return { ...absence, fromDate: addDays(span.start, delta), toDate: addDays(span.end, delta) };
}

/**
 * Lane assignment for one week's period bars (Issue #43): bars
 * that overlap in time may not share a lane, so each bar takes
 * the first lane whose last bar has ended before it starts.
 * Bars are read in span order — earlier start first, the longer
 * span first on a tie — so the assignment is stable from week
 * to week for a bar that crosses a week boundary only in that
 * each week packs its own lanes; a bar keeps no lane across
 * weeks. Returns each bar's lane index by bar id, and the lane
 * count the week needs.
 */
export function barLanes(
  bars: { id: string; start: string; end: string }[],
  weekStart: string,
): { laneOf: Map<string, number>; laneCount: number } {
  const sorted = [...bars].sort((a, b) =>
    a.start !== b.start
      ? a.start < b.start
        ? -1
        : 1
      : a.end !== b.end
        ? a.end > b.end
          ? -1
          : 1
        : 0,
  );
  const laneEnds: string[] = [];
  const laneOf = new Map<string, number>();
  for (const bar of sorted) {
    const clampedStart = bar.start < weekStart ? weekStart : bar.start;
    let lane = laneEnds.findIndex((end) => end < clampedStart);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(bar.end);
    } else {
      laneEnds[lane] = bar.end;
    }
    laneOf.set(bar.id, lane);
  }
  return { laneOf, laneCount: laneEnds.length };
}

// ---- week timeline (Issue #44) -------------------------------------

/**
 * The week timeline's axis settings (DESIGN schedule 4.8.1 L5:
 * 縦軸の範囲と目盛りは layout_params で設定でき、時限軸モードも
 * 選べる), read from the view's layout_params:
 * - `axis`: "period" selects the period axis （時限軸モード);
 *   anything else is the clock axis.
 * - `startTime` / `endTime`: "HH:MM" bounds of the clock axis
 *   (a numeric `startHour` / `endHour` reads as that hour). The
 *   defaults are the prototype's 7:00–19:00; an end at or before
 *   the start falls back to the defaults rather than drawing an
 *   empty axis.
 * - `intervalMinutes`: the axis step （目盛り） and the unit a
 *   slot selection covers — 15, 30 or 60, defaulting to 30.
 * The design names the parameters but not their keys; these keys
 * are this implementation's reading of them.
 */
export interface TimelineConfig {
  axis: "time" | "period";
  startMinutes: number;
  endMinutes: number;
  intervalMinutes: number;
}

export function timelineConfig(view: ViewDefinitionData): TimelineConfig {
  const params = view.layoutParams ?? {};
  const timeParam = (key: string, hourKey: string): number | null => {
    const text = params[key];
    if (typeof text === "string" && isValidTimeString(text)) return timeToMinutes(text);
    const hour = params[hourKey];
    if (typeof hour === "number" && Number.isInteger(hour) && hour >= 0 && hour <= 23) {
      return hour * 60;
    }
    return null;
  };
  let startMinutes = timeParam("startTime", "startHour") ?? 7 * 60;
  let endMinutes = timeParam("endTime", "endHour") ?? 19 * 60;
  if (endMinutes <= startMinutes) {
    startMinutes = 7 * 60;
    endMinutes = 19 * 60;
  }
  const interval = params["intervalMinutes"];
  return {
    axis: params["axis"] === "period" ? "period" : "time",
    startMinutes,
    endMinutes,
    intervalMinutes:
      typeof interval === "number" && [15, 30, 60].includes(interval) ? interval : 30,
  };
}

/** "480" minutes after midnight as a padded "08:00" — the shape
 *  a record's clock time is stored in. */
export function minutesToTimeText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** A record's CalendarTime, when it carries one in a known
 *  shape (events and absences both carry `time`). */
export function recordTime(record: Record<string, unknown>): CalendarTime | null {
  const time = record["time"];
  if (typeof time !== "object" || time === null) return null;
  const t = time as Record<string, unknown>;
  if (t["kind"] === "all_day") return { kind: "all_day" };
  if (t["kind"] === "half_day" && (t["half"] === "am" || t["half"] === "pm")) {
    return { kind: "half_day", half: t["half"] };
  }
  if (t["kind"] === "clock" && typeof t["startsAt"] === "string") {
    return {
      kind: "clock",
      startsAt: t["startsAt"],
      endsAt: typeof t["endsAt"] === "string" ? t["endsAt"] : null,
    };
  }
  if (t["kind"] === "periods" && typeof t["from"] === "number" && typeof t["to"] === "number") {
    return { kind: "periods", from: t["from"], to: t["to"] };
  }
  if (t["kind"] === "leave_slots" && Array.isArray(t["slotIds"])) {
    const hours = (v: unknown): number | null =>
      typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null;
    const start = (v: unknown): string | null =>
      typeof v === "string" && isValidTimeString(v) ? v : null;
    return {
      kind: "leave_slots",
      slotIds: (t["slotIds"] as unknown[]).filter((id): id is string => typeof id === "string"),
      hoursBefore: hours(t["hoursBefore"]),
      hoursAfter: hours(t["hoursAfter"]),
      startsBefore: start(t["startsBefore"]),
      startsAfter: start(t["startsAfter"]),
    };
  }
  return null;
}

/**
 * One band of a day pattern, as the timeline's period axis reads
 * it: every period the pattern carries — the morning band (0)
 * and the after-school band (99) included, where the detail
 * modal's 時限指定 offers only the lesson periods (DESIGN
 * schedule 4.2: period_no 0=朝, 1..N, 99=放課後）. A band always
 * carries its clock times in the master shape; a hand-made
 * record without them keeps nulls and can still be a row, it
 * just cannot place clock-timed entries or seed a clock draft.
 */
export interface DayPeriodBand {
  period: number;
  label: string;
  startsAt: string | null;
  endsAt: string | null;
}

function defaultBandLabel(period: number): string {
  if (period === 0) return "朝";
  if (period === 99) return "放課後";
  return `${period}限`;
}

/** The period bands of the pattern in force on one day: the
 *  day's own day pattern (its dayScheduleId), falling back to
 *  the school's first pattern for a day that names none — the
 *  prototype's reading, and the only pattern a day without a
 *  schedule can be read against. */
export function dayPeriodBands(bootstrap: BootstrapData, day: RangeDayData): DayPeriodBand[] {
  const scheduleId =
    typeof day.day["dayScheduleId"] === "string" ? (day.day["dayScheduleId"] as string) : null;
  const pattern =
    bootstrap.masters.dayPatterns.find((p) => p.id === scheduleId) ??
    bootstrap.masters.dayPatterns[0];
  const periods = pattern?.["periods"];
  if (!Array.isArray(periods)) return [];
  const bands: DayPeriodBand[] = [];
  for (const entry of periods) {
    if (typeof entry !== "object" || entry === null) continue;
    const p = entry as Record<string, unknown>;
    if (typeof p["period"] !== "number") continue;
    const period = p["period"] as number;
    bands.push({
      period,
      label: typeof p["label"] === "string" ? (p["label"] as string) : defaultBandLabel(period),
      startsAt:
        typeof p["startsAt"] === "string" && isValidTimeString(p["startsAt"] as string)
          ? (p["startsAt"] as string)
          : null,
      endsAt:
        typeof p["endsAt"] === "string" && isValidTimeString(p["endsAt"] as string)
          ? (p["endsAt"] as string)
          : null,
    });
  }
  return bands.sort((a, b) => a.period - b.period);
}

/**
 * The period axis's rows for one week: the union of the days'
 * bands, in period order — one day's pattern may differ from
 * another's (a shortened day mid-week), and the axis still has
 * to stand as one set of rows. A row's label and clock times are
 * the first day's band that carries the period.
 */
export function weekPeriodRows(bootstrap: BootstrapData, days: RangeDayData[]): DayPeriodBand[] {
  const byPeriod = new Map<number, DayPeriodBand>();
  for (const day of days) {
    for (const band of dayPeriodBands(bootstrap, day)) {
      if (!byPeriod.has(band.period)) byPeriod.set(band.period, band);
    }
  }
  return [...byPeriod.values()].sort((a, b) => a.period - b.period);
}

/**
 * The clock span (minutes after midnight) one entry occupies on
 * its day, or null when it has no clock placement — an all-day
 * or half-day entry, or a periods entry whose periods the day's
 * pattern does not carry. A periods entry spans its first
 * period's start to its last period's end; a clock entry with
 * no end stands for one hour, the prototype's reading.
 */
export function entryClockSpan(
  record: Record<string, unknown>,
  bands: DayPeriodBand[],
  leaveSlots?: readonly LeaveSlotLike[],
): { start: number; end: number } | null {
  const time = recordTime(record);
  if (!time) return null;
  if (time.kind === "leave_slots") {
    const ranges = leaveSlotsRangesOf(time, bands, leaveSlots);
    if (!ranges || ranges.length === 0) return null;
    return {
      start: timeToMinutes(ranges[0]!.startsAt),
      end: timeToMinutes(ranges[ranges.length - 1]!.endsAt),
    };
  }
  if (time.kind === "clock") {
    if (!isValidTimeString(time.startsAt)) return null;
    const start = timeToMinutes(time.startsAt);
    const end =
      time.endsAt && isValidTimeString(time.endsAt) ? timeToMinutes(time.endsAt) : start + 60;
    return { start, end: Math.max(end, start + 1) };
  }
  if (time.kind === "periods") {
    const from = bands.find((b) => b.period === time.from);
    const to = bands.find((b) => b.period === time.to) ?? from;
    if (!from?.startsAt || !to?.endsAt) return null;
    return { start: timeToMinutes(from.startsAt), end: timeToMinutes(to.endsAt) };
  }
  return null;
}

/**
 * The period-axis row one entry belongs to on its day, or null
 * when it has no period placement (it then stands in the all-day
 * band): a periods entry in its first period's row; a clock or
 * half-day entry in the first period it overlaps, by the shared
 * derivation (calendarTimeToPeriods) over the day's own pattern
 * — the bands' clock times, the morning and after-school bands
 * included, so an early entry can land in 朝 and a late one in
 * 放課後. This is the 「その日の日課に従って並ぶ」 reading: the
 * pattern is the day's, never the week's first day's.
 */
export function entryPeriod(
  record: Record<string, unknown>,
  bands: DayPeriodBand[],
  leaveSlots?: readonly LeaveSlotLike[],
): number | null {
  const time = recordTime(record);
  if (!time || time.kind === "all_day") return null;
  if (time.kind === "periods") {
    return bands.some((b) => b.period === time.from) ? time.from : null;
  }
  const periodTimes = bands
    .filter((b): b is DayPeriodBand & { startsAt: string; endsAt: string } =>
      Boolean(b.startsAt && b.endsAt),
    )
    .map((b) => ({ period: b.period, startsAt: b.startsAt, endsAt: b.endsAt }));
  if (time.kind === "leave_slots") {
    const ranges = leaveSlotsRangesOf(time, bands, leaveSlots);
    const first = ranges?.[0];
    if (!first) return null;
    const covered = calendarTimeToPeriods(
      { kind: "clock", startsAt: first.startsAt, endsAt: first.endsAt },
      periodTimes,
    );
    return covered[0] ?? null;
  }
  const covered = calendarTimeToPeriods(time, periodTimes);
  return covered[0] ?? null;
}

/**
 * The clock ranges a leave_slots entry covers on its day
 * (Issue #202): the slots' own ranges plus the added hours,
 * widened over the day's span — the bands' earliest start and
 * latest end — when no start was recorded for them. Null when
 * the slots master was not handed over (a caller that does not
 * read it), so the entry simply takes no timeline placement.
 */
function leaveSlotsRangesOf(
  time: LeaveSlotsTime,
  bands: DayPeriodBand[],
  leaveSlots: readonly LeaveSlotLike[] | undefined,
): { startsAt: string; endsAt: string }[] | null {
  if (!leaveSlots) return null;
  const timed = bands
    .filter((b): b is DayPeriodBand & { startsAt: string; endsAt: string } =>
      Boolean(b.startsAt && b.endsAt),
    )
    .map((b) => ({ period: b.period, startsAt: b.startsAt, endsAt: b.endsAt }));
  return leaveSlotsClockRanges(time, leaveSlots, leaveSlotsDaySpan(timed));
}

/**
 * Lane assignment for one day's timed blocks (Issue #44): blocks
 * that overlap in time may not share a lane, so each block takes
 * the first lane whose last block has ended by its start — the
 * prototype's side-by-side placement, and the same greedy rule
 * as the calendar grid's barLanes, over minutes instead of
 * dates. Blocks are read in span order (earlier start first, the
 * longer span first on a tie) so the assignment is stable.
 * Returns each block's lane index by id, and the lane count.
 */
export function timeLanes(blocks: { id: string; start: number; end: number }[]): {
  laneOf: Map<string, number>;
  laneCount: number;
} {
  const sorted = [...blocks].sort((a, b) =>
    a.start !== b.start ? a.start - b.start : b.end - a.end,
  );
  const laneEnds: number[] = [];
  const laneOf = new Map<string, number>();
  for (const block of sorted) {
    let lane = laneEnds.findIndex((end) => end <= block.start);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(block.end);
    } else {
      laneEnds[lane] = block.end;
    }
    laneOf.set(block.id, lane);
  }
  return { laneOf, laneCount: Math.max(1, laneEnds.length) };
}

/** The text of one day_attribute cell: the day's own attributes. */
export function dayAttributeText(day: RangeDayData): string {
  const parts: string[] = [];
  const label = stringField(day.day, "dayTypeLabel");
  const dayType = stringField(day.day, "dayType");
  if (label) parts.push(label);
  else if (dayType && DAY_TYPE_LABELS[dayType]) parts.push(DAY_TYPE_LABELS[dayType] as string);
  const note = stringField(day.day, "note");
  if (note) parts.push(note);
  return parts.join(" ");
}

/** The column's header label. */
export function columnLabel(column: ViewColumnData, bootstrap: BootstrapData): string {
  if (column.sourceKind === "daily_item") {
    return bootstrap.itemDefinitions.find((i) => i.id === column.itemDefinitionId)?.name ?? "項目";
  }
  if (column.sourceKind === "event_category") return "行事";
  if (column.sourceKind === "day_attribute") return "日の種別";
  // A duty column is headed by its definition's own name — the
  // school's word for the duty (日番 / 日直 / 週番…, DESIGN
  // schedule 4.7) — now that getBootstrap returns the definitions
  // (Issue #38). The generic 当番 remains the fallback for a
  // column whose definition is not in the bootstrap.
  return bootstrap.dutyDefinitions.find((d) => d.id === column.dutyDefinitionId)?.name ?? "当番";
}

/** This month's undecided / month-precision events (scenario 9):
 *  the groups whose month is the anchor's month, plus the fully
 *  undecided group (month null), which every month shows. */
/** The school year (April–March) a date belongs to. */
export function schoolYearOf(date: string): number {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  return month >= 4 ? year : year - 1;
}

/**
 * The window the confirmation queue reads pending events over
 * (Issue #39): the previous, current and next school years,
 * whole. The platform's range read matches an undecided event
 * only when the range covers its whole school year, so the
 * window is built from school years, not from days around
 * today; a tentative event outside these three years is not in
 * the queue (it still shows in its month table, as tentative).
 */
export function pendingRange(today: string): { from: string; to: string } {
  const year = schoolYearOf(today);
  return { from: `${year - 1}-04-01`, to: `${year + 2}-03-31` };
}

export function undecidedForMonth(range: RangeData, anchor: string): Record<string, unknown>[] {
  const month = anchor.slice(0, 7);
  const out: Record<string, unknown>[] = [];
  for (const group of range.undecided) {
    if (group.month === month || group.month === null) out.push(...group.events);
  }
  return out;
}

export type { RangeData };

// ---- cell input (Issue #35) ----------------------------------------

/**
 * Name matching for person-led entries, ported from the prototype's
 * server/src/logic.ts: names compare equal once every blank —
 * half-width or full-width — is removed. The prototype compared
 * typed text against the people list exactly this way; DESIGN
 * schedule 6.4 keeps direct typing and list choice side by side,
 * and a typed name that matches nobody stays free text (6.3.1).
 * The rule itself lives in @school-manage/calendar-types since
 * Issue #317, so the title's 【名前】 frame — drawn by the screen
 * and the issued documents alike — matches the roster exactly
 * the way typed names do.
 */
export { normalizeName };

/** The staff member a typed name refers to, or null when no staff
 *  name matches after blank-stripping. */
export function matchStaffByName(name: string, staff: MasterEntry[]): MasterEntry | null {
  const wanted = normalizeName(name);
  if (wanted === "") return null;
  return staff.find((s) => typeof s.name === "string" && normalizeName(s.name) === wanted) ?? null;
}

/** The kind template of one subject kind and kind code, if the
 *  school has one (getBootstrap returns them sorted by sort). */
export function templateForKind(
  bootstrap: BootstrapData,
  subjectKind: "event" | "absence",
  kindCode: string,
): KindTemplateData | null {
  return (
    bootstrap.kindTemplates.find((t) => t.subjectKind === subjectKind && t.kindCode === kindCode) ??
    null
  );
}

/** A staff member's display name (the id itself when unknown). */
export function staffNameOf(bootstrap: BootstrapData, staffId: string): string {
  return bootstrap.masters.staff.find((s) => s.id === staffId)?.name ?? staffId;
}

/** Whether a column is the 〆切 column, where the tasks stand
 *  (Issue #380): an event-list item under the deadline kind's
 *  template, or — in a school that dropped the template — under the
 *  kind's own key. */
export function isDeadlineColumn(
  column: Pick<ViewColumnData, "sourceKind" | "itemDefinitionId">,
  bootstrap: Pick<BootstrapData, "itemDefinitions" | "kindTemplates">,
): boolean {
  if (column.sourceKind !== "daily_item") return false;
  const item = bootstrap.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
  if (item?.valueType !== "event_list") return false;
  return (
    item.key === "deadline" ||
    bootstrap.kindTemplates.some((t) => t.key === item.key && t.kindCode === "deadline")
  );
}

/**
 * The absence kind template a provisional entry belongs to, if
 * the record is one (PR #75 review, 推奨 3): an entry typed into
 * a trip / leave column that is not (yet) a real absence — a
 * placeholder name standing in for the person, or a trip known
 * only by its title — is held as an event of kind "other" whose
 * kindLabel names the absence template it was typed under (see
 * buildFreeTextEntry / buildTitleOnlyEntry in cells.tsx). It is
 * not an absence, so it never takes part in duty-conflict
 * derivation (#31); it becomes one only when the placeholder is
 * rewritten with a roster name.
 */
export function provisionalTemplateOf(
  event: Record<string, unknown>,
  bootstrap: BootstrapData,
): KindTemplateData | null {
  if (stringField(event, "kind") !== "other") return null;
  const label = stringField(event, "kindLabel");
  if (!label) return null;
  return (
    bootstrap.kindTemplates.find((t) => t.subjectKind === "absence" && t.name === label) ?? null
  );
}

/** The free-text person name a provisional entry carries, if it
 *  carries one (the placeholder-name shape); a title-only entry
 *  has no free-text assignee. */
export function freeTextNameOf(event: Record<string, unknown>): string | null {
  const assignees = event["assignees"];
  if (!Array.isArray(assignees)) return null;
  for (const assignee of assignees) {
    if (typeof assignee !== "object" || assignee === null) continue;
    const record = assignee as Record<string, unknown>;
    if (record["kind"] === "free_text" && typeof record["name"] === "string") {
      return record["name"];
    }
  }
  return null;
}

/** How a provisional entry reads in its own column: a named
 *  entry reads the way a roster-matched absence of its kind
 *  does — the name, the purpose （件名） and the place in
 *  brackets, each part left out when it is missing (Issue #200:
 *  「名前 件名（場所）」) — or, for a title-only entry, the title
 *  itself, as before. The place is the location master's name
 *  when the entry points at one, else its free-text location. */
export function provisionalLineText(
  event: Record<string, unknown>,
  bootstrap?: BootstrapData,
): string {
  // An undecided role entry (Issue #204) reads by its role's
  // name, the way a named entry reads by its person's: the
  // person is not decided, so the post stands in for them until
  // the detail screen settles who goes.
  const roleName = bootstrap ? roleAssigneeNameOf(event, bootstrap) : null;
  const name = freeTextNameOf(event) ?? roleName;
  if (name === null) return eventTitle(event);
  const purpose = stringField(event, "purpose");
  const locationId = stringField(event, "locationId");
  const location =
    (locationId ? bootstrap?.locations.find((l) => l.id === locationId)?.name : undefined) ??
    stringField(event, "locationText");
  const head = purpose ? `${name} ${purpose}` : name;
  return location ? `${head}（${location}）` : head;
}

/**
 * The cell line of one absence record, led the way its kind
 * template prescribes (DESIGN schedule 6.3.1): a leave is led by
 * the holder's name with its classification — 「取得者名 分類1日」
 * for a whole day (Issue #345), 「取得者名 分類2h」 for whole hours
 * by the clock (Issue #348), 「取得者名（分類）」 for any other time —
 * and a trip shows the person's name together with the
 * trip's purpose. A record in the restricted shape (no purpose
 * field, the leave privacy rule) simply shows less.
 */
export function absenceLineText(
  absence: Record<string, unknown>,
  bootstrap: BootstrapData,
  showTime = true,
): string {
  const staffId = stringField(absence, "staffId");
  const name = staffId ? staffNameOf(bootstrap, staffId) : "（不明）";
  return absenceLineTextWithName(absence, bootstrap, name, showTime);
}

/** What a person-led absence line (a leave) says around the name. */
export interface PersonLineParts {
  /** The leading time with its closing blank (「12:55〜16:40 」), or
   *  "" for a whole day and in a view that hides times. */
  time: string;
  /** The classification as the line words it (「年休1日」「年休⑤」
   *  「年休2h」「年休」), or "" when the reader may not see it. */
  label: string;
  /** The line sets the label in （） after the name. */
  bracketed: boolean;
}

/**
 * The parts absenceLineTextWithName composes a person-led line
 * from, for a surface that sets them out differently (the
 * staff-room board gathers leaves by them, Issue #386). Null for
 * an absence whose kind is not led by the person alone.
 */
export function personLineParts(
  absence: Record<string, unknown>,
  bootstrap: BootstrapData,
  showTime = true,
): PersonLineParts | null {
  const kind = stringField(absence, "kind") ?? "";
  if (templateForKind(bootstrap, "absence", kind)?.displaySource !== "person") return null;
  const subdivision = stringField(absence, "subdivisionKey");
  // The line shows the school's word for the classification,
  // not the stored key (Issue #36): the platform's subdivision
  // definitions ride along in the bootstrap for exactly this.
  const word =
    subdivision &&
    (bootstrap.absenceSubdivisions.find((s) => s.code === kind && s.key === subdivision)?.label ??
      subdivision);
  // A leave taken by slots (Issue #202) reads as the name and
  // the composed slots text, without brackets: 「山田 1h＋年休
  // ②③」. A record in the restricted shape holds no
  // subdivisionKey; the classification's name is then replaced
  // by the generic word, the marks and the added hours
  // unchanged — 「山田 1h＋休暇②③」 (Issue #203 論点6).
  const time = recordTime(absence);
  if (time?.kind === "leave_slots") {
    return {
      time: showTime ? leaveSlotsTimePrefix(time, bootstrap.leaveSlots) : "",
      label: leaveSlotsDisplayText(time, bootstrap.leaveSlots, word || "休暇"),
      bracketed: false,
    };
  }
  const prefix = absenceTimeText(absence, showTime);
  if (!word) return { time: prefix, label: "", bracketed: false };
  // A whole day off reads as the name and 「年休1日」, without
  // brackets, so the name stands alone at the head and takes its
  // frame (Issue #345). The record's own time decides, not the
  // prefix: a view that hides times has no prefix for a timed
  // leave either.
  if (time === null || time.kind === "all_day") {
    return { time: prefix, label: `${word}1日`, bracketed: false };
  }
  // A leave taken by the hour reads as the name and 「年休2h」, so
  // its name takes the frame too (Issue #348) — again by the
  // record's own time. A time that is not whole hours by the clock
  // (13:25〜16:40, no end, a half day, periods) is never converted:
  // it keeps its brackets.
  const hours = clockWholeHours(time);
  if (hours !== null) return { time: prefix, label: `${word}${hours}h`, bracketed: false };
  return { time: prefix, label: word, bracketed: true };
}

/** The cell line of one absence under a name the caller supplies:
 *  a group of absences entered together under one role reads
 *  with the participants' names joined (Issue #204, Araki's
 *  decision F), composed exactly as a single absence's line is
 *  composed around its one name. The line is led by the
 *  absence's time when the view shows times (Issue #225), the
 *  way an event's line is led by its own: the time stands in
 *  the time column and the names line up under each other. A
 *  group's members share one group key, which carries the
 *  time itself, so a gathered line's time is every member's
 *  time — the time shows exactly when all members share it. */
export function absenceLineTextWithName(
  absence: Record<string, unknown>,
  bootstrap: BootstrapData,
  name: string,
  showTime = true,
): string {
  const parts = personLineParts(absence, bootstrap, showTime);
  if (parts) {
    const { time, label, bracketed } = parts;
    if (label === "") return `${time}${name}`;
    return bracketed ? `${time}${name}（${label}）` : `${time}${name} ${label}`;
  }
  const kind = stringField(absence, "kind") ?? "";
  const template = templateForKind(bootstrap, "absence", kind);
  const purpose = stringField(absence, "purpose");
  const prefix = absenceTimeText(absence, showTime);
  if (template?.displaySource === "person_title") {
    // Name, purpose, and the place in brackets (Issue #177):
    // 田中先生 県教研大会（県庁）. Either text may be missing.
    const location = stringField(absence, "location");
    const head = purpose ? `${name} ${purpose}` : name;
    return location ? `${prefix}${head}（${location}）` : `${prefix}${head}`;
  }
  return `${prefix}${purpose ?? name}`;
}

// ---- roles (Issue #204) --------------------------------------------

/** The school's roles, in their display order. The bootstrap
 *  carries them as the platform's master records; an older
 *  bootstrap without them reads as none. */
export function rolesOf(bootstrap: BootstrapData): RoleData[] {
  return [...(bootstrap.roles ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
}

/** The school's role assignments, as the bootstrap carries them. */
export function roleAssignmentsOf(bootstrap: BootstrapData): RoleAssignmentData[] {
  return bootstrap.roleAssignments ?? [];
}

/** One role by id, or null. */
export function roleById(bootstrap: BootstrapData, roleId: string): RoleData | null {
  return rolesOf(bootstrap).find((r) => r.id === roleId) ?? null;
}

/** A role's display name (its id when the master is gone). */
export function roleNameOf(bootstrap: BootstrapData, roleId: string): string {
  return roleById(bootstrap, roleId)?.name ?? roleId;
}

/** The active role a typed name refers to — by its name or its
 *  short form, blanks stripped the way staff names match — or
 *  null. A retired role is not a candidate: it has left the
 *  choices, as it leaves the settings screen's. */
export function matchRoleByName(name: string, bootstrap: BootstrapData): RoleData | null {
  const wanted = normalizeName(name);
  if (wanted === "") return null;
  return (
    rolesOf(bootstrap).find(
      (r) =>
        r.active !== false &&
        (normalizeName(r.name) === wanted || normalizeName(r.shortName) === wanted),
    ) ?? null
  );
}

/** Whether an assignment's period covers a day. */
export function roleAssignmentCoversOn(assignment: RoleAssignmentData, date: string): boolean {
  return assignment.fromDate <= date && (assignment.toDate === null || date <= assignment.toDate);
}

/** The staff who hold a role on a day, in assignment order. */
export function roleHoldersOn(bootstrap: BootstrapData, roleId: string, date: string): string[] {
  const seen = new Set<string>();
  const holders: string[] = [];
  for (const assignment of roleAssignmentsOf(bootstrap)) {
    if (assignment.roleId !== roleId) continue;
    if (!roleAssignmentCoversOn(assignment, date)) continue;
    if (seen.has(assignment.staffId)) continue;
    seen.add(assignment.staffId);
    holders.push(assignment.staffId);
  }
  return holders;
}

/** Whether a staff member holds a role on a day. */
export function isRoleHolderOn(
  bootstrap: BootstrapData,
  roleId: string,
  staffId: string,
  date: string,
): boolean {
  return roleHoldersOn(bootstrap, roleId, date).includes(staffId);
}

/**
 * The participant choices for an entry under a role (Issue
 * #204): every active staff member, the day's holders first —
 * marked as holders — in the roster's order after them. The
 * pre-check follows Araki's decision E: exactly one holder is
 * checked from the start; with several holders, nobody is.
 */
export function participantCandidates(
  bootstrap: BootstrapData,
  roleId: string,
  date: string,
): { staffId: string; name: string; isHolder: boolean; checked: boolean }[] {
  const holders = roleHoldersOn(bootstrap, roleId, date);
  const holderSet = new Set(holders);
  const active = bootstrap.masters.staff.filter((s) => s["active"] !== false);
  const ordered = [
    ...active.filter((s) => holderSet.has(s.id)),
    ...active.filter((s) => !holderSet.has(s.id)),
  ];
  const preCheck = holders.length === 1 ? holders[0] : null;
  return ordered.map((s) => ({
    staffId: s.id,
    name: typeof s.name === "string" ? s.name : s.id,
    isHolder: holderSet.has(s.id),
    checked: s.id === preCheck,
  }));
}

/** The role id an event names as an assignee, if it names one
 *  (the undecided shape of Issue #204). */
export function roleAssigneeIdOf(event: Record<string, unknown>): string | null {
  const assignees = event["assignees"];
  if (!Array.isArray(assignees)) return null;
  for (const assignee of assignees) {
    if (typeof assignee !== "object" || assignee === null) continue;
    const record = assignee as Record<string, unknown>;
    if (record["kind"] === "role" && typeof record["roleId"] === "string") {
      return record["roleId"];
    }
  }
  return null;
}

/** The role's name an undecided role entry reads by. */
export function roleAssigneeNameOf(
  event: Record<string, unknown>,
  bootstrap: BootstrapData,
): string | null {
  const roleId = roleAssigneeIdOf(event);
  return roleId === null ? null : roleNameOf(bootstrap, roleId);
}

/** The key two absences share for display when they stand
 *  together in one line: their content — kind, subdivision,
 *  purpose, place, time and certainty — compared with the
 *  surrounding blanks trimmed (Issue #226, 論点1). How the
 *  absences were entered no longer matters: a group entered
 *  together under one role (Issue #204, decision F) shares its
 *  content and so its line, and so do absences imported or
 *  entered one by one whose content happens to agree. A member
 *  edited apart on its own no longer shares the key, so it
 *  leaves the group line and stands on its own, exactly as
 *  decided. An absence without a purpose never joins a line —
 *  there is no shared 件名 to read the line by — and neither
 *  does a leave (論点4): only absences carrying a purpose,
 *  such as trips, gather. A missing certainty reads as
 *  confirmed, the way the detail screen reads it. */
function absenceGroupKey(absence: Record<string, unknown>): string | null {
  if (stringField(absence, "kind") === "leave") return null;
  const purpose = stringField(absence, "purpose")?.trim() ?? "";
  if (purpose === "") return null;
  // The text style stands in the key (Issue #250): a line is
  // drawn in one style, so absences whose styles differ never
  // gather — each style stands on its own line, exactly as a
  // different 件名 would part them.
  const style = entryStyleOf(absence);
  return [
    stringField(absence, "kind") ?? "",
    stringField(absence, "subdivisionKey") ?? "",
    purpose,
    stringField(absence, "location")?.trim() ?? "",
    JSON.stringify(absence["time"] ?? null),
    stringField(absence, "certainty") ?? "confirmed",
    style.textColor ?? "",
    style.bold ? "bold" : "",
    style.cancelled ? "cancelled" : "",
    style.movement?.label ?? "",
    // The badge stands in the key too (Issue #251): a gathered
    // line wears one badge, so absences whose badges differ
    // never gather, exactly as a different style parts them.
    entryBadgeIdOf(absence) ?? "",
  ].join("\n");
}

/** One display entry of a day's absences: a single absence, or
 *  a group entered together under one role, gathered into one
 *  line (decision F). */
export interface AbsenceDisplayEntry {
  /** The member the line opens and orders by: the group's
   *  first member, in participant order. */
  record: Record<string, unknown>;
  members: Record<string, unknown>[];
  text: string;
  /** The line's text style (Issue #250): the first member's —
   *  a gathered line's members all share it, the style standing
   *  in the group key. */
  style: EntryStyle;
  /** The line's badge (Issue #251): the first member's —
   *  a gathered line's members all share it, the badge standing
   *  in the group key as the style does. */
  badge: BadgeDefinitionData | null;
}

/**
 * A day's absences as display entries: absences whose content
 * agrees (same kind, subdivision, 件名・場所・時間 and
 * certainty — Issue #226) stand together in one entry whose
 * line joins their names with ・, in the input's candidate
 * order (the day's holders first, then roster order). The
 * judgment is per day: the caller hands over one day's
 * absences, so a multi-day absence joins a line on each day
 * its content agrees with a colleague's that day, and stands
 * alone on the days it does not. The entry stands where its
 * first member stands, so the day's saved entry order (Issue
 * #178) reads the group as one line, ordered by its first
 * member. Every other absence stands alone, in place.
 */
export function absenceDisplayEntries(
  absences: Record<string, unknown>[],
  bootstrap: BootstrapData,
  date: string,
  showTime = true,
  splitByPeriod = false,
): AbsenceDisplayEntry[] {
  // The span drawing (Issue #267) reads a gathered line across
  // its days, so a table that draws it gathers only absences
  // that also share their period: a colleague joining for part
  // of a trip stands on a line of their own those days, and the
  // trip's own line runs on unbroken. Every other table keeps
  // the per-day gathering as decided (Issue #226).
  const keyOf = (absence: Record<string, unknown>): string | null => {
    const key = absenceGroupKey(absence);
    if (key === null || !splitByPeriod) return key;
    return `${key}\n${stringField(absence, "fromDate") ?? ""}~${stringField(absence, "toDate") ?? ""}`;
  };
  const staffOrder = new Map(bootstrap.masters.staff.map((s, i) => [s.id, i]));
  const memberOrder = (absence: Record<string, unknown>): number => {
    const roleId = stringField(absence, "roleId");
    const staffId = stringField(absence, "staffId");
    if (roleId !== null && staffId !== null && isRoleHolderOn(bootstrap, roleId, staffId, date)) {
      return -1000 + (staffOrder.get(staffId) ?? 0);
    }
    return staffOrder.get(staffId ?? "") ?? 9999;
  };
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const absence of absences) {
    const key = keyOf(absence);
    if (key === null) continue;
    const members = groups.get(key) ?? [];
    members.push(absence);
    groups.set(key, members);
  }
  const entries: AbsenceDisplayEntry[] = [];
  const emitted = new Set<string>();
  for (const absence of absences) {
    const key = keyOf(absence);
    const members = key === null ? undefined : groups.get(key);
    if (!members || members.length < 2) {
      entries.push({
        record: absence,
        members: [absence],
        text: absenceLineText(absence, bootstrap, showTime),
        style: entryStyleOf(absence),
        badge: badgeDefinitionOf(bootstrap, entryBadgeIdOf(absence)),
      });
      continue;
    }
    if (emitted.has(key as string)) continue;
    emitted.add(key as string);
    const ordered = [...members].sort((a, b) => memberOrder(a) - memberOrder(b));
    const first = ordered[0] as Record<string, unknown>;
    const names = ordered
      .map((m) => {
        const staffId = stringField(m, "staffId");
        return staffId ? staffNameOf(bootstrap, staffId) : "（不明）";
      })
      .join("・");
    entries.push({
      record: first,
      members: ordered,
      text: absenceLineTextWithName(first, bootstrap, names, showTime),
      style: entryStyleOf(first),
      badge: badgeDefinitionOf(bootstrap, entryBadgeIdOf(first)),
    });
  }
  return entries;
}

/** The daily value of one item for one axis target, if set. */
export function dailyValueForTarget(
  day: RangeDayData,
  item: ItemDefinitionData,
  targetId: string,
): DailyValueData | undefined {
  return day.dailyValues.find(
    (v) =>
      v.itemDefinitionId === item.id && (v.targetId === targetId || v.targetRef?.id === targetId),
  );
}

/** The daily value of one item with no target, if set. */
export function plainDailyValue(
  day: RangeDayData,
  item: ItemDefinitionData,
): DailyValueData | undefined {
  return day.dailyValues.find(
    (v) => v.itemDefinitionId === item.id && v.targetId === null && v.targetRef === null,
  );
}

/** The write-side target reference for one axis entry of an item:
 *  an app-axis member names its target group; a platform-axis
 *  member names the axis itself (schedule/src/dailyValues/types). */
export function targetRefForTarget(
  item: ItemDefinitionData,
  bootstrap: BootstrapData,
  targetId: string,
): TargetRefData | null {
  if (item.targetGroupId) {
    const group = bootstrap.targetGroups.find((g) => g.id === item.targetGroupId);
    if (!group) return null;
    return { axis: "app", app: "schedule", axisKey: group.key, id: targetId };
  }
  if (item.targetPlatformAxis) {
    const axis = item.targetPlatformAxis;
    if (
      axis === "grade" ||
      axis === "class" ||
      axis === "special_needs_class" ||
      axis === "staff" ||
      axis === "room"
    ) {
      return { axis, id: targetId };
    }
  }
  return null;
}
