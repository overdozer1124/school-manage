import { entryMarks } from "@school-manage/calendar-types";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  applyEntryOrder,
  clockStartMinutes,
  gatherLeaveLines,
  isGradeLunch,
  isValidTimeString,
  spanColor,
  spanLabel,
  spanLinesFirst,
  timeToMinutes,
  type EntryRef,
  type SpanPiece,
} from "@school-manage/calendar-types";
import { ForbiddenError, UnauthorizedError, type ScheduleApi } from "./api";
import { AttachmentMark, attachmentMarkRecord } from "./AttachmentMark";
import {
  BadgeMark,
  EntryText,
  GatheredLeaveText,
  StyledPartsText,
  StyledVerticalParts,
} from "./cellText";
import { CellRosterPopup } from "./CellRosterPopup";
import { ClockDial } from "./ClockPicker";
import { entryNarrowRef } from "./entryNarrow";
import { DetailModal, type DetailTarget } from "./DetailModal";
import type { EventDragContext } from "./drag";
import { BadgeSelect, EntryStyleSwatches } from "./detail/EntryStyleFields";
import { eventValueInputOf, QuickPopover, type QuickPopoverTarget } from "./QuickPopover";
import { SpanSegment, entryColorHex, spanKeyOfLine, spanMarks, type SpanCellModel } from "./spans";
import {
  RequestForm,
  RequestMark,
  RequestsDialog,
  requestsForCell,
  type RequestFormTarget,
} from "./requests";
import { DeadlineTaskLine } from "./tasks";
import {
  absenceDisplayEntries,
  absenceLineText,
  axisEntries,
  gradeStageGroups,
  isDeadlineColumn,
  type GradeStageGroup,
  hasDailyBase,
  badgeDefinitionOf,
  columnLabel,
  dailyCellStyledParts,
  dayLabel,
  dailyValueBadgeIdOf,
  dailyValueForTarget,
  dailyValueStyleOf,
  dailyValueText,
  entryBadgeIdOf,
  entryStyleClassName,
  entryStyleOf,
  PLAIN_ENTRY_STYLE,
  type EntryStyle,
  eventTimeText,
  eventTitle,
  matchRoleByName,
  matchStaffByName,
  participantCandidates,
  personLineParts,
  type PersonLineParts,
  staffNameOf,
  plainDailyValue,
  provisionalLineText,
  provisionalTemplateOf,
  targetRefForTarget,
  templateForKind,
} from "./lib";
import type {
  BootstrapData,
  DailyValueData,
  DeadlineTaskData,
  EntryRequestData,
  EventValueData,
  ItemDefinitionData,
  KindTemplateData,
  RangeDayData,
  RoleData,
  TargetRefData,
  ViewColumnData,
} from "./types";

/** A daily value's display in the column's own writing
 *  (Issue #241): a column in vertical writing stands its
 *  parts as upright strips; any other column joins them the
 *  long-standing way, or stands them one per line in a
 *  line-break column (Issue #240). The parts arrive styled
 *  (Issue #250): each part is one value's — or one style
 *  run's — text, drawn in that value's colour and weight.
 *  In vertical writing a part splits at its own "／" into
 *  strips, as the joined text always did — except a free
 *  text's, whose "／" belong to the prose and stand inside
 *  its strip (Issue #241 review). The editors themselves
 *  never stand vertical — this is the display the cell rests
 *  at. */
function dailyDisplayText(column: ViewColumnData, day: RangeDayData, bootstrap: BootstrapData) {
  const parts = dailyCellStyledParts(day, column, bootstrap);
  const item = bootstrap.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
  return column.verticalWriting ? (
    <StyledVerticalParts parts={parts} split={item?.valueType !== "text"} />
  ) : (
    <StyledPartsText parts={parts} lineBreak={column.lineBreakParts} />
  );
}

/**
 * The editable cells of the rows table (Issue #35): select a cell
 * and typing starts input — no double-click — and Enter saves one
 * entry (DESIGN schedule 6.1 / 6.2). Entry cells save through the
 * platform relay by kind template (6.3.1): an event kind takes the
 * typed text as its title; a trip / leave kind takes it as the
 * person's name, matched against the staff master, and a name that
 * matches nobody is kept as free text (see buildFreeTextEntry).
 * Daily-value cells follow the item's value type (6.2-6). A failed
 * save never loses the typed text: the draft stays in the cell with
 * a notice, and a 403 puts the display back as it was.
 *
 * Which entries a column holds follows the data the view already
 * has: view columns carry no per-column kind binding in this
 * implementation. The event_category column takes events only
 * (Issue #174) — trips, deadlines and leave are entered from
 * their own columns — and shows events only (Issue #217): the
 * day's absences never stand here, in any view. An event_list
 * item column is bound to the kind template of the item's own
 * key (the 〆切 column to the deadline template, the 休暇 column
 * to the leave template), which is how the presets already name
 * them; the 職員動静 column is the one bundle — the absence
 * kinds except leave (Issue #217).
 *
 * A trip or leave whose person is not settled yet — a placeholder
 * name, or a trip known only by its title — is a provisional
 * entry: an event carrying the absence template's name as its
 * kindLabel (lib's provisionalTemplateOf). It lives in its kind's
 * column, read exactly as typed; the event column never shows
 * it, as it shows no absence (Issue #217, 論点1 (b)). Rewriting
 * a provisional entry with a roster name turns it into a real
 * absence (PR #75 review, 推奨 3; Araki's cases, 2026-11-16).
 * If the absence is registered but the provisional event cannot
 * be removed, the cell says so, closes the editor and re-reads,
 * leaving the provisional entry to be deleted by hand rather
 * than risking a duplicate absence (PR #75 re-review).
 */
export interface CellEditorContext {
  api: ScheduleApi;
  /** A write landed: the app re-reads the range. */
  onSaved(): void;
  /** A write met a 401: the app sends the person to login. */
  onUnauthorizedError(): void;
  /** The waiting staff requests this reader may see (Issue
   *  #266): their cells wear the request mark. Absent where the
   *  screen reads none. */
  requests?: EntryRequestData[];
  /** The tasks due in the shown period (Issue #380): the 〆切
   *  cells draw them under their entries. Absent on every table
   *  but a staff one. */
  tasks?: DeadlineTaskData[];
  /** Opens a task in the reader's task list. */
  onOpenTask?(id: string): void;
}

interface CellProps {
  day: RangeDayData;
  column: ViewColumnData;
  bootstrap: BootstrapData;
  editor: CellEditorContext;
  /** The tables' drag & drop moving (Issue #50), when the
   *  table carries it: event lines become grabbable. */
  drag?: EventDragContext | undefined;
  active: boolean;
  /** The character typed on the cell itself, seeding the draft. */
  seedText: string | null;
  onActivate(): void;
  /** Ends this cell's turn at input (Issue #173): the editor
   *  closes and the draft is dropped, as when the input moves
   *  to another cell. */
  onDeactivate(): void;
  /** One target's slice of the cell (the transposed table, Issue
   *  #45): the cell holds exactly this target's value — null is
   *  the value with no target. Undefined keeps the whole cell,
   *  every target at once, as the rows tables draw it. */
  targetId?: string | null;
  /** The view's showEventTime (Issue #191): false drops the
   *  time prefixes from the cell's lines — the events' and,
   *  since Issue #225, the absences' alike — titles only.
   *  Undefined — a caller that does not speak for a view — keeps
   *  the times, as every view that never said does. */
  showEventTime?: boolean;
  /** The cell's share of the span drawing (Issue #267), given by
   *  the rows tables: its spanning lines stand first, drawn as
   *  the school chose. Undefined keeps every line as a line —
   *  the year table, the two-column table and the day detail. */
  spanCell?: SpanCellModel | undefined;
  /** The staff month table's leave drawing (Issue #387): leaves of
   *  one time and classification stand in one line. */
  gatherLeaves?: boolean | undefined;
}

/**
 * Closes an open cell editor when the user presses outside the
 * active cell (Issue #173). The editor, the quick-entry popover
 * and the detail modal all render inside the active cell (marked
 * .cell-active), so a press anywhere else ends this cell's turn:
 * another cell's own click then takes over the activation, and a
 * press on the page around the table simply closes. Only the
 * primary button counts, so opening a context menu does not tear
 * the editor down.
 */
export function useCloseOnOutsidePointer(active: boolean, onClose: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!active) return;
    const handler = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest(".cell-active")) return;
      // The clock dial a time cell floats beside itself (Issue
      // #192) is portaled out of the table, so it is not inside
      // .cell-active — but a press on it is a press inside this
      // editor: choosing a time must not end the cell's turn.
      if (target.closest(".cell-clock-overlay")) return;
      // Likewise the dial a ClockPicker floats at the page root
      // (Issue #333) — the detail modal's time fields, rendered
      // inside the active cell, open theirs there.
      if (target.closest(".clock-picker-overlay")) return;
      // And the roster floated beside a name input (Issue #349):
      // checking a person must not end the cell's turn.
      if (target.closest(".cell-roster-overlay")) return;
      // A duty holder's name (Issue #358) opens its popup on the
      // click: closing here would move the name from under the
      // pointer first. The click itself ends this cell's turn.
      if (target.closest(".duty-holder")) return;
      // Likewise a date (Issue #404): its click leaves the page,
      // after the time editor's draft is saved.
      if (target.closest(".day-gantt-link")) return;
      // A press on another activatable cell must not close this
      // editor: closing re-renders the table before the mouse is
      // released, and the browser then delivers the click to the
      // row instead of the pressed cell, so the cell's own click
      // (which moves activation) never fires. Leave the close to
      // that click. Any element carrying a tabindex in these
      // tables is such a cell (td, .transposed-cell, timeline and
      // calendar cells) — but a tabindex of -1 is not a cell: the
      // app content wrapper carries one so the sidebar's Esc can
      // return focus to it (Issue #176), and a press there is an
      // ordinary press outside the editor.
      if (target.closest('[tabindex]:not([tabindex="-1"])')) return;
      // A press on a table wrap itself is its scrollbar (or its
      // own background): scrolling the table is not a press
      // outside the editor.
      if (
        target.classList.contains("rows-table-wrap") ||
        target.classList.contains("calendar-grid-wrap") ||
        target.classList.contains("timeline-wrap")
      )
        return;
      closeRef.current();
    };
    document.addEventListener("pointerdown", handler, true);
    return () => document.removeEventListener("pointerdown", handler, true);
  }, [active]);
}

/**
 * Commits the active time editor's draft before its cell loses
 * the turn (Issue #194): resolves true when the cell may close
 * (saved, cleared, or nothing to save) and false when it must
 * stay open — an invalid value, with the notice already shown,
 * or a save that did not land. Only one cell is active at a
 * time, so one slot serves every table: DailyCell registers the
 * combined guard of its time editors while it is active, and
 * the tables run it before an outside press or a move to
 * another cell ends the turn. Esc never runs it — Esc discards
 * (Issue #173).
 */
export type CellLeaveGuard = () => Promise<boolean>;

let activeLeaveGuard: CellLeaveGuard | null = null;

export function runActiveLeaveGuard(): Promise<boolean> {
  return activeLeaveGuard ? activeLeaveGuard() : Promise.resolve(true);
}

/** Whether a leave guard is registered at all: with none, the
 *  tables end and move the turn synchronously, exactly as
 *  before Issue #194 — only a time editor's commit needs the
 *  asynchronous path. */
export function hasActiveLeaveGuard(): boolean {
  return activeLeaveGuard !== null;
}

/**
 * Esc inside a cell editor (Issue #173): closes the editor and
 * gives the cell itself the focus back, so keyboard work can
 * continue from the cell. An Esc that only cancels an IME
 * conversion belongs to the conversion, not to the editor.
 */
export function closeOnEscape(e: ReactKeyboardEvent, onDeactivate: () => void) {
  if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
  e.preventDefault();
  e.stopPropagation();
  const cell = (e.currentTarget as HTMLElement).closest("td, .transposed-cell");
  onDeactivate();
  if (cell instanceof HTMLElement) cell.focus();
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value !== "" ? value : null;
}

function revisionOf(record: Record<string, unknown>): number | null {
  const value = record["revision"];
  return typeof value === "number" ? value : null;
}

let fallbackSeq = 0;
/** New platform records carry a client-made id (the platform's
 *  input schemas require one). */
