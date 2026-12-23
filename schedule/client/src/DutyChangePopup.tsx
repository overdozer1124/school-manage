import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { ForbiddenError, UnauthorizedError, type DutyChangeProposal } from "./api";
import type { CellEditorContext } from "./cells";
import { addDays, dayLabel, slotLabel, staffName } from "./lib";
import { rosterMatches } from "./RosterChecklist";
import type { BootstrapData, DutyAssignmentData, MasterEntry } from "./types";

/** The popup at its tallest; its people and days scroll inside. */
const MAX_HEIGHT = 460;
const WIDTH = 320;
const GAP = 4;
const EDGE = 8;
/** How far around the duty a swap's other day is looked for. The
 *  week on screen rarely holds a colleague's next turn. */
const SWAP_DAYS_BEFORE = 31;
const SWAP_DAYS_AFTER = 62;

/** The one assignment a popup arranges. */
export interface DutyTarget {
  assignmentId: string;
  personId: string;
  dutyDefinitionId: string;
  dutyName: string;
  date: string;
  slot: string;
}

const writes = (bootstrap: BootstrapData): boolean =>
  bootstrap.role === "Admin" || bootstrap.role === "Editor";

/** Who may arrange a change of this holder's duty: the duty
 *  panel's rule (DESIGN-AUTH-TENANCY 4.4) — an Editor or Admin
 *  anyone's, a Viewer their own alone. The server refuses the
 *  rest regardless. */
export function mayArrangeDuty(bootstrap: BootstrapData, personId: string): boolean {
  return writes(bootstrap) || (bootstrap.teacherId !== null && personId === bootstrap.teacherId);
}

/** "11/12（木）", with the slot where the day is split. */
function dutyDayText(date: string, slot: string): string {
  const label = slotLabel(slot);
  return `${dayLabel(date)}${label ? `（${label}）` : ""}`;
}

/**
 * A duty holder's name on a staff table (Issue #358): the text
 * the cell always drew, as a button that opens the change popup
 * over the table. The button is styled to take exactly the
 * text's room, so the rows keep their heights.
 */
