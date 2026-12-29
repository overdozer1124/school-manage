import { useEffect, useId, useRef } from "react";
import { DayGanttLink } from "./DayGanttLink";
import type { CellEditorContext } from "./cells";
import {
  DATE_COLUMN_WIDTH,
  columnPadsNarrow,
  columnStandsVertical,
  columnsUseFixedLayout,
  effectiveColumnWidth,
  fixedColumnWidths,
  fixedTableMinWidth,
  headingStandsVertical,
  useWrapperWidth,
} from "./columnWidth";
import type { EventDragContext } from "./drag";
import {
  columnLabel,
  dayLabel,
  dayMark,
  showEventTimeOf,
  weekdayLabel,
  weekendColorOf,
} from "./lib";
import { TableBodyCell, useCellActivation } from "./RowsTable";
import { useDialogFocus } from "./useDialogFocus";
import type { BootstrapData, RangeData, RangeDayData } from "./types";

/**
 * One day's detail (Issue #43; DESIGN schedule 4.8.1): what a
 * calendar-grid cell's click opens — the day as one row of the
 * rows table, "L2 の1日分相当". The cells are the shared
 * TableBodyCell over the view's columns, so everything the rows
 * do happens here unchanged: entries open the detail modal,
 * daily values show grouped, duties carry their marks. With an
 * editor, the day's entry cell starts active — the grid's input
 * is 「日マスを選んで入力開始」, and selecting the day is what
 * brought the reader here — so typing lands in the entry input
 * at once, and from there the flow is the other layouts': Enter
 * saves, the popover or the modal follows (DESIGN schedule 6).
 * Without an editor (the public screen) the day is read-only.
 */
export function DayDetail({
  bootstrap,
  range,
  day,
  editor,
  drag,
  onClose,
}: {
  bootstrap: BootstrapData;
  range: RangeData;
  day: RangeDayData;
  editor?: CellEditorContext | undefined;
  /** Drag & drop moving (Issue #50), carried into the shared
   *  cells as in the tables. */
  drag?: EventDragContext | undefined;
  onClose(): void;
}) {
  const dialogRef = useDialogFocus<HTMLDivElement>(onClose);
  const headingId = useId();
  const columns = [...range.view.columns].sort((a, b) => a.sort - b.sort);
  // The day's table lays out fixed under the same rule as the
  // rows tables (Issue #223), min-width and all, so a sized
  // column never crushes the rest inside the dialog either.
  // The unsized columns' shares are named from the wrapper's
  // measured width, as on the rows tables, so each keeps its
  // floor here too.
  const fixed = columnsUseFixedLayout(columns);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const wrapWidth = useWrapperWidth(wrapRef);
  // A stored width stands inside its column's bounds here
  // too (effectiveColumnWidth, Issue #241 review).
  const widthOf = (c: (typeof columns)[number]) =>
    effectiveColumnWidth(c, showEventTimeOf(range.view), bootstrap.itemDefinitions);
  const colWidths = fixed
    ? fixedColumnWidths(
        columns,
        widthOf,
        showEventTimeOf(range.view),
        wrapWidth,
        bootstrap.itemDefinitions,
      )
    : null;
  const activation = useCellActivation();
  const mark = dayMark(day, bootstrap.masters.dayPatterns, {
    weekendColor: weekendColorOf(range.view),
  });

  // Input starts on the entry column: the event category when
  // the view carries one, else its first daily-item column (an
  // event_list item column is an entry cell too). The ref keeps
  // the activation to the opening — later activations are the
  // reader's own clicks.
  const entryColumn =
    columns.find((c) => c.sourceKind === "event_category") ??
    columns.find((c) => c.sourceKind === "daily_item");
  const activatedRef = useRef(false);
  useEffect(() => {
    if (!editor || !entryColumn || activatedRef.current) return;
    activatedRef.current = true;
    activation.cellProps(day, entryColumn).onActivate();
  });

  return (
    <div
      className="duty-panel-overlay"
      onClick={(e) => {
        // The dialog lives inside a grid cell whose click opens
        // it: a click inside must not fall through to the cell
        // behind, and a click on the shade itself closes.
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="duty-panel day-detail"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
      >
        <div className="duty-panel-head">
          <h2 id={headingId}>{dayLabel(day.date)} の詳細</h2>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            閉じる
          </button>
        </div>
        <div ref={wrapRef} className="rows-table-wrap">
          <table
            className={`rows-table${fixed ? " cols-fixed" : ""}`}
            style={
              fixed
                ? {
                    minWidth: fixedTableMinWidth(
                      columns,
                      widthOf,
                      showEventTimeOf(range.view),
                      bootstrap.itemDefinitions,
                    ),
                  }
                : undefined
            }
          >
            {fixed && colWidths && (
              <colgroup>
                <col style={{ width: DATE_COLUMN_WIDTH }} />
                {columns.map((column, i) => (
                  <col key={column.id} style={{ width: colWidths[i] }} />
                ))}
              </colgroup>
            )}
            <thead>
              <tr>
                <th scope="col" className="date-col">
                  日
                </th>
                {columns.map((column, i) => {
                  const width = effectiveColumnWidth(
                    column,
                    showEventTimeOf(range.view),
                    bootstrap.itemDefinitions,
                  );
                  return (
                    <th
                      key={column.id}
                      scope="col"
                      className={
                        [
                          columnPadsNarrow(
                            column,
                            colWidths?.[i] ?? width,
                            bootstrap.itemDefinitions,
                          )
                            ? "col-narrow"
                            : "",
                          columnStandsVertical(column, colWidths?.[i] ?? width)
                            ? "col-vertical"
                            : "",
                        ]
                          .filter(Boolean)
                          .join(" ") || undefined
                      }
                      style={width != null ? { width } : undefined}
                    >
                      {headingStandsVertical(
                        column,
                        // Judged by the width the column stands
                        // at — its distributed width — as on the
                        // rows tables (Issue #241 re-review).
                        fixed && colWidths ? (colWidths[i] ?? width) : width,
                        bootstrap.itemDefinitions,
                      ) ? (
                        <span className="v-head">{columnLabel(column, bootstrap)}</span>
                      ) : (
                        columnLabel(column, bootstrap)
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              <tr
                data-date={day.date}
                className={`kind-${mark.kind || "plain"}${mark.closed ? " closed" : ""}`}
              >
                <th scope="row" className={`date-cell kind-${mark.kind || "plain"}`}>
                  <DayGanttLink date={day.date}>
                    <span className="date-num">{Number(day.date.slice(8, 10))}</span>{" "}
                    <span className="date-weekday">{weekdayLabel(day.date)}</span>
                  </DayGanttLink>
                  {mark.sub && <span className="date-sub">{mark.sub}</span>}
                </th>
                {columns.map((column, i) => (
                  <TableBodyCell
                    key={column.id}
                    day={day}
                    column={column}
                    bootstrap={bootstrap}
                    conflicts={range.conflicts}
                    editor={editor}
                    drag={drag}
                    showEventTime={showEventTimeOf(range.view)}
                    columnWidth={
                      fixed && colWidths ? (colWidths[i] ?? widthOf(column)) : widthOf(column)
                    }
                    {...activation.cellProps(day, column)}
                  />
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
