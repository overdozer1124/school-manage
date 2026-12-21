import { z } from "zod";

/**
 * How an entry that covers several days stands in the rows
 * tables (Issue #267). The server places such an entry on every
 * day of its period, so a table that only listed each day's
 * entries would repeat 「修学旅行」 on the 13th, the 14th and the
 * 15th with nothing tying them together. The school picks one of
 * three drawings in its settings (ODN's decision, 2026-12-19:
 * 「abc全て実装して表示の仕方を後から選べるようにする」, chosen
 * per school):
 *
 * - "arrow" （案A）: the name on the first day, and an arrow
 *   from under it down to the last day.
 * - "frame" （案B）: a frame over the period's cells, the name
 *   standing in it in vertical writing.
 * - "line" （案C, the default）: a coloured line down the
 *   cell's left edge through the period, the first day reading
 *   「修学旅行 13日〜15日」 and the later days the name again,
 *   small and quiet.
 *
 * Every drawing is made cell by cell: each day's cell draws its
 * own piece of the line, arrow or frame, so a row of any height
 * joins the next without measuring, and the screen and the
 * printed document share the one model below. The rules that
 * make the pieces line up live here, in one place:
 *
 * - A spanning entry stands first in its cell, ahead of the
 *   time order (#228) and the hand order (#178), and every one
 *   holds a lane — the same lane on every day of its period, as
 *   the calendar's bars hold theirs — so the drawings of two
 *   spanning entries never cross and the entries after them move
 *   down (and right of the drawings) instead of being covered
 *   (ODN, 2026-12-19: 「期間の予定は先頭に置きますが、矢印と文字が
 *   重ならないように下に来る文字をその分ずらしたいです。また、期間の
 *   予定が複数ある場合も次にくる期間の予定をずらしてください」).
 * - A period that starts before the table's first day or runs
 *   past its last day says so on the edge day, so a month or a
 *   week boundary never reads as the period's own start or end.
 */
export const spanStyleSchema = z.enum(["arrow", "frame", "line"]);
export type SpanStyle = z.infer<typeof spanStyleSchema>;

export const SPAN_STYLES: readonly SpanStyle[] = ["line", "arrow", "frame"];

/** The default drawing: 案C, the one the Issue recommended. */
export const DEFAULT_SPAN_STYLE: SpanStyle = "line";

/** A stored drawing read back: one of the three, or the
 *  default for anything else (no settings row, an unknown word). */
export function parseSpanStyle(value: unknown): SpanStyle {
  const parsed = spanStyleSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_SPAN_STYLE;
}

/** The settings screen's words for each drawing. */
export const SPAN_STYLE_LABELS: Record<SpanStyle, string> = {
  line: "左端の縦線",
  arrow: "矢印",
  frame: "縦書きの枠",
};

export const SPAN_STYLE_NOTES: Record<SpanStyle, string> = {
  line: "セルの左端に線を引き、初日に「修学旅行 13日〜15日」と書きます。2日目からは線の横に小さく名前を出します。",
  arrow: "初日の名前に下線を引き、先頭から終了日まで矢印を伸ばします。",
  frame: "期間全体を囲み、枠に余裕があれば縦書きの名前を繰り返します。",
};

/** A period of whole days, both ends included. */
export interface SpanPeriod {
  from: string;
  to: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function dateField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && DATE.test(value) ? value : null;
}

/** An event's period when it covers more than one day: day or
 *  range precision with an end after its start. A month or an
 *  undecided event never stands on a day, so it is never one. */
export function eventSpanPeriod(record: Record<string, unknown>): SpanPeriod | null {
  if (record["movementOrigin"]) return null;
  const precision = record["datePrecision"];
  if (precision === "month" || precision === "undecided") return null;
  const from = dateField(record, "startsOn");
  const to = dateField(record, "endsOn");
  if (from === null || to === null || to <= from) return null;
  return { from, to };
}

