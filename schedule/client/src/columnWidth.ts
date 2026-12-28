import { isGradeLunch } from "@school-manage/calendar-types";
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import type { ItemDefinitionData, ViewColumnData, ViewDefinitionData } from "./types";
import { zoomOf } from "./zoom";

/**
 * Column widths (Issue #223): a view's columns carry a width
 * (view_columns.width_hint) that the screens now let a person
 * set — by dragging a heading's right edge on the rows table,
 * or by number on the settings screen — and that the tables
 * then honour as the column's width, not a hint.
 *
 * How the width is honoured: a view in which no column has a
 * width keeps the table's long-standing automatic layout, so a
 * table nobody has sized looks exactly as it always did. Once
 * any column of the view has a width, the rows tables lay out
 * fixed (the .cols-fixed class): the dated column keeps its
 * width, a column with a width keeps that width, and the
 * columns without one share what is left — down to their
 * floors, never under. The sharing is named on each unsized
 * column's <col> (fixedColumnWidths below), from the width
 * the wrapper offers the table: the fixed layout's own
 * sharing hands the leftover out in equal shares and never
 * looks at a column's floor, so when another column stood
 * wide the event column fell to the common share — 89px,
 * under the 150px its time column and title floor need —
 * and its titles folded a character or two at a time (the
 * Issue #214 failure again, found in re-review). The table's
 * min-width is the dated column, the sized widths and the
 * unsized columns' floors added up (fixedTableMinWidth
 * below), so on a screen too narrow for that the wrapper
 * scrolls sideways instead of crushing the unsized columns.
 * The publications keep their own paper estimate of the same
 * values (Issue #213), unchanged.
 *
 * A width cannot go below its column's floor: an event
 * column's lines are a time column and a title with a floor
 * of four characters (Issues #212 / #214), so its floor is
 * the narrowed time column (64px), the gap and the title's
 * floor at the table's font size, plus the cell's padding —
 * 150px while the view shows times, 80px when it does not.
 * Every other column's floor is 80px — except the columns
 * whose values are short (Issue #241): a daily item of
 * choices (○ × and one-letter codes, the mark columns) and
 * a duty column (Issue #384), or a day column standing in
 * vertical writing, may go down to 24px, the width of one
 * character and the narrowed cells' padding, so a month table
 * can hold its mark columns the way a spreadsheet does. The event column and a column
 * of free text keep their own floors even in vertical
 * writing (Issue #241 review): standing a line upright does
 * not shrink what the line needs, and prose cannot be
 * crushed a character at a time (the Issue #214 failure).
 * The cap keeps a stray value from pushing the rest of the
 * table off the screen. A stored width is honoured only
 * inside these bounds, on every read as well as on every
 * save: the server accepts any width from 24px up (Issue
 * #241 論点6), and an item's kind can change under a width
 * stored earlier, so the readers below clamp what they are
 * handed rather than trust it.
 */
export const COLUMN_WIDTH_MAX = 1200;
export const COLUMN_WIDTH_FLOOR = 80;
export const EVENT_COLUMN_WIDTH_FLOOR_WITH_TIME = 150;
export const NARROW_COLUMN_WIDTH_FLOOR = 24;

/** The daily-item value types whose values are short marks:
 *  a choice shown as one symbol or a one-letter code. The
 *  rows tables centre the same items as mark columns
 *  (RowsTable's isMarkColumn, over this same rule). */
const SHORT_VALUE_TYPES = new Set(["symbol", "code", "boolean"]);

/** Whether an item's values are short marks (○ × and
 *  one-letter codes) shown one per cell. An item with targets
 *  shows one value per target ("1年 ○／2年 ×"), which reads
 *  better from the left. Lunch keeps its narrow mark column
 *  because it normally shows only the school-wide symbol. */
export function isShortValueItem(item: ItemDefinitionData | undefined): boolean {
  return (
    item !== undefined &&
    SHORT_VALUE_TYPES.has(item.valueType) &&
    item.targetGroupId === null &&
    (item.targetPlatformAxis === null || isGradeLunch(item))
  );
}

