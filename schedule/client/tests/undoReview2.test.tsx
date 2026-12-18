// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { datesInRange } from "@school-manage/calendar-types";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ApiError, type RelaySaveResult, type ScheduleApi } from "../src/api";
import type { CellEditorContext } from "../src/cells";
import { createUndoableApi, type UndoableApi } from "../src/undo";
import { WeekTimeline } from "../src/WeekTimeline";
import type {
  BootstrapData,
  DailyValueData,
  EventValueData,
  RangeData,
  RangeDayData,
  ViewDefinitionData,
} from "../src/types";

// Undo / redo, second review round (Issue #224 re-review):
// the harms the re-review named, each reproduced against a
// fake API with the platform's semantics and two views — a
// staff view that reads whole records, and a family view
// whose reading is filtered and shaped the way the
// platform's is (a staff-only entry is absent, its place in
// the day's order is absent with it, and an event's stamps
// are gone). A colleague's save is simulated by calling the
// fake directly, behind the history's back.

type Rec = Record<string, unknown>;

const DATE = "2026-11-10";
const STAFF_VIEW = "view-staff";
const FAMILY_VIEW = "view-family";

function bootstrapFixture(
  subdivisions: { code: string; key: string }[] = [{ code: "leave", key: "annual" }],
): BootstrapData {
  return {
    absenceSubdivisions: subdivisions.map((s, i) => ({
      id: `sub-${i}`,
      code: s.code,
      key: s.key,
      label: s.key,
      sort: i + 1,
      visibleToStaff: false,
      revision: 1,
    })),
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

/** A complete event shape — every key of the platform's
 *  record, as a staff reading returns it. */
function fullEvent(id: string, title: string, extra: Rec = {}): Rec {
  return {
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
    revision: 1,
    ...extra,
  };
}

/** A complete absence shape, as above. */
function fullAbsence(id: string, extra: Rec = {}): Rec {
  return {
    schoolId: "school-1",
    id,
    updatedBy: "user-1",
    updatedVia: "schedule",
    staffId: "staff-2",
    fromDate: DATE,
    toDate: DATE,
    time: { kind: "all_day" },
    kind: "business_trip",
    certainty: "confirmed",
    roleId: null,
    groupId: null,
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
    revision: 1,
    ...extra,
  };
}

type EntryRef = { kind: "event" | "absence"; id: string };
const ev = (id: string): EntryRef => ({ kind: "event", id });
const refKey = (entry: EntryRef): string => `${entry.kind}:${entry.id}`;

/** The server's merge, kept in step with
 *  schedule/src/db/entryOrder.ts as the other fakes keep
 *  theirs. */
function mergeEntryOrder(saved: readonly EntryRef[], sent: readonly EntryRef[]): EntryRef[] {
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

/** The server's scoped replacement, likewise. */
function replaceScopedEntryOrder(
  saved: readonly EntryRef[],
  sent: readonly EntryRef[],
  scope: readonly EntryRef[],
): EntryRef[] {
  const scopeKeys = new Set(scope.map(refKey));
  const savedKeys = new Set(saved.map(refKey));
  const extended = [...saved, ...sent.filter((entry) => !savedKeys.has(refKey(entry)))];
  const result: EntryRef[] = [];
  let j = 0;
  let lastFilled = -1;
  for (const entry of extended) {
    if (!scopeKeys.has(refKey(entry))) {
      result.push(entry);
      continue;
    }
    const next = sent[j];
    if (next) {
      result.push(next);
      j++;
      lastFilled = result.length - 1;
    }
  }
  if (j < sent.length) {
    const rest = sent.slice(j);
    if (lastFilled >= 0) result.splice(lastFilled + 1, 0, ...rest);
    else result.push(...rest);
  }
  return result;
}

class FakeApi {
  events = new Map<string, Rec>();
  absences = new Map<string, Rec>();
  values = new Map<string, EventValueData[]>();
  daily = new Map<string, DailyValueData>();
  orders = new Map<string, EntryRef[]>();
  notes = new Map<string, { lifeGoal: string | null; healthGoal: string | null }>();
  /** The next call to the named method throws a plain server
   *  error once — a failure that is neither a conflict nor a
   *  success. */
  throwOnCall: string | null = null;
  /** How a colleague's leave reads in the staff view: whole,
   *  with only its classification showing, or with only its
   *  texts showing — the platform's two shaped forms
   *  (Issue #203). */
  colleagueLeaveShape: "full" | "subdivision" | "public" = "full";
  /** How a colleague's trip (and any other non-leave
   *  absence) reads to a non-admin editor: whole, or in the
   *  platform's public shape, which drops the classification
   *  key outright — even when the absence stands under no
   *  classification at all (re-review, 必須2). */
  colleagueTripShape: "full" | "public" = "full";
  /** The subdivision definitions the bootstrap carries:
   *  the school's own, under their kinds. */
  subdivisionsFixture: { code: string; key: string }[] | undefined;

  private maybeThrow(method: string): void {
    if (this.throwOnCall === method) {
      this.throwOnCall = null;
      throw new Error("サーバーでエラーが起きました");
    }
  }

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

  /** An event as the family view reads it: staff-only ones
   *  are absent; the rest lose their stamps and their
   *  assignees, as the platform's audience shaping does. */
  private familyEvent(record: Rec): Rec | null {
    if (record["visibility"] !== "family") return null;
    const shaped: Rec = { ...record, assignees: [] };
    delete shaped["createdBy"];
    delete shaped["updatedBy"];
    delete shaped["confirmedBy"];
    delete shaped["confirmedAt"];
    return shaped;
  }

  /** An absence as the staff view reads it, under the shape
   *  this fake is set to: a colleague's absence (not the
   *  reader's own) is shaped — a leave into one of its two
   *  shaped forms, another kind into the public shape that
   *  drops the classification key. */
  private staffAbsence(record: Rec): Rec {
    if (record["staffId"] === "staff-1") return record;
    if (record["kind"] === "leave") {
      if (this.colleagueLeaveShape === "full") return record;
      const shaped: Rec = { ...record };
      if (this.colleagueLeaveShape === "subdivision") {
        delete shaped["purpose"];
        delete shaped["note"];
        delete shaped["location"];
      } else {
        delete shaped["subdivisionKey"];
      }
      return shaped;
    }
    if (this.colleagueTripShape === "public") {
      const shaped: Rec = { ...record };
      delete shaped["subdivisionKey"];
      return shaped;
    }
    return record;
  }

  api: ScheduleApi = {
    getBootstrap: async () => bootstrapFixture(this.subdivisionsFixture),
    getRange: async (input: Parameters<ScheduleApi["getRange"]>[0]) => this.range(input),
    getSummary: async () => {
      throw new Error("not used");
    },
    createEvent: async (input: Parameters<ScheduleApi["createEvent"]>[0]) => {
      this.maybeThrow("createEvent");
      return this.save(this.events, { ...input.event, revision: 1 });
    },
    updateEvent: async (input: Parameters<ScheduleApi["updateEvent"]>[0]) => {
      this.maybeThrow("updateEvent");
      return this.update(this.events, input.id, input.revision, input.event);
    },
    deleteEvent: async (input: Parameters<ScheduleApi["deleteEvent"]>[0]) => {
      this.maybeThrow("deleteEvent");
      return this.remove(this.events, input.id, input.revision);
    },
    createAbsence: async (input: Parameters<ScheduleApi["createAbsence"]>[0]) => {
      this.maybeThrow("createAbsence");
      return this.save(this.absences, { ...input.absence, revision: 1 });
    },
    updateAbsence: async (input: Parameters<ScheduleApi["updateAbsence"]>[0]) => {
      this.maybeThrow("updateAbsence");
      return this.update(this.absences, input.id, input.revision, input.absence);
    },
    deleteAbsence: async (input: Parameters<ScheduleApi["deleteAbsence"]>[0]) => {
      this.maybeThrow("deleteAbsence");
      return this.remove(this.absences, input.id, input.revision);
    },
    confirmAbsence: async (input: Parameters<ScheduleApi["confirmAbsence"]>[0]) => {
      const existing = this.absences.get(input.id) as Rec;
      return this.update(this.absences, input.id, input.revision, {
        ...existing,
        certainty: "confirmed",
      }).record as never;
    },
    confirmEvent: async (input: Parameters<ScheduleApi["confirmEvent"]>[0]) => {
      const existing = this.events.get(input.id) as Rec;
      return this.update(this.events, input.id, input.revision, {
        ...existing,
        certainty: "confirmed",
      }).record as never;
    },
    getPendingAbsences: async () => ({ items: [] }),
    getPendingEvents: async () => ({ items: [] }),
    getEventValues: async (input: Parameters<ScheduleApi["getEventValues"]>[0]) =>
      this.values.get(input.subjectId) ?? [],
    setEventValues: async (input: Parameters<ScheduleApi["setEventValues"]>[0]) => {
      this.maybeThrow("setEventValues");
      this.values.set(
        input.subjectId,
        input.values.map((v) => valueRow(v.itemDefinitionId, v.value)),
      );
      return {};
    },
    setDailyValue: async (input: Parameters<ScheduleApi["setDailyValue"]>[0]) => {
      this.maybeThrow("setDailyValue");
      const key = `${input.date}|${input.itemDefinitionId}`;
      this.daily.set(key, { ...dailyRow(input.itemDefinitionId, input.value), date: input.date });
      return {};
    },
    deleteDailyValue: async (input: Parameters<ScheduleApi["deleteDailyValue"]>[0]) => {
      this.maybeThrow("deleteDailyValue");
      const key = `${input.date}|${input.itemDefinitionId}`;
      if (!this.daily.delete(key)) throw new Error("daily value not found");
      return { deleted: true as const };
    },
    setDayEntryOrder: async (input: Parameters<ScheduleApi["setDayEntryOrder"]>[0]) => {
      this.maybeThrow("setDayEntryOrder");
      // The server's contract: a plain save merges; a save
      // naming `replace` stores exactly what it is sent; a
      // replacement naming a `scope` rewrites only the
      // scoped entries' slots.
      const saved = this.orders.get(input.date) ?? [];
      this.orders.set(
        input.date,
        input.replace
          ? input.scope
            ? replaceScopedEntryOrder(saved, input.entries, input.scope)
            : [...input.entries]
          : mergeEntryOrder(saved, input.entries),
      );
      return { saved: true as const };
    },
    setViewMonthNote: async (input: Parameters<ScheduleApi["setViewMonthNote"]>[0]) => {
      this.maybeThrow("setViewMonthNote");
      const note = { lifeGoal: input.lifeGoal, healthGoal: input.healthGoal };
      this.notes.set(`${input.viewId}|${input.month}`, note);
      return { viewId: input.viewId, month: input.month, ...note } as never;
    },
  } as unknown as ScheduleApi;

  range(input: { from: string; to: string; viewId: string }): RangeData {
    const family = input.viewId === FAMILY_VIEW;
    const days: RangeDayData[] = datesInRange(input.from, input.to).map((date) => {
      const stored = this.orders.get(date) ?? [];
      if (family) {
        const events = [...this.events.values()]
          .filter((e) => e["startsOn"] === date)
          .map((e) => this.familyEvent(e))
          .filter((e): e is Rec => e !== null);
        const visible = new Set(events.map((e) => `event:${e["id"] as string}`));
        return {
          date,
          day: {},
          holidays: [],
          events,
          absences: [],
          entryOrder: stored.filter((ref) => visible.has(refKey(ref))),
          dailyValues: [...this.daily.values()].filter((v) => v.date === date),
          dutyAssignments: [],
        } as RangeDayData;
      }
      const events = [...this.events.values()].filter((e) => e["startsOn"] === date);
      const absences = [...this.absences.values()]
        .filter((a) => a["fromDate"] === date)
        .map((a) => this.staffAbsence(a));
      const present = new Set([
        ...events.map((e) => `event:${e["id"] as string}`),
        ...absences.map((a) => `absence:${a["id"] as string}`),
      ]);
      return {
        date,
        day: {},
        holidays: [],
        events,
        absences,
        entryOrder: stored.filter((ref) => present.has(refKey(ref))),
        dailyValues: [...this.daily.values()].filter((v) => v.date === date),
        dutyAssignments: [],
      } as RangeDayData;
    });
    return {
      view: { id: input.viewId },
      from: input.from,
      to: input.to,
      days,
      undecided: [],
      eventValues: [],
      conflicts: [],
      monthNotes: [...this.notes.entries()]
        .filter(([key]) => key.startsWith(`${input.viewId}|`))
        .map(([key, note]) => ({
          viewId: input.viewId,
          month: key.split("|")[1] as string,
          ...note,
        })),
    } as unknown as RangeData;
  }
}

function setup(subdivisions?: { code: string; key: string }[]): {
  fake: FakeApi;
  undoable: UndoableApi;
} {
  const fake = new FakeApi();
  fake.subdivisionsFixture = subdivisions;
  const undoable = createUndoableApi(fake.api, {
    getBootstrap: () => bootstrapFixture(subdivisions),
    notify: () => {},
  });
  return { fake, undoable };
}

const readStaff = (undoable: UndoableApi) =>
  undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: STAFF_VIEW });
const readFamily = (undoable: UndoableApi) =>
  undoable.api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId: FAMILY_VIEW });

