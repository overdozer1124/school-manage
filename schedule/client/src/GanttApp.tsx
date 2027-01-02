import { addDays } from "@school-manage/calendar-types";
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { ForbiddenError, UnauthorizedError, platformLoginUrl, type ScheduleApi } from "./api";
import { BoardDatePicker } from "./BoardApp";
import {
  ganttDay,
  ganttExitHref,
  ganttModel,
  ganttPosition,
  ganttSearch,
  openingView,
  tablePlaceOf,
  type GanttAxis,
  type GanttBar,
  type GanttRow,
} from "./gantt";
import { dayMark, localToday, weekdayLabel } from "./lib";
import { OperatorBanner } from "./OperatorBanner";
import type { BootstrapData, DayGanttData } from "./types";
import "./gantt.css";

/**
 * One day of the school as a gantt chart (Issue #395): the day's
 * events on top, and under them a row for everyone on the roster,
 * so that a look tells who is missing at what time — and who is
 * not. It is read-only, and is given only what it draws
 * (getDayGantt): a leave's purpose and note never reach it.
 */
export function GanttApp({
  api,
  initialDate = null,
  onUnauthorized,
}: {
  api: ScheduleApi;
  /** The day the address names; today without one. */
  initialDate?: string | null;
  /** Tests observe the redirect instead of navigating. */
  onUnauthorized?: () => void;
}) {
  const [date, setDate] = useState(() => initialDate ?? localToday());
  const [data, setData] = useState<{ bootstrap: BootstrapData; day: DayGanttData } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;

  useEffect(() => {
    let issued = 0;
    const load = async () => {
      const turn = ++issued;
      try {
        if (!api.getDayGantt) throw new Error("この画面は利用できません");
        const [bootstrap, day] = await Promise.all([api.getBootstrap(), api.getDayGantt({ date })]);
        // A slow answer never replaces a newer one, or another day's.
        if (turn !== issued) return;
        setData({ bootstrap, day });
        setFailure(null);
      } catch (cause) {
        if (turn !== issued) return;
        // Without the right to read, nothing already read stays up.
        if (cause instanceof UnauthorizedError || cause instanceof ForbiddenError) setData(null);
        if (cause instanceof UnauthorizedError) {
          if (onUnauthorizedRef.current) onUnauthorizedRef.current();
          else window.location.assign(platformLoginUrl());
          return;
        }
        setFailure(cause instanceof Error ? cause.message : "読み込みに失敗しました");
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      issued += 1;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [api, date]);

  useEffect(() => {
    document.title = `一日の動静 ${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
  }, [date]);

  // The address follows the day, for a reload or a copied link.
  const show = (next: string) => {
    window.history.replaceState(null, "", ganttSearch(window.location.search, next));
    setFailure(null);
    setDate(next);
  };

  // What was read for another day is not this day's.
  const shown = data && data.day.date === date ? data : null;
  const mark = shown && dayMark(ganttDay(shown.day), shown.bootstrap.masters.dayPatterns);
  const { pathname, search } = window.location;
  // The table the way back opens, by the rule it opens by.
  const table = data && openingView(data.bootstrap.views, tablePlaceOf(search).viewId);
  return (
    <>
      <OperatorBanner bootstrap={data?.bootstrap} />
      <main className="gantt" data-date={date}>
        <header className="gantt-head">
          {/* First, at the top left: near the date pressed to come
              here (Issue #404). */}
          <a className="btn btn-quiet gantt-back" href={ganttExitHref(pathname, search)}>
            <span aria-hidden="true">← </span>
            {table?.name ?? "予定表"}に戻る
          </a>
          <h1 className={mark ? `kind-${mark.kind || "plain"}` : undefined}>
            {Number(date.slice(0, 4))}年{Number(date.slice(5, 7))}月{Number(date.slice(8, 10))}日
            <span className="gantt-weekday">（{weekdayLabel(date)}）</span>
            {mark?.sub && <small>{mark.sub}</small>}
          </h1>
          <nav className="gantt-nav" aria-label="日付の切り替え">
            <button type="button" className="btn" onClick={() => show(addDays(date, -1))}>
              前日
            </button>
            <button type="button" className="btn" onClick={() => show(localToday())}>
              今日
            </button>
            <button type="button" className="btn" onClick={() => show(addDays(date, 1))}>
              翌日
            </button>
            <BoardDatePicker key={date} date={date} onPick={show} />
          </nav>
        </header>
        {failure && <p role="alert">{shown ? `更新できていません（${failure}）` : failure}</p>}
        {shown ? (
          <GanttChart bootstrap={shown.bootstrap} day={shown.day} />
        ) : (
          !failure && <p>読み込み中…</p>
        )}
      </main>
    </>
  );
}

const hourLabel = (minutes: number) => `${minutes / 60}`;
const percent = (value: number) => `${value}%`;

function GanttChart({ bootstrap, day }: { bootstrap: BootstrapData; day: DayGanttData }) {
  const model = useMemo(() => ganttModel(day, bootstrap), [day, bootstrap]);
  const { axis } = model;
  const tip = useBarTip();
  const absent = model.staff.filter((row) => row.away);
  const style = { "--gantt-hours": (axis.end - axis.start) / 60 } as CSSProperties;
  const place = (span: { start: number; end: number }): CSSProperties => {
    const { left, width } = ganttPosition(span, axis);
    return { left: percent(left), width: percent(width) };
  };
  const line = (row: GanttRow, className = "") => (
    <tr key={row.id} className={`${className} ${row.away ? "gantt-away" : ""}`.trim()}>
      <th scope="row">{row.name}</th>
      <td>
        <div className="gantt-track" style={{ "--gantt-lanes": row.lanes } as CSSProperties}>
          {row.bars.length > 0 && (
            <ul>
              {row.bars.map((bar) => (
                <Bar key={bar.id} bar={bar} axis={axis} rowName={row.name} tip={tip} />
              ))}
            </ul>
          )}
        </div>
      </td>
    </tr>
  );
  return (
    <>
      <div className="gantt-summary">
        <p>
          <strong>不在のある人 {absent.length}人</strong>
          {absent.length > 0 && `：${absent.map((row) => row.name).join("・")}`}
        </p>
        <ul className="gantt-legend" aria-label="凡例">
          <li>
            <i className="gantt-swatch tone-leave" />
            休暇
          </li>
          <li>
            <i className="gantt-swatch tone-trip" />
            出張・研修など
          </li>
          <li>
            <i className="gantt-swatch tone-event" />
            行事
          </li>
        </ul>
      </div>
      <div className="gantt-scroll">
        <table className="gantt-table" style={style}>
          <thead>
            <tr>
              <th scope="col">時刻</th>
              <th scope="col">
                <span className="visually-hidden">
                  {hourLabel(axis.start)}時から{hourLabel(axis.end)}時まで
                </span>
                <div className="gantt-hours" aria-hidden="true">
                  {model.awayByHour.map(({ start }) => (
                    <span key={start} style={place({ start, end: start + 60 })}>
                      {hourLabel(start)}:00
                    </span>
                  ))}
                </div>
                {model.periods.length > 0 && (
                  <div className="gantt-periods" aria-hidden="true">
                    {model.periods.map((period) => (
                      <span key={period.label} style={place(period)}>
                        {period.label}
                      </span>
                    ))}
                  </div>
                )}
              </th>
            </tr>
          </thead>
          <tbody>
            {line(model.events, "gantt-events")}
            <tr className="gantt-count">
              <th scope="row">不在の人数</th>
              <td>
                <div className="gantt-hours">
                  {model.awayByHour.map(({ start, count }) => (
                    <Fragment key={start}>
                      <span
                        className={count > 0 ? "gantt-some" : undefined}
                        style={place({ start, end: start + 60 })}
                      >
                        <span className="visually-hidden">{hourLabel(start)}時台 </span>
                        {count}
                        <span className="visually-hidden">人 </span>
                      </span>
                    </Fragment>
                  ))}
                </div>
              </td>
            </tr>
          </tbody>
          <tbody className="gantt-staff">{model.staff.map((row) => line(row))}</tbody>
        </table>
      </div>
      {tip.node}
    </>
  );
}

type BarTip = ReturnType<typeof useBarTip>;

/** One bar. Its words are cut to its width; the tooltip gives the
 *  whole of them under the pointer and on the keyboard's focus. */
function Bar({
  bar,
  axis,
  rowName,
  tip,
}: {
  bar: GanttBar;
  axis: GanttAxis;
  rowName: string;
  tip: BarTip;
}) {
  const { left, width } = ganttPosition(bar, axis);
  const classes = ["gantt-bar", `tone-${bar.tone}`];
  if (bar.whole) classes.push("gantt-whole");
  if (bar.open) classes.push("gantt-open");
  if (bar.cancelled) classes.push("gantt-cancelled");
  return (
    <li
      className={classes.join(" ")}
      style={
        { left: percent(left), width: percent(width), "--gantt-lane": bar.lane } as CSSProperties
      }
    >
      <span
        className="gantt-bar-text"
        role="img"
        tabIndex={0}
        aria-label={bar.full}
        onMouseEnter={(e) => tip.show(e.currentTarget, `${rowName}：${bar.full}`)}
        onMouseLeave={(e) => tip.leave(e.currentTarget)}
        onFocus={(e) => tip.show(e.currentTarget, `${rowName}：${bar.full}`)}
        onBlur={tip.hide}
      >
        {bar.text}
      </span>
    </li>
  );
}

const TIP_GAP = 6;

/** The one tooltip of the chart, fixed to the window so that the
 *  chart's scrolling frame does not cut it. */
function useBarTip() {
  const [shown, setShown] = useState<{ anchor: HTMLElement; text: string } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const show = useCallback((anchor: HTMLElement, text: string) => setShown({ anchor, text }), []);
  const hide = useCallback(() => setShown(null), []);
  // The pointer leaving a bar the keyboard stands on takes nothing away.
  const leave = useCallback(
    (anchor: HTMLElement) =>
      setShown((now) => (now?.anchor === anchor && document.activeElement !== anchor ? null : now)),
    [],
  );
  useLayoutEffect(() => {
    if (!shown) return;
    const place = () => {
      const tip = ref.current;
      if (!tip) return;
      const bar = shown.anchor.getBoundingClientRect();
      const left = Math.min(bar.left, window.innerWidth - tip.offsetWidth - TIP_GAP);
      const below = bar.bottom + TIP_GAP;
      const fits = below + tip.offsetHeight <= window.innerHeight;
      tip.style.left = `${Math.max(TIP_GAP, left)}px`;
      tip.style.top = `${fits ? below : bar.top - TIP_GAP - tip.offsetHeight}px`;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShown(null);
    };
    place();
    // Focusing a bar may scroll it into sight: the tooltip follows.
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("keydown", onKey);
    };
  }, [shown]);
  const node = shown && (
    <div ref={ref} className="gantt-tip" role="tooltip">
      {shown.text}
    </div>
  );
  return { show, hide, leave, node };
}