export function newEntryId(): string {
  const cryptoObj = globalThis.crypto as Crypto | undefined;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") return cryptoObj.randomUUID();
  fallbackSeq += 1;
  return `entry-${Date.now()}-${fallbackSeq}`;
}

/**
 * Whether a keydown belongs to an IME rather than to the cell: a
 * conversion in progress reports key "Process", isComposing, or
 * the legacy keyCode 229. Such a keystroke must not seed a draft —
 * the romaji would stick as its first character while the rest
 * converts in the input — and its Enter confirms the conversion
 * instead of saving (PR #75 review).
 */
export function isImeKeyEvent(e: ReactKeyboardEvent): boolean {
  return e.key === "Process" || e.nativeEvent.isComposing || e.keyCode === 229;
}

/** Enter saves a cell's input only when it is a plain Enter, not
 *  the Enter that confirms an IME conversion. Every Enter handler
 *  in the cells goes through this one check. */
export function isCommitEnter(e: ReactKeyboardEvent): boolean {
  return e.key === "Enter" && !isImeKeyEvent(e);
}

/** The notice a failed save leaves in the cell. A 403 means the
 *  display goes back to what the server holds (Issue #35). */
function saveFailureNotice(cause: unknown): string {
  if (cause instanceof ForbiddenError) return "権限がありません。元の表示に戻しました";
  if (cause instanceof Error && cause.message) return `保存できませんでした：${cause.message}`;
  return "保存できませんでした";
}

// ---- entry cells ---------------------------------------------------

interface EntryPlan {
  templates: KindTemplateData[];
  primary: KindTemplateData | null;
  events: Record<string, unknown>[];
  absences: Record<string, unknown>[];
  /** An absence-family column （職員動静, or a column bound to a
   *  trip / leave template): its provisional entries read as
   *  typed, without the event title's kind suffix. */
  absenceFamily: boolean;
}

/** The school's leave template, if it has one: the absence kind
 *  Issue #217 took out of the 職員動静 bundle into a column of
 *  its own. */
function leaveTemplateOf(bootstrap: BootstrapData): KindTemplateData | null {
  return templateForKind(bootstrap, "absence", "leave");
}

/** The event kinds a sibling column of the same view claims as
 *  its own: a column bound to one event template (the 〆切 column
 *  to the deadline template) takes that kind's events, and the
 *  event column leaves them to it — no double display (Issue
 *  #217, 論点5). The plain event kind is never claimed: it is
 *  the event column's own. */
function claimedEventKinds(column: ViewColumnData, bootstrap: BootstrapData): Set<string> {
  const claimed = new Set<string>();
  const view = bootstrap.views.find((v) => v.id === column.viewDefinitionId);
  if (!view) return claimed;
  for (const sibling of view.columns) {
    if (sibling.id === column.id || sibling.sourceKind !== "daily_item") continue;
    const item = bootstrap.itemDefinitions.find((i) => i.id === sibling.itemDefinitionId);
    if (!item || item.valueType !== "event_list") continue;
    const bound =
      bootstrap.kindTemplates.find((t) => t.key === item.key || t.kindCode === item.key) ?? null;
    if (bound?.subjectKind === "event" && bound.kindCode !== "event") claimed.add(bound.kindCode);
  }
  return claimed;
}

/** The events the event column shows: the day's events narrowed
 *  the way Issue #217 settled. No provisional entries — they are
 *  absences not yet settled, and stand in their absence column —
 *  and no event whose kind a sibling column of the same view
 *  claims as its own (a deadline, where the view carries a 〆切
 *  column; 論点5). Absences are not events and are never among
 *  them. Shared by the entry cells' plan below and the read-only
 *  tables' text lines (RowsTable's TableBodyCell), so the two
 *  renderings of the one column cannot drift apart: a read-only
 *  table — the public screen, the calendar's day detail — follows
 *  the same rule as the editable one (Issue #217 review). */
export function eventColumnEvents(
  day: RangeDayData,
  column: ViewColumnData,
  bootstrap: BootstrapData,
): Record<string, unknown>[] {
  const claimedKinds = claimedEventKinds(column, bootstrap);
  return day.events.filter((e) => {
    if (provisionalTemplateOf(e, bootstrap)) return false;
    const kind = stringField(e, "kind");
    return kind === null || !claimedKinds.has(kind);
  });
}

/** Which entries a column shows and which kinds can be added, per
 *  the module comment above. Null when the column is no entry
 *  column (the caller falls back to the daily-value cell). */
function entryPlan(
  day: RangeDayData,
  column: ViewColumnData,
  bootstrap: BootstrapData,
): EntryPlan | null {
  const templates = bootstrap.kindTemplates;
  if (column.sourceKind === "event_category") {
    // The event column takes events only (Issue #174): trips,
    // deadlines and leave are entered from their own columns, so
    // the kind chips — every template of the school — no longer
    // stand here. And it shows events only (Issue #217, 論点1
    // (b)): the events it shows are eventColumnEvents' narrowing,
    // the same one the read-only tables draw.
    const eventTemplate = templateForKind(bootstrap, "event", "event");
    return {
      templates: eventTemplate ? [eventTemplate] : [],
      primary: eventTemplate ?? templates[0] ?? null,
      events: eventColumnEvents(day, column, bootstrap),
      absences: [],
      absenceFamily: false,
    };
  }
  const item = bootstrap.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
  if (!item || item.valueType !== "event_list") return null;
  if (item.key === "staff_movement") {
    // 職員動静 is the staff-only bundle of the absence kinds
    // except leave (DESIGN schedule 5.2 scenario 8, as Issue
    // #217 narrowed it): its entries are absences, together with
    // the provisional entries of those kinds. Leave — the day's
    // leave absences, the leave provisionals and the leave kind
    // offered for input alike — stands in the leave column, in
    // every view, whether the view carries that column or not
    // (論点2).
    const leave = leaveTemplateOf(bootstrap);
    const absenceTemplates = templates.filter(
      (t) => t.subjectKind === "absence" && t.key !== leave?.key,
    );
    return {
      templates: absenceTemplates,
      primary:
        templateForKind(bootstrap, "absence", "business_trip") ?? absenceTemplates[0] ?? null,
      events: day.events.filter((e) => {
        const provisional = provisionalTemplateOf(e, bootstrap);
        return provisional !== null && provisional.key !== leave?.key;
      }),
      absences: leave ? day.absences.filter((a) => a["kind"] !== leave.kindCode) : day.absences,
      absenceFamily: true,
    };
  }
  const bound = templates.find((t) => t.key === item.key || t.kindCode === item.key) ?? null;
  if (bound) {
    return {
      templates: [bound],
      primary: bound,
      events:
        bound.subjectKind === "event"
          ? day.events.filter((e) => e["kind"] === bound.kindCode)
          : day.events.filter((e) => provisionalTemplateOf(e, bootstrap)?.key === bound.key),
      absences:
        bound.subjectKind === "absence"
          ? day.absences.filter((a) => a["kind"] === bound.kindCode)
          : [],
      absenceFamily: bound.subjectKind === "absence",
    };
  }
  const eventTemplate = templateForKind(bootstrap, "event", "event");
  return {
    templates: eventTemplate ? [eventTemplate] : [],
    primary: eventTemplate,
    events: day.events.filter((e) => e["kind"] === "event"),
    absences: [],
    absenceFamily: false,
  };
}

/** One new event record from a title, a kind template and a
 *  day — the entry cells' shape, shared with the week timeline's
 *  slot input (Issue #44), which overrides `time` with the slot
 *  it was started from. */
export function buildEventRecord(
  title: string,
  template: KindTemplateData,
  date: string,
): Record<string, unknown> {
  return {
    id: newEntryId(),
    title,
    kind: template.kindCode,
    kindLabel: null,
    datePrecision: "day",
    startsOn: date,
    endsOn: date,
    time: null,
    locationId: null,
    locationText: null,
    purpose: null,
    description: null,
    // A new entry stands plain (Issue #250): the style fields
    // ride on every record, as the platform's own shape has
    // them. It wears no badge either (Issue #251).
    textColor: null,
    bold: false,
    badgeId: null,
    certainty: "confirmed",
    visibility: "staff_only",
    targets: [],
    impacts: [],
    assignees: [],
  };
}

export function buildAbsenceRecord(
  staffId: string,
  template: KindTemplateData,
  date: string,
  role: string,
  purpose: string | null = null,
): Record<string, unknown> {
  return {
    id: newEntryId(),
    staffId,
    fromDate: date,
    toDate: date,
    time: { kind: "all_day" },
    kind: template.kindCode,
    // A Viewer's own trip / leave is saved as tentative; the
    // platform enforces the same rule on its side (連携5).
    certainty: role === "Viewer" ? "tentative" : "confirmed",
    purpose,
    note: null,
    location: null,
    subdivisionKey: null,
    // A new absence stands plain (Issue #250), as a new event
    // does, and wears no badge (Issue #251).
    textColor: null,
    bold: false,
    badgeId: null,
  };
}

/**
 * A typed name that matches no staff member is kept as free text
 * (DESIGN schedule 6.3.1): absences name a real staff member, so
 * the holding shape this data model has for a person who is not on
 * the roster is an event whose assignees carry the name as free
 * text (4.5), titled the way 6.3.1 prescribes for the kind — the
 * person's name with the classification — which is also how the
 * cell line reads.
 */
export function buildFreeTextEntry(
  name: string,
  template: KindTemplateData,
  date: string,
): Record<string, unknown> {
  return {
    ...buildEventRecord(`${name}（${template.name}）`, { ...template, kindCode: "other" }, date),
    kindLabel: template.name,
    certainty: "tentative",
    assignees: [{ kind: "free_text", name, role: template.personLabel }],
  };
}

/**
 * A trip known only by its title — the person is not decided
 * yet, or the trip involves nearly the whole staff and the names
 * are not written out (Araki's cases, 2026-11-16): the same
 * provisional shape as a placeholder name, but with no free-text
 * person, so the title itself is what its column shows. The kind
 * templates have no title step (their steps are the person, the
 * location, the time and the kind's own step), so the title
 * stays the event's own title field, and the cell's absence
 * input offers it as the 「件名のみ」 mode beside the person's
 * name.
 */
export function buildTitleOnlyEntry(
  title: string,
  template: KindTemplateData,
  date: string,
): Record<string, unknown> {
  return {
    ...buildEventRecord(title, { ...template, kindCode: "other" }, date),
    kindLabel: template.name,
    certainty: "tentative",
    assignees: [],
  };
}

/**
 * An entry typed by role whose participants are not decided
 * yet (Issue #204): the same provisional shape as a title-only
 * entry, but the event's assignees name the role, so the line
 * reads by the role's name and the detail screen can settle
 * who goes. The event's title is the role's name standing in —
 * the 件名 is the purpose the follow-up steps ask for. A role
 * entry never counts as a duty conflict: it is an event, and
 * events do not take part in the derivation.
 */
export function buildRoleEntry(
  role: RoleData,
  template: KindTemplateData,
  date: string,
): Record<string, unknown> {
  return {
    ...buildEventRecord(role.name, { ...template, kindCode: "other" }, date),
    kindLabel: template.name,
    certainty: "tentative",
    assignees: [{ kind: "role", roleId: role.id, role: template.personLabel }],
  };
}

/** One line of an entry cell (Issues #178, #204, #228). */
export type CellEntry = {
  kind: "event" | "absence";
  record: Record<string, unknown>;
  text: string;
  /** For an absence line: the records the line stands for —
   *  one, or a group entered together under one role, which
   *  the table gathers into this one line (Issue #204,
   *  decision F). The record is the group's first member. */
  members?: Record<string, unknown>[];
};

/**
 * An entry cell's lines in their reading order (Issues #178
 * and #228): the column plan's events and absences together,
 * arranged by the shared rule every table, the public view and
 * the printed publications apply alike — clock-timed lines
 * first in start-time order, the rest by the day's saved entry
 * order. Empty for a column that is no entry column. Shared by
 * the cell itself and the rows tables' span plan (Issue #267),
 * which reads the same lines over every day of the table.
 */