/** Whether a column may stand at the narrow floor (Issue
 *  #241): a daily item of short choices, a duty column
 *  whatever its writing (Issue #384 — narrowed, it stands its
 *  holders upright by itself, columnStandsVertical), or a day /
 *  value column standing in vertical writing. The column's
 *  kind is judged before the vertical flag (Issue #241
 *  review): an event column keeps its own floor and a free
 *  text item's column keeps the shared floor, vertical
 *  writing or not — standing their lines upright does not
 *  shrink what a line needs. */
export function columnMayStandNarrow(column: ViewColumnData, items: ItemDefinitionData[]): boolean {
  if (column.sourceKind === "event_category") return false;
  if (column.sourceKind === "duty") return true;
  if (column.sourceKind === "daily_item") {
    const item = items.find((i) => i.id === column.itemDefinitionId);
    if (isShortValueItem(item)) return true;
    if (item?.valueType === "text" || item?.valueType === "event_list") return false;
    return column.verticalWriting === true;
  }
  return column.verticalWriting === true;
}

/** Whether a column's values stand in vertical writing at the
 *  width it stands at in the table being drawn: a column put in
 *  vertical writing, or a duty column narrowed under the shared
 *  floor (Issue #384). The boundary is that floor, 80px: until
 *  Issue #384 no duty column in horizontal writing could stand
 *  under it, so every width a school has already seen keeps its
 *  horizontal lines, and it is the width at which a narrowed
 *  column's heading turns (headingStandsVertical), so the
 *  heading and the names turn together. It is judged by the
 *  column, never by each name's length: a column mixing the two
 *  writings would lose the strips' places (afternoon left,
 *  morning right). A null width is the automatic layout, which
 *  grows to fit its words. The issued document keeps the same
 *  rule (publications/render.ts, dutyStandsVerticalOnPaper). */
export function columnStandsVertical(column: ViewColumnData, width: number | null): boolean {
  if (column.verticalWriting) return true;
  return column.sourceKind === "duty" && width != null && width < COLUMN_WIDTH_FLOOR;
}

/** Whether a column's cells and heading keep the narrow side
 *  padding (theme.css's .col-narrow): the columns that may stand
 *  narrow — but a duty column only while its names stand
 *  upright, so one at an ordinary width keeps the usual padding
 *  (Issue #384). */
export function columnPadsNarrow(
  column: ViewColumnData,
  width: number | null,
  items: ItemDefinitionData[],
): boolean {
  if (column.sourceKind === "duty") return columnStandsVertical(column, width);
  return columnMayStandNarrow(column, items);
}

/** The dated column's width in the fixed layout: the width
 *  the automatic layout gives it. A <col>'s width is the
 *  column's whole width, while .date-cell's 68px (Issue #198)
 *  is its content — the cell's 10px-a-side padding stands on
 *  top of it — so the colgroup named the 68 plus the padding:
 *  88. At 68 the fixed layout squeezed the content to 48px,
 *  under the ~55px the number and weekday need (Issue #198).
 *  Issue #242 puts the period move in this column's head, and
 *  Issue #252 adds the school-year word to it: the head stands
 *  in two lines — 「2026年度」 over 「◀ 12月 ▶」 — whose
 *  wider line, the two step buttons and the month word, needs
 *  about 96px plus the cell's padding, so the column stood
 *  at 112 and the content at 92. An out-of-year month word
 *  (「2027年12月」) did not fit those 92px even with its
 *  year stacked on its own line inside the word button
 *  (PeriodNav), and on coarse pointers the step buttons grow
 *  to 32px: the column now stands at 128, and the head cell's
 *  side padding narrows to 6px (theme.css), so the content
 *  holds 116px (Issue #252 review).
 *
 *  Issue #315 makes the dated column's width a view's own
 *  setting (layout_params.dateColumnWidth, dateColumnWidthOf
 *  below). The head's step buttons have since moved to the
 *  sidebar (#291), so the head carries only the period's words,
 *  and the width a view that never set one stands at is ODN's
 *  decided default: 100px on the month-shaped tables — the
 *  automatic layout's own width for the column (.date-cell's
 *  80px content and its padding) — and 120px on the week rows
 *  below. */
export const DATE_COLUMN_WIDTH = 100;

/** The week rows table's dated column: its head's second line
 *  carries the week's span (「12/14〜12/20」), wider than a
 *  month word, so the column stands wider by default (Issues
 *  #242 / #252; 120px since Issue #315). */
