import { entryMarks } from "@school-manage/calendar-types";
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import {
  ENTRY_TEXT_COLOR_HEX,
  lineSpanKey,
  lineSpanPeriod,
  parseSpanStyle,
  spanAccessibleText,
  spanColor,
  spanFrameText,
  spanAnchor,
  spanFrameBounds,
  spanFrameCopies,
  spanLaneCount,
  spanPiecesForDates,
  type EntryTextColor,
  type SpanItem,
  type SpanPiece,
  type SpanStyle,
} from "@school-manage/calendar-types";
import { AttachmentMark, attachmentMarkCount, attachmentMarkRecord } from "./AttachmentMark";
import { BadgeMark, NamedTitle } from "./cellText";
import { badgeDefinitionOf, entryBadgeIdOf } from "./lib";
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
  track: number;
  day: number;
  /** 案B across the transposed table's days: the most
   *  characters a frame stands in any cell of the row. The name
   *  stands upright in its frame there too, so every lane of
   *  the row is as tall as that, and the lanes and the lines
   *  under them move down by it (Issue #267 review). */
  laneChars: number;
}

/** One line of a cell as the plan reads it. */
export interface SpanPlanLine {
  kind: "event" | "absence";
  members: readonly Record<string, unknown>[];
  text: string;
  /** 案B: the room, in characters, the marks standing in the
   *  frame on its first shown day take (spanMarkChars). */
  markChars?: number;
}

/** The badge and the clip and link marks of a spanning line (Issue #267
 *  review): 案B writes no label, so they stand in the frame on
 *  its first shown day, before the name. The record carries the
 *  badge (a gathered line's members share it) and the members
 *  the clip mark, as on the line itself. */
