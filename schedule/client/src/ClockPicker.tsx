import { useRef, useState } from "react";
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
 *  where it lives — ClockPicker opens it under its text field,
 *  and the daily-value cell editor floats it beside the cell in
 *  an overlay (Issue #192). */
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
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null>(null);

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
    <div className="clock-picker">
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
          type="button"
          aria-label={`${label}を時計盤で選ぶ`}
          aria-expanded={open}
          disabled={disabled}
          onClick={() => setOpen((v) => !v)}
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
      {open && <ClockDial value={value} onChange={onChange} onClose={() => setOpen(false)} />}
    </div>
  );
}