export function entryCellLines(
  day: RangeDayData,
  column: ViewColumnData,
  bootstrap: BootstrapData,
  showEventTime: boolean | undefined,
  splitByPeriod = false,
): CellEntry[] {
  const plan = entryPlan(day, column, bootstrap);
  if (plan === null) return [];
  return applyEntryOrder(
    [
      ...plan.events.map((event): CellEntry => ({
        kind: "event",
        record: event,
        text: `${eventTimeText(event, showEventTime !== false)}${
          plan.absenceFamily && provisionalTemplateOf(event, bootstrap)
            ? provisionalLineText(event, bootstrap)
            : eventTitle(event)
        }`,
      })),
      ...absenceDisplayEntries(
        plan.absences,
        bootstrap,
        day.date,
        showEventTime !== false,
        splitByPeriod,
      ).map((entry): CellEntry => ({
        kind: "absence",
        record: entry.record,
        text: entry.text,
        members: entry.members,
      })),
    ],
    (entry) => ({
      kind: entry.kind,
      id: stringField(entry.record, "id") ?? "",
    }),
    day.entryOrder,
    (entry) => clockStartMinutes(entry.record["time"]),
  );
}

export function EntryCell({
  day,
  column,
  bootstrap,
  editor,
  drag,
  active,
  seedText,
  onDeactivate,
  showEventTime,
  spanCell,
  gatherLeaves = false,
}: CellProps) {
  const plan = entryPlan(day, column, bootstrap);
  // A cell of a span column gathers absences per period too
  // (Issue #267), exactly as the column's span plan reads them.
  const cellEntries: CellEntry[] = entryCellLines(
    day,
    column,
    bootstrap,
    showEventTime,
    spanCell !== undefined,
  );
  // The day's whole entry sequence, in its current reading
  // order: a reorder in this cell replaces this cell's entries
  // in their slots of this sequence, and the whole sequence is
  // what is saved (Issue #178: the order is per day, not per
  // column, so another column showing some of the same entries
  // reads the same order).
  const daySequence = (): EntryRef[] =>
    applyEntryOrder(
      [
        ...day.events.map((event) => ({
          ref: { kind: "event", id: stringField(event, "id") ?? "" } as EntryRef,
          time: event["time"],
        })),
        ...day.absences.map((absence) => ({
          ref: { kind: "absence", id: stringField(absence, "id") ?? "" } as EntryRef,
          time: absence["time"],
        })),
      ],
      (entry) => entry.ref,
      day.entryOrder,
      (entry) => clockStartMinutes(entry.time),
    ).map((entry) => entry.ref);
  /** Saves this cell's entries in the given order: they take
   *  their own slots in the day's sequence, every other entry
   *  of the day keeps its place. */
  const saveCellOrder = async (nextCell: readonly CellEntry[]): Promise<void> => {
    const cellKeys = new Set(
      cellEntries.map((e) => `${e.kind}:${stringField(e.record, "id") ?? ""}`),
    );
    const nextRefs = nextCell.map((e): EntryRef => ({
      kind: e.kind,
      id: stringField(e.record, "id") ?? "",
    }));
    let k = 0;
    const merged = daySequence().map((ref) =>
      cellKeys.has(`${ref.kind}:${ref.id}`) ? (nextRefs[k++] ?? ref) : ref,
    );
    for (; k < nextRefs.length; k++) merged.push(nextRefs[k] as EntryRef);
    await editor.api.setDayEntryOrder({ date: day.date, entries: merged });
    editor.onSaved();
  };
  const isViewer = bootstrap.role === "Viewer";
  // A Viewer starts input only for their own trips and leave
  // (Issue #35): on a Viewer's screen the event kinds are not
  // offered at all, and neither are other people's absences below.
  const templates = isViewer
    ? (plan?.templates ?? []).filter((t) => t.subjectKind === "absence")
    : (plan?.templates ?? []);
  const primary = templates.find((t) => t.key === plan?.primary?.key) ?? templates[0] ?? null;

  const [kindKey, setKindKey] = useState<string | null>(null);
  const template = templates.find((t) => t.key === kindKey) ?? primary;
  // An absence kind takes either the person's name (the usual
  // reading of the typed text) or, in the 「件名のみ」 mode, a
  // title with nobody attached yet (buildTitleOnlyEntry).
  const [inputMode, setInputMode] = useState<"person" | "title">("person");
  const [draft, setDraft] = useState("");
  // The person checked in the roster beside the input (Issue
  // #341). A check empties the draft and typing drops the check,
  // so only one of the two ever stands as what was entered.
  const [chosenId, setChosenId] = useState<string | null>(null);
  // That roster floats over the table (Issue #349). It is open
  // from the start of the name input; once a scroll, a press
  // outside or Esc closes it, typing, pressing the input or
  // coming back to it opens it again.
  const [rosterOpen, setRosterOpen] = useState(true);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const noticeRef = useRef<HTMLParagraphElement | null>(null);
  const rosterRef = useRef<HTMLDivElement | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The entry the quick-entry popover is detailing (Issue #36),
  // set by the Enter that just created it.
  const [popover, setPopover] = useState<QuickPopoverTarget | null>(null);
  // The entry the detail modal is editing (Issue #37), set by a
  // click on an existing entry (6.2-5), by the popover's
  // 「詳細を開く」, or — in a school whose default input behaviour
  // is the modal — by the Enter that just created the entry.
  const [detail, setDetail] = useState<DetailTarget | null>(null);
  // The reorder panel's working copy of this cell's lines
  // (Issue #178), null while the panel is closed.
  const [reorderList, setReorderList] = useState<CellEntry[] | null>(null);
  // The participant choice a typed role name opens (Issue
  // #204): the role, and the participants checked so far —
  // started from the candidates' pre-check (decision E).
  const [rolePick, setRolePick] = useState<{ role: RoleData; picks: string[] } | null>(null);
  // The group line whose participant list is open (Issue #204,
  // decision F): the gathered line opens the list first, and a
  // member in it opens that member's own detail.
  const [groupPick, setGroupPick] = useState<CellEntry | null>(null);
  const [reorderDragIndex, setReorderDragIndex] = useState<number | null>(null);
  // The staff requests of this cell (Issue #266): the form a
  // Viewer sends one from, and the list the cell's mark opens.
  const [requestForm, setRequestForm] = useState<RequestFormTarget | null>(null);
  const [requestsOpen, setRequestsOpen] = useState(false);
  const [requestNotice, setRequestNotice] = useState<string | null>(null);

  const dayScheduleId =
    typeof day.day["dayScheduleId"] === "string" ? (day.day["dayScheduleId"] as string) : null;

  /** Opens the detail modal on one entry, framed by its kind
   *  template: a provisional entry by the absence template it
   *  stands in for, any other by the template of its kind. */
  const openDetail = (subjectKind: "event" | "absence", record: Record<string, unknown>) => {
    const resolved =
      subjectKind === "event"
        ? (provisionalTemplateOf(record, bootstrap) ??
          templateForKind(bootstrap, "event", stringField(record, "kind") ?? "") ??
          templates.find((t) => t.subjectKind === "event") ??
          null)
        : (templateForKind(bootstrap, "absence", stringField(record, "kind") ?? "") ??
          templates.find((t) => t.subjectKind === "absence") ??
          null);
    if (!resolved) return;
    // The record's group (Issue #204): the absences entered
    // together with it under one role, as this day holds them —
    // the detail form names them and asks before a shared edit
    // spreads to them.
    const groupId = subjectKind === "absence" ? stringField(record, "groupId") : null;
    const groupMembers =
      groupId !== null
        ? day.absences.filter((a) => a !== record && stringField(a, "groupId") === groupId)
        : undefined;
    setDetail({
      subjectKind,
      template: resolved,
      record,
      date: day.date,
      dayScheduleId,
      dayType: stringField(day.day, "dayType"),
      groupMembers,
    });
  };

  // Only the arriving seed matters; the draft is the person's own
  // from then on, so the effect keys on the seed alone.
  useEffect(() => {
    if (seedText && draft === "") setDraft(seedText);
  }, [seedText]);

  // The popover belongs to this cell's turn at input: when another
  // cell takes over it closes — what its steps saved stands (6.5).
  // The turn ending also drops the draft (Issue #173): however the
  // editor closed, the next turn starts from an empty input.
  useEffect(() => {
    if (!active) {
      setPopover(null);
      setDraft("");
      setRequestNotice(null);
    }
  }, [active]);

  // The checked person belongs to one turn of one kind's name
  // input (Issue #341): the turn ending, another kind, or
  // 「件名のみ」 drops the check. The next one starts with its
  // roster open (Issue #349).
  useEffect(() => {
    setChosenId(null);
    setRosterOpen(true);
  }, [active, template?.key, inputMode]);

  useEffect(() => {
    // A Viewer's absence input is their own name from the start.
    if (
      active &&
      isViewer &&
      inputMode === "person" &&
      template?.subjectKind === "absence" &&
      draft === ""
    ) {
      const own = bootstrap.masters.staff.find((s) => s.id === bootstrap.teacherId);
      if (own?.name) setDraft(own.name);
    }
  }, [active, template?.key, inputMode]);

  if (!plan) return dailyDisplayText(column, day, bootstrap);

  const fail = (cause: unknown) => {
    if (cause instanceof UnauthorizedError) {
      editor.onUnauthorizedError();
      return;
    }
    setNotice(saveFailureNotice(cause));
  };

  /**
   * The follow-up a settled entry gets (shared by submitNew
   * and the role input below): the quick-entry popover, or the
   * detail modal in a school whose default is the modal, or —
   * with nothing to follow — the end of the cell's turn.
   */
  const followUp = (
    created: { subjectKind: "event" | "absence"; record: Record<string, unknown> } | null,
    groupMembers?: Record<string, unknown>[],
  ) => {
    if (created && bootstrap.inputOpener === "popover") {
      setPopover({
        subjectKind: created.subjectKind,
        template: template as KindTemplateData,
        record: created.record,
        dayType: stringField(day.day, "dayType"),
        groupMembers,
      });
    } else if (created && bootstrap.inputOpener === "modal") {
      setDetail({
        subjectKind: created.subjectKind,
        template: template as KindTemplateData,
        record: created.record,
        date: day.date,
        dayScheduleId,
        dayType: stringField(day.day, "dayType"),
        groupMembers,
      });
    } else {
      onDeactivate();
    }
  };

  /**
   * Settles the participant choice a typed role name opened
   * (Issue #204). With participants: one absence per person,
   * each naming the role and sharing one group, and the
   * follow-up opens on the first with the rest as its group.
   * Undecided （まだ決めない): the entry is saved as an event
   * naming the role, and the follow-up walks its 件名・場所・
   * 時間 like a provisional's.
   */
  const confirmRolePick = async (decide: boolean) => {
    if (!rolePick || !template || busy) return;
    if (decide && rolePick.picks.length === 0) return;
    const { role, picks } = rolePick;
    setBusy(true);
    setNotice(null);
    try {
      let created: { subjectKind: "event" | "absence"; record: Record<string, unknown> } | null =
        null;
      let groupMembers: Record<string, unknown>[] | undefined;
      if (!decide) {
        const result = await editor.api.createEvent({
          event: buildRoleEntry(role, template, day.date),
        });
        created = { subjectKind: "event", record: result.record };
      } else {
        const groupId = newEntryId();
        const records: Record<string, unknown>[] = [];
        for (const staffId of picks) {
          const result = await editor.api.createAbsence({
            absence: {
              ...buildAbsenceRecord(staffId, template, day.date, bootstrap.role),
              roleId: role.id,
              groupId,
            },
          });
          records.push(result.record);
        }
        created = { subjectKind: "absence", record: records[0] as Record<string, unknown> };
        groupMembers = records.slice(1);
      }
      setRolePick(null);
      setDraft("");
      setChosenId(null);
      editor.onSaved();
      followUp(created, groupMembers);
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  const submitNew = async () => {
    // A person checked in the roster (Issue #341) is taken by
    // their id, not by their name: of two people with one name,
    // the one checked is the one meant.
    const chosen = chosenId
      ? (bootstrap.masters.staff.find((s) => s.id === chosenId) ?? null)
      : null;
    const text = draft.trim();
    if ((!text && !chosen) || !template || busy) return;
    // A typed name that matches a role (Issue #204) opens the
    // participant choice first — for the absence kinds other
    // than leave (decision C), and only when no staff member
    // carries the name: a person's own name keeps its meaning.
    if (
      !chosen &&
      !isViewer &&
      template.subjectKind === "absence" &&
      inputMode === "person" &&
      template.kindCode !== "leave"
    ) {
      const role = matchRoleByName(text, bootstrap);
      if (role && !matchStaffByName(text, bootstrap.masters.staff)) {
        setRolePick({
          role,
          picks: participantCandidates(bootstrap, role.id, day.date)
            .filter((c) => c.checked)
            .map((c) => c.staffId),
        });
        return;
      }
    }
    setBusy(true);
    setNotice(null);
    try {
      // The record Enter just made, when a follow-up opens on it:
      // the quick-entry popover (Issue #36), or the detail modal
      // (Issue #37) in a school whose default input behaviour is
      // the modal (DESIGN schedule 6.5). A settled entry always
      // gets the follow-up. A provisional entry — a placeholder
      // name, a title-only trip — gets one only when its kind
      // template carries a purpose step (Issue #200): the popover
      // then walks the template's steps without the person (the
      // 件名・場所・時間 of a trip), so a name the roster does
      // not know can still be detailed. A title-only entry and a
      // provisional of a purpose-less kind (leave) get neither,
      // as before.
      let created: { subjectKind: "event" | "absence"; record: Record<string, unknown> } | null =
        null;
      if (template.subjectKind === "event") {
        const result = await editor.api.createEvent({
          event: buildEventRecord(text, template, day.date),
        });
        created = { subjectKind: "event", record: result.record };
      } else if (inputMode === "title") {
        // A title-only entry is held as an event, which a Viewer
        // may not create: their absence input is their own name.
        if (isViewer) {
          setNotice("自分の出張・休暇だけ登録できます");
          return;
        }
        await editor.api.createEvent({ event: buildTitleOnlyEntry(text, template, day.date) });
      } else {
        const matched = chosen ?? matchStaffByName(text, bootstrap.masters.staff);
        if (isViewer && (!matched || matched.id !== bootstrap.teacherId)) {
          setNotice("自分の出張・休暇だけ登録できます");
          return;
        }
        if (matched) {
          const result = await editor.api.createAbsence({
            absence: buildAbsenceRecord(matched.id, template, day.date, bootstrap.role),
          });
          created = { subjectKind: "absence", record: result.record };
        } else {
          const result = await editor.api.createEvent({
            event: buildFreeTextEntry(text, template, day.date),
          });
          // Issue #200: a provisional entry of a kind whose
          // template asks for a purpose (a trip) opens the same
          // follow-up a roster match would — the popover walks
          // the steps without the person step (QuickPopover
          // decides), the modal opens the provisional form.
          if (template.steps.some((s) => s.kind === "purpose")) {
            created = { subjectKind: "event", record: result.record };
          }
        }
      }
      // The draft clears only once the entry stands, so the cell is
      // ready for the next one; a failure keeps the text (below).
      setDraft("");
      setChosenId(null);
      editor.onSaved();
      if (created && bootstrap.inputOpener === "popover") {
        setPopover({
          subjectKind: created.subjectKind,
          template,
          record: created.record,
          dayType: stringField(day.day, "dayType"),
        });
      } else if (created && bootstrap.inputOpener === "modal") {
        // A school whose default input behaviour is the modal
        // (DESIGN schedule 6.5): the Enter lands on the detail
        // modal instead of the popover.
        setDetail({
          subjectKind: created.subjectKind,
          template,
          record: created.record,
          date: day.date,
          dayScheduleId,
          dayType: stringField(day.day, "dayType"),
        });
      } else {
        // Nothing follows the Enter — a title-only entry, or a
        // provisional of a purpose-less kind — so the cell's
        // turn ends here (Issue #173). When the popover or the
        // modal opens, closing that ends the turn instead.
        onDeactivate();
      }
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  /** Whether this caller may change one entry: Admin and Editor
   *  may; a Viewer only their own absences. */
  const canChange = (subjectKind: "event" | "absence", record: Record<string, unknown>) => {
    if (revisionOf(record) === null) return false;
    if (!isViewer) return true;
    return subjectKind === "absence" && record["staffId"] === bootstrap.teacherId;
  };

  const renderLine = (
    subjectKind: "event" | "absence",
    record: Record<string, unknown>,
    text: string,
    entry?: CellEntry,
    /** A span drawing's label (Issue #267): the line stands as
     *  the label of its spanning entry — quiet on 案C's later
     *  days — and opens the same entry. */
    spanLabelOf?: { lane: number; quiet: boolean; color: string },
  ) => {
    // A gathered group line (Issue #204, decision F) opens the
    // participant list first; a member in it opens their own
    // detail, so every person stays reachable one by one.
    const isGroup = (entry?.members?.length ?? 0) > 1;
    const id = stringField(record, "id") ?? text;
    const changeable = canChange(subjectKind, record);
    // An entry opens its detail modal only when this caller may
    // see its whole shape: the restricted shape (another person's
    // leave for a non-admin, PR #64) carries nothing to show, so
    // its line stays plain text — not a button, no modal, and no
    // way to delete it from here (Issue #174). An admin is served
    // the full shape of anyone's leave, so their lines open the
    // modal and can be edited and deleted there. Editing and
    // deleting live only in the modal now; the row carries no
    // buttons of its own.
    const editable = changeable && (subjectKind === "event" || "purpose" in record);
    // Drag & drop moving (Issue #50; DESIGN schedule 6.2-4.1):
    // an event this caller may change is grabbable — the press
    // records a drag candidate in the table's drag context, and
    // the drag begins only once the pointer travels (drag.tsx).
    // Absences keep their own editors and are not grabbed, and
    // neither is an entry the caller may not change. The click
    // that trails a real drag is suppressed, so a drop never
    // also opens the modal.
    const grabbable = subjectKind === "event" && changeable && drag !== undefined;
    // A spanning absence line's label grabs its period as its
    // piece does (Issue #267, 論点5).
    const spanAbsenceGrab =
      spanLabelOf && entry && subjectKind === "absence" ? spanGrab(entry) : undefined;
    // The entry's own text style (Issue #250): the line draws
    // in the record's colour and weight — a gathered absence
    // line's members all share the first member's style, the
    // style standing in their group key.
    const styleClass = entryStyleClassName(entryStyleOf(record));
    // The clip and link marks (Issues #253 and #360): a gathered
    // line marks when any of its members carries files or links;
    // the counts are read off the member records, which carry
    // them only when this reader may open them (論点4).
    const markRecord = attachmentMarkRecord(record, entry?.members);
    // The entry's badge (Issue #251): the record names it by id
    // — a gathered line's members all share the first member's,
    // the badge standing in their group key — and the bootstrap's
    // definitions give it its word and colour. A record shaped
    // without the field (a hidden leave's restricted shape)
    // names none, so no badge stands.
    const badge = spanLabelOf?.quiet ? null : badgeDefinitionOf(bootstrap, entryBadgeIdOf(record));
    return (
      <li
        key={spanLabelOf ? `span:${id}` : id}
        style={
          spanLabelOf
            ? ({
                "--origin": `--arrow-${spanLabelOf.lane}`,
                "--lane": spanLabelOf.lane,
                "--span-color": spanLabelOf.color,
              } as CSSProperties)
            : undefined
        }
        className={
          spanLabelOf
            ? `entry-line span-label${spanLabelOf.quiet ? " span-label-quiet" : ""}`
            : "entry-line"
        }
        ref={entryNarrowRef}
      >
        {editable ? (
          // Clicking an existing entry opens the detail modal
          // (6.2-5); the click does not also activate the cell
          // behind it, so no new-entry input starts.
          <button
            type="button"
            className={`entry-text entry-open${grabbable || spanAbsenceGrab ? " drag-grabbable" : ""}${
              drag?.draggingId === id ? " dragging-source" : ""
            }${drag?.justMovedId === id ? " just-moved" : ""}${styleClass ? ` ${styleClass}` : ""}`}
            onPointerDown={
              spanAbsenceGrab ??
              (grabbable ? (e) => drag.startDrag(record, day.date, text, e) : undefined)
            }
            onClick={(e) => {
              e.stopPropagation();
              if (drag?.shouldSuppressClick()) return;
              if (isGroup && entry) {
                setGroupPick(entry);
                return;
              }
              openDetail(subjectKind, record);
            }}
          >
            <EntryText {...entryMarks(record)} text={text} badge={badge} />
            <AttachmentMark record={markRecord} />
          </button>
        ) : (
          <span className={`entry-text${styleClass ? ` ${styleClass}` : ""}`}>
            <EntryText {...entryMarks(record)} text={text} badge={badge} />
            <AttachmentMark record={markRecord} />
          </span>
        )}
      </li>
    );
  };

  const leaveParts = (entry: CellEntry) =>
    entry.kind === "absence" && stringField(entry.record, "kind") === "leave"
      ? personLineParts(entry.record, bootstrap, showEventTime !== false)
      : null;
  /** Several leaves of one time and classification in one line
   *  (Issue #387). Each name opens its own leave, by the rule its
   *  own line would (renderLine above), and keeps its own style,
   *  badge and marks; its title says the line it stands for. The
   *  shared words take a colour only when every name has it. */
  const renderGathered = (entries: CellEntry[]) => {
    const first = entries[0] as CellEntry;
    const parts = leaveParts(first) as PersonLineParts;
    const styles = entries.map((entry) => entryStyleClassName(entryStyleOf(entry.record)));
    const shared = styles.every((style) => style === styles[0]) ? styles[0] : "";
    const names = entries.map(({ record, text }, i) => {
      const staffId = stringField(record, "staffId");
      const name = (
        <>
          <EntryText
            {...entryMarks(record)}
            text={staffId ? staffNameOf(bootstrap, staffId) : "（不明）"}
            badge={badgeDefinitionOf(bootstrap, entryBadgeIdOf(record))}
          />
          <AttachmentMark record={record} />
        </>
      );
      const styleClass = styles[i] ? ` ${styles[i]}` : "";
      return canChange("absence", record) && "purpose" in record ? (
        <button
          type="button"
          className={`entry-text entry-open leave-name${styleClass}`}
          title={text}
          onClick={(e) => {
            e.stopPropagation();
            if (drag?.shouldSuppressClick()) return;
            openDetail("absence", record);
          }}
        >
          {name}
        </button>
      ) : (
        <span className={`entry-text leave-name${styleClass}`}>{name}</span>
      );
    });
    return (
      <li
        key={`gathered:${stringField(first.record, "id") ?? first.text}`}
        className="entry-line leave-gathered"
        ref={entryNarrowRef}
      >
        <span className={`entry-text${shared ? ` ${shared}` : ""}`}>
          <GatheredLeaveText {...parts} names={names} />
        </span>
      </li>
    );
  };

  // The span drawing (Issue #267): the cell's spanning lines
  // stand first, in their lanes, each drawn as a piece on the
  // cell's left edge and — where the drawing writes one — a
  // label at the head of the list; the day's other lines follow
  // in their own order (論点4). A piece opens and grabs the same
  // entry its line does (論点5).
  const pieceOf = (entry: CellEntry): SpanPiece | undefined => {
    if (!spanCell) return undefined;
    const key = spanKeyOfLine({
      kind: entry.kind,
      members: entry.members ?? [entry.record],
      text: entry.text,
    });
    return key ? spanCell.pieces.find((p) => p.key === key) : undefined;
  };
  const { spans: spanEntries, rest: restEntries } = spanCell
    ? spanLinesFirst(cellEntries, (entry) => pieceOf(entry)?.lane)
    : { spans: [] as CellEntry[], rest: cellEntries };
  // Vertical strips stay one a leave: a row of names would only
  // make the strip, and its day, longer.
  const restLines =
    gatherLeaves && !column.verticalWriting
      ? gatherLeaveLines(restEntries, leaveParts, cellEntries.length)
      : restEntries.map((entry) => [entry]);
  const spanOpen = (entry: CellEntry): (() => void) | undefined => {
    const editableEntry =
      canChange(entry.kind, entry.record) && (entry.kind === "event" || "purpose" in entry.record);
    if (!editableEntry) return undefined;
    return () => {
      if (drag?.shouldSuppressClick()) return;
      if ((entry.members?.length ?? 0) > 1) {
        setGroupPick(entry);
        return;
      }
      openDetail(entry.kind, entry.record);
    };
  };
  // A spanning entry's piece grabs its whole period for a drag
  // (論点5): an event the caller may change, and — the period
  // drawn as one across its days — an absence line too, when
  // the caller may change every member it stands for, by the
  // same rule that lets the member's detail open for editing.
  const spanGrab = (
    entry: CellEntry,
  ): ((e: ReactPointerEvent<HTMLElement>) => void) | undefined => {
    if (drag === undefined) return undefined;
    if (entry.kind === "event") {
      return canChange("event", entry.record)
        ? (e) => drag.startDrag(entry.record, day.date, entry.text, e)
        : undefined;
    }
    const members = entry.members ?? [entry.record];
    const movable = members.every((m) => canChange("absence", m) && "purpose" in m);
    return movable
      ? (e) => drag.startDrag(entry.record, day.date, entry.text, e, { members })
      : undefined;
  };
  // The waiting requests on this cell (Issue #266 論点1): a
  // request is never one of the cell's lines — only the mark
  // says it is there, for the readers the server sent it to.
  const cellRequests = requestsForCell(editor.requests, day.date, plan.templates);
  // The day's tasks (Issue #380): lines of their own under the
  // cell's entries, neither dragged nor reordered with them.
  const cellTasks =
    editor.tasks && isDeadlineColumn(column, bootstrap)
      ? editor.tasks.filter((task) => task.dueDate === day.date)
      : [];
  // A Viewer sends a request from the cell (論点2 (a)): every
  // kind the column offers — an event, or anyone's trip or
  // leave — not only the own absences they may enter directly.
  const canRequest = isViewer && plan.templates.length > 0 && Boolean(editor.api.submitRequest);

  return (
    <>
      {spanCell &&
        spanEntries.map((entry) => {
          const piece = pieceOf(entry) as SpanPiece;
          return (
            <SpanSegment
              key={`seg:${piece.key}`}
              model={spanCell}
              piece={piece}
              text={entry.text}
              record={entry.record}
              focusable={
                spanLabel(spanCell.style, piece, entry.text) === null && piece.shownIndex === 0
              }
              marks={spanMarks(bootstrap, entry.record, entry.members ?? [entry.record]).node}
              onOpen={spanOpen(entry)}
              onPointerDown={spanGrab(entry)}
            />
          );
        })}
      <div className="entry-cell">
        {/* A column in vertical writing (Issue #241) stands its
          lines as upright strips side by side; the lines stay
          the same buttons, only their text turns. */}
        <ul className={`entry-list${column.verticalWriting ? " entry-list-vertical" : ""}`}>
          {spanCell &&
            spanEntries.map((entry) => {
              const piece = pieceOf(entry) as SpanPiece;
              const label = spanLabel(spanCell.style, piece, entry.text);
              return label
                ? renderLine(entry.kind, entry.record, label.text, entry, {
                    lane: piece.lane,
                    quiet: label.quiet,
                    color: spanColor(piece.lane, entryColorHex(entry.record)),
                  })
                : null;
            })}
          {restLines.map((entries) => {
            const entry = entries[0] as CellEntry;
            return entries.length > 1
              ? renderGathered(entries)
              : renderLine(entry.kind, entry.record, entry.text, entry);
          })}
          {cellTasks.map((task) => (
            <DeadlineTaskLine key={`task:${task.id}`} task={task} onOpen={editor.onOpenTask} />
          ))}
        </ul>
        <RequestMark requests={cellRequests} onOpen={() => setRequestsOpen(true)} />
        {active && canRequest && (
          <div className="entry-request-open">
            <button
              type="button"
              className="btn btn-small"
              onClick={(e) => {
                e.stopPropagation();
                setRequestNotice(null);
                setRequestForm({
                  kind: "submit",
                  templates: plan.templates,
                  date: day.date,
                  dayScheduleId,
                  dayType: stringField(day.day, "dayType"),
                });
              }}
            >
              要望を出す
            </button>
          </div>
        )}
        {requestNotice && (
          <p className="cell-notice cell-notice-done" role="status">
            {requestNotice}
          </p>
        )}
        {requestForm && (
          <RequestForm
            target={requestForm}
            bootstrap={bootstrap}
            api={editor.api}
            onUnauthorizedError={editor.onUnauthorizedError}
            onClose={() => setRequestForm(null)}
            onDone={(message) => {
              setRequestForm(null);
              setRequestNotice(message);
              editor.onSaved();
            }}
          />
        )}
        {requestsOpen && (
          <RequestsDialog
            requests={cellRequests}
            bootstrap={bootstrap}
            api={editor.api}
            heading={`${dayLabel(day.date)}の要望`}
            onClose={() => setRequestsOpen(false)}
            onChanged={editor.onSaved}
            onUnauthorizedError={editor.onUnauthorizedError}
          />
        )}
        {active && template && (
          <div
            ref={editorRef}
            className="entry-editor"
            onKeyDown={(e) => closeOnEscape(e, onDeactivate)}
          >
            {templates.length > 1 && (
              <div className="kind-chips" role="group" aria-label="種別">
                {templates.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    aria-pressed={t.key === template.key}
                    className={t.key === template.key ? "chip selected" : "chip"}
                    onClick={() => {
                      setKindKey(t.key);
                      setInputMode("person");
                    }}
                  >
                    {t.name}
                  </button>
                ))}
              </div>
            )}
            {template.subjectKind === "absence" && (
              <div className="kind-chips" role="group" aria-label="入力の種類">
                <button
                  type="button"
                  aria-pressed={inputMode === "person"}
                  className={inputMode === "person" ? "chip selected" : "chip"}
                  onClick={() => setInputMode("person")}
                >
                  {template.personLabel}の名前
                </button>
                <button
                  type="button"
                  aria-pressed={inputMode === "title"}
                  className={inputMode === "title" ? "chip selected" : "chip"}
                  onClick={() => setInputMode("title")}
                >
                  件名のみ
                </button>
              </div>
            )}
            <input
              ref={inputRef}
              aria-label={`${columnLabel(column, bootstrap)}の入力（${day.date}）`}
              value={draft}
              disabled={busy}
              autoFocus
              placeholder={
                template.subjectKind === "absence"
                  ? inputMode === "title"
                    ? "件名"
                    : `${template.personLabel}の名前`
                  : "件名"
              }
              onChange={(e) => {
                setDraft(e.target.value);
                setChosenId(null);
                setRosterOpen(true);
              }}
              onFocus={() => setRosterOpen(true)}
              onClick={() => setRosterOpen(true)}
              onKeyDown={(e) => {
                if (isCommitEnter(e)) {
                  e.preventDefault();
                  void submitNew();
                  return;
                }
                // Tab steps into the floating roster, where it
                // came next while it stood in the row (Issue
                // #349). Closed or empty, Tab moves on as usual.
                if (e.key !== "Tab" || e.shiftKey || isImeKeyEvent(e)) return;
                const first =
                  rosterRef.current?.querySelector<HTMLInputElement>("input:not([disabled])");
                if (!first) return;
                e.preventDefault();
                e.stopPropagation();
                first.focus();
              }}
            />
          </div>
        )}
        {active && rolePick && (
          <div className="role-pick" role="group" aria-label="参加する人の選択">
            <p className="role-pick-head">
              役職「{rolePick.role.name}」で登録します。参加する人を選んでください。
            </p>
            <div className="role-pick-list">
              {participantCandidates(bootstrap, rolePick.role.id, day.date).map((c) => (
                <label key={c.staffId} className="role-pick-person">
                  <input
                    type="checkbox"
                    checked={rolePick.picks.includes(c.staffId)}
                    onChange={(e) =>
                      setRolePick({
                        role: rolePick.role,
                        picks: e.target.checked
                          ? [...rolePick.picks, c.staffId]
                          : rolePick.picks.filter((id) => id !== c.staffId),
                      })
                    }
                  />
                  {c.name}
                  {c.isHolder ? "（担当）" : ""}
                </label>
              ))}
            </div>
            <div className="role-pick-actions">
              <button
                type="button"
                className="btn btn-primary btn-small"
                disabled={busy || rolePick.picks.length === 0}
                onClick={() => void confirmRolePick(true)}
              >
                参加者で登録する
              </button>
              <button
                type="button"
                className="btn btn-small"
                disabled={busy}
                onClick={() => void confirmRolePick(false)}
              >
                まだ決めない
              </button>
              <button
                type="button"
                className="btn btn-small"
                disabled={busy}
                onClick={() => setRolePick(null)}
              >
                やめる
              </button>
            </div>
          </div>
        )}
        {active && !isViewer && cellEntries.length >= 2 && (
          <div className="entry-order-open">
            <button
              type="button"
              className="btn btn-small"
              onClick={() => setReorderList([...cellEntries])}
            >
              並べ替え
            </button>
          </div>
        )}
        {notice && (
          <p ref={noticeRef} className="cell-notice" role="alert">
            {notice}
          </p>
        )}
        {/* The roster from the first input on (Issue #341): one
            person, switched by checking another, as in the
            popover's person step. While the popover is open it
            gives way, so the popover stays beside the entry — and,
            floating over the page (Issue #349), it gives way to
            the participant choice and the dialogs too, which it
            would otherwise cover. */}
        {active &&
          template?.subjectKind === "absence" &&
          inputMode === "person" &&
          rosterOpen &&
          !popover &&
          !rolePick &&
          !detail &&
          !groupPick &&
          !reorderList &&
          !requestForm &&
          !requestsOpen && (
            <CellRosterPopup
              editorRef={editorRef}
              noticeRef={noticeRef}
              inputRef={inputRef}
              overlayRef={rosterRef}
              onClose={() => setRosterOpen(false)}
              staff={
                // A Viewer enters only their own absences.
                isViewer
                  ? bootstrap.masters.staff.filter((s) => s.id === bootstrap.teacherId)
                  : bootstrap.masters.staff
              }
              query={draft}
              isChosen={(staffId) => staffId === chosenId}
              disabled={busy}
              onToggle={(staffId) => {
                setChosenId(staffId);
                // Left behind, the text that narrowed the list
                // would read as a typed name (Issue #335).
                setDraft("");
              }}
              onCommit={() => void submitNew()}
            />
          )}
        {popover && (
          <QuickPopover
            target={popover}
            bootstrap={bootstrap}
            api={editor.api}
            onSaved={editor.onSaved}
            onUnauthorizedError={editor.onUnauthorizedError}
            onClose={() => {
              setPopover(null);
              // The popover was this cell's turn continuing past
              // the Enter; closing it ends the turn (Issue #173).
              onDeactivate();
            }}
            onOpenDetail={(record) => {
              setDetail({
                subjectKind: popover.subjectKind,
                template: popover.template,
                record,
                date: day.date,
                dayScheduleId,
                dayType: popover.dayType ?? stringField(day.day, "dayType"),
                groupMembers: popover.groupMembers,
              });
              setPopover(null);
            }}
          />
        )}
        {groupPick && (
          <div
            className="duty-panel-overlay"
            onClick={(e) => {
              if (e.target === e.currentTarget) setGroupPick(null);
            }}
          >
            <section className="duty-panel entry-order-panel" role="dialog" aria-label="参加者一覧">
              <div className="duty-panel-head">
                <h2>参加者</h2>
                <button type="button" className="btn btn-quiet" onClick={() => setGroupPick(null)}>
                  閉じる
                </button>
              </div>
              <ul className="entry-list">
                {(groupPick.members ?? []).map((member) => (
                  <li key={stringField(member, "id") ?? ""} className="entry-line">
                    <button
                      type="button"
                      className={`entry-text entry-open ${entryStyleClassName(entryStyleOf(member))}`}
                      onClick={() => {
                        setGroupPick(null);
                        openDetail("absence", member);
                      }}
                    >
                      <EntryText
                        {...entryMarks(member)}
                        text={absenceLineText(member, bootstrap, showEventTime !== false)}
                        badge={badgeDefinitionOf(bootstrap, entryBadgeIdOf(member))}
                      />
                      <AttachmentMark record={member} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        )}
        {reorderList && (
          <div
            className="duty-panel-overlay"
            onClick={(e) => {
              if (e.target === e.currentTarget) setReorderList(null);
            }}
          >
            <section className="duty-panel entry-order-panel" role="dialog" aria-label="行の並び順">
              <div className="duty-panel-head">
                <h2>行の並び順</h2>
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={() => setReorderList(null)}
                >
                  閉じる
                </button>
              </div>
              <p className="sidebar-order-note">
                ドラッグか「上へ」「下へ」で入れ替えます。並びはこの日のすべての表で共通です。時刻つきの予定は、時刻の順に並びます。
              </p>
              <ul className="sidebar-order-list">
                {reorderList.map((entry, i) => {
                  // A clock-timed line stands in start-time order
                  // and cannot be moved by hand (Issue #228): the
                  // timed lines form the list's head, dimmed, with
                  // no drag and no working move buttons, and an
                  // untimed line cannot be moved up into them.
                  const timed = clockStartMinutes(entry.record["time"]) !== null;
                  const timedCount = reorderList.filter(
                    (e) => clockStartMinutes(e.record["time"]) !== null,
                  ).length;
                  const move = (delta: number) => {
                    const next = [...reorderList];
                    const [taken] = next.splice(i, 1);
                    if (!taken) return;
                    next.splice(i + delta, 0, taken);
                    setReorderList(next);
                  };
                  return (
                    <li
                      key={`${entry.kind}:${stringField(entry.record, "id") ?? entry.text}`}
                      className={`sidebar-order-row${reorderDragIndex === i ? " dragging" : ""}${timed ? " timed" : ""}`}
                      draggable={!timed}
                      onDragStart={
                        timed
                          ? undefined
                          : (e) => {
                              setReorderDragIndex(i);
                              e.dataTransfer?.setData("text/plain", entry.text);
                              if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                            }
                      }
                      onDragEnd={() => setReorderDragIndex(null)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        const moved =
                          reorderDragIndex !== null ? reorderList[reorderDragIndex] : undefined;
                        if (
                          reorderDragIndex !== null &&
                          reorderDragIndex !== i &&
                          moved !== undefined &&
                          !timed &&
                          reorderDragIndex >= timedCount
                        ) {
                          const next = [...reorderList];
                          next.splice(reorderDragIndex, 1);
                          next.splice(i, 0, moved);
                          setReorderList(next);
                        }
                        setReorderDragIndex(null);
                      }}
                    >
                      <span
                        className="settings-drag-handle"
                        aria-hidden="true"
                        title={timed ? undefined : "ドラッグで並び替え"}
                      >
                        ⠿
                      </span>
                      <span className="sidebar-order-label">{entry.text}</span>
                      <button
                        type="button"
                        className="btn btn-small"
                        aria-label={`${entry.text}を上へ`}
                        disabled={timed || i <= timedCount}
                        onClick={() => move(-1)}
                      >
                        ↑ 上へ
                      </button>
                      <button
                        type="button"
                        className="btn btn-small"
                        aria-label={`${entry.text}を下へ`}
                        disabled={timed || i === reorderList.length - 1}
                        onClick={() => move(1)}
                      >
                        ↓ 下へ
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="entry-order-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    saveCellOrder(reorderList)
                      .then(() => setReorderList(null))
                      .catch((cause: unknown) => {
                        setReorderList(null);
                        fail(cause);
                      })
                      .finally(() => setBusy(false));
                  }}
                >
                  保存する
                </button>
                <button type="button" className="btn" onClick={() => setReorderList(null)}>
                  キャンセル
                </button>
              </div>
            </section>
          </div>
        )}
        {detail && (
          <DetailModal
            target={detail}
            bootstrap={bootstrap}
            api={editor.api}
            onSaved={editor.onSaved}
            onUnauthorizedError={editor.onUnauthorizedError}
            onClose={() => {
              setDetail(null);
              onDeactivate();
            }}
          />
        )}
      </div>
    </>
  );
}

// ---- daily-value cells ----------------------------------------------

/** An item's 入力時の補足 (Issue #249, point 6): the school's
 *  help line, over the controls where its value is entered.
 *  Nothing when the item has none. */
export function InputHint({ item }: { item: Pick<ItemDefinitionData, "inputHint"> }) {
  if (!item.inputHint) return null;
  return <p className="input-hint">{item.inputHint}</p>;
}
export function DailyCell({
  day,
  column,
  bootstrap,
  editor,
  active,
  seedText,
  targetId,
  onDeactivate,
}: CellProps) {
  const item = bootstrap.itemDefinitions.find((i) => i.id === column.itemDefinitionId);
  const [notice, setNotice] = useState<string | null>(null);
  // Style choices waiting for a value's first save (Issue
  // #250), keyed by target; see the style editor below. The
  // ref mirrors the drafts as they are applied, so a change
  // made before the re-render lands still composes on the
  // choice before it.
  const [styleDrafts, setStyleDrafts] = useState<Record<string, EntryStyle>>({});
  const styleDraftsRef = useRef<Record<string, EntryStyle>>({});
  // The chain the style saves for standing values go out on,
  // in the order they were chosen (see applyStyle below).
  const styleSaveChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const applyStyleDraft = (key: string, next: EntryStyle) => {
    styleDraftsRef.current = { ...styleDraftsRef.current, [key]: next };
    setStyleDrafts(styleDraftsRef.current);
  };
  // A draft is spent once the style it holds has been saved:
  // the row itself carries the style from then on, and a draft
  // left standing would be picked up again by the next save of
  // the value's text alone — putting a colour back over an
  // undo, or over a newer choice someone else saved meanwhile
  // (Issue #250 review). Only the draft that is still the very
  // style a save carried is dropped; a newer choice made while
  // that write was out replaces it and stands.
  const dropStyleDraftIfCurrent = (key: string, style: EntryStyle) => {
    if (styleDraftsRef.current[key] !== style) return;
    const next = { ...styleDraftsRef.current };
    delete next[key];
    styleDraftsRef.current = next;
    setStyleDrafts(next);
  };
  // Badge choices waiting for a value's first save (Issue
  // #251), under the same draft discipline as the styles: a
  // draft is the badge id (or null, for バッジなし) chosen for a
  // target, it rides with the value's first save, and it is
  // spent once a save has carried it — a draft left standing
  // would put a badge back over an undo or a newer choice.
  const [badgeDrafts, setBadgeDrafts] = useState<Record<string, string | null>>({});
  const badgeDraftsRef = useRef<Record<string, string | null>>({});
  const badgeSaveChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const applyBadgeDraft = (key: string, next: string | null) => {
    badgeDraftsRef.current = { ...badgeDraftsRef.current, [key]: next };
    setBadgeDrafts(badgeDraftsRef.current);
  };
  const dropBadgeDraftIfCurrent = (key: string, badgeId: string | null) => {
    if (badgeDraftsRef.current[key] !== badgeId) return;
    const next = { ...badgeDraftsRef.current };
    delete next[key];
    badgeDraftsRef.current = next;
    setBadgeDrafts(next);
  };
  // The leave guards of this cell's time editors (Issue #194):
  // each time control adds its own to the set, and while the
  // cell is active the set, combined, is the guard the tables
  // run before the turn moves on.
  const leaveGuardsRef = useRef(new Set<CellLeaveGuard>());
  const editorShown = active && bootstrap.permissions.includes("daily.write");
  useEffect(() => {
    if (!editorShown) return;
    const combined: CellLeaveGuard = async () => {
      for (const guard of [...leaveGuardsRef.current]) {
        if (!(await guard())) return false;
      }
      return true;
    };
    activeLeaveGuard = combined;
    return () => {
      if (activeLeaveGuard === combined) activeLeaveGuard = null;
    };
  }, [editorShown]);
  const [expanded, setExpanded] = useState<string | null>(null);
  // A 課程's 一括指定 under way (Issue #319): its buttons stay
  // disabled until the last grade's write has come back.
  const [bulkBusy, setBulkBusy] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = panel.current;
    const anchor = node?.closest("td");
    if (!editorShown || !node || !anchor) return;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      node.style.left =
        Math.max(8, Math.min(rect.left, window.innerWidth - node.offsetWidth - 8)) + "px";
      node.style.top =
        Math.max(8, Math.min(rect.top, window.innerHeight - node.offsetHeight - 8)) + "px";
    };
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(node);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [editorShown]);
  if (!item) return dailyDisplayText(column, day, bootstrap);
  // The transposed table's slice (Issue #45): this cell is one
  // row — one target — of the item, so it reads and writes only
  // that target's value; the data underneath is the same
  // target-carrying DailyValue the rows tables group into one
  // cell (DESIGN schedule 4.8.2 keeps the data per target).
  const single = targetId !== undefined;
  const singleValue = (): DailyValueData | undefined =>
    targetId === null || targetId === undefined
      ? plainDailyValue(day, item)
      : dailyValueForTarget(day, item, targetId);
  // daily.write is Admin and Editor only (DESIGN-AUTH-TENANCY 4.4):
  // without it the cell never starts input — a Viewer's screen
  // stays the read-only table.
  if (!bootstrap.permissions.includes("daily.write") || !active) {
    if (single) {
      const value = singleValue() ?? (hasDailyBase(item) ? plainDailyValue(day, item) : undefined);
      // The one-target slice draws the value's text style
      // (Issue #250) exactly as the transposed table's own
      // read-only branch does: this early return is also the
      // display an editor sees between edits, so leaving the
      // style off here would hide the colour from the very
      // people who set it.
      return (
        <>
          {value ? (
            <span className={entryStyleClassName(dailyValueStyleOf(value))}>
              {/* The value's badge stands before its text here
                  too (Issue #251). */}
              {badgeDefinitionOf(bootstrap, dailyValueBadgeIdOf(value)) ? (
                <>
                  <BadgeMark
                    badge={badgeDefinitionOf(bootstrap, dailyValueBadgeIdOf(value))}
                  />{" "}
                </>
              ) : null}
              {dailyValueText(value, item)}
            </span>
          ) : (
            ""
          )}
        </>
      );
    }
    return dailyDisplayText(column, day, bootstrap);
  }

  /** Runs one write; true when it landed. A failure leaves the
   *  caller's draft or selection to put back, with the notice set. */
  const runWrite = async (write: () => Promise<unknown>): Promise<boolean> => {
    setNotice(null);
    try {
      await write();
      editor.onSaved();
      return true;
    } catch (cause) {
      if (cause instanceof UnauthorizedError) {
        editor.onUnauthorizedError();
        return false;
      }
      setNotice(saveFailureNotice(cause));
      return false;
    }
  };

  const styleKeyOf = (target: TargetRefData | null): string =>
    target === null ? "" : `${target.axis}:${target.id}`;
  // A save carries a style and a badge independently (Issues
  // #250 and #251): a field the save does not carry keeps its
  // stored value — the server's rule — so the value editors
  // pass only what their own control changed, and the draft a
  // save carried is spent by that save.
  const save = (
    target: TargetRefData | null,
    value: unknown,
    style?: EntryStyle,
    badge?: { badgeId: string | null },
  ) =>
    runWrite(() =>
      editor.api.setDailyValue({
        date: day.date,
        itemDefinitionId: item.id,
        target,
        value,
        ...(style ? { textColor: style.textColor, bold: style.bold } : {}),
        ...(badge ? { badgeId: badge.badgeId } : {}),
      }),
    ).then((landed) => {
      if (landed && style) dropStyleDraftIfCurrent(styleKeyOf(target), style);
      if (landed && badge) dropBadgeDraftIfCurrent(styleKeyOf(target), badge.badgeId);
      return landed;
    });
  const clear = (target: TargetRefData | null) =>
    runWrite(() =>
      editor.api.deleteDailyValue({ date: day.date, itemDefinitionId: item.id, target }),
    );

  // The values' text styles (Issue #250): a style chosen in
  // this editor for a target whose cell holds no value yet
  // waits in styleDrafts (declared with the hooks above) and
  // rides along with the value's first save; a style chosen
  // for a value that already stands is saved at once, by
  // writing the value back as it stands under the new style
  // (the row-to-input conversion the undo uses). A save that
  // carries no style leaves the stored style standing — the
  // server's rule — so the value editors below need no style
  // of their own. A save that does carry a style spends the
  // draft it carried (see dropStyleDraftIfCurrent above).
  // Style saves for standing values go out in the order they
  // were chosen, chained on styleSaveChainRef: two changes in
  // quick succession are two writes to one cell, and the
  // later choice must land last, not race the earlier one.
  const applyStyle = (target: TargetRefData | null, row: DailyValueData | undefined) => {
    return (next: EntryStyle) => {
      applyStyleDraft(styleKeyOf(target), next);
      if (!row) return;
      const converted = eventValueInputOf(row as unknown as EventValueData, bootstrap);
      if (!converted) return;
      styleSaveChainRef.current = styleSaveChainRef.current.then(() =>
        save(target, converted.value, next),
      );
    };
  };
  const styleEditorFor = (target: TargetRefData | null, row: DailyValueData | undefined) => {
    const current =
      styleDrafts[styleKeyOf(target)] ?? (row ? dailyValueStyleOf(row) : PLAIN_ENTRY_STYLE);
    const apply = applyStyle(target, row);
    // Each change is composed on the latest style this editor
    // holds — the draft once one stands, the row's own before
    // that — never on the style this render happened to draw:
    // a colour and a bold chosen in quick succession are two
    // changes to one style, and the second must not lose the
    // first.
    const latest = (): EntryStyle =>
      styleDraftsRef.current[styleKeyOf(target)] ??
      (row ? dailyValueStyleOf(row) : PLAIN_ENTRY_STYLE);
    return (
      <EntryStyleSwatches
        textColor={current.textColor}
        bold={current.bold}
        onTextColorChange={(textColor) => apply({ ...latest(), textColor })}
        onBoldChange={(bold) => apply({ ...latest(), bold })}
      />
    );
  };

  // The values' badges (Issue #251): the badge twin of the
  // style editor above. A badge chosen for a target whose cell
  // holds no value yet waits in badgeDrafts and rides with the
  // value's first save; a badge chosen for a standing value is
  // saved at once by writing the value back as it stands, and
  // the saves go out in choice order on their own chain.
  const applyBadge = (target: TargetRefData | null, row: DailyValueData | undefined) => {
    return (next: string | null) => {
      applyBadgeDraft(styleKeyOf(target), next);
      if (!row) return;
      const converted = eventValueInputOf(row as unknown as EventValueData, bootstrap);
      if (!converted) return;
      badgeSaveChainRef.current = badgeSaveChainRef.current.then(() =>
        save(target, converted.value, undefined, { badgeId: next }),
      );
    };
  };
  const badgeEditorFor = (target: TargetRefData | null, row: DailyValueData | undefined) => {
    const badges = bootstrap.badges ?? [];
    if (badges.length === 0) return null;
    const current = badgeDrafts[styleKeyOf(target)] ?? (row ? dailyValueBadgeIdOf(row) : null);
    return (
      <div className="badge-fields">
        <BadgeSelect badges={badges} value={current} onChange={applyBadge(target, row)} />
      </div>
    );
  };
  /** The badge draft a value save carries, if one stands. */
  const badgeDraftOf = (target: TargetRefData | null): { badgeId: string | null } | undefined =>
    badgeDrafts[styleKeyOf(target)] !== undefined
      ? { badgeId: badgeDrafts[styleKeyOf(target)] as string | null }
      : undefined;

  const entries = axisEntries(item, bootstrap);
  const hasAxis =
    entries.length > 0 && (item.targetGroupId !== null || item.targetPlatformAxis !== null);
  const base = { id: null, name: "基本（全校一律）" };
  // The 課程 headings (Issue #319) come from the grade master's
  // stage data: each 課程's grades sit under its heading, and a
  // school whose grades carry no stage shows no heading at all.
  const stageGroups =
    !single && hasAxis && item.targetPlatformAxis === "grade"
      ? gradeStageGroups(entries, bootstrap)
      : null;
  const axisFields = stageGroups ? stageGroups.flatMap((g) => g.entries) : entries;
  const stageGroupAt = new Map((stageGroups ?? []).map((g) => [g.entries[0]?.id, g] as const));
  const fields = single
    ? [
        {
          id: targetId,
          name: entries.find((e) => e.id === targetId)?.name ?? (hasAxis ? base.name : item.name),
        },
      ]
    : !hasAxis
      ? [base]
      : hasDailyBase(item)
        ? [base, ...axisFields]
        : axisFields;

  /** The option code a row holds, or "" for none. */
  const codeOf = (row: DailyValueData | undefined): string =>
    item.options.find((o) => o.id === row?.valueOptionId)?.code ?? "";
  // A 課程's 一括指定 (Issue #319, 給食 only): the chosen value
  // goes to each grade of the 課程 in turn, through the very
  // per-grade save (or clear, for 基本に従う) a row's own
  // control uses — no 課程-level value is stored. The writes
  // are gathered into one undo entry; a grade already holding
  // the value is left as it is. A write that fails stops the
  // run, and the notice says how far it got.
  const bulkOptions = [
    { code: "", label: hasDailyBase(item) ? "基本に従う" : "（なし）" },
    ...item.options.map((o) => ({ code: o.code, label: o.label })),
  ];
  const applyStageBulk = async (stage: string, group: GradeStageGroup["entries"], code: string) => {
    const plan = group.map((entry) => ({
      entry,
      target: targetRefForTarget(item, bootstrap, entry.id),
      current: codeOf(dailyValueForTarget(day, item, entry.id)),
    }));
    setBulkBusy(true);
    editor.api.beginOperation?.();
    let reached: string | null = null;
    try {
      for (const step of plan) {
        if (!step.target) continue;
        if (step.current !== code) {
          const target = step.target;
          const landed =
            code === ""
              ? await clear(target)
              : await save(
                  target,
                  code,
                  styleDraftsRef.current[styleKeyOf(target)],
                  badgeDraftOf(target),
                );
          if (!landed) {
            const failed = step.entry.name;
            const done = reached;
            // An expired sign-in has no notice of its own (the
            // screen takes over); any other failure keeps its
            // reason, after how far the run got.
            setNotice((reason) =>
              reason === null
                ? null
                : done
                  ? `${stage}の一括指定は${done}まで保存しました。${failed}から後は保存されていません（${reason}）`
                  : `${stage}の一括指定は保存できませんでした。どの学年も変わっていません（${reason}）`,
            );
            return;
          }
        }
        reached = step.entry.name;
      }
    } finally {
      editor.api.endOperation?.();
      setBulkBusy(false);
    }
  };
  const stageHeading = (group: GradeStageGroup) => {
    const name = group.stage ?? "課程の指定なし";
    const stage = group.stage;
    if (stage === null || !isGradeLunch(item)) {
      return <div className="daily-stage">{name}</div>;
    }
    const codes = group.entries.map((e) => codeOf(dailyValueForTarget(day, item, e.id)));
    const shared = codes.every((c) => c === codes[0]) ? (codes[0] ?? null) : null;
    return (
      <div className="daily-stage daily-stage-bulk">
        <span className="daily-stage-name">{name}</span>
        <ChoiceButtons
          label={`${item.name}（${name}を一括指定）`}
          options={bulkOptions}
          value={shared}
          disabled={bulkBusy}
          onChange={(code) => void applyStageBulk(stage, group.entries, code)}
        />
      </div>
    );
  };
  return (
    <div ref={panel} className="daily-cell" onKeyDown={(e) => closeOnEscape(e, onDeactivate)}>
      <strong>{item.name}</strong>
      {fields.map((entry, index) => {
        const target = entry.id === null ? null : targetRefForTarget(item, bootstrap, entry.id);
        const row =
          entry.id === null ? plainDailyValue(day, item) : dailyValueForTarget(day, item, entry.id);
        const key = styleKeyOf(target);
        const style = styleDrafts[key] ?? (row ? dailyValueStyleOf(row) : PLAIN_ENTRY_STYLE);
        const stageGroup = entry.id === null ? undefined : stageGroupAt.get(entry.id);
        const inherited =
          target !== null && hasDailyBase(item) ? plainDailyValue(day, item) : undefined;
        return (
          <div key={key}>
            {stageGroup && stageHeading(stageGroup)}
            <div className="daily-editor-row">
              <span className="daily-target-name">{entry.name}</span>
              <DailyValueControl
                item={item}
                value={row}
                inherit={target !== null && hasDailyBase(item)}
                placeholder={inherited ? dailyValueText(inherited, item) : undefined}
                label={
                  hasAxis && (!single || target !== null)
                    ? item.name + "（" + entry.name + "）"
                    : item.name
                }
                autoFocus={index === 0}
                seedText={index === 0 ? seedText : null}
                people={bootstrap.masters.staff}
                save={(value) => save(target, value, styleDrafts[key], badgeDraftOf(target))}
                clear={() => clear(target)}
                onNotice={setNotice}
                leaveGuards={leaveGuardsRef.current}
              />
              <button
                type="button"
                className={"daily-style-toggle " + entryStyleClassName(style)}
                aria-expanded={expanded === key}
                onClick={() => setExpanded(expanded === key ? null : key)}
              >
                見た目
              </button>
              {expanded === key && (
                <div className="daily-options">
                  {styleEditorFor(target, row)}
                  {badgeEditorFor(target, row)}
                </div>
              )}
            </div>
          </div>
        );
      })}
      {item.key === "bus" && hasAxis && (
        <p className="detail-note">空欄の便は「基本」の値を使います</p>
      )}
      <InputHint item={item} />
      {notice && (
        <p className="cell-notice" role="alert">
          {notice}
        </p>
      )}
    </div>
  );
}

/** The most choices, 基本に従う / （なし） included, a symbol
 *  item may have and still be offered as buttons (Issue #319). */
const SYMBOL_BUTTONS_MAX = 3;

/**
 * A few choices as a row of buttons (Issue #319), in the shape
 * of the settings' AudienceButtons: the chosen button carries
 * aria-pressed, so the choice reads the same to a keyboard and
 * a screen reader as on the screen. A null value presses none
 * (a 課程 whose grades differ). Focus, when asked for, lands on
 * the chosen button, or the first.
 */
function ChoiceButtons({
  label,
  options,
  value,
  onChange,
  disabled,
  autoFocus,
}: {
  label: string;
  options: { code: string; label: string }[];
  value: string | null;
  onChange: (code: string) => void;
  disabled?: boolean;
  autoFocus?: boolean | undefined;
}) {
  const focusIndex = Math.max(
    0,
    options.findIndex((o) => o.code === value),
  );
  return (
    <div className="daily-choice-buttons" role="group" aria-label={label}>
      {options.map((option, index) => (
        <button
          key={option.code}
          type="button"
          className="btn btn-small"
          aria-pressed={value === option.code}
          disabled={disabled}
          autoFocus={autoFocus && index === focusIndex}
          onClick={() => onChange(option.code)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

interface ControlProps {
  placeholder?: string | undefined;
  inherit?: boolean;
  item: ItemDefinitionData;
  value: DailyValueData | undefined;
  label: string;
  seedText?: string | null;
  /** Focus this control when the cell opens, so typing after the
   *  click or the seeding keystroke lands in it (PR #75 review). */
  autoFocus?: boolean;
  /** The staff roster, for person values. */
  people: BootstrapData["masters"]["staff"];
  save(value: unknown): Promise<boolean>;
  clear(): Promise<boolean>;
  onNotice(message: string | null): void;
  /** The owning cell's leave-guard set (Issue #194): a time
   *  control adds its commit-on-leave guard while it is shown. */
  leaveGuards?: Set<CellLeaveGuard>;
}

/**
 * One value's editor, shaped by the item's value type (DESIGN
 * schedule 6.2-6): a symbol is chosen, a time is typed, a person is
 * chosen from the roster. Enter commits the typed kinds; a choice
 * commits on change. Types the presets do not use for direct cell
 * input (persons lists, per-target time maps) stay read-only text.
 */
function DailyValueControl({
  placeholder,
  inherit,
  item,
  value,
  label,
  seedText,
  autoFocus,
  people,
  save,
  clear,
  onNotice,
  leaveGuards,
}: ControlProps) {
  const [sel, setSel] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [draftEnd, setDraftEnd] = useState<string | null>(null);
  // The clock dial floated beside this editor (Issue #192):
  // which field it edits, and where it opens. The dial writes
  // the draft only — Enter saves and an outside press discards,
  // exactly as for typed input.
  const [dial, setDial] = useState<{ which: "start" | "end"; x: number; y: number } | null>(null);
  const startInputRef = useRef<HTMLInputElement | null>(null);
  const endInputRef = useRef<HTMLInputElement | null>(null);
  const startDialButtonRef = useRef<HTMLButtonElement | null>(null);
  const endDialButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialOverlayRef = useRef<HTMLDivElement | null>(null);

  /** Closes the dial and hands focus back to the field it was
   *  opened from (PR #193 review): the dial's buttons hold focus
   *  while it is open, so without this the focus falls to the
   *  page body when the dial goes away, and the cell's own Esc
   *  and the field's Enter stop reaching the editor. */
  const closeDial = () => {
    const which = dial?.which;
    setDial(null);
    (which === "end" ? endInputRef.current : startInputRef.current)?.focus({
      preventScroll: true,
    });
  };

  // The dial's position is fixed when it opens; if the table
  // scrolls while it is open, the dial would stay behind,
  // detached from its cell — close it instead (PR #193 review,
  // optional point).
  useEffect(() => {
    if (!dial) return;
    const onScroll = () => closeDial();
    window.addEventListener("scroll", onScroll, true);
    return () => window.removeEventListener("scroll", onScroll, true);
  }, [dial]);

  // Each target's row holds its own dial, so opening another
  // row's would leave this one standing and two dials would
  // overlap (Issue #351). A primary press, or the focus moving,
  // outside this dial and its own fields and buttons closes it,
  // as a ClockPicker's dial does. The focus goes back to the
  // field only for a press: a moved focus has its own place.
  useEffect(() => {
    if (!dial) return;
    const isOwn = (target: EventTarget | null) =>
      target instanceof Node &&
      [dialOverlayRef, startInputRef, endInputRef, startDialButtonRef, endDialButtonRef].some(
        (ref) => ref.current?.contains(target),
      );
    const onPointerDown = (e: PointerEvent) => {
      if (e.button === 0 && !isOwn(e.target)) closeDial();
    };
    const onFocusIn = (e: FocusEvent) => {
      if (!isOwn(e.target)) setDial(null);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
    };
  }, [dial]);

  // Issue #194: the commit this editor runs when the cell is
  // about to lose the turn to an outside press or another cell.
  // The latest closure is kept in a ref (assigned below, where
  // the commit functions live) so the guard registered once —
  // here, before the value-type branches — always sees the
  // current draft. Only time editors register a guard; every
  // other kind keeps ending its turn by dropping the draft.
  const commitOnLeaveRef = useRef<() => Promise<boolean>>(async () => true);
  useEffect(() => {
    if (!leaveGuards) return;
    if (item.valueType !== "time" && item.valueType !== "time_range") return;
    const guard: CellLeaveGuard = () => commitOnLeaveRef.current();
    leaveGuards.add(guard);
    return () => {
      leaveGuards.delete(guard);
    };
  }, [leaveGuards, item.valueType]);

  const toggleDial = (which: "start" | "end", e: ReactMouseEvent<HTMLButtonElement>) => {
    if (dial?.which === which) {
      closeDial();
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const width = 268;
    const height = 348;
    const x = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const y =
      rect.bottom + 6 + height <= window.innerHeight
        ? rect.bottom + 6
        : Math.max(8, rect.top - height - 6);
    setDial({ which, x, y });
  };

  /** Esc while the dial is open closes the dial alone; the
   *  cell's own Esc (closeOnEscape on the wrapping div) ends
   *  the editing only once the dial is gone. */
  const closeDialOnEscape = (e: ReactKeyboardEvent) => {
    if (!dial || e.key !== "Escape" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    closeDial();
  };

  const currentSelect =
    item.valueType === "symbol" || item.valueType === "code"
      ? (item.options.find((o) => o.id === value?.valueOptionId)?.code ?? "")
      : item.valueType === "boolean"
        ? value?.valueBoolean === null || value?.valueBoolean === undefined
          ? ""
          : String(value.valueBoolean)
        : item.valueType === "person"
          ? (value?.valuePersonId ?? "")
          : "";
  const selectValue = sel ?? currentSelect;

  const onSelect = async (next: string) => {
    setSel(next);
    const ok =
      next === ""
        ? value
          ? await clear()
          : true
        : await save(item.valueType === "boolean" ? next === "true" : next);
    if (!ok) setSel(currentSelect);
  };

  // A symbol item with few choices (Issue #319): three or fewer
  // in all, counting 基本に従う / （なし）, are offered as buttons
  // rather than a drop-down — one press chooses, and saves, just
  // as a drop-down choice does. Pressing the choice already made
  // writes nothing, as re-choosing it in a drop-down would not.
  if (item.valueType === "symbol" && item.options.length + 1 <= SYMBOL_BUTTONS_MAX) {
    return (
      <ChoiceButtons
        label={label}
        options={[
          { code: "", label: inherit ? "基本に従う" : "（なし）" },
          ...item.options.map((o) => ({ code: o.code, label: o.label })),
        ]}
        value={selectValue}
        autoFocus={autoFocus}
        onChange={(next) => {
          if (next !== selectValue) void onSelect(next);
        }}
      />
    );
  }
  if (item.valueType === "symbol" || item.valueType === "code") {
    return (
      <select
        aria-label={label}
        value={selectValue}
        autoFocus={autoFocus}
        onChange={(e) => void onSelect(e.target.value)}
      >
        <option value="">{inherit ? "基本に従う" : "（なし）"}</option>
        {item.options.map((o) => (
          <option key={o.id} value={o.code}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }
  if (item.valueType === "boolean") {
    return (
      <select
        aria-label={label}
        value={selectValue}
        autoFocus={autoFocus}
        onChange={(e) => void onSelect(e.target.value)}
      >
        <option value="">（なし）</option>
        <option value="true">○</option>
        <option value="false">×</option>
      </select>
    );
  }
  if (item.valueType === "person") {
    return (
      <select
        aria-label={label}
        value={selectValue}
        autoFocus={autoFocus}
        onChange={(e) => void onSelect(e.target.value)}
      >
        <option value="">（なし）</option>
        {people
          .filter((p) => typeof p.name === "string")
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
      </select>
    );
  }

  const text = draft ?? value?.valueText ?? seedText ?? "";
  const time = draft ?? value?.valueTime ?? seedText ?? "";
  const timeEnd = draftEnd ?? value?.valueTimeEnd ?? "";
  const number =
    draft ??
    (value?.valueNumber !== null && value?.valueNumber !== undefined
      ? String(value.valueNumber)
      : "") ??
    "";

  // A landed write hands the display back to the server value:
  // the draft clears, so a value another person saves later is
  // what the next read shows, not this stale text (PR #75 review).
  const commitText = async () => {
    const next = text.trim();
    if (next === "") {
      if (value && (await clear())) setDraft(null);
      return;
    }
    if (await save(next)) setDraft(null);
  };
  /** Enter's commit for a time, shared with the leave guard
   *  (Issue #194): true when the value landed (or there was
   *  nothing to land); false when it did not — an invalid shape,
   *  with the notice shown, or a save that failed. Enter ignores
   *  the result, as before; the guard reads it to decide whether
   *  the cell may close. */
  const commitTime = async (): Promise<boolean> => {
    const next = time.trim();
    if (next === "") {
      if (!value) return true;
      if (await clear()) {
        setDraft(null);
        return true;
      }
      return false;
    }
    if (!isValidTimeString(next)) {
      onNotice("時刻は HH:MM の形で入力してください");
      return false;
    }
    onNotice(null);
    if (await save(next)) {
      setDraft(null);
      return true;
    }
    return false;
  };
  const commitRange = async (): Promise<boolean> => {
    const startsAt = time.trim();
    const endsAt = timeEnd.trim();
    if (!isValidTimeString(startsAt) || !isValidTimeString(endsAt)) {
      onNotice("時刻は HH:MM の形で入力してください");
      return false;
    }
    if (timeToMinutes(endsAt) <= timeToMinutes(startsAt)) {
      onNotice("終了は開始より後の時刻にしてください");
      return false;
    }
    onNotice(null);
    if (await save({ startsAt, endsAt })) {
      setDraft(null);
      setDraftEnd(null);
      return true;
    }
    return false;
  };

  // The leave guard's commit (Issue #194): an untouched editor
  // has nothing to save — the tables must not see a write for a
  // press that changed nothing. A seeded or shown value is not
  // a draft; only what the user actually set is.
  commitOnLeaveRef.current = async () => {
    if (item.valueType === "time") {
      return draft === null ? true : commitTime();
    }
    if (item.valueType === "time_range") {
      return draft === null && draftEnd === null ? true : commitRange();
    }
    return true;
  };
  const commitNumber = async () => {
    const next = number.trim();
    if (next === "") {
      if (value && (await clear())) setDraft(null);
      return;
    }
    const parsed = Number(next);
    if (!Number.isFinite(parsed)) {
      onNotice("数値で入力してください");
      return;
    }
    onNotice(null);
    if (await save(parsed)) setDraft(null);
  };

  // The dial overlay, portaled to the page: the table wraps
  // clip what overflows them, so the dial cannot live inside
  // the cell. useCloseOnOutsidePointer treats a press on it as
  // a press inside this editor, and Esc closes it alone first.
  const dialOverlay = dial
    ? createPortal(
        <div
          ref={dialOverlayRef}
          className="cell-clock-overlay"
          style={{ left: dial.x, top: dial.y }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.stopPropagation();
              closeDial();
            }
          }}
        >
          <ClockDial
            value={dial.which === "end" ? timeEnd : time}
            onChange={(v) => (dial.which === "end" ? setDraftEnd(v) : setDraft(v))}
            onClose={closeDial}
          />
        </div>,
        document.body,
      )
    : null;

  if (item.valueType === "time") {
    return (
      <>
        <input
          ref={startInputRef}
          aria-label={label}
          value={time}
          placeholder={placeholder ?? "HH:MM"}
          autoFocus={autoFocus}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            closeDialOnEscape(e);
            if (isCommitEnter(e)) {
              e.preventDefault();
              void commitTime();
            }
          }}
        />
        <button
          ref={startDialButtonRef}
          type="button"
          className="btn btn-small"
          aria-label={`${label}を時計盤で選ぶ`}
          aria-expanded={dial?.which === "start"}
          onClick={(e) => toggleDial("start", e)}
          onKeyDown={closeDialOnEscape}
        >
          時計盤
        </button>
        {dialOverlay}
      </>
    );
  }
  if (item.valueType === "time_range") {
    return (
      <>
        <span className="time-range-editor">
          <input
            ref={startInputRef}
            aria-label={`${label} 開始`}
            value={time}
            placeholder="HH:MM"
            autoFocus={autoFocus}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              closeDialOnEscape(e);
              if (isCommitEnter(e)) {
                e.preventDefault();
                void commitRange();
              }
            }}
          />
          <button
            ref={startDialButtonRef}
            type="button"
            className="btn btn-small"
            aria-label={`${label}の開始を時計盤で選ぶ`}
            aria-expanded={dial?.which === "start"}
            onClick={(e) => toggleDial("start", e)}
            onKeyDown={closeDialOnEscape}
          >
            時計盤
          </button>
          <span>〜</span>
          <input
            ref={endInputRef}
            aria-label={`${label} 終了`}
            value={timeEnd}
            placeholder="HH:MM"
            onChange={(e) => setDraftEnd(e.target.value)}
            onKeyDown={(e) => {
              closeDialOnEscape(e);
              if (isCommitEnter(e)) {
                e.preventDefault();
                void commitRange();
              }
            }}
          />
          <button
            ref={endDialButtonRef}
            type="button"
            className="btn btn-small"
            aria-label={`${label}の終了を時計盤で選ぶ`}
            aria-expanded={dial?.which === "end"}
            onClick={(e) => toggleDial("end", e)}
            onKeyDown={closeDialOnEscape}
          >
            時計盤
          </button>
        </span>
        {dialOverlay}
      </>
    );
  }
  if (item.valueType === "number") {
    return (
      <input
        aria-label={label}
        value={number}
        inputMode="decimal"
        autoFocus={autoFocus}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (isCommitEnter(e)) {
            e.preventDefault();
            void commitNumber();
          }
        }}
      />
    );
  }
  if (item.valueType === "text") {
    return (
      <input
        aria-label={label}
        value={text}
        autoFocus={autoFocus}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (isCommitEnter(e)) {
            e.preventDefault();
            void commitText();
          }
        }}
      />
    );
  }
  // persons / target_time_map / event_list (handled by EntryCell):
  // no direct cell editor in this issue; the value stays readable.
  return <>{value ? dailyValueText(value, item) : ""}</>;
}
