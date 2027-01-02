import { useTableDisplay } from "./TableDisplay";
import {
  hasPersonalWidths,
  usePersonalColumnWidths,
  withPersonalWidths,
} from "./personalColumnWidth";
import { readLocal, writeLocal } from "./local";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ApiError,
  ForbiddenError,
  UnauthorizedError,
  platformLoginUrl,
  timetableUrl,
  type ScheduleApi,
} from "./api";
import { AttachmentUrlProvider } from "./AttachmentMark";
import { boardSearch } from "./board";
import { CalendarGrid } from "./CalendarGrid";
import { DayGanttLinks } from "./DayGanttLink";
import { openingView, tablePlaceOf, withoutTablePlace } from "./gantt";
import { NameMarkProvider } from "./cellText";
import type { CellEditorContext } from "./cells";
import { MoveConfirmDialog, useEventDrag } from "./drag";
import { DutyPanel } from "./DutyPanel";
import {
  anchorForPickedMonth,
  anchorForYearSwitch,
  localToday,
  monthNavLabel,
  pendingRange,
  periodFormOf,
  publicationPeriodFor,
  publicationPeriodLabel,
  rangeFor,
  schoolYearListRange,
  schoolYearOf,
  stepAnchor,
  timelineNavLabel,
  undecidedForMonth,
  weekNavLabel,
  yearLabel,
} from "./lib";
import { MonthNotesHeader } from "./MonthNotes";
import { NavIcon } from "./NavIcon";
import { OperatorBanner } from "./OperatorBanner";
import { PendingPanel } from "./PendingPanel";
import { MonthTabs, PeriodNav, ViewTabs, type PeriodNavContext } from "./PeriodNav";
import { PublishPanel } from "./PublishPanel";
import { MyRequestsPanel } from "./requests";
import { RowsTable, UndecidedSection } from "./RowsTable";
import { SettingsPage } from "./SettingsPage";
import { SummaryFailure, SummarySection, SummaryTable } from "./Summary";
import { TasksPanel } from "./tasks";
import { TransposedTable } from "./TransposedTable";
import { TwoColumnTable } from "./TwoColumnTable";
import { createUndoableApi } from "./undo";
import { WeekTimeline } from "./WeekTimeline";
import { YearTable } from "./YearTable";
import type {
  BootstrapData,
  DeadlineTaskData,
  RangeData,
  RequestListData,
  SummaryData,
} from "./types";

/**
 * The schedule screen (Issue #34): pick a view, move through its
 * months or weeks, and read the L1 / L2 rows table. The L3 year
 * table (year_columns) is drawn too, since Issue #42, the
 * L4 calendar grid (calendar_grid) since Issue #43, the
 * L5 week timeline (week_timeline) since Issue #44, the
 * transposed table since Issue #45, and the two-column
 * student table (two_column) since Issue #46; a view
 * naming a layout still to come can be selected but shows a
 * notice instead of a table (those layouts arrive with their
 * own issues). Cells take direct input (Issue #35): a saved
 * write re-reads the range, so what the table shows is always
 * what the server holds.
 *
 * A 401 from the API sends the person to the platform's login
 * (DESIGN-AUTH-TENANCY 4.8); a 403 shows the server's own wording
 * for it — a caller the platform does not entitle reads why there
 * (Issue #131).
 *
 * The session area (Issue #131) stands in the left sidebar
 * (Issue #176): the school's name, the signed-in person's name
 * from the bootstrap (the platform's /auth/me, relayed by this
 * server), a school switch when the person belongs to more than
 * one school — it leads to the login page's school selection —
 * and the logout button, which ends the platform session and
 * moves to /platform/login. The sidebar also carries the view
 * switch and the other controls that used to stand above the
 * table; its order and whether it stays open are the reader's
 * own per-device preferences, kept in the browser. It folds
 * into an icon-only rail, too (Issue #227): a third display
 * form next to pinned and auto-hide, with the same items in
 * the same saved order, named by tooltips and fly-outs.
 */
const SIDEBAR_ORDER_KEY = "schedule.sidebarOrder";
const SIDEBAR_MODE_KEY = "schedule.sidebarMode";
const SIDEBAR_RAIL_KEY = "schedule.sidebarRail";
/** The gap a rail fly-out keeps from the screen's top and
 *  bottom edges, in px (Issue #414). */
const FLYOUT_EDGE = 8;

/** The sidebar's reorderable items (Issue #176), in the order
 * they stand until the reader rearranges them. The school name
 * above them and the session area below them never move. */
const SIDEBAR_ITEM_IDS = [
  "period",
  "undo",
  "tasks",
  "duties",
  "pending",
  "publish",
  "settings",
  "members",
] as const;
type SidebarItemId = (typeof SIDEBAR_ITEM_IDS)[number];

const SIDEBAR_ITEM_LABELS: Record<SidebarItemId, string> = {
  period: "期間の移動",
  undo: "元に戻す・やり直す",
  tasks: "タスク",
  duties: "当番・競合",
  pending: "確認待ち",
  publish: "発行・印刷",
  settings: "設定",
  members: "所属の管理",
};

/** The saved order, cleaned: unknown ids dropped, ids the save
 * predates appended, so a stored order can never hide a button.
 * One exception (Issue #243): the undo pair joined the items
 * after some devices had already saved an order without it.
 * A save that lacks the pair gets it once, in its standard
 * place — right after the period move — and the result is
 * written back, so the insert happens only this once and a
 * place the reader later chooses for the pair is kept. */
function readSidebarOrder(): SidebarItemId[] {
  try {
    const raw = readLocal(SIDEBAR_ORDER_KEY);
    if (!raw) return [...SIDEBAR_ITEM_IDS];
    const saved: unknown = JSON.parse(raw);
    if (!Array.isArray(saved)) return [...SIDEBAR_ITEM_IDS];
    const known = saved.filter(
      (x): x is SidebarItemId =>
        typeof x === "string" && (SIDEBAR_ITEM_IDS as readonly string[]).includes(x),
    );
    const deduped = [...new Set(known)];
    const missing = SIDEBAR_ITEM_IDS.filter((id) => !deduped.includes(id));
    const order = [...deduped, ...missing];
    if (!known.includes("undo")) {
      const rest: SidebarItemId[] = order.filter((id) => id !== "undo");
      // The period's place is read off the save itself, before
      // the missing ids are appended: a save that lacks the
      // period move has nothing for the pair to follow, so the
      // pair takes its standard place, second from the top,
      // instead of landing after the appended period move.
      const periodAt = deduped.indexOf("period");
      rest.splice(periodAt >= 0 ? periodAt + 1 : 1, 0, "undo");
      writeLocal(SIDEBAR_ORDER_KEY, JSON.stringify(rest));
      return rest;
    }
    return order;
  } catch {
    return [...SIDEBAR_ITEM_IDS];
  }
}

function readSidebarMode(): "pinned" | "auto" {
  return readLocal(SIDEBAR_MODE_KEY) === "auto" ? "auto" : "pinned";
}

/** Whether the sidebar stands folded into its icon rail
 * (Issue #227): a third per-device preference, next to the
 * order and the pinned / auto choice. */
function readSidebarRail(): boolean {
  return readLocal(SIDEBAR_RAIL_KEY) === "rail";
}