export function spanMarks(
  bootstrap: BootstrapData,
  record: Record<string, unknown>,
  members: readonly Record<string, unknown>[],
): { node: ReactNode; chars: number } {
  const badge = badgeDefinitionOf(bootstrap, entryBadgeIdOf(record));
  const markRecord = attachmentMarkRecord(record, members);
  const attachmentMarks = attachmentMarkCount(markRecord);
  const { cancelled, movement } = entryMarks(record);
  if (!movement && !cancelled && !badge && attachmentMarks === 0) return { node: null, chars: 0 };
  return {
    node: (
      <span className="span-frame-marks">
        {movement && <small>{movement.label}</small>}
        {cancelled && <span className="entry-badge">中止</span>}
        {badge && <BadgeMark badge={badge} />}
        <AttachmentMark record={markRecord} />
      </span>
    ),
    chars:
      (movement?.label.length ?? 0) +
      (cancelled ? 3 : 0) +
      (badge ? Array.from(badge.label).length + 1 : 0) +
      attachmentMarks * 2,
  };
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
  track: number,
): SpanCellModel[] {
  const items: SpanItem[][] = linesByDay.map((lines) =>
    lines.flatMap((line) => {
      const period = lineSpanPeriod(line.kind, line.members);
      return period ? [{ key: lineSpanKey(line.kind, line.members), period }] : [];
    }),
  );
  const pieces = spanPiecesForDates(dates, items);
  const models = pieces.map((dayPieces, index) => {
    let frameChars = 0;
    if (style === "frame") {
      for (const line of linesByDay[index] ?? []) {
        const key = spanKeyOfLine(line);
        const piece = key ? dayPieces.find((p) => p.key === key) : undefined;
        if (piece) {
          frameChars = Math.max(
            frameChars,
            Math.ceil(
              (Array.from(spanFrameText(piece, line.text, direction)).length +
                (line.markChars ?? 0)) /
                (direction === "down" ? piece.shownCount : 1),
            ),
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
      track,
      day: index,
      laneChars: 0,
    };
  });
  if (style === "frame" && direction === "across") {
    const laneChars = Math.max(1, ...models.map((m) => m.frameChars));
    for (const model of models) model.laneChars = laneChars;
  }
  return models;
}

/** One lane's breadth: 8px for the line and the arrow, a
 *  frame's width (1.7em) for the frame — or, for a frame
 *  across the transposed table's days, the height of the row's
 *  longest upright name. */
function laneSize(model: SpanCellModel): string {
  if (model.style !== "frame") return "8px";
  if (model.direction === "across") return `(${model.laneChars} * 0.95em + 12px)`;
  return "1.7em";
}

/** A lane's step from the cell's edge. */
function laneOffset(model: SpanCellModel, lane: number): string {
  if (model.style !== "frame") return `${2 + lane * 8}px`;
  return `calc(2px + ${lane} * ${laneSize(model)})`;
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
      ? `calc(${basePadding} + ${model.laneCount} * ${laneSize(model)})`
      : `calc(${basePadding} + ${model.laneCount * 8}px)`;
  const style: CSSProperties =
    model.direction === "down" ? { paddingLeft: room } : { paddingTop: room };
  if (model.style === "frame")
    Object.assign(style, { anchorName: spanAnchor(model.track, model.day) });
  if (model.style === "arrow") Object.assign(style, { "--gutter": room });
  if (model.frameChars > 0 && model.direction === "down") {
    // A cell's height works as its least height in a table.
    style.height = `calc(${model.frameChars} * 0.95em + 12px)`;
  }
  return {
    className: `span-cell span-${model.style} span-${model.direction}`,
    style,
  };
}

/** The rows table's font size (theme.css .rows-table), which
 *  sets 案B's lane width (1.7em). */
const TABLE_FONT_PX = 14;

/** The room a column's cells keep on their left edge for the
 *  drawing, in pixels, at the most lanes any of its days holds
 *  (Issue #267): 8px a lane for the line and the arrow, a
 *  frame's width a lane for the frame. The fixed layout adds
 *  it to the column's floor (columnWidth's roomOf), so the
 *  lines beside the lanes keep the width their floor promises
 *  however many entries overlap. */
export function spanColumnRoom(models: readonly (SpanCellModel | undefined)[]): number {
  let lanes = 0;
  let style: SpanStyle = "line";
  for (const model of models) {
    if (model && model.laneCount > lanes) {
      lanes = model.laneCount;
      style = model.style;
    }
  }
  if (lanes === 0) return 0;
  return style === "frame" ? Math.ceil(lanes * 1.7 * TABLE_FONT_PX) : lanes * 8;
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
  marks,
  onOpen,
  onPointerDown,
}: {
  model: SpanCellModel;
  piece: SpanPiece;
  text: string;
  record: Record<string, unknown>;
  focusable: boolean;
  className?: string;
  /** 案B: the line's badge and clip mark (spanMarks), standing
   *  in the frame on its first shown day. */
  marks?: ReactNode;
  onOpen?: (() => void) | undefined;
  onPointerDown?: ((e: ReactPointerEvent<HTMLElement>) => void) | undefined;
}) {
  const color = spanColor(piece.lane, entryColorHex(record));
  const offset = laneOffset(model, piece.lane);
  const style: CSSProperties = {
    color,
    ...(model.direction === "down" ? { left: offset } : { top: offset }),
  };
  if (model.style === "frame" && model.direction === "across") {
    // The frame stands as tall as its lane, less a 2px gap.
    style.height = `calc(${laneSize(model)} - 2px)`;
  }
  if (model.style === "frame") {
    if (piece.shownIndex !== 0) return null;
    Object.assign(
      style,
      spanFrameBounds(piece, model.track, model.day, model.direction === "across"),
    );
    if (model.direction === "across")
      style.top = `calc(anchor(${spanAnchor(model.track, model.day)} top) + ${offset})`;
  }
  if (model.style === "arrow" && piece.shownIndex === 0) {
    if (model.direction === "down") style.top = `anchor(--arrow-${piece.lane} bottom, 6px)`;
    else style.left = `calc(anchor(--arrow-${piece.lane} left, 0px) + 6px)`;
  }
  const chunk = model.style === "frame" ? spanFrameText(piece, text, model.direction) : "";
  const classes = [
    "span-seg",
    `span-seg-${model.style}`,
    model.style === "frame"
      ? `${piece.startsBefore ? "span-cut-head" : "span-head"} ${piece.endsAfter ? "span-cut-tail" : "span-tail"}`
      : spanPieceClassName(piece),
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");
  const label = spanAccessibleText(piece, text);
  const inner = chunk ? (
    <span className="span-frame-flow">
      {spanFrameCopies(piece).map((i) => (
        <span key={i} className="span-frame-text" aria-hidden={i > 0}>
          {i === 0 ? marks : null}
          {/* The frame's name gets its 【名前】 frame too (Issue
              #317) when its chunk carries the whole mark. */}
          {record["cancelled"] === true ? (
            <s>
              <NamedTitle text={i ? text : chunk} />
            </s>
          ) : (
            <NamedTitle text={i ? text : chunk} />
          )}
        </span>
      ))}
    </span>
  ) : null;
  if (!onOpen) {
    return (
      // The marks can be pressed (Issue #362), so a frame that
      // carries them is not hidden from assistive technology.
      <span className={classes} style={style} title={label} aria-hidden={marks ? undefined : true}>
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
