import { entryMarks } from "@school-manage/calendar-types";
import { Fragment, useMemo, useState, type PointerEvent as ReactPointerEvent } from "react";
import { applyEntryOrder, clockStartMinutes } from "@school-manage/calendar-types";
import { AttachmentMark, attachmentMarkRecord } from "./AttachmentMark";
import { BadgedText, NameMarkOff } from "./cellText";
import { DayGanttLink } from "./DayGanttLink";
import type { CellEditorContext } from "./cells";
import { DayDetail } from "./DayDetail";
import type { EventDragContext } from "./drag";
import { DetailModal, type DetailTarget } from "./DetailModal";
import {
  absenceDisplayEntries,
  absenceLineText,
  absenceSpan,
  badgeDefinitionOf,
  barLanes,
  dailyCellStyledParts,
  dailyCellText,
  dayMark,
  entryBadgeIdOf,
  entryStyleClassName,
  entryStyleOf,
  eventSpan,
  eventTimeText,
  eventTitle,
  provisionalLineText,
  provisionalTemplateOf,
  showEventTimeOf,
  truncateEntriesOf,
  weekendColorOf,
  templateForKind,
  weekdayLabel,
} from "./lib";
import { PeriodNav, type PeriodNavContext } from "./PeriodNav";
import type { DailyCellPart } from "./lib";
import type { BootstrapData, RangeData, RangeDayData } from "./types";

/**
 * The L4 calendar grid (calendar_grid, Issue #43; DESIGN
 * schedule 4.8.1): a month folded at the week — weeks are rows,
 * the seven weekdays are columns, and the week's first weekday
 * is the view's setting (lib's gridWeekStart). The range is the
 * month padded to whole weeks (lib's calendarGridRange), so the
 * days at the edges belong to the neighbouring months and are
 * drawn dimmed.
 *
 * By default a day cell shows every entry of the day in full,
 * growing with its content (Issue #310). A view that sets
 * layout_params.truncateEntries = true caps each cell at
 * MAX_CELL_ENTRIES lines (three) and folds the rest into
 * 「他○件」.
 * Entries spanning more than one day are not lines: they are
 * period bars, drawn in lanes above the week's cells and
 * connected across the days they cover (a bar that runs over a
 * week boundary is drawn again in the next week's lanes, cut at
 * the boundary). Clicking a bar or a line opens the entry's
 * detail modal, exactly as in the rows tables (4.8.1: 予定
 * オブジェクトのクリックでモーダルが開く点も共通）; clicking
 * the cell itself opens the day's detail — one day of the rows
 * table (DayDetail) — which is also where input starts: the
 * design's L4 input is 「日マスを選んで入力開始」, not typing
 * into the cell, and from there the flow is the other layouts'
 * (entry creation, the quick popover, the modal).
 *
 * What a cell shows follows the view's columns, narrowed the
 * way the prototype narrowed its grid: the day's entries (the
 * server has already applied the view's audience filter to the
 * bundle) and, as one compact line each, the symbol / boolean
 * daily items among the view's columns — the kinds that read
 * at a glance （給食 ○). The longer daily values, the duties
 * and the day attributes live in the day detail, which draws
 * every column the view carries.
 */
export const MAX_CELL_ENTRIES = 3;

interface GridEntry {
  subjectKind: "event" | "absence";
  record: Record<string, unknown>;
  /** The members a gathered absence line stands for (Issue
   *  #204): its clip and link marks are any member's. */
  members?: Record<string, unknown>[];
  text: string;
  start: string;
  end: string;
  multi: boolean;
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value !== "" ? value : null;
}

function revisionOf(record: Record<string, unknown>): number | null {
  const value = record["revision"];
  return typeof value === "number" ? value : null;
}

/** Every entry of the range, deduplicated by record: a spanning
 *  entry stands in each of its days' lists, and the bars are
 *  built from the records themselves, once each. */
