import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import type { ViewColumnData } from "./types";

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
 * Every other column's floor is 80px. The cap keeps a stray
 * value from pushing the rest of the table off the screen.
 */
export const COLUMN_WIDTH_MAX = 1200;
export const COLUMN_WIDTH_FLOOR = 80;
export const EVENT_COLUMN_WIDTH_FLOOR_WITH_TIME = 150;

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
 *  holds 116px (Issue #252 review). */
export const DATE_COLUMN_WIDTH = 128;

/** The week rows table's dated column: its head's second line
 *  carries the week's span (「◀ 12/14〜12/20 ▶」), wider than
 *  a month word, so the column stands wider by the span's
 *  measure (Issues #242 / #252). */
export const WEEK_DATE_COLUMN_WIDTH = 164;

/** The narrowest width a column may be set to. */
export function minColumnWidth(column: ViewColumnData, showEventTime: boolean): number {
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
): number {
  return Math.min(
    COLUMN_WIDTH_MAX,
    Math.max(minColumnWidth(column, showEventTime), Math.round(width)),
  );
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
  dateWidth: number = DATE_COLUMN_WIDTH,
): number {
  let total = dateWidth;
  for (const column of columns) {
    total += widthOf(column) ?? minColumnWidth(column, showEventTime);
  }
  return total;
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
  dateWidth: number = DATE_COLUMN_WIDTH,
): number[] {
  const widths = columns.map((column) => widthOf(column));
  const unsizedCount = widths.filter((w) => w == null).length;
  if (unsizedCount === 0) return widths as number[];
  const minTotal = fixedTableMinWidth(columns, widthOf, showEventTime, dateWidth);
  const target = availableWidth == null ? minTotal : Math.max(minTotal, Math.round(availableWidth));
  const extra = target - minTotal;
  const share = Math.floor(extra / unsizedCount);
  let remainder = extra - share * unsizedCount;
  return columns.map((column, i) => {
    const sized = widths[i];
    if (sized != null) return sized;
    const bonus = remainder > 0 ? 1 : 0;
    if (remainder > 0) remainder -= 1;
    return minColumnWidth(column, showEventTime) + share + bonus;
  });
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

/** Saving one column's width from the table: the App supplies
 *  it only to a person the server would allow (view.layout —
 *  Admin and Editor), so a viewer never sees the handles. */
export interface ColumnResizeContext {
  onSave: (columnId: string, width: number) => Promise<void>;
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
 * on the move, for the cursor.
 */
export function useColumnResize(
  columns: ViewColumnData[],
  showEventTime: boolean,
  resize: ColumnResizeContext | undefined,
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

  const widthOf = (column: ViewColumnData): number | null =>
    overrides[column.id] ?? column.widthHint;

  const startResize = (event: ReactPointerEvent, column: ViewColumnData) => {
    if (!resize || event.pointerType !== "mouse" || event.button !== 0) return;
    // The press belongs to the resize alone: it must not
    // start an event drag (Issue #50) or open anything.
    event.preventDefault();
    event.stopPropagation();
    const head = (event.currentTarget as HTMLElement).closest("th");
    // The width the column stands at now: its set width, or
    // the heading's measured width while it has none. The
    // client width is the column's whole width (padding
    // included), the same terms a <col>'s width speaks;
    // measuring the content alone made the column jump by
    // the padding the moment the drag switched the table to
    // the fixed layout.
    const startWidth =
      widthOf(column) ?? (head ? head.clientWidth : minColumnWidth(column, showEventTime));
    dragRef.current = {
      columnId: column.id,
      startX: event.clientX,
      startWidth,
      width: clampColumnWidth(column, startWidth, showEventTime),
      moved: false,
    };
    setResizingId(column.id);

    const onMove = (move: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      drag.moved = true;
      drag.width = clampColumnWidth(
        column,
        drag.startWidth + (move.clientX - drag.startX),
        showEventTime,
      );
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
