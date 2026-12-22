import { Fragment, useRef, type CSSProperties } from "react";
import { COL_HEAD_CLASS, COL_HEAD_LABEL_CLASS, useHeadingFit } from "./headingFit";
import type { CellEditorContext } from "./cells";
import {
  columnMayStandNarrow,
  columnsUseFixedLayout,
  dateColumnWidthOf,
  effectiveColumnWidth,
  fixedColumnWidths,
  fixedTableMinWidth,
  headingStandsVertical,
} from "./columnWidth";
import type { EventDragContext } from "./drag";
import {
  columnLabel,
  dayMark,
  schoolYearMonths,
  schoolYearOf,
  showEventTimeOf,
  showWeekdayOf,
  weekendColorOf,
  weekdayLabel,
} from "./lib";
import { PeriodNav, type PeriodNavContext } from "./PeriodNav";
import { TableBodyCell, useCellActivation } from "./RowsTable";
import type { BootstrapData, RangeData } from "./types";

/**
 * The L3 year table (year_columns, Issue #42; DESIGN schedule
 * 4.8.1): the L1 rows table laid down twelve times side by side —
 * one block per month, April to March — so a whole school year
 * is read at a glance. The twelve blocks share ONE table: the
 * rows are the days of the month (1–31) for every block alike,
 * so the same day of the month lines up across the year by
 * construction, and a date a month does not have (February 30,
 * April 31, February 29 in a year without one) is an empty cell
 * — no date header, no body cell, and nothing to type into.
 *
 * Each block's columns are the view's own columns, exactly as
 * L1/L2 draw them (the design expects an L3 view to carry a
 * narrowed set, e.g. events only, or events and lunch). Cells
 * are the shared TableBodyCell, so display and direct input
 * behave as in the month table; input exists only on columns
 * the view displays, because cells are built from the view's
 * columns alone. The table is wider than any screen: the
 * wrapper scrolls sideways, as the design intends.
 *
 * The range is the whole school year (lib's rangeFor), and it
 * holds one day per real date — a date missing from it is a
 * date that does not exist, which is what makes the empty
 * cells above a lookup rather than a calendar computation.
 */
