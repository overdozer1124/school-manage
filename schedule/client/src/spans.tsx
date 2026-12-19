import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import {
  ENTRY_TEXT_COLOR_HEX,
  lineSpanKey,
  lineSpanPeriod,
  parseSpanStyle,
  spanAccessibleText,
  spanColor,
  spanFrameChunk,
  spanLaneCount,
  spanPiecesForDates,
  type EntryTextColor,
  type SpanItem,
  type SpanPiece,
  type SpanStyle,
} from "@school-manage/calendar-types";
import type { BootstrapData } from "./types";

/**
 * The screen half of the span drawing (Issue #267): an entry
 * that covers several days stands across its days in the rows
 * tables (month and week) and the transposed table, the way the
 * school chose — 案A the arrow, 案B the frame with the name in
 * vertical writing, 案C the line down the left edge (the
 * default). The rules — the lanes, the pieces, the labels — are
 * the shared model's (calendar-types' spanLayout), the same one
 * the printed document draws from.
 *
 * Each cell draws its own piece: the cell keeps room for its
 * lanes on its left edge (on its top edge in the transposed
 * table, whose days run across), the pieces stand there, and
 * the entry lines move right (down) of them — so a drawing
 * never covers another line however tall the rows grow, and
 * nothing is measured.
 */

/** The drawing a table uses: the school's choice from the
 *  bootstrap, or 案C. */
export function spanStyleOf(bootstrap: BootstrapData): SpanStyle {
  return parseSpanStyle(bootstrap.spanStyle);
}

/** One cell's share of the drawing: its pieces in lane order,
 *  the lanes it keeps room for, and — for 案B — the most
 *  characters a frame stands in it, which sets the cell's least
 *  height so the name fits. */
export interface SpanCellModel {
  style: SpanStyle;
  direction: "down" | "across";
  pieces: SpanPiece[];
  laneCount: number;
  frameChars: number;
}

/** One line of a cell as the plan reads it. */
export interface SpanPlanLine {
  kind: "event" | "absence";
  members: readonly Record<string, unknown>[];
  text: string;
}

/** The key that names a spanning line, or null when the line
 *  covers one day (or its members' periods differ). */
export function spanKeyOfLine(line: SpanPlanLine): string | null {
  return lineSpanPeriod(line.kind, line.members) ? lineSpanKey(line.kind, line.members) : null;
}

/**
 * The cells' share of the drawing over one column (or one row
 * of the transposed table): the lines each of the table's days
 * holds there, in the table's day order, give each day's model.
 */
export function spanCellModels(
  style: SpanStyle,
  direction: "down" | "across",
  dates: readonly string[],
  linesByDay: readonly (readonly SpanPlanLine[])[],
): SpanCellModel[] {
  const items: SpanItem[][] = linesByDay.map((lines) =>
    lines.flatMap((line) => {
      const period = lineSpanPeriod(line.kind, line.members);
      return period ? [{ key: lineSpanKey(line.kind, line.members), period }] : [];
    }),
  );
  const pieces = spanPiecesForDates(dates, items);
  return pieces.map((dayPieces, index) => {
    let frameChars = 0;
    if (style === "frame") {
      for (const line of linesByDay[index] ?? []) {
        const key = spanKeyOfLine(line);
        const piece = key ? dayPieces.find((p) => p.key === key) : undefined;
        if (piece) {
          frameChars = Math.max(
            frameChars,
            Array.from(spanFrameChunk(piece, line.text, direction)).length,
          );
        }
      }
    }
    return {
      style,
      direction,
      pieces: dayPieces,
      laneCount: spanLaneCount(dayPieces),
      frameChars,
    };
  });
}

/** A lane's step: 8px for the line and the arrow, a frame's
 *  width (1.7em) for the frame. */
function laneOffset(style: SpanStyle, lane: number): string {
  return style === "frame" ? `calc(2px + ${lane} * 1.7em)` : `${2 + lane * 8}px`;
}

/** The cell's class and style for its lanes: the room on its
 *  left (top) edge, and 案B's least height (width). Nothing for
 *  a cell without pieces. */
export function spanCellProps(
  model: SpanCellModel | undefined,
  basePadding: string,
): { className: string; style: CSSProperties } | null {
  if (!model || model.laneCount === 0) return null;
  const room =
    model.style === "frame"
      ? `calc(${basePadding} + ${model.laneCount} * 1.7em)`
      : `calc(${basePadding} + ${model.laneCount * 8}px)`;
  const style: CSSProperties =
    model.direction === "down" ? { paddingLeft: room } : { paddingTop: room };
  if (model.frameChars > 0) {
    // A cell's height works as its least height in a table.
    const least = `calc(${model.frameChars} * 0.95em + 12px)`;
    if (model.direction === "down") style.height = least;
    else style.minWidth = least;
  }
  return {
    className: `span-cell span-${model.style} span-${model.direction}`,
    style,
  };
}

/** The classes that say where a piece stands in its period. */
export function spanPieceClassName(piece: SpanPiece): string {
  const last = piece.shownIndex === piece.shownCount - 1;
  return [
    piece.isStart ? "span-head" : "",
    piece.isEnd ? "span-tail" : "",
    piece.shownIndex === 0 && piece.startsBefore ? "span-cut-head" : "",
    last && piece.endsAfter ? "span-cut-tail" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** An entry's own colour as a hex, for its drawing. */
export function entryColorHex(record: Record<string, unknown>): string | null {
  const raw = record["textColor"];
  return typeof raw === "string" && raw in ENTRY_TEXT_COLOR_HEX
    ? ENTRY_TEXT_COLOR_HEX[raw as EntryTextColor]
    : null;
}

/**
 * One cell's piece of a spanning entry: the line, the arrow or
 * the frame. Pressing it opens the same one entry as its name
 * does (論点5) and, for an entry the reader may move, grabs the
 * whole period for a drag (#222). Only the piece that carries
 * the entry's words on no label of its own (案B's first shown
 * day) takes keyboard focus; the others are reached through
 * the label, so tabbing does not stop on every day.
 */
export function SpanSegment({
  model,
  piece,
  text,
  record,
  focusable,
  className,
  onOpen,
  onPointerDown,
}: {
  model: SpanCellModel;
  piece: SpanPiece;
  text: string;
  record: Record<string, unknown>;
  focusable: boolean;
  className?: string;
  onOpen?: (() => void) | undefined;
  onPointerDown?: ((e: ReactPointerEvent<HTMLElement>) => void) | undefined;
}) {
  const color = spanColor(piece.lane, entryColorHex(record));
  const offset = laneOffset(model.style, piece.lane);
  const style: CSSProperties = {
    color,
    ...(model.direction === "down" ? { left: offset } : { top: offset }),
  };
  const chunk = model.style === "frame" ? spanFrameChunk(piece, text, model.direction) : "";
  const classes = [
    "span-seg",
    `span-seg-${model.style}`,
    spanPieceClassName(piece),
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");
  const label = spanAccessibleText(piece, text);
  const inner = chunk ? <span className="span-frame-text">{chunk}</span> : null;
  if (!onOpen) {
    return (
      <span className={classes} style={style} title={label} aria-hidden="true">
        {inner}
      </span>
    );
  }
  return (
    <button
      type="button"
      className={classes}
      style={style}
      title={label}
      aria-label={label}
      tabIndex={focusable ? 0 : -1}
      onPointerDown={onPointerDown}
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
    >
      {inner}
    </button>
  );
}
