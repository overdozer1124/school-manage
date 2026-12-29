import { entryMarks } from "@school-manage/calendar-types";
import { COL_HEAD_CLASS, COL_HEAD_LABEL_CLASS, useHeadingFit } from "./headingFit";
import { useRef, useState, type CSSProperties } from "react";
import { AttachmentMark } from "./AttachmentMark";
import {
  BadgeMark,
  EntryText,
  EntryTitle,
  StyledPartsText,
  StyledVerticalParts,
  VerticalParts,
} from "./cellText";
import {
  columnPadsNarrow,
  columnStandsVertical,
  dateColumnWidthOf,
  dutyStandsTight,
  headedColumnWidths,
  isShortValueItem,
  useColumnResize,
  useDateColumnResize,
  useWrapperWidth,
  type ColumnResizeContext,
} from "./columnWidth";
import { DutyHolder, mayArrangeDuty } from "./DutyChangePopup";
import { DayGanttLink } from "./DayGanttLink";
import { entryNarrowRef } from "./entryNarrow";
import {
  DailyCell,
  EntryCell,
  entryCellLines,
  eventColumnEvents,
  hasActiveLeaveGuard,
  isImeKeyEvent,
  runActiveLeaveGuard,
  useCloseOnOutsidePointer,
  type CellEditorContext,
} from "./cells";
import type { EventDragContext } from "./drag";
import {
  badgeDefinitionOf,
  columnLabel,
  dailyCellStyledParts,
  dayAttributeText,
  dayMark,
  dutyCellLines,
  entryBadgeIdOf,
  entryStyleClassName,
  entryStyleOf,
  eventCellStyledLines,
  localToday,
  pinDateColumnOf,
  showEventTimeOf,
  showWeekdayOf,
  weekendColorOf,
  weekdayLabel,
  weekStartOf,
  type DutyCellLine,
} from "./lib";
import { PeriodNav, type PeriodNavContext } from "./PeriodNav";
import {
  SpanSegment,
  entryColorHex,
  spanCellModels,
  spanCellProps,
  spanColumnRoom,
  spanMarks,
  spanKeyOfLine,
  spanStyleOf,
  type SpanCellModel,
} from "./spans";
import {
  spanColor,
  spanLabel,
  spanLinesFirst,
  type SpanPiece,
} from "@school-manage/calendar-types";
import type {
  BootstrapData,
  DutyConflictData,
  ItemDefinitionData,
  RangeData,
  RangeDayData,
  ViewColumnData,
} from "./types";

/**
 * The rows table shared by L1 (month_rows) and L2 (week_rows) —
 * ported from the prototype's RowsTable (client/src/App.tsx) for
 * this implementation's getRange shape: one row per day, the view's
 * columns across. Saturdays are blue and Sundays / holidays red,
 * and the weekday letter plus the holiday / day-type name are
 * always printed with the date, so colour is never the only signal
 * (DESIGN schedule 9.1). Duty cells carry the marks of Issue #38:
 * （交代） for an assignment a change was applied to, and a ⚠
 * warning naming the overlap for a conflicted one — again text,
 * not colour alone.
 *
 * With an editor context (Issue #35), entry and daily-value cells
 * are selectable: a click — or a key press on the focused cell —
 * starts input in place, with the typed character seeding the
 * draft, and Enter saves (DESIGN schedule 6.1 / 6.2). Without one
 * the table is the read-only table of Issue #34.
 *
 * The cell itself (TableBodyCell below) is shared with the L3
 * year table (Issue #42): a cell is a day × a view column in
 * every rows layout, so its display and its input behave the
 * same wherever the day sits.
 *
 * Column widths (Issue #223): a column's stored width is
 * the column's width, not a hint, once any column of the
 * view has one — the table then lays out fixed, with the
 * dated column at its long-standing width and the unsized
 * columns' shares named on their <col> from the wrapper's
 * measured width, each at its floor or above: the fixed
 * layout's own sharing would hand every unsized column the
 * same share and let the event column fall under its floor
 * when another column stands wide. The table's min-width
 * holds the same floors, so the wrapper scrolls before a
 * column is crushed. With a resize context (a
 * person who may change the layout) each heading's right
 * edge drags its column's width, saved once at the let-go.
 *
 * The head's dated cell carries the period move (Issue
 * #242): 「◀ 2026年度 12月 ▶」 in two lines (Issue #252) in
 * place of the plain 「日」, stepping by the view's period
 * and opening the month and year lists, so the move stays at
 * hand under the stuck head.
 *
 * The dated column (Issue #315): its width is the view's own
 * setting (layout_params.dateColumnWidth, columnWidth's
 * dateColumnWidthOf) — 100px on a view that never set one,
 * 120px on the week rows, whose word is the week's span — and
 * stands in the automatic layout as in the fixed one (the
 * table's date-sized class and its --date-col-width). With a
 * resize context carrying onSaveDateWidth its heading's right
 * edge drags it, saved once at the let-go, as the columns'
 * edges are. On a view that pins it (layout_params
 * .pinDateColumn, on unless turned off) the dated column stays
 * at the left edge while the table scrolls sideways — the
 * date-pinned class, whose sticky rules stand in the staff
 * screen's stylesheet (.app-shell) and on the screen only.
 *
 * Reading aids for a long month: the first day of each week
 * (Monday, the school default of weekStartOf) opens with a
 * firmer line, so the month reads week by week, and the short
 * mark columns centre their heading over their marks.
 */
