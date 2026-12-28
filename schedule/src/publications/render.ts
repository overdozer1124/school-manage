import { entryMarks, type EntryMarks } from "@school-manage/calendar-types";
import {
  ENTRY_TEXT_COLOR_HEX,
  addDays,
  applyEntryOrder,
  isFramedNameMark,
  nameMarkChars,
  splitLeadingName,
  staffNameKeys,
  clockStartMinutes,
  clockWholeHours,
  formatGroupedValues,
  gatherLeaveLines,
  groupSameValues,
  isGradeLunch,
  lunchDisplayRows,
  leaveSlotsDisplayText,
  leaveSlotsTimePrefix,
  lineSpanKey,
  lineSpanPeriod,
  spanColor,
  spanFrameText,
  spanFrameBounds,
  spanFrameCopies,
  spanAnchor,
  spanLabel,
  spanLaneCount,
  spanLinesFirst,
  spanPiecesForDates,
  spanAccessibleText,
  weekStartOf,
  weekdayOf,
  type EntryTextColor,
  type LeaveSlot,
  type LeaveSlotsTime,
  type SpanItem,
  type SpanPiece,
  type NameMarkStyle,
  type SpanStyle,
  type Weekday,
} from "@school-manage/calendar-types";
import type { DefinitionSet } from "../db/definitions.js";
import type { DutyDefinitionWithRule } from "../db/duties.js";
import type {
  DailyValueRow,
  ItemDefinitionRow,
  KindTemplateRow,
  PublicationPrintSettings,
  ViewColumnRow,
} from "../db/schema.js";
import type { RangeDay, RangeResult } from "../range/types.js";
import { FAVICON_DATA_URI } from "./favicon.js";

/**
 * The print renderer (Issue #40): turns one getRange bundle — the
 * same bundle the screen's L1 table is drawn from — into the
 * self-contained HTML document a publication stores. It is a
 * server-side mirror of the screens' display rules (client/src/
 * lib.ts and the entry cells' read side): the same column labels,
 * the same entry lines (events led by their time, absences led
 * the way their kind template prescribes, DESIGN schedule
 * 6.3.1), the same same-value grouping for target-split items
 * (4.8.2, through the shared pure function), and the same day
 * marks — Saturdays blue, Sundays and holidays red, with the
 * weekday letter and the holiday / day-type name always printed
 * alongside, so colour is never the only signal (9.1).
 *
 * What the range does not contain cannot appear here: getRange
 * has already applied the view's audience filter (a family
 * view's bundle holds no staff-only items, no duties and no
 * absences), so a family publication is clean by construction,
 * not by a second filter in this module. A two_column view
 * (Issue #46) renders as its paper form — the month in two
 * half-month tables side by side, headed by the month's
 * accompanying notes from the same bundle. Two screen decorations
 * are deliberately not printed: the duty conflict warnings
 * (derived alerts for the people working the table, not part of
 * the issued record) — the （交代） mark stays, because it states
 * what the assignment is, not that something needs attention.
 *
 * The structured snapshot a publication stores beside its
 * document (Issue #48, snapshot.ts) is built from this same
 * input through cellText below, so the version diffs compare
 * exactly the texts this renderer prints.
 *
 * Issue #49 issues the other table layouts from the same
 * parts: the week table (L2, week_rows) is this rows table
 * over its span, headed by the span instead of a month; the
 * year table (L3, year_columns) is one wide table of the
 * twelve month blocks, day-of-month rows aligned, mirroring
 * the screen's YearTable; the month calendar (L4,
 * calendar_grid) is the month as week rows × weekday columns,
 * mirroring the screen's CalendarGrid — except that paper
 * cannot be clicked, so a cell prints ALL of its day's
 * entries: the screen's 「他○件」 cap has no print form,
 * nothing is hidden.
 */

type Record_ = Record<string, unknown>;

export interface PrintContext {
  itemDefinitions: DefinitionSet["itemDefinitions"];
  targetGroups: DefinitionSet["targetGroups"];
  kindTemplates: KindTemplateRow[];
  dutyDefinitions: DutyDefinitionWithRule[];
  absenceSubdivisions: Record_[];
  /** The school's leave slots (Issue #202), for the marks a
   *  leave_slots absence's line carries. */
  leaveSlots: Record_[];
  /** The school's roles and their assignments (Issue #204):
   *  an undecided entry reads by its role's name, and a group
   *  entered under one role gathers into one line, as on
   *  screen. */
  roles: Record_[];
  roleAssignments: Record_[];
  locations: DefinitionSet["locations"];
  /** The school's badge definitions (Issue #251): an entry's
   *  badge id resolves against these for its word and colour. */
  badges: DefinitionSet["badges"];
  staff: Record_[];
  grades: Record_[];
  dayPatterns: Record_[];
  /** The view's showEventTime (Issue #191): false prints the
   *  entry lines by title alone, the way the view's own screen
   *  reads. It governs the absences' times as well as the
   *  events' (Issue #225). Undefined — a caller that does not
   *  speak for a view — prints the times, as every view that
   *  never said does. Set by the publish action from the view's
   *  layout params, so the snapshot built from the same context
   *  carries the same lines. */
  showEventTime?: boolean;
  /** The view's showWeekday (Issue #249, point 6): false
   *  prints the date without its weekday. Undefined prints it,
   *  as every view that never said does. The calendar's
   *  weekday heads are its columns' names and always print. */
  showWeekday?: boolean;
  /** The view's weekendColor (Issue #249, point 6): false
   *  prints plain Saturdays and Sundays without their colour;
   *  a holiday keeps its own. Undefined colours them. */
  weekendColor?: boolean;
  /** The school's drawing for an entry covering several days
   *  (Issue #267): the rows tables draw it across its days the
   *  way the screen does. Undefined — a caller that does not
   *  speak for a school — keeps the long-standing repetition on
   *  every day. */
  spanStyle?: SpanStyle;
  /** The school's frame for a title's leading 【名前】 (Issue
   *  #317): a roster name in the brackets prints in it, as on
   *  screen. Undefined — a caller that does not speak for a
   *  school — prints the title as written. */
  nameMarkStyle?: NameMarkStyle;
}

export interface RenderPublicationInput {
  schoolName: string | null;
  viewName: string;
  targetMonth: string;
  versionLabel: string;
  publishedAt: Date;
  range: RangeResult;
  printSettings: PublicationPrintSettings;
  context: PrintContext;
}

function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function stringField(record: Record_, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value !== "" ? value : null;
}

const WEEKDAY_LABELS: Record<string, string> = {
  sun: "日",
  mon: "月",
  tue: "火",
  wed: "水",
  thu: "木",
  fri: "金",
  sat: "土",
};

function weekdayLabel(date: string): string {
  return WEEKDAY_LABELS[weekdayOf(date)] ?? "";
}

/** The weekday after a date's number — nothing when the view
 *  hides it (Issue #249, point 6). */
function weekdaySpan(date: string, ctx: PrintContext): string {
  return ctx.showWeekday === false
    ? ""
    : ` <span class="date-weekday">${weekdayLabel(date)}</span>`;
}

const DAY_TYPE_LABELS: Record<string, string> = {
  class_day: "",
  event_day: "行事日",
  exam_day: "試験日",
  closed_day: "休業日",
  long_vacation: "長期休業",
  make_up_day: "振替授業日",
};

/** The day types the date's sub-line does not name (Issue #315,
 *  the screen's rule in client/src/lib.ts dayMark): 休業日 alone.
 *  The 日の種別 column still names it. */
const DATE_SUB_HIDDEN_DAY_TYPES = new Set(["closed_day"]);

interface DayMark {
  kind: "sat" | "sun" | "holiday" | "";
  sub: string;
  closed: boolean;
}

/** The day's mark, as the screen computes it (client/src/lib.ts
 *  dayMark): the holiday names and day-type words are the
 *  non-colour signal a monochrome print keeps. */
function dayMark(day: RangeDay, ctx: PrintContext): DayMark {
  const weekday = weekdayOf(day.date);
  const holidayNames = day.holidays
    .map((h) => stringField(h, "name"))
    .filter((n): n is string => n !== null);
  const isHoliday = holidayNames.length > 0;
  const dayType = stringField(day.day, "dayType");
  const parts: string[] = [...holidayNames];
  if (dayType && DAY_TYPE_LABELS[dayType] && !DATE_SUB_HIDDEN_DAY_TYPES.has(dayType))
    parts.push(DAY_TYPE_LABELS[dayType] as string);
  const label = stringField(day.day, "dayTypeLabel");
  if (label) parts.push(label);
  const scheduleId = stringField(day.day, "dayScheduleId");
  if (scheduleId) {
    const pattern = ctx.dayPatterns.find((p) => p["id"] === scheduleId);
    const code = pattern ? stringField(pattern, "code") : null;
    if (code) parts.push(`${code}日課`);
  }
  const weekendColor = ctx.weekendColor !== false;
  return {
    kind: isHoliday
      ? "holiday"
      : !weekendColor
        ? ""
        : weekday === "sun"
          ? "holiday"
          : weekday === "sat"
            ? "sat"
            : "",
    sub: parts.join(" "),
    closed:
      dayType === "closed_day" || dayType === "long_vacation" || isHoliday || weekday === "sun",
  };
}

function eventTitle(event: Record_): string {
  return stringField(event, "title") ?? stringField(event, "kindLabel") ?? "（無題）";
}

function eventTimeText(event: Record_): string {
  const time = event["time"];
  if (typeof time !== "object" || time === null) return "";
  const t = time as Record_;
  if (t["kind"] === "clock" && typeof t["startsAt"] === "string") {
    return typeof t["endsAt"] === "string"
      ? `${t["startsAt"]}〜${t["endsAt"]} `
      : `${t["startsAt"]}〜 `;
  }
  if (t["kind"] === "half_day") return t["half"] === "pm" ? "午後 " : "午前 ";
  return "";
}

/** The time prefix as this document prints it: nothing at all
 *  when the view hides event times (Issue #191). */
function printedEventTimeText(event: Record_, ctx: PrintContext): string {
  return ctx.showEventTime === false ? "" : eventTimeText(event);
}

/** The leading time of one absence's line, exactly as the
 *  screen's absenceTimeText composes it (Issue #225): a clock
 *  time or range, a half day, or — for absences only — a span
 *  of periods as 「2〜4限」. Nothing when the view hides times,
 *  nothing for an all-day absence, with slot prefixes
 *  composed separately from the master. */
function absenceTimeText(absence: Record_, ctx: PrintContext): string {
  if (ctx.showEventTime === false) return "";
  const time = absence["time"];
  if (typeof time !== "object" || time === null) return "";
  const t = time as Record<string, unknown>;
  if (t["kind"] === "clock" && typeof t["startsAt"] === "string") {
    return typeof t["endsAt"] === "string"
      ? `${t["startsAt"]}〜${t["endsAt"]} `
      : `${t["startsAt"]}〜 `;
  }
  if (t["kind"] === "half_day") return t["half"] === "pm" ? "午後 " : "午前 ";
  if (t["kind"] === "periods" && typeof t["from"] === "number" && typeof t["to"] === "number") {
    return t["from"] === t["to"] ? `${t["from"]}限 ` : `${t["from"]}〜${t["to"]}限 `;
  }
  return "";
}

/** A leading time on an entry line, as the screens split it
 *  (client/src/cellText.tsx): a clock time or range — a
 *  start-only time ends in the wave dash alone — or a half
 *  day, before the title. An absence's span of periods
 *  ("2〜4限 ", "3限 ") stands in the time column too
 *  (Issue #225). */
const TIME_PREFIX = /^(\d{1,2}:\d{2}(?:〜\d{1,2}:\d{2}|〜)?|午前|午後|\d+〜\d+限|\d+限) (?=\S)/;

/** A range's time split at the wave dash, as the screens split
 *  it (client/src/cellText.tsx): the start carries the dash,
 *  the end stands alone, so the stylesheet can stack the end
 *  under the start in a narrow cell (Issue #212). */
const TIME_RANGE_PARTS = /^(\d{1,2}:\d{2}〜)(\d{1,2}:\d{2})$/;

/** One entry line as document HTML: a leading time stands in
 *  the fixed time column (the .entry-time of the document's
 *  stylesheet, the screens' width), so the printed titles line
 *  up the way the screen's do. A line without a leading time
 *  prints as it is. The line's text is unchanged — the column
 *  is the stylesheet's width, never padding characters, and a
 *  range's two boxes join with no characters between them. */
