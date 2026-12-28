import {
  isFramedNameMark,
  nameMarkChars,
  parseNameMarkStyle,
  splitLeadingName,
  staffNameKeys,
  type EntryMarks,
  type NameMarkStyle,
} from "@school-manage/calendar-types";
import { createContext, Fragment, useContext, useMemo, type ReactNode } from "react";
import { entryStyleClassName, type DailyCellPart } from "./lib";
import type { BadgeDefinitionData, BootstrapData } from "./types";

/**
 * The school's frame for a title's leading 【名前】 (Issue #317)
 * with the roster it matches against, for every title the
 * tables, the calendar, the week timeline and the day detail
 * draw. Null — outside a provider, or under NameMarkOff —
 * draws every title as written.
 */
export interface NameMarkSetting {
  style: NameMarkStyle;
  names: ReadonlySet<string>;
}

const NameMarkContext = createContext<NameMarkSetting | null>(null);

/** Gives the titles below it the school's name frame and the
 *  staff roster, both read from the bootstrap. The roster's
 *  names are made comparable once, not per title. */
export function NameMarkProvider({
  bootstrap,
  children,
}: {
  bootstrap: Pick<BootstrapData, "nameMarkStyle" | "masters">;
  children: ReactNode;
}) {
  const style = parseNameMarkStyle(bootstrap.nameMarkStyle);
  const staff = bootstrap.masters.staff;
  const value = useMemo(() => ({ style, names: staffNameKeys(staff) }), [style, staff]);
  return <NameMarkContext.Provider value={value}>{children}</NameMarkContext.Provider>;
}

/** Turns the frame off below it: a daily value's text is not an
 *  entry's title, so a 【…】 in it stays as written. */
export function NameMarkOff({ children }: { children: ReactNode }) {
  return <NameMarkContext.Provider value={null}>{children}</NameMarkContext.Provider>;
}

/** The leading name in its frame (Issue #317): a framed style's
 *  box (.name-mark-box / -rounded / -ellipse, the badge's frame
 *  in the entry's colour) or a character style's characters
 *  around the name (【】 / （） / ［］). */
export function NameMark({ style, name }: { style: NameMarkStyle; name: string }) {
  const { open, close } = isFramedNameMark(style) ? { open: "", close: "" } : nameMarkChars(style);
  return (
    <span className={`name-mark name-mark-${style}`}>
      {open}
      {name}
      {close}
    </span>
  );
}

/**
 * A title with its leading 【名前】 drawn in the school's frame
 * when the bracketed word is a roster name (Issue #317) — only
 * the drawing changes; the title itself, as stored and as the
 * edit screens show it, keeps its brackets. Any other title is
 * the text as it is.
 */
export function NamedTitle({ text }: { text: string }) {
  const setting = useContext(NameMarkContext);
  const split = setting ? splitLeadingName(text, setting.names) : null;
  if (!setting || !split) return <>{text}</>;
  return (
    <>
      <NameMark style={setting.style} name={split.name} />
      {split.rest}
    </>
  );
}

/** A line drawn without the time column: its leading time, if
 *  any, stays plain text and the title after it gets its name
 *  frame. */
function NamedLine({ text }: { text: string }) {
  const match = TIME_PREFIX.exec(text);
  if (!match) return <NamedTitle text={text} />;
  return (
    <>
      {match[0]}
      <NamedTitle text={text.slice(match[0].length)} />
    </>
  );
}

/**
 * One entry's badge (Issue #251): the school's registered word
 * in a rounded frame of its own colour, standing before the
 * title it marks. The frame and the word are the badge's whole
 * drawing — in black-and-white print the frame still reads, as
 * the Issue's 論点2 asks. No badge, no mark.
 */
export function BadgeMark({ badge }: { badge: BadgeDefinitionData | null | undefined }) {
  if (!badge) return null;
  return <span className={`entry-badge entry-badge-${badge.color}`}>{badge.label}</span>;
}

export function EntryTitle({
  text,
  cancelled,
  movement,
}: {
  text: string;
  movement?: EntryMarks["movement"];
  cancelled?: boolean | undefined;
}) {
  return movement?.origin ? (
    <>
      <s>
        <NamedTitle text={text} />
      </s>{" "}
      <small>{movement.label}</small>
    </>
  ) : (
    <>
      {cancelled ? (
        <>
          <span className="entry-badge">中止</span>{" "}
          <s>
            <NamedTitle text={text} />
          </s>
        </>
      ) : (
        <NamedTitle text={text} />
      )}
      {movement && <small> {movement.label}</small>}
    </>
  );
}

/**
 * Display helpers for the text inside table cells. They only add
 * markup for the stylesheet: the text a cell carries (and so its
 * textContent and accessible name) is exactly the text passed in.
 */

