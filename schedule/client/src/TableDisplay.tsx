import { useEffect, useRef, useState, type CSSProperties } from "react";
import { readLocal, writeLocal } from "./local";
import { zoomSupported } from "./zoom";

// 職員用 App 専用。PublicApp ではこのキーを読み書きしない。
const key = "schedule.tableDisplay.v1";
const labels = {
  zoom: "表示倍率",
  heading: "列の見出し",
  date: "日付と曜日",
  body: "本文",
  kind: "日の種類",
  lines: "罫線の濃さ",
};
type Field = keyof typeof labels;
const fields = Object.keys(labels) as Field[];
export const defaults = { zoom: 100, heading: 100, date: 100, body: 100, kind: 100, lines: 50 };
const bounds = (field: Field): [number, number] =>
  field === "lines" ? [0, 100] : field === "zoom" ? [80, 120] : [75, 150];
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function restore() {
  const result = { ...defaults };
  try {
    const saved = JSON.parse(readLocal(key) ?? "null") as Partial<typeof defaults> | null;
    for (const field of fields) {
      const value = saved?.[field];
      if (typeof value === "number" && Number.isFinite(value))
        result[field] = clamp(value, ...bounds(field));
    }
  } catch {
    /* Ignore a damaged preference. */
  }
  return result;
}

// Interpolate each RGB channel either side of the Issue #274 midpoint.
function line(level: number, light: string, normal: string, dark: string) {
  const end = level < 50 ? light : dark;
  const t = Math.abs(level - 50) / 50;
  return (
    "#" +
    [1, 3, 5]
      .map((i) => {
        const channel = (hex: string) => parseInt(hex.slice(i, i + 2), 16);
        return Math.round(channel(normal) * (1 - t) + channel(end) * t)
          .toString(16)
          .padStart(2, "0");
      })
      .join("")
  );
}

export function tableStyle(width: number, prefs: typeof defaults) {
  const scale = clamp(width / 1440, 0.9, 1.25);
  const size = (base: number, percent: number, min: number, max: number) =>
    Math.round(clamp(base * scale * percent, min * 100, max * 100)) / 100 + "px";
  const date = size(18, prefs.date, 14, 30);
  return {
    // The content column's CSS zoom (Issue #364; theme.css).
    "--table-zoom": String(prefs.zoom / 100),
    "--table-day-width": Math.max(62, Math.ceil((parseFloat(date) * 62) / 18)) + "px",
    "--table-compact": size(11, prefs.body, 10, 18),
    "--table-heading": size(18, prefs.heading, 14, 30),
    "--table-heading-small": size(14, prefs.heading, 12, 23),
    "--table-date": date,
    "--table-body": size(14, prefs.body, 12, 23),
    "--table-kind": size(10, prefs.kind, 9, 17),
    "--table-border": line(prefs.lines, "#c3cdda", "#aab6c6", "#919fb2"),
    "--table-line": line(prefs.lines, "#d2dae6", "#bcc7d6", "#a6b4c6"),
    "--table-line-soft": line(prefs.lines, "#e3e8f0", "#cdd6e2", "#b7c4d4"),
  };
}

/** The personal column widths (Issue #320), cleared from this
 *  panel: whether any are kept on the device, and the clearing. */
export interface PersonalColumnWidthReset {
  hasPersonalColumnWidths: boolean;
  resetPersonalColumnWidths: () => void;
}

export function useTableDisplay(columnWidths?: PersonalColumnWidthReset) {
  const [prefs, setPrefs] = useState(restore);
  const [width, setWidth] = useState(() => window.innerWidth);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const resize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  useEffect(() => {
    if (open) closeButton.current?.focus();
  }, [open]);
  function save(next: typeof defaults) {
    setPrefs(next);
    writeLocal(key, JSON.stringify(next));
  }
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  // A browser that cannot place the popups over a zoomed table
  // stays at 100% and is not offered the slider (zoom.ts).
  const canZoom = zoomSupported();
  const style = tableStyle(width, canZoom ? prefs : { ...prefs, zoom: defaults.zoom });
  return {
    style: style as CSSProperties,
    button: (rail: boolean) => (
      <button
        ref={trigger}
        type="button"
        className={
          rail
            ? "btn rail-btn table-display-toggle"
            : "btn btn-quiet sidebar-tool table-display-toggle"
        }
        aria-label="表の表示調整"
        title="表の表示調整"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span aria-hidden="true">Aa</span>
        {!rail && "表の表示調整"}
      </button>
    ),
    panel: open && (
      <section
        className="table-display"
        aria-label="表の表示調整"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            close();
          }
        }}
      >
        <div>
          <strong>表の表示調整</strong>
          <button ref={closeButton} className="btn btn-small" type="button" onClick={close}>
            閉じる
          </button>
        </div>
        <p>
          {canZoom && "表示倍率は、表とそのまわりをまとめて拡大・縮小します。"}
          画面幅に合わせた文字サイズを、この端末で調整できます。
        </p>
        {fields.map((field) => {
          if (field === "zoom" && !canZoom) return null;
          const [min, max] = bounds(field);
          return (
            <label key={field}>
              <span>
                {labels[field]}
                <b>{prefs[field]}%</b>
              </span>
              <input
                type="range"
                aria-label={labels[field]}
                min={min}
                max={max}
                step={5}
                value={prefs[field]}
                onChange={(e) => save({ ...prefs, [field]: e.currentTarget.valueAsNumber })}
              />
            </label>
          );
        })}
        <button className="btn" type="button" onClick={() => save(defaults)}>
          初期値に戻す
        </button>
        {columnWidths && (
          <>
            <p>この端末で変えた列の幅（日付の列を含む）を消して、学校で共有の幅に戻します。</p>
            <button
              className="btn"
              type="button"
              disabled={!columnWidths.hasPersonalColumnWidths}
              onClick={columnWidths.resetPersonalColumnWidths}
            >
              列幅を初期値に戻す
            </button>
          </>
        )}
      </section>
    ),
  };
}
