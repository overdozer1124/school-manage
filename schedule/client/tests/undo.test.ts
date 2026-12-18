import { describe, expect, it } from "vitest";
import { ApiError, type RelaySaveResult, type ScheduleApi } from "../src/api";
import { createUndoableApi, type UndoableApi } from "../src/undo";
import type { BootstrapData, DailyValueData, EventValueData, RangeData } from "../src/types";

// Undo / redo tests (Issue #224): the history and the recording
// 口 against a fake API口 with the platform's semantics — a
// create takes the id it is given and starts at revision 1, an
// update or delete against a stale revision refuses with a
// 409, and a delete takes the record's additional items with
// it. The day order's save merges into the stored sequence,
// as the server's does (schedule/src/db/entryOrder.ts); only
// a save naming `replace` — the undo's own — stores exactly
// what it is sent. The screen's own operations are the only
// ones recorded; another person's save is simulated by
// calling the fake directly, behind the history's back.

type Rec = Record<string, unknown>;

const DATE = "2026-11-10";

function bootstrapFixture(): BootstrapData {
  return {
    itemDefinitions: [
      {
        id: "item-1",
        key: "memo",
        name: "メモ",
        valueType: "text",
        targetGroupId: null,
        targetPlatformAxis: null,
        granularity: "day",
        defaultVisibility: "staff_only",
        sort: 1,
        options: [],
      },
      {
        id: "item-2",
        key: "lunch",
        name: "給食",
        valueType: "text",
        targetGroupId: null,
        targetPlatformAxis: null,
        granularity: "day",
        defaultVisibility: "staff_only",
        sort: 2,
        options: [],
      },
    ],
    masters: {
      staff: [{ id: "staff-1", name: "山田" }],
      grades: [],
      dayPatterns: [],
    },
  } as unknown as BootstrapData;
}

function valueRow(itemDefinitionId: string, value: unknown): EventValueData {
  return {
    id: `row-${itemDefinitionId}`,
    itemDefinitionId,
    targetId: null,
    targetRef: null,
    valueText: typeof value === "string" ? value : null,
    valueTime: null,
    valueTimeEnd: null,
    valueNumber: typeof value === "number" ? value : null,
    valueBoolean: typeof value === "boolean" ? value : null,
    valueOptionId: null,
    valuePersonId: null,
  };
}

function dailyRow(itemDefinitionId: string, value: unknown): DailyValueData {
  return {
    ...valueRow(itemDefinitionId, value),
    date: DATE,
    slot: "all_day",
    textColor: null,
    bold: false,
    badgeId: null,
  };
}

type EntryRef = { kind: "event" | "absence"; id: string };

/** The server's merge of a sent day order into the stored
 *  one (schedule/src/db/entryOrder.ts), kept in step with it
 *  the way the dev adapter keeps its own copy: the sent
 *  entries take their own slots in the working sequence, and
 *  entries never sent keep their exact places. */
function mergeEntryOrder(saved: readonly EntryRef[], sent: readonly EntryRef[]): EntryRef[] {
  const refKey = (entry: EntryRef): string => `${entry.kind}:${entry.id}`;
  const sentKeys = new Set(sent.map(refKey));
  const savedKeys = new Set(saved.map(refKey));
  const extended = [...saved, ...sent.filter((entry) => !savedKeys.has(refKey(entry)))];
  const slots = extended.flatMap((entry, i) => (sentKeys.has(refKey(entry)) ? [i] : []));
  const merged = [...extended];
  slots.forEach((slot, j) => {
    const entry = sent[j];
    if (entry) merged[slot] = entry;
  });
  return merged;
}

class FakeApi {
  events = new Map<string, Rec>();
  absences = new Map<string, Rec>();
  values = new Map<string, EventValueData[]>();
  daily = new Map<string, DailyValueData>();
  orders = new Map<string, { kind: "event" | "absence"; id: string }[]>();
  notes = new Map<string, { lifeGoal: string | null; healthGoal: string | null }>();
  calls: string[] = [];
  /** The next call to the named method throws a plain server
   *  error instead of running — a failure that is neither a
   *  conflict nor a success. */
  throwOnCall: string | null = null;

