import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { isCommitEnter } from "./cells";

/**
 * The analog clock picker (DESIGN schedule 6.3), ported from the
 * prototype's client/src/ClockPicker.tsx for this implementation's
 * plain-CSS theme: an Android-style dial — pick the hour, then the
 * minute in 5-minute steps — with direct text entry always beside
 * it (6.4). The detail modal's issue reuses this same component;
 * the quick-entry popover's time step is its first home (Issue
 * #36).
 *
 * The hour dial is a 24-hour double ring (Issue #192): the outer
 * ring is 0–11 and the inner ring 12–23, so AM and PM need no
 * separate buttons — one press on the inner ring picks an
 * afternoon hour directly. The dial itself is ClockDial below, so
 * the cell editors can float the same dial beside a cell.
 *
 * The value is "HH:MM" or "" (no time). Picking on the dial and
 * committing the text both go through onChange; the text input
 * also reports a plain Enter through onEnter, passing the value
 * the commit just settled, so a surrounding step flow saves that
 * value itself and never the state the commit has only just
 * queued — an Enter that only confirms an IME conversion never
 * counts (PR #75's rule).
 */

/** The dial box alone: the current value, the ring of hour or
 *  minute buttons, and the hour/minute switch. Stateless about
 *  where it lives — ClockPicker floats it under its 時計盤
 *  button (Issue #333), and the daily-value cell editor floats
 *  it beside the cell (Issue #192), both in a fixed overlay. */
