import {
  isValidDateString,
  leaveSlotLimits,
  type DayGanttAway,
  type DayGanttEvent,
} from "@school-manage/calendar-types";
import {
  absenceKindLabel,
  absenceTimeText,
  dayPeriodBands,
  entryClockSpan,
  minutesToTimeText,
  personLineParts,
  recordTime,
  roleNameOf,
  staffNameOf,
  templateForKind,
  timeLanes,
  type DayPeriodBand,
} from "./lib";
import type { BootstrapData, DayGanttData, RangeDayData, ViewDefinitionData } from "./types";

/**
 * The one-day gantt's rules (Issue #395), apart from its drawing
 * (GanttApp.tsx): its address, its time axis, and which bar stands
 * where in whose row. The screen is there to show who is missing
 * when, so nothing that keeps a person away is ever dropped for
 * want of a time or a row: it takes the whole width, or a row of
 * its own under the roster.
 */

// ---- the address -------------------------------------------------------

/** Whether the address opens the gantt (`?gantt=1`). */
export function isGanttAddress(search: string): boolean {
  return new URLSearchParams(search).has("gantt");
}

/** The day the address names, or null (today) when it names none
 *  or one no calendar has. */
export function ganttDateOf(search: string): string | null {
  const date = new URLSearchParams(search).get("date");
  return date !== null && isValidDateString(date) ? date : null;
}

/** The address's query for the gantt of a day. The page's other
 *  parameters stay, the table to go back to among them; the
 *  board's do not. */
export function ganttSearch(search: string, date: string): string {
  const params = new URLSearchParams(search);
  params.delete("board");
  params.set("gantt", "1");
  params.set("date", date);
  return `?${params.toString()}`;
}

/** The table a day was pressed in (Issue #404): its view, and the
 *  date its period is read from. */
export interface TablePlace {
  viewId: string;
  anchor: string;
}

/** The address's query with the table written into it, for the
 *  tables' screen to open on again. */
export function tableSearch(search: string, { viewId, anchor }: TablePlace): string {
  const params = new URLSearchParams(search);
  params.set("view", viewId);
  params.set("anchor", anchor);
  return `?${params.toString()}`;
}

/** The table the address names; null for what it does not name,
 *  or names as no calendar has it. */
export function tablePlaceOf(search: string): { [K in keyof TablePlace]: string | null } {
  const params = new URLSearchParams(search);
  const anchor = params.get("anchor");
  return {
    viewId: params.get("view"),
    anchor: anchor !== null && isValidDateString(anchor) ? anchor : null,
  };
}

/** The view the tables' screen opens on: the one named, or the
 *  first on the list when that is not (or no longer) on it.
 *  Archived views are not on the list (Issue #87). */
export function openingView(
  views: readonly ViewDefinitionData[],
  viewId: string | null,
): ViewDefinitionData | null {
  const listed = views.filter((v) => !v.isArchived);
  return listed.find((v) => v.id === viewId) ?? listed[0] ?? null;
}

/** The address without the table: read once, it would only go
 *  stale as the reader moves on. */
export function withoutTablePlace(pathname: string, search: string): string {
  return hrefWithout(pathname, search, ["view", "anchor"]);
}

/** The way back to the tables' screen. */
export function ganttExitHref(pathname: string, search: string): string {
  return hrefWithout(pathname, search, ["gantt", "date"]);
}

function hrefWithout(pathname: string, search: string, keys: readonly string[]): string {
  const params = new URLSearchParams(search);
  for (const key of keys) params.delete(key);
  const rest = params.toString();
  return rest ? `${pathname}?${rest}` : pathname;
}

// ---- the model ---------------------------------------------------------

/** The axis's usual ends, in minutes: 8:00 to 17:00. */
export const GANTT_START = 8 * 60;
export const GANTT_END = 17 * 60;
const NOON = 12 * 60;
const MIDNIGHT = 24 * 60;

export interface GanttAxis {
  start: number;
  end: number;
}