export function App({
  api,
  initialAnchor,
  onUnauthorized,
  onLogout,
}: {
  api: ScheduleApi;
  /** Tests and screenshots pin the first period; the default is today. */
  initialAnchor?: string;
  /** Tests observe the redirect instead of navigating. */
  onUnauthorized?: () => void;
  /** Tests observe the move to /platform/login after a logout. */
  onLogout?: () => void;
}) {
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  // Personal column widths (Issue #320, #332): kept on this
  // device per account (the bootstrap's userId), laid over the
  // range's view before any table reads it, and cleared from the
  // display panel (#276's 初期値に戻す's side). Until the bootstrap
  // has named the account, nothing is read or written.
  const personalWidths = usePersonalColumnWidths(bootstrap?.userId ?? null);
  const display = useTableDisplay({
    hasPersonalColumnWidths: hasPersonalWidths(personalWidths.widths),
    resetPersonalColumnWidths: personalWidths.clearAll,
  });
  // The latest bootstrap, for the undo history's labels (Issue
  // #224): the history is created once per API口, before the
  // first bootstrap lands, so it reads the names through here.
  const bootstrapRef = useRef<BootstrapData | null>(null);
  bootstrapRef.current = bootstrap;
  const [range, setRange] = useState<RangeData | null>(null);
  // The period's derived summary (Issue #47) and its own error:
  // a failed summary read dims only the counts, never the table.
  const [summary, setSummary] = useState<SummaryData | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [viewId, setViewId] = useState<string | null>(
    () => tablePlaceOf(window.location.search).viewId,
  );
  const [anchor, setAnchor] = useState<string>(
    () => initialAnchor ?? tablePlaceOf(window.location.search).anchor ?? todayText(),
  );
  // The address names a table only on the way back from the one-day
  // gantt (Issue #404); a page the browser kept whole comes back
  // with it, too.
  useEffect(() => {
    const strip = () => {
      const { pathname, search, hash } = window.location;
      const place = tablePlaceOf(search);
      if (place.viewId === null && place.anchor === null) return;
      window.history.replaceState(
        window.history.state,
        "",
        withoutTablePlace(pathname, search) + hash,
      );
    };
    strip();
    window.addEventListener("pageshow", strip);
    return () => window.removeEventListener("pageshow", strip);
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [forbiddenMessage, setForbiddenMessage] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [pendingOpen, setPendingOpen] = useState(false);
  // The staff requests (Issue #266): the waiting ones this
  // reader may see — their cells wear the mark, and the ones
  // this reader may decide count on the 確認待ち button — and
  // the sender's own list.
  const [requestList, setRequestList] = useState<RequestListData | null>(null);
  /** The tentative absences and provisional events waiting in
   *  the confirmation queue, counted for its badge. */
  const [pendingEntryCount, setPendingEntryCount] = useState(0);
  const queueCountId = useId();
  const [myRequestsOpen, setMyRequestsOpen] = useState(false);
  // The tasks (Issue #380): those due in the period, kept with the
  // view they were read for, and the reader's own list — opened
  // from the sidebar, or on one task from its line in the table.
  const [deadlineTasks, setDeadlineTasks] = useState<{
    viewId: string;
    items: DeadlineTaskData[];
  } | null>(null);
  const [taskTick, setTaskTick] = useState(0);
  const [tasksOpen, setTasksOpen] = useState<{ focusId: string | null } | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The button that opened the settings page (Issue #166): the
  // page is a page, not a dialog, but leaving it by 表に戻る
  // still hands the focus back to where the reader was.
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const settingsWasOpenRef = useRef(false);
  useEffect(() => {
    if (settingsWasOpenRef.current && !settingsOpen) {
      settingsButtonRef.current?.focus();
    }
    settingsWasOpenRef.current = settingsOpen;
  }, [settingsOpen]);
  // The sidebar (Issue #176): its order and whether it stays
  // open are the reader's own per-device preferences.
  const [sidebarOrder, setSidebarOrder] = useState<SidebarItemId[]>(readSidebarOrder);
  const [sidebarMode, setSidebarMode] = useState<"pinned" | "auto">(readSidebarMode);
  // The folded rail (Issue #227): a display form of its own,
  // next to pinned / auto, remembered on this device like the
  // other two preferences.
  const [sidebarRail, setSidebarRail] = useState<boolean>(readSidebarRail);
  // A narrow screen (a phone) cannot spare the sidebar's width:
  // whatever the saved preference says, there the sidebar
  // overlays the table and hides itself (Issue #176 review).
  const [narrowScreen, setNarrowScreen] = useState<boolean>(
    () =>
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(max-width: 767px)").matches,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(max-width: 767px)");
    const onChange = (e: MediaQueryListEvent) => setNarrowScreen(e.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  const effectiveSidebarMode = narrowScreen ? "auto" : sidebarMode;
  // A narrow screen never takes the rail (Issue #227 論点7):
  // the saved fold is kept, and the wide screen restores it.
  const railActive = sidebarRail && !narrowScreen;
  // The rail's name tooltip and its small fly-out panels (the
  // period's full label, the user menu) stand fixed at the
  // pressed icon's side: the sidebar scrolls its own overflow,
  // so anything positioned inside it would be clipped by its
  // edge.
  const [railTip, setRailTip] = useState<{ label: string; top: number; left: number } | null>(null);
  const [railPanel, setRailPanel] = useState<{
    kind: "period" | "user";
    top: number;
    left: number;
  } | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [reorderOpen, setReorderOpen] = useState(false);
  const [orderDragIndex, setOrderDragIndex] = useState<number | null>(null);
  const sidebarCloseTimer = useRef<number | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const flyoutRef = useRef<HTMLDivElement>(null);

  const cancelSidebarClose = useCallback(() => {
    if (sidebarCloseTimer.current !== null) {
      window.clearTimeout(sidebarCloseTimer.current);
      sidebarCloseTimer.current = null;
    }
  }, []);
  const openSidebar = useCallback(() => {
    cancelSidebarClose();
    setSidebarOpen(true);
  }, [cancelSidebarClose]);
  const scheduleSidebarClose = useCallback(() => {
    if (effectiveSidebarMode !== "auto") return;
    cancelSidebarClose();
    sidebarCloseTimer.current = window.setTimeout(() => {
      // A period list opened from the sidebar stands at the
      // document root (PeriodNav's portal): the pointer or
      // the focus resting on it reads here as "left the
      // sidebar", but the list is the sidebar's own business
      // — closing the sidebar under it would leave the list
      // floating alone on the screen (Issue #242 review).
      // The list's own close hands the focus back to the
      // sidebar's button, and the next real leave or blur
      // schedules this close again.
      if (document.querySelector(".period-picker")) return;
      setSidebarOpen(false);
    }, 500);
  }, [effectiveSidebarMode, cancelSidebarClose]);
  // In the overlay form, a press anywhere outside the sidebar closes
  // it: touch devices get no mouseleave and no Esc, so without this an
  // opened sidebar could never be dismissed (Issue #176 review).
  // The period lists stand at the document root (PeriodNav's portal),
  // not inside the sidebar that opened them: a press on a list is a
  // press inside the sidebar's own business, and closing the sidebar
  // under it would leave the list floating alone on the screen
  // (Issue #242 review).
  useEffect(() => {
    if (effectiveSidebarMode !== "auto" || !sidebarOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (asideRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest(".sidebar-edge")) return;
      if (target instanceof Element && target.closest(".period-picker")) return;
      setSidebarOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [effectiveSidebarMode, sidebarOpen]);

  const toggleSidebarMode = useCallback(() => {
    const next = sidebarMode === "pinned" ? "auto" : "pinned";
    setSidebarMode(next);
    writeLocal(SIDEBAR_MODE_KEY, next);
    cancelSidebarClose();
    setSidebarOpen(next === "auto" ? false : true);
  }, [sidebarMode, cancelSidebarClose]);
  const applySidebarOrder = useCallback((next: SidebarItemId[]) => {
    setSidebarOrder(next);
    writeLocal(SIDEBAR_ORDER_KEY, JSON.stringify(next));
  }, []);

  // Fold / unfold (Issue #227): one button at the sidebar's top
  // goes both ways, and the choice is the device's own.
  const toggleSidebarRail = useCallback(() => {
    setSidebarRail((current) => {
      writeLocal(SIDEBAR_RAIL_KEY, current ? "full" : "rail");
      return !current;
    });
    setRailPanel(null);
    setRailTip(null);
  }, []);
  // The rail's tooltip follows the icon under the pointer or
  // the keyboard focus, and names it at once (Issue #227 論点4)
  // — never the browser's slow title bubble.
  const showRailTip = useCallback((event: { currentTarget: HTMLElement }, label: string) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setRailTip({ label, top: rect.top + rect.height / 2, left: rect.right + 10 });
  }, []);
  const hideRailTip = useCallback(() => setRailTip(null), []);
  // The rail button that opened the fly-out standing now:
  // closing the fly-out — by Escape, or by a pick inside it —
  // gives the focus back to it, as a closed list gives the
  // focus back to its own button (Issue #252 review).
  const railPanelButtonRef = useRef<HTMLElement | null>(null);
  const toggleRailPanel = useCallback(
    (kind: "period" | "user", event: { currentTarget: HTMLElement }) => {
      const rect = event.currentTarget.getBoundingClientRect();
      railPanelButtonRef.current = event.currentTarget;
      setRailPanel((current) =>
        current?.kind === kind ? null : { kind, top: rect.top, left: rect.right + 8 },
      );
      setRailTip(null);
    },
    [],
  );
  // The fly-out opens level with its button, and is pulled up
  // when it would pass the screen's bottom edge: the user menu's
  // button stands at the rail's foot, and the logout once fell
  // off the screen (Issue #414). Its height is known only once
  // it stands, so it is measured in a layout effect, before it
  // paints, and again when it or the window changes size. On a
  // screen shorter than the fly-out the top margin wins.
  useLayoutEffect(() => {
    const node = flyoutRef.current;
    if (!railActive || !railPanel || !node) return;
    const place = () => {
      const lowest = window.innerHeight - node.offsetHeight - FLYOUT_EDGE;
      node.style.top = `${Math.max(FLYOUT_EDGE, Math.min(railPanel.top, lowest))}px`;
    };
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(node);
    window.addEventListener("resize", place);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [railActive, railPanel]);
  // A press outside the sidebar closes an open rail panel, as
  // it closes the overlay sidebar (touch has no hover to leave
  // by); Escape closes it too, wherever the focus stands. The
  // period lists stand at the document root (PeriodNav's
  // portal), outside the fly-out that opened them: a press on
  // a list must not read as a press outside, or the panel and
  // the list would both close on the pointer's way down and
  // the pick under it would never be clicked (Issue #242
  // review).
  useEffect(() => {
    if (!railPanel) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (asideRef.current?.contains(target)) return;
      if (flyoutRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest(".period-picker")) return;
      setRailPanel(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setRailPanel(null);
      railPanelButtonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [railPanel]);

  // Bumped after a saved write (a cell edit, or a change landed
  // from the duty panel), so the table (and its conflict marks)
  // is read again.
  const [reloadTick, setReloadTick] = useState(0);
  // Undo / redo (Issue #224): the history's stacks redraw the
  // sidebar's buttons through this tick, and an undo or redo
  // leaves its notice beside the table.
  const [, setUndoTick] = useState(0);
  const [undoNotice, setUndoNotice] = useState<string | null>(null);
  // Every call the screens make goes through this recording口:
  // it gathers the table's edits into the history the sidebar's
  // buttons walk, and lets reads and the out-of-scope writes
  // (duties, settings, publications) pass through untouched.
  const undoable = useMemo(
    () =>
      createUndoableApi(api, {
        getBootstrap: () => bootstrapRef.current,
        notify: () => setUndoTick((t) => t + 1),
      }),
    [api],
  );
  const screenApi = undoable.api;
  // Bumped when the settings screens save a definition, so the
  // bootstrap (views, items, duties) is read again and the table
  // is drawn from the new definitions (Issue #39).
  const [bootstrapTick, setBootstrapTick] = useState(0);
  // The empty screen's standard-setup button (Issue #159): while
  // the application runs, and its failure, shown on that screen.
  const [applyingSetup, setApplyingSetup] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);

  const applyStandardSetup = useCallback(async () => {
    setApplyingSetup(true);
    setSetupError(null);
    try {
      await screenApi.applyStandardSetup();
      // The bootstrap is read again; the standard 職員用月表 is
      // its first view, so the table opens on it.
      setBootstrapTick((t) => t + 1);
      setReloadTick((t) => t + 1);
    } catch (cause) {
      setSetupError(cause instanceof Error ? cause.message : "標準の構成を用意できませんでした");
    } finally {
      setApplyingSetup(false);
    }
  }, [screenApi]);

  const handleError = useCallback(
    (cause: unknown) => {
      if (cause instanceof UnauthorizedError) {
        if (onUnauthorized) onUnauthorized();
        else window.location.assign(platformLoginUrl());
        return;
      }
      if (cause instanceof ForbiddenError) {
        setForbiddenMessage(cause.message);
        return;
      }
      setError(
        cause instanceof ApiError || cause instanceof Error
          ? cause.message
          : "読み込みに失敗しました",
      );
    },
    [onUnauthorized],
  );

  useEffect(() => {
    let cancelled = false;
    screenApi
      .getBootstrap()
      .then((result) => {
        if (cancelled) return;
        setBootstrap(result);
        // Archived views are not switch choices (Issue #87): the
        // opening view is the first one on the list, and a view
        // archived while it was open gives its place up too.
        setViewId((current) => openingView(result.views, current)?.id ?? null);
      })
      .catch((cause: unknown) => {
        if (!cancelled) handleError(cause);
      });
    return () => {
      cancelled = true;
    };
  }, [screenApi, handleError, bootstrapTick]);

  const view = useMemo(
    () => bootstrap?.views.find((v) => v.id === viewId) ?? null,
    [bootstrap, viewId],
  );

  useEffect(() => {
    if (!bootstrap || !view) return;
    if (
      view.layout !== "month_rows" &&
      view.layout !== "week_rows" &&
      view.layout !== "year_columns" &&
      view.layout !== "calendar_grid" &&
      view.layout !== "week_timeline" &&
      view.layout !== "transposed" &&
      view.layout !== "two_column"
    ) {
      setRange(null);
      return;
    }
    let cancelled = false;
    const { from, to } = rangeFor(view, anchor);
    screenApi
      .getRange({ from, to, viewId: view.id })
      .then((result) => {
        if (!cancelled) setRange(result);
      })
      .catch((cause: unknown) => {
        if (!cancelled) handleError(cause);
      });
    return () => {
      cancelled = true;
    };
  }, [screenApi, bootstrap, view, anchor, reloadTick, handleError]);

  // The summary (Issue #47) is read for the same period as the
  // range, and re-read with it — a saved cell edit bumps
  // reloadTick, and the counts are derived, so they follow the
  // edit. Only the layouts that show it are read: the month
  // tables foot themselves with it and the year table
  // tabulates it. Its failure is kept apart from the range's:
  // the table stays up with a note where the counts would be.
  // A 401 / 403 still goes through handleError, as every read's
  // does (the summary is view.read, like the range).
  //
  // A change of view or period clears the counts before the
  // new read starts, so the previous period's summary never
  // sits under the new table while it loads; a re-read of the
  // same period (a saved edit) keeps them until they land.
  const summaryPeriodRef = useRef<string | null>(null);
  useEffect(() => {
    if (!bootstrap || !view) return;
    if (
      view.layout !== "month_rows" &&
      view.layout !== "two_column" &&
      view.layout !== "year_columns"
    ) {
      summaryPeriodRef.current = null;
      setSummary(null);
      setSummaryError(null);
      return;
    }
    let cancelled = false;
    const { from, to } = rangeFor(view, anchor);
    const periodKey = `${view.id}:${from}:${to}`;
    if (summaryPeriodRef.current !== periodKey) {
      summaryPeriodRef.current = periodKey;
      setSummary(null);
      setSummaryError(null);
    }
    screenApi
      .getSummary({ from, to, viewId: view.id })
      .then((result) => {
        if (cancelled) return;
        setSummary(result);
        setSummaryError(null);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        if (cause instanceof UnauthorizedError || cause instanceof ForbiddenError) {
          handleError(cause);
          return;
        }
        setSummary(null);
        setSummaryError(cause instanceof Error ? cause.message : "集計の読み込みに失敗しました");
      });
    return () => {
      cancelled = true;
    };
  }, [screenApi, bootstrap, view, anchor, reloadTick, handleError]);

  // The waiting staff requests (Issue #266), read with the
  // table and again after every saved write — an approval, a
  // rejection or a new request bumps the same tick. A failed
  // read only leaves the marks off: the table stands.
  useEffect(() => {
    if (!bootstrap || !screenApi.getRequests) return;
    let cancelled = false;
    screenApi
      .getRequests({ status: "pending" })
      .then((result) => {
        if (!cancelled) setRequestList(result);
      })
      .catch(() => {
        if (!cancelled) setRequestList(null);
      });
    return () => {
      cancelled = true;
    };
  }, [screenApi, bootstrap, reloadTick]);

  // The tasks of the 〆切 column (Issue #380), read apart from the
  // range: the server answers them for a staff view only. A failed
  // read only leaves them off the table.
  useEffect(() => {
    if (!bootstrap || !view || view.audience !== "staff" || !screenApi.getDeadlineTasks) {
      setDeadlineTasks(null);
      return;
    }
    let cancelled = false;
    screenApi
      .getDeadlineTasks({ viewId: view.id, ...rangeFor(view, anchor) })
      .then((result) => {
        if (!cancelled) setDeadlineTasks({ viewId: view.id, items: result.items });
      })
      .catch(() => {
        if (!cancelled) setDeadlineTasks(null);
      });
    return () => {
      cancelled = true;
    };
  }, [screenApi, bootstrap, view, anchor, reloadTick, taskTick]);

  // The confirmation queue's own waiting entries (the tentative
  // absences and provisional events), counted for its badge with
  // the requests (Issue #266 論点6): an Editor's and an Admin's
  // work list only. A failed read leaves the count at the
  // requests alone.
  useEffect(() => {
    const decides = bootstrap?.role === "Editor" || bootstrap?.role === "Admin";
    if (!bootstrap || !decides) {
      setPendingEntryCount(0);
      return;
    }
    let cancelled = false;
    Promise.resolve()
      .then(() =>
        Promise.all([
          screenApi.getPendingAbsences(),
          screenApi.getPendingEvents(pendingRange(todayText())),
        ]),
      )
      .then(([absences, events]) => {
        if (!cancelled) setPendingEntryCount(absences.items.length + events.items.length);
      })
      .catch(() => {
        if (!cancelled) setPendingEntryCount(0);
      });
    return () => {
      cancelled = true;
    };
  }, [screenApi, bootstrap, reloadTick]);

  // While another view's range loads, the last view's tasks never
  // stand in its table.
  const tableTasks =
    deadlineTasks && deadlineTasks.viewId === range?.view.id ? deadlineTasks.items : null;
  const editor = useMemo<CellEditorContext>(
    () => ({
      api: screenApi,
      onSaved: () => setReloadTick((t) => t + 1),
      onUnauthorizedError: () => handleError(new UnauthorizedError()),
      ...(requestList ? { requests: requestList.items } : {}),
      ...(tableTasks ? { tasks: tableTasks } : {}),
      onOpenTask: (id) => setTasksOpen({ focusId: id }),
    }),
    [screenApi, handleError, requestList, tableTasks],
  );
  // The requests this reader may decide, for the 確認待ち
  // count (論点6 (a)): an Editor's count leaves the leave
  // requests out — they are the Admin's, and the Editor is
  // told only how many there are, inside the queue.
  const decidableRequestCount = (requestList?.items ?? []).filter(
    (r) => r.status === "pending" && r.canDecide,
  ).length;
  /** The 確認待ち badge: everything waiting in the queue for
   *  this reader — the tentative entries and the requests they
   *  may decide. */
  const queueCount = pendingEntryCount + decidableRequestCount;
  const queueCountText =
    decidableRequestCount > 0
      ? `${queueCount}件（うち要望${decidableRequestCount}件）`
      : `${queueCount}件`;

  // Drag & drop moving of events (Issue #50): one drag context
  // for the whole screen, shared by every layout — a move is an
  // event update through the editor's relay, and its failure
  // notice stands under the header.
  const drag = useEventDrag(editor);

  // A move's notices — the failure's (Issue #125) and the
  // landed move's own (Issue #222, decision 3) — belong to
  // the view and period they happened in: switching either
  // clears them, so they never trail the reader onto an
  // unrelated table. The reader can also close them where
  // they stand.

  // Column widths (Issue #223, #315) by the heading drag: always
  // a personal width (Issue #332), whatever the person's
  // permissions — the width stays on this device for this account
  // only, no request reaches the server, and it stands over the
  // school-shared width from then on. The school-shared widths
  // change only through the settings screen's number inputs
  // (upsertViewDefinition). The table reads the personal width
  // back at once through the range below, which clears the drag's
  // own number.
  const { saveColumn: savePersonalColumn, saveDate: savePersonalDate } = personalWidths;
  const savePersonalColumnWidth = useCallback(
    async (columnId: string, width: number) => {
      if (view) savePersonalColumn(view.id, columnId, width);
    },
    [view, savePersonalColumn],
  );
  const savePersonalDateColumnWidth = useCallback(
    async (width: number) => {
      if (view) savePersonalDate(view.id, width);
    },
    [view, savePersonalDate],
  );
  const columnResize = useMemo(
    () => ({ onSave: savePersonalColumnWidth, onSaveDateWidth: savePersonalDateColumnWidth }),
    [savePersonalColumnWidth, savePersonalDateColumnWidth],
  );

  // The range as the tables read it (Issue #320): the personal
  // widths laid over its view, so every table — rows, two-column,
  // year, the calendar's day table — honours the same widths.
  // The other readers of the range (duties, notes, the undecided
  // list) keep the range as read.
  const tableRange = useMemo(
    () => (range ? withPersonalWidths(range, personalWidths.widths) : null),
    [range, personalWidths.widths],
  );

  const clearDragNotice = drag.clearNotice;
  useEffect(() => {
    clearDragNotice();
  }, [clearDragNotice, viewId, anchor]);

  // Undo / redo (Issue #224): the sidebar's buttons and the
  // keyboard walk the same history, and the outcome's notice
  // stands beside the table like a failed move's does. A
  // conflict (論点5) drops the entry and re-reads, so the other
  // person's newer content is what the table shows.
  const runUndo = useCallback(async () => {
    const outcome = await undoable.undo();
    // One notice at a time: an undo's notice takes the drag
    // notice's place, instead of the two standing side by
    // side (Issue #224 re-review).
    if (outcome.kind !== "empty") clearDragNotice();
    if (outcome.kind === "done") {
      setUndoNotice(`${outcome.entry.label}を元に戻しました`);
      setReloadTick((t) => t + 1);
    } else if (outcome.kind === "conflict") {
      setUndoNotice(
        `${outcome.entry.subject}はほかの人が変更したため、元に戻せませんでした。今の内容を表示しています`,
      );
      setReloadTick((t) => t + 1);
    } else if (outcome.kind === "failed") {
      setUndoNotice(`元に戻せませんでした：${outcome.message}`);
    }
  }, [undoable, clearDragNotice]);
  const runRedo = useCallback(async () => {
    const outcome = await undoable.redo();
    if (outcome.kind !== "empty") clearDragNotice();
    if (outcome.kind === "done") {
      setUndoNotice(`${outcome.entry.label}をやり直しました`);
      setReloadTick((t) => t + 1);
    } else if (outcome.kind === "conflict") {
      setUndoNotice(
        `${outcome.entry.subject}はほかの人が変更したため、やり直せませんでした。今の内容を表示しています`,
      );
      setReloadTick((t) => t + 1);
    } else if (outcome.kind === "failed") {
      setUndoNotice(`やり直せませんでした：${outcome.message}`);
    }
  }, [undoable, clearDragNotice]);
  const runUndoRef = useRef(runUndo);
  runUndoRef.current = runUndo;
  const runRedoRef = useRef(runRedo);
  runRedoRef.current = runRedo;
  const settingsOpenRef = useRef(false);
  settingsOpenRef.current = settingsOpen;
  useEffect(() => {
    setUndoNotice(null);
  }, [viewId, anchor]);
  // Ctrl+Z (⌘Z on a Mac) undoes, Ctrl+Shift+Z and Ctrl+Y redo
  // (論点8) — except inside a text field, where the browser's
  // own text undo wins, on the settings page, whose writes
  // the history does not hold, and while a dialog (a detail
  // modal, a popover, a panel) stands open: the keys belong
  // to the dialog then, never to the table behind it.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // A held key repeats: one press is one undo, however
      // long the key stays down (Issue #224 re-review).
      if (event.repeat) return;
      if (settingsOpenRef.current) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable ||
          target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }
      event.preventDefault();
      if (key === "y" || event.shiftKey) void runRedoRef.current();
      else void runUndoRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Logout (Issue #131): end the platform session, then move to
  // /platform/login either way — a failed call must not strand the
  // person on a screen whose cookie may already be gone (the login
  // screens take the same stance).
  const handleLogout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      /* the move to /platform/login is the way back in, whatever happened */
    }
    if (onLogout) onLogout();
    else window.location.assign("/platform/login");
  }, [api, onLogout]);

  if (forbiddenMessage) {
    return (
      <main className="schedule-app app-shell">
        <p className="forbidden" role="alert">
          {forbiddenMessage}
        </p>
      </main>
    );
  }
  if (error) {
    return (
      <>
        <OperatorBanner bootstrap={bootstrap} />
        <main className="schedule-app app-shell">
          <p className="load-error" role="alert">
            {error}
          </p>
        </main>
      </>
    );
  }
  if (!bootstrap) {
    return (
      <main className="schedule-app app-shell">
        <p>読み込み中…</p>
      </main>
    );
  }
  if (settingsOpen) {
    // The settings are a page of their own (Issue #166): the
    // table gives the whole screen to them, and 表に戻る
    // returns here — with the bootstrap re-read, as a saved
    // setting may have redrawn the table's definitions.
    return (
      <>
        <OperatorBanner bootstrap={bootstrap} />
        <SettingsPage
          bootstrap={bootstrap}
          api={screenApi}
          onClose={() => setSettingsOpen(false)}
          onChanged={() => {
            setBootstrapTick((t) => t + 1);
            setReloadTick((t) => t + 1);
          }}
          onOpenPublish={
            view
              ? () => {
                  // The print settings live on the table screen
                  // (Issue #237): the settings' 表 screen offers
                  // the way over, and this is it.
                  setSettingsOpen(false);
                  setPublishOpen(true);
                }
              : undefined
          }
        />
      </>
    );
  }
  if (!view) {
    // The bootstrap arrived but no view is on the list — every
    // view is archived (Issue #87), or none was ever defined.
    // Say so instead of loading forever. An administrator can
    // land the standard setup from here (Issue #159): it fills
    // in only what is missing, so a school whose views are all
    // archived keeps them and gains the standard ones; bringing
    // an archived view back stays a settings operation.
    const canApplySetup = bootstrap.permissions.includes("school.admin");
    const hasArchivedViews = bootstrap.views.length > 0;
    return (
      <>
        <OperatorBanner bootstrap={bootstrap} />
        <main className="schedule-app app-shell">
          <p>
            {hasArchivedViews
              ? "表示できる表がありません。設定で、しまった表を戻してください。"
              : "まだ表がありません。標準の構成を用意すると、校種に合わせた表と項目が入り、職員用月表が開きます。"}
          </p>
          {canApplySetup && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={applyingSetup}
              onClick={() => void applyStandardSetup()}
            >
              {applyingSetup ? "用意しています…" : "標準の構成を用意する"}
            </button>
          )}
          {setupError && (
            <p className="load-error" role="alert">
              {setupError}
            </p>
          )}
          {bootstrap.permissions.includes("definition.write") && (
            <button
              ref={settingsButtonRef}
              type="button"
              className="btn"
              onClick={() => setSettingsOpen(true)}
            >
              設定
            </button>
          )}
        </main>
      </>
    );
  }

  const rowsLayout = view.layout === "month_rows" || view.layout === "week_rows";
  const supported =
    rowsLayout ||
    view.layout === "year_columns" ||
    view.layout === "calendar_grid" ||
    view.layout === "week_timeline" ||
    view.layout === "transposed" ||
    view.layout === "two_column";
  // A transposed view's days are its columns, so a week-scoped
  // one is labelled by its range, like the week layouts; a
  // month- or year-scoped one takes the month / year label.
  const transposedWeek =
    view.layout === "transposed" &&
    (view.periodScope === "week" || view.periodScope === "two_weeks");

  // The rail's short period word (Issue #227 論点5): the month
  // number alone, the week's first day for the week forms, the
  // school year for the year forms. The full label is one press
  // away, in the period's fly-out.
  const shortPeriodText =
    view.layout === "week_rows" || view.layout === "week_timeline" || transposedWeek
      ? range
        ? `${Number(range.from.slice(5, 7))}/${Number(range.from.slice(8, 10))}〜`
        : ""
      : view.layout === "year_columns" ||
          (view.layout === "transposed" && view.periodScope === "year")
        ? yearLabel(anchor)
        : `${Number(anchor.slice(5, 7))}月`;
  // The period move in the tables' own heads (Issue #242) and
  // the sidebar's period: one context carried to each table in
  // the shape its head takes, and to the sidebar whole (論点3 /
  // Issue #252 論点2). A year-shaped table picks a year, the
  // rest pick a month of a school year; a picked month lands on
  // its first day, which a week-shaped table reads as the
  // month's first week (lib's anchorForPickedMonth). A picked
  // year keeps the month (Issue #252 論点4).
  const form = periodFormOf(view);
  const yearForm = form === "year";
  const weekForm = form === "week";
  // A pick made inside the rail's fly-out closes it (the
  // callbacks below); the focus then goes back to the rail
  // button that opened it, instead of falling to the page with
  // the unmounted panel. A pick in the bottom tabs or the wide
  // sidebar closes no fly-out and moves no focus.
  const closeRailPanelFromPick = () => {
    if (!railPanel) return;
    setRailPanel(null);
    railPanelButtonRef.current?.focus();
  };
  const periodNav: PeriodNavContext = {
    label:
      view.layout === "week_timeline"
        ? range
          ? timelineNavLabel(range.from)
          : ""
        : weekForm
          ? range
            ? weekNavLabel(range.from, range.to)
            : ""
          : yearForm
            ? yearLabel(anchor)
            : monthNavLabel(anchor, localToday()),
    // The school-year word beside the period word (Issue #252
    // 論点1): the year-shaped tables need no second word, their
    // period word being the year itself.
    yearWord: yearForm ? null : `${schoolYearOf(anchor)}年度`,
    stepUnit: yearForm ? "年度" : weekForm ? "週" : "月",
    picker: yearForm ? "years" : "months",
    schoolYear: schoolYearOf(anchor),
    currentMonth: yearForm ? null : anchor.slice(0, 7),
    years: schoolYearListRange(bootstrap.firstSchoolYear, localToday()),
    // The year range above bounds the year LIST only: the
    // step arrows move without it, a month or a week at a
    // time, into years the list does not offer (Issue #252
    // review, made explicit rather than changed — the list
    // is where years are chosen from, the arrows only move).
    onStep: (dir) => setAnchor((a) => stepAnchor(view, a, dir)),
    onPickMonth: (year, month) => {
      closeRailPanelFromPick();
      setAnchor(anchorForPickedMonth(year, month));
    },
    // A picked year keeps the month (Issue #252 論点4): the
    // anchor moves by whole years in the view's own shape.
    onPickYear: (schoolYear) => {
      closeRailPanelFromPick();
      setAnchor((a) => anchorForYearSwitch(view, a, schoolYear));
    },
    onToday: () => {
      closeRailPanelFromPick();
      setAnchor(todayText());
    },
  };
  // Which sidebar items this reader and view offer. An item the
  // screen cannot offer is not rendered and not rearranged; the
  // saved order still keeps its place for when it returns.
  const availableItems: Record<SidebarItemId, boolean> = {
    period: true,
    // The undo pair (Issue #243) is offered to the people who
    // can edit, like the confirmation queue below: a reader
    // who only views never makes a change to walk back.
    undo: bootstrap.role === "Editor" || bootstrap.role === "Admin",
    // Every member has tasks, a Viewer included (Issue #380).
    tasks: Boolean(screenApi.getTasks),
    duties: Boolean(rowsLayout && range && view.audience === "staff"),
    // The confirmation queue is the editors' work list; the
    // same place in the sidebar is a Viewer's own requests
    // (Issue #266 論点6) — the members who send requests are
    // the ones who cannot write the table.
    pending:
      bootstrap.role === "Editor" ||
      bootstrap.role === "Admin" ||
      (bootstrap.role === "Viewer" && Boolean(screenApi.getMyRequests)),
    publish: Boolean(
      rowsLayout ||
      view.layout === "two_column" ||
      view.layout === "year_columns" ||
      view.layout === "calendar_grid",
    ),
    settings: bootstrap.permissions.includes("definition.write"),
    members: Boolean(bootstrap.isSchoolAdmin),
  };
  const visibleOrder = sidebarOrder.filter((id) => availableItems[id]);
  /** An item's name in the order panel: the queue's place is a
   *  Viewer's own requests (Issue #266). */
  const sidebarItemLabel = (id: SidebarItemId): string =>
    id === "pending" && bootstrap.role === "Viewer" ? "自分の要望" : SIDEBAR_ITEM_LABELS[id];
  /** A new order for the visible items, merged back into the
   * full saved order so hidden items keep their places. */
  const applyVisibleOrder = (nextVisible: SidebarItemId[]) => {
    let k = 0;
    applySidebarOrder(
      sidebarOrder.map((id) => {
        if (!availableItems[id]) return id;
        const next = nextVisible[k++];
        return next ?? id;
      }),
    );
  };
  const moveVisibleItem = (visibleIndex: number, dir: -1 | 1) => {
    const target = visibleIndex + dir;
    if (target < 0 || target >= visibleOrder.length) return;
    const moved = visibleOrder[visibleIndex];
    if (moved === undefined) return;
    const nextVisible = [...visibleOrder];
    nextVisible.splice(visibleIndex, 1);
    nextVisible.splice(target, 0, moved);
    applyVisibleOrder(nextVisible);
  };

  const renderSidebarItem = (id: SidebarItemId) => {
    switch (id) {
      case "period":
        return (
          <div className="sidebar-item" key={id}>
            <span className="sidebar-item-label">
              <NavIcon name="calendar" />
              期間
            </span>
            {/* The whole head move stands in the sidebar too
                (Issue #242 論点3, Issue #252 論点2): the year
                and period words open their lists, ◀▶ step, and
                ［今日］ returns to today (Issue #252 論点4). */}
            <PeriodNav nav={periodNav} side />
          </div>
        );
      case "undo":
        // The undo pair (Issue #224) stands in the saved order
        // like the other items now (Issue #243): one row of the
        // list, the two buttons side by side, each naming what
        // it would walk back or forward, dimmed while its
        // stack is empty.
        return (
          <div className="sidebar-item" key={id}>
            <div className="sidebar-undo-pair">
              <button
                type="button"
                className="btn btn-quiet sidebar-tool"
                disabled={!undoable.canUndo()}
                title={undoable.undoLabel() ? `元に戻す：${undoable.undoLabel()}` : "元に戻す"}
                onClick={() => void runUndo()}
              >
                <NavIcon name="undo" />
                <span>元に戻す</span>
              </button>
              <button
                type="button"
                className="btn btn-quiet sidebar-tool"
                disabled={!undoable.canRedo()}
                title={undoable.redoLabel() ? `やり直す：${undoable.redoLabel()}` : "やり直す"}
                onClick={() => void runRedo()}
              >
                <NavIcon name="redo" />
                <span>やり直す</span>
              </button>
            </div>
          </div>
        );
      case "tasks":
        return (
          <button
            key={id}
            type="button"
            className="btn sidebar-action"
            onClick={() => setTasksOpen({ focusId: null })}
          >
            <NavIcon name="list" />
            <span>タスク</span>
          </button>
        );
      case "duties":
        return (
          <button
            key={id}
            type="button"
            className="btn sidebar-action"
            onClick={() => setPanelOpen(true)}
          >
            <NavIcon name="alert" />
            <span>当番・競合</span>
            {/* The warning count is a badge at the button's end, so
                the label stays on one line; the hidden words keep
                the button's name "当番・競合（警告n件）". */}
            {range && range.conflicts.length > 0 && (
              <span className="count-badge">
                <span className="visually-hidden">（警告</span>
                {range.conflicts.length}
                <span className="visually-hidden">件）</span>
              </span>
            )}
          </button>
        );
      case "pending":
        if (bootstrap.role === "Viewer") {
          // A Viewer's place for the queue is their own
          // requests (Issue #266 論点6): what they sent, and
          // what became of it.
          return (
            <button
              key={id}
              type="button"
              className="btn sidebar-action"
              onClick={() => setMyRequestsOpen(true)}
            >
              <NavIcon name="message" />
              <span>自分の要望</span>
            </button>
          );
        }
        // The confirmation queue is the editors' work list
        // (DESIGN-AUTH-TENANCY 4.6): offered to Editor and
        // Admin, never to Viewer. The settings screens are
        // Admin's (definition.write). Both are display
        // choices here — the server checks every action.
        return (
          <button
            key={id}
            type="button"
            className="btn sidebar-action"
            onClick={() => setPendingOpen(true)}
            {...(queueCount > 0 ? { "aria-describedby": queueCountId } : {})}
          >
            <NavIcon name="check" />
            <span>確認待ち</span>
            {/* Everything waiting for this reader (Issue #266
                論点6), counted like the duty warnings; the
                number is read out as the button's description
                (the hidden span is reached through
                aria-describedby), so its name stays 確認待ち. */}
            {queueCount > 0 && (
              <span className="count-badge" aria-hidden="true">
                {queueCount}
              </span>
            )}
            {queueCount > 0 && (
              <span id={queueCountId} className="visually-hidden" aria-hidden="true">
                {queueCountText}
              </span>
            )}
          </button>
        );
      case "publish":
        // Issuing and the version list (Issue #40): the list
        // and the preview are view.read, open to every role;
        // the publish form inside is offered only to holders
        // of the publish permission, and the server checks
        // it again on the action. Issuing covers the paper
        // layouts: the month / week rows tables, the
        // two-column student table (Issue #46), the year table
        // and the month calendar (Issue #49). The week
        // timeline and the transposed table stay screen forms
        // and are not issued.
        return (
          <button
            key={id}
            type="button"
            className="btn sidebar-action"
            onClick={() => setPublishOpen(true)}
          >
            <NavIcon name="printer" />
            <span>発行・印刷</span>
          </button>
        );
      case "settings":
        return (
          <button
            key={id}
            ref={settingsButtonRef}
            type="button"
            className="btn sidebar-action"
            onClick={() => setSettingsOpen(true)}
          >
            <NavIcon name="sliders" />
            <span>設定</span>
          </button>
        );
      case "members":
        // The platform's membership administration (Issue
        // #130) lives on the login page; the link is offered
        // only to a school administrator (Admin in either
        // product, as the platform's /me reports), and the
        // members API checks again on every call.
        return (
          <a key={id} className="btn sidebar-action" href="/platform/login?members=1">
            <NavIcon name="users" />
            <span>所属の管理</span>
          </a>
        );
    }
  };

  /** Hover / focus naming for one rail control (Issue #227
   * 論点4): the tooltip stands at the icon's side at once. */
  const railTipProps = (label: string) =>
    railActive
      ? {
          onMouseEnter: (e: React.MouseEvent<HTMLElement>) => showRailTip(e, label),
          onMouseLeave: hideRailTip,
          onFocus: (e: React.FocusEvent<HTMLElement>) => showRailTip(e, label),
          onBlur: hideRailTip,
        }
      : {};

  // One sidebar item in the folded rail (Issue #227): an icon
  // button, named for the screen reader and the tooltip, doing
  // what the wide item does. The order is the wide sidebar's
  // own saved order. The period opens its fly-out and keeps its
  // short word and its ‹ › steppers, so the common moves stay
  // one press deep.
  const renderRailSidebarItem = (id: SidebarItemId) => {
    switch (id) {
      case "period":
        return (
          <div className="sidebar-item rail-item" key={id}>
            <button
              type="button"
              className="btn rail-btn"
              aria-label="期間"
              aria-haspopup="true"
              aria-expanded={railPanel?.kind === "period"}
              onClick={(e) => toggleRailPanel("period", e)}
              {...railTipProps("期間")}
            >
              <NavIcon name="calendar" />
            </button>
            <div className="rail-period-text" aria-hidden="true">
              {shortPeriodText}
            </div>
            <button
              type="button"
              className="btn rail-step"
              aria-label="前へ"
              onClick={() => setAnchor((a) => stepAnchor(view, a, -1))}
              {...railTipProps("前へ")}
            >
              {"‹"}
            </button>
            <button
              type="button"
              className="btn rail-step"
              aria-label="次へ"
              onClick={() => setAnchor((a) => stepAnchor(view, a, 1))}
              {...railTipProps("次へ")}
            >
              {"›"}
            </button>
          </div>
        );
      case "undo":
        // The pair folds as two icon buttons, one above the
        // other (Issue #243): their names and tooltips say
        // what they would walk back or forward, dimmed while
        // their stack is empty, as in the foot before.
        return (
          <div className="sidebar-item rail-item" key={id}>
            <button
              type="button"
              className="btn rail-btn"
              disabled={!undoable.canUndo()}
              aria-label={undoable.undoLabel() ? `元に戻す：${undoable.undoLabel()}` : "元に戻す"}
              onClick={() => void runUndo()}
              {...railTipProps(
                undoable.undoLabel() ? `元に戻す：${undoable.undoLabel()}` : "元に戻す",
              )}
            >
              <NavIcon name="undo" />
            </button>
            <button
              type="button"
              className="btn rail-btn"
              disabled={!undoable.canRedo()}
              aria-label={undoable.redoLabel() ? `やり直す：${undoable.redoLabel()}` : "やり直す"}
              onClick={() => void runRedo()}
              {...railTipProps(
                undoable.redoLabel() ? `やり直す：${undoable.redoLabel()}` : "やり直す",
              )}
            >
              <NavIcon name="redo" />
            </button>
          </div>
        );
      case "tasks":
        return (
          <button
            key={id}
            type="button"
            className="btn rail-btn"
            aria-label="タスク"
            onClick={() => setTasksOpen({ focusId: null })}
            {...railTipProps("タスク")}
          >
            <NavIcon name="list" />
          </button>
        );
      case "duties":
        return (
          <button
            key={id}
            type="button"
            className="btn rail-btn"
            aria-label={
              range && range.conflicts.length > 0
                ? `当番・競合（警告${range.conflicts.length}件）`
                : "当番・競合"
            }
            onClick={() => setPanelOpen(true)}
            {...railTipProps("当番・競合")}
          >
            <NavIcon name="alert" />
            {/* The count rides on the icon's corner (論点4); the
                button's name above carries it in words. */}
            {range && range.conflicts.length > 0 && (
              <span className="count-badge rail-count" aria-hidden="true">
                {range.conflicts.length}
              </span>
            )}
          </button>
        );
      case "pending":
        if (bootstrap.role === "Viewer") {
          return (
            <button
              key={id}
              type="button"
              className="btn rail-btn"
              aria-label="自分の要望"
              onClick={() => setMyRequestsOpen(true)}
              {...railTipProps("自分の要望")}
            >
              <NavIcon name="message" />
            </button>
          );
        }
        return (
          <button
            key={id}
            type="button"
            className="btn rail-btn"
            aria-label="確認待ち"
            onClick={() => setPendingOpen(true)}
            {...railTipProps("確認待ち")}
            {...(queueCount > 0 ? { "aria-describedby": queueCountId } : {})}
          >
            <NavIcon name="check" />
            {queueCount > 0 && (
              <span className="count-badge rail-count" aria-hidden="true">
                {queueCount}
              </span>
            )}
            {queueCount > 0 && (
              <span id={queueCountId} className="visually-hidden" aria-hidden="true">
                {queueCountText}
              </span>
            )}
          </button>
        );
      case "publish":
        return (
          <button
            key={id}
            type="button"
            className="btn rail-btn"
            aria-label="発行・印刷"
            onClick={() => setPublishOpen(true)}
            {...railTipProps("発行・印刷")}
          >
            <NavIcon name="printer" />
          </button>
        );
      case "settings":
        return (
          <button
            key={id}
            ref={settingsButtonRef}
            type="button"
            className="btn rail-btn"
            aria-label="設定"
            onClick={() => setSettingsOpen(true)}
            {...railTipProps("設定")}
          >
            <NavIcon name="sliders" />
          </button>
        );
      case "members":
        return (
          <a
            key={id}
            className="btn rail-btn"
            href="/platform/login?members=1"
            aria-label="所属の管理"
            {...railTipProps("所属の管理")}
          >
            <NavIcon name="users" />
          </a>
        );
    }
  };

  const schoolName = bootstrap.school.name ?? "行事予定";
  const timetableHref = timetableUrl(bootstrap);
  const listedViews = bootstrap.views.filter((v) => !v.isArchived);

  return (
    // Every title the screen draws gets the school's frame for its
    // leading 【名前】 (Issue #317), matched against the roster.
    <EntryMarkProviders bootstrap={bootstrap} api={screenApi}>
      <OperatorBanner bootstrap={bootstrap} />
      <main className="schedule-app app-shell" style={display.style}>
        {display.panel}
        <div className={`app-layout${effectiveSidebarMode === "auto" ? " is-auto" : ""}`}>
          {effectiveSidebarMode === "auto" && (
            <button
              type="button"
              className="sidebar-edge"
              aria-label="メニューを開く"
              onMouseEnter={openSidebar}
              onFocus={openSidebar}
              onClick={openSidebar}
            >
              <span aria-hidden="true">≡</span>
            </button>
          )}
          <aside
            ref={asideRef}
            className={`app-sidebar${effectiveSidebarMode === "auto" ? " is-overlay" : ""}${
              effectiveSidebarMode === "auto" && sidebarOpen ? " is-open" : ""
            }${railActive ? " is-rail" : ""}`}
            onMouseEnter={cancelSidebarClose}
            onMouseLeave={scheduleSidebarClose}
            onFocus={() => {
              if (effectiveSidebarMode === "auto") openSidebar();
            }}
            onBlur={(e) => {
              if (
                effectiveSidebarMode === "auto" &&
                !e.currentTarget.contains(e.relatedTarget as Node)
              ) {
                scheduleSidebarClose();
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape" && effectiveSidebarMode === "auto") {
                cancelSidebarClose();
                setSidebarOpen(false);
                contentRef.current?.focus();
              }
            }}
          >
            {/* The head (Issue #227 論点2・5): the school name —
              or, folded, its first letter in a disc — and the
              fold button beside it, in the same place in both
              forms. The button is a wide-screen choice, like
              the pin toggle below. */}
            {railActive ? (
              <div className="sidebar-head">
                <span
                  className="rail-mark"
                  role="img"
                  aria-label={schoolName}
                  tabIndex={0}
                  {...railTipProps(schoolName)}
                >
                  {[...schoolName][0]}
                </span>
                <button
                  type="button"
                  className="btn btn-quiet rail-toggle"
                  aria-label="メニューを展開する"
                  onClick={toggleSidebarRail}
                  {...railTipProps("メニューを展開する")}
                >
                  {"»"}
                </button>
              </div>
            ) : (
              <div className="sidebar-head">
                <div className="sidebar-school">{schoolName}</div>
                {!narrowScreen && (
                  <button
                    type="button"
                    className="btn btn-quiet rail-toggle"
                    aria-label="メニューを折りたたむ"
                    onClick={toggleSidebarRail}
                  >
                    {"«"}
                  </button>
                )}
              </div>
            )}
            <div className="sidebar-items">
              {visibleOrder.map((id) =>
                railActive ? renderRailSidebarItem(id) : renderSidebarItem(id),
              )}
            </div>
            {/* The way to the school's timetable (Issue #371), in
              a new tab so this table stays open. It leads out of
              this app, so it stands at a fixed place below the
              reader's own order of this app's items, for every
              role. */}
            {timetableHref && (
              <a
                className={`btn sidebar-app-link ${railActive ? "rail-btn" : "sidebar-action"}`}
                href={timetableHref}
                target="_blank"
                rel="noopener noreferrer"
                {...railTipProps("時間割表（新しいタブで開く）")}
              >
                <NavIcon name="table" />
                <span className={railActive ? "visually-hidden" : undefined}>時間割表</span>
                <span className="visually-hidden">（新しいタブで開く）</span>
              </a>
            )}
            <div className="sidebar-foot">
              {display.button(railActive)}
              {/* The staff-room board (Issue #372) stands with the
                  display's own tools, outside the reorderable items,
                  so no saved order changes. It opens beside the table
                  and reads the table in view when that is a staff one. */}
              <a
                className={railActive ? "btn rail-btn" : "btn btn-quiet sidebar-tool"}
                href={boardSearch(
                  window.location.search,
                  "today",
                  view.audience === "staff" ? view.id : null,
                )}
                target="_blank"
                rel="noopener"
                aria-label="掲示表示"
                {...railTipProps("掲示表示")}
              >
                <NavIcon name="monitor" />
                {!railActive && <span>掲示表示</span>}
              </a>
              {railActive ? (
                <>
                  {/* The foot's tools fold with the rest (Issue
                    #227 論点4): the pin and the reorder stand as
                    icons, and the reader's own mark opens the
                    session menu (論点6). */}
                  {!narrowScreen && (
                    <button
                      type="button"
                      className="btn rail-btn"
                      aria-pressed={sidebarMode === "pinned"}
                      aria-label={sidebarMode === "pinned" ? "常に出す" : "自動で隠す"}
                      onClick={toggleSidebarMode}
                      {...railTipProps(sidebarMode === "pinned" ? "常に出す" : "自動で隠す")}
                    >
                      <NavIcon name="pin" />
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn rail-btn"
                    aria-label="並びを変える"
                    onClick={() => setReorderOpen(true)}
                    {...railTipProps("並びを変える")}
                  >
                    <NavIcon name="swap" />
                  </button>
                  <button
                    type="button"
                    className="btn rail-btn"
                    aria-label="利用者メニュー"
                    aria-haspopup="true"
                    aria-expanded={railPanel?.kind === "user"}
                    onClick={(e) => toggleRailPanel("user", e)}
                    {...railTipProps(
                      bootstrap.user.name ? `${bootstrap.user.name} さん` : "利用者メニュー",
                    )}
                  >
                    {bootstrap.user.name ? (
                      <span className="rail-mark" aria-hidden="true">
                        {[...bootstrap.user.name][0]}
                      </span>
                    ) : (
                      <NavIcon name="user" />
                    )}
                  </button>
                </>
              ) : (
                <>
                  {!narrowScreen && (
                    <button
                      type="button"
                      className="btn btn-quiet sidebar-tool"
                      aria-pressed={sidebarMode === "pinned"}
                      title="縦帯の出し方を切り替える"
                      onClick={toggleSidebarMode}
                    >
                      <NavIcon name="pin" />
                      <span>{sidebarMode === "pinned" ? "常に出す" : "自動で隠す"}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-quiet sidebar-tool"
                    onClick={() => setReorderOpen(true)}
                  >
                    <span aria-hidden="true">↕</span>
                    <span>並びを変える</span>
                  </button>
                  <div className="sidebar-session">
                    {bootstrap.user.name && (
                      <span className="user-name">{bootstrap.user.name} さん</span>
                    )}
                    {bootstrap.schools.length >= 2 && <a href="/platform/login">学校を選び直す</a>}
                    <button
                      type="button"
                      className="btn btn-quiet"
                      onClick={() => void handleLogout()}
                    >
                      ログアウト
                    </button>
                  </div>
                </>
              )}
            </div>
          </aside>
          {/* The rail's fly-outs and tooltip (Issue #227 論点4〜6)
            stand outside the aside: fixed at the pressed icon's
            side, where the sidebar's own scrolling cannot clip
            them. */}
          {railActive && railPanel && (
            <div
              ref={flyoutRef}
              className="sidebar-flyout"
              style={{ top: railPanel.top, left: railPanel.left }}
              role="group"
              aria-label={railPanel.kind === "period" ? "期間" : "利用者メニュー"}
            >
              {railPanel.kind === "period" && (
                <>
                  <div className="flyout-title">期間</div>
                  {/* The fly-out carries the same move as the
                    sidebar's period (Issue #252 論点2). */}
                  <PeriodNav nav={periodNav} side />
                </>
              )}
              {railPanel.kind === "user" && (
                <>
                  {bootstrap.user.name && (
                    <div className="flyout-user">{bootstrap.user.name} さん</div>
                  )}
                  {bootstrap.schools.length >= 2 && (
                    <a className="btn flyout-item" href="/platform/login">
                      学校を選び直す
                    </a>
                  )}
                  <button
                    type="button"
                    className="btn flyout-item"
                    onClick={() => {
                      setRailPanel(null);
                      void handleLogout();
                    }}
                  >
                    <NavIcon name="logout" />
                    <span>ログアウト</span>
                  </button>
                </>
              )}
            </div>
          )}
          {railActive && railTip && !railPanel && (
            <div
              className="sidebar-tooltip"
              style={{ top: railTip.top, left: railTip.left }}
              role="tooltip"
            >
              {railTip.label}
            </div>
          )}
          <div className="app-content" ref={contentRef} tabIndex={-1}>
            {/* The undo notice stands before the drag notices:
              Issue #234 adds the landed move's own notice right
              after the failed move's, and keeping this block
              out of that seam lets the two changes land in any
              order. */}
            {undoNotice && (
              <p className="move-notice" role="status">
                {undoNotice}{" "}
                <button
                  type="button"
                  className="btn btn-quiet btn-small"
                  aria-label="お知らせを閉じる"
                  onClick={() => setUndoNotice(null)}
                >
                  閉じる
                </button>
              </p>
            )}
            {drag.notice && (
              <p className="move-notice" role="alert">
                {drag.notice}{" "}
                <button
                  type="button"
                  className="btn btn-quiet btn-small"
                  aria-label="お知らせを閉じる"
                  onClick={drag.clearNotice}
                >
                  閉じる
                </button>
              </p>
            )}
            {drag.movedNotice && (
              <p className="move-notice move-notice-done" role="status">
                {drag.movedNotice}{" "}
                <button
                  type="button"
                  className="btn btn-quiet btn-small"
                  aria-label="お知らせを閉じる"
                  onClick={drag.clearNotice}
                >
                  閉じる
                </button>
              </p>
            )}
            {!supported && (
              <p className="unsupported">
                このレイアウト（{view.layout}）は今後の Issue で対応します。
              </p>
            )}
            {/* A staff table's dates open the day's gantt (Issue #404). */}
            <DayGanttLinks viewId={view.audience === "staff" ? view.id : null} anchor={anchor}>
              {supported && range && view.layout === "year_columns" && (
                <YearTable
                  bootstrap={bootstrap}
                  range={tableRange ?? range}
                  editor={editor}
                  drag={drag}
                  periodNav={periodNav}
                />
              )}
              {supported && range && view.layout === "year_columns" && summary && (
                <SummaryTable summary={summary} />
              )}
              {supported && range && view.layout === "calendar_grid" && (
                <CalendarGrid
                  bootstrap={bootstrap}
                  range={tableRange ?? range}
                  anchor={anchor}
                  editor={editor}
                  drag={drag}
                  periodNav={periodNav}
                />
              )}
              {supported && range && view.layout === "week_timeline" && (
                <WeekTimeline
                  bootstrap={bootstrap}
                  range={tableRange ?? range}
                  editor={editor}
                  drag={drag}
                  periodNav={periodNav}
                />
              )}
              {supported && range && view.layout === "transposed" && (
                <TransposedTable
                  bootstrap={bootstrap}
                  range={tableRange ?? range}
                  editor={editor}
                  drag={drag}
                  periodNav={periodNav}
                />
              )}
              {rowsLayout && range && (
                <>
                  <RowsTable
                    bootstrap={bootstrap}
                    range={tableRange ?? range}
                    editor={editor}
                    drag={drag}
                    periodNav={periodNav}
                    columnResize={columnResize}
                  />
                  <UndecidedSection events={undecidedForMonth(range, anchor)} />
                  {view.layout === "month_rows" && summary && (
                    <SummarySection period={summary.months[0] ?? summary.total} />
                  )}
                </>
              )}
              {supported && range && view.layout === "two_column" && (
                <>
                  <MonthNotesHeader
                    key={`${range.view.id}:${anchor.slice(0, 7)}`}
                    range={range}
                    anchor={anchor}
                    api={screenApi}
                    canEdit={bootstrap.permissions.includes("daily.write")}
                    onSaved={editor.onSaved}
                  />
                  <TwoColumnTable
                    bootstrap={bootstrap}
                    range={tableRange ?? range}
                    editor={editor}
                    drag={drag}
                    periodNav={periodNav}
                  />
                  <UndecidedSection events={undecidedForMonth(range, anchor)} />
                  {summary && <SummarySection period={summary.months[0] ?? summary.total} />}
                </>
              )}
            </DayGanttLinks>
            {supported &&
              range &&
              !summary &&
              summaryError &&
              (view.layout === "month_rows" ||
                view.layout === "two_column" ||
                view.layout === "year_columns") && <SummaryFailure message={summaryError} />}
            {supported && !range && <p>読み込み中…</p>}
            <div className="sheet-tabs">
              <ViewTabs views={listedViews} currentViewId={view.id} onSelect={setViewId} />
              {supported && !yearForm && <MonthTabs nav={periodNav} />}
            </div>
          </div>
        </div>
        {panelOpen && range && (
          <DutyPanel
            bootstrap={bootstrap}
            range={range}
            api={screenApi}
            onClose={() => setPanelOpen(false)}
            onChanged={() => setReloadTick((t) => t + 1)}
          />
        )}
        {pendingOpen && (
          <PendingPanel
            bootstrap={bootstrap}
            api={screenApi}
            onClose={() => setPendingOpen(false)}
            onChanged={() => setReloadTick((t) => t + 1)}
            onUnauthorizedError={() => handleError(new UnauthorizedError())}
          />
        )}
        {myRequestsOpen && (
          <MyRequestsPanel
            bootstrap={bootstrap}
            api={screenApi}
            onClose={() => setMyRequestsOpen(false)}
            onChanged={() => setReloadTick((t) => t + 1)}
            onUnauthorizedError={() => handleError(new UnauthorizedError())}
          />
        )}
        {tasksOpen && (
          <TasksPanel
            bootstrap={bootstrap}
            api={screenApi}
            focusId={tasksOpen.focusId}
            onClose={() => setTasksOpen(null)}
            onChanged={() => setTaskTick((t) => t + 1)}
            onUnauthorizedError={() => handleError(new UnauthorizedError())}
          />
        )}
        {publishOpen && (
          <PublishPanel
            bootstrap={bootstrap}
            api={screenApi}
            view={view}
            period={publicationPeriodFor(view, anchor)}
            periodLabel={publicationPeriodLabel(view, publicationPeriodFor(view, anchor))}
            onClose={() => setPublishOpen(false)}
          />
        )}
        {reorderOpen && (
          <div
            className="duty-panel-overlay"
            onClick={(e) => {
              if (e.target === e.currentTarget) setReorderOpen(false);
            }}
          >
            <section
              className="duty-panel sidebar-order-panel"
              role="dialog"
              aria-label="縦帯の並び順"
            >
              <div className="duty-panel-head">
                <h2>縦帯の並び順</h2>
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={() => setReorderOpen(false)}
                >
                  閉じる
                </button>
              </div>
              <p className="sidebar-order-note">
                ドラッグか「上へ」「下へ」で入れ替えます。並びはこの端末のブラウザに保存されます。
              </p>
              <ul className="sidebar-order-list">
                {visibleOrder.map((id, i) => (
                  <li
                    key={id}
                    className={`sidebar-order-row${orderDragIndex === i ? " dragging" : ""}`}
                    draggable
                    onDragStart={(e) => {
                      setOrderDragIndex(i);
                      e.dataTransfer?.setData("text/plain", sidebarItemLabel(id));
                      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                    }}
                    onDragEnd={() => setOrderDragIndex(null)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const moved =
                        orderDragIndex !== null ? visibleOrder[orderDragIndex] : undefined;
                      if (orderDragIndex !== null && orderDragIndex !== i && moved !== undefined) {
                        const nextVisible = [...visibleOrder];
                        nextVisible.splice(orderDragIndex, 1);
                        nextVisible.splice(i, 0, moved);
                        applyVisibleOrder(nextVisible);
                      }
                      setOrderDragIndex(null);
                    }}
                  >
                    <span
                      className="settings-drag-handle"
                      aria-hidden="true"
                      title="ドラッグで並び替え"
                    >
                      ⠿
                    </span>
                    <span className="sidebar-order-label">{sidebarItemLabel(id)}</span>
                    <button
                      type="button"
                      className="btn btn-small"
                      aria-label={`${sidebarItemLabel(id)}を上へ`}
                      disabled={i === 0}
                      onClick={() => moveVisibleItem(i, -1)}
                    >
                      上へ
                    </button>
                    <button
                      type="button"
                      className="btn btn-small"
                      aria-label={`${sidebarItemLabel(id)}を下へ`}
                      disabled={i === visibleOrder.length - 1}
                      onClick={() => moveVisibleItem(i, 1)}
                    >
                      下へ
                    </button>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="btn"
                onClick={() => applySidebarOrder([...SIDEBAR_ITEM_IDS])}
              >
                標準の並びに戻す
              </button>
            </section>
          </div>
        )}
        {drag.ghost && (
          <div
            className="drag-ghost"
            style={{ left: drag.ghost.x, top: drag.ghost.y }}
            aria-hidden="true"
          >
            {drag.ghost.label}
          </div>
        )}
        {drag.pendingMove && (
          <MoveConfirmDialog
            pending={drag.pendingMove}
            onConfirm={drag.confirmMove}
            onCancel={drag.cancelMove}
          />
        )}
      </main>
    </EntryMarkProviders>
  );
}

/** What the entries' marks need wherever they are drawn: the
 *  school's name frame, and the address files are served from. */
function EntryMarkProviders({
  bootstrap,
  api,
  children,
}: {
  bootstrap: BootstrapData;
  api: ScheduleApi;
  children: ReactNode;
}) {
  return (
    <NameMarkProvider bootstrap={bootstrap}>
      <AttachmentUrlProvider contentUrl={api.attachmentContentUrl}>
        {children}
      </AttachmentUrlProvider>
    </NameMarkProvider>
  );
}

function todayText(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
