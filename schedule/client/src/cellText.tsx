import { Fragment } from "react";

/**
 * Display helpers for the text inside table cells. They only add
 * markup for the stylesheet: the text a cell carries (and so its
 * textContent and accessible name) is exactly the text passed in.
 */

/** A leading time on an entry line: a clock time or range
 *  ("9:00〜 ", "15:30〜17:00 ") or a half day ("午前 ", "午後 "),
 *  as eventTimeText (lib.ts) writes it before the title. A
 *  start-only time ends in the wave dash alone (Issue #191). */
const TIME_PREFIX = /^(\d{1,2}:\d{2}(?:〜\d{1,2}:\d{2}|〜)?|午前|午後) (?=\S)/;

/** An entry line split at its leading time, or null when the
 *  line carries none. The dev document builder (devAdapter.ts)
 *  wraps its printed lines with the same split, so the paper
 *  form and the screen tell times apart the same way. */
export function splitEntryTime(text: string): { time: string; title: string } | null {
  const match = TIME_PREFIX.exec(text);
  if (!match) return null;
  return { time: match[1] as string, title: text.slice(match[0].length) };
}

/**
 * An entry line with its leading time set apart: the time is
 * drawn quieter and in even-width figures, in a column of one
 * fixed width (the stylesheet's .entry-time), and a title that
 * wraps keeps to its own side of the time, so the titles read
 * down the column. A line without a leading time is left as it
 * is.
 */
export function EntryText({ text }: { text: string }) {
  const split = splitEntryTime(text);
  if (!split) return <>{text}</>;
  return (
    <span className="entry-timed">
      <span className="entry-time">{split.time}</span>{" "}
      <span className="entry-title">{split.title}</span>
    </span>
  );
}

/** A part longer than this may still break inside itself, so a
 *  long free text never forces its column wide. */
const SEGMENT_MAX = 20;

/**
 * A cell value made of parts joined by "／" (grouped targets,
 * several values: "1～3年 14:30／4～6年 15:20"). Each short part
 * keeps itself on one line and a narrow column breaks after a
 * "／", never inside a time or a grade; the "／" itself is drawn
 * quieter, so the parts stand apart.
 */
export function SegmentedText({ text }: { text: string }) {
  const parts = text.split("／");
  if (parts.length < 2) return <>{text}</>;
  return (
    <span className="seg-text">
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && <wbr />}
          <span className={part.length <= SEGMENT_MAX ? "seg" : undefined}>
            {part}
            {i < parts.length - 1 && <span className="seg-sep">／</span>}
          </span>
        </Fragment>
      ))}
    </span>
  );
}