/** What a bar stands for; each has its own look. */
export type GanttTone = "event" | "leave" | "trip";

export interface GanttBar {
  id: string;
  tone: GanttTone;
  start: number;
  end: number;
  /** It takes the whole width: a whole day, or a time that cannot
   *  be placed on the axis. */
  whole: boolean;
  /** Its end is not known. */
  open: boolean;
  /** 「開始〜終了 題名」, as the bar shows it. */
  text: string;
  /** Everything the tooltip and a screen reader say. */
  full: string;
  cancelled: boolean;
  lane: number;
}

export interface GanttRow {
  id: string;
  name: string;
  bars: GanttBar[];
  lanes: number;
  /** Away at some time of the day. */
  away: boolean;
}

export interface GanttModel {
  axis: GanttAxis;
  events: GanttRow;
  /** Everyone: the whole roster in its order, then whoever is away
   *  without being on it — those with a bar that day first
   *  (busyFirst). */
  staff: GanttRow[];
  /** How many people are away in each hour of the axis. */
  awayByHour: { start: number; count: number }[];
  /** The day's lesson periods, for the axis's second line. */
  periods: { label: string; start: number; end: number }[];
}

/** Where a time stands before the axis is known: null ends run to
 *  the axis's own. */
interface Placement {
  start: number | null;
  end: number | null;
  whole: boolean;
  open: boolean;
}

const WHOLE: Placement = { start: null, end: null, whole: true, open: false };

/** 「08:10」 as the leave slots' lines write it, 「8:10」. */
const plainClock = (text: string) => text.replace(/\b0(\d:\d\d)/g, "$1");
const clock = (minutes: number) => plainClock(minutesToTimeText(minutes));

/**
 * Where an entry stands. A leave by slots takes the band its line
 * opens with (leaveSlotLimits), a break between two slots included.
 * A start without an end is drawn an hour long for an event, as in
 * the week timeline, but to the end of the axis for someone who is
 * away: nobody knows that they are back.
 */
function placementOf(
  entry: { time: unknown },
  bands: DayPeriodBand[],
  bootstrap: BootstrapData,
  away: boolean,
): Placement {
  const record = { time: entry.time };
  const time = recordTime(record);
  if (!time || time.kind === "all_day") return WHOLE;
  if (time.kind === "half_day") {
    return time.half === "am"
      ? { ...WHOLE, end: NOON, whole: false }
      : { ...WHOLE, start: NOON, whole: false };
  }
  const span =
    time.kind === "leave_slots"
      ? leaveSlotLimits(time, bootstrap.leaveSlots)
      : entryClockSpan(record, bands);
  if (!span) return WHOLE;
  const start = Math.min(Math.max(span.start, 0), MIDNIGHT - 1);
  const end = Math.min(Math.max(span.end, start + 1), MIDNIGHT);
  const open = time.kind === "clock" && !time.endsAt;
  return { start, end: open && away ? null : end, whole: false, open };
}

/** The leading time of a bar, and what the tooltip adds to it. */
function timeWords(
  entry: { time: unknown },
  placed: Placement,
  untimed: string,
): { time: string; hint: string } {
  const time = recordTime({ time: entry.time });
  if (!time) return { time: untimed, hint: untimed ? "" : "時刻の指定なし" };
  if (time.kind === "all_day") return { time: "終日", hint: "" };
  if (time.kind === "periods") {
    const hint =
      placed.start !== null && placed.end !== null
        ? `${clock(placed.start)}〜${clock(placed.end)}`
        : "時刻を特定できません";
    return { time: absenceTimeText({ time: entry.time }).trimEnd(), hint };
  }
  if (time.kind === "leave_slots") return { time: "", hint: "" };
  return {
    time: plainClock(absenceTimeText({ time: entry.time })).trimEnd(),
    hint: placed.open ? "終了時刻の指定なし" : "",
  };
}

type Draft = Omit<GanttBar, "start" | "end" | "lane"> & { placed: Placement };