describe("undo / redo — re-review fixes (Issue #224)", () => {
  it("a family view's reorder undo keeps the unseen staff-only entry's place （必須1)", async () => {
    const { fake, undoable } = setup();
    fake.events.set("s1", fullEvent("s1", "職員だけの行事"));
    fake.events.set("f1", fullEvent("f1", "運動会", { visibility: "family" }));
    fake.events.set("f2", fullEvent("f2", "遠足", { visibility: "family" }));
    fake.orders.set(DATE, [ev("s1"), ev("f1"), ev("f2")]);
    await readFamily(undoable);

    // The family table swaps its two entries; the save
    // merges into the stored sequence, as a plain save does.
    await undoable.api.setDayEntryOrder({ date: DATE, entries: [ev("f2"), ev("f1")] });
    undoable.flushPending();
    expect(fake.orders.get(DATE)).toEqual([ev("s1"), ev("f2"), ev("f1")]);

    const undone = await undoable.undo();
    expect(undone.kind).toBe("done");
    // The day stands as it stood — the staff-only entry
    // first, exactly where it was.
    expect(fake.orders.get(DATE)).toEqual([ev("s1"), ev("f1"), ev("f2")]);
  });

  it("refuses to stand a family-shaped event back up （必須1・必須4)", async () => {
    const { fake, undoable } = setup();
    fake.events.set("f1", fullEvent("f1", "運動会", { visibility: "family" }));
    await readFamily(undoable);
    await undoable.api.deleteEvent({ id: "f1", revision: 1 });
    undoable.flushPending();
    expect(fake.events.has("f1")).toBe(false);

    const undone = await undoable.undo();
    expect(undone.kind).toBe("failed");
    if (undone.kind === "failed") {
      expect(undone.message).toContain("伏せられた行事");
    }
    // Nothing was created again from the shaped snapshot,
    // and the entry is gone rather than retried forever.
    expect(fake.events.has("f1")).toBe(false);
    expect(undoable.canUndo()).toBe(false);
  });

  it("a delete's undo writes no order back: a colleague's later reorder stands （必須2の守り、再々レビュー必須1)", async () => {
    const { fake, undoable } = setup();
    fake.events.set("x", fullEvent("x", "行事X"));
    fake.events.set("y", fullEvent("y", "行事Y"));
    fake.events.set("z", fullEvent("z", "行事Z"));
    fake.orders.set(DATE, [ev("x"), ev("y"), ev("z")]);
    await readStaff(undoable);
    await undoable.api.deleteEvent({ id: "x", revision: 1 });
    undoable.flushPending();

    // Behind the screen's back, a colleague reorders the
    // day the delete stood in.
    await fake.api.setDayEntryOrder({ date: DATE, entries: [ev("z"), ev("y")] });
    expect(fake.orders.get(DATE)).toEqual([ev("x"), ev("z"), ev("y")]);

    const undone = await undoable.undo();
    expect(undone.kind).toBe("done");
    // The record stands again, and the colleague's order
    // stands exactly as they left it — the undo wrote no
    // order at all, so there was nothing to overwrite it
    // with and nothing to read as a conflict. The record's
    // own place is the one the stored sequence still held
    // for it.
    expect(fake.events.has("x")).toBe(true);
    expect(fake.orders.get(DATE)).toEqual([ev("x"), ev("z"), ev("y")]);
  });

  it("a delete taken after switching views stands back up — no stale order is compared （再々レビュー必須1)", async () => {
    const { fake, undoable } = setup();
    // A staff-only event and a shared one stand on Friday
    // the 11th, the shared one running on to the 15th.
    fake.events.set(
      "s",
      fullEvent("s", "職員だけの行事", { startsOn: "2026-12-11", endsOn: "2026-12-11" }),
    );
    fake.events.set(
      "e",
      fullEvent("e", "交流会", {
        visibility: "family",
        startsOn: "2026-12-11",
        endsOn: "2026-12-15",
      }),
    );
    fake.orders.set("2026-12-11", [ev("s"), ev("e")]);
    // The staff view reads the week of the 7th–11th; then
    // the screen moves to the family view for the next week.
    await undoable.api.getRange({ from: "2026-12-07", to: "2026-12-11", viewId: STAFF_VIEW });
    await undoable.api.getRange({ from: "2026-12-14", to: "2026-12-18", viewId: FAMILY_VIEW });

    await undoable.api.deleteEvent({ id: "e", revision: 1 });
    undoable.flushPending();
    expect(fake.events.has("e")).toBe(false);

    const undone = await undoable.undo();
    expect(undone.kind).toBe("done");
    // The record stands again in its stored place; the day
    // order was never the delete's to restore.
    expect(fake.events.has("e")).toBe(true);
    expect(fake.orders.get("2026-12-11")).toEqual([ev("s"), ev("e")]);
  });

  it("a delete stands back up even when a colleague reordered the day before it （再々レビュー必須1)", async () => {
    const { fake, undoable } = setup();
    fake.events.set("x", fullEvent("x", "行事X"));
    fake.events.set("y", fullEvent("y", "行事Y"));
    fake.events.set("z", fullEvent("z", "行事Z"));
    fake.orders.set(DATE, [ev("x"), ev("y"), ev("z")]);
    await readStaff(undoable);

    // A colleague reorders the day after this screen read
    // it and before the delete: the screen's memory of the
    // order is older than the delete itself.
    await fake.api.setDayEntryOrder({ date: DATE, entries: [ev("z"), ev("y"), ev("x")] });
    await undoable.api.deleteEvent({ id: "x", revision: 1 });
    undoable.flushPending();

    const undone = await undoable.undo();
    expect(undone.kind).toBe("done");
    expect(fake.events.has("x")).toBe(true);
    // The colleague's order stands; the record takes the
    // place that order holds for it.
    expect(fake.orders.get(DATE)).toEqual([ev("z"), ev("y"), ev("x")]);
  });

  it("an editor stands a colleague's trip back up when its kind defines no subdivisions （再々レビュー必須2)", async () => {
    const { fake, undoable } = setup();
    fake.colleagueTripShape = "public";
    // A colleague's trip, under no classification: as a
    // non-admin editor reads it, the platform's public shape
    // drops the classification key — everything else stands.
    // The school defines subdivisions under leave only.
    fake.absences.set("tr-1", fullAbsence("tr-1", { purpose: "研修会", subdivisionKey: null }));
    await readStaff(undoable);
    await undoable.api.deleteAbsence({ id: "tr-1", revision: 1 });
    undoable.flushPending();
    expect(fake.absences.has("tr-1")).toBe(false);

    const undone = await undoable.undo();
    expect(undone.kind).toBe("done");
    // Stood back up under no classification, as it stood.
    expect(fake.absences.get("tr-1")).toMatchObject({ purpose: "研修会", subdivisionKey: null });
  });

  it("a colleague's trip still refuses when its kind defines subdivisions that may be hidden （再々レビュー必須2)", async () => {
    const { fake, undoable } = setup([{ code: "business_trip", key: "training" }]);
    fake.colleagueTripShape = "public";
    fake.absences.set("tr-1", fullAbsence("tr-1", { purpose: "研修会", subdivisionKey: null }));
    await readStaff(undoable);
    await undoable.api.deleteAbsence({ id: "tr-1", revision: 1 });
    undoable.flushPending();

    const undone = await undoable.undo();
    expect(undone.kind).toBe("failed");
    if (undone.kind === "failed") {
      expect(undone.message).toContain("伏せられた不在");
    }
    expect(fake.absences.has("tr-1")).toBe(false);
  });

  it("a reorder's undo is not stopped by a row a colleague deleted （任意：同時に消された行)", async () => {
    const { fake, undoable } = setup();
    fake.events.set("x", fullEvent("x", "行事X"));
    fake.events.set("y", fullEvent("y", "行事Y"));
    fake.events.set("z", fullEvent("z", "行事Z"));
    fake.orders.set(DATE, [ev("x"), ev("y"), ev("z")]);
    await readStaff(undoable);
    await undoable.api.setDayEntryOrder({ date: DATE, entries: [ev("z"), ev("y"), ev("x")] });
    undoable.flushPending();
    expect(fake.orders.get(DATE)).toEqual([ev("z"), ev("y"), ev("x")]);

    // A colleague deletes one of the day's rows outright,
    // without touching the order.
    await fake.api.deleteEvent({ id: "y", revision: 1 });

    const undone = await undoable.undo();
    expect(undone.kind).toBe("done");
    // The rows that stand are back in their first order;
    // the deleted row's place stays in the stored sequence,
    // saying nothing either way.
    expect(fake.orders.get(DATE)).toEqual([ev("x"), ev("y"), ev("z")]);
  });

  it("a daily value another person changed conflicts, read afresh at the undo （必須3)", async () => {
    const { fake, undoable } = setup();
    fake.daily.set(`${DATE}|item-1`, dailyRow("item-1", "元の値"));
    await readStaff(undoable);
    await undoable.api.setDailyValue({
      date: DATE,
      itemDefinitionId: "item-1",
      target: null,
      value: "自分の値",
    });
    undoable.flushPending();

    await fake.api.setDailyValue({
      date: DATE,
      itemDefinitionId: "item-1",
      target: null,
      value: "同僚の値",
    });

    const undone = await undoable.undo();
    expect(undone.kind).toBe("conflict");
    expect(fake.daily.get(`${DATE}|item-1`)?.valueText).toBe("同僚の値");
  });

  it("a daily value another person cleared conflicts too （必須3)", async () => {
    const { fake, undoable } = setup();
    fake.daily.set(`${DATE}|item-1`, dailyRow("item-1", "元の値"));
    await readStaff(undoable);
    await undoable.api.setDailyValue({
      date: DATE,
      itemDefinitionId: "item-1",
      target: null,
      value: "自分の値",
    });
    undoable.flushPending();

    await fake.api.deleteDailyValue({ date: DATE, itemDefinitionId: "item-1", target: null });

    const undone = await undoable.undo();
    expect(undone.kind).toBe("conflict");
    expect(fake.daily.has(`${DATE}|item-1`)).toBe(false);
  });

  it("a month note another person changed conflicts, read afresh at the undo （必須3)", async () => {
    const { fake, undoable } = setup();
    fake.notes.set(`${STAFF_VIEW}|2026-11`, { lifeGoal: "元の目標", healthGoal: null });
    await readStaff(undoable);
    await undoable.api.setViewMonthNote({
      viewId: STAFF_VIEW,
      month: "2026-11",
      lifeGoal: "自分の目標",
      healthGoal: null,
    });
    undoable.flushPending();

    await fake.api.setViewMonthNote({
      viewId: STAFF_VIEW,
      month: "2026-11",
      lifeGoal: "同僚の目標",
      healthGoal: null,
    });

    const undone = await undoable.undo();
    expect(undone.kind).toBe("conflict");
    expect(fake.notes.get(`${STAFF_VIEW}|2026-11`)?.lifeGoal).toBe("同僚の目標");
  });

  it("refuses a leave that reads with only its classification showing （必須4)", async () => {
    const { fake, undoable } = setup();
    fake.colleagueLeaveShape = "subdivision";
    fake.absences.set(
      "lv-1",
      fullAbsence("lv-1", { kind: "leave", subdivisionKey: "annual", purpose: "私用" }),
    );
    await readStaff(undoable);
    await undoable.api.deleteAbsence({ id: "lv-1", revision: 1 });
    undoable.flushPending();

    const undone = await undoable.undo();
    expect(undone.kind).toBe("failed");
    if (undone.kind === "failed") {
      expect(undone.message).toContain("伏せられた休暇");
    }
    expect(fake.absences.has("lv-1")).toBe(false);
  });

  it("refuses a leave that reads with only its texts showing （必須4)", async () => {
    const { fake, undoable } = setup();
    fake.colleagueLeaveShape = "public";
    fake.absences.set(
      "lv-1",
      fullAbsence("lv-1", { kind: "leave", subdivisionKey: "annual", purpose: "私用" }),
    );
    await readStaff(undoable);
    await undoable.api.deleteAbsence({ id: "lv-1", revision: 1 });
    undoable.flushPending();

    const undone = await undoable.undo();
    expect(undone.kind).toBe("failed");
    if (undone.kind === "failed") {
      expect(undone.message).toContain("伏せられた休暇");
    }
    expect(fake.absences.has("lv-1")).toBe(false);
  });

  it("a delete restore that fails midway takes the record back down, and a retry lands （直した方がよい点）", async () => {
    const { fake, undoable } = setup();
    fake.events.set("ev-1", fullEvent("ev-1", "委員会"));
    fake.values.set("ev-1", [valueRow("item-1", "メモ")]);
    fake.orders.set(DATE, [ev("ev-1")]);
    await readStaff(undoable);
    await undoable.api.deleteEvent({ id: "ev-1", revision: 1 });
    undoable.flushPending();

    // The items' restore fails once, after the record itself
    // has been created again.
    fake.throwOnCall = "setEventValues";
    const failed = await undoable.undo();
    expect(failed.kind).toBe("failed");
    // The record does not stand half-restored, and the entry
    // is kept for another try — not buried as a conflict.
    expect(fake.events.has("ev-1")).toBe(false);
    expect(undoable.canUndo()).toBe(true);

    const retried = await undoable.undo();
    expect(retried.kind).toBe("done");
    expect(fake.events.has("ev-1")).toBe(true);
    expect(fake.values.get("ev-1")).toHaveLength(1);
    expect(fake.orders.get(DATE)).toEqual([ev("ev-1")]);
  });
});