function allEntries(range: RangeData, bootstrap: BootstrapData): GridEntry[] {
  // The grid is not a time-column layout (Issue #191, decision
  // 1), but the view's showEventTime still governs whether its
  // lines carry times at all.
  const showTime = showEventTimeOf(range.view);
  const byId = new Map<string, GridEntry>();
  const add = (entry: GridEntry) => {
    // Day lines draw the origin. It shares the actual bar's id.
    if (entry.record["movementOrigin"]) return;
    const id = stringField(entry.record, "id") ?? `${entry.start}|${entry.text}`;
    if (!byId.has(id)) byId.set(id, entry);
  };
  for (const day of range.days) {
    for (const event of day.events) {
      const span = eventSpan(event);
      if (!span) continue;
      add({
        subjectKind: "event",
        record: event,
        text: provisionalTemplateOf(event, bootstrap)
          ? provisionalLineText(event, bootstrap)
          : `${eventTimeText(event, showTime)}${eventTitle(event)}`,
        start: span.start,
        end: span.end,
        multi: span.end > span.start,
      });
    }
    for (const absence of day.absences) {
      const span = absenceSpan(absence);
      if (!span) continue;
      add({
        subjectKind: "absence",
        record: absence,
        text: absenceLineText(absence, bootstrap, showTime),
        start: span.start,
        end: span.end,
        multi: span.end > span.start,
      });
    }
  }
  // A group entered together under one role (Issue #204,
  // decision F) is one bar, not one per member: members sharing
  // the group's key and span collapse into the first member's
  // entry, its line joining their names. Bars of one member
  // keep standing as they are.
  const entries = [...byId.values()];
  const absenceEntries = entries.filter((e) => e.subjectKind === "absence");
  const seenGroups = new Set<string>();
  const out: GridEntry[] = [];
  for (const entry of entries) {
    if (entry.subjectKind !== "absence") {
      out.push(entry);
      continue;
    }
    const groupId = stringField(entry.record, "groupId");
    if (groupId === null) {
      out.push(entry);
      continue;
    }
    const key = `${groupId}|${entry.start}|${entry.end}`;
    if (seenGroups.has(key)) continue;
    const members = absenceEntries.filter(
      (e) =>
        stringField(e.record, "groupId") === groupId &&
        e.start === entry.start &&
        e.end === entry.end,
    );
    if (members.length < 2) {
      out.push(entry);
      continue;
    }
    seenGroups.add(key);
    const display = absenceDisplayEntries(
      members.map((m) => m.record),
      bootstrap,
      entry.start,
      showTime,
    );
    for (const d of display) {
      out.push({ ...entry, record: d.record, members: d.members, text: d.text });
    }
  }
  return out;
}

/** One day's single-day entries, in the rows table's order —
 *  the shared entry order of the tables (Issues #178 and
 *  #228): clock-timed lines first in start-time order, the
 *  rest by the day's saved order. The spanning entries are
 *  the bars, not lines. */
function dayLines(day: RangeDayData, bootstrap: BootstrapData, showTime = true): GridEntry[] {
  const lines: GridEntry[] = [];
  for (const event of day.events) {
    const span = eventSpan(event);
    if (!span || span.end > span.start) continue;
    lines.push({
      subjectKind: "event",
      record: event,
      text: provisionalTemplateOf(event, bootstrap)
        ? provisionalLineText(event, bootstrap)
        : `${eventTimeText(event, showTime)}${eventTitle(event)}`,
      start: span.start,
      end: span.end,
      multi: false,
    });
  }
  const singleDayAbsences = day.absences.filter((absence) => {
    const span = absenceSpan(absence);
    return span !== null && span.end <= span.start;
  });
  for (const entry of absenceDisplayEntries(singleDayAbsences, bootstrap, day.date, showTime)) {
    const span = absenceSpan(entry.record);
    if (!span) continue;
    lines.push({
      subjectKind: "absence",
      record: entry.record,
      members: entry.members,
      text: entry.text,
      start: span.start,
      end: span.end,
      multi: false,
    });
  }
  return applyEntryOrder(
    lines,
    (entry) => ({
      kind: entry.subjectKind,
      id: stringField(entry.record, "id") ?? "",
    }),
    day.entryOrder,
    (entry) => clockStartMinutes(entry.record["time"]),
  );
}