  private save(map: Map<string, Rec>, record: Rec): RelaySaveResult {
    map.set(record["id"] as string, record);
    return { record, values: [] };
  }

  private update(map: Map<string, Rec>, id: string, revision: number, body: Rec): RelaySaveResult {
    const existing = map.get(id);
    if (!existing) throw new Error(`not found: ${id}`);
    if (existing["revision"] !== revision) throw new ApiError(409, "revision conflict");
    const record = { ...body, id, revision: revision + 1 };
    map.set(id, record);
    return { record, values: null };
  }

  private remove(map: Map<string, Rec>, id: string, revision: number): { deleted: true } {
    const existing = map.get(id);
    if (!existing) throw new Error(`not found: ${id}`);
    if (existing["revision"] !== revision) throw new ApiError(409, "revision conflict");
    map.delete(id);
    this.values.delete(id);
    return { deleted: true };
  }

  api: ScheduleApi = {
    getBootstrap: async () => bootstrapFixture(),
    getRange: async () => this.range(),
    getSummary: async () => {
      throw new Error("not used");
    },
    createEvent: async (input: Parameters<ScheduleApi["createEvent"]>[0]) => {
      this.calls.push("createEvent");
      return this.save(this.events, { ...input.event, revision: 1 });
    },
    updateEvent: async (input: Parameters<ScheduleApi["updateEvent"]>[0]) => {
      this.calls.push("updateEvent");
      return this.update(this.events, input.id, input.revision, input.event);
    },
    deleteEvent: async (input: Parameters<ScheduleApi["deleteEvent"]>[0]) => {
      this.calls.push("deleteEvent");
      if (this.throwOnCall === "deleteEvent") {
        this.throwOnCall = null;
        throw new Error("サーバーでエラーが起きました");
      }
      return this.remove(this.events, input.id, input.revision);
    },
    createAbsence: async (input: Parameters<ScheduleApi["createAbsence"]>[0]) => {
      this.calls.push("createAbsence");
      return this.save(this.absences, { ...input.absence, revision: 1 });
    },
    updateAbsence: async (input: Parameters<ScheduleApi["updateAbsence"]>[0]) => {
      this.calls.push("updateAbsence");
      return this.update(this.absences, input.id, input.revision, input.absence);
    },
    deleteAbsence: async (input: Parameters<ScheduleApi["deleteAbsence"]>[0]) => {
      this.calls.push("deleteAbsence");
      return this.remove(this.absences, input.id, input.revision);
    },
    confirmAbsence: async (input: Parameters<ScheduleApi["confirmAbsence"]>[0]) => {
      const existing = this.absences.get(input.id) as Rec;
      const result = this.update(this.absences, input.id, input.revision, {
        ...existing,
        certainty: "confirmed",
      });
      return result.record as never;
    },
    confirmEvent: async (input: Parameters<ScheduleApi["confirmEvent"]>[0]) => {
      const existing = this.events.get(input.id) as Rec;
      const result = this.update(this.events, input.id, input.revision, {
        ...existing,
        certainty: "confirmed",
      });
      return result.record as never;
    },
    getPendingAbsences: async () => ({ items: [] }),
    getPendingEvents: async () => ({ items: [] }),
    getEventValues: async (input: Parameters<ScheduleApi["getEventValues"]>[0]) =>
      this.values.get(input.subjectId) ?? [],
    setEventValues: async (input: Parameters<ScheduleApi["setEventValues"]>[0]) => {
      this.calls.push("setEventValues");
      this.values.set(
        input.subjectId,
        input.values.map((v) => valueRow(v.itemDefinitionId, v.value)),
      );
      return {};
    },
    setDailyValue: async (input: Parameters<ScheduleApi["setDailyValue"]>[0]) => {
      this.calls.push("setDailyValue");
      const key = `${input.date}|${input.itemDefinitionId}`;
      this.daily.set(key, dailyRow(input.itemDefinitionId, input.value));
      return {};
    },
    deleteDailyValue: async (input: Parameters<ScheduleApi["deleteDailyValue"]>[0]) => {
      this.calls.push("deleteDailyValue");
      const key = `${input.date}|${input.itemDefinitionId}`;
      if (!this.daily.delete(key)) throw new Error("daily value not found");
      return { deleted: true as const };
    },
    setDayEntryOrder: async (input: Parameters<ScheduleApi["setDayEntryOrder"]>[0]) => {
      this.calls.push("setDayEntryOrder");
      // The server's contract: a plain save merges into the
      // stored sequence; only a save naming `replace` (the
      // undo's own) stores exactly what it is sent — an empty
      // sequence then clears the day's order.
      this.orders.set(
        input.date,
        input.replace
          ? [...input.entries]
          : mergeEntryOrder(this.orders.get(input.date) ?? [], input.entries),
      );
      return { saved: true as const };
    },
    setViewMonthNote: async (input: Parameters<ScheduleApi["setViewMonthNote"]>[0]) => {
      this.calls.push("setViewMonthNote");
      const note = { lifeGoal: input.lifeGoal, healthGoal: input.healthGoal };
      this.notes.set(`${input.viewId}|${input.month}`, note);
      return { viewId: input.viewId, month: input.month, ...note } as never;
    },
  } as unknown as ScheduleApi;