export function RowsTable({
  bootstrap,
  range,
  editor,
  drag,
  columnResize,
  periodNav,
  drawSpans = true,
}: {
  bootstrap: BootstrapData;
  range: RangeData;
  editor?: CellEditorContext;
  /** The span drawing (Issue #267): the month and week rows
   *  draw an entry covering several days across its days. The
   *  two-column student table turns it off — its halves repeat
   *  the entry on each day, as before (論点2). */
  drawSpans?: boolean;
  /** Drag & drop moving (Issue #50): the day rows are drop
   *  targets, and their event lines are grabbable. */
  drag?: EventDragContext;
  /** Column widths (Issue #223): it puts a drag edge on each
   *  view column's heading; letting go saves the width once —
   *  to the school's view for a person who may change the
   *  layout, to this device for a Viewer (Issue #320). */
  columnResize?: ColumnResizeContext | undefined;
  /** The period move in the head's dated cell (Issue #242):
   *  the App hands it to its own tables; a table without one
   *  (the public screen, the two halves of the two-column
   *  table under their shared bar) keeps the plain 「日」. */
  periodNav?: PeriodNavContext;
}) {
  const columns = [...range.view.columns].sort((a, b) => a.sort - b.sort);
  const activation = useCellActivation();
  const today = localToday();
  const showEventTime = showEventTimeOf(range.view);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  // The headings that stand across keep one size (Issue #356);
  // a column narrower than its heading needs is widened to it.
  const headNeeds = useHeadingFit(wrapRef);
  const resize = useColumnResize(
    columns,
    showEventTime,
    columnResize,
    bootstrap.itemDefinitions,
    headNeeds,
  );
  // A column standing at a set width — stored, or the one
  // being dragged — switches the table to the fixed layout,
  // so the set widths are the columns' widths (Issue #223).
  const fixed = columns.some((c) => resize.widthOf(c) != null);
  // The unsized columns' shares are named from the wrapper's
  // measured width, each at its floor or above (Issue #223,
  // re-review): the fixed layout's own sharing ignores the
  // floors, so the wrapper is measured as it resizes.
  const wrapWidth = useWrapperWidth(wrapRef);
  // The dated column's width (Issue #315): the view's own, else
  // its layout's default (the week rows' is wider: its head
  // carries the week's span) — or the drag's number while the
  // heading's edge moves.
  const dateResize = useDateColumnResize(dateColumnWidthOf(range.view), columnResize);
  const dateWidth = dateResize.width;
  const pinDate = pinDateColumnOf(range.view);
  const spanPlans = drawSpans
    ? rowsSpanPlans(range, columns, bootstrap, showEventTime, editor !== undefined)
    : null;
  // The span drawing's room (Issue #267): a span column's floor
  // grows by the lanes its busiest day keeps on the cells' left
  // edge, so the fixed layout never squeezes the lines beside
  // them under their own floor.
  const spanRoomOf = (column: ViewColumnData): number =>
    spanColumnRoom(spanPlans?.get(column.id) ?? []);
  const fixedCols = fixed
    ? headedColumnWidths(
        columns,
        resize.widthOf,
        showEventTime,
        wrapWidth,
        bootstrap.itemDefinitions,
        dateWidth,
        headNeeds,
        spanRoomOf,
      )
    : null;
  const colWidths = fixedCols?.widths;

  return (
    <div
      ref={wrapRef}
      className={`rows-table-wrap${resize.resizingId || dateResize.resizing ? " col-resizing" : ""}`}
    >
      <table
        className={`rows-table day-rows date-sized${fixed ? " cols-fixed" : ""}${
          pinDate ? " date-pinned" : ""
        }`}
        style={
          {
            // The dated column's width in the automatic layout
            // too (Issue #315; theme.css's .date-sized).
            "--date-col-width": `${dateWidth}px`,
            ...(fixedCols ? { minWidth: fixedCols.minWidth } : {}),
          } as CSSProperties
        }
      >
        {fixed && colWidths && (
          <colgroup>
            <col style={{ width: dateWidth }} />
            {columns.map((column, i) => (
              <col key={column.id} style={{ width: colWidths[i] }} />
            ))}
          </colgroup>
        )}
        <thead>
          <tr>
            <th scope="col" className={`date-col${dateResize.enabled ? " col-resizable" : ""}`}>
              {periodNav ? <PeriodNav nav={periodNav} /> : "日"}
              {dateResize.enabled && (
                <span
                  className="date-resize-handle"
                  aria-hidden="true"
                  title="ドラッグで日付の列の幅を変える"
                  onPointerDown={dateResize.startResize}
                />
              )}
            </th>
            {columns.map((column, columnIndex) => (
              <th
                key={column.id}
                scope="col"
                data-column-id={column.id}
                className={
                  [
                    // One size for every heading that stands
                    // across (Issue #356).
                    COL_HEAD_CLASS,
                    isMarkColumn(column, bootstrap) ? "col-mark" : "",
                    columnResize ? "col-resizable" : "",
                    // A column that may stand narrow (Issue
                    // #241) keeps its cells' side padding
                    // narrow too, and a vertical column's
                    // heading stands upright with its values —
                    // a narrowed duty column's too (Issue #384).
                    columnPadsNarrow(
                      column,
                      colWidths?.[columnIndex] ?? null,
                      bootstrap.itemDefinitions,
                    )
                      ? "col-narrow"
                      : "",
                    columnStandsVertical(column, colWidths?.[columnIndex] ?? null)
                      ? "col-vertical"
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
                style={!fixed && column.widthHint ? { width: column.widthHint } : undefined}
              >
                {/* In the fixed layout the heading is judged by the
                    column's distributed width, not the width it was
                    given: an unsized column the sharing narrows
                    under the floor stands its heading up too (Issue
                    #241 re-review). The automatic layout has no
                    widths to judge by. */}
                {(fixedCols ? fixedCols.upright[columnIndex] : column.verticalWriting) ? (
                  <span className="v-head">{columnLabel(column, bootstrap)}</span>
                ) : (
                  <span className={COL_HEAD_LABEL_CLASS}>{columnLabel(column, bootstrap)}</span>
                )}
                {columnResize && (
                  <span
                    className="col-resize-handle"
                    aria-hidden="true"
                    title="ドラッグで列の幅を変える"
                    onPointerDown={(e) => resize.startResize(e, column)}
                  />
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {range.days.map((day, index) => {
            const mark = dayMark(day, bootstrap.masters.dayPatterns, {
              weekendColor: weekendColorOf(range.view),
            });
            const isToday = day.date === today;
            const rowClass = [
              `kind-${mark.kind || "plain"}`,
              mark.closed ? "closed" : "",
              isToday ? "is-today" : "",
              index > 0 && weekStartOf(day.date) === day.date ? "week-start" : "",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <tr
                key={day.date}
                data-date={day.date}
                {...(drag ? drag.dropTargetProps(day.date) : {})}
                className={rowClass}
              >
                <th
                  scope="row"
                  className={`date-cell kind-${mark.kind || "plain"}`}
                  aria-current={isToday ? "date" : undefined}
                >
                  <DayGanttLink date={day.date}>
                    <span className="date-num">{Number(day.date.slice(8, 10))}</span>{" "}
                    {showWeekdayOf(range.view) && (
                      <span className="date-weekday">{weekdayLabel(day.date)}</span>
                    )}
                  </DayGanttLink>
                  {mark.sub && <span className="date-sub">{mark.sub}</span>}
                </th>
                {columns.map((column, columnIndex) => (
                  <TableBodyCell
                    key={column.id}
                    day={day}
                    column={column}
                    bootstrap={bootstrap}
                    conflicts={range.conflicts}
                    editor={editor}
                    drag={drag}
                    showEventTime={showEventTimeOf(range.view)}
                    spanCell={spanPlans?.get(column.id)?.[index]}
                    gatherLeaves={range.view.layout === "month_rows"}
                    columnWidth={
                      // The width the column stands at, as the
                      // heading above is judged by (Issue #241
                      // re-review).
                      fixed && colWidths
                        ? (colWidths[columnIndex] ?? resize.widthOf(column))
                        : resize.widthOf(column)
                    }
                    {...activation.cellProps(day, column)}
                  />
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Whether a column draws an entry covering several days across
 *  its days (Issue #267): an entry column — the event column,
 *  and on the staff screen an event-list item's column too (a
 *  read-only table draws those columns' values only) — in either
 *  writing: a column in vertical writing draws the same pieces
 *  on its left edge, its labels and other lines standing as
 *  upright strips beside them. */
function isSpanColumn(
  column: ViewColumnData,
  bootstrap: BootstrapData,
  editable: boolean,
): boolean {
  if (column.sourceKind === "event_category") return true;
  if (!editable || column.sourceKind !== "daily_item") return false;
  const item = bootstrap.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
  return item?.valueType === "event_list";
}

/** The span drawing's cell models for each span column, day by
 *  day (Issue #267): the cells' own lines — the entry cells'
 *  shared entryCellLines — over the table's days give the lanes
 *  and pieces. */
function rowsSpanPlans(
  range: RangeData,
  columns: ViewColumnData[],
  bootstrap: BootstrapData,
  showEventTime: boolean,
  editable: boolean,
): Map<string, SpanCellModel[]> {
  const style = spanStyleOf(bootstrap);
  const dates = range.days.map((d) => d.date);
  const plans = new Map<string, SpanCellModel[]>();
  for (const [track, column] of columns.entries()) {
    if (!isSpanColumn(column, bootstrap, editable)) continue;
    plans.set(
      column.id,
      spanCellModels(
        style,
        "down",
        dates,
        range.days.map((day) =>
          entryCellLines(day, column, bootstrap, showEventTime, true).map((entry) => ({
            kind: entry.kind,
            members: entry.members ?? [entry.record],
            text: entry.text,
            markChars:
              style === "frame"
                ? spanMarks(bootstrap, entry.record, entry.members ?? [entry.record]).chars
                : 0,
          })),
        ),
        track,
      ),
    );
  }
  return plans;
}

/**
 * Which cell of a table is being edited, and the character typed
 * on the cell itself that seeds its draft (Issue #35). One table
 * holds one activation: starting input in another cell moves it,
 * and the turn can also end without moving — Esc, a press outside
 * the cell, or the close of what the Enter opened (Issue #173).
 */
export function useCellActivation() {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [seed, setSeed] = useState<{ key: string; text: string } | null>(null);
  const activeKeyRef = useRef<string | null>(null);
  activeKeyRef.current = activeKey;
  const deactivate = () => {
    setActiveKey(null);
    setSeed(null);
  };
  // An outside press ends the turn only after the active time
  // editor's leave guard has committed its draft (Issue #194);
  // an invalid value keeps the cell open instead. Esc and the
  // editor's own closes keep using the plain deactivate above —
  // they discard.
  const closeGuarded = () => {
    if (!hasActiveLeaveGuard()) {
      deactivate();
      return;
    }
    void (async () => {
      if (await runActiveLeaveGuard()) deactivate();
    })();
  };
  useCloseOnOutsidePointer(activeKey !== null, closeGuarded);
  // Moving to another cell commits first, too. Activating the
  // cell that is already active (a press inside it) never runs
  // the guard — it is not leaving.
  const activateGuarded = (key: string, seedText?: string) => {
    const apply = () => {
      setActiveKey(key);
      if (seedText !== undefined) setSeed({ key, text: seedText });
    };
    if (key === activeKeyRef.current || !hasActiveLeaveGuard()) {
      apply();
      return;
    }
    void (async () => {
      if (await runActiveLeaveGuard()) apply();
    })();
  };
  return {
    cellProps(day: RangeDayData, column: ViewColumnData) {
      const key = `${day.date}|${column.id}`;
      return {
        active: activeKey === key,
        seedText: seed?.key === key ? seed.text : null,
        onActivate: () => activateGuarded(key),
        onSeed: (text: string) => activateGuarded(key, text),
        onDeactivate: deactivate,
      };
    },
  };
}

/** Whether an item's values are short marks (○ × and one-letter
 *  codes) shown one per cell: columnWidth's isShortValueItem,
 *  the same rule that gives the column its narrow floor
 *  (Issue #241). */
function isMarkItem(item: ItemDefinitionData | undefined): boolean {
  return isShortValueItem(item);
}

/** Whether a view column is a mark column: a daily item of short
 *  marks. Its cells — and its heading — stand centred. */
export function isMarkColumn(column: ViewColumnData, bootstrap: BootstrapData): boolean {
  if (column.sourceKind !== "daily_item") return false;
  return isMarkItem(bootstrap.itemDefinitions.find((i) => i.id === column.itemDefinitionId));
}

/**
 * One body cell: a day × a view column. Entry and daily-value
 * columns are editable when the table carries an editor context
 * (the cell takes focus, a click or a typed character starts
 * input in place); duty and day-attribute columns only ever
 * display, as do all columns of a read-only table. A column the
 * view does not carry never reaches this component at all — the
 * tables build their cells from the view's columns alone — so
 * input exists only on displayed columns (DESIGN schedule
 * 4.8.1, the L3 rule, true of every layout by construction).
 */
export function TableBodyCell({
  day,
  column,
  bootstrap,
  conflicts,
  editor,
  drag,
  showEventTime,
  columnWidth,
  spanCell,
  gatherLeaves,
  active,
  seedText,
  onActivate,
  onSeed,
  onDeactivate,
}: {
  day: RangeDayData;
  column: ViewColumnData;
  bootstrap: BootstrapData;
  conflicts: DutyConflictData[];
  /** The view's showEventTime (Issue #191), read by the tables
   *  from their view: false drops the events' time prefixes. */
  showEventTime: boolean;
  /** The width the column stands at in its table — in a fixed
   *  layout, its distributed width — or null while it has
   *  none (declared as a plain union, not an optional prop:
   *  the tables always pass it, undefined included). A duty
   *  cell reads it to stand its holders upright in a narrowed
   *  column (Issue #384), and tight in one too narrow for their
   *  full-size stand (Issue #241 re-review). */
  columnWidth: number | null | undefined;
  /** The cell's share of the span drawing (Issue #267), from the
   *  rows tables; undefined (the year table, the day detail, the
   *  two-column table) keeps every line on its day. */
  spanCell?: SpanCellModel | undefined;
  /** The month table alone gathers its leaves (Issue #387). */
  gatherLeaves?: boolean | undefined;
  /** The table's editor context, or undefined for a read-only
   *  table (declared as a plain union, not an optional prop:
   *  the tables always pass it, undefined included). */
  editor: CellEditorContext | undefined;
  /** The table's drag context (Issue #50), or undefined when
   *  the table does not carry drag & drop moving. */
  drag: EventDragContext | undefined;
  active: boolean;
  seedText: string | null;
  onActivate(): void;
  onSeed(text: string): void;
  onDeactivate(): void;
}) {
  /** The holder's name as the way into the change popup (Issue
   *  #358): on a staff table, for whoever may arrange this
   *  assignment. Everywhere else — the public screen, a Viewer
   *  before a colleague's duty — it stays plain text. */
  const dutyHolder = (line: DutyCellLine, text: string) => {
    const { assignmentId, personId } = line;
    if (!editor || !assignmentId || !personId || !mayArrangeDuty(bootstrap, personId)) return text;
    return (
      <DutyHolder
        text={text}
        duty={{
          assignmentId,
          personId,
          dutyDefinitionId: column.dutyDefinitionId ?? "",
          dutyName: columnLabel(column, bootstrap),
          date: day.date,
          slot: line.slot,
        }}
        bootstrap={bootstrap}
        editor={editor}
        // Another cell being edited gives up its turn first, as
        // when the input moves between cells: a time editor's
        // draft is committed, and an invalid one keeps its cell.
        beforeOpen={async () => {
          if (hasActiveLeaveGuard() && !(await runActiveLeaveGuard())) return false;
          onDeactivate();
          return true;
        }}
      />
    );
  };

  // Whether the cell's values stand upright at the width its
  // column stands at: the column's own setting, or a duty column
  // narrowed under the shared floor (Issue #384).
  const standsVertical = columnStandsVertical(column, columnWidth ?? null);

  // A duty cell in vertical writing (Issue #241): the holders
  // stand as upright strips side by side — the afternoon
  // holder left of the morning one, with no 午前 / 午後
  // labels, the two strips' places saying which is which —
  // and the （交代） mark and any warning follow the name
  // inside its strip. A day with one holder is one strip.
  // In a column too narrow for the pair's full-size stand the
  // holders stand tight instead of wrapping to two rows
  // (Issue #241 re-review): wrapped, the afternoon holder
  // would stand over the morning one and the places would
  // stop saying which is which.
  const renderDutyCellVertical = () => {
    const lines = dutyCellLines(day, column, bootstrap, conflicts);
    const ordered = [...lines];
    const amIndex = ordered.findIndex((line) => line.slot === "am");
    const pmIndex = ordered.findIndex((line) => line.slot === "pm");
    if (amIndex >= 0 && pmIndex === amIndex + 1) {
      const am = ordered[amIndex] as (typeof ordered)[number];
      ordered[amIndex] = ordered[pmIndex] as (typeof ordered)[number];
      ordered[pmIndex] = am;
    }
    const parts = ordered.map((line) => {
      let text = line.text;
      // An assigned holder's slot label gives its place to the
      // strips' order; an unassigned line's text IS the label,
      // so it stays.
      if (line.assignmentId !== null && line.slot === "am") text = text.replace(/^午前 /, "");
      if (line.assignmentId !== null && line.slot === "pm") text = text.replace(/^午後 /, "");
      const marks = `${line.swapped ? "（交代）" : ""}${line.warning ? ` ⚠ ${line.warning}` : ""}`;
      const holder = dutyHolder(line, text);
      if (typeof holder === "string") return holder + marks;
      return (
        <>
          {holder}
          {marks}
        </>
      );
    });
    return (
      <VerticalParts parts={parts} tight={dutyStandsTight(columnWidth ?? null, parts.length)} />
    );
  };

  // Duty cells are lines, not one text (Issue #38): each
  // assignment a line, with the （交代） mark and the ⚠ overlap
  // warning as text next to it. A slot nobody holds yet is its
  // own line too; its 未割当 note is the quieter dashed one, so
  // a month not yet assigned does not fill the column with
  // alarms and the real overlaps keep standing out.
  const renderDutyCell = () => {
    if (standsVertical) return renderDutyCellVertical();
    return dutyCellLines(day, column, bootstrap, conflicts).map((line, i) => {
      const unassigned = line.assignmentId === null;
      return (
        <div
          key={line.assignmentId ?? `unassigned-${line.slot}-${i}`}
          className={unassigned ? "duty-line duty-line-unassigned" : "duty-line"}
        >
          {dutyHolder(line, line.text)}
          {line.swapped && (
            <span className="duty-swapped" title="交代済み">
              （交代）
            </span>
          )}
          {line.warning &&
            (unassigned ? (
              <span className="duty-warning duty-unassigned" title={line.warning}>
                {line.warning}
              </span>
            ) : (
              <span className="duty-warning" title={line.warning}>
                {" "}
                ⚠ {line.warning}
              </span>
            ))}
        </div>
      );
    });
  };

  // A daily value on a read-only table: horizontal, its
  // parts join the long-standing way; in vertical writing
  // the parts stand as strips. Each part draws in its own
  // value's text style (Issue #250), and a part is never
  // split — a free text's own "／" belong to the prose and
  // stand inside its part (Issue #241 review: a note reading
  // 保護者／職員 is one value).
  const renderDailyReadOnly = () => {
    const parts = dailyCellStyledParts(day, column, bootstrap);
    if (!column.verticalWriting)
      return <StyledPartsText parts={parts} lineBreak={column.lineBreakParts} />;
    const item = bootstrap.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
    return <StyledVerticalParts parts={parts} split={item?.valueType !== "text"} />;
  };

  // A read-only span cell (Issue #267; the public screen): the
  // spanning lines' pieces and labels first, then the day's
  // other lines, as the entry cell draws them — nothing to open.
  const renderReadOnlySpanCell = (model: SpanCellModel) => {
    const lines = entryCellLines(day, column, bootstrap, showEventTime, true);
    const pieceOf = (entry: (typeof lines)[number]): SpanPiece | undefined => {
      const key = spanKeyOfLine({
        kind: entry.kind,
        members: entry.members ?? [entry.record],
        text: entry.text,
      });
      return key ? model.pieces.find((p) => p.key === key) : undefined;
    };
    const { spans, rest } = spanLinesFirst(lines, (entry) => pieceOf(entry)?.lane);
    if (column.verticalWriting) {
      // A column in vertical writing (Issue #241): the labels and
      // the other lines stand as upright strips, labels first.
      return (
        <>
          {spans.map((entry) => {
            const piece = pieceOf(entry) as SpanPiece;
            return (
              <SpanSegment
                key={`seg:${piece.key}`}
                model={model}
                piece={piece}
                text={entry.text}
                record={entry.record}
                focusable={false}
                marks={spanMarks(bootstrap, entry.record, entry.members ?? [entry.record]).node}
              />
            );
          })}
          <span className="cell-vertical">
            {spans.map((entry) => {
              const piece = pieceOf(entry) as SpanPiece;
              const label = spanLabel(model.style, piece, entry.text);
              if (!label) return null;
              const badge = label.quiet
                ? null
                : badgeDefinitionOf(bootstrap, entryBadgeIdOf(entry.record));
              return (
                <span
                  key={`label:${piece.key}`}
                  style={
                    {
                      "--origin": `--arrow-${piece.lane}`,
                      "--lane": piece.lane,
                      "--span-color": spanColor(piece.lane, entryColorHex(entry.record)),
                    } as CSSProperties
                  }
                  className={`v-strip span-label${label.quiet ? " span-label-quiet" : ""} ${entryStyleClassName(entryStyleOf(entry.record))}`}
                >
                  {badge ? (
                    <>
                      <BadgeMark badge={badge} />{" "}
                    </>
                  ) : null}
                  <EntryTitle text={label.text} {...entryMarks(entry.record)} />
                </span>
              );
            })}
            {rest.map((entry, i) => {
              const badge = badgeDefinitionOf(bootstrap, entryBadgeIdOf(entry.record));
              return (
                <span
                  key={i}
                  className={`v-strip ${entryStyleClassName(entryStyleOf(entry.record))}`}
                >
                  {badge ? (
                    <>
                      <BadgeMark badge={badge} />{" "}
                    </>
                  ) : null}
                  <EntryTitle text={entry.text} {...entryMarks(entry.record)} />
                </span>
              );
            })}
          </span>
        </>
      );
    }
    return (
      <>
        {spans.map((entry) => {
          const piece = pieceOf(entry) as SpanPiece;
          return (
            <SpanSegment
              key={`seg:${piece.key}`}
              model={model}
              piece={piece}
              text={entry.text}
              record={entry.record}
              focusable={false}
              marks={spanMarks(bootstrap, entry.record, entry.members ?? [entry.record]).node}
            />
          );
        })}
        {spans.map((entry) => {
          const piece = pieceOf(entry) as SpanPiece;
          const label = spanLabel(model.style, piece, entry.text);
          if (!label) return null;
          return (
            <div
              key={`label:${piece.key}`}
              style={
                {
                  "--origin": `--arrow-${piece.lane}`,
                  "--lane": piece.lane,
                  "--span-color": spanColor(piece.lane, entryColorHex(entry.record)),
                } as CSSProperties
              }
              className={`entry-line span-label${label.quiet ? " span-label-quiet" : ""} ${entryStyleClassName(entryStyleOf(entry.record))}`}
              ref={entryNarrowRef}
            >
              <EntryText {...entryMarks(entry.record)} text={label.text} badge={null} />
            </div>
          );
        })}
        {rest.map((entry, i) => (
          <div
            key={i}
            className={`entry-line ${entryStyleClassName(entryStyleOf(entry.record))}`}
            ref={entryNarrowRef}
          >
            <EntryText
              {...entryMarks(entry.record)}
              text={entry.text}
              badge={badgeDefinitionOf(bootstrap, entryBadgeIdOf(entry.record))}
            />
            <AttachmentMark record={entry.record} />
          </div>
        ))}
      </>
    );
  };

  const renderCell = () => {
    if (!editor) {
      // The read-only event column narrows the day's events the
      // same way the entry cells do (cells' eventColumnEvents,
      // Issue #217): no provisional entries, and no kind a
      // sibling column claims — the public screen and the day
      // detail follow the editable table's rule, not a plainer
      // one of their own.
      const eventDay =
        column.sourceKind === "event_category"
          ? { ...day, events: eventColumnEvents(day, column, bootstrap) }
          : day;
      if (column.sourceKind === "event_category" && spanCell && spanCell.laneCount > 0) {
        return renderReadOnlySpanCell(spanCell);
      }
      return (
        <>
          {column.sourceKind === "event_category" &&
            (column.verticalWriting ? (
              <StyledVerticalParts
                parts={eventCellStyledLines(eventDay, showEventTime, bootstrap)}
                titles
              />
            ) : (
              eventCellStyledLines(eventDay, showEventTime, bootstrap).map((line, i) => (
                <div
                  key={i}
                  className={`entry-line ${entryStyleClassName(line.style)}`}
                  ref={entryNarrowRef}
                >
                  <EntryText
                    movement={line.style.movement}
                    cancelled={line.style.cancelled}
                    text={line.text}
                    badge={line.badge}
                  />
                  {/* The clip mark (Issue #253): the lines stand
                      in the events' own order, so each line's
                      event is at hand. */}
                  <AttachmentMark record={eventDay.events[i] ?? {}} />
                </div>
              ))
            ))}
          {column.sourceKind === "daily_item" && renderDailyReadOnly()}
          {column.sourceKind === "duty" && renderDutyCell()}
          {column.sourceKind === "day_attribute" &&
            (column.verticalWriting ? (
              <VerticalParts parts={[dayAttributeText(day)]} />
            ) : (
              dayAttributeText(day)
            ))}
        </>
      );
    }
    const cellProps = {
      day,
      column,
      bootstrap,
      editor,
      drag,
      active,
      seedText,
      onActivate,
      onDeactivate,
      showEventTime,
    };
    if (column.sourceKind === "event_category")
      return <EntryCell {...cellProps} spanCell={spanCell} gatherLeaves={gatherLeaves} />;
    if (column.sourceKind === "daily_item") {
      const item = bootstrap.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
      return item?.valueType === "event_list" ? (
        <EntryCell {...cellProps} spanCell={spanCell} gatherLeaves={gatherLeaves} />
      ) : (
        <DailyCell {...cellProps} />
      );
    }
    if (column.sourceKind === "duty") return <>{renderDutyCell()}</>;
    return (
      <>
        {column.verticalWriting ? (
          <VerticalParts parts={[dayAttributeText(day)]} />
        ) : (
          dayAttributeText(day)
        )}
      </>
    );
  };

  const editable =
    editor !== undefined &&
    (column.sourceKind === "event_category" || column.sourceKind === "daily_item");
  // A drag & drop drop target (Issue #50): the cell names its
  // day for the drag's hit-testing, and highlights while a drag
  // hovers its day — every cell of the day lights together, so
  // the target reads as the day, not as one column.
  const dropTarget = drag !== undefined && drag.dropDate === day.date;
  // Mark columns (○ × and one-letter codes) stand centred under
  // their heading, so the marks line up down the month.
  const markColumn = isMarkColumn(column, bootstrap);
  // The span drawing's room (Issue #267): the cell keeps its
  // lanes' width on its left edge, and 案B its frame's least
  // height.
  const narrow = columnPadsNarrow(column, columnWidth ?? null, bootstrap.itemDefinitions);
  const spanProps = spanCellProps(spanCell, narrow ? "3px" : "10px");
  const classNames = [
    spanProps?.className ?? "",
    markColumn ? "cell-mark" : "",
    editable && active ? "cell-active" : "",
    dropTarget ? "drop-target" : "",
    // A column that may stand narrow (Issue #241) keeps its
    // cells' side padding narrow too, so the width the person
    // set is the width the value gets.
    narrow ? "col-narrow" : "",
    standsVertical ? "col-vertical" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <td
      className={classNames === "" ? undefined : classNames}
      style={spanProps?.style}
      {...(drag ? drag.dropTargetProps(day.date) : {})}
      tabIndex={editable ? 0 : undefined}
      onClick={editable ? onActivate : undefined}
      onKeyDown={
        editable
          ? (e) => {
              if (e.target !== e.currentTarget || active || e.ctrlKey || e.metaKey || e.altKey) {
                return;
              }
              // An IME keystroke opens the cell without seeding:
              // the romaji would otherwise stick as the draft's
              // first character while the rest converts in the
              // input, which takes focus as it opens (PR #75
              // review).
              if (isImeKeyEvent(e)) {
                onActivate();
                return;
              }
              // Typing on the focused cell starts input with
              // that character (6.1).
              if (e.key.length === 1) {
                onSeed(e.key);
              }
            }
          : undefined
      }
    >
      {renderCell()}
    </td>
  );
}

/** The month's undecided section (DESIGN schedule 5.2 scenario 9):
 *  month-precision and fully undecided events, apart from the days. */
export function UndecidedSection({ events }: { events: Record<string, unknown>[] }) {
  return (
    <section className="undecided" aria-label="その月の未定">
      <h2>その月の未定</h2>
      {events.length === 0 ? (
        <p className="undecided-empty">未定の予定はありません。</p>
      ) : (
        <ul>
          {events.map((event, i) => (
            <li key={typeof event["id"] === "string" ? (event["id"] as string) : i}>
              <span className="undecided-title">
                <EntryTitle
                  text={
                    typeof event["title"] === "string" ? (event["title"] as string) : "（無題）"
                  }
                  {...entryMarks(event)}
                />
                <AttachmentMark record={event} />
              </span>
              <span className="undecided-kind">
                {event["datePrecision"] === "undecided" ? "時期未定" : "月のみ確定"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