export function DutyHolder({
  text,
  duty,
  bootstrap,
  editor,
  beforeOpen,
}: {
  text: string;
  duty: DutyTarget;
  bootstrap: BootstrapData;
  editor: CellEditorContext;
  /** Ends another cell's turn at input; false keeps it, and the
   *  popup shut. */
  beforeOpen(): Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="duty-holder"
        title="押すと当番の交代を手配できます"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (open) return;
          void beforeOpen().then((ok) => {
            if (ok) setOpen(true);
          });
        }}
      >
        {text}
      </button>
      {open && (
        <DutyChangePopup
          anchorRef={buttonRef}
          duty={duty}
          bootstrap={bootstrap}
          editor={editor}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

interface Placement {
  x: number;
  y: number;
  up: boolean;
  width: number;
  maxHeight: number;
}

/**
 * The duty change popup (Issue #358, DESIGN schedule 4.7.1): a
 * substitute for this one turn, or a swap with a colleague's
 * other day, arranged where the name stands. It floats as the
 * clock dial (Issue #333) and the cell's roster (Issue #349) do —
 * portaled to the page, fixed beside the name, flipped and
 * clamped at the window's edges, and closed by a press outside,
 * Esc or a scroll that moves the name.
 *
 * The writes are the duty panel's own: proposeDutyChange records
 * the change and, for an Editor or Admin, applyDutyChange applies
 * it at once — a swap's two assignments in the server's one
 * transaction. A Viewer's stays a proposal, applied from the
 * panel's history.
 */
function DutyChangePopup({
  anchorRef,
  duty,
  bootstrap,
  editor,
  onClose,
}: {
  anchorRef: RefObject<HTMLButtonElement | null>;
  duty: DutyTarget;
  bootstrap: BootstrapData;
  editor: CellEditorContext;
  onClose(): void;
}) {
  const { api, onSaved, onUnauthorizedError } = editor;
  const canWrite = writes(bootstrap);
  const headingId = useId();
  const groupName = useId();
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  const [kind, setKind] = useState<"substitute" | "swap">("substitute");
  const [query, setQuery] = useState("");
  const [personId, setPersonId] = useState<string | null>(null);
  const [otherId, setOtherId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What was recorded, once something was: the popup then only
   *  says so — a second press would record it twice. */
  const [recorded, setRecorded] = useState<{ text: string; failed: boolean } | null>(null);

  // ---- what there is to choose from -------------------------------
  /** Null while reading; a failed read is an empty list with its
   *  own words, the roster still standing below it. */
  const [candidates, setCandidates] = useState<string[] | null>(null);
  const [candidatesFailed, setCandidatesFailed] = useState(false);
  const [assignments, setAssignments] = useState<DutyAssignmentData[] | null>(null);
  const [assignmentsFailed, setAssignmentsFailed] = useState(false);
  const unauthorizedRef = useRef(onUnauthorizedError);
  unauthorizedRef.current = onUnauthorizedError;
  const { assignmentId, dutyDefinitionId, date } = duty;
  useEffect(() => {
    let cancelled = false;
    const failed = (cause: unknown, mark: () => void) => {
      if (cancelled) return;
      if (cause instanceof UnauthorizedError) unauthorizedRef.current();
      else mark();
    };
    api
      .getDutyChangeCandidates({ assignmentId })
      .then((ids) => {
        if (!cancelled) setCandidates(ids);
      })
      .catch((cause: unknown) =>
        failed(cause, () => {
          setCandidates([]);
          setCandidatesFailed(true);
        }),
      );
    if (!api.getDutyAssignments) {
      setAssignments([]);
      setAssignmentsFailed(true);
    } else {
      api
        .getDutyAssignments({
          from: addDays(date, -SWAP_DAYS_BEFORE),
          to: addDays(date, SWAP_DAYS_AFTER),
          dutyDefinitionId,
        })
        .then((rows) => {
          if (!cancelled) setAssignments(rows);
        })
        .catch((cause: unknown) =>
          failed(cause, () => {
            setAssignments([]);
            setAssignmentsFailed(true);
          }),
        );
    }
    return () => {
      cancelled = true;
    };
  }, [api, assignmentId, dutyDefinitionId, date]);

  /** Each colleague's other turns at this duty, in date order. */
  const turnsOf = useMemo(() => {
    const map = new Map<string, DutyAssignmentData[]>();
    for (const row of assignments ?? []) {
      if (!row.personId || row.personId === duty.personId || row.id === assignmentId) continue;
      map.set(row.personId, [...(map.get(row.personId) ?? []), row]);
    }
    return map;
  }, [assignments, assignmentId, duty.personId]);

  const { suggested, others } = useMemo(() => {
    const byId = new Map(bootstrap.masters.staff.map((s) => [s.id, s]));
    const offered = (s: MasterEntry) =>
      s.id !== duty.personId && (kind === "substitute" || turnsOf.has(s.id));
    const ranked = (candidates ?? []).flatMap((id) => byId.get(id) ?? []);
    const rankedIds = new Set(ranked.map((s) => s.id));
    return {
      suggested: rosterMatches(ranked.filter(offered), query),
      others: rosterMatches(
        bootstrap.masters.staff.filter((s) => offered(s) && !rankedIds.has(s.id)),
        query,
      ),
    };
  }, [bootstrap.masters.staff, candidates, duty.personId, kind, query, turnsOf]);
  const loading = candidates === null || (kind === "swap" && assignments === null);
  const turns = kind === "swap" && personId ? (turnsOf.get(personId) ?? []) : [];
  const other = turns.find((row) => row.id === otherId) ?? null;
  // The days open at the first turn from this duty on; earlier
  // ones are a scroll up.
  const turnsRef = useRef<HTMLUListElement | null>(null);
  const hasTurns = turns.length > 0;
  useLayoutEffect(() => {
    const list = turnsRef.current;
    const next = list?.querySelector<HTMLElement>("[data-from-here]");
    if (list && next) list.scrollTop = next.offsetTop - list.offsetTop;
  }, [personId, hasTurns]);

  // ---- place and close --------------------------------------------
  const [placement, setPlacement] = useState<Placement | null>(null);
  /** Where the name stood when the popup was last placed. */
  const anchorAt = useRef<{ left: number; top: number } | null>(null);
  const place = () => {
    const rect = anchorRef.current?.getBoundingClientRect();
    if (!rect) return;
    anchorAt.current = { left: rect.left, top: rect.top };
    const width = Math.min(WIDTH, window.innerWidth - EDGE * 2);
    const x = Math.max(EDGE, Math.min(rect.left, window.innerWidth - width - EDGE));
    const below = rect.bottom + GAP;
    const above = rect.top - GAP;
    // Judged by the tallest it gets, not by what it holds now, so
    // choosing never throws it to the name's other side.
    const up = below + MAX_HEIGHT + EDGE > window.innerHeight && above > window.innerHeight - below;
    // Clamped too: a window made shorter while the popup is open
    // may leave the name outside it.
    const y = up ? Math.min(above, window.innerHeight - EDGE) : Math.max(below, EDGE);
    const maxHeight = Math.min(MAX_HEIGHT, (up ? y : window.innerHeight - y) - EDGE);
    setPlacement((prev) =>
      prev &&
      prev.x === x &&
      prev.y === y &&
      prev.up === up &&
      prev.width === width &&
      prev.maxHeight === maxHeight
        ? prev
        : { x, y, up, width, maxHeight },
    );
  };
  useLayoutEffect(place);
  const placeRef = useRef(place);
  placeRef.current = place;

  const placed = placement !== null;
  useLayoutEffect(() => {
    if (placed) overlayRef.current?.focus({ preventScroll: true });
  }, [placed]);

  const closeRef = useRef(() => {});
  const close = () => {
    // A change on its way is waited for: closed, its failure
    // would have nowhere to be read.
    if (busy) return;
    if (overlayRef.current?.contains(document.activeElement)) {
      anchorRef.current?.focus({ preventScroll: true });
    }
    onClose();
  };
  closeRef.current = close;

  useEffect(() => {
    // Only a scroll that moved the name closes: the capturing
    // listener also hears the popup's own lists scrolling.
    const onScroll = () => {
      const rect = anchorRef.current?.getBoundingClientRect();
      const at = anchorAt.current;
      if (!rect || !at) return;
      if (Math.abs(rect.top - at.top) < 1 && Math.abs(rect.left - at.left) < 1) return;
      closeRef.current();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const target = e.target as Node | null;
      if (!target || overlayRef.current?.contains(target)) return;
      closeRef.current();
    };
    // Caught ahead of the day detail's own Esc, which would close
    // the whole dialog behind the popup.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      e.stopPropagation();
      closeRef.current();
    };
    const onResize = () => placeRef.current();
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [anchorRef]);

  /** Tab stays inside. The browser's own order serves within —
   *  the radios are one stop a group — and only the two ends are
   *  joined: the close button is always the last stop. */
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab") return;
    // The day detail's own Tab loop must not take it.
    e.stopPropagation();
    const last = closeButtonRef.current;
    const first =
      overlayRef.current?.querySelector<HTMLElement>("input:checked:not([disabled])") ?? last;
    const at = document.activeElement;
    if (!e.shiftKey && at === last) {
      e.preventDefault();
      first?.focus();
    } else if (e.shiftKey && (at === first || at === overlayRef.current)) {
      e.preventDefault();
      last?.focus();
    }
  };

  // ---- the change -------------------------------------------------
  const ready = kind === "substitute" ? personId !== null : other !== null;
  const submit = async () => {
    if (busy || recorded || !personId || !ready) return;
    const proposal: DutyChangeProposal = {
      kind,
      assignmentAId: assignmentId,
      assignmentBId: other?.id ?? null,
      toPersonId: kind === "substitute" ? personId : null,
      reason: reason.trim(),
    };
    setBusy(true);
    setError(null);
    // The pressed button goes disabled; keep the focus here.
    overlayRef.current?.focus({ preventScroll: true });
    let proposed = false;
    try {
      const change = await api.proposeDutyChange(proposal);
      proposed = true;
      if (!canWrite) {
        setRecorded({
          text: "交代を申し出ました。編集できる先生が「当番・競合」の履歴から適用すると表に反映されます。",
          failed: false,
        });
        return;
      }
      await api.applyDutyChange({ id: change.id });
      anchorRef.current?.focus({ preventScroll: true });
      onClose();
      onSaved();
    } catch (cause) {
      if (proposed) {
        setRecorded({
          text: "申し出は記録されました。適用できなかったので、「当番・競合」の履歴から適用し直してください。",
          failed: true,
        });
      }
      if (cause instanceof UnauthorizedError) onUnauthorizedError();
      else if (!proposed) {
        setError(
          cause instanceof ForbiddenError
            ? "権限がありません"
            : cause instanceof Error && cause.message
              ? cause.message
              : "操作に失敗しました",
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const person = (s: MasterEntry) => (
    <li key={s.id}>
      <label>
        <input
          type="radio"
          name={`${groupName}-person`}
          checked={personId === s.id}
          disabled={busy}
          onChange={() => {
            setPersonId(s.id);
            setOtherId(null);
          }}
        />
        <span>{s.name}</span>
      </label>
    </li>
  );

  const actionText = (() => {
    if (!personId) return "人を選んでください";
    const name = staffName(bootstrap, personId);
    if (kind === "substitute") return canWrite ? `${name}に代わる` : `${name}への代理を申し出る`;
    if (!other) return "交換する日を選んでください";
    const day = dutyDayText(other.date, other.slot);
    return `${name}の${day}と${canWrite ? "交換する" : "の交換を申し出る"}`;
  })();

  if (!placement) return null;
  return createPortal(
    <div
      ref={overlayRef}
      className={placement.up ? "duty-change-overlay up" : "duty-change-overlay"}
      style={{
        left: placement.x,
        top: placement.y,
        width: placement.width,
        maxHeight: placement.maxHeight,
      }}
      role="dialog"
      aria-labelledby={headingId}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      // React hands a portal's events to the cell it was rendered
      // from; a press here is not a press on the table.
      onClick={(e) => e.stopPropagation()}
    >
      <p id={headingId} className="duty-change-head">
        {dutyDayText(date, duty.slot)}の{duty.dutyName}：{staffName(bootstrap, duty.personId)}
      </p>
      {recorded ? (
        <p
          className={recorded.failed ? "duty-change-error" : "duty-change-note"}
          role={recorded.failed ? "alert" : "status"}
        >
          {recorded.text}
        </p>
      ) : (
        <>
          <div className="duty-change-kinds" role="radiogroup" aria-label="交代の形">
            {(
              [
                ["substitute", "代理（この回だけ）"],
                ["swap", "交換（日を入れ替え）"],
              ] as const
            ).map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name={`${groupName}-kind`}
                  checked={kind === value}
                  disabled={busy}
                  onChange={() => {
                    setKind(value);
                    setOtherId(null);
                    if (value === "swap" && personId && !turnsOf.has(personId)) setPersonId(null);
                  }}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
          <input
            className="duty-change-field"
            aria-label="名前で絞り込む"
            placeholder="名前で絞り込む"
            value={query}
            disabled={busy}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="duty-change-people">
            {loading && <p className="duty-change-note">読み込み中…</p>}
            {!loading && kind === "swap" && assignmentsFailed && (
              <p className="duty-change-note">ほかの日の当番を読み込めませんでした。</p>
            )}
            {!loading && candidatesFailed && (
              <p className="duty-change-note">
                候補を読み込めませんでした。名簿から選んでください。
              </p>
            )}
            {!loading && suggested.length > 0 && (
              <>
                <p className="duty-change-group">候補（その日に不在予定がなく、輪番順が近い順）</p>
                <ul aria-label="候補">{suggested.map(person)}</ul>
              </>
            )}
            {!loading && others.length > 0 && (
              <>
                <p className="duty-change-group">候補以外の名簿</p>
                <ul aria-label="候補以外の名簿">{others.map(person)}</ul>
              </>
            )}
            {!loading &&
              suggested.length + others.length === 0 &&
              !(kind === "swap" && assignmentsFailed) && (
                <p className="duty-change-note">
                  {query.trim() !== ""
                    ? "当てはまる人がいません。"
                    : kind === "swap"
                      ? "前後の期間に、交換できる当番がありません。"
                      : "選べる人がいません。"}
                </p>
              )}
          </div>
          {turns.length > 0 && personId && (
            <>
              <p className="duty-change-group">{staffName(bootstrap, personId)}の当番の日</p>
              <ul ref={turnsRef} className="duty-change-turns" aria-label="交換する日">
                {turns.map((row) => (
                  <li key={row.id} data-from-here={row.date >= date ? "" : undefined}>
                    <label>
                      <input
                        type="radio"
                        name={`${groupName}-turn`}
                        checked={otherId === row.id}
                        disabled={busy}
                        onChange={() => setOtherId(row.id)}
                      />
                      <span>{dutyDayText(row.date, row.slot)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
          <input
            className="duty-change-field"
            aria-label="理由（履歴に残ります）"
            placeholder="理由（履歴に残ります。例：出張のため）"
            value={reason}
            disabled={busy}
            onChange={(e) => setReason(e.target.value)}
          />
          {error && (
            <p className="duty-change-error" role="alert">
              {error}
            </p>
          )}
        </>
      )}
      <div className="duty-change-foot">
        {!recorded && (
          <button
            type="button"
            className="btn btn-primary btn-small"
            disabled={busy || !ready}
            onClick={() => void submit()}
          >
            {actionText}
          </button>
        )}
        <button ref={closeButtonRef} type="button" className="btn btn-small" onClick={close}>
          閉じる
        </button>
      </div>
    </div>,
    document.body,
  );
}