export function CalendarGrid({
  bootstrap,
  range,
  anchor,
  editor,
  drag,
  periodNav,
}: {
  bootstrap: BootstrapData;
  range: RangeData;
  /** The month the grid is showing (its padding days belong to
   *  the neighbouring months and are drawn dimmed). */
  anchor: string;
  editor?: CellEditorContext;
  /** Drag & drop moving (Issue #50): the day cells are drop
   *  targets, and changeable event lines and bars are
   *  grabbable. */
  drag?: EventDragContext;
  /** The period move (Issue #242): the grid's head is a row of
   *  weekdays with no dated cell to hold it, so it stands in a
   *  bar above the grid, in the head's own look. */
  periodNav?: PeriodNavContext;
}) {
  const [detailDate, setDetailDate] = useState<string | null>(null);
  const [detail, setDetail] = useState<DetailTarget | null>(null);

  const byDate = useMemo(() => new Map(range.days.map((day) => [day.date, day])), [range]);
  const entries = useMemo(() => allEntries(range, bootstrap), [range, bootstrap]);
  const weeks = useMemo(() => {
    const dates = range.days.map((day) => day.date);
    const out: string[][] = [];
    for (let i = 0; i < dates.length; i += 7) out.push(dates.slice(i, i + 7));
    return out;
  }, [range]);

  const month = anchor.slice(0, 7);
  const isViewer = bootstrap.role === "Viewer";
  const truncate = truncateEntriesOf(range.view);

  /** Whether an entry may open its detail modal from the grid,
   *  under the same rule as the entry cells (cells.tsx): a
   *  settled record the caller may change — a Viewer only their
   *  own absences, and a restricted-shape absence (another
   *  person's leave, its hidden texts not in the record) never,
   *  because the modal would rewrite it from what is shown. */
  const canOpen = (entry: GridEntry): boolean => {
    if (!editor) return false;
    if (revisionOf(entry.record) === null) return false;
    if (isViewer) {
      return entry.subjectKind === "absence" && entry.record["staffId"] === bootstrap.teacherId;
    }
    return entry.subjectKind === "event" || "purpose" in entry.record;
  };

  /** Whether an entry is grabbable for drag & drop moving
   *  (Issue #50): an event the caller may change, under the
   *  same rule that opens its modal — absences are not grabbed
   *  (they keep their own editors), and a Viewer changes no
   *  events at all. */
  const grabbable = (entry: GridEntry): boolean =>
    drag !== undefined &&
    !entry.record["movementOrigin"] &&
    entry.subjectKind === "event" &&
    canOpen(entry);

  /** The day a press on a period bar grabs: the bar is one
   *  element across its days, so the grabbed day is the week
   *  column under the pointer — the lane is a seven-column
   *  grid — falling back to the bar's rendered start where the
   *  geometry is unavailable. The drop then lands that day on
   *  the target day, as a rows-table line does. */
  const barGrabDate = (e: ReactPointerEvent, bar: GridEntry, week: string[]): string => {
    const renderedStart = bar.start < (week[0] as string) ? (week[0] as string) : bar.start;
    const lane = (e.currentTarget as HTMLElement).parentElement;
    const rect = lane?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return renderedStart;
    const col = Math.min(6, Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width) * 7)));
    return week[col] ?? renderedStart;
  };

  /** Opens the detail modal on one entry, framed by its kind
   *  template — the entry cells' resolution (cells.tsx): a
   *  provisional entry by the absence template it stands in
   *  for, any other by the template of its kind. */
  const openDetail = (entry: GridEntry, day: RangeDayData) => {
    const resolved =
      entry.subjectKind === "event"
        ? (provisionalTemplateOf(entry.record, bootstrap) ??
          templateForKind(bootstrap, "event", stringField(entry.record, "kind") ?? "") ??
          bootstrap.kindTemplates.find((t) => t.subjectKind === "event") ??
          null)
        : (templateForKind(bootstrap, "absence", stringField(entry.record, "kind") ?? "") ??
          bootstrap.kindTemplates.find((t) => t.subjectKind === "absence") ??
          null);
    if (!resolved) return;
    const dayScheduleId =
      typeof day.day["dayScheduleId"] === "string" ? (day.day["dayScheduleId"] as string) : null;
    // The record's group (Issue #204), as in the entry cells.
    const groupId = entry.subjectKind === "absence" ? stringField(entry.record, "groupId") : null;
    setDetail({
      subjectKind: entry.subjectKind,
      template: resolved,
      record: entry.record,
      date: day.date,
      dayScheduleId,
      dayType: typeof day.day["dayType"] === "string" ? (day.day["dayType"] as string) : null,
      groupMembers:
        groupId !== null
          ? day.absences.filter((a) => a !== entry.record && stringField(a, "groupId") === groupId)
          : undefined,
    });
  };

  const detailDay = detailDate ? (byDate.get(detailDate) ?? null) : null;

  return (
    <>
      {periodNav && <PeriodNav nav={periodNav} bar />}
      <div className="calendar-grid-wrap">
        <div className="calendar-grid">
          <div className="grid-week-head">
            {(weeks[0] ?? []).map((date) => {
              const weekday = date ? weekdayLabel(date) : "";
              return (
                <div
                  key={date}
                  className={`grid-weekday${
                    !weekendColorOf(range.view)
                      ? ""
                      : weekday === "土"
                        ? " kind-sat"
                        : weekday === "日"
                          ? " kind-holiday"
                          : ""
                  }`}
                >
                  {weekday}
                </div>
              );
            })}
          </div>
          {weeks.map((week) => {
            const weekStart = week[0] as string;
            const weekEnd = week[week.length - 1] as string;
            const weekBars = entries.filter(
              (e) => e.multi && e.start <= weekEnd && e.end >= weekStart,
            );
            const { laneOf, laneCount } = barLanes(
              weekBars.map((e) => ({
                id: stringField(e.record, "id") ?? `${e.start}|${e.text}`,
                start: e.start,
                end: e.end,
              })),
              weekStart,
            );
            const lanes: GridEntry[][] = Array.from({ length: laneCount }, () => []);
            for (const bar of weekBars) {
              const id = stringField(bar.record, "id") ?? `${bar.start}|${bar.text}`;
              const lane = laneOf.get(id);
              if (lane !== undefined) lanes[lane]?.push(bar);
            }
            return (
              <div key={weekStart} className="grid-week">
                {lanes.map((laneBars, laneIndex) => (
                  <div key={laneIndex} className="grid-bar-lane">
                    {laneBars.map((bar) => {
                      const startCol = week.indexOf(bar.start < weekStart ? weekStart : bar.start);
                      const endCol = week.indexOf(bar.end > weekEnd ? weekEnd : bar.end);
                      const day = byDate.get(bar.start < weekStart ? weekStart : bar.start);
                      const barId = stringField(bar.record, "id");
                      const classes = [
                        "grid-bar",
                        bar.start >= weekStart ? "bar-start" : "",
                        bar.end <= weekEnd ? "bar-end" : "",
                        grabbable(bar) ? "drag-grabbable" : "",
                        drag?.draggingId === barId && barId !== null ? "dragging-source" : "",
                        drag?.justMovedId === barId && barId !== null ? "just-moved" : "",
                        // The bar's text draws in its entry's
                        // style (Issue #250); the bar's own
                        // background stays the calendar's.
                        entryStyleClassName(entryStyleOf(bar.record)),
                      ]
                        .filter(Boolean)
                        .join(" ");
                      const style = {
                        gridColumn: `${startCol + 1} / ${endCol + 2}`,
                      };
                      return canOpen(bar) && day ? (
                        <button
                          key={stringField(bar.record, "id") ?? bar.text}
                          type="button"
                          className={classes}
                          style={style}
                          data-start={bar.start}
                          data-end={bar.end}
                          onPointerDown={
                            grabbable(bar)
                              ? (e) =>
                                  drag?.startDrag(
                                    bar.record,
                                    barGrabDate(e, bar, week),
                                    bar.text,
                                    e,
                                  )
                              : undefined
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            if (drag?.shouldSuppressClick()) return;
                            openDetail(bar, day);
                          }}
                        >
                          <BadgedText
                            {...entryMarks(bar.record)}
                            text={bar.text}
                            badge={badgeDefinitionOf(bootstrap, entryBadgeIdOf(bar.record))}
                          />
                          <AttachmentMark record={attachmentMarkRecord(bar.record, bar.members)} />
                        </button>
                      ) : (
                        <span
                          key={stringField(bar.record, "id") ?? bar.text}
                          className={classes}
                          style={style}
                          data-start={bar.start}
                          data-end={bar.end}
                        >
                          <BadgedText
                            {...entryMarks(bar.record)}
                            text={bar.text}
                            badge={badgeDefinitionOf(bootstrap, entryBadgeIdOf(bar.record))}
                          />
                          <AttachmentMark record={attachmentMarkRecord(bar.record, bar.members)} />
                        </span>
                      );
                    })}
                  </div>
                ))}
                <div className="grid-cells">
                  {week.map((date) => {
                    const day = byDate.get(date);
                    if (!day)
                      return <div key={date} className="grid-cell empty" data-date={date} />;
                    const mark = dayMark(day, bootstrap.masters.dayPatterns, {
                      weekendColor: weekendColorOf(range.view),
                    });
                    const lines = dayLines(day, bootstrap, showEventTimeOf(range.view));
                    const shown = truncate ? lines.slice(0, MAX_CELL_ENTRIES) : lines;
                    const hidden = lines.length - shown.length;
                    const holidayNames = day.holidays
                      .map((h) => (typeof h["name"] === "string" ? (h["name"] as string) : null))
                      .filter((n): n is string => n !== null);
                    const dailyLines = compactDailyLinesFor(day, bootstrap, range);
                    return (
                      <div
                        key={date}
                        className={`grid-cell kind-${mark.kind || "plain"}${mark.closed ? " closed" : ""}${date.slice(0, 7) !== month ? " outside" : ""}${drag?.dropDate === date ? " drop-target" : ""}`}
                        data-date={date}
                        {...(drag ? drag.dropTargetProps(date) : {})}
                        role="button"
                        tabIndex={0}
                        aria-label={`${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日の詳細`}
                        onClick={() => {
                          // The click that trails a drag dropped
                          // here is the drop, not a day selection.
                          if (drag?.shouldSuppressClick()) return;
                          setDetailDate(date);
                        }}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setDetailDate(date);
                          }
                        }}
                      >
                        <div className="grid-cell-head">
                          <span className="grid-date-num">
                            <DayGanttLink date={date}>{Number(date.slice(8, 10))}</DayGanttLink>
                          </span>
                          {holidayNames.map((name) => (
                            <span key={name} className="grid-holiday">
                              {name}
                            </span>
                          ))}
                        </div>
                        {shown.map((line) =>
                          canOpen(line) ? (
                            <button
                              key={stringField(line.record, "id") ?? line.text}
                              type="button"
                              className={`grid-entry${grabbable(line) ? " drag-grabbable" : ""}${
                                drag?.draggingId === stringField(line.record, "id") &&
                                stringField(line.record, "id") !== null
                                  ? " dragging-source"
                                  : ""
                              }${
                                drag?.justMovedId === stringField(line.record, "id") &&
                                stringField(line.record, "id") !== null
                                  ? " just-moved"
                                  : ""
                              } ${entryStyleClassName(entryStyleOf(line.record))}`}
                              onPointerDown={
                                grabbable(line)
                                  ? (e) => drag?.startDrag(line.record, date, line.text, e)
                                  : undefined
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                if (drag?.shouldSuppressClick()) return;
                                openDetail(line, day);
                              }}
                            >
                              <BadgedText
                                {...entryMarks(line.record)}
                                text={line.text}
                                badge={badgeDefinitionOf(bootstrap, entryBadgeIdOf(line.record))}
                              />
                              <AttachmentMark
                                record={attachmentMarkRecord(line.record, line.members)}
                              />
                            </button>
                          ) : (
                            <span
                              key={stringField(line.record, "id") ?? line.text}
                              className={`grid-entry ${entryStyleClassName(entryStyleOf(line.record))}`}
                            >
                              <BadgedText
                                {...entryMarks(line.record)}
                                text={line.text}
                                badge={badgeDefinitionOf(bootstrap, entryBadgeIdOf(line.record))}
                              />
                              <AttachmentMark
                                record={attachmentMarkRecord(line.record, line.members)}
                              />
                            </span>
                          ),
                        )}
                        {hidden > 0 && <div className="grid-more">他{hidden}件</div>}
                        {dailyLines.map((line) => (
                          <div key={line.columnId} className="grid-daily">
                            {line.parts.some((p) => p.badge) ? (
                              <>
                                {line.itemName}：
                                {/* A daily value is not an entry's title:
                                    its 【…】 stays as written (Issue #317). */}
                                <NameMarkOff>
                                  {line.parts.map((part, i) => (
                                    <Fragment key={i}>
                                      {i > 0 && "／"}
                                      <BadgedText text={part.text} badge={part.badge} />
                                    </Fragment>
                                  ))}
                                </NameMarkOff>
                              </>
                            ) : (
                              line.text
                            )}
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
        {detailDay && (
          <DayDetail
            bootstrap={bootstrap}
            range={range}
            day={detailDay}
            editor={editor}
            drag={drag}
            onClose={() => setDetailDate(null)}
          />
        )}
        {detail && editor && (
          <DetailModal
            target={detail}
            bootstrap={bootstrap}
            api={editor.api}
            onSaved={editor.onSaved}
            onUnauthorizedError={editor.onUnauthorizedError}
            onClose={() => setDetail(null)}
          />
        )}
      </div>
    </>
  );
}

/** The compact daily lines of one cell, from the view's own
 *  columns: the symbol / boolean daily items — the kinds that
 *  read at a glance — with a value that day, as 「項目名：値」.
 *  The prototype's grid drew the same line; the rest of the
 *  day's values read in the day detail, which draws every
 *  column. */
function compactDailyLinesFor(
  day: RangeDayData,
  bootstrap: BootstrapData,
  range: RangeData,
): { columnId: string; text: string; parts: DailyCellPart[]; itemName: string }[] {
  const out: { columnId: string; text: string; parts: DailyCellPart[]; itemName: string }[] = [];
  const columns = [...range.view.columns].sort((a, b) => a.sort - b.sort);
  for (const column of columns) {
    if (column.sourceKind !== "daily_item") continue;
    const item = bootstrap.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
    if (!item || (item.valueType !== "symbol" && item.valueType !== "boolean")) continue;
    // The grid's line is a compact one-liner: a column that
    // stands its parts one per line in the tables joins them
    // here with "／" instead, so the parts never run together
    // without a separator on the grid (Issue #240, review).
    // The day detail draws the column itself, with its own
    // setting.
    const text = dailyCellText(day, { ...column, lineBreakParts: false }, bootstrap);
    if (text)
      out.push({
        columnId: column.id,
        text: `${item.name}：${text}`,
        // The parts ride along for their badges (Issue #251):
        // the line's text is the parts' join, and a part's
        // badge stands before the part, as in the tables.
        parts: dailyCellStyledParts(day, { ...column, lineBreakParts: false }, bootstrap),
        itemName: item.name,
      });
  }
  return out;
}
