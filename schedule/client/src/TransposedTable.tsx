import { entryMarks } from "@school-manage/calendar-types";
import {
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  applyEntryOrder,
  clockStartMinutes,
  spanColor,
  spanLabel,
  spanLinesFirst,
  type SpanPiece,
} from "@school-manage/calendar-types";
import { AttachmentMark } from "./AttachmentMark";
import { COL_HEAD_CLASS, useHeadingFit } from "./headingFit";
import { BadgeMark, EntryText } from "./cellText";
import { DayGanttLink } from "./DayGanttLink";
import { entryNarrowRef } from "./entryNarrow";
import {
  DailyCell,
  hasActiveLeaveGuard,
  isImeKeyEvent,
  runActiveLeaveGuard,
  useCloseOnOutsidePointer,
  type CellEditorContext,
} from "./cells";
import { DetailModal, type DetailTarget } from "./DetailModal";
import type { EventDragContext } from "./drag";
import { PeriodNav, type PeriodNavContext } from "./PeriodNav";
import {
  SpanSegment,
  entryColorHex,
  spanCellModels,
  spanCellProps,
  spanKeyOfLine,
  spanMarks,
  spanStyleOf,
  type SpanCellModel,
} from "./spans";
import {
  hasDailyBase,
  badgeDefinitionOf,
  dailyValueBadgeIdOf,
  dailyValueForTarget,
  dailyValueStyleOf,
  dailyValueText,
  dayMark,
  entryBadgeIdOf,
  entryStyleClassName,
  entryStyleOf,
  eventTargetIds,
  eventTimeText,
  eventTitle,
  plainDailyValue,
  provisionalTemplateOf,
  showEventTimeOf,
  showWeekdayOf,
  weekendColorOf,
  templateForKind,
  transposedModel,
  weekdayLabel,
} from "./lib";
import type {
  BootstrapData,
  ItemDefinitionData,
  RangeData,
  RangeDayData,
  ViewColumnData,
} from "./types";

/**
 * The transposed table (Issue #45; DESIGN schedule 4.8,
 * 5.2 scenario 5): rows are the members of the view's target
 * axis — the clubs of a junior-high school, in the scenario —
 * and columns are the days of the view's period scope (lib's
 * transposedRange). Each cell is that target's daily value for
 * the day, drawn and edited through the shared DailyCell in its
 * one-target slice: the value written here is the same
 * per-target DailyValue the L1 table groups into one cell
 * (4.8.2), so the two tables read and write one datum, never a
 * copy. An event that names the row's target as one of its
 * targets stands in the cell under the values, and opens its
 * detail modal on a click, as in every layout.
 *
 * A value of a shown item that carries no target stands in a
 * （対象指定なし） row of its own, as the prototype drew it, so
 * a whole-school value typed against a per-target item is
 * never invisible. A view whose daily items range over no
 * axis has no rows to draw: the table says what it needs
 * instead of standing empty.
 *
 * Without an editor (the public screen) the table is
 * read-only, as in L3–L5.
 */