/** An absence's period when it covers more than one day. */
export function absenceSpanPeriod(record: Record<string, unknown>): SpanPeriod | null {
  if (record["movementOrigin"]) return null;
  const from = dateField(record, "fromDate");
  const to = dateField(record, "toDate");
  if (from === null || to === null || to <= from) return null;
  return { from, to };
}

/**
 * The period of one cell line, when the line spans: an event's
 * own period, or — for an absence line, which may gather several
 * absences of one content into one line (#204, #226) — the
 * period its members share. Members whose periods differ make
 * the line's text change from day to day, so such a line is
 * left to repeat on each day as before (the gathering is done
 * per day first, and the line is drawn across days only when it
 * is the same line on all of them).
 */
export function lineSpanPeriod(
  kind: "event" | "absence",
  members: readonly Record<string, unknown>[],
): SpanPeriod | null {
  if (members.length === 0) return null;
  const periodOf = kind === "event" ? eventSpanPeriod : absenceSpanPeriod;
  const first = periodOf(members[0] as Record<string, unknown>);
  if (first === null) return null;
  for (const member of members.slice(1)) {
    const period = periodOf(member);
    if (period === null || period.from !== first.from || period.to !== first.to) return null;
  }
  return first;
}

/** The key that names one spanning line across its days: its
 *  kind and its members' ids. */
export function lineSpanKey(
  kind: "event" | "absence",
  members: readonly Record<string, unknown>[],
): string {
  const ids = members
    .map((m) => (typeof m["id"] === "string" ? (m["id"] as string) : ""))
    .sort()
    .join(",");
  return `${kind}:${ids}`;
}

/** One spanning line as a table day holds it. */
export interface SpanItem {
  key: string;
  period: SpanPeriod;
}

/** One day's piece of a spanning line. */
export interface SpanPiece {
  key: string;
  period: SpanPeriod;
  /** The line's lane: its place among the spanning lines of the
   *  column, the same on every day it covers. */
  lane: number;
  /** This day is the period's own first / last day. */
  isStart: boolean;
  isEnd: boolean;
  /** The period starts before the table's first day of it / runs
   *  past the table's last day of it. */
  startsBefore: boolean;
  endsAfter: boolean;
  /** This day's place among the table's days of the period, and
   *  how many of them the table shows. */
  shownIndex: number;
  shownCount: number;
}

/**
 * Lanes for the spanning lines of one column (or one row of the
 * transposed table), over the table's days in order. Lines are
 * taken by their first shown day — the longer first on a tie,
 * then by period and key, so the result never depends on the
 * order the days list them in — and each takes the lowest lane
 * free on all of its shown days: the calendar bars' rule.
 */
export function assignSpanLanes(dayItems: readonly (readonly SpanItem[])[]): Map<string, number> {
  const seen = new Map<string, { first: number; last: number; period: SpanPeriod }>();
  dayItems.forEach((items, index) => {
    for (const item of items) {
      const known = seen.get(item.key);
      if (known) known.last = index;
      else seen.set(item.key, { first: index, last: index, period: item.period });
    }
  });
  const order = [...seen.entries()].sort(
    ([ka, a], [kb, b]) =>
      a.first - b.first ||
      b.last - b.first - (a.last - a.first) ||
      (a.period.from < b.period.from ? -1 : a.period.from > b.period.from ? 1 : 0) ||
      (a.period.to < b.period.to ? -1 : a.period.to > b.period.to ? 1 : 0) ||
      (ka < kb ? -1 : ka > kb ? 1 : 0),
  );
  const laneEnds: number[] = [];
  const lanes = new Map<string, number>();
  for (const [key, span] of order) {
    let lane = laneEnds.findIndex((end) => end < span.first);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(span.last);
    } else {
      laneEnds[lane] = span.last;
    }
    lanes.set(key, lane);
  }
  return lanes;
}

/**
 * Each day's pieces, in lane order, for the spanning lines the
 * days list (dayItems[i] = the spanning lines of the table's i-th
 * day in this column). The pieces carry what a cell needs to draw
 * its part: the lane, whether the period starts or ends here, and
 * whether it runs on past the table's edge.
 */