/** A leading time on an entry line: a clock time or range
 *  ("9:00〜 ", "15:30〜17:00 ") or a half day ("午前 ", "午後 "),
 *  as eventTimeText (lib.ts) writes it before the title. A
 *  start-only time ends in the wave dash alone (Issue #191).
 *  An absence's span of periods ("2〜4限 ", "3限 "), as
 *  absenceTimeText writes it, stands in the time column too
 *  (Issue #225). */
const TIME_PREFIX = /^(\d{1,2}:\d{2}(?:〜\d{1,2}:\d{2}|〜)?|午前|午後|\d+〜\d+限|\d+限) (?=\S)/;

/** A range's time split at the wave dash: the start carries
 *  the dash, the end stands alone, so the stylesheet can stack
 *  the end under the start in a narrow cell (Issue #212). */
const TIME_RANGE_PARTS = /^(\d{1,2}:\d{2}〜)(\d{1,2}:\d{2})$/;

/** An entry line split at its leading time, or null when the
 *  line carries none. The dev document builder (devAdapter.ts)
 *  wraps its printed lines with the same split, so the paper
 *  form and the screen tell times apart the same way. A range's
 *  time also comes apart into its start and end boxes
 *  (timeStart / timeEnd); a start-only time and a half day have
 *  no end box. The boxes join with no characters between them,
 *  so the line's text is the time as it was. */
export function splitEntryTime(text: string): {
  time: string;
  title: string;
  timeStart: string;
  timeEnd: string | null;
} | null {
  const match = TIME_PREFIX.exec(text);
  if (!match) return null;
  const time = match[1] as string;
  const range = TIME_RANGE_PARTS.exec(time);
  return {
    time,
    title: text.slice(match[0].length),
    timeStart: range ? (range[1] as string) : time,
    timeEnd: range ? (range[2] as string) : null,
  };
}

/** A line's leading time in its column, a range in two boxes. */
function EntryTime({ split }: { split: NonNullable<ReturnType<typeof splitEntryTime>> }) {
  return (
    <span className="entry-time">
      <span className="entry-time-start">{split.timeStart}</span>
      {split.timeEnd !== null && <span className="entry-time-end">{split.timeEnd}</span>}
    </span>
  );
}

/**
 * The leaves of one time and classification in one line (Issue
 * #387): 「12:55〜16:40 小山・江守 年休⑤」. The time and the
 * classification are written once, in their usual places; each name
 * is the caller's own node, so it keeps its frame and its press.
 */
export function GatheredLeaveText({
  time,
  label,
  bracketed,
  names,
}: {
  time: string;
  label: string;
  bracketed: boolean;
  names: ReactNode[];
}) {
  const line = (
    <>
      {names.map((name, i) => (
        <Fragment key={i}>
          {i > 0 && "・"}
          {name}
        </Fragment>
      ))}
      {label !== "" && (
        <>
          {!bracketed && " "}
          <span className="leave-label">{bracketed ? `（${label}）` : label}</span>
        </>
      )}
    </>
  );
  // The same split as a single line's, on the time alone.
  const split = splitEntryTime(`${time}＿`);
  if (!split)
    return (
      <>
        {time}
        {line}
      </>
    );
  return (
    <span className="entry-timed">
      <EntryTime split={split} /> <span className="entry-title">{line}</span>
    </span>
  );
}

/**
 * An entry line with its leading time set apart: the time is
 * drawn quieter and in even-width figures, in a column of one
 * fixed width (the stylesheet's .entry-time), and a title that
 * wraps keeps to its own side of the time, so the titles read
 * down the column. A range's time stands in two boxes — the
 * start and the end — so a narrow cell can stack the end under
 * the start and narrow the column (Issue #212); the title
 * never drops under the time. A line without a leading time
 * is left as it is.
 */
export function EntryText({
  movement,
  cancelled,
  text,
  badge,
}: {
  text: string;
  movement?: EntryMarks["movement"];
  cancelled?: boolean | undefined;
  /** The entry's badge (Issue #251): it stands before the
   *  title — after the time, when the line carries one — so
   *  the time column's alignment is untouched. */
  badge?: BadgeDefinitionData | null;
}) {
  const split = splitEntryTime(text);
  if (!split)
    return (
      <>
        {badge ? (
          <>
            <BadgeMark badge={badge} />{" "}
          </>
        ) : null}
        <EntryTitle text={text} movement={movement} cancelled={cancelled} />
      </>
    );
  return (
    <span className="entry-timed">
      <EntryTime split={split} />{" "}
      {badge ? (
        <>
          <BadgeMark badge={badge} />{" "}
        </>
      ) : null}
      <span className="entry-title">
        <EntryTitle text={split.title} movement={movement} cancelled={cancelled} />
      </span>
    </span>
  );
}