  range(): RangeData {
    return {
      view: { id: "view-1" },
      from: "2026-11-01",
      to: "2026-11-30",
      days: [
        {
          date: DATE,
          day: {},
          holidays: [],
          events: [...this.events.values()],
          absences: [...this.absences.values()],
          entryOrder: this.orders.get(DATE) ?? [],
          dailyValues: [...this.daily.values()],
          dutyAssignments: [],
        },
      ],
      undecided: [],
      eventValues: [],
      conflicts: [],
      monthNotes: [...this.notes.entries()].map(([key, note]) => ({
        viewId: "view-1",
        month: key.split("|")[1] as string,
        ...note,
      })),
    } as unknown as RangeData;
  }
}

function setup(): { fake: FakeApi; undoable: UndoableApi } {
  const fake = new FakeApi();
  const undoable = createUndoableApi(fake.api, {
    getBootstrap: () => bootstrapFixture(),
    notify: () => {},
  });
  return { fake, undoable };
}

/** A complete event shape — every key of the platform's
 *  record — because only a complete snapshot can be created
 *  again by an undo (Issue #224 re-review, 必須4). */
const eventBody = (id: string, title: string): Rec => ({
  schoolId: "school-1",
  id,
  updatedBy: "user-1",
  updatedVia: "schedule",
  createdBy: "user-1",
  confirmedBy: "user-1",
  confirmedAt: "2026-11-01T00:00:00.000Z",
  title,
  kind: "event",
  kindLabel: null,
  datePrecision: "exact",
  startsOn: DATE,
  endsOn: DATE,
  time: { kind: "all_day" },
  locationId: null,
  locationText: null,
  purpose: null,
  description: null,
  textColor: null,
  bold: false,
  badgeId: null,
  certainty: "confirmed",
  visibility: "staff_only",
  targets: [],
  impacts: [],
  assignees: [],
});