export function spanPiecesByDay(dayItems: readonly (readonly SpanItem[])[]): SpanPiece[][] {
  const lanes = assignSpanLanes(dayItems);
  const shown = new Map<string, number[]>();
  dayItems.forEach((items, index) => {
    for (const item of items) {
      const list = shown.get(item.key) ?? [];
      if (list[list.length - 1] !== index) list.push(index);
      shown.set(item.key, list);
    }
  });
  return dayItems.map((items, index) => {
    const pieces: SpanPiece[] = [];
    const done = new Set<string>();
    for (const item of items) {
      if (done.has(item.key)) continue;
      done.add(item.key);
      const days = shown.get(item.key) ?? [index];
      const shownIndex = days.indexOf(index);
      pieces.push({
        key: item.key,
        period: item.period,
        lane: lanes.get(item.key) ?? 0,
        isStart: false,
        isEnd: false,
        startsBefore: false,
        endsAfter: false,
        shownIndex,
        shownCount: days.length,
      });
    }
    return pieces.sort((a, b) => a.lane - b.lane);
  });
}

/**
 * spanPiecesByDay over dated days: the dates let each piece say
 * whether the period starts or ends on its day, and whether the
 * table's first (last) day of the period is the period's own
 * first (last) day.
 */
export function spanPiecesForDates(
  dates: readonly string[],
  dayItems: readonly (readonly SpanItem[])[],
): SpanPiece[][] {
  const pieces = spanPiecesByDay(dayItems);
  const firstShown = new Map<string, string>();
  const lastShown = new Map<string, string>();
  pieces.forEach((dayPieces, index) => {
    const date = dates[index] as string;
    for (const piece of dayPieces) {
      if (!firstShown.has(piece.key)) firstShown.set(piece.key, date);
      lastShown.set(piece.key, date);
    }
  });
  return pieces.map((dayPieces, index) => {
    const date = dates[index] as string;
    return dayPieces.map((piece) => ({
      ...piece,
      isStart: date === piece.period.from,
      isEnd: date === piece.period.to,
      startsBefore: (firstShown.get(piece.key) ?? date) > piece.period.from,
      endsAfter: (lastShown.get(piece.key) ?? date) < piece.period.to,
    }));
  });
}

/** How many lanes a cell keeps for its drawings: up to its
 *  highest lane, so a lane stays put even on a day a lower lane
 *  is free. */
export function spanLaneCount(pieces: readonly SpanPiece[]): number {
  return pieces.reduce((max, piece) => Math.max(max, piece.lane + 1), 0);
}

/** A cell's lines with the spanning ones first, in lane order,
 *  and the rest after them in the order they came. */
export function spanLinesFirst<T>(
  lines: readonly T[],
  laneOf: (line: T) => number | undefined,
): { spans: T[]; rest: T[] } {
  const spans: { line: T; lane: number }[] = [];
  const rest: T[] = [];
  for (const line of lines) {
    const lane = laneOf(line);
    if (lane === undefined) rest.push(line);
    else spans.push({ line, lane });
  }
  spans.sort((a, b) => a.lane - b.lane);
  return { spans: spans.map((s) => s.line), rest };
}

/** The drawing colours by lane, when the entry has no colour
 *  of its own: two spanning entries side by side read apart. */
export const SPAN_LANE_COLORS: readonly string[] = [
  "#2f6f9f",
  "#b45309",
  "#15803d",
  "#7e22ce",
  "#be185d",
];

/** One piece's drawing colour: the entry's own text colour (a
 *  hex the caller resolved), or its lane's. */
export function spanColor(lane: number, own: string | null): string {
  return own ?? (SPAN_LANE_COLORS[lane % SPAN_LANE_COLORS.length] as string);
}