// ---- the week timeline's session (必須5) -------------------

const PATTERN_A = {
  id: "pattern-a",
  code: "A",
  name: "A日課",
  periods: [
    { period: 0, label: "朝", startsAt: "07:30", endsAt: "08:30" },
    { period: 1, label: "1限", startsAt: "08:50", endsAt: "09:40" },
    { period: 2, label: "2限", startsAt: "09:50", endsAt: "10:40" },
    { period: 3, label: "3限", startsAt: "10:50", endsAt: "11:40" },
    { period: 4, label: "4限", startsAt: "11:50", endsAt: "12:40" },
    { period: 5, label: "5限", startsAt: "13:30", endsAt: "14:20" },
    { period: 6, label: "6限", startsAt: "14:30", endsAt: "15:20" },
    { period: 99, label: "放課後", startsAt: "15:30", endsAt: "18:00" },
  ],
};

const timelineView: ViewDefinitionData = {
  id: "view-timeline",
  name: "職員用タイムライン",
  layout: "week_timeline",
  layoutParams: null,
  audience: "staff",
  periodScope: "week",
  printSettings: null,
  isArchived: false,
  columns: [
    {
      id: "col-events",
      viewDefinitionId: "view-timeline",
      sourceKind: "event_category",
      itemDefinitionId: null,
      dutyDefinitionId: null,
      targetGroupId: null,
      groupSameValues: true,
      widthHint: null,
      sort: 1,
    },
  ],
} as ViewDefinitionData;