describe("undo / redo (Issue #224)", () => {
  it("undoes a create by deleting, and redoes it under the same id", async () => {
    const { fake, undoable } = setup();
    await undoable.api.createEvent({ event: eventBody("ev-1", "委員会") });
    undoable.flushPending();
    expect(undoable.canUndo()).toBe(true);
    expect(undoable.undoLabel()).toBe("『委員会』の追加");

    const undone = await undoable.undo();
    expect(undone.kind).toBe("done");
    expect(fake.events.has("ev-1")).toBe(false);
    expect(undoable.canRedo()).toBe(true);

    const redone = await undoable.redo();
    expect(redone.kind).toBe("done");
    expect(fake.events.get("ev-1")).toMatchObject({ title: "委員会", revision: 1 });
  });

  it("undoes an update back to the earlier content, through the revision chain", async () => {
    const { fake, undoable } = setup();
    fake.events.set("ev-1", { ...eventBody("ev-1", "委員会"), revision: 1 });
    await undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: "view-1" });

    await undoable.api.updateEvent({
      id: "ev-1",
      revision: 1,
      event: { ...eventBody("ev-1", "委員会（変更）") },
    });
    undoable.flushPending();
    await undoable.api.updateEvent({
      id: "ev-1",
      revision: 2,
      event: { ...eventBody("ev-1", "委員会（再変更）") },
    });
    undoable.flushPending();

    await undoable.undo();
    expect(fake.events.get("ev-1")).toMatchObject({ title: "委員会（変更）", revision: 4 });
    await undoable.undo();
    expect(fake.events.get("ev-1")).toMatchObject({ title: "委員会", revision: 5 });
    await undoable.redo();
    expect(fake.events.get("ev-1")).toMatchObject({ title: "委員会（変更）", revision: 6 });
  });

  it("restores a deleted record with its additional items and day order (論点6)", async () => {
    const { fake, undoable } = setup();
    fake.events.set("ev-1", { ...eventBody("ev-1", "委員会"), revision: 1 });
    fake.events.set("ev-2", { ...eventBody("ev-2", "朝会"), revision: 1 });
    fake.values.set("ev-1", [valueRow("item-1", "会議室A")]);
    fake.orders.set(DATE, [
      { kind: "event", id: "ev-2" },
      { kind: "event", id: "ev-1" },
    ]);
    await undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: "view-1" });

    await undoable.api.deleteEvent({ id: "ev-1", revision: 1 });
    undoable.flushPending();
    expect(fake.events.has("ev-1")).toBe(false);
    expect(fake.values.has("ev-1")).toBe(false);

    const undone = await undoable.undo();
    expect(undone.kind).toBe("done");
    expect(fake.events.get("ev-1")).toMatchObject({ title: "委員会", revision: 1 });
    expect(fake.values.get("ev-1")).toEqual([valueRow("item-1", "会議室A")]);
    expect(fake.orders.get(DATE)).toEqual([
      { kind: "event", id: "ev-2" },
      { kind: "event", id: "ev-1" },
    ]);

    const redone = await undoable.redo();
    expect(redone.kind).toBe("done");
    expect(fake.events.has("ev-1")).toBe(false);
  });

  it("refuses to undo over somebody else's change, and drops the entry (論点5)", async () => {
    const { fake, undoable } = setup();
    fake.events.set("ev-1", { ...eventBody("ev-1", "委員会"), revision: 1 });
    await undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: "view-1" });
    await undoable.api.updateEvent({
      id: "ev-1",
      revision: 1,
      event: { ...eventBody("ev-1", "委員会（自分の変更）") },
    });
    undoable.flushPending();

    // Another person saves over it, behind the history's back.
    await fake.api.updateEvent({
      id: "ev-1",
      revision: 2,
      event: { ...eventBody("ev-1", "委員会（ほかの人の変更）") },
    });

    const outcome = await undoable.undo();
    expect(outcome.kind).toBe("conflict");
    if (outcome.kind === "conflict") expect(outcome.entry.subject).toBe("『委員会』");
    expect(fake.events.get("ev-1")).toMatchObject({
      title: "委員会（ほかの人の変更）",
      revision: 3,
    });
    expect(undoable.canUndo()).toBe(false);
    expect(undoable.canRedo()).toBe(false);
  });

  it("gathers the saves of one operation into one entry (論点7)", async () => {
    const { fake, undoable } = setup();
    // The screen's sessions open an explicit boundary around
    // their saves (a popover's save here); a re-read in the
    // middle of the session does not split the entry.
    undoable.beginOperation();
    await undoable.api.createEvent({ event: eventBody("ev-1", "遠足") });
    await undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: "view-1" });
    await undoable.api.setEventValues({
      subjectKind: "event",
      subjectId: "ev-1",
      values: [{ itemDefinitionId: "item-1", target: null, value: "バス2台" }],
    });
    undoable.endOperation();
    // One undo takes the whole operation back.
    const undone = await undoable.undo();
    expect(undone.kind).toBe("done");
    expect(fake.events.has("ev-1")).toBe(false);
    expect(undoable.canUndo()).toBe(false);
    // And one redo brings it all back.
    await undoable.redo();
    expect(fake.events.has("ev-1")).toBe(true);
    expect(fake.values.get("ev-1")).toEqual([valueRow("item-1", "バス2台")]);
  });

  it("gathers a group's absences into one entry (論点7)", async () => {
    const { fake, undoable } = setup();
    const absence = (id: string, staffId: string): Rec => ({
      schoolId: "school-1",
      id,
      updatedBy: "user-1",
      updatedVia: "schedule",
      staffId,
      fromDate: DATE,
      toDate: DATE,
      time: { kind: "all_day" },
      kind: "business_trip",
      certainty: "confirmed",
      roleId: null,
      groupId: "group-1",
      purpose: "出張",
      note: null,
      location: null,
      textColor: null,
      bold: false,
      badgeId: null,
      createdBy: "user-1",
      confirmedBy: "user-1",
      confirmedAt: "2026-11-01T00:00:00.000Z",
      subdivisionKey: null,
    });
    undoable.beginOperation();
    await undoable.api.createAbsence({ absence: absence("ab-1", "staff-1") });
    await undoable.api.createAbsence({ absence: absence("ab-2", "staff-2") });
    undoable.endOperation();
    await undoable.undo();
    expect(fake.absences.size).toBe(0);
    await undoable.redo();
    expect(fake.absences.size).toBe(2);
  });

  it("caps the history at 20, and a new edit clears the redo stack", async () => {
    const { undoable } = setup();
    for (let i = 1; i <= 21; i++) {
      await undoable.api.createEvent({ event: eventBody(`ev-${i}`, `行事${i}`) });
      undoable.flushPending();
    }
    let undone = 0;
    while (undoable.canUndo()) {
      const outcome = await undoable.undo();
      expect(outcome.kind).toBe("done");
      undone++;
    }
    expect(undone).toBe(20);
    expect((await undoable.undo()).kind).toBe("empty");

    await undoable.redo();
    expect(undoable.canRedo()).toBe(true);
    await undoable.api.createEvent({ event: eventBody("ev-new", "新しい行事") });
    undoable.flushPending();
    expect(undoable.canRedo()).toBe(false);
  });

  it("undoes daily values, a day order and the month notes", async () => {
    const { fake, undoable } = setup();
    fake.daily.set(`${DATE}|item-2`, dailyRow("item-2", "カレー"));
    fake.orders.set(DATE, [{ kind: "event", id: "ev-9" }]);
    fake.notes.set("view-1|2026-11", { lifeGoal: "あいさつ", healthGoal: null });
    await undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: "view-1" });

    // A fresh input on an empty cell: undo clears the cell.
    await undoable.api.setDailyValue({
      date: DATE,
      itemDefinitionId: "item-1",
      target: null,
      value: "メモ書き",
    });
    undoable.flushPending();
    await undoable.undo();
    expect(fake.daily.has(`${DATE}|item-1`)).toBe(false);
    await undoable.redo();
    expect(fake.daily.get(`${DATE}|item-1`)?.valueText).toBe("メモ書き");

    // A change to a filled cell: undo restores the old value.
    await undoable.api.setDailyValue({
      date: DATE,
      itemDefinitionId: "item-2",
      target: null,
      value: "シチュー",
    });
    undoable.flushPending();
    await undoable.undo();
    expect(fake.daily.get(`${DATE}|item-2`)?.valueText).toBe("カレー");

    // A day order: undo restores the previous sequence.
    const next: { kind: "event" | "absence"; id: string }[] = [
      { kind: "event", id: "ev-8" },
      { kind: "event", id: "ev-9" },
    ];
    await undoable.api.setDayEntryOrder({ date: DATE, entries: next });
    undoable.flushPending();
    await undoable.undo();
    expect(fake.orders.get(DATE)).toEqual([{ kind: "event", id: "ev-9" }]);

    // The month notes: undo restores the previous pair.
    await undoable.api.setViewMonthNote({
      viewId: "view-1",
      month: "2026-11",
      lifeGoal: "読書",
      healthGoal: "手洗い",
    });
    undoable.flushPending();
    await undoable.undo();
    expect(fake.notes.get("view-1|2026-11")).toEqual({
      lifeGoal: "あいさつ",
      healthGoal: null,
    });
  });

  it("undoes a confirmation back to tentative", async () => {
    const { fake, undoable } = setup();
    fake.absences.set("ab-1", {
      id: "ab-1",
      staffId: "staff-1",
      fromDate: DATE,
      toDate: DATE,
      kind: "leave",
      // The owner's own leave, in the full shape: the
      // classification key stands (Issue #203's restricted
      // shape is the one without it).
      subdivisionKey: "annual",
      certainty: "tentative",
      revision: 1,
    });
    await undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: "view-1" });
    await undoable.api.confirmAbsence({ id: "ab-1", revision: 1 });
    undoable.flushPending();
    expect(undoable.undoLabel()).toBe("『山田さんの不在』の確定");
    await undoable.undo();
    expect(fake.absences.get("ab-1")).toMatchObject({ certainty: "tentative", revision: 3 });
  });

  it("restores a day order the merge could never take away (必須2)", async () => {
    const { fake, undoable } = setup();
    fake.events.set("ev-1", { ...eventBody("ev-1", "委員会"), revision: 1 });
    fake.events.set("ev-2", { ...eventBody("ev-2", "朝会"), revision: 1 });
    await undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: "view-1" });
    expect(fake.orders.get(DATE)).toBeUndefined();

    // The day's first order: the save merges it in, and the
    // stored sequence now stands where none stood before.
    const order: EntryRef[] = [
      { kind: "event", id: "ev-2" },
      { kind: "event", id: "ev-1" },
    ];
    await undoable.api.setDayEntryOrder({ date: DATE, entries: order });
    undoable.flushPending();
    expect(fake.orders.get(DATE)).toEqual(order);

    // A merged save of an empty sequence would change
    // nothing; the undo restores by replacement and the day
    // is unordered again, exactly as it stood.
    const undone = await undoable.undo();
    expect(undone.kind).toBe("done");
    expect(fake.orders.get(DATE)).toEqual([]);

    const redone = await undoable.redo();
    expect(redone.kind).toBe("done");
    expect(fake.orders.get(DATE)).toEqual(order);
  });

  it("refuses the earlier entry when a colleague's change was folded into a later own edit (必須3)", async () => {
    const { fake, undoable } = setup();
    fake.events.set("ev-1", { ...eventBody("ev-1", "委員会"), revision: 1 });
    await undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: "view-1" });

    await undoable.api.updateEvent({
      id: "ev-1",
      revision: 1,
      event: { ...eventBody("ev-1", "委員会（自分の変更1）") },
    });
    undoable.flushPending();

    // A colleague saves over it; the screen reads again, and
    // this reader's next edit stands on the colleague's
    // content — the fold-in.
    await fake.api.updateEvent({
      id: "ev-1",
      revision: 2,
      event: { ...eventBody("ev-1", "委員会（ほかの人の変更）") },
    });
    await undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: "view-1" });
    await undoable.api.updateEvent({
      id: "ev-1",
      revision: 3,
      event: { ...eventBody("ev-1", "委員会（自分の変更2）") },
    });
    undoable.flushPending();

    // The later edit undoes cleanly, back to the colleague's
    // content.
    const first = await undoable.undo();
    expect(first.kind).toBe("done");
    expect(fake.events.get("ev-1")).toMatchObject({
      title: "委員会（ほかの人の変更）",
      revision: 5,
    });

    // The earlier entry would have to overwrite the
    // colleague's change to land: it refuses, and their
    // content stands.
    const second = await undoable.undo();
    expect(second.kind).toBe("conflict");
    expect(fake.events.get("ev-1")).toMatchObject({
      title: "委員会（ほかの人の変更）",
      revision: 5,
    });
    expect(undoable.canUndo()).toBe(false);
  });

  it("refuses to write back the targets that carry no revision over somebody else's change (必須4)", async () => {
    const { fake, undoable } = setup();
    fake.events.set("ev-1", { ...eventBody("ev-1", "委員会"), revision: 1 });
    await undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: "view-1" });

    // The additional items: read back live at the undo, so
    // no re-read is needed to catch the colleague's rewrite.
    await undoable.api.setEventValues({
      subjectKind: "event",
      subjectId: "ev-1",
      values: [{ itemDefinitionId: "item-1", target: null, value: "自分の値" }],
    });
    undoable.flushPending();
    await fake.api.setEventValues({
      subjectKind: "event",
      subjectId: "ev-1",
      values: [{ itemDefinitionId: "item-1", target: null, value: "ほかの人の値" }],
    });
    expect((await undoable.undo()).kind).toBe("conflict");
    expect(fake.values.get("ev-1")).toEqual([valueRow("item-1", "ほかの人の値")]);

    // A daily value: the screen's knowledge is refreshed by
    // a re-read, and the undo refuses.
    await undoable.api.setDailyValue({
      date: DATE,
      itemDefinitionId: "item-1",
      target: null,
      value: "自分のメモ",
    });
    undoable.flushPending();
    await fake.api.setDailyValue({
      date: DATE,
      itemDefinitionId: "item-1",
      target: null,
      value: "ほかの人のメモ",
    });
    await undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: "view-1" });
    expect((await undoable.undo()).kind).toBe("conflict");
    expect(fake.daily.get(`${DATE}|item-1`)?.valueText).toBe("ほかの人のメモ");

    // The month notes, the same way.
    await undoable.api.setViewMonthNote({
      viewId: "view-1",
      month: "2026-11",
      lifeGoal: "自分の目標",
      healthGoal: null,
    });
    undoable.flushPending();
    await fake.api.setViewMonthNote({
      viewId: "view-1",
      month: "2026-11",
      lifeGoal: "ほかの人の目標",
      healthGoal: null,
    });
    await undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: "view-1" });
    expect((await undoable.undo()).kind).toBe("conflict");
    expect(fake.notes.get("view-1|2026-11")?.lifeGoal).toBe("ほかの人の目標");

    // A day's order, the same way.
    const mine: EntryRef[] = [
      { kind: "event", id: "ev-1" },
      { kind: "event", id: "ev-2" },
    ];
    const theirs: EntryRef[] = [
      { kind: "event", id: "ev-2" },
      { kind: "event", id: "ev-1" },
    ];
    await undoable.api.setDayEntryOrder({ date: DATE, entries: mine });
    undoable.flushPending();
    await fake.api.setDayEntryOrder({ date: DATE, entries: theirs });
    await undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: "view-1" });
    expect((await undoable.undo()).kind).toBe("conflict");
    expect(fake.orders.get(DATE)).toEqual(theirs);
  });

  it("turns a second undo away while one is still running (必須5)", async () => {
    const { fake, undoable } = setup();
    fake.events.set("ev-1", { ...eventBody("ev-1", "委員会"), revision: 1 });
    await undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: "view-1" });
    await undoable.api.updateEvent({
      id: "ev-1",
      revision: 1,
      event: { ...eventBody("ev-1", "委員会（変更）") },
    });
    undoable.flushPending();

    // The next update — the one the undo writes — is held
    // open, and the second undo is turned away at the door.
    const original = fake.api.updateEvent;
    let release: () => void = () => undefined;
    fake.api.updateEvent = async (input) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return original(input);
    };
    const first = undoable.undo();
    const second = await undoable.undo();
    expect(second.kind).toBe("empty");
    expect(undoable.canUndo()).toBe(false);
    release();
    expect((await first).kind).toBe("done");
    // Written exactly once: the revision moved by one.
    expect(fake.events.get("ev-1")).toMatchObject({ title: "委員会", revision: 3 });
  });

  it("walks a half-landed entry back and keeps it, when a step fails midway (部分復元)", async () => {
    const { fake, undoable } = setup();
    undoable.beginOperation();
    await undoable.api.createEvent({ event: eventBody("ev-1", "遠足") });
    await undoable.api.setEventValues({
      subjectKind: "event",
      subjectId: "ev-1",
      values: [{ itemDefinitionId: "item-1", target: null, value: "バス2台" }],
    });
    undoable.endOperation();

    // The undo clears the values first, then the delete of
    // the record itself fails on the server.
    fake.throwOnCall = "deleteEvent";
    const outcome = await undoable.undo();
    expect(outcome.kind).toBe("failed");
    if (outcome.kind === "failed") expect(outcome.restored).toBe(true);
    // Nothing was lost on either side: the record and its
    // values stand, and the entry is back in the stack.
    expect(fake.events.has("ev-1")).toBe(true);
    expect(fake.values.get("ev-1")).toEqual([valueRow("item-1", "バス2台")]);
    expect(undoable.canUndo()).toBe(true);

    const retried = await undoable.undo();
    expect(retried.kind).toBe("done");
    expect(fake.events.has("ev-1")).toBe(false);
  });

  it("cannot restore a colleague's hidden leave, and loses no other history over it", async () => {
    const { fake, undoable } = setup();
    await undoable.api.createEvent({ event: eventBody("ev-9", "朝会") });
    undoable.flushPending();
    // A colleague's leave in the restricted shape (Issue
    // #203): no classification key, no texts — the screen
    // never held what a restore would have to write back.
    fake.absences.set("ab-1", {
      id: "ab-1",
      staffId: "staff-1",
      fromDate: DATE,
      toDate: DATE,
      kind: "leave",
      certainty: "confirmed",
      revision: 1,
    });
    await undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: "view-1" });
    await undoable.api.deleteAbsence({ id: "ab-1", revision: 1 });
    undoable.flushPending();
    expect(fake.absences.has("ab-1")).toBe(false);

    const outcome = await undoable.undo();
    expect(outcome.kind).toBe("failed");
    if (outcome.kind === "failed") {
      expect(outcome.restored).toBe(false);
      expect(outcome.message).toContain("伏せられた休暇");
    }
    expect(fake.absences.has("ab-1")).toBe(false);
    // The hopeless entry is gone; the rest of the history
    // stands, and still works.
    expect(undoable.canUndo()).toBe(true);
    expect((await undoable.undo()).kind).toBe("done");
    expect(fake.events.has("ev-9")).toBe(false);
  });

  it("names a move 移動 even when the save's bookkeeping fields moved with it", async () => {
    const { fake, undoable } = setup();
    fake.events.set("ev-1", {
      ...eventBody("ev-1", "職員会議"),
      revision: 1,
      updatedBy: "user-a",
      updatedVia: "platform",
    });
    await undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: "view-1" });
    // A drag's save, as the relay answers it: only the dates
    // and the record's own bookkeeping differ.
    await undoable.api.updateEvent({
      id: "ev-1",
      revision: 1,
      event: {
        ...eventBody("ev-1", "職員会議"),
        startsOn: "2026-11-12",
        endsOn: "2026-11-12",
        updatedBy: "user-a",
        updatedVia: "schedule",
      },
    });
    undoable.flushPending();
    expect(undoable.undoLabel()).toBe("『職員会議』の移動");
  });
});