/**
 * A line of plain text with a badge, for the surfaces that draw
 * their lines without the time column (the calendar grid's
 * entries and bars, the week timeline): the badge still stands
 * after a leading time and before the title, the text itself
 * untouched around it.
 */
export function BadgedText({
  text,
  badge,
  movement,
  cancelled,
}: {
  movement?: EntryMarks["movement"];
  cancelled?: boolean;
  text: string;
  badge?: BadgeDefinitionData | null;
}) {
  if (!badge && !cancelled && !movement) return <NamedLine text={text} />;
  const split = splitEntryTime(text);
  if (!split)
    return (
      <EntryText text={text} badge={badge ?? null} movement={movement} cancelled={cancelled} />
    );
  return (
    <>
      {split.time}{" "}
      {badge && (
        <>
          <BadgeMark badge={badge} />{" "}
        </>
      )}
      <EntryTitle text={split.title} movement={movement} cancelled={cancelled} />
    </>
  );
}

/** A part longer than this may still break inside itself, so a
 *  long free text never forces its column wide. It carries the
 *  seg-long class instead: no one-line stand of its own, but a
 *  rows table (theme.css) treats it as it treats a short part
 *  in a fixed layout — whole while it fits the column, breaking
 *  inside only when it is wider (Issue #240). A line of the
 *  one-per-line drawing over the limit carries seg-line-long
 *  the same way. */
const SEGMENT_MAX = 20;

/**
 * A cell value made of parts joined by "／" (grouped targets,
 * several values: "1～3年 14:30／4～6年 15:20"). Each short part
 * keeps itself on one line and a narrow column breaks after a
 * "／", never inside a time or a grade; the "／" itself is drawn
 * quieter, so the parts stand apart.
 *
 * A value whose parts stand one per line instead (a column
 * with lineBreakParts, Issue #240) arrives joined by newlines
 * and is called with lineBreak: each part becomes a line of
 * its own, with no "／" between them, and a short line keeps
 * the one-line stand of a joined part — an automatic column
 * grows to the line's width instead of shrinking until the
 * line breaks inside itself, at the space between a grade
 * and its time. The newline itself stays in the markup
 * between the lines, so the cell's text is the text as it
 * came.
 *
 * The split follows the column's setting, not the text: a
 * value that carries a newline of its own (a note written
 * over two lines, say) in a joined column keeps the joined
 * drawing, the newline standing inside its part.
 */
export function SegmentedText({ text, lineBreak = false }: { text: string; lineBreak?: boolean }) {
  if (lineBreak) {
    const lines = text.split("\n");
    return (
      <span className="seg-lines">
        {lines.map((line, i) => (
          <Fragment key={i}>
            {i > 0 && "\n"}
            <span className={line.length <= SEGMENT_MAX ? "seg-line" : "seg-line-long"}>
              {line}
            </span>
          </Fragment>
        ))}
      </span>
    );
  }
  const parts = text.split("／");
  if (parts.length < 2) return <>{text}</>;
  return (
    <span className="seg-text">
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && <wbr />}
          <span className={part.length <= SEGMENT_MAX ? "seg" : "seg-long"}>
            {part}
            {i < parts.length - 1 && <span className="seg-sep">／</span>}
          </span>
        </Fragment>
      ))}
    </span>
  );
}

/**
 * A cell value standing in vertical writing (Issue #241): its
 * parts stand as upright strips side by side, so a column only
 * a character or two wide still reads — the spreadsheet's way
 * with a duty holder's name. The parts carry no separator
 * between them: standing apart in their own strips is the
 * separation (the vertical form of the "／" parts, Issue #241
 * 論点4 — a duty's morning and afternoon holders likewise
 * stand as two strips, without their slot labels).
 *
 * Tight (a duty's holders in a column too narrow for their
 * full-size stand, columnWidth's dutyStandsTight): the strips
 * draw smaller and never wrap, so the two holders keep their
 * places side by side down to the 24px floor.
 */
export function VerticalParts({ parts, tight }: { parts: ReactNode[]; tight?: boolean }) {
  return (
    <span className={tight ? "cell-vertical cell-vertical-tight" : "cell-vertical"}>
      {parts.map((part, i) => (
        <span key={i} className="v-strip">
          {part}
        </span>
      ))}
    </span>
  );
}

/** A part-joined value in vertical writing: one strip a part.
 *  The parts arrive joined the way the column's settings had
 *  them joined — by "／", or by newlines in a line-break
 *  column (Issue #240) — and are split at the join they came
 *  with, so a column with both settings stands its parts as
 *  strips side by side (Issue #241 論点4). Free text is the
 *  exception (Issue #241 review): a prose value's own "／"
 *  belong to the sentence — a note reading 保護者／職員 is
 *  one value, not two parts — so a prose text stands as one
 *  strip whole and keeps its characters. */