export const WEEK_DATE_COLUMN_WIDTH = 120;

/** The dated column's bounds (Issue #315): the shared column
 *  floor — the date's number and weekday at 18px need about
 *  80px with the cell's padding (.date-cell) — and the columns'
 *  cap. The server holds the same range (views/types.ts). */
export const DATE_COLUMN_WIDTH_FLOOR = COLUMN_WIDTH_FLOOR;

/** The dated column's width when the view never set one: the
 *  week rows' wider default, else the month's (the month rows,
 *  the two-column table, each month block of the year table). */
export function defaultDateColumnWidth(layout: string): number {
  return layout === "week_rows" ? WEEK_DATE_COLUMN_WIDTH : DATE_COLUMN_WIDTH;
}

/** A dated column's width as it may be stored: a whole number
 *  of pixels between the floor and the cap. */
export function clampDateColumnWidth(width: number): number {
  return Math.min(COLUMN_WIDTH_MAX, Math.max(DATE_COLUMN_WIDTH_FLOOR, Math.round(width)));
}

/** The width the view sets its dated column at, or null while
 *  it sets none (Issue #315): layout_params.dateColumnWidth,
 *  inside the bounds on every read as a column's width is
 *  (effectiveColumnWidth) — a stray stored value is read back
 *  clamped, never trusted. */
export function storedDateColumnWidth(
  view: Pick<ViewDefinitionData, "layoutParams">,
): number | null {
  const raw = view.layoutParams?.["dateColumnWidth"];
  return typeof raw === "number" && Number.isFinite(raw) ? clampDateColumnWidth(raw) : null;
}

/** The width a view's dated column stands at (Issue #315): its
 *  own setting, else its layout's default. */
export function dateColumnWidthOf(
  view: Pick<ViewDefinitionData, "layout" | "layoutParams">,
): number {
  return storedDateColumnWidth(view) ?? defaultDateColumnWidth(view.layout);
}

/** The narrowest width a column may be set to: the narrow
 *  floor for the columns that may stand narrow (Issue #241),
 *  the event column's own floors, and the shared floor for
 *  the rest. */
export function minColumnWidth(
  column: ViewColumnData,
  showEventTime: boolean,
  items: ItemDefinitionData[],
): number {
  if (columnMayStandNarrow(column, items)) return NARROW_COLUMN_WIDTH_FLOOR;
  if (column.sourceKind === "event_category") {
    return showEventTime ? EVENT_COLUMN_WIDTH_FLOOR_WITH_TIME : COLUMN_WIDTH_FLOOR;
  }
  return COLUMN_WIDTH_FLOOR;
}

/** A width as it may be stored: a whole number of pixels,
 *  between the column's floor and the cap. */
export function clampColumnWidth(
  column: ViewColumnData,
  width: number,
  showEventTime: boolean,
  items: ItemDefinitionData[],
): number {
  return Math.min(
    COLUMN_WIDTH_MAX,
    Math.max(minColumnWidth(column, showEventTime, items), Math.round(width)),
  );
}

/** A column's stored width as the tables honour it: inside
 *  the column's own bounds, or null while it has none. A
 *  width stored while the column could stand narrower — the
 *  server's acceptance is one flat range (Issue #241 論点6),
 *  or the item's kind changed under the stored width — is
 *  read back at the floor, never under it (Issue #241
 *  review), so a column's kind keeps its floor on every
 *  screen without the stored value being rewritten. */
export function effectiveColumnWidth(
  column: ViewColumnData,
  showEventTime: boolean,
  items: ItemDefinitionData[],
): number | null {
  return column.widthHint == null
    ? null
    : clampColumnWidth(column, column.widthHint, showEventTime, items);
}

/** Whether a column's heading stands in vertical writing
 *  (Issue #241 論点2): a column whose values stand upright (a
 *  narrowed duty column among them, Issue #384), or a
 *  short-value column a person has narrowed under the shared
 *  floor — its heading stands upright so it still reads at
 *  that width, while the column's values stay horizontal
 *  and wrap. Widening the column back over the floor stands
 *  the heading down again. The width handed in is the width
 *  the column stands at in the table being drawn — in a
 *  fixed layout, its distributed width (fixedColumnWidths),
 *  not its stored width: a column with no width of its own
 *  that the sharing narrows under the floor stands its
 *  heading up too (Issue #241 re-review). */
