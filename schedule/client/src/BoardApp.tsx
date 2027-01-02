import { addDays, entryMarks, isValidDateString } from "@school-manage/calendar-types";
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ForbiddenError, UnauthorizedError, platformLoginUrl, type ScheduleApi } from "./api";
import {
  BOARD_LONG_READ_DAYS,
  BOARD_MIN_PX,
  BOARD_READ_DAYS,
  boardColumns,
  boardExitHref,
  boardLeaveFit,
  boardLeaveLines,
  boardLeaveSizes,
  boardSearch,
  boardViewOf,
  isLeaveColumn,
  nextWeekday,
  nextWorkingDay,
  type BoardLeaveLine,
  type BoardMode,
} from "./board";
import { EntryText, NameMarkProvider, StyledPartsText } from "./cellText";
import { entryCellLines } from "./cells";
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
  isDeadlineColumn,
  localToday,
  showEventTimeOf,
  weekdayLabel,
} from "./lib";
import { OperatorBanner } from "./OperatorBanner";
import { DeadlineTaskLine } from "./tasks";
import type {
  BootstrapData,
  DeadlineTaskData,
  RangeData,
  RangeDayData,
  ViewColumnData,
} from "./types";
import "./board.css";

/** How often the board reads everything again. */
export const BOARD_REFRESH_MS = 2 * 60 * 1000;
/** How often the board looks at the clock for a new day. */
export const BOARD_CLOCK_MS = 15 * 1000;

const MODE_LABELS: Record<BoardMode, string> = {
  today: "今日",
  next: "次の業務日",
  date: "指定した日",
};

interface BoardData {
  bootstrap: BootstrapData;
  /** Null when the school lists no table. */
  range: RangeData | null;
  /** The tasks shared with everyone due in the days read. */
  tasks: DeadlineTaskData[];
  loadedAt: Date;
}

const systemNow = (): Date => new Date();

/**
 * The staff-room board (Issue #372): one day of a table, as large
 * as the monitor allows, left standing all day. It is read-only
 * and makes only the reads every staff table makes (getBootstrap,
 * getRange and the 〆切 column's tasks) with the signed-in person's
 * own session, so what it may show — a leave's hidden purpose above
 * all — is decided by the server exactly as for the tables, and
 * the lines are built by the tables' own functions. Of the tasks
 * (Issue #380) it asks for the shared ones alone: everyone in the
 * room reads the monitor, so the signed-in person's own tasks have
 * no place on it.
 *
 * It reads again every BOARD_REFRESH_MS and whenever the page
 * comes back into sight. A failed read keeps the last good day
 * up, with a note saying so. The days read run past the shown
 * one, so the change of date redraws at once and then reads. The
 * date board (Issue #392) reads its one day alone and does not
 * follow the clock.
 */
