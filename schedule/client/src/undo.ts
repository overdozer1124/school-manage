import { linkLabelOf } from "@school-manage/calendar-types";
import { ApiError, type ScheduleApi } from "./api";
import { eventTitle } from "./lib";
import type {
  AttachmentData,
  BootstrapData,
  DailyValueData,
  EventValueData,
  RangeData,
  TargetRefData,
} from "./types";
import { eventValueInputOf } from "./QuickPopover";

/**
 * Undo / redo for the table's edits (Issue #224).
 *
 * The history lives in the browser, for the screen's lifetime
 * only (論点3): a reload forgets it. It records only this
 * reader's own edits made on the table — events and absences
 * (add / change / delete / move / confirm), their additional
 * items, their attachments (Issue #253: an attach / detach, and
 * the files a delete took with it), the daily values, a day's
 * entry order and the month
 * notes (論点2) — never the duty panel, the settings or the
 * publications. One screen operation is one history entry,
 * however many saves it took (論点7): the screen's editing
 * sessions (a cell's input and its follow-up popover, a
 * detail modal) open and close an explicit operation boundary
 * (beginOperation / endOperation on the API口), and a save
 * made outside any session is an operation of its own. No
 * timing and no re-read decides where an entry ends.
 *
 * Events and absences are platform records guarded by their
 * revision. Each record step remembers the content and the
 * revision before and after, and a registry remembers the
 * revision this reader's own saves last produced for every
 * record; undo and redo write against that revision, so a
 * record somebody else changed in the meantime refuses with
 * the platform's 409, the entry is dropped, and the screen
 * says so instead of overwriting the other person's work
 * (論点5). Before any step writes, it also checks what the
 * screen last saw of its target — the record's content, or,
 * for the targets that carry no revision (the additional
 * items, the daily values, a day's order, the month notes),
 * their current state — against the state the operation left
 * behind; a target somebody else changed since is a conflict
 * the same way, never silently overwritten. That check is
 * what keeps a chain of this reader's own operations honest:
 * a colleague's change that a later own edit folded in is
 * still seen when the earlier entry is undone. (A delete's
 * undo writes no order, so no such check stands over the
 * day orders for it — see below.)
 *
 * A delete is undone by creating the record again under its
 * original id (the platform honours the id it is given, and
 * a delete removes the row), then re-saving the additional
 * items captured before the delete (論点6). The day orders
 * are neither captured nor written back: a delete does not
 * take the entry's place in a day's stored sequence with it
 * (only the order saves touch that table, and they merge),
 * so the record stands back up in the place the sequence
 * still holds for its id — and because no order is ever
 * written, a colleague's reorder of the day, whenever it
 * happened, is never overwritten by a delete's undo and
 * never reads as its conflict either (re-review 必須1 had
 * the capture compared and written back; the comparison
 * mistook orders remembered from another view's reading, or
 * from before a colleague's reorder, for a change made
 * after the delete, and took the stood-up record back down
 * — 再々レビュー 必須1). A day order step of its own is
 * restored by replacement, not by the day-to-day save: that
 * save merges into the stored sequence and could never take
 * an order away, so the undo names `replace` and the day
 * stands exactly as it stood. The replacement names a
 * scope — the entries the undo's own view of the day
 * covered — and rewrites only their slots: a family table's
 * undo restores its own subsequence and keeps the positions
 * of the staff-only entries it never saw (re-review, 必須1).
 * A record can only be stood back up from a complete
 * snapshot: a shape the platform shaped for a reader who
 * may not see everything (a colleague's leave, an event
 * read in a family table) cannot be recreated without
 * losing what it hides, so such a step is refused as
 * unrestorable instead (必須4). The one key a snapshot may
 * lack without anything hiding behind it is an absence's
 * classification, when the school defines no classification
 * under the absence's kind at all: the public shape drops
 * the key even for an absence that stands under none, so
 * that one is stood back up under no classification
 * (再々レビュー 必須2).
 *
 * Before a step whose target carries no revision writes —
 * a daily value, a day's order, the month notes — the day
 * (or the month) is read again in the view the step was
 * taken in, and the fresh reading replaces what the screen
 * remembered of it, so the standing check compares against
 * what stands now, not against a memory another person's
 * save has since moved (必須3). A row another person has
 * deleted since says nothing in that comparison: it stands
 * in neither the fresh order nor the fresh reading's
 * records, so it is left out of both sides (任意の点).
 *
 * An undo or a redo runs one at a time; a second call while
 * one is in flight is turned away. When an entry fails
 * halfway for a reason other than a conflict, the steps that
 * already landed are walked back the other way, and an entry
 * that came back whole stays in its stack to be tried again
 * — a failure never quietly swallows a piece of history.
 */

type SubjectKind = "event" | "absence";
type RecordMap = Record<string, unknown>;
type EntryRef = { kind: SubjectKind; id: string };
/** One additional item, in the input shape setEventValues takes. */
type ValueInput = { itemDefinitionId: string; target?: TargetRefData | null; value: unknown };

/** A record step: the record stood as `before` before the
 *  operation and as `after` after it; a null side means the
 *  record did not exist on that side (a create / a delete).
 *  The revisions the record carried on each side ride along:
 *  an undo or a redo is only ever written when the record
 *  still stands as the step's far side says it should, and a
 *  successful application refreshes the boundary revisions of
 *  every step whose side the record now matches. A delete's
 *  step also carries the record's additional items, captured
 *  before the delete, so undoing the delete restores them
 *  too (論点6). It carries no day orders: the stored
 *  sequence keeps the deleted entry's place (see the head
 *  comment), so there is nothing to restore and nothing to
 *  check. */
interface RecordStep {
  type: "record";
  subjectKind: SubjectKind;
  id: string;
  label: string;
  before: RecordMap | null;
  after: RecordMap | null;
  beforeRevision: number | null;
  afterRevision: number | null;
  restoreValues?: EventValueData[];
  /** The ids of the record's attachments, captured before a
   *  delete (Issue #253 論点2): the delete soft-deletes them
   *  with the record, and undoing the delete restores them by
   *  id after the record stands again. */
  restoreAttachments?: string[];
}

/** One attachment's attach / detach (Issue #253): the file
 *  stood attached after the operation when `present` is true.
 *  Attaching and detaching are soft operations on the platform
 *  (a detach keeps the bytes for the undo window), so both
 *  directions are plain calls, no snapshot needed. */
interface AttachmentStep {
  type: "attachment";
  attachmentId: string;
  label: string;
  present: boolean;
}

/** A converted entry's attachments changing hands (Issue #253
 *  必須4): the provisional or undecided event's files move to
 *  the absence it became, by id, before the event goes away.
 *  The step carries the ids the move landed, so the undo hands
 *  exactly those files back — never a file somebody else has
 *  since attached to the absence. */
interface AttachmentMoveStep {
  type: "attachmentMove";
  label: string;
  fromKind: SubjectKind;
  fromId: string;
  toKind: SubjectKind;
  toId: string;
  attachmentIds: string[];
}

interface EventValuesStep {
  type: "eventValues";
  subjectKind: SubjectKind;
  subjectId: string;
  label: string;
  before: ValueInput[];
  after: ValueInput[];
}

/** One daily value's state on one side of an operation: the
 *  cell either held a value or held nothing. A seen cell keeps
 *  its stored row, converted back into a writable value only
 *  when the state is applied; a cell written in this session
 *  keeps the value that was sent. */
interface DailyCellState {
  present: boolean;
  value?: unknown;
  row?: DailyValueData;
  /** The cell's text style (Issue #250), for a state a
   *  session write left: a seen row carries its own, in the
   *  row. A write that named no style leaves the stored one
   *  standing, so the state after it takes the style of the
   *  state before it. */
  textColor?: string | null;
  bold?: boolean;
  /** The cell's badge (Issue #251), under the style's own
   *  rule: a seen row carries its own; a write that named no
   *  badge leaves the stored one standing, so the state after
   *  it takes the badge of the state before it. */
  badgeId?: string | null;
}

interface DailyValueStep {
  type: "dailyValue";
  date: string;
  itemDefinitionId: string;
  target: TargetRefData | null;
  slot: string;
  label: string;
  before: DailyCellState;
  after: DailyCellState;
  /** The view the edit was made in: the undo re-reads the
   *  day in that view before it checks and writes. */
  viewId: string | null;
}

