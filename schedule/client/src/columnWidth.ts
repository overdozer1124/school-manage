import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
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
 * floors, never under: the table's min-width is the dated
 * column, the sized widths and the unsized columns' floors
 * added up (fixedTableMinWidth below), so on a screen too
 * narrow for that the wrapper scrolls sideways instead of
 * crushing the unsized columns (the Issue #214 failure, which
 * the fixed layout alone would have brought back: a fixed
 * layout does not look at a cell's own minimum). The
 * publications keep their own paper estimate of the same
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
 *  top of it — so the colgroup names the 68 plus the padding:
 *  88. At 68 the fixed layout squeezed the content to 48px,
 *  under the ~55px the number and weekday need (Issue #198). */
export const DATE_COLUMN_WIDTH = 88;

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
): number {
  let total = DATE_COLUMN_WIDTH;
  for (const column of columns) {
    total += widthOf(column) ?? minColumnWidth(column, showEventTime);
  }
  return total;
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