/** 「5月2日」 */
export function monthDayText(date: string): string {
  return `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
}

/** 「13日〜15日」 within one month, 「4月30日〜5月2日」 across. */
export function spanPeriodText(period: SpanPeriod): string {
  if (period.from.slice(0, 7) === period.to.slice(0, 7)) {
    return `${Number(period.from.slice(8, 10))}日〜${Number(period.to.slice(8, 10))}日`;
  }
  return `${monthDayText(period.from)}〜${monthDayText(period.to)}`;
}

/** A label a cell writes for its piece: the words, and whether
 *  they stand small and quiet (the later days of 案C, and the
 *  「まで続く」 note at a table's edge). */
export interface SpanLabel {
  text: string;
  quiet: boolean;
}

/**
 * The label one day's piece writes in its cell, by drawing, or
 * null when the drawing itself carries the day (案A's later days,
 * every day of 案B, whose name stands in the frame):
 *
 * - 案C: the first shown day 「修学旅行 13日〜15日」, the later
 *   days the name small and quiet; at the table's last day of a
 *   period that runs on, 「（5月2日まで続く）」 after the name.
 * - 案A: the first day the name; a period that started before
 *   the table names its start (「修学旅行（4月30日から）」); at
 *   the table's last day of a period that runs on, a quiet
 *   「（5月2日まで続く）」.
 */
export function spanLabel(style: SpanStyle, piece: SpanPiece, text: string): SpanLabel | null {
  const first = piece.shownIndex === 0;
  const last = piece.shownIndex === piece.shownCount - 1;
  const runsOn = last && piece.endsAfter;
  if (style === "line") {
    if (first) {
      return {
        text: `${text} ${spanPeriodText(piece.period)}${runsOn ? `（${monthDayText(piece.period.to)}まで続く）` : ""}`,
        quiet: false,
      };
    }
    return {
      text: runsOn ? `${text}（${monthDayText(piece.period.to)}まで続く）` : text,
      quiet: true,
    };
  }
  if (style === "arrow") {
    if (first) {
      const head = piece.startsBefore ? `${text}（${monthDayText(piece.period.from)}から）` : text;
      return {
        text: runsOn ? `${head}（${monthDayText(piece.period.to)}まで続く）` : head,
        quiet: false,
      };
    }
    if (runsOn) return { text: `（${monthDayText(piece.period.to)}まで続く）`, quiet: true };
    return null;
  }
  return null;
}

/** 案B's whole frame text: the name, with a mark at the edge
 *  where the period runs on past the table — ▲ / ▼ down the
 *  rows tables, ◀ / ▶ across the transposed table. */
export function spanFrameText(
  piece: SpanPiece,
  text: string,
  direction: "down" | "across" = "down",
): string {
  const [before, after] = direction === "down" ? ["▲", "▼"] : ["◀", "▶"];
  return `${piece.startsBefore ? before : ""}${text}${piece.endsAfter ? after : ""}`;
}

/** Table-local CSS anchors let the browser follow the actual row heights
 * and column widths, including in script-free print previews. */
export function spanAnchor(track: number, day: number): string {
  return `--span-${track}-${day}`;
}

export function spanFrameBounds(piece: SpanPiece, track: number, day: number, across = false) {
  const first = spanAnchor(track, day);
  const last = spanAnchor(track, day + piece.shownCount - 1);
  const offset = `2px + ${piece.lane} * 1.7em`;
  return across
    ? { left: `calc(anchor(${first} left) + 3px)`, right: `calc(anchor(${last} right) + 3px)` }
    : {
        left: `calc(anchor(${first} left) + ${offset})`,
        top: `calc(anchor(${first} top) + 3px)`,
        bottom: `calc(anchor(${last} bottom) + 3px)`,
      };
}

/** Supply whole copies. Flex wrapping moves copies that don't fit into
 * the next (clipped) column or row, independently of day boundaries. */
export function spanFrameCopies(piece: SpanPiece): number[] {
  return Array.from({ length: Math.max(4, piece.shownCount * 2) }, (_, i) => i);
}

/** The full words for a piece — the name and its period, with
 *  the edge notes — for a title or a screen reader. */
export function spanAccessibleText(piece: SpanPiece, text: string): string {
  return `${text}（${spanPeriodText(piece.period)}）`;
}