interface DayOrderStep {
  type: "dayOrder";
  date: string;
  label: string;
  before: EntryRef[];
  after: EntryRef[];
  /** The view the reorder was made in, as above. */
  viewId: string | null;
}

interface MonthNoteStep {
  type: "monthNote";
  viewId: string;
  month: string;
  label: string;
  before: { lifeGoal: string | null; healthGoal: string | null };
  after: { lifeGoal: string | null; healthGoal: string | null };
}

/** A staff request's decision (Issue #266 論点5付随): the
 *  decider approved it (the approval made the entry) or
 *  rejected it. Undoing asks the server to walk the decision
 *  back — the entry an approval made goes away, and the
 *  request waits again — and redoing decides it again the same
 *  way, with the same corrected record. `revision` is the
 *  request's revision as the latest application left it: each
 *  direction writes against it, so a request somebody else has
 *  decided in the meantime refuses with the server's 409. */
interface RequestDecisionStep {
  type: "requestDecision";
  label: string;
  requestId: string;
  decision: "approve" | "reject";
  revision: number;
  record?: RecordMap;
  values?: ValueInput[];
  reason?: string | null;
}

export type UndoStep =
  | RequestDecisionStep
  | RecordStep
  | EventValuesStep
  | DailyValueStep
  | DayOrderStep
  | MonthNoteStep
  | AttachmentStep
  | AttachmentMoveStep;

/** One screen operation (論点7): its steps, the noun phrase
 *  that names it (「『委員会』の移動」) for the buttons and the
 *  notices, and the subject's quoted name for the conflict
 *  notice (論点5). */
export interface UndoEntry {
  label: string;
  subject: string;
  steps: UndoStep[];
}

export type UndoOutcome =
  | { kind: "done"; entry: UndoEntry }
  | { kind: "conflict"; entry: UndoEntry }
  | { kind: "failed"; entry: UndoEntry; message: string; restored: boolean }
  | { kind: "empty" };

const HISTORY_LIMIT = 20;

/** A step's target no longer stands as the operation left it:
 *  somebody else changed it in the meantime. Raised inside an
 *  application and read as the conflict outcome, like the
 *  platform's 409. */
class UndoConflict extends Error {}

/** A step can never be applied, however often it is tried:
 *  undoing the delete of a colleague's leave whose texts this
 *  reader may not see — the snapshot the screen holds is the
 *  restricted shape, without the classification or the texts,
 *  so the record cannot be stood back up as it was. */
class UndoUnrestorable extends Error {}

function stringField(record: RecordMap, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value !== "" ? value : null;
}

function revisionOf(record: RecordMap): number | null {
  const value = record["revision"];
  return typeof value === "number" ? value : null;
}

function clone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

