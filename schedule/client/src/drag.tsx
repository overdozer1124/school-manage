import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { ApiError, ForbiddenError, UnauthorizedError } from "./api";
import type { CellEditorContext } from "./cells";
import {
  absenceSpan,
  eventSpan,
  eventTitle,
  movedAbsenceRecord,
  movedEventRecord,
  weekdayLabel,
} from "./lib";
import { useDialogFocus } from "./useDialogFocus";

/**
 * Drag & drop moving of event objects (Issue #50; DESIGN
 * schedule 6.2-4.1), ported from the prototype's pointer drag
 * (school-schedule client/src/App.tsx). Only the mouse drags
 * (Issue #222, decision 1): a press with any other pointer —
 * a finger, a pen — never records a candidate, so a swipe
 * that starts on an entry scrolls the page instead of
 * carrying the entry to another day, the accident this Issue
 * is about. A mouse press on a changeable event records a
 * drag candidate, and the drag itself begins only after the
 * pointer moves past a small threshold — so a plain click keeps
 * its meaning (the detail modal opens) — while a ghost chip
 * follows the pointer and the day cell under it highlights
 * through its `data-drop-date`. The click that trails a real
 * drag is suppressed once, so dropping an entry never also
 * opens what it was dropped on.
 *
 * A drop no longer saves at once (Issue #222, decision 2):
 * it asks first, in the confirmation the app renders from
 * `pendingMove`, and only the reader's ［移す］ runs the
 * save; ［やめる］ drops the move unsaved. A drop on the
 * day the event already stands on, or off every day, asks
 * nothing and saves nothing, as before.
 *
 * The move itself is an ordinary event update through the
 * relay (Issue #29): only the dates change (lib's
 * movedEventRecord), offered against the record's current
 * revision. A stale revision comes back as the platform's 409;
 * any failure re-reads the range — the display returns to what
 * the server holds — and leaves a notice by the table (the
 * app renders it). The notice stands until the reader closes
 * it, the view or period changes, or a move lands (Issue
 * #125). A landed move marks the entry briefly
 * (justMovedId), the visual feedback the design asks for,
 * and leaves a notice of its own saying what moved, from
 * where, to where (Issue #222, decision 3), standing under
 * the same rule as the failure notice. The notice carries
 * no undo button: undo arrives with Issue #224.
 *
 * Only event records are draggable: absences and daily values
 * stay with their own editors, and an entry with no platform
 * revision (a provisional shape the relay has not settled) has
 * nothing to offer the update against. The one exception is
 * an absence drawn across its days (Issue #267, 論点5): its
 * period's line, arrow or frame moves the period as a whole,
 * as an event's does — every member of a gathered line moves
 * together, each through its own update against its own
 * revision, and only when the caller may change each of them
 * (the cell decides that, by the same rule its detail opens).
 */
export interface EventDragContext {
  /** The id of the event being dragged, or null. */
  draggingId: string | null;
  /** The date of the day cell under the pointer, or null. */
  dropDate: string | null;
  /** The id of the event that just landed, briefly marked. */
  justMovedId: string | null;
  /** The ghost chip following the pointer, or null. */
  ghost: { label: string; x: number; y: number } | null;
  /** The notice the last failed move left, or null. */
  notice: string | null;
  /** The notice the last landed move left — what moved,
   *  from where, to where (Issue #222, decision 3) — or null. */
  movedNotice: string | null;
  /** Dismiss the move notices (Issue #125). */
  clearNotice(): void;
  /** The move a drop is asking the reader to confirm
   *  (Issue #222, decision 2), or null. Nothing is saved
   *  while this stands. */
  pendingMove: PendingMove | null;
  /** Save the pending move (the confirmation's ［移す］). */
  confirmMove(): void;
  /** Drop the pending move unsaved (the confirmation's
   *  ［やめる］, Esc, or a press on the overlay). */
  cancelMove(): void;
  /** pointerdown on a draggable event element — or, with
   *  `absence`, on a spanning absence line's piece (Issue #267):
   *  the members the line stands for move together. */
  startDrag(
    record: Record<string, unknown>,
    grabDate: string,
    label: string,
    e: ReactPointerEvent,
    absence?: { members: Record<string, unknown>[] },
  ): void;
  /** True exactly once for the click that trails a finished
   *  drag: that click is the drop, not an opening. The flag is
   *  a one-shot, not a clock window, so how long the reader (or
   *  a slow test run) takes to deliver the click cannot change
   *  the answer (Issue #137). */
  shouldSuppressClick(): boolean;
  /** The props that mark one day cell as a drop target. */
  dropTargetProps(date: string): { "data-drop-date": string };
}