export function headingStandsVertical(
  column: ViewColumnData,
  width: number | null,
  items: ItemDefinitionData[],
): boolean {
  if (columnStandsVertical(column, width)) return true;
  if (width == null || width >= COLUMN_WIDTH_FLOOR) return false;
  return isShortValueItem(items.find((i) => i.id === column.itemDefinitionId));
}

/** The width a duty column needs for two holders standing at
 *  the table's full size: two strips at the line height (the
 *  rows table's 14px at 1.5 = 21px), the gap between them,
 *  and the narrow cells' padding (3px a side) — 50px. */
export const DUTY_PAIR_FULL_WIDTH = 50;

/** Whether a duty column's holders stand tight (Issue #241
 *  re-review): two or more of them, in a column standing
 *  narrower than the pair's full-size width. Standing tight,
 *  the pair draws at a smaller size instead of wrapping to
 *  two rows — wrapped, the afternoon holder would stand over
 *  the morning one, and the places that say which holder is
 *  which (the afternoon on the left, the morning on the
 *  right, with no labels written) would be lost. A column
 *  with no width stands in the automatic layout, which grows
 *  to fit the pair at full size, so it never stands tight. */
export function dutyStandsTight(width: number | null, holders: number): boolean {
  return holders >= 2 && width != null && width < DUTY_PAIR_FULL_WIDTH;
}

/** Whether the view's tables lay out fixed: any column with a
 *  stored width — or one being dragged now — switches the
 *  whole table, so the sized columns hold their widths. */
export function columnsUseFixedLayout(
  columns: ViewColumnData[],
  overrides?: Record<string, number>,
): boolean {
  return columns.some((c) => (overrides?.[c.id] ?? c.widthHint) != null);
}

/** The narrowest a fixed-layout table of these columns may
 *  stand: the dated column, each sized column at its width,
 *  and each unsized column at its floor. The tables carry it
 *  as their min-width, so an unsized column is never squeezed
 *  under its floor — the wrapper scrolls sideways first. A
 *  width is shared by the whole school (Issue #223 論点1), so
 *  a width set wide on a desktop must not crush the remaining
 *  columns on somebody else's phone. */
export function fixedTableMinWidth(
  columns: ViewColumnData[],
  widthOf: (column: ViewColumnData) => number | null,
  showEventTime: boolean,
  items: ItemDefinitionData[],
  dateWidth: number = DATE_COLUMN_WIDTH,
  roomOf: (column: ViewColumnData) => number = () => 0,
): number {
  let total = dateWidth;
  for (const column of columns) {
    total += shownColumnWidth(column, widthOf(column), showEventTime, items, roomOf);
  }
  return total;
}

/** The least width an unsized column is given: its floor — but
 *  a duty column in horizontal writing keeps the shared floor
 *  (Issue #384). It goes under it, and turns its names upright,
 *  only when a person sets it so, never because another column
 *  was sized. */
function unsizedColumnFloor(
  column: ViewColumnData,
  showEventTime: boolean,
  items: ItemDefinitionData[],
): number {
  if (column.sourceKind === "duty" && !column.verticalWriting) return COLUMN_WIDTH_FLOOR;
  return minColumnWidth(column, showEventTime, items);
}

/** An unsized column's least width as the table shows it: its
 *  floor, plus the room its cells keep for the span drawing (Issue
 *  #267 — the lanes on the cell's left edge, which the floor's
 *  time column and title floor still need beside them). */
function shownColumnFloor(
  column: ViewColumnData,
  showEventTime: boolean,
  items: ItemDefinitionData[],
  roomOf: (column: ViewColumnData) => number,
): number {
  return unsizedColumnFloor(column, showEventTime, items) + spanRoom(column, roomOf);
}

function spanRoom(column: ViewColumnData, roomOf: (column: ViewColumnData) => number): number {
  return Math.max(0, Math.ceil(roomOf(column)));
}