const CANCEL_MARK = '<span class="entry-badge">中止</span>';

/** The school's name frame with the roster it matches against
 *  (Issue #317), or null when the document draws titles as
 *  written. */
interface PrintNameMark {
  style: NameMarkStyle;
  names: ReadonlySet<string>;
}

const nameMarkCache = new WeakMap<PrintContext, PrintNameMark | null>();

/** The context's name frame, its roster keys built once per
 *  context: every title of the document looks them up. */
function nameMarkOf(ctx: PrintContext): PrintNameMark | null {
  const cached = nameMarkCache.get(ctx);
  if (cached !== undefined) return cached;
  const mark = ctx.nameMarkStyle
    ? { style: ctx.nameMarkStyle, names: staffNameKeys(ctx.staff) }
    : null;
  nameMarkCache.set(ctx, mark);
  return mark;
}

/**
 * A title as HTML, its leading 【名前】 drawn in the school's
 * frame when the name is on the roster (Issue #317): a framed
 * style puts the name in the badge's kind of frame (the
 * document stylesheet's .name-mark), and a character style
 * writes its characters around it (【】 / （） / ［］). Any other
 * title — no mark, a mark naming no one (【中】), a mark not at
 * the head — is escaped as it stands.
 */
function titleHtml(text: string, names: PrintNameMark | null | undefined): string {
  const split = names ? splitLeadingName(text, names.names) : null;
  if (!names || !split) return esc(text);
  const { open, close } = isFramedNameMark(names.style)
    ? { open: "", close: "" }
    : nameMarkChars(names.style);
  return `<span class="name-mark name-mark-${names.style}">${esc(open)}${esc(split.name)}${esc(close)}</span>${esc(split.rest)}`;
}

/** A line whose leading time, if any, stays plain text: the
 *  title after it gets its name frame (the calendar's lines,
 *  which carry no time column). */
function lineTextHtml(line: string, names: PrintNameMark | null | undefined): string {
  const match = TIME_PREFIX.exec(line);
  if (!match) return titleHtml(line, names);
  return `${esc(match[0])}${titleHtml(line.slice(match[0].length), names)}`;
}

function entryLineHtml(
  line: string,
  badge?: PrintBadge | null,
  style: PrintEntryStyle = PLAIN_PRINT_STYLE,
  names?: PrintNameMark | null,
): string {
  const { cancelled, movement } = style;
  const title = (text: string) =>
    (movement?.origin
      ? `<s>${titleHtml(text, names)}</s>`
      : cancelled
        ? `${CANCEL_MARK} <s>${titleHtml(text, names)}</s>`
        : titleHtml(text, names)) + (movement ? ` <small>${esc(movement.label)}</small>` : "");
  const badgePart = badge ? `${badgeHtml(badge)} ` : "";
  const match = TIME_PREFIX.exec(line);
  if (!match) return `${badgePart}${title(line)}`;
  // The badge stands between the time and the title (Issue
  // #251, 論点2): the time column keeps its width, and the
  // badge leads the title it marks.
  return `<span class="entry-timed">${timeColumnHtml(match[1] as string)} ${badgePart}<span class="entry-title">${title(line.slice(match[0].length))}</span></span>`;
}

/** A line's leading time in its column, a range in two boxes. */
function timeColumnHtml(time: string): string {
  const range = TIME_RANGE_PARTS.exec(time);
  const start = range ? (range[1] as string) : time;
  const end = range ? `<span class="entry-time-end">${esc(range[2] as string)}</span>` : "";
  return `<span class="entry-time"><span class="entry-time-start">${esc(start)}</span>${end}</span>`;
}

/** One entry's or value's text style as printed (Issue #250,
 *  論点5): the colour and bold the entry stands in on screen
 *  print with it. The document's stylesheet carries the same
 *  palette classes as the screen's, so a line wraps in the
 *  classes its style names. */
export interface PrintEntryStyle {
  textColor: EntryTextColor | null;
  bold: boolean;
  movement?: EntryMarks["movement"];
  cancelled?: boolean;
}

export const PLAIN_PRINT_STYLE: PrintEntryStyle = { textColor: null, bold: false };

/** A platform record's style: the symbol it stores, read
 *  against the fixed palette — a value outside it (a record
 *  shaped before the palette, or by another writer) prints
 *  plain rather than in a colour the document has no rule for. */
function recordStyle(record: Record_): PrintEntryStyle {
  const raw = record["textColor"];
  const textColor =
    typeof raw === "string" && raw in ENTRY_TEXT_COLOR_HEX ? (raw as EntryTextColor) : null;
  return {
    textColor,
    bold: record["bold"] === true,
    ...entryMarks(record),
  };
}

/** A daily value row's style, the row's own two fields. */
function dailyValueStyle(value: DailyValueRow): PrintEntryStyle {
  const raw = value.textColor;
  const textColor =
    typeof raw === "string" && raw in ENTRY_TEXT_COLOR_HEX ? (raw as EntryTextColor) : null;
  return { textColor, bold: value.bold === true };
}

function printStylesEqual(a: PrintEntryStyle, b: PrintEntryStyle): boolean {
  return a.textColor === b.textColor && a.bold === b.bold;
}

/** A badge as printed (Issue #251): the word and the colour of
 *  the school's definition the entry names. The definitions
 *  ride in the print context; an id they do not carry — a
 *  definition deleted since, which the delete clears from the
 *  entries, so this is only a stale bundle's caution — prints
 *  no badge. */
export interface PrintBadge {
  label: string;
  color: EntryTextColor;
}

function badgeOf(ctx: PrintContext, badgeId: string | null): PrintBadge | null {
  if (badgeId === null) return null;
  const found = ctx.badges.find((b) => b.id === badgeId);
  if (!found || !(found.color in ENTRY_TEXT_COLOR_HEX)) return null;
  return { label: found.label, color: found.color as EntryTextColor };
}

/** A platform record's badge, resolved against the context. */
function recordBadge(record: Record_, ctx: PrintContext): PrintBadge | null {
  return badgeOf(ctx, stringField(record, "badgeId"));
}

/** A daily value row's badge, resolved against the context. */
function dailyValueBadge(value: DailyValueRow, ctx: PrintContext): PrintBadge | null {
  return badgeOf(ctx, value.badgeId);
}

function printBadgesEqual(a: PrintBadge | null, b: PrintBadge | null): boolean {
  return a?.label === b?.label && a?.color === b?.color;
}

/** A badge's document HTML: the word in its colour's frame,
 *  standing before the title it marks. */
function badgeHtml(badge: PrintBadge): string {
  return `<span class="entry-badge entry-badge-${badge.color}">${esc(badge.label)}</span>`;
}

/** The stylesheet classes a style prints under: the colour
 *  class and the bold class, either possibly absent. */