interface DragCandidate {
  record: Record<string, unknown>;
  /** For an absence line (Issue #267): the records it stands
   *  for, all moved together; null for an event. */
  absenceMembers: Record<string, unknown>[] | null;
  grabDate: string;
  label: string;
  startX: number;
  startY: number;
  active: boolean;
}

/** A dropped move waiting on the reader's confirmation
 *  (Issue #222, decision 2): the event's title and the
 *  sentence the confirmation shows. The record and the two
 *  dates stay in a ref inside the hook; only what the
 *  dialog renders rides in state. */
export interface PendingMove {
  title: string;
  message: string;
}

interface PendingMoveSave {
  record: Record<string, unknown>;
  absenceMembers: Record<string, unknown>[] | null;
  label: string;
  grabDate: string;
  targetDate: string;
}

/** One day as the confirmation names it: 12月2日（水）. */
function dateWithWeekday(date: string): string {
  return `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日（${weekdayLabel(date)}）`;
}

/** A span as the confirmation names it: one day, or the
 *  range's two ends joined. */
function spanWithWeekday(start: string, end: string): string {
  return start === end
    ? dateWithWeekday(start)
    : `${dateWithWeekday(start)}〜${dateWithWeekday(end)}`;
}

/** One day as the landed notice names it: 12月2日. */
function datePlain(date: string): string {
  return `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
}

/** A span as the landed notice names it. */
function spanPlain(start: string, end: string): string {
  return start === end ? datePlain(start) : `${datePlain(start)}〜${datePlain(end)}`;
}

/** The confirmation's sentence for one move, or null when
 *  the move is no move at all (a same-day drop, a record
 *  with no usable span): those ask nothing, as a drop off
 *  every day asks nothing. */
function moveConfirmMessage(
  record: Record<string, unknown>,
  grabDate: string,
  targetDate: string,
): string | null {
  const span = eventSpan(record);
  const next = movedEventRecord(record, grabDate, targetDate);
  if (!span || !next) return null;
  const toStart = stringField(next, "startsOn");
  const toEnd = stringField(next, "endsOn");
  if (!toStart || !toEnd) return null;
  return `『${eventTitle(record)}』を ${spanWithWeekday(span.start, span.end)}から${spanWithWeekday(toStart, toEnd)}へ移します。よろしいですか？`;
}

/** The confirmation's sentence for an absence line's move
 *  (Issue #267), named by the line's own words. */
function absenceMoveConfirmMessage(
  record: Record<string, unknown>,
  label: string,
  grabDate: string,
  targetDate: string,
): string | null {
  const span = absenceSpan(record);
  const next = movedAbsenceRecord(record, grabDate, targetDate);
  if (!span || !next) return null;
  const toStart = stringField(next, "fromDate");
  const toEnd = stringField(next, "toDate");
  if (!toStart || !toEnd) return null;
  return `『${label}』を ${spanWithWeekday(span.start, span.end)}から${spanWithWeekday(toStart, toEnd)}へ移します。よろしいですか？`;
}

/** The landed notice's sentence for one move: what moved,
 *  from where, to where (Issue #222, decision 3). */
function moveDoneMessage(
  record: Record<string, unknown>,
  next: Record<string, unknown>,
): string | null {
  const span = eventSpan(record);
  const toStart = stringField(next, "startsOn");
  const toEnd = stringField(next, "endsOn");
  if (!span || !toStart || !toEnd) return null;
  return `『${eventTitle(record)}』を ${spanPlain(span.start, span.end)} → ${spanPlain(toStart, toEnd)} に移しました`;
}

/** How far the pointer must travel before a press becomes a
 *  drag (the prototype's threshold). */
const DRAG_THRESHOLD_PX = 8;
/** How long the landed entry stays marked. */
const MOVED_MARK_MS = 2000;

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value !== "" ? value : null;
}

function revisionOf(record: Record<string, unknown>): number | null {
  const value = record["revision"];
  return typeof value === "number" ? value : null;
}

export function useEventDrag(editor: CellEditorContext): EventDragContext {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropDate, setDropDate] = useState<string | null>(null);
  const [justMovedId, setJustMovedId] = useState<string | null>(null);
  const [ghost, setGhost] = useState<{ label: string; x: number; y: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [movedNotice, setMovedNotice] = useState<string | null>(null);
  const [pendingMove, setPendingMove] = useState<PendingMove | null>(null);
  const pendingRef = useRef<PendingMoveSave | null>(null);
  const candidateRef = useRef<DragCandidate | null>(null);
  const dropDateRef = useRef<string | null>(null);
  const suppressClickRef = useRef(false);
  const movedTimerRef = useRef<number | null>(null);
  // The window listeners live for the app's life and run
  // through refs, so a pointermove never re-registers them.
  const editorRef = useRef(editor);
  editorRef.current = editor;
  // Set false by the unmount cleanup below: a save that lands
  // after the screen is gone must not touch state, and the
  // moved mark's timer must not fire into a torn-down tree
  // (Issue #137 — the timer outliving the screen is what made
  // the test suite fail with "window is not defined" after
  // every test had passed).
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (movedTimerRef.current !== null) {
        window.clearTimeout(movedTimerRef.current);
        movedTimerRef.current = null;
      }
    };
  }, []);

  const moveEvent = useCallback(
    async (record: Record<string, unknown>, grabDate: string, targetDate: string) => {
      const ed = editorRef.current;
      const id = stringField(record, "id");
      const revision = revisionOf(record);
      const next = movedEventRecord(record, grabDate, targetDate);
      if (!next || !id || revision === null) return;
      try {
        await ed.api.updateEvent({ id, revision, event: next });
        // The reply can land after the screen has closed; a
        // closed screen takes no state updates (Issue #137).
        if (!mountedRef.current) return;
        ed.onSaved();
        setNotice(null);
        // The landed move tells what it did (Issue #222,
        // decision 3); the sentence is built from the record
        // as it stood and the dates it was saved with.
        setMovedNotice(moveDoneMessage(record, next));
        setJustMovedId(id);
        if (movedTimerRef.current !== null) window.clearTimeout(movedTimerRef.current);
        movedTimerRef.current = window.setTimeout(() => {
          movedTimerRef.current = null;
          setJustMovedId(null);
        }, MOVED_MARK_MS);
      } catch (cause) {
        if (!mountedRef.current) return;
        if (cause instanceof UnauthorizedError) {
          ed.onUnauthorizedError();
          return;
        }
        // The display goes back to what the server holds: the
        // range is re-read, and the failure is told.
        ed.onSaved();
        setMovedNotice(null);
        if (cause instanceof ApiError && cause.status === 409) {
          setNotice(
            "他の人がこの予定を変更したため、移動できませんでした。最新の内容に戻しました。",
          );
        } else if (cause instanceof ForbiddenError) {
          setNotice("権限がありません。元の表示に戻しました");
        } else {
          setNotice(
            `移動できませんでした：${cause instanceof Error && cause.message ? cause.message : "保存できませんでした"}`,
          );
        }
      }
    },
    [],
  );
  const moveEventRef = useRef(moveEvent);
  moveEventRef.current = moveEvent;

  // 併記した出張は1人ずつ保存する。途中で失敗したら、保存後の
  // revision で書き戻し、その後に他の人が加えた変更は上書きしない。
  const moveAbsences = useCallback(
    async (
      members: Record<string, unknown>[],
      label: string,
      grabDate: string,
      targetDate: string,
    ) => {
      const ed = editorRef.current;
      const first = members[0];
      if (!first) return;
      const span = absenceSpan(first);
      const firstNext = movedAbsenceRecord(first, grabDate, targetDate);
      const saved: { id: string; revision: number; absence: Record<string, unknown> }[] = [];
      try {
        for (const member of members) {
          const id = stringField(member, "id");
          const revision = revisionOf(member);
          const next = movedAbsenceRecord(member, grabDate, targetDate);
          if (!next || !id || revision === null) throw new Error("出張の情報が不足しています");
          const { record } = await ed.api.updateAbsence({ id, revision, absence: next });
          saved.push({ id, revision: revisionOf(record) ?? revision + 1, absence: member });
        }
        if (!mountedRef.current) return;
        ed.onSaved();
        setNotice(null);
        const toStart = firstNext ? stringField(firstNext, "fromDate") : null;
        const toEnd = firstNext ? stringField(firstNext, "toDate") : null;
        setMovedNotice(
          span && toStart && toEnd
            ? `『${label}』を ${spanPlain(span.start, span.end)} → ${spanPlain(toStart, toEnd)} に移しました`
            : null,
        );
        const id = stringField(first, "id");
        setJustMovedId(id);
        if (movedTimerRef.current !== null) window.clearTimeout(movedTimerRef.current);
        movedTimerRef.current = window.setTimeout(() => {
          movedTimerRef.current = null;
          setJustMovedId(null);
        }, MOVED_MARK_MS);
      } catch (cause) {
        let restoreFailed = false;
        for (const original of saved.reverse()) {
          try {
            await ed.api.updateAbsence(original);
          } catch {
            restoreFailed = true;
          }
        }
        if (!mountedRef.current) return;
        if (cause instanceof UnauthorizedError) {
          ed.onUnauthorizedError();
          return;
        }
        ed.onSaved();
        setMovedNotice(null);
        if (restoreFailed) {
          setNotice("一部の出張を元に戻せませんでした。参加者ごとの日程を確認してください。");
        } else if (cause instanceof ApiError && cause.status === 409) {
          setNotice(
            "他の人がこの予定を変更したため、移動できませんでした。最新の内容に戻しました。",
          );
        } else if (cause instanceof ForbiddenError) {
          setNotice("権限がありません。元の表示に戻しました");
        } else {
          setNotice(
            `移動できませんでした：${cause instanceof Error && cause.message ? cause.message : "保存できませんでした"}`,
          );
        }
      }
    },
    [],
  );
  const moveAbsencesRef = useRef(moveAbsences);
  moveAbsencesRef.current = moveAbsences;

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const cur = candidateRef.current;
      if (!cur) return;
      const active =
        cur.active ||
        Math.hypot(e.clientX - cur.startX, e.clientY - cur.startY) > DRAG_THRESHOLD_PX;
      candidateRef.current = { ...cur, active };
      if (!active) return;
      setDraggingId(stringField(cur.record, "id"));
      setGhost({ label: cur.label, x: e.clientX, y: e.clientY });
      const el = document
        .elementFromPoint?.(e.clientX, e.clientY)
        ?.closest?.("[data-drop-date]") as HTMLElement | null;
      const date = el?.dataset.dropDate ?? null;
      dropDateRef.current = date;
      setDropDate((prev) => (prev === date ? prev : date));
    };
    const finish = (commit: boolean) => {
      const cur = candidateRef.current;
      if (!cur) return;
      const target = dropDateRef.current;
      candidateRef.current = null;
      dropDateRef.current = null;
      setGhost(null);
      setDropDate(null);
      setDraggingId(null);
      if (!commit || !cur.active) return;
      suppressClickRef.current = true;
      if (!target) return;
      // The drop asks before it saves (Issue #222, decision
      // 2): the move waits in the pending slot until the
      // reader confirms it. A drop that is no move at all —
      // the same day, a record with no usable span — asks
      // nothing and leaves nothing pending.
      const message = cur.absenceMembers
        ? absenceMoveConfirmMessage(cur.record, cur.label, cur.grabDate, target)
        : moveConfirmMessage(cur.record, cur.grabDate, target);
      if (!message) return;
      pendingRef.current = {
        record: cur.record,
        absenceMembers: cur.absenceMembers,
        label: cur.label,
        grabDate: cur.grabDate,
        targetDate: target,
      };
      setPendingMove({
        title: cur.absenceMembers ? cur.label : eventTitle(cur.record),
        message,
      });
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    // A fresh press starts a fresh gesture: a suppression the
    // trailing click never consumed (it landed somewhere that
    // does not ask) must not eat this press's own click.
    const onDown = () => {
      suppressClickRef.current = false;
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("pointerdown", onDown);
    };
  }, []);

  const startDrag = useCallback(
    (
      record: Record<string, unknown>,
      grabDate: string,
      label: string,
      e: ReactPointerEvent,
      absence?: { members: Record<string, unknown>[] },
    ) => {
      // Only the mouse drags (Issue #222, decision 1): a
      // touch or pen press records no candidate, so the
      // gesture stays the page's own — a swipe scrolls, a
      // tap still opens the entry's detail.
      if (e.pointerType !== "mouse") return;
      if (e.button !== 0) return;
      candidateRef.current = {
        record,
        absenceMembers: absence ? absence.members : null,
        grabDate,
        label,
        startX: e.clientX,
        startY: e.clientY,
        active: false,
      };
    },
    [],
  );

  const confirmMove = useCallback(() => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    setPendingMove(null);
    if (!pending) return;
    if (pending.absenceMembers) {
      void moveAbsencesRef.current(
        pending.absenceMembers,
        pending.label,
        pending.grabDate,
        pending.targetDate,
      );
      return;
    }
    void moveEventRef.current(pending.record, pending.grabDate, pending.targetDate);
  }, []);

  const cancelMove = useCallback(() => {
    pendingRef.current = null;
    setPendingMove(null);
  }, []);

  const shouldSuppressClick = useCallback(() => {
    if (!suppressClickRef.current) return false;
    suppressClickRef.current = false;
    return true;
  }, []);

  const clearNotice = useCallback(() => {
    setNotice(null);
    setMovedNotice(null);
  }, []);

  const dropTargetProps = useCallback((date: string) => ({ "data-drop-date": date }), []);

  return {
    draggingId,
    dropDate,
    justMovedId,
    ghost,
    notice,
    movedNotice,
    clearNotice,
    pendingMove,
    confirmMove,
    cancelMove,
    startDrag,
    shouldSuppressClick,
    dropTargetProps,
  };
}

/**
 * The confirmation a drop leaves standing (Issue #222,
 * decision 2): the move's sentence and the two answers,
 * ［移す］ and ［やめる］. It follows the screens' shared
 * dialog discipline (useDialogFocus: focus in, Tab cycles,
 * Esc closes — here, cancels) and the panels' overlay
 * shape. A press on the dimmed surround cancels, as the
 * other dialogs close there; a press inside does not.
 */
export function MoveConfirmDialog({
  pending,
  onConfirm,
  onCancel,
}: {
  pending: PendingMove;
  onConfirm(): void;
  onCancel(): void;
}) {
  const dialogRef = useDialogFocus<HTMLDivElement>(onCancel);
  const headingId = useId();
  return (
    <div
      className="duty-panel-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        className="duty-panel move-confirm"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
      >
        <div className="duty-panel-head">
          <h2 id={headingId}>移動の確認</h2>
        </div>
        <p className="move-confirm-message">{pending.message}</p>
        <div className="move-confirm-actions">
          <button type="button" className="btn" onClick={onCancel}>
            やめる
          </button>
          <button type="button" className="btn btn-primary" onClick={onConfirm}>
            移す
          </button>
        </div>
      </div>
    </div>
  );
}