export function BoardApp({
  api,
  mode,
  date: namedDate = null,
  viewId = null,
  onUnauthorized,
  onNavigate = (href) => window.location.assign(href),
  now = systemNow,
}: {
  api: ScheduleApi;
  mode: BoardMode;
  /** The day the address names, for the date board. */
  date?: string | null;
  /** The table the address names. */
  viewId?: string | null;
  /** Tests observe the redirect instead of navigating. */
  onUnauthorized?: () => void;
  /** Tests observe the date picker's move instead of navigating. */
  onNavigate?: (href: string) => void;
  /** Tests set the clock. Must keep its identity between renders. */
  now?: () => Date;
}) {
  const [data, setData] = useState<BoardData | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [today, setToday] = useState(() => localToday(now()));
  const fixedDate = mode === "date" ? namedDate : null;
  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;

  useEffect(() => {
    let stopped = false;
    let issued = 0;
    let settled = 0;
    let shownToday = localToday(now());

    const load = async () => {
      const turn = ++issued;
      // A slow answer never replaces a newer one.
      const outdated = () => stopped || turn < settled;
      try {
        const from = fixedDate ?? localToday(now());
        const bootstrap = await api.getBootstrap();
        const view = boardViewOf(bootstrap.views, viewId);
        const read = (days: number) =>
          view ? api.getRange({ from, to: addDays(from, days), viewId: view.id }) : null;
        let range = await read(fixedDate ? 0 : BOARD_READ_DAYS);
        if (range && mode === "next" && nextWorkingDay(range.days, from) === null) {
          range = await read(BOARD_LONG_READ_DAYS);
        }
        const tasks =
          range && api.getDeadlineTasks
            ? await api.getDeadlineTasks({
                viewId: range.view.id,
                from: range.from,
                to: range.to,
                sharedOnly: true,
              })
            : { items: [] };
        if (outdated()) return;
        settled = turn;
        setData({ bootstrap, range, tasks: tasks.items, loadedAt: now() });
        setFailure(null);
      } catch (cause) {
        if (outdated()) return;
        settled = turn;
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
    /** Follows the clock; true when the date has changed. A named
     *  day never does. */
    const followDate = (): boolean => {
      if (fixedDate) return false;
      const date = localToday(now());
      if (date === shownToday) return false;
      shownToday = date;
      setToday(date);
      return true;
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      followDate();
      void load();
    };

    void load();
    const refresh = window.setInterval(() => void load(), BOARD_REFRESH_MS);
    const clock = window.setInterval(() => {
      if (followDate()) void load();
    }, BOARD_CLOCK_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearInterval(refresh);
      window.clearInterval(clock);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [api, mode, fixedDate, viewId, now]);

  // The monitors' windows are told apart by their titles.
  useEffect(() => {
    document.title = `掲示表示（${MODE_LABELS[mode]}）`;
  }, [mode]);

  const range = data?.range ?? null;
  const working = range && mode === "next" ? nextWorkingDay(range.days, today) : null;
  const date = mode === "next" ? (working ?? nextWeekday(today)) : (fixedDate ?? today);
  const day = range?.days.find((d) => d.date === date);
  const links = <BoardLinks mode={mode} date={fixedDate} viewId={viewId} onNavigate={onNavigate} />;

  if (!data || !range || !day) {
    return (
      <>
        <OperatorBanner bootstrap={data?.bootstrap} />
        <main className="board board-message">
          {failure ? (
            <p role="alert">{failure}</p>
          ) : data && !range ? (
            <p>表示できる表がありません。</p>
          ) : (
            <p>読み込み中…</p>
          )}
          {links}
        </main>
      </>
    );
  }
  return (
    <NameMarkProvider bootstrap={data.bootstrap}>
      <OperatorBanner bootstrap={data.bootstrap} />
      <BoardDay
        bootstrap={data.bootstrap}
        range={range}
        tasks={data.tasks.filter((task) => task.dueDate === day.date)}
        day={day}
        mode={mode}
        links={links}
        loadedAt={data.loadedAt}
        failed={failure !== null}
        guessed={mode === "next" && working === null}
      />
    </NameMarkProvider>
  );
}

/** The day itself: the date with the duties and the leave on top,
 *  the events and 職員動静 wide in the middle, the other columns in
 *  a strip below. */
function BoardDay({
  bootstrap,
  range,
  tasks,
  day,
  mode,
  links,
  loadedAt,
  failed,
  guessed,
}: {
  bootstrap: BootstrapData;
  range: RangeData;
  /** The day's shared tasks. */
  tasks: DeadlineTaskData[];
  day: RangeDayData;
  mode: BoardMode;
  /** The way to the other boards, in the foot. */
  links: ReactNode;
  loadedAt: Date;
  /** The latest read failed; what stands is the one before. */
  failed: boolean;
  /** The calendar named no working day; the date is a weekday. */
  guessed: boolean;
}) {
  const rootRef = useBoardFit();
  const columns = boardColumns(range.view, bootstrap);
  const mark = dayMark(day, bootstrap.masters.dayPatterns);
  const cell = (column: ViewColumnData, className: string) => (
    <section key={column.id} className={className} data-column-id={column.id}>
      <h2>{columnLabel(column, bootstrap)}</h2>
      <div className="board-value">
        <BoardCell
          day={day}
          column={column}
          bootstrap={bootstrap}
          range={range}
          tasks={isDeadlineColumn(column, bootstrap) ? tasks : []}
        />
      </div>
    </section>
  );
  const time = `${loadedAt.getHours()}:${String(loadedAt.getMinutes()).padStart(2, "0")}`;
  return (
    <main ref={rootRef} className="board" data-date={day.date}>
      <header className="board-head">
        <div className={`board-date kind-${mark.kind || "plain"}`}>
          <span className="board-mode">{MODE_LABELS[mode]}</span>
          <h1>
            {Number(day.date.slice(5, 7))}月{Number(day.date.slice(8, 10))}日
            <span className="board-weekday">（{weekdayLabel(day.date)}）</span>
          </h1>
          {mark.sub && <span className="board-sub">{mark.sub}</span>}
        </div>
        {columns.head.map((column) =>
          cell(
            column,
            `board-head-cell ${column.sourceKind === "duty" ? "board-duty" : "board-leave"}`,
          ),
        )}
      </header>
      {columns.main.length > 0 && (
        <div className="board-main">{columns.main.map((column) => cell(column, "board-pane"))}</div>
      )}
      {columns.strip.length > 0 && (
        <div className="board-strip">
          {columns.strip.map((column) => cell(column, "board-tile"))}
        </div>
      )}
      <footer className="board-foot">
        <span>
          {bootstrap.school.name} {range.view.name}
        </span>
        {guessed && (
          <span className="board-warning" role="status">
            暦に次の業務日が見つからないため、次の平日を表示しています
          </span>
        )}
        {failed ? (
          <span className="board-warning" role="alert">
            更新できていません（{time} 時点の内容）
          </span>
        ) : (
          <span>{time} 更新</span>
        )}
        {links}
      </footer>
    </main>
  );
}

function BoardLinks({
  mode,
  date,
  viewId,
  onNavigate,
}: {
  mode: BoardMode;
  /** The date board's day. */
  date: string | null;
  viewId: string | null;
  onNavigate: (href: string) => void;
}) {
  const { pathname, search } = window.location;
  return (
    <nav className="board-links" aria-label="掲示表示の切り替え">
      {(["today", "next"] as const).map((target) => (
        <a
          key={target}
          href={boardSearch(search, target, viewId)}
          aria-current={target === mode ? "page" : undefined}
        >
          {MODE_LABELS[target]}
        </a>
      ))}
      <BoardDatePicker
        key={date}
        date={date}
        onPick={(picked) => onNavigate(boardSearch(search, "date", viewId, picked))}
      />
      <a href={boardExitHref(pathname, search)}>表に戻る</a>
    </nav>
  );
}

/** Keys that rewrite part of a date field. */
const DATE_TYPING_KEY = /^(?:\d|Backspace|Delete|ArrowUp|ArrowDown)$/;

/**
 * The way to any day (Issue #392). A day chosen in the calendar
 * opens at once. A date typed in the field passes through other real
 * dates on its way (the 1 of 12 is January), so that one waits for
 * Enter or for the field to be left. The field keeps its own value,
 * so the board's readings do not undo a half-typed date.
 */
export function BoardDatePicker({
  date,
  onPick,
}: {
  date: string | null;
  onPick: (date: string) => void;
}) {
  const typing = useRef(false);
  const open = (input: HTMLInputElement) => {
    typing.current = false;
    const picked = input.value;
    if (picked === (date ?? "") || !isValidDateString(picked)) return;
    // Back on this page, the field must name this page's day again.
    input.value = date ?? "";
    onPick(picked);
  };
  return (
    <label className="board-date-picker" aria-current={date ? "page" : undefined}>
      日付を選ぶ
      <input
        type="date"
        autoComplete="off"
        defaultValue={date ?? ""}
        onPointerDown={() => {
          typing.current = false;
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") open(e.currentTarget);
          else if (!e.altKey && DATE_TYPING_KEY.test(e.key)) typing.current = true;
        }}
        onChange={(e) => {
          if (!typing.current) open(e.currentTarget);
        }}
        onBlur={(e) => open(e.currentTarget)}
      />
    </label>
  );
}

/** One column's value on the day: the same lines the staff tables
 *  draw, with nothing to press. */
function BoardCell({
  day,
  column,
  bootstrap,
  range,
  tasks,
}: {
  day: RangeDayData;
  column: ViewColumnData;
  bootstrap: BootstrapData;
  range: RangeData;
  /** The day's shared tasks, for the 〆切 column alone. */
  tasks: DeadlineTaskData[];
}) {
  const empty = <span className="board-empty">—</span>;
  if (column.sourceKind === "day_attribute") return <>{dayAttributeText(day) || empty}</>;
  if (column.sourceKind === "duty") {
    const lines = dutyCellLines(day, column, bootstrap, range.conflicts);
    if (lines.length === 0) return empty;
    return (
      <ul>
        {lines.map((line, i) => (
          <li key={line.assignmentId ?? `${line.slot}-${i}`}>
            {line.text}
            {line.swapped && <small>（交代）</small>}
            {line.warning && (
              <small className={line.assignmentId ? "board-warning" : "board-empty"}>
                {" "}
                {line.assignmentId ? `⚠ ${line.warning}` : line.warning}
              </small>
            )}
          </li>
        ))}
      </ul>
    );
  }
  const item = bootstrap.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
  if (column.sourceKind === "daily_item" && item?.valueType !== "event_list") {
    const parts = dailyCellStyledParts(day, column, bootstrap);
    if (parts.length === 0) return empty;
    return <StyledPartsText parts={parts} lineBreak={column.lineBreakParts} />;
  }
  const showTime = showEventTimeOf(range.view);
  const lines = entryCellLines(day, column, bootstrap, showTime);
  if (lines.length === 0 && tasks.length === 0) return empty;
  const entryText = (record: Record<string, unknown>, text: string) => (
    <EntryText
      {...entryMarks(record)}
      text={text}
      badge={badgeDefinitionOf(bootstrap, entryBadgeIdOf(record))}
    />
  );
  if (isLeaveColumn(column, bootstrap)) {
    return (
      <ul>
        {boardLeaveLines(lines, day, bootstrap, showTime).map((line, i) =>
          line.entry ? (
            <li key={i} className={entryStyleClassName(entryStyleOf(line.entry.record))}>
              {entryText(line.entry.record, line.entry.text)}
            </li>
          ) : (
            <LeaveLine key={i} line={line} entryText={entryText} />
          ),
        )}
      </ul>
    );
  }
  return (
    <ul>
      {lines.map((line, i) => (
        <li
          key={`${line.kind}:${String(line.record["id"] ?? i)}`}
          className={entryStyleClassName(entryStyleOf(line.record))}
        >
          {entryText(line.record, line.text)}
        </li>
      ))}
      {tasks.map((task) => (
        <DeadlineTaskLine key={`task:${task.id}`} task={task} />
      ))}
    </ul>
  );
}

/** The leaves of one time and classification (Issue #386):
 *  「12:55〜16:40 年休⑤：小山・江守」, each name in its own frame,
 *  colour, badge and marks. The heading takes the colour only when
 *  every name has it. */
function LeaveLine({
  line,
  entryText,
}: {
  line: BoardLeaveLine;
  entryText: (record: Record<string, unknown>, text: string) => ReactNode;
}) {
  const styles = line.people.map(({ record }) => entryStyleClassName(entryStyleOf(record)));
  const shared = styles.every((style) => style === styles[0]) ? styles[0] : "";
  return (
    <li className={`board-leave-line ${shared}`}>
      {(line.time || line.label) && (
        <span className="board-leave-head">
          {line.time && <span className="entry-time">{line.time}</span>}
          {line.time && line.label && " "}
          {line.label && `${line.label}：`}
        </span>
      )}
      {line.time && !line.label && " "}
      <span className="board-leave-names">
        {line.people.map(({ name, record }, i) => (
          <Fragment key={i}>
            <span className={`board-leave-name ${styles[i]}`}>
              {entryText(record, name)}
              {i < line.people.length - 1 && "・"}
            </span>
            <wbr />
          </Fragment>
        ))}
      </span>
    </li>
  );
}

const overflows = (el: HTMLElement): boolean =>
  el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;

/** Finds the largest text the whole day fits the screen in, a wide
 *  pane taking two columns when that lets the text stay larger; a
 *  day that does not fit even at BOARD_MIN_PX scrolls inside its
 *  panes rather than losing a line. */
function fitText(root: HTMLElement): number {
  const { clientWidth, clientHeight } = root;
  const panes = [...root.querySelectorAll<HTMLElement>(".board-pane .board-value")];
  const fits = (size: number): boolean => {
    root.style.setProperty("--board-size", `${size}px`);
    root.style.setProperty("--leave-size", `${boardLeaveSizes(size).at(-1)}px`);
    for (const pane of panes) pane.classList.remove("board-two");
    if (overflows(root)) return false;
    return panes.every((pane) => {
      if (!overflows(pane)) return true;
      pane.classList.add("board-two");
      return !overflows(pane);
    });
  };
  let low = BOARD_MIN_PX;
  let high = Math.max(low, Math.floor(Math.min(clientWidth / 40, clientHeight / 22)));
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(middle)) low = middle;
    else high = middle - 1;
  }
  fits(low);
  return low;
}

/**
 * Fits the board to its screen. The leave panel's frame takes its
 * height from the date beside it, not from its lines, so the whole
 * day is fitted first without them; the leave text alone then steps
 * down until every line stands in the frame (Issue #386). When not
 * even the smallest step holds them, the frame grows to its lines —
 * in one column or two, whichever is shorter — and the day is
 * fitted again around it: nothing is cut off, and nobody scrolls a
 * wall monitor.
 */
function fitBoard(root: HTMLElement): void {
  if (root.clientWidth === 0 || root.clientHeight === 0) return;
  const leaves = [...root.querySelectorAll<HTMLElement>(".board-leave .board-value")];
  root.classList.remove("board-leave-grown");
  for (const leave of leaves) leave.classList.remove("board-two");
  const size = fitText(root);
  if (leaves.length === 0) return;
  const fit = boardLeaveFit(size, (tried) => {
    root.style.setProperty("--leave-size", `${tried.size}px`);
    for (const leave of leaves) leave.classList.toggle("board-two", tried.two);
    return !leaves.some(overflows);
  });
  if (fit) return;
  root.classList.add("board-leave-grown");
  for (const leave of leaves) {
    const two = leave.offsetHeight;
    leave.classList.remove("board-two");
    if (two < leave.offsetHeight) leave.classList.add("board-two");
  }
  fitText(root);
}

/** Fits the board after every drawing and whenever its size changes. */
function useBoardFit() {
  const nodeRef = useRef<HTMLElement | null>(null);
  const observerRef = useRef<ResizeObserver | null>(null);
  useLayoutEffect(() => {
    if (nodeRef.current) fitBoard(nodeRef.current);
  });
  return useCallback((node: HTMLElement | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    nodeRef.current = node;
    if (!node || typeof ResizeObserver === "undefined") return;
    observerRef.current = new ResizeObserver(() => fitBoard(node));
    observerRef.current.observe(node);
  }, []);
}