export function TransposedTable({
  bootstrap,
  range,
  editor,
  drag,
  periodNav,
}: {
  bootstrap: BootstrapData;
  range: RangeData;
  editor?: CellEditorContext;
  /** The drag & drop move (Issue #50, #222): an event drawn
   *  across its days here moves as a whole from its piece or its
   *  label (Issue #267, 論点5), each day cell being a drop
   *  target, as in the rows tables. */
  drag?: EventDragContext;
  /** The period move (Issue #242): the head's left cell is the
   *  axis name's; the move stands in it, with the axis name
   *  kept small under it so the column still names itself. */
  periodNav?: PeriodNavContext;
}) {
  const [detail, setDetail] = useState<DetailTarget | null>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [seed, setSeed] = useState<{ key: string; text: string } | null>(null);
  const activeKeyRef = useRef<string | null>(null);
  activeKeyRef.current = activeKey;
  // The same closing rules as the rows tables (Issue #173): a
  // press outside the active cell ends its turn — after the
  // active time editor's leave guard has committed its draft
  // (Issue #194); an invalid value keeps the cell open. Esc
  // keeps the plain deactivate: it discards.
  const deactivate = () => {
    setActiveKey(null);
    setSeed(null);
  };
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

  const columns = [...range.view.columns].sort((a, b) => a.sort - b.sort);
  const model = transposedModel(bootstrap, columns);
  const spanStyle = spanStyleOf(bootstrap);

  if (!model) {
    return (
      <p className="transposed-notice">
        転置表には、対象のまとまり（学年・部活動など）を持つ日次項目の列が必要です。表の列に、下校時刻や部活動のような対象別項目を入れてください。
      </p>
    );
  }
  if (model.entries.length === 0) {
    return (
      <p className="transposed-notice">
        「{model.axisLabel}」の対象がまだ登録されていません。設定の「対象のまとまり」で
        {model.axisLabel}の対象（部活動なら各部）を追加すると、行として並びます。
      </p>
    );
  }

  const hasBase = model.shown.some(({ item }) => hasDailyBase(item));
  const hasLooseValues =
    hasBase ||
    range.days.some((day) =>
      model.shown.some(({ item }) => plainDailyValue(day, item) !== undefined),
    );
  const rows: { targetId: string | null; name: string }[] = [
    ...model.entries.map((e) => ({ targetId: e.id as string | null, name: e.name })),
    ...(hasLooseValues
      ? [{ targetId: null, name: hasBase ? "基本（全校一律）" : "（対象指定なし）" }]
      : []),
  ];

  const openEventDetail = (event: Record<string, unknown>, day: RangeDayData) => {
    const resolved =
      provisionalTemplateOf(event, bootstrap) ??
      templateForKind(bootstrap, "event", stringField(event, "kind") ?? "") ??
      bootstrap.kindTemplates.find((t) => t.subjectKind === "event") ??
      null;
    if (!resolved) return;
    const scheduleId = day.day["dayScheduleId"];
    setDetail({
      subjectKind: "event",
      template: resolved,
      record: event,
      date: day.date,
      dayScheduleId: typeof scheduleId === "string" ? scheduleId : null,
      dayType: typeof day.day["dayType"] === "string" ? (day.day["dayType"] as string) : null,
    });
  };

  const cellShell = (
    day: RangeDayData,
    column: ViewColumnData,
    targetId: string | null,
    item: ItemDefinitionData,
  ) => {
    const key = `${day.date}|${column.id}|${targetId ?? ""}`;
    const active = activeKey === key;
    // Only items that support a base may write the shared default row.
    if (targetId === null && hasBase && !hasDailyBase(item) && !plainDailyValue(day, item))
      return null;
    const editable =
      editor !== undefined &&
      item.valueType !== "event_list" &&
      (targetId !== null || hasDailyBase(item));
    const value =
      targetId === null
        ? plainDailyValue(day, item)
        : (dailyValueForTarget(day, item, targetId) ??
          (hasDailyBase(item) ? plainDailyValue(day, item) : undefined));
    return (
      <div
        key={column.id}
        className={`transposed-cell${editable && active ? " cell-active" : ""}`}
        data-date={day.date}
        data-target={targetId ?? ""}
        tabIndex={editable ? 0 : undefined}
        onClick={
          editable
            ? () => {
                activateGuarded(key);
              }
            : undefined
        }
        onKeyDown={
          editable
            ? (e: ReactKeyboardEvent) => {
                if (e.target !== e.currentTarget || active || e.ctrlKey || e.metaKey || e.altKey) {
                  return;
                }
                if (isImeKeyEvent(e)) {
                  activateGuarded(key);
                  return;
                }
                if (e.key.length === 1) {
                  activateGuarded(key, e.key);
                }
              }
            : undefined
        }
      >
        {model.shown.length > 1 && <span className="transposed-item-name">{item.name}</span>}
        {editor && editable ? (
          <DailyCell
            day={day}
            column={column}
            bootstrap={bootstrap}
            editor={editor}
            active={active}
            seedText={seed?.key === key ? seed.text : null}
            onActivate={() => activateGuarded(key)}
            onDeactivate={deactivate}
            targetId={targetId}
          />
        ) : (
          <>
            {value ? (
              <span className={entryStyleClassName(dailyValueStyleOf(value))}>
                {/* The value's badge stands before its text
                    here too (Issue #251): this read-only branch
                    is what a viewer and the public screen see,
                    so the mark must not wait for the editor's
                    DailyCell resting display. */}
                {badgeDefinitionOf(bootstrap, dailyValueBadgeIdOf(value)) ? (
                  <>
                    <BadgeMark
                      badge={badgeDefinitionOf(bootstrap, dailyValueBadgeIdOf(value))}
                    />{" "}
                  </>
                ) : null}
                {dailyValueText(value, item)}
              </span>
            ) : (
              ""
            )}
          </>
        )}
      </div>
    );
  };

  const marks = new Map(
    range.days.map(
      (day) =>
        [
          day.date,
          dayMark(day, bootstrap.masters.dayPatterns, { weekendColor: weekendColorOf(range.view) }),
        ] as const,
    ),
  );
  // A span that crosses a month boundary (a school year, a
  // two-week span over the turn of a month) names the month
  // where it changes, so a column's day number never stands
  // alone; a single month needs no such label.
  const multiMonth = range.from.slice(0, 7) !== range.to.slice(0, 7);
  // The day columns' headings stand at the rows tables' one size
  // too (Issue #271 論点2, #356).
  const headRef = useRef<HTMLDivElement | null>(null);
  useHeadingFit(headRef);

  return (
    <div ref={headRef} className="rows-table-wrap transposed-wrap">
      <table className="rows-table transposed-table">
        <thead>
          <tr>
            <th scope="col" className="target-col">
              {periodNav ? (
                <>
                  <PeriodNav nav={periodNav} />
                  <span className="target-axis-label">{model.axisLabel}</span>
                </>
              ) : (
                model.axisLabel
              )}
            </th>
            {range.days.map((day, index) => {
              const mark = marks.get(day.date) ?? { kind: "", closed: false, sub: "" };
              const monthStart = multiMonth && (index === 0 || day.date.slice(8, 10) === "01");
              return (
                <th
                  key={day.date}
                  scope="col"
                  data-date={day.date}
                  className={`${COL_HEAD_CLASS} day-col kind-${mark.kind || "plain"}${mark.closed ? " closed" : ""}`}
                >
                  {monthStart && (
                    <span className="date-month">{Number(day.date.slice(5, 7))}月</span>
                  )}
                  <DayGanttLink date={day.date}>
                    <span className="date-num">{Number(day.date.slice(8, 10))}</span>{" "}
                    {showWeekdayOf(range.view) && (
                      <span className="date-weekday">{weekdayLabel(day.date)}</span>
                    )}
                  </DayGanttLink>
                  {mark.sub && <span className="date-sub">{mark.sub}</span>}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, track) => {
            // The target's own event lines under the day's
            // cells read in the shared entry order, like
            // every other listing of a day's entries
            // (Issues #178 and #228).
            const eventsByDay = range.days.map((day) =>
              row.targetId !== null
                ? applyEntryOrder(
                    day.events.filter((e) => eventTargetIds(e).includes(row.targetId as string)),
                    (event) => ({
                      kind: "event" as const,
                      id: stringField(event, "id") ?? "",
                    }),
                    day.entryOrder,
                    (event) => clockStartMinutes(event["time"]),
                  )
                : [],
            );
            const textOf = (event: Record<string, unknown>) =>
              `${eventTimeText(event, showEventTimeOf(range.view))}${eventTitle(event)}`;
            // The span drawing across the row (Issue #267, 論点2):
            // the days run across here, so an event covering
            // several days draws along the cells' top edge, in
            // the row's lanes.
            const spanModels = spanCellModels(
              spanStyle,
              "across",
              range.days.map((d) => d.date),
              eventsByDay.map((events) =>
                events.map((event) => ({
                  kind: "event" as const,
                  members: [event],
                  text: textOf(event),
                  markChars: spanStyle === "frame" ? spanMarks(bootstrap, event, [event]).chars : 0,
                })),
              ),
              track,
            );
            return (
              <tr key={row.targetId ?? "none"} data-target={row.targetId ?? ""}>
                <th scope="row" className="target-cell">
                  {row.name}
                </th>
                {range.days.map((day, dayIndex) => {
                  const spanModel: SpanCellModel | undefined = spanModels[dayIndex];
                  const pieceOf = (event: Record<string, unknown>): SpanPiece | undefined => {
                    const key = spanKeyOfLine({ kind: "event", members: [event], text: "" });
                    return key ? spanModel?.pieces.find((p) => p.key === key) : undefined;
                  };
                  const { spans: spanEvents, rest: targetEvents } = spanLinesFirst(
                    eventsByDay[dayIndex] ?? [],
                    (event) => pieceOf(event)?.lane,
                  );
                  const spanProps = spanCellProps(spanModel, "5px");
                  const openable = (event: Record<string, unknown>) =>
                    editor !== undefined && typeof event["revision"] === "number";
                  // A spanning event grabs from its piece and its
                  // label for a whole-period move (論点5), by the
                  // rows tables' rule: a writer's, never a
                  // viewer's, and only a record with a revision.
                  const grabOf = (event: Record<string, unknown>) =>
                    drag !== undefined && openable(event) && bootstrap.role !== "Viewer"
                      ? (e: ReactPointerEvent<HTMLElement>) =>
                          drag.startDrag(event, day.date, textOf(event), e)
                      : undefined;
                  const openOf = (event: Record<string, unknown>) => () => {
                    if (drag?.shouldSuppressClick()) return;
                    openEventDetail(event, day);
                  };
                  return (
                    <td
                      key={day.date}
                      className={`kind-${marks.get(day.date)?.kind || "plain"}${marks.get(day.date)?.closed ? " closed" : ""}${spanProps ? ` ${spanProps.className}` : ""}${drag !== undefined && drag.dropDate === day.date ? " drop-target" : ""}`}
                      style={spanProps?.style}
                      {...(drag ? drag.dropTargetProps(day.date) : {})}
                    >
                      {spanModel &&
                        spanEvents.map((event) => {
                          const piece = pieceOf(event) as SpanPiece;
                          return (
                            <SpanSegment
                              key={`seg:${piece.key}`}
                              model={spanModel}
                              piece={piece}
                              text={textOf(event)}
                              record={event}
                              focusable={
                                spanLabel(spanModel.style, piece, textOf(event)) === null &&
                                piece.shownIndex === 0
                              }
                              marks={spanMarks(bootstrap, event, [event]).node}
                              onOpen={openable(event) ? openOf(event) : undefined}
                              onPointerDown={grabOf(event)}
                            />
                          );
                        })}
                      {spanModel &&
                        spanEvents.map((event) => {
                          const piece = pieceOf(event) as SpanPiece;
                          const label = spanLabel(spanModel.style, piece, textOf(event));
                          if (!label) return null;
                          const labelStyle = {
                            "--origin": `--arrow-${piece.lane}`,
                            "--lane": piece.lane,
                            "--span-color": spanColor(piece.lane, entryColorHex(event)),
                          } as CSSProperties;
                          const className = `transposed-event span-label${label.quiet ? " span-label-quiet" : ""} ${entryStyleClassName(entryStyleOf(event))}`;
                          return openable(event) ? (
                            <button
                              key={`label:${piece.key}`}
                              type="button"
                              className={`${className}${grabOf(event) ? " drag-grabbable" : ""}`}
                              style={labelStyle}
                              onPointerDown={grabOf(event)}
                              onClick={openOf(event)}
                            >
                              <EntryText {...entryMarks(event)} text={label.text} badge={null} />
                              <AttachmentMark record={event} />
                            </button>
                          ) : (
                            <span
                              key={`label:${piece.key}`}
                              className={className}
                              style={labelStyle}
                            >
                              <EntryText {...entryMarks(event)} text={label.text} badge={null} />
                              <AttachmentMark record={event} />
                            </span>
                          );
                        })}
                      {model.shown.map(({ column, item }) =>
                        cellShell(day, column, row.targetId, item),
                      )}
                      {targetEvents.map((event) => {
                        // The event lines carry their times the
                        // rows tables' way (Issue #191): the same
                        // EntryText split, in the same fixed time
                        // column, and the view's showEventTime.
                        const text = `${eventTimeText(event, showEventTimeOf(range.view))}${eventTitle(event)}`;
                        const id = stringField(event, "id") ?? text;
                        return editor && typeof event["revision"] === "number" ? (
                          <button
                            key={id}
                            type="button"
                            className={`transposed-event ${entryStyleClassName(entryStyleOf(event))}`}
                            ref={entryNarrowRef}
                            onClick={() => openEventDetail(event, day)}
                          >
                            <EntryText
                              {...entryMarks(event)}
                              text={text}
                              badge={badgeDefinitionOf(bootstrap, entryBadgeIdOf(event))}
                            />
                            <AttachmentMark record={event} />
                          </button>
                        ) : (
                          <span
                            key={id}
                            className={`transposed-event ${entryStyleClassName(entryStyleOf(event))}`}
                            ref={entryNarrowRef}
                          >
                            <EntryText
                              {...entryMarks(event)}
                              text={text}
                              badge={badgeDefinitionOf(bootstrap, entryBadgeIdOf(event))}
                            />
                            <AttachmentMark record={event} />
                          </span>
                        );
                      })}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {model.others.length > 0 && (
        <p className="transposed-note">
          ※ {model.others.map((i) => i.name).join("、")} は、この転置表の対象のまとまり（
          {model.axisLabel}）の項目ではないため表示していません。
        </p>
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
  );
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value !== "" ? value : null;
}