/** A column's width as the fixed table shows it: a handed
 *  width inside its column's bounds, as on every other read
 *  (effectiveColumnWidth above) — a stored width under the
 *  floor counts at the floor — and never under the floor plus
 *  the span drawing's room (Issue #267): a width stored before
 *  the drawing needed the room still shows the lines whole,
 *  the table scrolling sideways instead. The stored width is
 *  not rewritten. An unsized column counts at that floor. */
function shownColumnWidth(
  column: ViewColumnData,
  width: number | null,
  showEventTime: boolean,
  items: ItemDefinitionData[],
  roomOf: (column: ViewColumnData) => number,
): number {
  if (width == null) return shownColumnFloor(column, showEventTime, items, roomOf);
  return Math.max(
    minColumnWidth(column, showEventTime, items) + spanRoom(column, roomOf),
    clampColumnWidth(column, width, showEventTime, items),
  );
}

/** The width each column of a fixed-layout table stands at,
 *  named on its <col>: a sized column at its width, an unsized
 *  one at its floor plus its share of what the wrapper leaves
 *  beyond the floors. The shares divide what is left after
 *  the dated column, the sized widths and the unsized floors
 *  themselves, in equal parts (the rounding's remainder goes
 *  a pixel at a time to the first unsized columns), so the
 *  named widths add up to the wrapper's width exactly — every
 *  unsized column keeps its floor in full, which the fixed
 *  layout's own equal sharing does not promise (see the
 *  header). When the wrapper is narrower than the table's
 *  min-width, or has not been measured yet, the target is the
 *  min-width itself: the unsized columns stand at their
 *  floors and the wrapper scrolls sideways. */
export function fixedColumnWidths(
  columns: ViewColumnData[],
  widthOf: (column: ViewColumnData) => number | null,
  showEventTime: boolean,
  availableWidth: number | null,
  items: ItemDefinitionData[],
  dateWidth: number = DATE_COLUMN_WIDTH,
  roomOf: (column: ViewColumnData) => number = () => 0,
): number[] {
  // A handed width stands inside its column's bounds, as on
  // every other read (effectiveColumnWidth above), and over the
  // span drawing's room (shownColumnWidth).
  const widths = columns.map((column) => {
    const width = widthOf(column);
    return width == null ? null : shownColumnWidth(column, width, showEventTime, items, roomOf);
  });
  const unsizedCount = widths.filter((w) => w == null).length;
  if (unsizedCount === 0) return widths as number[];
  const minTotal = fixedTableMinWidth(columns, widthOf, showEventTime, items, dateWidth, roomOf);
  const target = availableWidth == null ? minTotal : Math.max(minTotal, Math.round(availableWidth));
  const extra = target - minTotal;
  const share = Math.floor(extra / unsizedCount);
  let remainder = extra - share * unsizedCount;
  return columns.map((column, i) => {
    const sized = widths[i];
    if (sized != null) return sized;
    const bonus = remainder > 0 ? 1 : 0;
    if (remainder > 0) remainder -= 1;
    return shownColumnFloor(column, showEventTime, items, roomOf) + share + bonus;
  });
}

/**
 * A fixed table's columns with their headings' widths kept (Issue
 * #356): the width each column stands at, the table's least
 * width, and which headings stand upright. Whether a heading
 * stands upright is judged by the widths before any heading's
 * need is counted, so keeping a heading's width never turns an
 * upright one across nor one across upright. Then a column whose
 * heading stands across and would not fit is given the width its
 * words need (`needs`, headingFit's measureHeadNeeds) and no
 * more; the unsized columns left share the rest as before, and
 * one that the smaller share leaves too narrow is given its need
 * in turn. The stored widths are not rewritten.
 */
export function headedColumnWidths(
  columns: ViewColumnData[],
  widthOf: (column: ViewColumnData) => number | null,
  showEventTime: boolean,
  availableWidth: number | null,
  items: ItemDefinitionData[],
  dateWidth: number,
  needs: Readonly<Record<string, number>>,
  roomOf: (column: ViewColumnData) => number = () => 0,
): { widths: number[]; minWidth: number; upright: boolean[] } {
  const widened = new Map<string, number>();
  const shownOf = (c: ViewColumnData) => widened.get(c.id) ?? widthOf(c);
  const share = () =>
    fixedColumnWidths(columns, shownOf, showEventTime, availableWidth, items, dateWidth, roomOf);
  let widths = share();
  const upright = columns.map((c, i) => headingStandsVertical(c, widths[i] ?? null, items));
  for (;;) {
    const short = columns.filter(
      (c, i) => !upright[i] && !widened.has(c.id) && (widths[i] ?? 0) < (needs[c.id] ?? 0),
    );
    if (short.length === 0) break;
    for (const c of short) widened.set(c.id, needs[c.id] ?? 0);
    widths = share();
  }
  return {
    widths,
    minWidth: fixedTableMinWidth(columns, shownOf, showEventTime, items, dateWidth, roomOf),
    upright,
  };
}

