import { ApiError, type ScheduleApi } from "./api";
import { eventTitle } from "./lib";
import type {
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
 * items, the daily values, a day's entry order and the month
 * notes (論点2) — never the duty panel, the settings or the
 * publications. One screen operation is one history entry,
 * however many saves it took (論点7): the saves of one gesture
 * land close together and are gathered into one entry, which
 * closes when the screen reads again (every save is followed
 * by a re-read) or after a short quiet spell.
 *
 * Events and absences are platform records guarded by their
 * revision. Each step remembers the content before and after,
 * and a registry remembers the revision this reader's own
 * saves last produced for every record; undo and redo write
 * against that revision, so a record somebody else changed in
 * the meantime refuses with the platform's 409, the entry is
 * dropped, and the screen says so instead of overwriting the
 * other person's work (論点5). A delete is undone by creating
 * the record again under its original id (the platform honours
 * the id it is given, and a delete removes the row), then
 * re-saving the additional items and the day orders captured
 * before the delete (論点6).
 */

type SubjectKind = "event" | "absence";
type RecordMap = Record<string, unknown>;
type EntryRef = { kind: SubjectKind; id: string };
/** One additional item, in the input shape setEventValues takes. */
type ValueInput = { itemDefinitionId: string; target?: TargetRefData | null; value: unknown };

/** A record step: the record stood as `before` before the
 *  operation and as `after` after it; a null side means the
 *  record did not exist on that side (a create / a delete).
 *  A delete's step also carries the record's additional items
 *  and the day orders it stood in, captured before the delete,
 *  so undoing the delete restores them too (論点6). */
interface RecordStep {
  type: "record";
  subjectKind: SubjectKind;
  id: string;
  label: string;
  before: RecordMap | null;
  after: RecordMap | null;
  restoreValues?: EventValueData[];
  restoreOrders?: { date: string; entries: EntryRef[] }[];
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
}

interface DayOrderStep {
  type: "dayOrder";
  date: string;
  label: string;
  before: EntryRef[];
  after: EntryRef[];
}

interface MonthNoteStep {
  type: "monthNote";
  viewId: string;
  month: string;
  label: string;
  before: { lifeGoal: string | null; healthGoal: string | null };
  after: { lifeGoal: string | null; healthGoal: string | null };
}

export type UndoStep = RecordStep | EventValuesStep | DailyValueStep | DayOrderStep | MonthNoteStep;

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
  | { kind: "failed"; entry: UndoEntry; message: string }
  | { kind: "empty" };

const HISTORY_LIMIT = 20;
/** How long after the last save of a burst the gathered entry
 *  is closed even when no re-read follows (some saves, like the
 *  month notes', are followed by one — this is the backstop). */
const GROUP_QUIET_MS = 800;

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

/** A target reference in either shape the screen meets: the
 *  input union (TargetRefData) or a stored row's looser one. */
type AnyTargetRef = { axis: string; id: string; axisKey?: string };

function targetKeyOf(ref: AnyTargetRef | null | undefined, targetId?: string | null): string {
  if (ref) return `${ref.axis}:${ref.id}:${ref.axisKey ?? ""}`;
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

/** Whether two record contents differ only in their dates —
 *  a drag's move (Issue #50), which the label names 移動. */
function isMoveOnly(before: RecordMap, after: RecordMap, subjectKind: SubjectKind): boolean {
  const dateKeys = subjectKind === "event" ? ["startsOn", "endsOn"] : ["fromDate", "toDate"];
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  keys.delete("revision");
  for (const key of keys) {
    if (dateKeys.includes(key)) continue;
    if (JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null)) return false;
  }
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

  let pendingSteps: UndoStep[] = [];
  let quietTimer: ReturnType<typeof setTimeout> | null = null;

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

  function harvestRange(range: RangeData): void {
    for (const day of range.days) {
      for (const event of day.events) cacheRecord("event", event);
      for (const absence of day.absences) cacheRecord("absence", absence);
      orderCache.set(day.date, clone(day.entryOrder));
      for (const value of day.dailyValues) {
        dailyCache.set(
          dailyKey(value.date, value.itemDefinitionId, value.slot, value.targetRef, value.targetId),
          { present: true, row: clone(value) },
        );
      }
    }
    for (const group of range.undecided) {
      for (const event of group.events) cacheRecord("event", event);
    }
    for (const note of range.monthNotes) {
      noteCache.set(`${range.view.id}|${note.month}`, {
        lifeGoal: note.lifeGoal,
        healthGoal: note.healthGoal,
      });
    }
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

  function noteStep(step: UndoStep): void {
    // A new edit buries the redoable entries (論点8).
    if (pendingSteps.length === 0) redoStack.length = 0;
    pendingSteps.push(step);
    if (quietTimer !== null) clearTimeout(quietTimer);
    quietTimer = setTimeout(() => {
      quietTimer = null;
      closePending();
    }, GROUP_QUIET_MS);
    hooks.notify();
  }

  function closePending(): void {
    if (quietTimer !== null) {
      clearTimeout(quietTimer);
      quietTimer = null;
    }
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
        if (step.type === "record" && step.restoreOrders) {
          for (const order of step.restoreOrders) {
            for (const ref of order.entries) {
              if (ref.kind === subjectKind && ref.id === oldId) ref.id = newId;
            }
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

  async function applyRecordStep(step: RecordStep, direction: "undo" | "redo"): Promise<void> {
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
      // delete took with it (論点6).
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
          ? await raw.createEvent({ event: clone(target) })
          : await raw.createAbsence({ absence: clone(target) });
      const newId = stringField(result.record, "id") ?? step.id;
      const newRevision = revisionOf(result.record);
      if (newRevision !== null) revisions.set(recordKey(step.subjectKind, newId), newRevision);
      cacheRecord(step.subjectKind, result.record);
      if (newId !== step.id) {
        remapId(step.subjectKind, step.id, newId);
        step.id = newId;
      }
      if (values && values.length > 0) {
        await raw.setEventValues({
          subjectKind: step.subjectKind,
          subjectId: step.id,
          values,
        });
      }
      if (step.restoreOrders) {
        for (const order of step.restoreOrders) {
          await raw.setDayEntryOrder({ date: order.date, entries: clone(order.entries) });
          orderCache.set(order.date, clone(order.entries));
        }
      }
      return;
    }
    const result =
      step.subjectKind === "event"
        ? await raw.updateEvent({ id: step.id, revision: liveRevision, event: clone(target) })
        : await raw.updateAbsence({ id: step.id, revision: liveRevision, absence: clone(target) });
    const newRevision = revisionOf(result.record);
    if (newRevision !== null) revisions.set(key, newRevision);
    cacheRecord(step.subjectKind, result.record);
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
      await raw.setDailyValue({
        date: step.date,
        itemDefinitionId: step.itemDefinitionId,
        target,
        value,
        ...(step.slot !== "all_day" ? { slot: step.slot } : {}),
      } as Parameters<ScheduleApi["setDailyValue"]>[0]);
      dailyCache.set(dailyKey(step.date, step.itemDefinitionId, step.slot, target), {
        present: true,
        value,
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

  async function applyStep(step: UndoStep, direction: "undo" | "redo"): Promise<void> {
    switch (step.type) {
      case "record":
        await applyRecordStep(step, direction);
        return;
      case "eventValues":
        await raw.setEventValues({
          subjectKind: step.subjectKind,
          subjectId: step.subjectId,
          values: clone(direction === "undo" ? step.before : step.after),
        });
        return;
      case "dailyValue":
        await applyDailyCell(step, step.target, direction === "undo" ? step.before : step.after);
        return;
      case "dayOrder": {
        const entries = direction === "undo" ? step.before : step.after;
        await raw.setDayEntryOrder({ date: step.date, entries: clone(entries) });
        orderCache.set(step.date, clone(entries));
        return;
      }
      case "monthNote": {
        const state = direction === "undo" ? step.before : step.after;
        await raw.setViewMonthNote({ viewId: step.viewId, month: step.month, ...state });
        noteCache.set(`${step.viewId}|${step.month}`, { ...state });
        return;
      }
    }
  }

  async function applyEntry(entry: UndoEntry, direction: "undo" | "redo"): Promise<UndoOutcome> {
    const steps = direction === "undo" ? [...entry.steps].reverse() : entry.steps;
    try {
      for (const step of steps) await applyStep(step, direction);
      return { kind: "done", entry };
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        return { kind: "conflict", entry };
      }
      return {
        kind: "failed",
        entry,
        message: cause instanceof Error ? cause.message : "サーバーでエラーが起きました",
      };
    }
  }

  // ---- recording each write ------------------------------------

  function noteRecordSave(
    subjectKind: SubjectKind,
    before: RecordMap | null,
    result: { record: RecordMap },
    override?: string,
    extra?: Pick<RecordStep, "restoreValues" | "restoreOrders">,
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
      ...extra,
    });
  }

  async function beforeDelete(
    subjectKind: SubjectKind,
    id: string,
  ): Promise<Pick<RecordStep, "restoreValues" | "restoreOrders"> | null> {
    const before = recordCache.get(recordKey(subjectKind, id));
    if (!before) return null;
    let restoreValues: EventValueData[] = [];
    try {
      restoreValues = await raw.getEventValues({ subjectKind, subjectId: id });
    } catch {
      restoreValues = [];
    }
    const restoreOrders: { date: string; entries: EntryRef[] }[] = [];
    for (const [date, entries] of orderCache) {
      if (entries.some((ref) => ref.kind === subjectKind && ref.id === id)) {
        restoreOrders.push({ date, entries: clone(entries) });
      }
    }
    return { restoreValues, restoreOrders };
  }

  function noteDelete(
    subjectKind: SubjectKind,
    id: string,
    extra: Pick<RecordStep, "restoreValues" | "restoreOrders"> | null,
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

    getBootstrap: async () => {
      closePending();
      const bootstrap = await raw.getBootstrap();
      return bootstrap;
    },
    getRange: async (input) => {
      closePending();
      const range = await raw.getRange(input);
      harvestRange(range);
      return range;
    },
    getSummary: async (input) => {
      closePending();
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

    setDailyValue: async (input) => {
      const slot = String((input as { slot?: unknown }).slot ?? "all_day");
      const before = dailyStateBefore(input.date, input.itemDefinitionId, slot, input.target);
      const result = await raw.setDailyValue(input);
      const after: DailyCellState = { present: true, value: clone(input.value) };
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
    canUndo: () => pendingSteps.length > 0 || undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    undoLabel: () => {
      if (pendingSteps.length > 0) return (pendingSteps[0] as UndoStep).label;
      return undoStack[undoStack.length - 1]?.label ?? null;
    },
    redoLabel: () => redoStack[redoStack.length - 1]?.label ?? null,
    flushPending: closePending,
    undo: async () => {
      closePending();
      const entry = undoStack.pop();
      if (!entry) return { kind: "empty" } as UndoOutcome;
      const outcome = await applyEntry(entry, "undo");
      if (outcome.kind === "done") redoStack.push(entry);
      hooks.notify();
      return outcome;
    },
    redo: async () => {
      closePending();
      const entry = redoStack.pop();
      if (!entry) return { kind: "empty" } as UndoOutcome;
      const outcome = await applyEntry(entry, "redo");
      if (outcome.kind === "done") undoStack.push(entry);
      hooks.notify();
      return outcome;
    },
  };
}