const words = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" ");
const withHints = (text: string, ...hints: string[]) => {
  const said = hints.filter(Boolean).join("、");
  return said ? `${text}（${said}）` : text;
};

function eventDraft(event: DayGanttEvent, bands: DayPeriodBand[], bootstrap: BootstrapData): Draft {
  const placed = placementOf(event, bands, bootstrap, false);
  const { time, hint } = timeWords(event, placed, "");
  const text = words(time, event.cancelled ? "【中止】" : null, event.title);
  return {
    id: `event:${event.id}`,
    tone: "event",
    whole: placed.whole,
    open: placed.open,
    text,
    full: withHints(text, hint),
    cancelled: event.cancelled,
    placed,
  };
}

/** A leave in the words of its line in the tables (「8:10〜9:10
 *  年休1h」「年休1日」), without the name the row already gives. One
 *  whose classification the reader may not see reads 「休暇」. */
function leaveText(away: DayGanttAway, bootstrap: BootstrapData): string {
  const record = { kind: "leave", time: away.time, subdivisionKey: away.subdivisionKey };
  const parts = personLineParts(record, bootstrap);
  const time = parts ? parts.time : absenceTimeText(record);
  return words(plainClock(time).trimEnd(), parts?.label || "休暇");
}

function awayDraft(away: DayGanttAway, bands: DayPeriodBand[], bootstrap: BootstrapData): Draft {
  const placed = placementOf(away, bands, bootstrap, true);
  const { time, hint } = timeWords(away, placed, "終日");
  const leave = away.kind === "leave";
  const kind =
    templateForKind(bootstrap, "absence", away.kind)?.name ?? absenceKindLabel(away.kind);
  const place = away.location ? `（${away.location}）` : "";
  const text = leave ? leaveText(away, bootstrap) : words(time, `${away.title || kind}${place}`);
  return {
    id: `away:${away.id}`,
    tone: leave ? "leave" : "trip",
    whole: placed.whole,
    open: placed.open,
    text,
    full: withHints(text, leave || !away.title ? "" : kind, hint),
    cancelled: false,
    placed,
  };
}

/** The hours the day is drawn over: 8:00 to 17:00, moved out to the
 *  hour that holds everything timed. Both halves share it. */
export function ganttAxis(
  spans: readonly { start: number | null; end: number | null }[],
): GanttAxis {
  let { start, end } = { start: GANTT_START, end: GANTT_END };
  for (const span of spans) {
    // A bar without an end still needs room after its start.
    const last = span.end ?? (span.start === null ? end : Math.min(span.start + 60, MIDNIGHT));
    start = Math.min(start, Math.floor((span.start ?? start) / 60) * 60);
    end = Math.max(end, Math.ceil(last / 60) * 60);
  }
  return { start, end };
}

/** A bar's place on the axis, in percent of its width. */
export function ganttPosition(
  bar: { start: number; end: number },
  axis: GanttAxis,
): { left: number; width: number } {
  const length = axis.end - axis.start;
  return {
    left: ((bar.start - axis.start) / length) * 100,
    width: ((bar.end - bar.start) / length) * 100,
  };
}

function rowOf(id: string, name: string, drafts: readonly Draft[], axis: GanttAxis): GanttRow {
  const placed = drafts.map(({ placed, ...bar }) => ({
    ...bar,
    start: placed.start ?? axis.start,
    end: placed.end ?? axis.end,
  }));
  const { laneOf, laneCount } = timeLanes(placed);
  const bars = placed
    .map((bar) => ({ ...bar, lane: laneOf.get(bar.id) ?? 0 }))
    .sort((a, b) => a.start - b.start || a.lane - b.lane);
  return { id, name, bars, lanes: laneCount, away: bars.some((bar) => bar.tone !== "event") };
}

/** The rows holding any bar — an absence or an event, timed or whole
 *  — over the empty ones; each half keeps the order it came in, and
 *  no row is dropped (Issue #398). */