/** The width a table's wrapper offers it, kept as the wrapper
 *  resizes: the fixed tables name their unsized columns'
 *  shares from it (fixedColumnWidths above). Null until the
 *  wrapper has been measured — and forever, in an environment
 *  with no ResizeObserver (the jsdom tests), where the tables
 *  fall back to the unsized columns' floors, the min-width's
 *  own terms. The wrapper's content width is the measure: it
 *  is the width the table's own 100% resolves against, and
 *  the table overflowing it (the sideways scroll) does not
 *  move it, so the measure never chases its own tail. */
export function useWrapperWidth(ref: RefObject<HTMLElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/** Saving one column's width from the table. The App picks the
 *  saving by the person's permissions (Issue #320): with
 *  view.layout (Admin and Editor) the width is the school's,
 *  saved on the server; without it (a Viewer) the width is the
 *  person's own, kept on this device only (personalColumnWidth).
 *  A table handed no context (the public screen) offers no
 *  handles. */
export interface ColumnResizeContext {
  onSave: (columnId: string, width: number) => Promise<void>;
  /** Saving the dated column's width (Issue #315), into the
   *  view's layout params. Without it the dated heading carries
   *  no drag edge; the view columns' edges stand as before. */
  onSaveDateWidth?: (width: number) => Promise<void>;
}

/**
 * The dated heading's edge drag (Issue #315): the same hand as
 * the view columns' (useColumnResize below) — a mouse drag on
 * the heading's right edge moves the width as the pointer
 * moves, inside the dated column's bounds, and letting go saves
 * once; a touch or pen press never starts it (the settings
 * screen's number is the touch way in). `width` is the width
 * the column stands at: the drag's own number while it moves,
 * else the view's stored or default width handed in.
 */
export function useDateColumnResize(storedWidth: number, resize: ColumnResizeContext | undefined) {
  const [override, setOverride] = useState<number | null>(null);
  const [resizing, setResizing] = useState(false);
  const dragRef = useRef<{
    startX: number;
    startWidth: number;
    width: number;
    moved: boolean;
  } | null>(null);

  // A fresh read of the view carrying another width gives the
  // drag's own number its place up, as the columns' drag does.
  const storedRef = useRef(storedWidth);
  useEffect(() => {
    if (storedRef.current !== storedWidth) {
      storedRef.current = storedWidth;
      setOverride(null);
    }
  }, [storedWidth]);

  const width = override ?? storedWidth;
  const onSaveDateWidth = resize?.onSaveDateWidth;

  const startResize = (event: ReactPointerEvent) => {
    if (!onSaveDateWidth || event.pointerType !== "mouse" || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const zoom = zoomOf(event.currentTarget);
    dragRef.current = { startX: event.clientX, startWidth: width, width, moved: false };
    setResizing(true);

    const onMove = (move: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      drag.moved = true;
      drag.width = clampDateColumnWidth(
        Math.round(drag.startWidth + (move.clientX - drag.startX) / zoom),
      );
      setOverride(drag.width);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      const drag = dragRef.current;
      dragRef.current = null;
      setResizing(false);
      if (!drag) return;
      // A press that never moved was not a resize.
      if (drag.moved && drag.width !== storedRef.current) {
        void onSaveDateWidth(drag.width).catch(() => setOverride(null));
      } else {
        setOverride(null);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  return { width, resizing, startResize, enabled: onSaveDateWidth !== undefined };
}

/**
 * The heading-edge drag of the rows table (Issue #223): a
 * mouse drag on a column heading's right edge moves that
 * column's width as the pointer moves, and letting go saves
 * once, through the context. A touch or pen press never
 * starts it (the Issue #222 decision, applied here by the
 * Issue's own wording: the edge drag is mouse-only, and the
 * settings screen's number is the touch way in). The drag
 * stays inside this hook: the table reads the width being
 * dragged from `widthOf`, and `resizingId` marks the column
 * on the move, for the cursor. `needs` is the width each
 * heading that stands across needs (Issue #356): the drag starts
 * from the width the column is shown at and stops at the
 * heading's need — except a short-value or a duty column (Issue
 * #384), which may go on down to the width where its heading
 * stands upright.
 */
export function useColumnResize(
  columns: ViewColumnData[],
  showEventTime: boolean,
  resize: ColumnResizeContext | undefined,
  items: ItemDefinitionData[],
  needs: Readonly<Record<string, number>> = {},
) {
  const [overrides, setOverrides] = useState<Record<string, number>>({});
  const [resizingId, setResizingId] = useState<string | null>(null);
  const dragRef = useRef<{
    columnId: string;
    startX: number;
    startWidth: number;
    width: number;
    moved: boolean;
  } | null>(null);

  // A fresh read of the view (a save landed, the period or
  // view changed) carries the stored widths, so the drag's
  // own numbers give their place up. The signature names the
  // stored widths themselves, so an unrelated re-read that
  // changes nothing keeps a drag's result standing until its
  // save has been read back.
  const signature = columns.map((c) => `${c.id}:${c.widthHint ?? ""}`).join("|");
  const signatureRef = useRef(signature);
  useEffect(() => {
    if (signatureRef.current !== signature) {
      signatureRef.current = signature;
      setOverrides({});
    }
  }, [signature]);

  // The width a column stands at: the drag's own number
  // while it moves (already inside the bounds — the move
  // clamps it), else the stored width inside its bounds
  // (effectiveColumnWidth).
  const widthOf = (column: ViewColumnData): number | null =>
    overrides[column.id] ?? effectiveColumnWidth(column, showEventTime, items);

  const startResize = (event: ReactPointerEvent, column: ViewColumnData) => {
    if (!resize || event.pointerType !== "mouse" || event.button !== 0) return;
    // The press belongs to the resize alone: it must not
    // start an event drag (Issue #50) or open anything.
    event.preventDefault();
    event.stopPropagation();
    const head = (event.currentTarget as HTMLElement).closest("th");
    const zoom = zoomOf(event.currentTarget);
    // The width the column stands at now: its set width, or
    // the heading's measured width while it has none. The
    // client width is the column's whole width (padding
    // included), the same terms a <col>'s width speaks;
    // measuring the content alone made the column jump by
    // the padding the moment the drag switched the table to
    // the fixed layout.
    const need = needs[column.id] ?? 0;
    const startWidth = Math.max(
      need,
      widthOf(column) ?? (head ? head.clientWidth : minColumnWidth(column, showEventTime, items)),
    );
    const turnsUpright =
      column.sourceKind === "duty" ||
      isShortValueItem(items.find((i) => i.id === column.itemDefinitionId));
    const least = turnsUpright ? 0 : need;
    const clamp = (width: number) =>
      Math.max(least, clampColumnWidth(column, width, showEventTime, items));
    dragRef.current = {
      columnId: column.id,
      startX: event.clientX,
      startWidth,
      width: clamp(startWidth),
      moved: false,
    };
    setResizingId(column.id);

    const onMove = (move: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      drag.moved = true;
      drag.width = clamp(Math.round(drag.startWidth + (move.clientX - drag.startX) / zoom));
      setOverrides((prev) => ({ ...prev, [column.id]: drag.width }));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      const drag = dragRef.current;
      dragRef.current = null;
      setResizingId(null);
      if (!drag) return;
      // A press that never moved was not a resize: nothing
      // is saved, and the table keeps the layout it had.
      if (drag.moved && drag.width !== column.widthHint) {
        // One save, at the let-go. A failed save drops the
        // drag's number, so the column falls back to the
        // width the server holds; a landed one is read back
        // with the view, which clears the overrides above.
        void resize.onSave(column.id, drag.width).catch(() => {
          setOverrides((prev) => {
            const next = { ...prev };
            delete next[column.id];
            return next;
          });
        });
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  return { widthOf, resizingId, startResize };
}