export function YearTable({
  bootstrap,
  range,
  editor,
  drag,
  periodNav,
}: {
  bootstrap: BootstrapData;
  range: RangeData;
  editor?: CellEditorContext;
  /** Drag & drop moving (Issue #50): the shared cells carry
   *  it, so the year table moves events the rows tables' way. */
  drag?: EventDragContext;
  /** The period move (Issue #242): the months are the table's
   *  own columns, so the move — stepping a whole year, and the
   *  year list — stands in a bar above the table. */
  periodNav?: PeriodNavContext;
}) {
  const columns = [...range.view.columns].sort((a, b) => a.sort - b.sort);
  const activation = useCellActivation();
  const byDate = new Map(range.days.map((day) => [day.date, day]));
  const months = schoolYearMonths(schoolYearOf(range.from));
  const dayNumbers = Array.from({ length: 31 }, (_, i) => i + 1);
  // The view's column widths stand here as on the rows table
  // (Issue #223): once any column has one, the layout is
  // fixed and each month block repeats the same widths. The
  // year table's own width is auto in the stylesheet, under
  // which a fixed layout never takes hold, so the table names
  // its width outright: twelve blocks of the one-block
  // minimum (the dated column, the sized widths, the unsized
  // columns' floors), which is its min-width too.
  const fixed = columnsUseFixedLayout(columns);
  // A stored width stands inside its column's bounds here
  // too (effectiveColumnWidth, Issue #241 review).
  const widthOf = (c: (typeof columns)[number]) =>
    effectiveColumnWidth(c, showEventTimeOf(range.view), bootstrap.itemDefinitions);
  // The dated column's width is the view's own setting (Issue
  // #315), the same in every month block; the year table is
  // month-shaped, so a view that never set one stands at the
  // month's default. Its dated columns are never pinned — there
  // are twelve of them.
  const dateWidth = dateColumnWidthOf(range.view);
  const blockMinWidth = fixedTableMinWidth(
    columns,
    widthOf,
    showEventTimeOf(range.view),
    bootstrap.itemDefinitions,
    dateWidth,
  );
  // Each block names every column's width, as the rows tables
  // do: a block is exactly its minimum wide, so the unsized
  // columns stand at their floors — the fixed layout's own
  // sharing would otherwise hand the event column the common
  // share and let it fall under its floor (Issue #223,
  // re-review).
  const colWidths = fixed
    ? fixedColumnWidths(
        columns,
        widthOf,
        showEventTimeOf(range.view),
        blockMinWidth,
        bootstrap.itemDefinitions,
        dateWidth,
      )
    : null;
  // The column headings' size (Issue #271).
  const headRef = useRef<HTMLDivElement | null>(null);
  useHeadingFit(headRef);

  return (
    <>
      {periodNav && <PeriodNav nav={periodNav} bar />}
      <div ref={headRef} className="rows-table-wrap year-table-wrap">
        <table
          className={`rows-table year-table date-sized${fixed ? " cols-fixed" : ""}`}
          style={
            {
              "--date-col-width": `${dateWidth}px`,
              ...(fixed
                ? { width: months.length * blockMinWidth, minWidth: months.length * blockMinWidth }
                : {}),
            } as CSSProperties
          }
        >
          {fixed && colWidths && (
            <colgroup>
              {months.map(({ year, month }) => (
                <Fragment key={`${year}-${month}`}>
                  <col style={{ width: dateWidth }} />
                  {columns.map((column, i) => (
                    <col key={column.id} style={{ width: colWidths[i] }} />
                  ))}
                </Fragment>
              ))}
            </colgroup>
          )}
          <thead>
            <tr>
              {months.map(({ year, month }) => (
                <th
                  key={`${year}-${month}`}
                  scope="col"
                  colSpan={columns.length + 1}
                  className="year-month-head"
                >
                  {month}月
                </th>
              ))}
            </tr>
            <tr>
              {months.map(({ year, month }) => (
                <Fragment key={`${year}-${month}`}>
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
                            COL_HEAD_CLASS,
                            columnMayStandNarrow(column, bootstrap.itemDefinitions)
                              ? "col-narrow"
                              : "",
                            column.verticalWriting ? "col-vertical" : "",
                          ]
                            .filter(Boolean)
                            .join(" ") || undefined
                        }
                        style={width != null ? { width } : undefined}
                      >
                        {headingStandsVertical(
                          column,
                          // Judged by the width the column stands
                          // at in the block — its distributed
                          // width — as on the rows tables (Issue
                          // #241 re-review).
                          fixed && colWidths ? (colWidths[i] ?? width) : width,
                          bootstrap.itemDefinitions,
                        ) ? (
                          <span className="v-head">{columnLabel(column, bootstrap)}</span>
                        ) : (
                          <span className={COL_HEAD_LABEL_CLASS}>
                            {columnLabel(column, bootstrap)}
                          </span>
                        )}
                      </th>
                    );
                  })}
                </Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {dayNumbers.map((dayNum) => (
              <tr key={dayNum} data-day={dayNum}>
                {months.map(({ year, month }) => {
                  const date = `${year}-${String(month).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}`;
                  const day = byDate.get(date);
                  if (!day) {
                    // A date this month does not have: the row
                    // still stands (the days line up across the
                    // year), with every cell of the block empty.
                    return (
                      <Fragment key={`${year}-${month}`}>
                        <th scope="row" className="date-cell no-date" />
                        {columns.map((column) => (
                          <td key={column.id} className="no-date" />
                        ))}
                      </Fragment>
                    );
                  }
                  const mark = dayMark(day, bootstrap.masters.dayPatterns, {
                    weekendColor: weekendColorOf(range.view),
                  });
                  return (
                    <Fragment key={`${year}-${month}`}>
                      <th
                        scope="row"
                        data-date={date}
                        {...(drag ? drag.dropTargetProps(date) : {})}
                        className={`date-cell kind-${mark.kind || "plain"}${mark.closed ? " closed" : ""}`}
                      >
                        <span className="date-num">{dayNum}</span>{" "}
                        {showWeekdayOf(range.view) && (
                          <span className="date-weekday">{weekdayLabel(date)}</span>
                        )}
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
                    </Fragment>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