function busyFirst(rows: readonly GanttRow[]): GanttRow[] {
  return [
    ...rows.filter((row) => row.bars.length > 0),
    ...rows.filter((row) => row.bars.length === 0),
  ];
}

/** The day's shape lib's day helpers read. */
export function ganttDay(data: DayGanttData): RangeDayData {
  return {
    date: data.date,
    day: { ...data.day },
    holidays: data.holidays.map((holiday) => ({ ...holiday })),
    events: [],
    absences: [],
    entryOrder: [],
    dailyValues: [],
    dutyAssignments: [],
  };
}

export function ganttModel(data: DayGanttData, bootstrap: BootstrapData): GanttModel {
  const bands = dayPeriodBands(bootstrap, ganttDay(data));
  const events = data.events.map((event) => ({
    draft: eventDraft(event, bands, bootstrap),
    // A cancelled event still tells the school it is off, but takes
    // nobody's time.
    staffIds: event.cancelled ? [] : event.staffIds,
  }));
  const aways = data.away.map((away) => ({ away, draft: awayDraft(away, bands, bootstrap) }));
  const axis = ganttAxis([...events, ...aways].map(({ draft }) => draft.placed));

  const byStaff = new Map<string, Draft[]>();
  const others = new Map<string, { name: string; drafts: Draft[] }>();
  const give = (staffId: string, draft: Draft) => {
    byStaff.set(staffId, [...(byStaff.get(staffId) ?? []), draft]);
  };
  const giveOther = (id: string, name: string, draft: Draft) => {
    const row = others.get(id) ?? { name, drafts: [] };
    row.drafts.push(draft);
    others.set(id, row);
  };
  for (const { away, draft } of aways) {
    for (const id of away.staffIds) give(id, draft);
    for (const name of away.names) giveOther(`name:${name}`, name, draft);
    for (const id of away.roleIds) {
      giveOther(`role:${id}`, `${roleNameOf(bootstrap, id)}（担当未定）`, draft);
    }
    if (away.staffIds.length + away.names.length + away.roleIds.length === 0) {
      giveOther("nobody", "（担当未定）", draft);
    }
  }
  for (const { staffIds, draft } of events) for (const id of staffIds) give(id, draft);

  // The roster, less those who have left it — unless the day still
  // holds something of theirs.
  const roster = bootstrap.masters.staff
    .filter((member) => member["active"] !== false || byStaff.has(member.id))
    .map((member) => member.id);
  const listed = new Set(roster);
  const unlisted = [...byStaff.keys()].filter((id) => !listed.has(id));
  const staff = busyFirst([
    ...roster.map((id) => rowOf(id, staffNameOf(bootstrap, id), byStaff.get(id) ?? [], axis)),
    ...unlisted.map((id) => rowOf(id, "（名簿にない職員）", byStaff.get(id) ?? [], axis)),
    ...[...others].map(([id, { name, drafts }]) => rowOf(id, name, drafts, axis)),
  ]);

  const awayByHour: GanttModel["awayByHour"] = [];
  for (let start = axis.start; start < axis.end; start += 60) {
    const count = staff.filter((row) =>
      row.bars.some((bar) => bar.tone !== "event" && bar.start < start + 60 && bar.end > start),
    ).length;
    awayByHour.push({ start, count });
  }

  // A day without lessons is not ruled by them.
  const lessons = !["closed_day", "long_vacation"].includes(data.day.dayType);
  const periods = (lessons ? bands : []).flatMap((band) => {
    const span = entryClockSpan(
      { time: { kind: "periods", from: band.period, to: band.period } },
      bands,
    );
    if (!span) return [];
    const start = Math.max(span.start, axis.start);
    const end = Math.min(span.end, axis.end);
    return start < end ? [{ label: band.label, start, end }] : [];
  });

  return {
    axis,
    events: rowOf(
      "events",
      "行事",
      events.map(({ draft }) => draft),
      axis,
    ),
    staff,
    awayByHour,
    periods,
  };
}