export function VerticalSegmentedText({
  text,
  prose,
  lineBreak = false,
}: {
  text: string;
  prose?: boolean;
  lineBreak?: boolean;
}) {
  if (prose) return text === "" ? <>{text}</> : <VerticalParts parts={[text]} />;
  const parts = text.split(lineBreak ? "\n" : "／").filter((part) => part !== "");
  if (parts.length === 0) return <>{text}</>;
  return <VerticalParts parts={parts} />;
}

/**
 * A daily value's parts, each drawn in its own text style
 * (Issue #250): the parts of dailyCellStyledParts, joined the
 * way SegmentedText joins its text — by "／" in the quieter
 * separator colour (the separator itself takes no part's
 * colour), or one per line in a line-break column. The cell's
 * text is the parts' text joined the same way, so what a
 * screen reader reads is unchanged.
 */
export function StyledPartsText({
  parts,
  lineBreak = false,
}: {
  parts: DailyCellPart[];
  lineBreak?: boolean;
}) {
  if (parts.length === 0) return null;
  if (lineBreak) {
    return (
      <span className="seg-lines">
        {parts.map((part, i) => (
          <Fragment key={i}>
            {i > 0 && "\n"}
            <span
              className={`${part.text.length <= SEGMENT_MAX ? "seg-line" : "seg-line-long"} ${entryStyleClassName(part.style)}`}
            >
              {part.badge ? (
                <>
                  <BadgeMark badge={part.badge} />{" "}
                </>
              ) : null}
              {part.text}
            </span>
          </Fragment>
        ))}
      </span>
    );
  }
  // A part's own text may still carry "／" inside it — a
  // grouped run's text joins its groups with them — and the
  // segments split there too, each in its part's style, so a
  // styled cell segments exactly as the plain text always
  // did; the separators between segments never take a style.
  // A part's badge stands before its first segment (Issue
  // #251), as it stands before the part in the line drawing.
  const segments = parts.flatMap((part) =>
    part.text
      .split("／")
      .map((text, i) => ({ text, style: part.style, badge: i === 0 ? part.badge : null })),
  );
  if (segments.length === 1) {
    const segment = segments[0] as (typeof segments)[number];
    return (
      <span className={entryStyleClassName(segment.style)}>
        {segment.badge ? (
          <>
            <BadgeMark badge={segment.badge} />{" "}
          </>
        ) : null}
        {segment.text}
      </span>
    );
  }
  return (
    <span className="seg-text">
      {segments.map((segment, i) => (
        <Fragment key={i}>
          {i > 0 && <wbr />}
          <span
            className={`${segment.text.length <= SEGMENT_MAX ? "seg" : "seg-long"} ${entryStyleClassName(segment.style)}`}
          >
            {segment.badge ? (
              <>
                <BadgeMark badge={segment.badge} />{" "}
              </>
            ) : null}
            {segment.text}
            {i < segments.length - 1 && <span className="seg-sep">／</span>}
          </span>
        </Fragment>
      ))}
    </span>
  );
}

/** The vertical form of the styled parts (Issue #241's strips
 *  with Issue #250's styles): one strip a part, each strip in
 *  its part's colour and weight. */
export function StyledVerticalParts({
  parts,
  split = false,
  titles = false,
}: {
  parts: DailyCellPart[];
  /** A daily cell's parts split at their own "／" as well
   *  (Issue #241): a grouped run's text joins its groups with
   *  them, and the strips stand per segment as they always
   *  did. Free text is never split — its "／" belong to the
   *  prose — so a text item's caller leaves this off, and an
   *  entry line's caller does too: a title's "／" is its own. */
  split?: boolean;
  /** The parts are entries' lines (Issue #317): their titles'
   *  leading 【名前】 get the school's frame. A daily value's
   *  parts are not titles and keep their text as written. */
  titles?: boolean;
}) {
  const strips = split
    ? parts.flatMap((part) =>
        part.text
          .split("／")
          .map((text, i) => ({ text, style: part.style, badge: i === 0 ? part.badge : null })),
      )
    : parts;
  const drawn = (
    <span className="cell-vertical">
      {strips.map((part, i) => (
        <span key={i} className={`v-strip ${entryStyleClassName(part.style)}`}>
          {part.badge ? (
            <>
              <BadgeMark badge={part.badge} />{" "}
            </>
          ) : null}
          <EntryTitle text={part.text} cancelled={part.style.cancelled} />
        </span>
      ))}
    </span>
  );
  return titles ? drawn : <NameMarkOff>{drawn}</NameMarkOff>;
}