function timelineBootstrap(): BootstrapData {
  return {
    school: { id: "school-1", name: "テスト学校" },
    user: { name: "山田先生" },
    schools: [{ schoolId: "school-1", name: "テスト学校", slug: "school-1" }],
    userId: "user-1",
    teacherId: "staff-1",
    role: "Editor",
    permissions: ["view.read", "daily.write", "event.write"],
    views: [timelineView],
    itemDefinitions: [],
    targetGroups: [],
    kindTemplates: [
      {
        id: "tpl-event",
        key: "event",
        name: "行事",
        subjectKind: "event",
        kindCode: "event",
        personLabel: "担当者",
        displaySource: "title",
        steps: [{ kind: "person" }, { kind: "time" }],
        itemDefinitionIds: [],
        sort: 1,
      },
    ],
    dutyDefinitions: [],
    locations: [],
    absenceSubdivisions: [],
    leaveSlots: [],
    inputOpener: "popover",
    masters: {
      staff: [
        { id: "staff-1", name: "田中一郎" },
        { id: "staff-2", name: "佐藤花" },
      ],
      grades: [],
      dayPatterns: [PATTERN_A],
    },
  } as unknown as BootstrapData;
}

describe("WeekTimeline: a slot's quick input is one operation （必須5)", () => {
  afterEach(cleanup);

  it("gathers the create and the popover's input into one history entry", async () => {
    const fake = new FakeApi();
    const bootstrap = timelineBootstrap();
    const undoable = createUndoableApi(fake.api, {
      getBootstrap: () => bootstrap,
      notify: () => {},
    });
    const range = fake.range({ from: "2026-11-16", to: "2026-11-22", viewId: "view-timeline" });
    // The days carry pattern A, as the server's reading does.
    for (const day of range.days) {
      (day.day as Rec)["dayScheduleId"] = "pattern-a";
      (day.day as Rec)["dayType"] = "class_day";
    }
    const editor: CellEditorContext = {
      api: undoable.api,
      onSaved: () => {},
      onUnauthorizedError: () => {},
    };
    render(<WeekTimeline bootstrap={bootstrap} range={range} editor={editor} />);

    fireEvent.click(screen.getByRole("button", { name: "11/16（月） 09:00〜09:30に予定を追加" }));
    const titleInput = await screen.findByLabelText("11/16（月） 09:00〜09:30の予定の件名");
    fireEvent.change(titleInput, { target: { value: "臨時集会" } });
    fireEvent.click(screen.getByRole("button", { name: "追加" }));

    // The popover follows the create, on the new entry.
    const personInput = await screen.findByLabelText("担当者");
    fireEvent.change(personInput, { target: { value: "田中" } });
    fireEvent.click(await screen.findByRole("button", { name: "田中一郎" }));
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    await waitFor(() => expect(fake.events.size).toBe(1));
    const created = [...fake.events.values()][0] as Rec;
    expect(created["assignees"]).toMatchObject([{ kind: "staff", staffId: "staff-1" }]);
    fireEvent.click(screen.getByRole("button", { name: "クイック入力を閉じる" }));

    // One entry holds the whole session: a single undo
    // takes the entry back out, and the history is empty.
    expect(undoable.canUndo()).toBe(true);
    const undone = await undoable.undo();
    expect(undone.kind).toBe("done");
    expect(fake.events.size).toBe(0);
    expect(undoable.canUndo()).toBe(false);
  });
});