/** The month after a YYYY-MM month, as YYYY-MM. */
function nextMonth(month: string): string {
  const [year, mon] = month.split("-").map(Number);
  const next = new Date(Date.UTC(year as number, (mon as number) - 1 + 1, 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** A target reference in either shape the screen meets: the
 *  input union (TargetRefData) or a stored row's looser one. */
type AnyTargetRef = { axis: string; id: string; axisKey?: string };

function targetKeyOf(ref: AnyTargetRef | null | undefined, targetId?: string | null): string {
  // An app-axis target is one row of one of the item's own
  // target groups, and a stored row names that target by id
  // alone — the server keeps no targetRef for it
  // (schedule/src/dailyValues/target) — so both shapes key
  // by the id: the key a range reading files the value under
  // is then the key its saves and write-backs look up, and a
  // stands-check compares the cell with itself, not with an
  // empty slot under a differently spelled key.
  if (ref)
    return ref.axis === "app" ? `id:${ref.id}` : `${ref.axis}:${ref.id}:${ref.axisKey ?? ""}`;
  return targetId ? `id:${targetId}` : "";
}

function dailyKey(
  date: string,
  itemDefinitionId: string,
  slot: string,
  target: AnyTargetRef | null | undefined,
  targetId?: string | null,
): string {
  return `${date}|${itemDefinitionId}|${slot}|${targetKeyOf(target, targetId)}`;
}

/** The fields of a platform record that describe the record
 *  itself rather than its content — its revision and the
 *  bookkeeping of who saved it last and when. A snapshot read
 *  from a range and the record a save answers with can differ
 *  in these without the content having moved at all, so every
 *  content comparison in this file leaves them out. */
const RECORD_META_KEYS = new Set([
  "revision",
  "createdBy",
  "createdAt",
  "updatedBy",
  "updatedVia",
  "updatedAt",
  // The platform keeps the confirmation stamps consistent
  // with the certainty on every save (Issue #85), so a
  // record read back can carry stamps the snapshot the step
  // was taken from does not: the stamps are the platform's
  // bookkeeping, not the content anybody chose.
  "confirmedBy",
  "confirmedAt",
  // The attachment and link counts (Issues #253 and #360) and
  // the attachments the marks open (Issue #362) ride on staff
  // reads the same way: attaching a file changes no content of
  // the record itself, and the attachment steps below carry that
  // history.
  "attachmentCount",
  "linkCount",
  "attachmentItems",
]);

/** Whether two record contents say the same thing, leaving
 *  the meta fields out (and, when `except` names more keys,
 *  those too). A key missing on one side reads as null. */
function sameRecordContent(
  a: RecordMap,
  b: RecordMap,
  except: ReadonlySet<string> = RECORD_META_KEYS,
): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (except.has(key)) continue;
    // Active records may omit the flag. Undo sends false to explicitly restore them.
    if (key === "movementOrigin" || (key === "movedFrom" && !a[key] && !b[key])) continue;
    if (key === "cancelled" && (a[key] === true) === (b[key] === true)) continue;
    if (JSON.stringify(a[key] ?? null) !== JSON.stringify(b[key] ?? null)) return false;
  }
  return true;
}

/** Whether two record contents differ only in their dates —
 *  a drag's move (Issue #50), which the label names 移動. */
function isMoveOnly(before: RecordMap, after: RecordMap, subjectKind: SubjectKind): boolean {
  const dateKeys = subjectKind === "event" ? ["startsOn", "endsOn"] : ["fromDate", "toDate"];
  const except = new Set([...RECORD_META_KEYS, ...dateKeys]);
  if (!sameRecordContent(before, after, except)) return false;
  return dateKeys.some((key) => (before[key] ?? null) !== (after[key] ?? null));
}

export interface UndoHooks {
  /** The bootstrap the labels read item and record names from;
   *  it arrives after the API口 exists, so it is read lazily. */
  getBootstrap: () => BootstrapData | null;
  /** The stacks or the gathered entry changed: redraw. */
  notify: () => void;
}

export interface UndoableApi {
  api: ScheduleApi;
  canUndo: () => boolean;
  canRedo: () => boolean;
  undoLabel: () => string | null;
  redoLabel: () => string | null;
  /** Close the entry still being gathered, if any. */
  flushPending: () => void;
  /** The operation boundaries (論点7), also on the API口. */
  beginOperation: () => void;
  endOperation: () => void;
  undo: () => Promise<UndoOutcome>;
  redo: () => Promise<UndoOutcome>;
}

export function createUndoableApi(raw: ScheduleApi, hooks: UndoHooks): UndoableApi {
  const undoStack: UndoEntry[] = [];
  const redoStack: UndoEntry[] = [];
  /** The revision this reader's own saves last produced, per
   *  record — undo and redo write against it, never against a
   *  revision a re-read brought in (論点5). */
  const revisions = new Map<string, number>();
  /** The latest record contents this screen has seen, per
   *  record: the before side of the next edit. */
  const recordCache = new Map<string, RecordMap>();
  /** The latest day orders seen, per date. */
  const orderCache = new Map<string, EntryRef[]>();
  /** The latest daily value state seen, per cell. */
  const dailyCache = new Map<string, DailyCellState>();
  /** The latest month notes seen, per view and month. */
  const noteCache = new Map<string, { lifeGoal: string | null; healthGoal: string | null }>();
  /** The records the latest re-read of a day carried, per
   *  date (see rereadDay): the order check's witness for
   *  rows another person has deleted since a step was taken. */
  const freshPresent = new Map<string, Set<string>>();

  let pendingSteps: UndoStep[] = [];
  /** The operation boundaries currently open (論点7): while
   *  any is open, saves gather into the pending entry, which
   *  closes when the last boundary closes. A save made with
   *  no boundary open is an operation of its own (see
   *  noteStep). */
  let operationDepth = 0;
  /** An undo or a redo in flight: a second one is turned
   *  away until this one settles, so a held-down Ctrl+Z or a
   *  double press can never run two applications at once. */
  let applying = false;

  const recordKey = (subjectKind: SubjectKind, id: string) => `${subjectKind}:${id}`;

  // ---- names for the labels ------------------------------------

  function recordName(record: RecordMap, subjectKind: SubjectKind): string {
    if (subjectKind === "event") return eventTitle(record);
    const bootstrap = hooks.getBootstrap();
    const purpose = stringField(record, "purpose");
    if (purpose) return purpose;
    const staffId = stringField(record, "staffId");
    const staff = bootstrap?.masters.staff.find((s) => s.id === staffId);
    return staff ? `${staff.name}さんの不在` : "不在";
  }

  /** A request's name for the labels: what its record is
   *  called, as an entry of that kind would be. */
  function requestName(record: RecordMap, subjectKind: SubjectKind): string {
    return recordName(record, subjectKind);
  }

  function recordStepLabel(
    subjectKind: SubjectKind,
    before: RecordMap | null,
    after: RecordMap | null,
    override?: string,
  ): string {
    const named = after ?? before;
    const name = named ? recordName(named, subjectKind) : "記録";
    if (override) return `『${name}』の${override}`;
    if (before === null) return `『${name}』の追加`;
    if (after === null) return `『${name}』の削除`;
    if (isMoveOnly(before, after, subjectKind)) return `『${name}』の移動`;
    return `『${name}』の変更`;
  }

  function itemName(itemDefinitionId: string): string {
    return (
      hooks.getBootstrap()?.itemDefinitions.find((i) => i.id === itemDefinitionId)?.name ?? "項目"
    );
  }

  // ---- the caches ----------------------------------------------

  function cacheRecord(subjectKind: SubjectKind, record: RecordMap): void {
    const id = stringField(record, "id");
    if (id) recordCache.set(recordKey(subjectKind, id), clone(record));
  }

  /** The view the latest range reading was taken in: the
   *  caches' contents belong to that view's reading, and a
   *  step recorded now is stamped with it, so its undo can
   *  re-read in the same view. */
  let harvestViewId: string | null = null;

  /** What a range reading says about the days' own state —
   *  their orders, their daily values, the view's month
   *  notes — apart from the records themselves. A reading
   *  replaces this state for the days and months it covers:
   *  a cell another person cleared since the last reading
   *  leaves the memory, instead of standing in it forever
   *  (re-review, 必須3). */
  function harvestDayState(range: RangeData): void {
    for (const day of range.days) {
      orderCache.set(day.date, clone(day.entryOrder));
      const prefix = `${day.date}|`;
      for (const key of [...dailyCache.keys()]) {
        if (key.startsWith(prefix)) dailyCache.delete(key);
      }
      for (const value of day.dailyValues) {
        dailyCache.set(
          dailyKey(value.date, value.itemDefinitionId, value.slot, value.targetRef, value.targetId),
          { present: true, row: clone(value) },
        );
      }
    }
    // The notes of the months this reading spans, for its
    // view: a month whose note another person cleared comes
    // back with no row, so its memory is cleared first and
    // only the notes that stand are set again.
    const months: string[] = [];
    for (let m = range.from.slice(0, 7); m <= range.to.slice(0, 7); m = nextMonth(m)) {
      months.push(m);
    }
    for (const month of months) noteCache.delete(`${range.view.id}|${month}`);
    for (const note of range.monthNotes) {
      noteCache.set(`${range.view.id}|${note.month}`, {
        lifeGoal: note.lifeGoal,
        healthGoal: note.healthGoal,
      });
    }
  }

  function harvestRange(range: RangeData): void {
    harvestViewId = range.view.id;
    for (const day of range.days) {
      for (const event of day.events) cacheRecord("event", event);
      for (const absence of day.absences) cacheRecord("absence", absence);
    }
    for (const group of range.undecided) {
      for (const event of group.events) cacheRecord("event", event);
    }
    harvestDayState(range);
  }

  /** Reads one day again in the view a step was taken in,
   *  and lets the fresh reading replace the day's remembered
   *  state (harvestDayState) — the records' cache is left
   *  alone, so a shaped reading cannot downgrade what the
   *  screen knows of a record's content. A step taken with
   *  no view known keeps the memory it has. */
  async function rereadDay(date: string, viewId: string | null): Promise<void> {
    if (!viewId) return;
    const range = await raw.getRange({ from: date, to: date, viewId });
    harvestDayState(range);
    // The records this reading of the day carried, in its
    // view: the order check reads them to tell a row another
    // person has deleted since (it stands in neither this
    // set nor the day's fresh order) from one whose place
    // merely moved.
    const present = new Set<string>();
    for (const day of range.days) {
      if (day.date !== date) continue;
      for (const event of day.events) {
        const id = stringField(event as RecordMap, "id");
        if (id) present.add(recordKey("event", id));
      }
      for (const absence of day.absences) {
        const id = stringField(absence as RecordMap, "id");
        if (id) present.add(recordKey("absence", id));
      }
    }
    freshPresent.set(date, present);
  }

  /** The same re-read for a month's notes, in their view. */
  async function rereadMonth(viewId: string, month: string): Promise<void> {
    const from = `${month}-01`;
    const [year, mon] = month.split("-").map(Number);
    const last = new Date(Date.UTC(year as number, mon as number, 0)).getUTCDate();
    const to = `${month}-${String(last).padStart(2, "0")}`;
    const range = await raw.getRange({ from, to, viewId });
    harvestDayState(range);
  }

  /** A stored row back into the input shape a save takes, or
   *  null when the row can no longer be written (its item or
   *  option is gone) — the same conversion the popover uses. */
  function valueInputOf(row: EventValueData | DailyValueData): ValueInput | null {
    const bootstrap = hooks.getBootstrap();
    if (!bootstrap) return null;
    const input = eventValueInputOf(row as EventValueData, bootstrap);
    return input
      ? { itemDefinitionId: input.itemDefinitionId, target: input.target, value: input.value }
      : null;
  }

  // ---- gathering one operation's steps -------------------------

  function beginOperation(): void {
    operationDepth++;
  }

  function endOperation(): void {
    if (operationDepth > 0) operationDepth--;
    if (operationDepth === 0) closePending();
  }

  function noteStep(step: UndoStep): void {
    // A new edit buries the redoable entries (論点8).
    if (pendingSteps.length === 0) redoStack.length = 0;
    pendingSteps.push(step);
    hooks.notify();
    // Outside any session, the save that brought this step is
    // the whole operation: close its entry now, so the next
    // unrelated save never gathers into it.
    if (operationDepth === 0) closePending();
  }

  function closePending(): void {
    if (pendingSteps.length === 0) return;
    const steps = pendingSteps;
    pendingSteps = [];
    const first = steps[0] as UndoStep;
    const subject =
      first.type === "record"
        ? `『${recordName((first.before ?? first.after) as RecordMap, first.subjectKind)}』`
        : first.label;
    undoStack.push({ label: first.label, subject, steps });
    while (undoStack.length > HISTORY_LIMIT) undoStack.shift();
    hooks.notify();
  }

  // ---- applying an entry ---------------------------------------

  /** Re-point every step that names a record whose id changed
   *  when it was created again (論点6: the platform honours the
   *  id it is given, so this is the unlikely road — but a step
   *  must never point at an id that no longer stands for the
   *  record). */
  function remapId(subjectKind: SubjectKind, oldId: string, newId: string): void {
    const visit = (entry: UndoEntry) => {
      for (const step of entry.steps) {
        if (step.type === "record" && step.subjectKind === subjectKind && step.id === oldId) {
          step.id = newId;
        }
        if (
          step.type === "eventValues" &&
          step.subjectKind === subjectKind &&
          step.subjectId === oldId
        ) {
          step.subjectId = newId;
        }
        if (step.type === "dayOrder") {
          for (const ref of [...step.before, ...step.after]) {
            if (ref.kind === subjectKind && ref.id === oldId) ref.id = newId;
          }
        }
      }
    };
    for (const entry of [...undoStack, ...redoStack]) visit(entry);
    const oldKey = recordKey(subjectKind, oldId);
    const cached = recordCache.get(oldKey);
    if (cached) {
      recordCache.delete(oldKey);
      recordCache.set(recordKey(subjectKind, newId), cached);
    }
  }

  /** The keys of a record's complete shape — every field of
   *  the platform's own schema (calendar-types' absenceSchema
   *  / calendarEventRecordSchema), present with a value or
   *  with null. The shapes the platform hands a reader who
   *  may not see everything drop keys outright: a leave's
   *  restricted and public shapes lose the classification
   *  and/or the texts (Issue #203, re-review 必須4), and an
   *  event read for a non-staff audience loses its stamps
   *  (and its assignees are emptied). */
  const ABSENCE_SHAPE_KEYS = [
    "schoolId",
    "id",
    "revision",
    "updatedBy",
    "updatedVia",
    "staffId",
    "fromDate",
    "toDate",
    "time",
    "kind",
    "certainty",
    "roleId",
    "groupId",
    "purpose",
    "note",
    "location",
    "createdBy",
    "confirmedBy",
    "confirmedAt",
    "subdivisionKey",
    "textColor",
    "bold",
    "badgeId",
  ];
  const EVENT_SHAPE_KEYS = [
    "schoolId",
    "id",
    "revision",
    "updatedBy",
    "updatedVia",
    "createdBy",
    "confirmedBy",
    "confirmedAt",
    "title",
    "kind",
    "kindLabel",
    "datePrecision",
    "startsOn",
    "endsOn",
    "time",
    "locationId",
    "locationText",
    "purpose",
    "description",
    "certainty",
    "visibility",
    "targets",
    "impacts",
    "assignees",
    "textColor",
    "bold",
    "badgeId",
  ];

  /** The snapshot a record is stood back up from, or null
   *  when it cannot be. Only a complete snapshot can be
   *  created again as it stood: a shaped one would either
   *  fail the platform's input check or be stood back up
   *  with what it hides silently lost — the assignees of an
   *  event read in a family table, the classification of a
   *  colleague's leave. The one exception is an absence
   *  whose only missing key is its classification: the
   *  platform's public shape drops that key for every reader
   *  who may not see it, even when the absence stands under
   *  no classification at all, so a colleague's trip read by
   *  an editor arrives without it though nothing is hidden.
   *  When the school defines no classification under the
   *  absence's kind (the bootstrap carries the definitions),
   *  nothing can be hiding behind the missing key, and the
   *  record is stood back up under no classification
   *  (再々レビュー 必須2). When the kind does define
   *  classifications — or the definitions are not at hand —
   *  the key may be hiding one, and the snapshot is refused
   *  as before. */
  function restorableRecord(record: RecordMap, subjectKind: SubjectKind): RecordMap | null {
    const keys = subjectKind === "absence" ? ABSENCE_SHAPE_KEYS : EVENT_SHAPE_KEYS;
    const missing = keys.filter((key) => !(key in record));
    if (missing.length === 0) return record;
    if (subjectKind === "absence" && missing.length === 1 && missing[0] === "subdivisionKey") {
      const kind = stringField(record, "kind");
      const bootstrap = hooks.getBootstrap();
      const defined = (bootstrap?.absenceSubdivisions ?? []).some(
        (subdivision) => subdivision.code === kind,
      );
      if (kind !== null && bootstrap !== null && !defined) {
        return { ...record, subdivisionKey: null };
      }
    }
    return null;
  }

  /** Why a shaped snapshot cannot be stood back up, in the
   *  words the notice carries. */
  function unrestorableMessage(record: RecordMap, subjectKind: SubjectKind): string {
    if (subjectKind === "event") {
      return "伏せられた行事は、内容が見えないため元に戻せませんでした";
    }
    return record["kind"] === "leave"
      ? "伏せられた休暇は、内容が見えないため元に戻せませんでした"
      : "伏せられた不在は、内容が見えないため元に戻せませんでした";
  }

  /** The far side of a step must still be what stands: for an
   *  undo, the content the operation left (`after`); for a
   *  redo, the content it started from (`before`). The
   *  screen's latest knowledge of the record is compared
   *  against it, meta fields aside — a colleague's change
   *  that a later own edit folded in passed through this
   *  cache as that edit's `before`, so it is caught here even
   *  though every revision this reader wrote against was
   *  their own (論点5). A record the screen no longer knows
   *  at all, or knows differently, is a conflict. */
  function checkRecordStands(step: RecordStep, direction: "undo" | "redo"): void {
    const expected = direction === "undo" ? step.after : step.before;
    const current = recordCache.get(recordKey(step.subjectKind, step.id));
    if (expected === null) {
      if (current !== undefined) throw new UndoConflict("the record stands again");
      return;
    }
    if (current === undefined || !sameRecordContent(current, expected)) {
      throw new UndoConflict("the record no longer stands as the operation left it");
    }
  }

  /** After a record was written by an application, every
   *  step of that record in either stack whose one side the
   *  record now matches takes the new revision as that side's
   *  boundary, so the steps' before/after revisions stay true
   *  as the chain is walked. */
  function refreshBoundaryRevisions(
    subjectKind: SubjectKind,
    id: string,
    content: RecordMap,
    revision: number | null,
    currentEntry?: UndoEntry,
  ): void {
    const visit = (entry: UndoEntry) => {
      for (const step of entry.steps) {
        if (step.type !== "record" || step.subjectKind !== subjectKind || step.id !== id) continue;
        if (step.after && sameRecordContent(step.after, content)) step.afterRevision = revision;
        if (step.before && sameRecordContent(step.before, content)) step.beforeRevision = revision;
      }
    };
    for (const entry of [...undoStack, ...redoStack]) visit(entry);
    if (currentEntry) visit(currentEntry);
  }

  async function applyRecordStep(
    step: RecordStep,
    direction: "undo" | "redo",
    entry?: UndoEntry,
  ): Promise<void> {
    checkRecordStands(step, direction);
    const target = direction === "undo" ? step.before : step.after;
    const key = recordKey(step.subjectKind, step.id);
    const liveRevision = revisions.get(key);
    if (target === null) {
      if (liveRevision === undefined) return; // already gone
      if (step.subjectKind === "event") {
        await raw.deleteEvent({ id: step.id, revision: liveRevision });
      } else {
        await raw.deleteAbsence({ id: step.id, revision: liveRevision });
      }
      revisions.delete(key);
      recordCache.delete(key);
      return;
    }
    if (liveRevision === undefined) {
      // (Re)create under the captured id, then restore what the
      // delete took with it (論点6). Only a snapshot that can
      // be stood back up whole is written: a shaped one (必須4)
      // is refused before anything is written.
      const restorable = restorableRecord(target, step.subjectKind);
      if (!restorable) {
        throw new UndoUnrestorable(unrestorableMessage(target, step.subjectKind));
      }
      let values: ValueInput[] | null = null;
      if (step.restoreValues && step.restoreValues.length > 0) {
        values = [];
        for (const row of step.restoreValues) {
          const input = valueInputOf(row);
          if (!input) throw new Error("追加項目を書き戻せませんでした");
          values.push(input);
        }
      }
      const result =
        step.subjectKind === "event"
          ? await raw.createEvent({ event: clone(restorable) })
          : await raw.createAbsence({ absence: clone(restorable) });
      const newId = stringField(result.record, "id") ?? step.id;
      const newRevision = revisionOf(result.record);
      if (newRevision !== null) revisions.set(recordKey(step.subjectKind, newId), newRevision);
      cacheRecord(step.subjectKind, result.record);
      if (newId !== step.id) {
        remapId(step.subjectKind, step.id, newId);
        step.id = newId;
      }
      refreshBoundaryRevisions(step.subjectKind, step.id, result.record, newRevision, entry);
      try {
        if (values && values.length > 0) {
          await raw.setEventValues({
            subjectKind: step.subjectKind,
            subjectId: step.id,
            values,
          });
        }
        // The attachments the delete took with the record
        // (Issue #253 論点2): restored by id, under the same
        // half-landed protection as the items above.
        if (step.restoreAttachments && raw.restoreAttachment) {
          for (const attachmentId of step.restoreAttachments) {
            await raw.restoreAttachment({ id: attachmentId });
          }
        }
      } catch (cause) {
        // The record stands again but its items do
        // not: the step has half landed. Take the record back
        // down, so the day stands as it stood and the entry
        // can be tried again — a record left standing would
        // read as somebody else's change to the next attempt
        // and bury the entry as a false conflict (re-review,
        // 直した方がよい点).
        try {
          const stoodRevision = revisions.get(recordKey(step.subjectKind, step.id));
          if (stoodRevision !== undefined) {
            if (step.subjectKind === "event") {
              await raw.deleteEvent({ id: step.id, revision: stoodRevision });
            } else {
              await raw.deleteAbsence({ id: step.id, revision: stoodRevision });
            }
          }
          revisions.delete(recordKey(step.subjectKind, step.id));
          recordCache.delete(recordKey(step.subjectKind, step.id));
        } catch {
          // The take-down failed too; the original failure is
          // the one the reader is told about.
        }
        throw cause;
      }
      return;
    }
    const restored = clone(target);
    if ((direction === "undo" ? step.after : step.before)?.["movedFrom"] && !restored["movedFrom"])
      restored["movedFrom"] = null;
    if (
      (direction === "undo" ? step.after : step.before)?.["cancelled"] === true &&
      !restored["cancelled"]
    )
      restored["cancelled"] = false;
    const result =
      step.subjectKind === "event"
        ? await raw.updateEvent({
            id: step.id,
            revision: liveRevision,
            event: restored,
          })
        : await raw.updateAbsence({
            id: step.id,
            revision: liveRevision,
            absence: restored,
          });
    const newRevision = revisionOf(result.record);
    if (newRevision !== null) revisions.set(key, newRevision);
    cacheRecord(step.subjectKind, result.record);
    refreshBoundaryRevisions(step.subjectKind, step.id, result.record, newRevision, entry);
  }

  /** The text style a daily cell state stands in (Issue
   *  #250): a seen row's own, or the one a session write left
   *  on the state. A state that names neither stands plain —
   *  the shape of a value written before the styles existed. */
  function dailyStateStyle(state: DailyCellState): { textColor: string | null; bold: boolean } {
    if (state.row) return { textColor: state.row.textColor, bold: state.row.bold };
    return { textColor: state.textColor ?? null, bold: state.bold ?? false };
  }

  /** The badge a daily cell state stands in (Issue #251),
   *  under the style's own rule. */
  function dailyStateBadge(state: DailyCellState): string | null {
    if (state.row) return state.row.badgeId ?? null;
    return state.badgeId ?? null;
  }

  async function applyDailyCell(
    step: { date: string; itemDefinitionId: string; slot: string },
    target: TargetRefData | null,
    state: DailyCellState,
  ): Promise<void> {
    if (state.present) {
      let value = state.value;
      if (value === undefined && state.row) {
        const converted = valueInputOf(state.row);
        if (!converted) throw new Error("値を書き戻せませんでした");
        value = converted.value;
      }
      // The value goes back in the style its state stands in
      // (Issue #250): an undo of a colour change brings the
      // plain text back with the value. The badge goes back
      // with it (Issue #251).
      const style = dailyStateStyle(state);
      const badgeId = dailyStateBadge(state);
      await raw.setDailyValue({
        date: step.date,
        itemDefinitionId: step.itemDefinitionId,
        target,
        value,
        textColor: style.textColor,
        bold: style.bold,
        badgeId,
        ...(step.slot !== "all_day" ? { slot: step.slot } : {}),
      } as Parameters<ScheduleApi["setDailyValue"]>[0]);
      dailyCache.set(dailyKey(step.date, step.itemDefinitionId, step.slot, target), {
        present: true,
        value,
        textColor: style.textColor,
        bold: style.bold,
        badgeId,
      });
      return;
    }
    // Deleting a cell that no longer holds a value is the
    // server's "not found", so the delete goes out only when
    // this screen's own knowledge says a value stands there.
    const key = dailyKey(step.date, step.itemDefinitionId, step.slot, target);
    if (!dailyCache.get(key)?.present) return;
    await raw.deleteDailyValue({
      date: step.date,
      itemDefinitionId: step.itemDefinitionId,
      target,
      ...(step.slot !== "all_day" ? { slot: step.slot } : {}),
    } as Parameters<ScheduleApi["deleteDailyValue"]>[0]);
    dailyCache.delete(key);
  }

  /** Two value lists say the same thing when they name the
   *  same items at the same targets with equal values, in
   *  any order. */
  function sameValueInputs(a: ValueInput[], b: ValueInput[]): boolean {
    if (a.length !== b.length) return false;
    const byKey = new Map(
      b.map((v) => [`${v.itemDefinitionId}|${targetKeyOf(v.target)}`, v.value]),
    );
    for (const v of a) {
      const key = `${v.itemDefinitionId}|${targetKeyOf(v.target)}`;
      if (!byKey.has(key)) return false;
      if (JSON.stringify(byKey.get(key) ?? null) !== JSON.stringify(v.value ?? null)) return false;
    }
    return true;
  }

  /** The additional items carry no revision, so before they
   *  are written back they are read as they now stand and
   *  compared with the state the operation left: a set
   *  somebody else rewrote is a conflict, as is a set that
   *  can no longer be read or converted for comparison. */
  async function checkValuesStand(
    step: EventValuesStep,
    direction: "undo" | "redo",
  ): Promise<void> {
    const expected = direction === "undo" ? step.after : step.before;
    let rows: EventValueData[];
    try {
      rows = await raw.getEventValues({ subjectKind: step.subjectKind, subjectId: step.subjectId });
    } catch {
      throw new UndoConflict("the additional items can no longer be read");
    }
    const current: ValueInput[] = [];
    for (const row of rows) {
      const converted = valueInputOf(row);
      if (!converted) throw new UndoConflict("the additional items can no longer be compared");
      current.push(converted);
    }
    if (!sameValueInputs(current, expected)) {
      throw new UndoConflict("the additional items no longer stand as the operation left them");
    }
  }

  /** A daily cell state's plain value: the value a session
   *  write sent, or a seen row converted back. A row that can
   *  no longer be converted cannot be compared — a conflict,
   *  never a guess. */
  function dailyStateValue(state: DailyCellState): unknown {
    if (!state.present) return null;
    if (state.value !== undefined) return state.value;
    if (state.row) {
      const converted = valueInputOf(state.row);
      if (!converted) throw new UndoConflict("a daily value can no longer be compared");
      return converted.value;
    }
    return null;
  }

  /** A daily value carries no revision: the screen's latest
   *  knowledge of the cell must still match the state the
   *  operation left before the cell is written back. */
  function checkDailyStands(step: DailyValueStep, direction: "undo" | "redo"): void {
    const expected = direction === "undo" ? step.after : step.before;
    const current =
      dailyCache.get(dailyKey(step.date, step.itemDefinitionId, step.slot, step.target)) ??
      ({ present: false } as DailyCellState);
    if (current.present !== expected.present) {
      throw new UndoConflict("the daily value no longer stands as the operation left it");
    }
    if (expected.present) {
      const a = dailyStateValue(current);
      const b = dailyStateValue(expected);
      if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) {
        throw new UndoConflict("the daily value no longer stands as the operation left it");
      }
      // The style is part of what the operation left (Issue
      // #250): a value recoloured since is no longer the
      // state to write back over. The badge stands with it
      // (Issue #251).
      if (JSON.stringify(dailyStateStyle(current)) !== JSON.stringify(dailyStateStyle(expected))) {
        throw new UndoConflict("the daily value no longer stands as the operation left it");
      }
      if (dailyStateBadge(current) !== dailyStateBadge(expected)) {
        throw new UndoConflict("the daily value no longer stands as the operation left it");
      }
    }
  }

  /** A day's order carries no revision either: the stored
   *  sequence as last read must still agree with the state
   *  the operation left, on every entry either state names
   *  or the screen still knows — entries known to neither
   *  (a record deleted since, whose place the stored
   *  sequence still holds) say nothing either way. A row
   *  another person has deleted since the step was taken
   *  says nothing either: the fresh re-read of the day
   *  carries neither the record nor its place, so it is
   *  left out of both sides instead of reading as a change
   *  of the order (任意の点). */
  function expectOrderStands(date: string, expected: EntryRef[], known: EntryRef[]): void {
    const current = orderCache.get(date) ?? [];
    const currentKeys = new Set(current.map((ref) => recordKey(ref.kind, ref.id)));
    const present = freshPresent.get(date);
    const knownKeys = new Set(known.map((ref) => recordKey(ref.kind, ref.id)));
    const relevant = (ref: EntryRef): boolean => {
      const key = recordKey(ref.kind, ref.id);
      if (present && !currentKeys.has(key) && !present.has(key)) return false;
      return knownKeys.has(key) || recordCache.has(key);
    };
    const a = current.filter(relevant);
    const b = expected.filter(relevant);
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      throw new UndoConflict("the day's order no longer stands as the operation left it");
    }
  }

  function checkOrderStands(step: DayOrderStep, direction: "undo" | "redo"): void {
    const expected = direction === "undo" ? step.after : step.before;
    expectOrderStands(step.date, expected, [...step.before, ...step.after]);
  }

  /** The entries a restored sequence governs — the scope
   *  its replacement rewrites, leaving every other entry's
   *  stored position untouched (必須1). */
  function scopeOf(refs: EntryRef[]): EntryRef[] {
    const seen = new Set<string>();
    const scope: EntryRef[] = [];
    for (const ref of refs) {
      const key = recordKey(ref.kind, ref.id);
      if (seen.has(key)) continue;
      seen.add(key);
      scope.push(ref);
    }
    return scope;
  }

  /** The month notes, the same: no revision, so the screen's
   *  latest knowledge must match before they are written. */
  function checkNoteStands(step: MonthNoteStep, direction: "undo" | "redo"): void {
    const expected = direction === "undo" ? step.after : step.before;
    const current = noteCache.get(`${step.viewId}|${step.month}`) ?? {
      lifeGoal: null,
      healthGoal: null,
    };
    if (current.lifeGoal !== expected.lifeGoal || current.healthGoal !== expected.healthGoal) {
      throw new UndoConflict("the month notes no longer stand as the operation left them");
    }
  }

  async function applyStep(
    step: UndoStep,
    direction: "undo" | "redo",
    entry?: UndoEntry,
  ): Promise<void> {
    switch (step.type) {
      case "record":
        await applyRecordStep(step, direction, entry);
        return;
      case "requestDecision": {
        if (direction === "undo") {
          if (!raw.revertRequestDecision) throw new UndoUnrestorable("元に戻せませんでした");
          const back = await raw.revertRequestDecision({
            id: step.requestId,
            revision: step.revision,
          });
          step.revision = back.revision;
          return;
        }
        if (step.decision === "approve") {
          if (!raw.approveRequest) throw new UndoUnrestorable("やり直せませんでした");
          const result = await raw.approveRequest({
            id: step.requestId,
            revision: step.revision,
            ...(step.record ? { record: clone(step.record) } : {}),
            ...(step.values ? { values: clone(step.values) } : {}),
          });
          step.revision = result.request.revision;
          return;
        }
        if (!raw.rejectRequest) throw new UndoUnrestorable("やり直せませんでした");
        const result = await raw.rejectRequest({
          id: step.requestId,
          revision: step.revision,
          reason: step.reason ?? null,
        });
        step.revision = result.revision;
        return;
      }
      case "eventValues":
        await checkValuesStand(step, direction);
        await raw.setEventValues({
          subjectKind: step.subjectKind,
          subjectId: step.subjectId,
          values: clone(direction === "undo" ? step.before : step.after),
        });
        return;
      case "dailyValue":
        // The day is read again first (必須3): the check
        // below compares against what stands now, not
        // against the screen's possibly stale memory.
        await rereadDay(step.date, step.viewId);
        checkDailyStands(step, direction);
        await applyDailyCell(step, step.target, direction === "undo" ? step.before : step.after);
        return;
      case "dayOrder": {
        await rereadDay(step.date, step.viewId);
        checkOrderStands(step, direction);
        const entries = direction === "undo" ? step.before : step.after;
        // Restored by replacement, never by the day-to-day
        // save: that save merges into the stored sequence, so
        // it could neither clear an order the operation made
        // nor take away one it removed. The replacement is
        // scoped to the entries this step's before and after
        // name, so the positions of entries its view never
        // held survive it (必須1).
        await raw.setDayEntryOrder({
          date: step.date,
          entries: clone(entries),
          replace: true,
          scope: scopeOf([...step.before, ...step.after]),
        });
        orderCache.set(step.date, clone(entries));
        return;
      }
      case "monthNote": {
        await rereadMonth(step.viewId, step.month);
        checkNoteStands(step, direction);
        const state = direction === "undo" ? step.before : step.after;
        await raw.setViewMonthNote({ viewId: step.viewId, month: step.month, ...state });
        noteCache.set(`${step.viewId}|${step.month}`, { ...state });
        return;
      }
      case "attachment": {
        // Attach and detach are both soft on the platform, so
        // each direction is the plain opposite call (Issue
        // #253 論点2). An adapter without the calls has no
        // attachment steps to apply.
        const stands = direction === "undo" ? !step.present : step.present;
        if (stands) {
          await raw.restoreAttachment?.({ id: step.attachmentId });
        } else {
          await raw.removeAttachment?.({ id: step.attachmentId });
        }
        return;
      }
      case "attachmentMove": {
        // The handover runs back the other way on an undo,
        // with the very ids the forward move landed (Issue
        // #253 必須4). The entry's steps around it stand the
        // two records up and down in the order that leaves
        // both owners standing while the files change hands.
        const from =
          direction === "undo"
            ? { fromKind: step.toKind, fromId: step.toId }
            : { fromKind: step.fromKind, fromId: step.fromId };
        const to =
          direction === "undo"
            ? { toKind: step.fromKind, toId: step.fromId }
            : { toKind: step.toKind, toId: step.toId };
        try {
          await raw.moveAttachments?.({ ...from, ...to, ids: step.attachmentIds });
        } catch (cause) {
          // An undo whose files sit on an absence the reader
          // may not see — a colleague's hidden leave (Issue
          // #253 再レビュー, ODN 2026-12-18 (a)): the platform
          // answers 404 so the absence's very existence stays
          // hidden, and the files stay where they are. That
          // is the accepted behaviour, but it is not a
          // conflict with another person's edit: say plainly
          // that the handover cannot run back, so the undo
          // cannot be done, instead of the conflict wording.
          if (
            direction === "undo" &&
            from.fromKind === "absence" &&
            cause instanceof ApiError &&
            cause.status === 404
          ) {
            throw new UndoUnrestorable(
              "添付ファイル・リンクを移し戻せないため、元に戻せませんでした",
            );
          }
          throw cause;
        }
        return;
      }
    }
  }

  /** Walks the steps an application already landed back the
   *  other way, best effort: true when every one of them was
   *  reversed, so the screen stands exactly as it stood
   *  before the application began. */
  async function compensate(
    applied: UndoStep[],
    direction: "undo" | "redo",
    entry: UndoEntry,
  ): Promise<boolean> {
    const opposite = direction === "undo" ? "redo" : "undo";
    for (const step of [...applied].reverse()) {
      try {
        await applyStep(step, opposite, entry);
      } catch {
        return false;
      }
    }
    return true;
  }

  async function applyEntry(entry: UndoEntry, direction: "undo" | "redo"): Promise<UndoOutcome> {
    const steps = direction === "undo" ? [...entry.steps].reverse() : entry.steps;
    const applied: UndoStep[] = [];
    try {
      for (const step of steps) {
        await applyStep(step, direction, entry);
        applied.push(step);
      }
      return { kind: "done", entry };
    } catch (cause) {
      if (
        cause instanceof UndoConflict ||
        (cause instanceof ApiError && (cause.status === 409 || cause.status === 404))
      ) {
        // What already landed is walked back, so a refused
        // entry changes nothing at all.
        await compensate(applied, direction, entry);
        return { kind: "conflict", entry };
      }
      if (cause instanceof UndoUnrestorable) {
        await compensate(applied, direction, entry);
        return { kind: "failed", entry, message: cause.message, restored: false };
      }
      const restored = await compensate(applied, direction, entry);
      return {
        kind: "failed",
        entry,
        message: cause instanceof Error ? cause.message : "サーバーでエラーが起きました",
        restored,
      };
    }
  }

  // ---- recording each write ------------------------------------

  function noteRecordSave(
    subjectKind: SubjectKind,
    before: RecordMap | null,
    result: { record: RecordMap },
    override?: string,
    extra?: Pick<RecordStep, "restoreValues" | "restoreAttachments">,
  ): void {
    const after = result.record;
    const id = stringField(after, "id");
    if (!id) return;
    const revision = revisionOf(after);
    if (revision !== null) revisions.set(recordKey(subjectKind, id), revision);
    cacheRecord(subjectKind, after);
    noteStep({
      type: "record",
      subjectKind,
      id,
      label: recordStepLabel(subjectKind, before, after, override),
      before: before ? clone(before) : null,
      after: clone(after),
      beforeRevision: before ? revisionOf(before) : null,
      afterRevision: revisionOf(after),
      ...extra,
    });
  }

  /** What a delete must carry for its undo: the record's
   *  additional items and its attachments' ids (Issue #253
   *  論点2), read before the delete lands. The day orders are
   *  not captured — the stored sequence keeps the entry's
   *  place across the delete (see the head comment), so the
   *  undo has no order to write back. */
  async function beforeDelete(
    subjectKind: SubjectKind,
    id: string,
  ): Promise<Pick<RecordStep, "restoreValues" | "restoreAttachments"> | null> {
    const before = recordCache.get(recordKey(subjectKind, id));
    if (!before) return null;
    let restoreValues: EventValueData[] = [];
    try {
      restoreValues = await raw.getEventValues({ subjectKind, subjectId: id });
    } catch {
      restoreValues = [];
    }
    let restoreAttachments: string[] = [];
    if (raw.listAttachments) {
      try {
        const items = await raw.listAttachments({ subjectKind, subjectId: id });
        restoreAttachments = items.map((item) => item.id);
      } catch {
        restoreAttachments = [];
      }
    }
    return { restoreValues, restoreAttachments };
  }

  function noteDelete(
    subjectKind: SubjectKind,
    id: string,
    extra: Pick<RecordStep, "restoreValues" | "restoreAttachments"> | null,
  ): void {
    const before = recordCache.get(recordKey(subjectKind, id));
    if (!before) return;
    revisions.delete(recordKey(subjectKind, id));
    recordCache.delete(recordKey(subjectKind, id));
    noteStep({
      type: "record",
      subjectKind,
      id,
      label: recordStepLabel(subjectKind, before, null),
      before: clone(before),
      after: null,
      beforeRevision: revisionOf(before),
      afterRevision: null,
      ...(extra ?? {}),
    });
  }

  /** The daily cell's state before a write, from what the
   *  screen has seen; an unseen cell counts as empty (a write
   *  to it is an input, and undoing it clears the cell). */
  function dailyStateBefore(
    date: string,
    itemDefinitionId: string,
    slot: string,
    target: TargetRefData | null | undefined,
  ): DailyCellState {
    return (
      dailyCache.get(dailyKey(date, itemDefinitionId, slot, target ?? null)) ?? {
        present: false,
      }
    );
  }

  function refreshDailyCache(
    date: string,
    itemDefinitionId: string,
    slot: string,
    target: TargetRefData | null | undefined,
    state: DailyCellState,
  ): void {
    const key = dailyKey(date, itemDefinitionId, slot, target ?? null);
    if (!state.present) dailyCache.delete(key);
    else dailyCache.set(key, state);
  }

  // ---- the wrapped API口 ----------------------------------------

  const api: ScheduleApi = {
    ...raw,

    // The operation boundaries (論点7): the screen's editing
    // sessions open and close these on the API口 they are
    // given, and the saves between them gather into one
    // history entry. A read is not a boundary — entries end
    // where the screen says they end.
    beginOperation,
    endOperation,

    getBootstrap: async () => {
      const bootstrap = await raw.getBootstrap();
      return bootstrap;
    },
    getRange: async (input) => {
      const range = await raw.getRange(input);
      harvestRange(range);
      return range;
    },
    getSummary: async (input) => {
      return raw.getSummary(input);
    },

    createEvent: async (input) => {
      const result = await raw.createEvent(input);
      noteRecordSave("event", null, result);
      return result;
    },
    updateEvent: async (input) => {
      const before = recordCache.get(recordKey("event", input.id)) ?? null;
      const result = await raw.updateEvent(input);
      if (before) noteRecordSave("event", before, result);
      return result;
    },
    deleteEvent: async (input) => {
      const extra = await beforeDelete("event", input.id);
      const result = await raw.deleteEvent(input);
      noteDelete("event", input.id, extra);
      return result;
    },
    createAbsence: async (input) => {
      const result = await raw.createAbsence(input);
      noteRecordSave("absence", null, result);
      return result;
    },
    updateAbsence: async (input) => {
      const before = recordCache.get(recordKey("absence", input.id)) ?? null;
      const result = await raw.updateAbsence(input);
      if (before) noteRecordSave("absence", before, result);
      return result;
    },
    deleteAbsence: async (input) => {
      const extra = await beforeDelete("absence", input.id);
      const result = await raw.deleteAbsence(input);
      noteDelete("absence", input.id, extra);
      return result;
    },
    confirmAbsence: async (input) => {
      const before = recordCache.get(recordKey("absence", input.id)) ?? null;
      const record = await raw.confirmAbsence(input);
      if (before) noteRecordSave("absence", before, { record: record as RecordMap }, "確定");
      return record;
    },
    confirmEvent: async (input) => {
      const before = recordCache.get(recordKey("event", input.id)) ?? null;
      const record = await raw.confirmEvent(input);
      if (before) noteRecordSave("event", before, { record: record as RecordMap }, "確定");
      return record;
    },
    // The staff requests' decisions (Issue #266): each is an
    // operation of its own in the history. The read and the
    // sending pass through untouched — a request is not an
    // entry until someone approves it.
    ...(raw.approveRequest
      ? {
          approveRequest: async (
            input: Parameters<NonNullable<ScheduleApi["approveRequest"]>>[0],
          ) => {
            const result = await (raw.approveRequest as NonNullable<ScheduleApi["approveRequest"]>)(
              input,
            );
            const created = (result.created as { record?: unknown } | null)?.record;
            if (created && typeof created === "object") {
              cacheRecord(result.request.subjectKind, created as RecordMap);
            }
            noteStep({
              type: "requestDecision",
              label: `『${requestName(result.request.record, result.request.subjectKind)}』の要望の承認`,
              requestId: result.request.id,
              decision: "approve",
              revision: result.request.revision,
              record: clone(result.request.record),
              values: clone(result.request.values),
            });
            return result;
          },
        }
      : {}),
    ...(raw.rejectRequest
      ? {
          rejectRequest: async (
            input: Parameters<NonNullable<ScheduleApi["rejectRequest"]>>[0],
          ) => {
            const result = await (raw.rejectRequest as NonNullable<ScheduleApi["rejectRequest"]>)(
              input,
            );
            noteStep({
              type: "requestDecision",
              label: `『${requestName(result.record, result.subjectKind)}』の要望の却下`,
              requestId: result.id,
              decision: "reject",
              revision: result.revision,
              reason: input.reason,
            });
            return result;
          },
        }
      : {}),
    getPendingAbsences: async () => {
      const result = await raw.getPendingAbsences();
      for (const item of result.items) cacheRecord("absence", item as RecordMap);
      return result;
    },
    getPendingEvents: async (input) => {
      const result = await raw.getPendingEvents(input);
      for (const item of result.items) cacheRecord("event", item as RecordMap);
      return result;
    },

    setEventValues: async (input) => {
      let before: ValueInput[] | null = null;
      try {
        const rows = await raw.getEventValues({
          subjectKind: input.subjectKind,
          subjectId: input.subjectId,
        });
        before = [];
        for (const row of rows) {
          const converted = valueInputOf(row);
          if (!converted) {
            before = null;
            break;
          }
          before.push(converted);
        }
      } catch {
        before = null;
      }
      const result = await raw.setEventValues(input);
      if (before) {
        const subject = recordCache.get(recordKey(input.subjectKind, input.subjectId));
        const name = subject ? recordName(subject, input.subjectKind) : "記録";
        noteStep({
          type: "eventValues",
          subjectKind: input.subjectKind,
          subjectId: input.subjectId,
          label: `『${name}』の追加項目の変更`,
          before,
          after: input.values.map((v) => ({
            itemDefinitionId: v.itemDefinitionId,
            target: v.target ?? null,
            value: clone(v.value),
          })),
        });
      }
      return result;
    },

    // Attachments (Issue #253): an attach or a detach made on
    // the detail screen is one step of the screen's operation,
    // so it gathers and undoes with the rest of the session's
    // edits (論点2). The reads and the restore call pass through
    // unwrapped — the restore is the undo's own tool, not an
    // edit. Adapters without the calls offer neither.
    ...(raw.uploadAttachment
      ? {
          uploadAttachment: async (
            input: Parameters<NonNullable<ScheduleApi["uploadAttachment"]>>[0],
          ): Promise<AttachmentData> => {
            const created = await raw.uploadAttachment!(input);
            noteStep({
              type: "attachment",
              attachmentId: created.id,
              label: `『${created.fileName}』の添付`,
              present: true,
            });
            return created;
          },
        }
      : {}),
    // A link (Issue #360) is one more attachment to the history:
    // its step is the file's, undone and redone by id.
    ...(raw.addAttachmentLink
      ? {
          addAttachmentLink: async (
            input: Parameters<NonNullable<ScheduleApi["addAttachmentLink"]>>[0],
          ): Promise<AttachmentData> => {
            const created = await raw.addAttachmentLink!(input);
            noteStep({
              type: "attachment",
              attachmentId: created.id,
              label: `リンク『${linkLabelOf(created.fileName, created.url ?? "")}』の追加`,
              present: true,
            });
            return created;
          },
        }
      : {}),
    ...(raw.removeAttachment
      ? {
          removeAttachment: async (
            input: Parameters<NonNullable<ScheduleApi["removeAttachment"]>>[0],
          ): Promise<{ deleted: true }> => {
            const result = await raw.removeAttachment!(input);
            noteStep({
              type: "attachment",
              attachmentId: input.id,
              label: input.kind === "link" ? "リンクの取り外し" : "添付ファイルの取り外し",
              present: false,
            });
            return result;
          },
        }
      : {}),
    ...(raw.moveAttachments
      ? {
          moveAttachments: async (
            input: Parameters<NonNullable<ScheduleApi["moveAttachments"]>>[0],
          ): Promise<AttachmentData[]> => {
            const moved = await raw.moveAttachments!(input);
            noteStep({
              type: "attachmentMove",
              label: "添付ファイルの引き継ぎ",
              fromKind: input.fromKind,
              fromId: input.fromId,
              toKind: input.toKind,
              toId: input.toId,
              attachmentIds: moved.map((meta) => meta.id),
            });
            return moved;
          },
        }
      : {}),

    setDailyValue: async (input) => {
      const slot = String((input as { slot?: unknown }).slot ?? "all_day");
      const before = dailyStateBefore(input.date, input.itemDefinitionId, slot, input.target);
      const result = await raw.setDailyValue(input);
      // The state after the write stands in the style the
      // write named, or — a write naming none leaves the
      // stored style standing (the server's rule) — in the
      // style of the state before it (Issue #250).
      const beforeStyle = dailyStateStyle(before);
      const after: DailyCellState = {
        present: true,
        value: clone(input.value),
        textColor: input.textColor !== undefined ? input.textColor : beforeStyle.textColor,
        bold: input.bold !== undefined ? input.bold : beforeStyle.bold,
        // The badge stands under the style's rule (Issue
        // #251): named by the write, or the state before's.
        badgeId: input.badgeId !== undefined ? input.badgeId : dailyStateBadge(before),
      };
      refreshDailyCache(input.date, input.itemDefinitionId, slot, input.target, after);
      noteStep({
        type: "dailyValue",
        date: input.date,
        itemDefinitionId: input.itemDefinitionId,
        target: input.target ?? null,
        slot,
        label: `『${itemName(input.itemDefinitionId)}』の値の${before.present ? "変更" : "入力"}`,
        before,
        after,
        viewId: harvestViewId,
      });
      return result;
    },
    deleteDailyValue: async (input) => {
      const slot = String((input as { slot?: unknown }).slot ?? "all_day");
      const before = dailyStateBefore(input.date, input.itemDefinitionId, slot, input.target);
      const result = await raw.deleteDailyValue(input);
      refreshDailyCache(input.date, input.itemDefinitionId, slot, input.target, {
        present: false,
      });
      noteStep({
        type: "dailyValue",
        date: input.date,
        itemDefinitionId: input.itemDefinitionId,
        target: input.target ?? null,
        slot,
        label: `『${itemName(input.itemDefinitionId)}』の値の削除`,
        before,
        after: { present: false },
        viewId: harvestViewId,
      });
      return result;
    },
    setDayEntryOrder: async (input) => {
      const before = orderCache.get(input.date) ?? [];
      const result = await raw.setDayEntryOrder(input);
      orderCache.set(input.date, clone(input.entries));
      noteStep({
        type: "dayOrder",
        date: input.date,
        label: `${input.date.slice(5).replace("-", "/")}の並び替え`,
        before: clone(before),
        after: clone(input.entries),
        viewId: harvestViewId,
      });
      return result;
    },
    setViewMonthNote: async (input) => {
      const key = `${input.viewId}|${input.month}`;
      const before = noteCache.get(key) ?? { lifeGoal: null, healthGoal: null };
      const result = await raw.setViewMonthNote(input);
      const after = { lifeGoal: input.lifeGoal, healthGoal: input.healthGoal };
      noteCache.set(key, { ...after });
      noteStep({
        type: "monthNote",
        viewId: input.viewId,
        month: input.month,
        label: `${input.month.slice(5)}月のメモの変更`,
        before: { ...before },
        after,
      });
      return result;
    },
  };

  return {
    api,
    canUndo: () => !applying && (pendingSteps.length > 0 || undoStack.length > 0),
    canRedo: () => !applying && redoStack.length > 0,
    undoLabel: () => {
      if (pendingSteps.length > 0) return (pendingSteps[0] as UndoStep).label;
      return undoStack[undoStack.length - 1]?.label ?? null;
    },
    redoLabel: () => redoStack[redoStack.length - 1]?.label ?? null,
    flushPending: closePending,
    beginOperation,
    endOperation,
    undo: async () => {
      // One application at a time: a call that arrives while
      // another is in flight is turned away, so a held key or
      // a double press never overlaps two applications.
      if (applying) return { kind: "empty" } as UndoOutcome;
      closePending();
      const entry = undoStack.pop();
      if (!entry) return { kind: "empty" } as UndoOutcome;
      applying = true;
      // The buttons redraw at once, so they stand dimmed for
      // the whole application, not only from its end.
      hooks.notify();
      try {
        const outcome = await applyEntry(entry, "undo");
        if (outcome.kind === "done") redoStack.push(entry);
        // A failure that was walked back whole leaves the
        // entry where it was, to be tried again — it is only
        // conflicts and the hopeless that bury an entry.
        else if (outcome.kind === "failed" && outcome.restored) undoStack.push(entry);
        return outcome;
      } finally {
        applying = false;
        hooks.notify();
      }
    },
    redo: async () => {
      if (applying) return { kind: "empty" } as UndoOutcome;
      closePending();
      const entry = redoStack.pop();
      if (!entry) return { kind: "empty" } as UndoOutcome;
      applying = true;
      hooks.notify();
      try {
        const outcome = await applyEntry(entry, "redo");
        if (outcome.kind === "done") undoStack.push(entry);
        else if (outcome.kind === "failed" && outcome.restored) redoStack.push(entry);
        return outcome;
      } finally {
        applying = false;
        hooks.notify();
      }
    },
  };
}