function styleClassOf(style: PrintEntryStyle): string {
  return [
    style.textColor !== null ? `entry-color-${style.textColor}` : "",
    style.bold ? "entry-bold" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** A style's classes as a class-attribute suffix: a leading
 *  space and the classes, or nothing for a plain style — so a
 *  plain line's markup is byte-for-byte what it was before the
 *  styles existed. */
function styleSuffix(style: PrintEntryStyle): string {
  const cls = styleClassOf(style);
  return cls ? ` ${cls}` : "";
}

/** One printed line with the style it stands in; an unstyled
 *  leading part (a calendar line's item name) rides in
 *  `prefix`, outside the style. A line of several styled
 *  parts (a calendar cell's daily one-liner, whose values may
 *  differ in style) carries them in `parts` instead: `text`
 *  is their "／" join, and the document joins the parts with
 *  an unstyled separator. */
export interface StyledPrintLine {
  text: string;
  style: PrintEntryStyle;
  prefix?: string;
  /** The badge the line wears (Issue #251), standing before
   *  its title; a line of parts carries each part's badge in
   *  the part instead. */
  badge?: PrintBadge | null;
  parts?: { text: string; style: PrintEntryStyle; badge?: PrintBadge | null }[];
}

/** A calendar cell's line as HTML: plain text in its style's
 *  span — or, a daily one-liner, its parts each in their own
 *  style joined by an unstyled "／", under the item name the
 *  prefix carries. */
function styledCalendarLineHtml(line: StyledPrintLine, names?: PrintNameMark | null): string {
  const prefix = line.prefix ? esc(line.prefix) : "";
  if (line.parts) {
    return (
      prefix +
      line.parts
        .map((part, i) => {
          const cls = styleClassOf(part.style);
          const sep = i > 0 ? '<span class="part-sep">／</span>' : "";
          const badge = part.badge ? `${badgeHtml(part.badge)} ` : "";
          return `${sep}${badge}${cls ? `<span class="${cls}">${esc(part.text)}</span>` : esc(part.text)}`;
        })
        .join("")
    );
  }
  const cls = styleClassOf(line.style);
  if (line.style.cancelled || line.style.movement) {
    const html = entryLineHtml(line.text, line.badge, line.style, names);
    return prefix + (cls ? `<span class="${cls}">${html}</span>` : html);
  }
  const badge = line.badge ? `${badgeHtml(line.badge)} ` : "";
  const text = lineTextHtml(line.text, names);
  return `${prefix}${badge}${cls ? `<span class="${cls}">${text}</span>` : text}`;
}

function staffName(ctx: PrintContext, personId: string | null): string {
  if (!personId) return "（未定）";
  const found = ctx.staff.find((s) => s["id"] === personId);
  return (found && stringField(found, "name")) ?? personId;
}

function templateForKind(
  ctx: PrintContext,
  subjectKind: "event" | "absence",
  kindCode: string,
): KindTemplateRow | null {
  return (
    ctx.kindTemplates.find((t) => t.subjectKind === subjectKind && t.kindCode === kindCode) ?? null
  );
}

/** A provisional entry's absence template, when the record is
 *  one (Issue #35): an event of kind "other" whose kindLabel
 *  names the absence template it was typed under. */
function provisionalTemplateOf(event: Record_, ctx: PrintContext): KindTemplateRow | null {
  if (stringField(event, "kind") !== "other") return null;
  const label = stringField(event, "kindLabel");
  if (!label) return null;
  return ctx.kindTemplates.find((t) => t.subjectKind === "absence" && t.name === label) ?? null;
}

function freeTextNameOf(event: Record_): string | null {
  const assignees = event["assignees"];
  if (!Array.isArray(assignees)) return null;
  for (const assignee of assignees) {
    if (typeof assignee !== "object" || assignee === null) continue;
    const record = assignee as Record_;
    if (record["kind"] === "free_text" && typeof record["name"] === "string") {
      return record["name"];
    }
  }
  return null;
}

/** The role id an event names as an assignee, if it names one
 *  (Issue #204's undecided shape), and the role's name. */
function roleAssigneeIdOf(event: Record_): string | null {
  const assignees = event["assignees"];
  if (!Array.isArray(assignees)) return null;
  for (const assignee of assignees) {
    if (typeof assignee !== "object" || assignee === null) continue;
    const record = assignee as Record_;
    if (record["kind"] === "role" && typeof record["roleId"] === "string") {
      return record["roleId"];
    }
  }
  return null;
}

function roleName(ctx: PrintContext, roleId: string): string {
  const found = ctx.roles.find((r) => r["id"] === roleId);
  return (found && stringField(found, "name")) ?? roleId;
}

/** The screen's provisionalLineText (lib.ts), kept in step: a
 *  named entry reads 「名前 件名（場所）」 (Issue #200), a
 *  title-only entry its title, and an undecided role entry its
 *  role's name (Issue #204). */
function provisionalLineText(event: Record_, ctx: PrintContext): string {
  const roleId = roleAssigneeIdOf(event);
  const name = freeTextNameOf(event) ?? (roleId === null ? null : roleName(ctx, roleId));
  if (name === null) return eventTitle(event);
  const purpose = stringField(event, "purpose");
  const locationId = stringField(event, "locationId");
  const location =
    (locationId ? ctx.locations.find((l) => l.id === locationId)?.name : undefined) ??
    stringField(event, "locationText");
  const head = purpose ? `${name} ${purpose}` : name;
  return location ? `${head}（${location}）` : head;
}

/** The event kinds a sibling column of the same view claims as
 *  its own (the entry cells' rule): a column bound to one event
 *  template (the 〆切 column to the deadline template) takes that
 *  kind's events, and the event column leaves them to it, so
 *  nothing prints twice (Issue #217, 論点5). The plain event
 *  kind is never claimed: it is the event column's own. */
function claimedEventKinds(
  column: ViewColumnRow,
  columns: ViewColumnRow[],
  ctx: PrintContext,
): Set<string> {
  const claimed = new Set<string>();
  for (const sibling of columns) {
    if (sibling.id === column.id || sibling.sourceKind !== "daily_item") continue;
    const item = ctx.itemDefinitions.find((i) => i.id === sibling.itemDefinitionId);
    if (!item || item.valueType !== "event_list") continue;
    const bound =
      ctx.kindTemplates.find((t) => t.key === item.key || t.kindCode === item.key) ?? null;
    if (bound?.subjectKind === "event" && bound.kindCode !== "event") claimed.add(bound.kindCode);
  }
  return claimed;
}

/** The school's leave template, if it has one: the absence kind
 *  Issue #217 took out of the 職員動静 bundle into a column of
 *  its own (the entry cells' rule, kept in step). */
function leaveTemplateOf(ctx: PrintContext) {
  return templateForKind(ctx, "absence", "leave");
}

/** One absence's line, led the way its kind template prescribes
 *  (DESIGN schedule 6.3.1), exactly as the screen's absenceLineText
 *  composes it — including the subdivision's label in place of
 *  its stored key, and the restricted shape simply showing less. */
function absenceLineText(absence: Record_, ctx: PrintContext): string {
  const staffId = stringField(absence, "staffId");
  const name = staffId ? staffName(ctx, staffId) : "（不明）";
  return absenceLineTextWithName(absence, ctx, name);
}

/** What a person-led absence line (a leave) says around the name:
 *  the screen's personLineParts (client/src/lib.ts), kept in step.
 *  Null for an absence whose kind is not led by the person alone. */
function personLineParts(
  absence: Record_,
  ctx: PrintContext,
): { time: string; label: string; bracketed: boolean } | null {
  const kind = stringField(absence, "kind") ?? "";
  if (templateForKind(ctx, "absence", kind)?.displaySource !== "person") return null;
  const subdivision = stringField(absence, "subdivisionKey");
  const found = ctx.absenceSubdivisions.find((s) => s["code"] === kind && s["key"] === subdivision);
  const word = subdivision && ((found && stringField(found, "label")) ?? subdivision);
  const time = absence["time"];
  const timeKind =
    typeof time === "object" && time !== null ? (time as Record<string, unknown>)["kind"] : null;
  // A leave taken by slots (Issue #202) reads as the name and
  // the composed slots text, without brackets. A reader the
  // classification is hidden from holds no subdivisionKey, and
  // the generic word stands in its place, the marks and the
  // added hours unchanged (Issue #203 論点6).
  if (timeKind === "leave_slots") {
    const slots = ctx.leaveSlots as unknown as LeaveSlot[];
    return {
      time: ctx.showEventTime === false ? "" : leaveSlotsTimePrefix(time as LeaveSlotsTime, slots),
      label: leaveSlotsDisplayText(time as LeaveSlotsTime, slots, word || "休暇"),
      bracketed: false,
    };
  }
  const prefix = absenceTimeText(absence, ctx);
  if (!word) return { time: prefix, label: "", bracketed: false };
  // A whole day off reads as the name and 「年休1日」, without
  // brackets (Issue #345). The record's own time decides, not the
  // prefix, which is empty for a timed leave too when the view
  // hides times.
  if (timeKind === null || timeKind === "all_day") {
    return { time: prefix, label: `${word}1日`, bracketed: false };
  }
  // A leave taken by the hour reads as the name and 「年休2h」
  // (Issue #348); a time that is not whole hours by the clock
  // keeps its brackets.
  const hours = clockWholeHours(time);
  if (hours !== null) return { time: prefix, label: `${word}${hours}h`, bracketed: false };
  return { time: prefix, label: word, bracketed: true };
}

/** One absence's line under a supplied name: a group entered
 *  together under one role prints with the participants' names
 *  joined (Issue #204, decision F), exactly as on screen. */
function absenceLineTextWithName(absence: Record_, ctx: PrintContext, name: string): string {
  const parts = personLineParts(absence, ctx);
  if (parts) {
    const { time, label, bracketed } = parts;
    if (label === "") return `${time}${name}`;
    return bracketed ? `${time}${name}（${label}）` : `${time}${name} ${label}`;
  }
  const kind = stringField(absence, "kind") ?? "";
  const template = templateForKind(ctx, "absence", kind);
  const purpose = stringField(absence, "purpose");
  // The line is led by the absence's time (Issue #225), as on
  // screen. A gathered line's members share one group key,
  // which carries the time itself, so the first member's time
  // is every member's — the time prints exactly when all
  // members share it.
  const prefix = absenceTimeText(absence, ctx);
  if (template?.displaySource === "person_title") {
    // Name, purpose, and the place in brackets (Issue #177):
    // 田中先生 県教研大会（県庁）. Either text may be missing.
    const location = stringField(absence, "location");
    const head = purpose ? `${name} ${purpose}` : name;
    return location ? `${prefix}${head}（${location}）` : `${prefix}${head}`;
  }
  return `${prefix}${purpose ?? name}`;
}

/** The key two absences share when they stand together in
 *  one line: their content — kind, subdivision, purpose,
 *  place, time and certainty — blanks trimmed (Issue #226),
 *  and their text style (Issue #250: one printed line stands
 *  in one style, so absences that differ in colour or bold
 *  stand in lines of their own), exactly as the screen's lib
 *  computes it. An absence without a purpose, and a leave,
 *  never join a line. */
function absenceGroupKey(absence: Record_): string | null {
  if (stringField(absence, "kind") === "leave") return null;
  const purpose = stringField(absence, "purpose")?.trim() ?? "";
  if (purpose === "") return null;
  const style = recordStyle(absence);
  return [
    stringField(absence, "kind") ?? "",
    stringField(absence, "subdivisionKey") ?? "",
    purpose,
    stringField(absence, "location")?.trim() ?? "",
    JSON.stringify(absence["time"] ?? null),
    stringField(absence, "certainty") ?? "confirmed",
    style.textColor ?? "",
    style.bold ? "bold" : "",
    style.cancelled ? "cancelled" : "",
    style.movement?.label ?? "",
    // The badge stands in the key too (Issue #251): a gathered
    // line wears one badge, so absences whose badges differ
    // never gather, exactly as a different style parts them.
    stringField(absence, "badgeId") ?? "",
  ].join("\n");
}

function roleHoldersOn(ctx: PrintContext, roleId: string, date: string): Set<string> {
  const holders = new Set<string>();
  for (const assignment of ctx.roleAssignments) {
    if (assignment["roleId"] !== roleId) continue;
    const from = stringField(assignment, "fromDate");
    const to = stringField(assignment, "toDate");
    if (from === null || from > date) continue;
    if (to !== null && date > to) continue;
    const staffId = stringField(assignment, "staffId");
    if (staffId) holders.add(staffId);
  }
  return holders;
}

/** A day's absences as line entries, absences of one content
 *  gathered into one line as on screen (Issue #204 decision F,
 *  widened to content by Issue #226): the entry stands at its
 *  first member's place and orders by that member in the day's
 *  saved entry order. */
function absenceLineEntries(
  absences: Record_[],
  ctx: PrintContext,
  date: string,
  splitByPeriod = false,
): { record: Record_; text: string; members: Record_[] }[] {
  // A span column (Issue #267) gathers only absences that also
  // share their period, as the screen's span tables do, so a
  // colleague joining part of a trip never breaks the trip's
  // line across its days.
  const keyOf = (absence: Record_): string | null => {
    const key = absenceGroupKey(absence);
    if (key === null || !splitByPeriod) return key;
    return `${key}\n${stringField(absence, "fromDate") ?? ""}~${stringField(absence, "toDate") ?? ""}`;
  };
  const staffOrder = new Map(ctx.staff.map((s, i) => [s["id"] as string, i]));
  const memberOrder = (absence: Record_): number => {
    const roleId = stringField(absence, "roleId");
    const staffId = stringField(absence, "staffId");
    if (roleId !== null && staffId !== null && roleHoldersOn(ctx, roleId, date).has(staffId)) {
      return -1000 + (staffOrder.get(staffId) ?? 0);
    }
    return staffOrder.get(staffId ?? "") ?? 9999;
  };
  const groups = new Map<string, Record_[]>();
  for (const absence of absences) {
    const key = keyOf(absence);
    if (key === null) continue;
    const members = groups.get(key) ?? [];
    members.push(absence);
    groups.set(key, members);
  }
  const entries: { record: Record_; text: string; members: Record_[] }[] = [];
  const emitted = new Set<string>();
  for (const absence of absences) {
    const key = keyOf(absence);
    const members = key === null ? undefined : groups.get(key);
    if (!members || members.length < 2) {
      entries.push({ record: absence, text: absenceLineText(absence, ctx), members: [absence] });
      continue;
    }
    if (emitted.has(key as string)) continue;
    emitted.add(key as string);
    const ordered = [...members].sort((a, b) => memberOrder(a) - memberOrder(b));
    const first = ordered[0] as Record_;
    const names = ordered.map((m) => staffName(ctx, stringField(m, "staffId"))).join("・");
    entries.push({
      record: first,
      text: absenceLineTextWithName(first, ctx, names),
      members: ordered,
    });
  }
  return entries;
}

/**
 * The lines of one entry column (an event_category column, or a
 * daily_item column whose item is an event list): which records
 * the column shows follows the entry cells' plan — the event
 * column shows the day's events alone (Issue #217), 職員動静
 * shows the absences and provisionals of every absence kind
 * except leave, a column bound to one template shows that kind's
 * records.
 */
function entryLines(
  day: RangeDay,
  column: ViewColumnRow,
  columns: ViewColumnRow[],
  ctx: PrintContext,
): string[] {
  return entryStyledLines(day, column, columns, ctx).map((line) => line.text);
}

/** The entry lines with the style each stands in (Issue
 *  #250): an event's line in its record's style, a gathered
 *  absence line in its members' one shared style — the first
 *  member's record carries it, as it carries the line's place. */
function entryStyledLines(
  day: RangeDay,
  column: ViewColumnRow,
  columns: ViewColumnRow[],
  ctx: PrintContext,
): StyledPrintLine[] {
  return entryRichLines(day, column, columns, ctx).map((line) => ({
    text: line.text,
    style: line.style,
    badge: line.badge,
  }));
}

/** One entry line with what it stands for: the kind and the
 *  records behind it (a gathered absence line's members), so
 *  the span drawing (Issue #267) can tell a line that covers
 *  several days. */
interface RichPrintLine extends StyledPrintLine {
  badge: PrintBadge | null;
  kind: "event" | "absence";
  record: Record_;
  members: Record_[];
}

function entryRichLines(
  day: RangeDay,
  column: ViewColumnRow,
  columns: ViewColumnRow[],
  ctx: PrintContext,
  splitByPeriod = false,
): RichPrintLine[] {
  // The shared entry order (Issues #178 and #228) arranges
  // the lines here exactly as on screen: clock-timed lines
  // first in start-time order, the rest by the day's saved
  // entry order.
  const lines = (
    events: Record_[],
    absences: Record_[],
    absenceFamily: boolean,
  ): RichPrintLine[] => {
    const entries = [
      ...events.map((e) => ({
        kind: "event" as const,
        record: e,
        members: [e],
        text: `${printedEventTimeText(e, ctx)}${absenceFamily && provisionalTemplateOf(e, ctx) ? provisionalLineText(e, ctx) : eventTitle(e)}`,
      })),
      ...absenceLineEntries(absences, ctx, day.date, splitByPeriod).map((a) => ({
        kind: "absence" as const,
        record: a.record,
        members: a.members,
        text: a.text,
      })),
    ];
    return applyEntryOrder(
      entries,
      (entry) => ({ kind: entry.kind, id: stringField(entry.record, "id") ?? "" }),
      day.entryOrder,
      (entry) => clockStartMinutes(entry.record["time"]),
    ).map((entry) => ({
      kind: entry.kind,
      record: entry.record,
      members: entry.members,
      text: entry.text,
      style: recordStyle(entry.record),
      badge: recordBadge(entry.record, ctx),
    }));
  };
  if (column.sourceKind === "event_category") {
    const claimedKinds = claimedEventKinds(column, columns, ctx);
    // Events only (Issue #217, 論点1 (b)): no absences and no
    // provisional entries print here, in any view, and an event
    // whose kind a sibling column claims (a deadline, where the
    // view carries a 〆切 column) prints in that column instead.
    return lines(
      day.events.filter((e) => {
        if (provisionalTemplateOf(e, ctx)) return false;
        const kind = stringField(e, "kind");
        return kind === null || !claimedKinds.has(kind);
      }),
      [],
      false,
    );
  }
  const item = ctx.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
  if (!item || item.valueType !== "event_list") return [];
  if (item.key === "staff_movement") {
    // The absence bundle except leave (Issue #217, 論点2): leave
    // absences and leave provisionals print in the leave column,
    // in every view, whether the view carries it or not.
    const leave = leaveTemplateOf(ctx);
    return lines(
      day.events.filter((e) => {
        const provisional = provisionalTemplateOf(e, ctx);
        return provisional !== null && provisional.key !== leave?.key;
      }),
      leave ? day.absences.filter((a) => a["kind"] !== leave.kindCode) : day.absences,
      true,
    );
  }
  const bound =
    ctx.kindTemplates.find((t) => t.key === item.key || t.kindCode === item.key) ?? null;
  if (bound) {
    return lines(
      bound.subjectKind === "event"
        ? day.events.filter((e) => e["kind"] === bound.kindCode)
        : day.events.filter((e) => provisionalTemplateOf(e, ctx)?.key === bound.key),
      bound.subjectKind === "absence"
        ? day.absences.filter((a) => a["kind"] === bound.kindCode)
        : [],
      bound.subjectKind === "absence",
    );
  }
  return lines(
    day.events.filter((e) => e["kind"] === "event"),
    [],
    false,
  );
}

function dailyValueText(
  value: DailyValueRow,
  item: DefinitionSet["itemDefinitions"][number],
): string {
  if (value.valueOptionId) {
    const option = item.options.find((o) => o.id === value.valueOptionId);
    if (option) return option.label;
  }
  if (value.valueTime) {
    return value.valueTimeEnd ? `${value.valueTime}〜${value.valueTimeEnd}` : value.valueTime;
  }
  if (value.valueText) return value.valueText;
  if (value.valueNumber !== null) return String(value.valueNumber);
  if (value.valueBoolean !== null) return value.valueBoolean ? "○" : "×";
  return "";
}

function targetNameOf(value: DailyValueRow, ctx: PrintContext): string | null {
  if (value.targetRef) {
    if (value.targetRef.axis === "grade") {
      const grade = ctx.grades.find((g) => g["id"] === value.targetRef?.id);
      return (grade && stringField(grade, "name")) ?? null;
    }
    if (value.targetRef.axis === "app") {
      for (const group of ctx.targetGroups) {
        const target = group.targets.find((t) => t.id === value.targetRef?.id);
        if (target) return target.name;
      }
      return null;
    }
    return null;
  }
  if (value.targetId) {
    for (const group of ctx.targetGroups) {
      const target = group.targets.find((t) => t.id === value.targetId);
      if (target) return target.name;
    }
    return null;
  }
  return null;
}

function axisEntries(item: ItemDefinitionRow, ctx: PrintContext): { id: string; name: string }[] {
  if (item.targetGroupId) {
    const group = ctx.targetGroups.find((g) => g.id === item.targetGroupId);
    return (group?.targets ?? []).map((t) => ({ id: t.id, name: t.name }));
  }
  if (item.targetPlatformAxis === "grade") {
    return ctx.grades
      .map((g) => ({
        id: typeof g["id"] === "string" ? (g["id"] as string) : "",
        name: stringField(g, "name") ?? (typeof g["id"] === "string" ? (g["id"] as string) : ""),
      }))
      .filter((e) => e.id !== "");
  }
  return [];
}

/** One daily_item cell's parts as plain texts, with the
 *  4.8.2 grouping — the screen's dailyCellText rule,
 *  unchanged: the values without a target first, then one
 *  part per target group. */
function dailyCellParts(day: RangeDay, column: ViewColumnRow, ctx: PrintContext): string[] {
  return dailyCellStyledParts(day, column, ctx).map((part) => part.text);
}

/** The cell's parts with the style each stands in (Issue
 *  #250), composed exactly as the screen's dailyCellStyledParts
 *  composes them: a value without a target is a part in its
 *  own style, and the target axis's grouping runs inside a
 *  run of one style — values that look different never share
 *  a grouped part, and a grouped part stands in the style its
 *  values share. */
function dailyCellStyledParts(
  day: RangeDay,
  column: ViewColumnRow,
  ctx: PrintContext,
): StyledPrintLine[] {
  const item = ctx.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
  if (!item) return [];
  const stored = day.dailyValues.filter((v) => v.itemDefinitionId === item.id);
  const values = isGradeLunch(item) ? lunchDisplayRows(stored, axisEntries(item, ctx)) : stored;
  if (values.length === 0) return [];
  const plain = values.filter((v) => targetNameOf(v, ctx) === null);
  const targeted = values.filter((v) => targetNameOf(v, ctx) !== null);
  const parts: StyledPrintLine[] = plain.map((v) => ({
    text: dailyValueText(v, item),
    style: dailyValueStyle(v),
    badge: dailyValueBadge(v, ctx),
  }));
  if (targeted.length > 0) {
    const byTarget = new Map<
      string,
      { text: string; style: PrintEntryStyle; badge: PrintBadge | null }
    >();
    for (const v of targeted) {
      const name = targetNameOf(v, ctx);
      if (name)
        byTarget.set(name, {
          text: dailyValueText(v, item),
          style: dailyValueStyle(v),
          badge: dailyValueBadge(v, ctx),
        });
    }
    const entries = axisEntries(item, ctx)
      .filter((e) => byTarget.has(e.name))
      .map((e) => ({
        name: e.name,
        value: byTarget.get(e.name)?.text ?? null,
        style: byTarget.get(e.name)?.style ?? PLAIN_PRINT_STYLE,
        badge: byTarget.get(e.name)?.badge ?? null,
      }));
    const known = new Set(entries.map((e) => e.name));
    for (const [name, cell] of byTarget) {
      if (!known.has(name))
        entries.push({ name, value: cell.text, style: cell.style, badge: cell.badge });
    }
    // The grouping runs inside a run of one style, in both
    // drawings: a run's entries group together (the same-value
    // grouping, or one part per group in a line-break column,
    // Issue #240), and each part stands in its run's style.
    // A run shares one badge too (Issue #251): values wearing
    // different badges never group, exactly as values in
    // different styles do not.
    let run: typeof entries = [];
    const flush = () => {
      if (run.length === 0) return;
      const style = (run[0] as (typeof entries)[number]).style;
      const badge = (run[0] as (typeof entries)[number]).badge;
      if (column.lineBreakParts) {
        for (const g of groupSameValues(run, { groupSameValues: column.groupSameValues })) {
          parts.push({ text: `${g.label} ${g.value}`, style, badge });
        }
      } else {
        parts.push({
          text: formatGroupedValues(run, { groupSameValues: column.groupSameValues }),
          style,
          badge,
        });
      }
      run = [];
    };
    for (const entry of entries) {
      if (
        run.length > 0 &&
        (!printStylesEqual(entry.style, (run[0] as (typeof entries)[number]).style) ||
          !printBadgesEqual(entry.badge, (run[0] as (typeof entries)[number]).badge))
      ) {
        flush();
      }
      run.push(entry);
    }
    flush();
  }
  return parts.filter((p) => p.text !== "");
}

/** One daily_item cell's text: the parts joined by "／", or —
 *  a column that asks for it (Issue #240) — one part per line,
 *  joined by newlines so the printed lines and the snapshot's
 *  text tell the same story. */
function dailyCellText(day: RangeDay, column: ViewColumnRow, ctx: PrintContext): string {
  return dailyCellParts(day, column, ctx).join(column.lineBreakParts ? "\n" : "／");
}

/** One duty cell's lines: the holders by slot, with the （交代）
 *  mark of an assignment a change was applied to. */
function dutyLines(day: RangeDay, column: ViewColumnRow, ctx: PrintContext): string[] {
  const slotOrder = ["am", "pm", "all_day", "week"];
  const assignments = [...day.dutyAssignments]
    .filter((a) => a.dutyDefinitionId === column.dutyDefinitionId)
    .sort((a, b) => slotOrder.indexOf(a.slot) - slotOrder.indexOf(b.slot));
  return assignments.map((a) => {
    const prefix = a.slot === "am" ? "午前 " : a.slot === "pm" ? "午後 " : "";
    return `${prefix}${staffName(ctx, a.personId)}${a.origin === "swap" ? "（交代）" : ""}`;
  });
}

/**
 * One duty cell's parts in vertical writing (Issue #241): the
 * holders stand as upright strips side by side, the morning
 * holder on the right and the afternoon holder on the left,
 * with no 午前 / 午後 labels — the two strips' places say
 * which is which, as the spreadsheet this replaces drew it.
 * A day with one holder is one strip.
 */
function dutyVerticalParts(day: RangeDay, column: ViewColumnRow, ctx: PrintContext): string[] {
  const slotOrder = ["am", "pm", "all_day", "week"];
  const assignments = [...day.dutyAssignments]
    .filter((a) => a.dutyDefinitionId === column.dutyDefinitionId)
    .sort((a, b) => slotOrder.indexOf(a.slot) - slotOrder.indexOf(b.slot));
  const parts = assignments.map((a) => ({
    slot: a.slot,
    text: `${staffName(ctx, a.personId)}${a.origin === "swap" ? "（交代）" : ""}`,
  }));
  const amIndex = parts.findIndex((p) => p.slot === "am");
  const pmIndex = parts.findIndex((p) => p.slot === "pm");
  if (amIndex >= 0 && pmIndex === amIndex + 1) {
    const am = parts[amIndex] as (typeof parts)[number];
    parts[amIndex] = parts[pmIndex] as (typeof parts)[number];
    parts[pmIndex] = am;
  }
  return parts.map((p) => p.text);
}

/** A cell's parts standing in vertical writing (Issue #241):
 *  one upright strip a part, side by side. The parts are
 *  plain text here and escaped; entry lines, which carry
 *  their own markup, use verticalEntryHtml below. A duty's
 *  holders carry the duty class: their strips never wrap
 *  (Issue #241 re-review) — wrapped, the afternoon holder
 *  would stand over the morning one and the places that say
 *  which is which would be lost; on paper the column widens
 *  to fit the pair instead, as it does for any wide content. */
function verticalHtml(parts: string[], duty = false): string {
  return `<span class="cell-vertical${duty ? " cell-vertical-duty" : ""}">${parts
    .map((part) => `<span class="v-strip">${esc(part)}</span>`)
    .join("")}</span>`;
}

function dayAttributeText(day: RangeDay): string {
  const parts: string[] = [];
  const label = stringField(day.day, "dayTypeLabel");
  const dayType = stringField(day.day, "dayType");
  if (label) parts.push(label);
  else if (dayType && DAY_TYPE_LABELS[dayType]) parts.push(DAY_TYPE_LABELS[dayType] as string);
  const note = stringField(day.day, "note");
  if (note) parts.push(note);
  return parts.join(" ");
}

export function columnLabel(column: ViewColumnRow, ctx: PrintContext): string {
  if (column.sourceKind === "daily_item") {
    return ctx.itemDefinitions.find((i) => i.id === column.itemDefinitionId)?.name ?? "項目";
  }
  if (column.sourceKind === "event_category") return "行事";
  if (column.sourceKind === "day_attribute") return "日の種別";
  return ctx.dutyDefinitions.find((d) => d.id === column.dutyDefinitionId)?.name ?? "当番";
}

/** The one-line stand's limit for a part, in characters — the
 *  screen's SEGMENT_MAX (client/src/cellText.tsx), kept the
 *  same here: a part up to this length carries the part class
 *  when it stands joined to its neighbours, and a longer one
 *  part-long, the screen's seg / seg-long naming. The limit
 *  names the class only: how a part wraps is the printed
 *  column's width to decide, never the character count — the
 *  document's stylesheet gives both classes, and the
 *  one-per-line part-line, the screen's fixed-table treatment
 *  (a part stands whole while it fits the column and breaks
 *  inside itself only when it is wider), so no part can force
 *  the printed table past the paper's width (Issue #240,
 *  re-review). */
const PART_LINE_MAX = 20;

function cellHtml(
  day: RangeDay,
  column: ViewColumnRow,
  columns: ViewColumnRow[],
  ctx: PrintContext,
  narrowColumns: ReadonlySet<string>,
  gatherLeaves = false,
): string {
  const lineClass = narrowColumns.has(column.id) ? "entry-line entry-narrow" : "entry-line";
  const names = nameMarkOf(ctx);
  if (column.sourceKind === "event_category") {
    const lines = entryStyledLines(day, column, columns, ctx);
    // Vertical writing (Issue #241): the lines stand as
    // upright strips side by side instead of stacking. A
    // styled line's strip carries its style (Issue #250).
    if (column.verticalWriting) {
      return `<span class="cell-vertical">${lines
        .map(
          (line) =>
            `<span class="v-strip${styleSuffix(line.style)}">${entryLineHtml(line.text, line.badge, line.style, names)}</span>`,
        )
        .join("")}</span>`;
    }
    return lines
      .map(
        (line) =>
          `<div class="${lineClass}${styleSuffix(line.style)}">${entryLineHtml(line.text, line.badge, line.style, names)}</div>`,
      )
      .join("");
  }
  if (column.sourceKind === "daily_item") {
    const item = ctx.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
    if (item?.valueType === "event_list") {
      const lines = entryRichLines(day, column, columns, ctx);
      if (column.verticalWriting) {
        return `<span class="cell-vertical">${lines
          .map(
            (line) =>
              `<span class="v-strip${styleSuffix(line.style)}">${entryLineHtml(line.text, line.badge, line.style, names)}</span>`,
          )
          .join("")}</span>`;
      }
      return stackedLinesHtml(lines, ctx, lineClass, gatherLeaves);
    }
    if (column.verticalWriting) {
      // The parts stand as strips, each in its own value's
      // style (Issue #250). A part splits at its own "／" —
      // a grouped run's text joins its groups with them, and
      // the strips stand per segment as they always did —
      // except a free text's, whose "／" belong to the prose
      // and stand inside its part (Issue #241 review), as on
      // screen.
      const styledParts = dailyCellStyledParts(day, column, ctx);
      const parts =
        item?.valueType === "text"
          ? styledParts
          : styledParts.flatMap((part) =>
              part.text.split("／").map((text, i) => ({
                text,
                style: part.style,
                badge: i === 0 ? (part.badge ?? null) : null,
              })),
            );
      return parts.length > 0
        ? `<span class="cell-vertical">${parts
            .map(
              (part) =>
                `<span class="v-strip${styleSuffix(part.style)}">${part.badge ? `${badgeHtml(part.badge)} ` : ""}${esc(part.text)}</span>`,
            )
            .join("")}</span>`
        : "";
    }
    if (column.lineBreakParts) {
      // One part per line (Issue #240), the way dutyLines
      // stands its lines: each part in its own block, and no
      // "／" between them. Every part carries the part-line
      // class, long ones too: the class's rule in the
      // document's own stylesheet is the screen's fixed-table
      // treatment of a .seg-line — no one-line stand, and the
      // line wraps inside itself when it is wider than the
      // printed column, so a line never forces the column
      // (and the table) past the paper's width.
      return dailyCellStyledParts(day, column, ctx)
        .map(
          (part) =>
            `<div class="part-line${styleSuffix(part.style)}">${part.badge ? `${badgeHtml(part.badge)} ` : ""}${esc(part.text)}</div>`,
        )
        .join("");
    }
    // The joined drawing (Issue #240, decision 5): the parts
    // stand in spans of their own, so a part that fits the
    // printed column never breaks inside itself here either.
    return joinedCellHtml(day, column, ctx);
  }
  if (column.sourceKind === "duty") {
    if (dutyStandsVerticalOnPaper(column))
      return verticalHtml(dutyVerticalParts(day, column, ctx), true);
    return dutyLines(day, column, ctx)
      .map((line) => `<div>${esc(line)}</div>`)
      .join("");
  }
  if (column.verticalWriting) {
    const text = dayAttributeText(day);
    return text === "" ? "" : verticalHtml([text]);
  }
  return esc(dayAttributeText(day));
}

/**
 * An entry column's stacked lines as HTML. With `gather` — the
 * month table's (Issue #387) — the leaves of one time and
 * classification print in one line, each name in its own frame and
 * style, as the screen's month table draws them. `cellLines` counts
 * the cell's lines, the spanning ones included.
 */
function stackedLinesHtml(
  lines: RichPrintLine[],
  ctx: PrintContext,
  lineClass: string,
  gather: boolean,
  cellLines = lines.length,
): string {
  const names = nameMarkOf(ctx);
  const partsOf = (line: RichPrintLine) =>
    line.kind === "absence" && stringField(line.record, "kind") === "leave"
      ? personLineParts(line.record, ctx)
      : null;
  const groups = gather ? gatherLeaveLines(lines, partsOf, cellLines) : lines.map((line) => [line]);
  return groups
    .map((group) => {
      const line = group[0] as RichPrintLine;
      const parts = group.length > 1 ? partsOf(line) : null;
      if (!parts)
        return `<div class="${lineClass}${styleSuffix(line.style)}">${entryLineHtml(line.text, line.badge, line.style, names)}</div>`;
      const styles = group.map((member) => styleSuffix(member.style));
      const shared = styles.every((style) => style === styles[0]) ? styles[0] : "";
      const people = group
        .map(({ record, badge, style }, i) => {
          const staffId = stringField(record, "staffId");
          const name = staffId ? staffName(ctx, staffId) : "（不明）";
          return `<span class="leave-name${styles[i]}">${entryLineHtml(name, badge, style, names)}</span>`;
        })
        .join("・");
      const label =
        parts.label === ""
          ? ""
          : parts.bracketed
            ? `<span class="leave-label">（${esc(parts.label)}）</span>`
            : ` <span class="leave-label">${esc(parts.label)}</span>`;
      const time = TIME_PREFIX.exec(`${parts.time}＿`);
      const inner = time
        ? `<span class="entry-timed">${timeColumnHtml(time[1] as string)} <span class="entry-title">${people}${label}</span></span>`
        : `${esc(parts.time)}${people}${label}`;
      return `<div class="${lineClass} leave-gathered${shared}">${inner}</div>`;
    })
    .join("");
}

/** Whether a column's cells draw an entry covering several days
 *  across its days (Issue #267): an entry column — the event
 *  column, or an event-list item's — in either writing. A column
 *  in vertical writing draws the same pieces on its left edge,
 *  its labels and other lines standing as upright strips beside
 *  them. */
function isSpanColumn(column: ViewColumnRow, ctx: PrintContext): boolean {
  if (column.sourceKind === "event_category") return true;
  if (column.sourceKind !== "daily_item") return false;
  const item = ctx.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
  return item?.valueType === "event_list";
}

/** One span column's days: each day's entry lines, the spanning
 *  lines' keys, and each day's pieces from the shared model. */
interface SpanColumnPlan {
  lines: RichPrintLine[][];
  keys: (string | null)[][];
  pieces: SpanPiece[][];
}

function spanColumnPlan(
  days: RangeDay[],
  column: ViewColumnRow,
  columns: ViewColumnRow[],
  ctx: PrintContext,
): SpanColumnPlan {
  const lines = days.map((day) => entryRichLines(day, column, columns, ctx, true));
  const keys = lines.map((dayLines) =>
    dayLines.map((line) =>
      lineSpanPeriod(line.kind, line.members) ? lineSpanKey(line.kind, line.members) : null,
    ),
  );
  const items: SpanItem[][] = lines.map((dayLines) =>
    dayLines.flatMap((line) => {
      const period = lineSpanPeriod(line.kind, line.members);
      return period ? [{ key: lineSpanKey(line.kind, line.members), period }] : [];
    }),
  );
  return {
    lines,
    keys,
    pieces: spanPiecesForDates(
      days.map((d) => d.date),
      items,
    ),
  };
}

/** A lane's step across the cell's left edge: 8px for the line
 *  and the arrow, a frame's width for the frame. */
function spanLaneLeft(style: SpanStyle, lane: number): string {
  return style === "frame" ? `calc(2px + ${lane} * 1.7em)` : `${2 + lane * 8}px`;
}

function spanGutter(style: SpanStyle, lanes: number): string {
  return style === "frame" ? `calc(4px + ${lanes} * 1.7em)` : `${4 + lanes * 8}px`;
}

/** The classes that say where a piece stands in its period. */
function spanPieceClasses(piece: SpanPiece, style: SpanStyle): string {
  const last = piece.shownIndex === piece.shownCount - 1;
  // An arrow's first shown day anchors its shaft under the label
  // (Issue #312), so a period starting before the table uses
  // span-head instead of span-cut-head (whose upward dotted stub
  // would reach into the label text).
  const arrowHead = style === "arrow" && piece.shownIndex === 0;
  return [
    piece.isStart || arrowHead ? " span-head" : "",
    piece.isEnd ? " span-tail" : "",
    !arrowHead && piece.shownIndex === 0 && piece.startsBefore ? " span-cut-head" : "",
    last && piece.endsAfter ? " span-cut-tail" : "",
  ].join("");
}

/**
 * One span cell as printed (Issue #267, 論点6): the day's pieces
 * of the spanning lines drawn down the cell's left edge in their
 * lanes — the line, the arrow or the frame the school chose, the
 * frame standing its share of the name in vertical writing — the
 * labels the drawing writes (the period on the first day, …) at
 * the head of the cell, and the day's other lines under them, so
 * nothing the drawing carries covers another line. The cell
 * keeps room for its lanes on the left.
 */
function spanCellHtml(
  style: SpanStyle,
  dayLines: RichPrintLine[],
  dayKeys: (string | null)[],
  pieces: SpanPiece[],
  track: number,
  day: number,
  lineClass: string,
  vertical: boolean,
  ctx: PrintContext,
  gatherLeaves: boolean,
): { attrs: string; inner: string } {
  const names = nameMarkOf(ctx);
  const pieceByKey = new Map(pieces.map((p) => [p.key, p]));
  const indexed = dayLines.map((line, i) => ({ line, key: dayKeys[i] ?? null }));
  const { spans, rest } = spanLinesFirst(indexed, (entry) =>
    entry.key !== null ? pieceByKey.get(entry.key)?.lane : undefined,
  );
  const lanes = spanLaneCount(pieces);
  let frameHeight = 0;
  const segments = spans
    .map(({ line, key }) => {
      const piece = pieceByKey.get(key as string) as SpanPiece;
      const own = line.style.textColor ? ENTRY_TEXT_COLOR_HEX[line.style.textColor] : null;
      const color = spanColor(piece.lane, own);
      const chunk = style === "frame" ? spanFrameText(piece, line.text) : "";
      // 案B writes no label: the line's badge stands in the frame
      // on its first shown day, before the name (Issue #267
      // review), so the frame keeps room for it too.
      const badge = chunk && piece.shownIndex === 0 && line.badge ? line.badge : null;
      const mark =
        piece.shownIndex === 0
          ? (line.style.cancelled ? CANCEL_MARK : "") +
            (line.style.movement ? `<small>${esc(line.style.movement.label)}</small>` : "")
          : "";
      const badgeChars =
        (badge ? Array.from(badge.label).length + 1 : 0) +
        (mark ? (line.style.cancelled ? 3 : 0) + (line.style.movement?.label.length ?? 0) : 0);
      if (style === "frame") {
        frameHeight = Math.max(
          frameHeight,
          Math.ceil((Array.from(chunk).length + badgeChars) / piece.shownCount),
        );
        if (piece.shownIndex !== 0) return "";
        const bounds = spanFrameBounds(piece, track, day);
        const copies = spanFrameCopies(piece)
          .map((i) => {
            // The frame's name gets its 【名前】 frame too (Issue
            // #317) when its chunk carries the whole mark.
            const name = titleHtml(i ? line.text : chunk, names);
            return `<span class="span-frame-text">${i ? "" : (badge ? badgeHtml(badge) : "") + mark}${line.style.cancelled ? `<s>${name}</s>` : name}</span>`;
          })
          .join("");
        return `<div class="span-seg span-seg-frame ${piece.startsBefore ? "span-cut-head" : "span-head"} ${piece.endsAfter ? "span-cut-tail" : "span-tail"}" style="left:${bounds.left};top:${bounds.top};bottom:${bounds.bottom};color:${color}" title="${esc(spanAccessibleText(piece, line.text))}"><span class="span-frame-flow">${copies}</span></div>`;
      }
      const origin =
        style === "arrow" && piece.shownIndex === 0
          ? `;top:anchor(--arrow-${piece.lane} bottom,3px)`
          : "";
      return `<div class="span-seg span-seg-${style}${spanPieceClasses(piece, style)}" style="left:${spanLaneLeft(style, piece.lane)};color:${color}${origin}" title="${esc(spanAccessibleText(piece, line.text))}"></div>`;
    })
    .join("");
  const labels = spans
    .map(({ line, key }) => {
      const piece = pieceByKey.get(key as string) as SpanPiece;
      const label = spanLabel(style, piece, line.text);
      if (!label) return "";
      const own = line.style.textColor ? ENTRY_TEXT_COLOR_HEX[line.style.textColor] : null;
      const tag = vertical ? "span" : "div";
      if (style === "arrow")
        return `<${tag} class="${vertical ? "v-strip " : ""}span-label${styleSuffix(line.style)}" style="--lane:${piece.lane};--origin:--arrow-${piece.lane};--span-color:${spanColor(piece.lane, own)}">${entryLineHtml(label.text, line.badge, line.style, names)}</${tag}>`;
      return `<${tag} class="${vertical ? "v-strip " : ""}span-label${label.quiet ? " span-label-quiet" : ""}${styleSuffix(line.style)}"><span class="span-dot" style="color:${spanColor(piece.lane, own)}"></span>${entryLineHtml(label.text, label.quiet ? null : line.badge, line.style, names)}</${tag}>`;
    })
    .join("");
  const restHtml = vertical
    ? rest
        .map(
          ({ line }) =>
            `<span class="v-strip${styleSuffix(line.style)}">${entryLineHtml(line.text, line.badge, line.style, names)}</span>`,
        )
        .join("")
    : stackedLinesHtml(
        rest.map(({ line }) => line),
        ctx,
        lineClass,
        gatherLeaves,
        dayLines.length,
      );
  // A column in vertical writing (Issue #241) stands the labels
  // and the other lines as upright strips side by side, the
  // labels first, as its cells always stand their lines.
  const wrap = (html: string): string =>
    vertical && html !== "" ? `<span class="cell-vertical">${html}</span>` : html;
  if (lanes === 0) return { attrs: "", inner: wrap(restHtml) };
  const height = frameHeight > 0 ? `;height:calc(${frameHeight} * 0.9em + 10px)` : "";
  return {
    attrs: ` class="span-cell span-${style}" style="padding-left:${spanGutter(style, lanes)}${height}${style === "frame" ? `;anchor-name:${spanAnchor(track, day)}` : style === "arrow" ? `;--gutter:${spanGutter(style, lanes)}` : ""}"`,
    inner: `${segments}${wrap(`${labels}${restHtml}`)}`,
  };
}

/** One daily_item cell's joined value as printed — the
 *  screen's SegmentedText (client/src/cellText.tsx) drawn the
 *  same way: the value split at its "／"s, each part in a span
 *  of its own, a <wbr> before every part after the first, and
 *  the "／" itself inside the part before it, in a part-sep
 *  span the stylesheet draws quieter. A part up to
 *  PART_LINE_MAX carries the part class and a longer one
 *  part-long, and the stylesheet gives both the screen's
 *  fixed-table treatment: a part stands as its own box,
 *  capped at the column's width, so a part that fits the
 *  printed column moves whole to the next line — the column
 *  breaks after a "／", never inside a grade or a time
 *  (Issue #240, decision 5) — and a part wider than the
 *  column wraps inside its own box instead of forcing the
 *  table past the paper's width. A value of a single part
 *  stands in its span too (Issue #240, re-review): with no
 *  span the wrap rule never reaches it, and a long unbroken
 *  run of digits in a cell of its own would hold the printed
 *  table past the paper's width on its least width. */
function joinedCellHtml(day: RangeDay, column: ViewColumnRow, ctx: PrintContext): string {
  // The segments are the styled parts split at their own
  // "／" as well (Issue #250): a grouped run's text joins its
  // groups with them, and the printed cell segments there
  // exactly as it always did — each segment in its part's
  // style, and the "／" between segments in the segment
  // before it, unstyled: the separator takes no colour, as
  // on screen.
  const segments = dailyCellStyledParts(day, column, ctx).flatMap((part) =>
    part.text.split("／").map((text, i) => ({
      text,
      style: part.style,
      badge: i === 0 ? (part.badge ?? null) : null,
    })),
  );
  return segments
    .map((segment, i) => {
      const sep = i < segments.length - 1 ? '<span class="part-sep">／</span>' : "";
      const cls = segment.text.length <= PART_LINE_MAX ? "part" : "part-long";
      const badge = segment.badge ? `${badgeHtml(segment.badge)} ` : "";
      return `${i > 0 ? "<wbr>" : ""}<span class="${cls}${styleSuffix(segment.style)}">${badge}${esc(segment.text)}${sep}</span>`;
    })
    .join("");
}

/**
 * One cell's text as printed (Issue #48): the same lines
 * cellHtml wraps in the document — composed by the same
 * entryLines / dailyCellText / dutyLines / dayAttributeText, so
 * the snapshot's text cannot drift from the document's — joined
 * by newlines into the one string the version diff compares. The
 * leaves the month table gathers into one line (Issue #387) stay
 * one a line here: the gathering is the drawing's alone, so it is
 * no difference from a version issued before it.
 */
export function cellText(
  day: RangeDay,
  column: ViewColumnRow,
  columns: ViewColumnRow[],
  ctx: PrintContext,
): string {
  if (column.sourceKind === "event_category") {
    return entryLines(day, column, columns, ctx).join("\n");
  }
  if (column.sourceKind === "daily_item") {
    const item = ctx.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
    if (item?.valueType === "event_list") {
      return entryLines(day, column, columns, ctx).join("\n");
    }
    return dailyCellText(day, column, ctx);
  }
  if (column.sourceKind === "duty") {
    return dutyLines(day, column, ctx).join("\n");
  }
  return dayAttributeText(day);
}

/**
 * One day's full printed text for the month calendar (Issue
 * #49): the screen grid's cell, composed the way CalendarGrid
 * composes it (client/src/CalendarGrid.tsx) — the day's events
 * as their lines (a provisional entry by its placeholder text,
 * as the grid reads it), then the day's absences by theirs,
 * then one compact line for each symbol / boolean daily item
 * among the view's columns (「給食：○」). The composition is
 * the day's, not the columns': an absence prints whatever
 * columns the view carries, and what the grid leaves to the
 * day detail — the longer daily values, the duties, the day
 * attributes — the calendar document leaves out too. ALL of
 * the lines print: paper cannot be clicked open, so the
 * grid's entry cap (「他○件」) has no print form and nothing
 * is hidden. A spanning entry stands on every day it covers,
 * as the rows tables list it — print has no spanning bars.
 * The snapshot's calendar cell (snapshot.ts) carries this
 * same text, so the version diffs compare what the calendar
 * printed.
 */
export function calendarDayText(
  day: RangeDay,
  columns: ViewColumnRow[],
  ctx: PrintContext,
): string {
  return calendarDayStyledLines(day, columns, ctx)
    .map((line) => `${line.prefix ?? ""}${line.text}`)
    .join("\n");
}

/** The calendar day's lines with their styles (Issue #250):
 *  the entry lines in their records' styles, and each daily
 *  one-liner as its styled parts under the item's name, which
 *  itself stands unstyled in the prefix. */
export function calendarDayStyledLines(
  day: RangeDay,
  columns: ViewColumnRow[],
  ctx: PrintContext,
): StyledPrintLine[] {
  const entries = [
    ...day.events.map((event) => ({
      kind: "event" as const,
      record: event,
      text: provisionalTemplateOf(event, ctx)
        ? provisionalLineText(event, ctx)
        : `${printedEventTimeText(event, ctx)}${eventTitle(event)}`,
    })),
    ...absenceLineEntries(day.absences, ctx, day.date).map((entry) => ({
      kind: "absence" as const,
      record: entry.record,
      text: entry.text,
    })),
  ];
  const lines: StyledPrintLine[] = applyEntryOrder(
    entries,
    (entry) => ({ kind: entry.kind, id: stringField(entry.record, "id") ?? "" }),
    day.entryOrder,
    (entry) => clockStartMinutes(entry.record["time"]),
  ).map((entry) => ({
    text: entry.text,
    style: recordStyle(entry.record),
    badge: recordBadge(entry.record, ctx),
  }));
  for (const column of columns) {
    if (column.sourceKind !== "daily_item") continue;
    const item = ctx.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
    if (!item || (item.valueType !== "symbol" && item.valueType !== "boolean")) continue;
    // The calendar's line is a one-liner, as the screen's
    // grid composes it: a column that stands its parts one
    // per line in the tables joins them here with "／", so
    // no part stands as a line of its own without the item's
    // name before it (Issue #240, review).
    // Split at a part's own "／" too, so every separator of
    // the line stands unstyled between styled segments.
    const parts = dailyCellStyledParts(day, { ...column, lineBreakParts: false }, ctx).flatMap(
      (part) =>
        part.text.split("／").map((text, i) => ({
          text,
          style: part.style,
          badge: i === 0 ? (part.badge ?? null) : null,
        })),
    );
    if (parts.length > 0) {
      lines.push({
        text: parts.map((p) => p.text).join("／"),
        style: (parts[0] as StyledPrintLine).style,
        prefix: `${item.name}：`,
        parts,
      });
    }
  }
  return lines;
}

/** The school year (April start) a date belongs to. */
function schoolYearOf(date: string): number {
  const year = Number(date.slice(0, 4));
  return Number(date.slice(5, 7)) >= 4 ? year : year - 1;
}

/** "2026-11-16" → 「2026年11月16日」. */
function dateText(date: string): string {
  return `${date.slice(0, 4)}年${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
}

/** A span as the week table's header names it: the first day
 *  in full, the last day shortened while it stays in the same
 *  year （例：2026年11月16日〜11月22日）. */
function spanText(from: string, to: string): string {
  if (from.slice(0, 4) === to.slice(0, 4)) {
    return `${dateText(from)}〜${Number(to.slice(5, 7))}月${Number(to.slice(8, 10))}日`;
  }
  return `${dateText(from)}〜${dateText(to)}`;
}

/**
 * The period the document's header names (Issue #49): a week
 * table names its span, a year table its school year, the
 * month-shaped layouts their month, as before.
 */
function periodText(input: RenderPublicationInput): string {
  const layout = input.range.view.layout;
  if (layout === "week_rows") return spanText(input.range.from, input.range.to);
  if (layout === "year_columns") return `${schoolYearOf(input.range.from)}年度`;
  return `${input.targetMonth.slice(0, 4)}年${Number(input.targetMonth.slice(5, 7))}月`;
}

const WEEKDAY_ORDER: Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** The weekday the calendar's weeks start on, read from the
 *  view's layout params the way the screen grid reads them
 *  (client/src/lib.ts gridWeekStart): a weekday code, or a
 *  JavaScript day number; Monday when nothing usable is said. */
function gridWeekStartOf(view: RangeResult["view"]): Weekday {
  const raw = view.layoutParams?.["weekStart"];
  if (typeof raw === "string" && (WEEKDAY_ORDER as string[]).includes(raw)) {
    return raw as Weekday;
  }
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= 7) {
    return WEEKDAY_ORDER[raw % 7] as Weekday;
  }
  return "mon";
}

const FONT_SIZES: Record<PublicationPrintSettings["fontScale"], string> = {
  small: "9px",
  medium: "10.5px",
  large: "12px",
};

const PAPER_MM: Record<PublicationPrintSettings["paper"], { short: number; long: number }> = {
  A4: { short: 210, long: 297 },
  A3: { short: 297, long: 420 },
};

/**
 * The columns whose entry lines take the narrow (stacked
 * time) form on paper (Issue #212). Paper cannot measure its
 * cells the way the screens' observer does, and a CSS
 * container query is not available either — review measured
 * its size containment crushing an auto-laid column here
 * just as on the screens — so the renderer decides from what
 * generation knows: the printable width (the paper, the
 * orientation, the margins), halved for the two-column
 * layout and divided by the twelve month blocks of the year
 * table, the date column's box (the stylesheet's 92px, its
 * padding and a border: 101px, measured), and each column's
 * own widthHint. A column without a hint is estimated at an
 * equal share of what the date column and the hinted columns
 * leave: auto layout in fact shares by content, so the
 * estimate can be off — either way the line keeps its hanging
 * indent and its titles aligned, and only the time column's
 * width differs.
 */
function narrowEntryColumnIds(
  columns: ViewColumnRow[],
  printSettings: PublicationPrintSettings,
  layout: string,
): Set<string> {
  const paper = PAPER_MM[printSettings.paper];
  const printableMm =
    (printSettings.orientation === "landscape" ? paper.long : paper.short) -
    2 * printSettings.marginMm;
  let tablePx = printableMm * (96 / 25.4);
  if (layout === "two_column") tablePx = (tablePx - 12) / 2;
  if (layout === "year_columns") tablePx = tablePx / 12;
  const hintedTotal = columns.reduce((sum, column) => sum + (column.widthHint ?? 0), 0);
  const unhinted = columns.filter((column) => !column.widthHint);
  const share = unhinted.length > 0 ? (tablePx - 101 - hintedTotal) / unhinted.length : 0;
  const narrow = new Set<string>();
  for (const column of columns) {
    const contentPx = (column.widthHint ?? share) - 9;
    if (contentPx < 153) narrow.add(column.id);
  }
  return narrow;
}

/** The width under which a narrowed column turns upright on
 *  paper: the screens' shared floor (COLUMN_WIDTH_FLOOR,
 *  client/src/columnWidth.ts), kept the same here. */
const UPRIGHT_UNDER_PX = 80;

/** Whether a duty column's holders stand in vertical writing on
 *  paper — the screens' rule (columnStandsVertical, Issue #384):
 *  a column put in vertical writing, or one a person has
 *  narrowed under the shared floor. */
function dutyStandsVerticalOnPaper(column: ViewColumnRow): boolean {
  if (column.verticalWriting) return true;
  return column.widthHint != null && column.widthHint < UPRIGHT_UNDER_PX;
}

/** Whether a column's heading stands in vertical writing on
 *  paper — the screens' rule (Issue #241 論点2), in the
 *  renderer's own terms: a column in vertical writing, a
 *  narrowed duty column with its holders (Issue #384), or a
 *  short-value column (○ × and one-letter codes, an item
 *  without targets or grade lunch) a person has narrowed under the shared
 *  floor of 80px. The heading stands upright so it still
 *  reads at that width, while the column's values stay
 *  horizontal; widening the column stands it down again. */
function headingStandsVerticalOnPaper(column: ViewColumnRow, ctx: PrintContext): boolean {
  if (column.verticalWriting) return true;
  if (column.sourceKind === "duty") return dutyStandsVerticalOnPaper(column);
  if (column.widthHint == null || column.widthHint >= UPRIGHT_UNDER_PX) return false;
  const item = ctx.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
  return (
    item !== undefined &&
    (item.valueType === "symbol" || item.valueType === "code" || item.valueType === "boolean") &&
    item.targetGroupId == null &&
    (item.targetPlatformAxis == null || isGradeLunch(item))
  );
}

/**
 * Renders the issued document. The @page rule carries the print
 * settings (paper, orientation, margins) and the page-number
 * footer (DESIGN schedule 9.1); the header block carries the
 * school name, the issued period and the version label, so any
 * printed copy names the version it belongs to.
 */
export function renderPublicationDocument(input: RenderPublicationInput): string {
  const { range, printSettings, context: ctx } = input;
  const columns = [...range.view.columns].sort((a, b) => a.sort - b.sort);
  const periodLabel = periodText(input);
  const publishedText = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(input.publishedAt);
  const schoolName = input.schoolName ?? "行事予定";
  const narrowColumns = narrowEntryColumnIds(columns, printSettings, range.view.layout);

  const head = columns
    .map((column) => {
      const verticalHead = headingStandsVerticalOnPaper(column, ctx);
      return `<th scope="col"${verticalHead ? ' class="col-vertical"' : ""}${column.widthHint ? ` style="width:${column.widthHint}px"` : ""}>${
        verticalHead
          ? `<span class="v-head">${esc(columnLabel(column, ctx))}</span>`
          : esc(columnLabel(column, ctx))
      }</th>`;
    })
    .join("");
  // The span drawing (Issue #267, 論点6): the rows tables — the
  // month and week rows — draw an entry covering several days
  // across its days, as the school chose. The two-column
  // student table and the year table keep the repetition, as
  // their screens do (論点2).
  const spanStyle = ctx.spanStyle;
  // The month table alone gathers its leaves (Issue #387), as its
  // screen does.
  const gatherLeaves = range.view.layout === "month_rows";
  const tableHtml = (days: RangeDay[], drawSpans = false): string => {
    const plans = new Map<string, SpanColumnPlan>();
    if (drawSpans && spanStyle) {
      for (const column of columns) {
        if (isSpanColumn(column, ctx)) {
          plans.set(column.id, spanColumnPlan(days, column, columns, ctx));
        }
      }
    }
    const rows = days
      .map((day, dayIndex) => {
        const mark = dayMark(day, ctx);
        const cells = columns
          .map((column, track) => {
            const plan = plans.get(column.id);
            if (plan && spanStyle) {
              const cell = spanCellHtml(
                spanStyle,
                plan.lines[dayIndex] ?? [],
                plan.keys[dayIndex] ?? [],
                plan.pieces[dayIndex] ?? [],
                track,
                dayIndex,
                narrowColumns.has(column.id) ? "entry-line entry-narrow" : "entry-line",
                column.verticalWriting === true,
                ctx,
                gatherLeaves,
              );
              return `<td${cell.attrs}>${cell.inner}</td>`;
            }
            return `<td>${cellHtml(day, column, columns, ctx, narrowColumns, gatherLeaves)}</td>`;
          })
          .join("");
        return `<tr${mark.closed ? ' class="closed"' : ""}><th scope="row" class="date-cell kind-${mark.kind}"><span class="date-num">${Number(day.date.slice(8, 10))}</span>${weekdaySpan(day.date, ctx)}${mark.sub ? `<span class="date-sub">${esc(mark.sub)}</span>` : ""}</th>${cells}</tr>`;
      })
      .join("\n");
    return `<table>
<thead><tr><th scope="col" class="date-cell">日</th>${head}</tr></thead>
<tbody>
${rows}
</tbody>
</table>`;
  };

  // The year table (L3, Issue #49): one wide table — the
  // twelve month blocks of the school year side by side, rows
  // aligned on the day of the month, each block carrying its
  // month heading and the view's columns; a date that does not
  // exist (February 30th) stands blank. The screen's YearTable
  // drawn for paper.
  const yearTableHtml = (): string => {
    const byDate = new Map(range.days.map((day) => [day.date, day]));
    const year = schoolYearOf(range.from);
    const blocks = Array.from({ length: 12 }, (_, i) => {
      const month = ((3 + i) % 12) + 1;
      return { year: month >= 4 ? year : year + 1, month };
    });
    const headRow1 = blocks
      .map(
        (block) =>
          `<th colspan="${columns.length + 1}" class="year-month-head">${block.month}月</th>`,
      )
      .join("");
    const headRow2 = blocks.map(() => `<th scope="col" class="date-cell">日</th>${head}`).join("");
    const bodyRows = Array.from({ length: 31 }, (_, r) => {
      const dayNum = r + 1;
      const cells = blocks
        .map((block) => {
          const date = `${block.year}-${String(block.month).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}`;
          const day = byDate.get(date);
          if (!day) {
            return `<th scope="row" class="date-cell no-date"></th>${columns.map(() => `<td class="no-date"></td>`).join("")}`;
          }
          const mark = dayMark(day, ctx);
          const dateCell = `<th scope="row" class="date-cell kind-${mark.kind}${mark.closed ? " closed" : ""}"><span class="date-num">${dayNum}</span>${weekdaySpan(day.date, ctx)}${mark.sub ? `<span class="date-sub">${esc(mark.sub)}</span>` : ""}</th>`;
          return (
            dateCell +
            columns
              .map((column) => `<td>${cellHtml(day, column, columns, ctx, narrowColumns)}</td>`)
              .join("")
          );
        })
        .join("");
      return `<tr>${cells}</tr>`;
    }).join("\n");
    return `<table class="year-table">\n<thead><tr>${headRow1}</tr><tr>${headRow2}</tr></thead>\n<tbody>\n${bodyRows}\n</tbody>\n</table>`;
  };

  // The month calendar (L4, Issue #49): week rows × weekday
  // columns, the week starting where the view's layout params
  // start it, as the screen grid does. Each cell carries the
  // day number, the day's mark words, and ALL of the day's
  // entry lines (calendarDayText) — no 「他○件」: paper
  // cannot be clicked, so nothing is capped away. The cells
  // padding the first and last weeks belong to the neighbouring
  // months, outside the issued period: they stand blank but
  // for their day number.
  const calendarGridHtml = (): string => {
    const start = gridWeekStartOf(range.view);
    const byDate = new Map(range.days.map((day) => [day.date, day]));
    const firstCell = weekStartOf(range.from, start);
    const lastCell = addDays(weekStartOf(range.to, start), 6);
    const startIndex = WEEKDAY_ORDER.indexOf(start);
    const order = [...WEEKDAY_ORDER.slice(startIndex), ...WEEKDAY_ORDER.slice(0, startIndex)];
    const headCells = order
      .map(
        (weekday) =>
          `<th scope="col" class="cal-weekday${ctx.weekendColor === false ? "" : weekday === "sat" ? " wd-sat" : weekday === "sun" ? " wd-sun" : ""}">${WEEKDAY_LABELS[weekday]}</th>`,
      )
      .join("");
    const weeks: string[] = [];
    for (let cursor = firstCell; cursor <= lastCell; cursor = addDays(cursor, 7)) {
      const cells: string[] = [];
      for (let i = 0; i < 7; i++) {
        const date = addDays(cursor, i);
        const day = byDate.get(date);
        if (!day) {
          cells.push(
            `<td class="cal-cell outside"><div class="cal-date">${Number(date.slice(8, 10))}</div></td>`,
          );
          continue;
        }
        const mark = dayMark(day, ctx);
        const lines = calendarDayStyledLines(day, columns, ctx).filter((line) => line.text !== "");
        cells.push(
          `<td class="cal-cell kind-${mark.kind}${mark.closed ? " closed" : ""}"><div class="cal-date">${Number(day.date.slice(8, 10))}</div>${mark.sub ? `<div class="cal-sub">${esc(mark.sub)}</div>` : ""}${lines.map((line) => `<div class="cal-entry">${styledCalendarLineHtml(line, nameMarkOf(ctx))}</div>`).join("")}</td>`,
        );
      }
      weeks.push(`<tr>${cells.join("")}</tr>`);
    }
    return `<table class="calendar-grid">\n<thead><tr>${headCells}</tr></thead>\n<tbody>\n${weeks.join("\n")}\n</tbody>\n</table>`;
  };

  // The two-column layout (Issue #46): the month stands as two
  // half-month tables side by side — the paper form of the
  // student table — and the month's accompanying notes （生活
  // 目標・健康目標） head the document, as they head the screen.
  // Every other layout keeps the single table it has always had,
  // and the notes stay a two-column header: they are the student
  // table's accompanying information.
  const layout = range.view.layout;
  let monthNotesHtml = "";
  let tableSection: string;
  if (layout === "two_column") {
    const note = range.monthNotes.find((n) => n.month === input.targetMonth) ?? null;
    const goals: string[] = [];
    if (note?.lifeGoal)
      goals.push(`<div><span class="goal-label">生活目標</span>${esc(note.lifeGoal)}</div>`);
    if (note?.healthGoal)
      goals.push(`<div><span class="goal-label">健康目標</span>${esc(note.healthGoal)}</div>`);
    monthNotesHtml =
      goals.length > 0 ? `<section class="month-notes">${goals.join("")}</section>` : "";
    const half = Math.ceil(range.days.length / 2);
    tableSection = `<div class="two-column">${tableHtml(range.days.slice(0, half))}${tableHtml(range.days.slice(half))}</div>`;
  } else if (layout === "year_columns") {
    tableSection = yearTableHtml();
  } else if (layout === "calendar_grid") {
    tableSection = calendarGridHtml();
  } else {
    tableSection = tableHtml(range.days, true);
  }

  // The undecided section names the issued period's own
  // undecided events: a month version's month, a week version's
  // spanned months, a year version's whole year — plus the
  // ones that name no month at all, as before.
  const fromMonth = range.from.slice(0, 7);
  const toMonth = range.to.slice(0, 7);
  const undecided = range.undecided.filter(
    (group) => group.month === null || (group.month >= fromMonth && group.month <= toMonth),
  );
  const undecidedHtml =
    undecided.length > 0
      ? `<section class="undecided"><h2>${fromMonth === toMonth ? "その月の未定" : "未定の行事"}</h2><ul>${undecided
          .flatMap((group) =>
            group.events.map((event) => {
              // An undecided entry's title prints in its style
              // too (Issue #250); the precision note after it
              // is the document's own, unstyled.
              const cls = styleClassOf(recordStyle(event));
              const content = entryLineHtml(
                eventTitle(event),
                null,
                recordStyle(event),
                nameMarkOf(ctx),
              );
              const title = cls ? `<span class="${cls}">${content}</span>` : content;
              return `<li>${title}（${event["datePrecision"] === "undecided" ? "時期未定" : "月のみ確定"}）</li>`;
            }),
          )
          .join("")}</ul></section>`
      : "";

  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<link rel="icon" type="image/svg+xml" href="${FAVICON_DATA_URI}">
<title>${esc(schoolName)} ${esc(periodLabel)} 行事予定表（${esc(input.versionLabel)}）</title>
<style>
@page {
  size: ${printSettings.paper} ${printSettings.orientation};
  margin: ${printSettings.marginMm}mm;
  @bottom-center { content: counter(page) " / " counter(pages); font-size: 9px; color: #555; }
}
body { font-family: "Hiragino Kaku Gothic ProN", "Hiragino Sans", "Noto Sans CJK JP", "Yu Gothic", sans-serif; font-size: ${FONT_SIZES[printSettings.fontScale]}; color: #111; margin: 0; }
header.print-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; border-bottom: 2px solid #333; padding-bottom: 4px; margin-bottom: 6px; }
header.print-head h1 { font-size: 1.5em; margin: 0; }
header.print-head .meta { text-align: right; white-space: nowrap; }
table { border-collapse: collapse; width: 100%; }
.two-column { display: flex; gap: 12px; align-items: flex-start; }
.two-column table { flex: 1 1 0; }
section.month-notes { border: 1px solid #999; padding: 4px 8px; margin-bottom: 6px; display: flex; flex-direction: column; gap: 2px; }
section.month-notes .goal-label { font-weight: 600; margin-right: 8px; }
th, td { border: 1px solid #999; padding: 2px 4px; vertical-align: top; text-align: left; }
thead th { background: #eee; }
tr.closed { background: #f3f4f6; }
.date-cell { white-space: nowrap; width: 92px; }
.date-num { display: inline-block; min-width: 2ch; padding: 0 6px; text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; }
.kind-sat .date-num, .kind-sat .date-weekday { color: #2563eb; }
.kind-holiday .date-num, .kind-holiday .date-weekday { color: #b91c1c; }
.date-sub { display: block; font-size: 0.85em; color: #555; white-space: normal; }
.entry-timed { display: inline-flex; flex-wrap: nowrap; align-items: baseline; column-gap: 6px; max-width: 100%; vertical-align: top; }
.entry-time { flex: none; width: 11ch; white-space: nowrap; font-variant-numeric: tabular-nums; }
.entry-title { flex: 1 1 0; min-width: 4em; overflow-wrap: anywhere; }
.entry-narrow .entry-time { width: 64px; }
.entry-narrow .entry-time-end { display: block; }
.cell-vertical { display: inline-flex; flex-wrap: wrap; gap: 2px; }
.cell-vertical-duty { flex-wrap: nowrap; }
.v-strip { writing-mode: vertical-rl; }
th.col-vertical .v-head { writing-mode: vertical-rl; }
.part-line { overflow-wrap: anywhere; }
.entry-color-red { color: #b91c1c; }
.entry-color-blue { color: #1d4ed8; }
.entry-color-green { color: #166534; }
.entry-color-orange { color: #c2410c; }
.entry-color-purple { color: #7e22ce; }
.entry-color-pink { color: #be185d; }
.entry-bold { font-weight: 700; }
.entry-badge { display: inline-block; border: 1px solid; border-radius: 6px; padding: 0 4px; font-size: 0.85em; line-height: 1.5; white-space: nowrap; }
.entry-badge-red { color: #b91c1c; border-color: #b91c1c; background: #fdecec; }
.entry-badge-blue { color: #1d4ed8; border-color: #1d4ed8; background: #e3ecfd; }
.entry-badge-green { color: #166534; border-color: #166534; background: #e2f2e5; }
.entry-badge-orange { color: #c2410c; border-color: #c2410c; background: #fdeee2; }
.entry-badge-purple { color: #7e22ce; border-color: #7e22ce; background: #f3e8fd; }
.entry-badge-pink { color: #be185d; border-color: #be185d; background: #fde7f1; }
/* A name keeps to its cell (Issue #379): whole while it fits, wrapped in its own frame only when wider. break-word, not the
   screen's anywhere: these columns size to their content, and anywhere would let them shrink until every name broke. */
.name-mark { box-sizing: border-box; max-width: 100%; white-space: normal; word-break: keep-all; overflow-wrap: break-word; baseline-source: first; }
.v-strip .name-mark, .span-frame-text .name-mark { max-width: none; white-space: nowrap; }
.name-mark-box, .name-mark-rounded, .name-mark-ellipse { display: inline-block; border: 1px solid; padding-inline: 4px; line-height: 1.35; margin-inline-end: 0.25em; vertical-align: baseline; }
.name-mark-box { border-radius: 0; }
/* Leaves of one time and classification in one line (Issue #387): the row breaks between names, and asks its column for no
   more than its widest name, as on screen. */
.leave-gathered { width: min-content; min-width: 100%; }
.leave-name, .leave-label { display: inline-block; max-width: 100%; baseline-source: first; }
.leave-name:not(:has(+ .leave-label)) .name-mark { margin-inline-end: 0; }
.name-mark-rounded { border-radius: 5px; }
.name-mark-ellipse { border-radius: 50%; padding-inline: 0.8em; }
.part, .part-long { display: inline-block; max-width: 100%; white-space: normal; overflow-wrap: anywhere; vertical-align: top; }
.part-sep { color: #555; }
th.year-month-head { text-align: center; font-size: 1.15em; }
.date-cell.closed { background: #f3f4f6; }
th.no-date, td.no-date { background: #fafafa; }
table.calendar-grid { table-layout: fixed; }
td.cal-cell { height: 68px; }
td.cal-cell.closed { background: #f3f4f6; }
td.cal-cell.outside { background: #fafafa; }
.cal-date { font-weight: 600; }
td.cal-cell.outside .cal-date { color: #aaa; font-weight: 400; }
.kind-sat .cal-date { color: #2563eb; }
.kind-holiday .cal-date { color: #b91c1c; }
.cal-sub { font-size: 0.85em; color: #555; }
.cal-weekday.wd-sat { color: #2563eb; }
.cal-weekday.wd-sun { color: #b91c1c; }
td.span-cell { position: relative; }
table:has(td.span-frame) { position: relative; anchor-scope: all; }
td.span-cell.span-frame { position: static; }
.span-frame-flow {
  width:100%;height:100%;display:flex;flex-flow:column wrap;
  align-content:flex-start;gap:2em 100%;overflow:hidden;
}
.span-frame-flow .span-frame-text {
  flex:none; width:100%; box-sizing:border-box;white-space:nowrap;
  text-align:start;writing-mode:vertical-rl;line-height:1.4;
}
td.span-arrow { anchor-scope: all; }
.span-arrow .span-label {
  anchor-name: var(--origin);
  width:fit-content;
  text-decoration:underline 2px var(--span-color);
  text-underline-offset: 0.18em;
}
.span-arrow .span-label:not(.v-strip) { margin-left:calc(2px + var(--lane) * 8px - var(--gutter)); }
.span-arrow .span-label:not(.v-strip):has(.entry-time) { anchor-name: none; }
.span-arrow .span-label:not(.v-strip) .entry-time { anchor-name: var(--origin); }
td.span-frame .span-seg-frame { z-index: 1; }
/* Mask day rules even when the printer omits backgrounds. */
.span-seg-frame::before { content: ""; position: absolute; inset: 0; z-index: -1; border-left: calc(1.5em - 3px) solid white; }
.span-seg { position: absolute; top: 0; bottom: 0; box-sizing: border-box; }
.span-seg.span-head { top: 3px; }
.span-seg.span-tail { bottom: 3px; }
.span-seg-line { width: 0; border-left: 4px solid currentColor; }
.span-seg-line.span-head { border-top-left-radius: 2px; border-top-right-radius: 2px; }
.span-seg-line.span-tail { border-bottom-left-radius: 2px; border-bottom-right-radius: 2px; }
.span-seg-arrow { width: 0; margin-left: 1px; border-left: 2px solid currentColor; }
.span-seg-arrow.span-tail::after { content: ""; position: absolute; bottom: -1px; left: -6px; border-left: 5px solid transparent; border-right: 5px solid transparent; border-top: 7px solid currentColor; }
.span-seg-line.span-cut-head, .span-seg-arrow.span-cut-head { top: 10px; }
.span-seg-line.span-cut-tail, .span-seg-arrow.span-cut-tail { bottom: 10px; }
.span-seg-line.span-cut-head::before, .span-seg-line.span-cut-tail::after, .span-seg-arrow.span-cut-head::before, .span-seg-arrow.span-cut-tail::after { content: ""; position: absolute; height: 10px; border-left-style: dotted; border-left-color: currentColor; }
.span-seg-line.span-cut-head::before, .span-seg-line.span-cut-tail::after { left: -4px; border-left-width: 4px; }
.span-seg-arrow.span-cut-head::before, .span-seg-arrow.span-cut-tail::after { left: -2px; border-left-width: 2px; }
.span-seg-line.span-cut-head::before, .span-seg-arrow.span-cut-head::before { top: -10px; }
.span-seg-line.span-cut-tail::after, .span-seg-arrow.span-cut-tail::after { bottom: -10px; }
.span-seg-frame { width: 1.5em; border-left: 1.5px solid currentColor; border-right: 1.5px solid currentColor; display: flex; justify-content: center; }
.span-seg-frame.span-head { border-top: 1.5px solid currentColor; border-top-left-radius: 4px; border-top-right-radius: 4px; }
.span-seg-frame.span-tail { border-bottom: 1.5px solid currentColor; border-bottom-left-radius: 4px; border-bottom-right-radius: 4px; }
.span-seg-frame.span-cut-head { border-top: 1.5px dashed currentColor; }
.span-seg-frame.span-cut-tail { border-bottom: 1.5px dashed currentColor; }
.span-frame-text { writing-mode: vertical-rl; font-size: 0.85em; line-height: 1.1; padding-top: 4px; color: #111; }
.span-frame-text .entry-badge { padding: 2px 0; margin-bottom: 2px; }
.span-label-quiet { font-size: 0.85em; color: #666; }
.span-dot { display: inline-block; width: 0; height: 0; margin-right: 3px; border: 2.5px solid currentColor; border-radius: 50%; vertical-align: 0.15em; }
section.undecided { margin-top: 10px; }
section.undecided h2 { font-size: 1.1em; margin: 0 0 4px; }
section.undecided ul { margin: 0; padding-left: 18px; }
</style>
</head>
<body>
<header class="print-head">
<h1>${esc(schoolName)} ${esc(periodLabel)} 行事予定表</h1>
<div class="meta"><div>${esc(input.viewName)}</div><div>版：${esc(input.versionLabel)}</div><div>発行：${esc(publishedText)}</div></div>
</header>
${monthNotesHtml}
${tableSection}
${undecidedHtml}
</body>
</html>
`;
}