export function ClockDial({
  value,
  onChange,
  onClose,
}: {
  value: string;
  onChange: (v: string) => void;
  onClose?: () => void;
}) {
  const [mode, setMode] = useState<"hour" | "minute">("hour");
  const faceRef = useRef<HTMLDivElement | null>(null);

  const [hhStr = "", mmStr = ""] = value.split(":");
  const hh = hhStr === "" ? null : Number(hhStr);
  const mm = mmStr === "" ? 0 : Number(mmStr);

  const setHour = (h: number) => {
    onChange(`${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`);
    setMode("minute");
    // The pressed hour button unmounts as the dial switches to
    // minutes, which would drop the focus to the page body and
    // leave Esc with nowhere to land (PR #193 review). Keep the
    // focus inside the dial, on its face.
    faceRef.current?.focus({ preventScroll: true });
  };
  const setMinute = (m: number) => {
    const h = hh ?? 0;
    onChange(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
  };

  /** The center of the button for a clock slot (0 at the top,
   *  advancing clockwise) on a ring of the given radius, in the
   *  240px dial's coordinates. */
  const position = (slot: number, r: number) => {
    const angle = (slot / 12) * Math.PI * 2 - Math.PI / 2;
    return { x: 120 + r * Math.cos(angle), y: 120 + r * Math.sin(angle) };
  };

  return (
    <div className="clock-dial-box">
      <div className="clock-dial-head">
        <span className="clock-dial-value">{value === "" ? "--:--" : value}</span>
      </div>
      <div
        className="clock-dial"
        role="group"
        aria-label={mode === "hour" ? "時を選ぶ" : "分を選ぶ"}
        ref={faceRef}
        tabIndex={-1}
      >
        <div className="clock-dial-face" />
        {mode === "hour" ? (
          <>
            {Array.from({ length: 12 }, (_, i) => {
              const p = position(i, 88);
              const selected = hh === i;
              return (
                <button
                  key={i}
                  type="button"
                  aria-label={`${i}時`}
                  aria-pressed={selected}
                  className={selected ? "clock-num selected" : "clock-num"}
                  style={{ left: p.x, top: p.y }}
                  onClick={() => setHour(i)}
                >
                  {String(i).padStart(2, "0")}
                </button>
              );
            })}
            {Array.from({ length: 12 }, (_, i) => {
              const h = i + 12;
              const p = position(i, 54);
              const selected = hh === h;
              return (
                <button
                  key={h}
                  type="button"
                  aria-label={`${h}時`}
                  aria-pressed={selected}
                  className={selected ? "clock-num inner selected" : "clock-num inner"}
                  style={{ left: p.x, top: p.y }}
                  onClick={() => setHour(h)}
                >
                  {String(h).padStart(2, "0")}
                </button>
              );
            })}
          </>
        ) : (
          Array.from({ length: 12 }, (_, i) => {
            const m = i * 5;
            const p = position(i, 88);
            const selected = mm === m;
            return (
              <button
                key={m}
                type="button"
                aria-label={`${m}分`}
                aria-pressed={selected}
                className={selected ? "clock-num selected" : "clock-num"}
                style={{ left: p.x, top: p.y }}
                onClick={() => setMinute(m)}
              >
                {String(m).padStart(2, "0")}
              </button>
            );
          })
        )}
      </div>
      <div className="clock-dial-foot">
        <button
          type="button"
          className={mode === "hour" ? "selected" : undefined}
          onClick={() => setMode("hour")}
        >
          時
        </button>
        <button
          type="button"
          className={mode === "minute" ? "selected" : undefined}
          onClick={() => setMode("minute")}
        >
          分（5分刻み）
        </button>
        {onClose && (
          <button type="button" className="clock-dial-close" onClick={onClose}>
            閉じる
          </button>
        )}
      </div>
    </div>
  );
}

export function ClockPicker({
  label,
  value,
  onChange,
  onEnter,
  autoFocus,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  onEnter?: (value: string) => void;
  autoFocus?: boolean;
  disabled?: boolean;
}) {
  // The dial floats over the page (Issue #333), so opening it
  // never grows the row or the box the picker sits in. Its
  // position is fixed when it opens, measured from the 時計盤
  // button exactly as the daily-value cell editor places its own
  // dial (cells.tsx, Issue #192).
  const [dial, setDial] = useState<{ x: number; y: number } | null>(null);
  const [text, setText] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);

  /** Closes the dial and hands focus back to the 時計盤 button
   *  (PR #193's rule): the dial's buttons hold focus while it is
   *  open, so without this the focus falls to the page body when
   *  the dial goes away and Esc and Tab stop reaching the form. */
  const closeDialRef = useRef(() => {});
  const closeDial = () => {
    setDial(null);
    buttonRef.current?.focus({ preventScroll: true });
  };
  closeDialRef.current = closeDial;

  const toggleDial = () => {
    if (dial) {
      closeDial();
      return;
    }
    const button = buttonRef.current;
    if (!button) return;
    const rect = button.getBoundingClientRect();
    const width = 268;
    const height = 348;
    const x = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const y =
      rect.bottom + 6 + height <= window.innerHeight
        ? rect.bottom + 6
        : Math.max(8, rect.top - height - 6);
    setDial({ x, y });
  };

  // While the dial is open: a scroll anywhere would leave the
  // fixed dial behind, detached from its button, so it closes
  // instead (as the cell editor's dial does); and a primary press
  // outside both the dial and this picker's own field closes it.
  // A press on the picker itself is left alone, so the 時計盤
  // button's own click still toggles the dial. The focus moving
  // outside them closes it too (Issue #351): the keyboard could
  // otherwise open another picker's dial over this one. A moved
  // focus has its own place, so it is not called back.
  const isOpen = dial !== null;
  useEffect(() => {
    if (!isOpen) return;
    const onScroll = () => closeDialRef.current();
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const target = e.target as Node | null;
      if (!target) return;
      if (overlayRef.current?.contains(target)) return;
      if (rootRef.current?.contains(target)) return;
      closeDialRef.current();
    };
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as Node | null;
      if (overlayRef.current?.contains(target)) return;
      if (rootRef.current?.contains(target)) return;
      setDial(null);
    };
    window.addEventListener("scroll", onScroll, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn, true);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
    };
  }, [isOpen]);

  /** Keys inside the floating dial: Esc closes the dial alone —
   *  never the dialog or cell editor around the picker — and Tab
   *  cycles within the dial. The dial stands outside any dialog's
   *  own box (it is portaled to the page), so a surrounding focus
   *  trap would otherwise pull Tab straight out of it. */
  const onOverlayKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeDial();
      return;
    }
    if (e.key !== "Tab") return;
    const items = Array.from(
      e.currentTarget.querySelectorAll<HTMLElement>("button:not([disabled])"),
    );
    if (items.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    const current = document.activeElement;
    const index = current instanceof HTMLElement ? items.indexOf(current) : -1;
    const next =
      index === -1
        ? e.shiftKey
          ? items[items.length - 1]
          : items[0]
        : items[(index + (e.shiftKey ? -1 : 1) + items.length) % items.length];
    next?.focus();
  };

  /** Tab from the 時計盤 button steps into the open dial, where
   *  the dial would have come next had it stood in the page. */
  const onButtonKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!dial || e.key !== "Tab" || e.shiftKey) return;
    const first = overlayRef.current?.querySelector<HTMLElement>("button:not([disabled])");
    if (!first) return;
    e.preventDefault();
    e.stopPropagation();
    first.focus();
  };

  /** Settles the typed text: a HH:MM entry (or an empty one)
   *  goes through onChange in normalized form; anything else is
   *  discarded and the settled value is the one already held.
   *  Returns the settled value, so an Enter can hand it on. */
  const commitText = (raw: string): string => {
    const m = raw.trim().match(/^(\d{1,2})[:：](\d{1,2})$/);
    let next = value;
    if (m) {
      const h = Math.min(23, Number(m[1]));
      const min = Math.min(59, Number(m[2]));
      next = `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
      onChange(next);
    } else if (raw.trim() === "") {
      next = "";
      onChange(next);
    }
    setText(null);
    return next;
  };

  return (
    <div className="clock-picker" ref={rootRef}>
      <span className="clock-picker-label">{label}</span>
      <div className="clock-picker-row">
        <input
          aria-label={`${label}（直接入力）`}
          className="clock-picker-input"
          placeholder="13:30"
          value={text ?? value}
          autoFocus={autoFocus}
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          onBlur={(e) => commitText(e.target.value)}
          onKeyDown={(e) => {
            if (isCommitEnter(e)) {
              // The commit runs whether or not a surrounding flow
              // takes the value on: an optional-chain call would
              // skip evaluating its argument — and the commit with
              // it — for a consumer without onEnter (the detail
              // modal, Issue #37).
              const committed = commitText((e.target as HTMLInputElement).value);
              onEnter?.(committed);
            }
          }}
        />
        <button
          ref={buttonRef}
          type="button"
          aria-label={`${label}を時計盤で選ぶ`}
          aria-expanded={isOpen}
          disabled={disabled}
          onClick={toggleDial}
          onKeyDown={onButtonKeyDown}
        >
          時計盤
        </button>
        {value !== "" && (
          <button
            type="button"
            aria-label={`${label}をクリア`}
            className="clock-picker-clear"
            disabled={disabled}
            onClick={() => onChange("")}
          >
            クリア
          </button>
        )}
      </div>
      {dial &&
        createPortal(
          <div
            ref={overlayRef}
            className="clock-picker-overlay"
            style={{ left: dial.x, top: dial.y }}
            onKeyDown={onOverlayKeyDown}
          >
            <ClockDial value={value} onChange={onChange} onClose={closeDial} />
          </div>,
          document.body,
        )}
    </div>
  );
}
