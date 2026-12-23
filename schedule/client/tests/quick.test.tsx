import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { datesInRange } from "@school-manage/calendar-types";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { ClockPicker } from "../src/ClockPicker";
import {
  initialStepIndex,
  popoverSteps,
  QuickPopover,
  type QuickPopoverTarget,
} from "../src/QuickPopover";
import type { ScheduleApi } from "../src/api";
import type { BootstrapData, EventValueData, RangeData, RangeDayData } from "../src/types";

afterEach(cleanup);

// The quick-entry popover (Issue #36; DESIGN schedule 6.5): the
// Enter that lands an entry opens it beside the cell, its steps
// follow the kind template, and every step saves the moment it is
// confirmed — so closing the popover halfway keeps what was
// confirmed. The API is a fake with the development adapter's
// in-memory semantics: a write is what the next getRange shows.

const STAFF = [
  { id: "staff-1", name: "田中一郎" },
  { id: "staff-2", name: "佐藤花" },
];
const DATE = "2026-11-16"; // a Monday

function makeBootstrap(inputOpener: "popover" | "modal" = "popover"): BootstrapData {
  const item = (
    id: string,
    key: string,
    name: string,
    valueType: string,
    sort: number,
  ): BootstrapData["itemDefinitions"][number] => ({
    id,
    key,
    name,
    valueType,
    targetGroupId: null,
    targetPlatformAxis: null,
    granularity: "day",
    defaultVisibility: "staff_only",
    sort,
    options: [],
  });
  const template = (
    key: string,
    name: string,
    subjectKind: "event" | "absence",
    personLabel: string,
    displaySource: BootstrapData["kindTemplates"][number]["displaySource"],
    steps: BootstrapData["kindTemplates"][number]["steps"],
    sort: number,
  ): BootstrapData["kindTemplates"][number] => ({
    id: `tpl-${key}`,
    key,
    name,
    subjectKind,
    kindCode: key,
    personLabel,
    displaySource,
    steps,
    itemDefinitionIds: [],
    sort,
  });
  const column = (
    id: string,
    sourceKind: "event_category" | "daily_item",
    itemDefinitionId: string | null,
    sort: number,
  ): BootstrapData["views"][number]["columns"][number] => ({
    id,
    viewDefinitionId: "view-month",
    sourceKind,
    itemDefinitionId,
    dutyDefinitionId: null,
    targetGroupId: null,
    groupSameValues: true,
    lineBreakParts: false,
    widthHint: null,
    sort,
  });
  return {
    school: { id: "school-1", name: "テスト学校" },
    user: { name: "山田先生" },
    schools: [{ schoolId: "school-1", name: "テスト学校", slug: "school-1" }],
    userId: "user-1",
    teacherId: "staff-1",
    role: "Admin",
    permissions: ["view.read", "daily.write", "event.write"],
    views: [
      {
        id: "view-month",
        name: "職員用月表",
        layout: "month_rows",
        layoutParams: null,
        audience: "staff",
        periodScope: "month",
        printSettings: null,
        isArchived: false,
        columns: [
          column("col-events", "event_category", null, 1),
          column("col-movement", "daily_item", "item-staff-movement", 2),
          column("col-leave", "daily_item", "item-leave", 3),
          column("col-deadline", "daily_item", "item-deadline", 4),
        ],
      },
    ],
    itemDefinitions: [
      item("item-staff-movement", "staff_movement", "職員動静", "event_list", 1),
      item("item-note", "note", "提出物メモ", "text", 2),
      item("item-leave", "leave", "休暇", "event_list", 3),
      item("item-deadline", "deadline", "〆切", "event_list", 4),
    ],
    targetGroups: [],
    kindTemplates: [
      template(
        "event",
        "行事",
        "event",
        "担当者",
        "title",
        [{ kind: "person" }, { kind: "location" }, { kind: "time" }],
        1,
      ),
      template(
        "business_trip",
        "出張",
        "absence",
        "出張者",
        "person_title",
        [{ kind: "person" }, { kind: "purpose" }, { kind: "location" }, { kind: "time" }],
        2,
      ),
      template(
        "deadline",
        "〆切",
        "event",
        "担当者",
        "title",
        [{ kind: "person" }, { kind: "item", itemDefinitionId: "item-note" }, { kind: "time" }],
        3,
      ),
      template(
        "leave",
        "休暇",
        "absence",
        "取得者",
        "person",
        [{ kind: "person" }, { kind: "subdivision" }, { kind: "time" }],
        4,
      ),
    ],
    dutyDefinitions: [],
    locations: [
      { id: "loc-gym", name: "体育館", kind: null, sort: 1, isActive: true },
      { id: "loc-music", name: "音楽室", kind: null, sort: 2, isActive: true },
    ],
    absenceSubdivisions: [
      {
        id: "subdiv-annual",
        code: "leave",
        key: "annual",
        label: "年休",
        sort: 10,
        visibleToStaff: false,
        revision: 1,
      },
      {
        id: "subdiv-sick",
        code: "leave",
        key: "sick",
        label: "病休",
        sort: 40,
        visibleToStaff: false,
        revision: 1,
      },
    ],
    leaveSlots: [
      {
        id: "slot-2",
        name: "年休②",
        mark: "②",
        startsAt: "13:25",
        endsAt: "16:00",
        dayTypes: ["class_day"],
        subdivisionKeys: ["annual"],
        sortOrder: 20,
        active: true,
        revision: 1,
      },
      {
        id: "slot-3",
        name: "年休③",
        mark: "③",
        startsAt: "16:15",
        endsAt: "16:40",
        dayTypes: ["class_day"],
        subdivisionKeys: ["annual"],
        sortOrder: 30,
        active: true,
        revision: 1,
      },
    ],
    inputOpener,
    masters: { staff: STAFF, grades: [], dayPatterns: [] },
  };
}

interface FakeState {
  events: Record<string, unknown>[];
  absences: Record<string, unknown>[];
  eventValues: Map<string, EventValueData[]>;
}

function makeFakeApi(bootstrap: BootstrapData) {
  const state: FakeState = { events: [], absences: [], eventValues: new Map() };
  const calls = {
    createEvent: [] as { event: Record<string, unknown> }[],
    updateEvent: [] as { id: string; revision: number; event: Record<string, unknown> }[],
    createAbsence: [] as { absence: Record<string, unknown> }[],
    updateAbsence: [] as { id: string; revision: number; absence: Record<string, unknown> }[],
    setEventValues: [] as {
      subjectKind: "event" | "absence";
      subjectId: string;
      values: { itemDefinitionId: string; target?: unknown; value: unknown }[];
    }[],
  };
  const unused = async (): Promise<never> => {
    throw new Error("not used");
  };
  const api: ScheduleApi = {
    getBootstrap: async () => bootstrap,
    logout: async () => {},
    getSummary: async (): Promise<never> => {
      throw new Error("not used");
    },
    getRange: async (input): Promise<RangeData> => {
      const days: RangeDayData[] = datesInRange(input.from, input.to).map((date) => ({
        date,
        day: {
          date,
          dayType: "class_day",
          dayTypeLabel: null,
          dayScheduleId: null,
          weekdaySwap: null,
          note: null,
          source: "default",
        },
        holidays: [],
        events: state.events.filter(
          (e) => (e["startsOn"] as string) <= date && date <= (e["endsOn"] as string),
        ),
        absences: state.absences.filter(
          (a) => (a["fromDate"] as string) <= date && date <= (a["toDate"] as string),
        ),
        entryOrder: [],
        dailyValues: [],
        dutyAssignments: [],
      }));
      return {
        view: bootstrap.views[0] as RangeData["view"],
        from: input.from,
        to: input.to,
        days,
        undecided: [],
        eventValues: [],
        conflicts: [],
        monthNotes: [],
      };
    },
    createEvent: async (input) => {
      calls.createEvent.push(input);
      const record = { ...input.event, revision: 1 };
      state.events.push(record);
      return { record, values: [] };
    },
    updateEvent: async (input) => {
      calls.updateEvent.push(input);
      const index = state.events.findIndex((e) => e["id"] === input.id);
      const record = { ...input.event, id: input.id, revision: input.revision + 1 };
      if (index >= 0) state.events[index] = record;
      return { record, values: null };
    },
    deleteEvent: unused,
    createAbsence: async (input) => {
      calls.createAbsence.push(input);
      const record = {
        ...input.absence,
        revision: 1,
        createdBy: "user-1",
        confirmedBy: null,
        confirmedAt: null,
      };
      state.absences.push(record);
      return { record, values: [] };
    },
    updateAbsence: async (input) => {
      calls.updateAbsence.push(input);
      const index = state.absences.findIndex((a) => a["id"] === input.id);
      const record = {
        ...(index >= 0 ? state.absences[index] : {}),
        ...input.absence,
        id: input.id,
        revision: input.revision + 1,
      };
      if (index >= 0) state.absences[index] = record;
      return { record, values: null };
    },
    deleteAbsence: unused,
    setDailyValue: unused,
    deleteDailyValue: unused,
    getEventValues: async (input) => state.eventValues.get(input.subjectId) ?? [],
    setEventValues: async (input) => {
      calls.setEventValues.push(input);
      const rows: EventValueData[] = input.values.map((entry, i) => ({
        id: `evv-${input.subjectId}-${i}`,
        itemDefinitionId: entry.itemDefinitionId,
        targetId: null,
        targetRef: null,
        valueText: typeof entry.value === "string" ? entry.value : null,
        valueTime: null,
        valueTimeEnd: null,
        valueNumber: null,
        valueBoolean: null,
        valueOptionId: null,
        valuePersonId: null,
      }));
      state.eventValues.set(input.subjectId, rows);
      return rows;
    },
    previewRotation: unused,
    applyRotation: unused,
    rebuildDutyAssignments: unused,
    proposeDutyChange: unused,
    applyDutyChange: unused,
    declineDutyChange: unused,
    getDutyChanges: unused,
    getDutyConflicts: unused,
    waiveConflict: unused,
    getDutyChangeCandidates: unused,
    // The settings screens and the confirmation queue (Issue #39)
    // are not exercised by these tests.
    getDefinitions: unused,
    upsertItemDefinition: unused,
    deleteItemDefinition: unused,
    upsertTargetGroup: unused,
    deleteTargetGroup: unused,
    upsertTarget: unused,
    deleteTarget: unused,
    upsertLocation: unused,
    deleteLocation: unused,
    upsertBadgeDefinition: unused,
    getBadgeUsage: unused,
    deleteBadgeDefinition: unused,
    saveSettings: unused,
    applyPreset: unused,
    applyStandardSetup: unused,
    upsertViewDefinition: unused,
    updateViewColumnWidth: unused,
    updateViewDateColumnWidth: unused,
    deleteViewDefinition: unused,
    setViewArchived: unused,
    setViewMonthNote: unused,
    setDayEntryOrder: unused,
    upsertDutyDefinition: unused,
    deleteDutyDefinition: unused,
    upsertKindTemplate: unused,
    deleteKindTemplate: unused,
    applyDefaultKindTemplates: unused,
    getMasters: unused,
    createMaster: unused,
    updateMaster: unused,
    deleteMaster: unused,
    getPendingAbsences: unused,
    confirmAbsence: unused,
    getPendingEvents: unused,
    confirmEvent: unused,
    createPublication: unused,
    getPublications: unused,
    getPublication: unused,
    updatePublication: unused,
    cancelPublication: unused,
    getPublicationDiff: unused,
    createPublicViewToken: unused,
    getPublicViewTokens: unused,
    revokePublicViewToken: unused,
    getSubdivisions: unused,
    createSubdivision: unused,
    updateSubdivision: unused,
    deleteSubdivision: unused,
    applyDefaultSubdivisions: unused,
    getRoleReassignments: unused,
    applyRoleReassignments: unused,
  };
  return { api, calls, state };
}

function cell(date: string, columnIndex: number): HTMLElement {
  const row = document.querySelector(`tr[data-date="${date}"]`);
  if (!row) throw new Error(`row not found: ${date}`);
  const td = row.querySelectorAll("td")[columnIndex];
  if (!td) throw new Error(`cell not found: ${date} col ${columnIndex}`);
  return td as HTMLElement;
}

async function renderApp(inputOpener: "popover" | "modal" = "popover") {
  const bootstrap = makeBootstrap(inputOpener);
  const fake = makeFakeApi(bootstrap);
  render(<App api={fake.api} initialAnchor={DATE} />);
  await screen.findByText("テスト学校");
  await waitFor(() => expect(document.querySelectorAll("tbody tr")).toHaveLength(30));
  return fake;
}

/** Types a title into the events cell and lands it with Enter;
 *  returns the opened popover. */
async function createEventWithPopover(title: string) {
  const eventsCell = cell(DATE, 0);
  fireEvent.click(eventsCell);
  const input = within(eventsCell).getByLabelText(/行事の入力/);
  fireEvent.change(input, { target: { value: title } });
  fireEvent.keyDown(input, { key: "Enter" });
  return screen.findByRole("dialog", { name: `${title}のクイック入力` });
}

/** The person step's list of the people chosen so far — the
 *  roster checklist beside it carries the same names. */
function chosenPeople(dialog: HTMLElement): HTMLElement {
  return within(dialog).getByRole("list", { name: "選んだ担当者" });
}

describe("quick-entry popover (Issue #36)", () => {
  it("saves each step as it is confirmed, and closing midway keeps what was saved", async () => {
    const { calls, state } = await renderApp();
    const dialog = await createEventWithPopover("運動会");

    // The person step: Ctrl+Enter adds the person and stays.
    const personInput = within(dialog).getByLabelText("担当者");
    fireEvent.change(personInput, { target: { value: "田中" } });
    fireEvent.keyDown(personInput, { key: "Enter", ctrlKey: true });
    expect(within(chosenPeople(dialog)).getByText("田中一郎")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("担当者")).toBeInTheDocument();
    expect(calls.updateEvent).toHaveLength(0);

    // A plain Enter confirms the step: the assignees save at
    // once, and the popover moves to the location step.
    fireEvent.keyDown(personInput, { key: "Enter" });
    await waitFor(() => expect(calls.updateEvent).toHaveLength(1));
    expect(calls.updateEvent[0]?.event["assignees"]).toEqual([
      { kind: "staff", staffId: "staff-1", role: "担当者" },
    ]);
    const locationInput = await within(dialog).findByLabelText("場所");

    // The location step: Enter on the highlighted suggestion
    // chooses the registered place and saves it.
    fireEvent.change(locationInput, { target: { value: "体育" } });
    fireEvent.keyDown(locationInput, { key: "Enter" });
    await waitFor(() => expect(calls.updateEvent).toHaveLength(2));
    expect(calls.updateEvent[1]?.event).toMatchObject({
      locationId: "loc-gym",
      locationText: null,
    });
    await within(dialog).findByRole("button", { name: "時刻指定" });

    // Closing midway (Esc) keeps everything confirmed so far.
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const saved = state.events.find((e) => e["title"] === "運動会");
    expect(saved?.["assignees"]).toEqual([{ kind: "staff", staffId: "staff-1", role: "担当者" }]);
    expect(saved?.["locationId"]).toBe("loc-gym");
    expect(within(cell(DATE, 0)).getByText("運動会")).toBeInTheDocument();
  });

  it("Ctrl+Enter adds people one after another on the person step", async () => {
    const { calls } = await renderApp();
    const dialog = await createEventWithPopover("避難訓練");
    const personInput = within(dialog).getByLabelText("担当者");

    fireEvent.change(personInput, { target: { value: "佐藤" } });
    fireEvent.keyDown(personInput, { key: "Enter", ctrlKey: true });
    fireEvent.change(personInput, { target: { value: "田中" } });
    fireEvent.keyDown(personInput, { key: "Enter", ctrlKey: true });

    // Both names are held on the step, and nothing has saved yet.
    expect(within(chosenPeople(dialog)).getByText("佐藤花")).toBeInTheDocument();
    expect(within(chosenPeople(dialog)).getByText("田中一郎")).toBeInTheDocument();
    expect(calls.updateEvent).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole("button", { name: "次へ" }));
    await waitFor(() => expect(calls.updateEvent).toHaveLength(1));
    expect(calls.updateEvent[0]?.event["assignees"]).toEqual([
      { kind: "staff", staffId: "staff-2", role: "担当者" },
      { kind: "staff", staffId: "staff-1", role: "担当者" },
    ]);
  });

  it("a leave has no location step, and its subdivision step saves the classification", async () => {
    const { calls } = await renderApp();
    const leaveCell = cell(DATE, 2);
    fireEvent.click(leaveCell);
    const input = within(leaveCell).getByLabelText(/休暇の入力/);
    fireEvent.change(input, { target: { value: "佐藤花" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createAbsence).toHaveLength(1));

    const dialog = await screen.findByRole("dialog", { name: "佐藤花のクイック入力" });
    // The leave's steps are the holder, the classification and
    // the time band — no location step anywhere (6.5).
    expect(within(dialog).getByRole("button", { name: /取得者/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /休暇分類/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /時間帯/ })).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /場所/ })).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText("場所")).not.toBeInTheDocument();

    // Jumping to the classification step by its heading and
    // choosing 年休 saves it at once and moves on.
    fireEvent.click(within(dialog).getByRole("button", { name: /休暇分類/ }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "年休" }));
    await waitFor(() =>
      expect(calls.updateAbsence.some((c) => c.absence["subdivisionKey"] === "annual")).toBe(true),
    );
    expect(within(dialog).getByRole("button", { name: /時間帯/ })).toHaveAttribute(
      "aria-current",
      "step",
    );

    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // The cell line shows the school's word for the classification,
    // and a whole day off frames the holder's name (Issue #345).
    const line = within(cell(DATE, 2)).getByRole("button", { name: "佐藤花 年休1日" });
    expect(line.querySelector(".name-mark")).toHaveTextContent(/^佐藤花$/);
  });

  it("a leave's time step offers the slots form, and saves 1h＋年休②③ (Issue #202)", async () => {
    const { calls } = await renderApp();
    const leaveCell = cell(DATE, 2);
    fireEvent.click(leaveCell);
    const input = within(leaveCell).getByLabelText(/休暇の入力/);
    fireEvent.change(input, { target: { value: "佐藤花" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createAbsence).toHaveLength(1));

    const dialog = await screen.findByRole("dialog", { name: "佐藤花のクイック入力" });
    fireEvent.click(within(dialog).getByRole("button", { name: /休暇分類/ }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "年休" }));
    await waitFor(() =>
      expect(calls.updateAbsence.some((c) => c.absence["subdivisionKey"] === "annual")).toBe(true),
    );

    // The time step of a leave: 終日・区分・時刻指定 — the
    // half-day forms are not offered for a leave's input.
    expect(within(dialog).getByRole("button", { name: "区分" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "午前" })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "午後" })).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "区分" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /②/ }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /③/ }));
    fireEvent.change(within(dialog).getByLabelText("前に足すの時間数"), {
      target: { value: "1" },
    });
    // The composed line stands in the step as it will in the table.
    expect(within(dialog).getByText("1h＋年休②③")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "確定" }));
    await waitFor(() =>
      expect(
        calls.updateAbsence.some(
          (c) => (c.absence["time"] as Record<string, unknown>)?.["kind"] === "leave_slots",
        ),
      ).toBe(true),
    );
    const saved = calls.updateAbsence.find(
      (c) => (c.absence["time"] as Record<string, unknown>)?.["kind"] === "leave_slots",
    );
    expect(saved?.absence["time"]).toEqual({
      kind: "leave_slots",
      slotIds: ["slot-2", "slot-3"],
      hoursBefore: 1,
      hoursAfter: null,
      startsBefore: null,
      startsAfter: null,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // Issue #290: the band leads the line, in its own time spans.
    expect(
      within(cell(DATE, 2)).getByRole("button", { name: "12:25〜16:40 佐藤花 1h＋年休②③" }),
    ).toBeInTheDocument();
  });

  it("a leave's slots form refuses added hours that do not end by the first slot (Issue #202)", async () => {
    const { calls } = await renderApp();
    const leaveCell = cell(DATE, 2);
    fireEvent.click(leaveCell);
    const input = within(leaveCell).getByLabelText(/休暇の入力/);
    fireEvent.change(input, { target: { value: "佐藤花" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createAbsence).toHaveLength(1));

    const dialog = await screen.findByRole("dialog", { name: "佐藤花のクイック入力" });
    fireEvent.click(within(dialog).getByRole("button", { name: /休暇分類/ }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "年休" }));
    await waitFor(() =>
      expect(calls.updateAbsence.some((c) => c.absence["subdivisionKey"] === "annual")).toBe(true),
    );

    fireEvent.click(within(dialog).getByRole("button", { name: "区分" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /②/ }));
    fireEvent.change(within(dialog).getByLabelText("前に足すの時間数"), {
      target: { value: "1" },
    });
    // ② stands 13:25–16:00; an hour recorded from 13:00 ends
    // at 14:00, past ②'s start, so it does not stand before
    // the slot. The problem stands under the choices before
    // any save is attempted.
    fireEvent.change(within(dialog).getByLabelText("前に足すの開始時刻"), {
      target: { value: "13:00" },
    });
    expect(
      await within(dialog).findByText(
        "前に足す時間は、最初の区分が始まるまでに収まるようにしてください",
      ),
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "確定" }));
    // The refusal is announced (the editor's own problem line
    // and the popover's notice both carry it).
    const alerts = await within(dialog).findAllByRole("alert");
    expect(
      alerts.some((a) =>
        a.textContent?.includes("前に足す時間は、最初の区分が始まるまでに収まるようにしてください"),
      ),
    ).toBe(true);
    expect(
      calls.updateAbsence.some(
        (c) => (c.absence["time"] as Record<string, unknown>)?.["kind"] === "leave_slots",
      ),
    ).toBe(false);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("a business trip asks for its purpose and location after the person (Issue #177)", async () => {
    const { calls, state } = await renderApp();
    const movementCell = cell(DATE, 1);
    fireEvent.click(movementCell);
    const input = within(movementCell).getByLabelText(/職員動静の入力/);
    fireEvent.change(input, { target: { value: "田中一郎" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createAbsence).toHaveLength(1));

    const dialog = await screen.findByRole("dialog", { name: "田中一郎のクイック入力" });
    // The trip's steps: the person, the purpose, the location,
    // the time band — in that order.
    const heads = within(dialog)
      .getAllByRole("button")
      .map((b) => b.textContent ?? "")
      .filter((t) => ["出張者", "用務", "場所", "時間帯"].some((label) => t.includes(label)));
    expect(
      heads.map((t) => ["出張者", "用務", "場所", "時間帯"].find((l) => t.includes(l))),
    ).toEqual(["出張者", "用務", "場所", "時間帯"]);

    // The purpose step: typing the 用務 and pressing Enter saves
    // it and moves to the location step. The popover opens on it,
    // the person being settled already (Issue #335).
    const purposeInput = await within(dialog).findByLabelText("用務");
    fireEvent.change(purposeInput, { target: { value: "県教委 研修会" } });
    fireEvent.keyDown(purposeInput, { key: "Enter" });
    await waitFor(() =>
      expect(calls.updateAbsence.some((c) => c.absence["purpose"] === "県教委 研修会")).toBe(true),
    );

    // The location step: a free text (the absence's place is its
    // own field, not the locations master), saved the same way.
    const locationInput = await within(dialog).findByLabelText("場所");
    fireEvent.change(locationInput, { target: { value: "県庁" } });
    fireEvent.keyDown(locationInput, { key: "Enter" });
    await waitFor(() =>
      expect(calls.updateAbsence.some((c) => c.absence["location"] === "県庁")).toBe(true),
    );
    expect(within(dialog).getByRole("button", { name: /時間帯/ })).toHaveAttribute(
      "aria-current",
      "step",
    );

    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const saved = state.absences.find((a) => a["purpose"] === "県教委 研修会");
    expect(saved?.["location"]).toBe("県庁");
    // The cell line: name, purpose, and the place in brackets. The
    // name is drawn in an element of its own (Issue #334).
    const name = within(cell(DATE, 1)).getByText("田中一郎", { selector: ".name-mark" });
    expect(name.parentElement?.textContent).toBe("田中一郎 県教委 研修会（県庁）");
  });

  it("a bound item step saves its value through setEventValues", async () => {
    const { calls, state } = await renderApp();
    // Deadlines are entered from their own column (Issue #174:
    // the event column takes events only).
    const deadlineCell = cell(DATE, 3);
    fireEvent.click(deadlineCell);
    const input = within(deadlineCell).getByLabelText(/〆切の入力/);
    fireEvent.change(input, { target: { value: "作品票提出" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const dialog = await screen.findByRole("dialog", { name: "作品票提出のクイック入力" });

    // The person step has nothing to save; 次へ moves past it.
    fireEvent.click(within(dialog).getByRole("button", { name: "次へ" }));
    const itemInput = await within(dialog).findByLabelText("提出物メモ");
    await waitFor(() => expect(itemInput).not.toBeDisabled());
    fireEvent.change(itemInput, { target: { value: "A4両面" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "次へ" }));

    await waitFor(() => expect(calls.setEventValues).toHaveLength(1));
    expect(calls.setEventValues[0]?.values).toEqual([
      { itemDefinitionId: "item-note", target: null, value: "A4両面" },
    ]);
    const created = state.events.find((e) => e["title"] === "作品票提出");
    expect(state.eventValues.get(created?.["id"] as string)?.[0]?.valueText).toBe("A4両面");
  });

  it("a school set to the modal opens the detail modal, not the popover", async () => {
    const { calls } = await renderApp("modal");
    const eventsCell = cell(DATE, 0);
    fireEvent.click(eventsCell);
    const input = within(eventsCell).getByLabelText(/行事の入力/);
    fireEvent.change(input, { target: { value: "運動会" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createEvent).toHaveLength(1));
    // No popover (Issue #36); the detail modal opens instead
    // (Issue #37, DESIGN schedule 6.5).
    expect(screen.queryByRole("dialog", { name: /クイック入力/ })).not.toBeInTheDocument();
    expect(await screen.findByRole("dialog", { name: "行事の詳細" })).toBeInTheDocument();
  });

  it("a provisional trip name opens the popover without the person step (Issue #200)", async () => {
    const { calls } = await renderApp();
    const movementCell = cell(DATE, 1);
    fireEvent.click(movementCell);
    const input = within(movementCell).getByLabelText(/職員動静の入力/);
    fireEvent.change(input, { target: { value: "山田太郎" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createEvent).toHaveLength(1));
    expect(calls.createEvent[0]?.event).toMatchObject({
      kind: "other",
      kindLabel: "出張",
      purpose: null,
      assignees: [{ kind: "free_text", name: "山田太郎", role: "出張者" }],
    });

    const dialog = await screen.findByRole("dialog", { name: "山田太郎（出張）のクイック入力" });
    // The steps are the trip template's without the person: the
    // purpose, the location, the time band.
    expect(within(dialog).getByRole("button", { name: /用務/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /場所/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /時間帯/ })).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /出張者/ })).not.toBeInTheDocument();

    // The purpose step saves into the event's own purpose field.
    const purposeInput = await within(dialog).findByLabelText("用務");
    fireEvent.change(purposeInput, { target: { value: "県教委研修" } });
    fireEvent.keyDown(purposeInput, { key: "Enter" });
    await waitFor(() =>
      expect(calls.updateEvent.some((c) => c.event["purpose"] === "県教委研修")).toBe(true),
    );

    // The location step: a free text lands in locationText.
    const locationInput = await within(dialog).findByLabelText("場所");
    fireEvent.change(locationInput, { target: { value: "県庁" } });
    fireEvent.keyDown(locationInput, { key: "Enter" });
    await waitFor(() =>
      expect(calls.updateEvent.some((c) => c.event["locationText"] === "県庁")).toBe(true),
    );
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: /時間帯/ })).toHaveAttribute(
        "aria-current",
        "step",
      ),
    );

    // The time step can simply be confirmed away (it is
    // skippable, like the place): the popover closes.
    fireEvent.click(within(dialog).getByRole("button", { name: "確定" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // The cell line: name, purpose, and the place in brackets.
    expect(
      await within(cell(DATE, 1)).findByText("山田太郎 県教委研修（県庁）"),
    ).toBeInTheDocument();
  });

  it("a provisional trip name closed without a purpose shows the name alone (Issue #200)", async () => {
    const { calls } = await renderApp();
    const movementCell = cell(DATE, 1);
    fireEvent.click(movementCell);
    const input = within(movementCell).getByLabelText(/職員動静の入力/);
    // A role name behaves the same as any unmatched name.
    fireEvent.change(input, { target: { value: "生徒指導" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createEvent).toHaveLength(1));
    const dialog = await screen.findByRole("dialog", { name: "生徒指導（出張）のクイック入力" });
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(within(cell(DATE, 1)).getByText("生徒指導")).toBeInTheDocument());
  });

  it("a provisional leave name opens no popover (Issue #200)", async () => {
    const { calls } = await renderApp();
    const leaveCell = cell(DATE, 2);
    fireEvent.click(leaveCell);
    const input = within(leaveCell).getByLabelText(/休暇の入力/);
    fireEvent.change(input, { target: { value: "山田太郎" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createEvent).toHaveLength(1));
    expect(calls.createEvent[0]?.event).toMatchObject({ kindLabel: "休暇" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(within(cell(DATE, 2)).getByText("山田太郎")).toBeInTheDocument());
  });

  it("a modal school opens the detail modal for a provisional trip name (Issue #200)", async () => {
    const { calls } = await renderApp("modal");
    const movementCell = cell(DATE, 1);
    fireEvent.click(movementCell);
    const input = within(movementCell).getByLabelText(/職員動静の入力/);
    fireEvent.change(input, { target: { value: "山田太郎" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createEvent).toHaveLength(1));
    expect(screen.queryByRole("dialog", { name: /クイック入力/ })).not.toBeInTheDocument();
    const dialog = await screen.findByRole("dialog", { name: "出張の詳細" });
    expect(within(dialog).getByLabelText("出張者の名前")).toHaveValue("山田太郎");
    // The provisional form carries the purpose and place fields.
    fireEvent.change(within(dialog).getByLabelText("件名"), {
      target: { value: "県教委研修" },
    });
    fireEvent.change(within(dialog).getByLabelText("場所"), { target: { value: "県庁" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() =>
      expect(
        calls.updateEvent.some(
          (c) => c.event["purpose"] === "県教委研修" && c.event["locationText"] === "県庁",
        ),
      ).toBe(true),
    );
  });

  /** Jumps to the time step by its heading and chooses 時刻指定;
   *  returns the start time's direct-entry field. */
  async function openClockStep(dialog: HTMLElement) {
    fireEvent.click(within(dialog).getByRole("button", { name: "3. 時間" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "時刻指定" }));
    return within(dialog).findByLabelText("開始（直接入力）");
  }

  const clockSave = (calls: ReturnType<typeof makeFakeApi>["calls"]) =>
    calls.updateEvent.find(
      (c) => (c.event["time"] as { kind?: string } | undefined)?.kind === "clock",
    );

  it("a directly typed start time saves on a single Enter", async () => {
    const { calls } = await renderApp();
    const dialog = await createEventWithPopover("運動会");
    const startInput = await openClockStep(dialog);
    fireEvent.change(startInput, { target: { value: "09:30" } });
    fireEvent.keyDown(startInput, { key: "Enter" });
    // One Enter is enough: the confirm saves the value the
    // keystroke itself committed, not the state queued behind it.
    await waitFor(() => expect(clockSave(calls)).toBeDefined());
    expect(clockSave(calls)?.event["time"]).toEqual({
      kind: "clock",
      startsAt: "09:30",
      endsAt: null,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // The table's re-read is a step of its own after the dialog
    // closes: wait for the entry to stand in the cell with its
    // new time instead of reading the cell at that moment
    // (Issue #137 — read at once, this flaked under load).
    // The entry's time and title are their own boxes (cellText.tsx),
    // so the whole line is the text of the entry itself. A
    // start-only time reads with the wave dash (Issue #191).
    expect(
      await within(cell(DATE, 0)).findByText(
        (_, el) =>
          el?.classList.contains("entry-text") === true && el.textContent === "09:30〜 運動会",
      ),
    ).toBeInTheDocument();
  });

  it("a directly typed end time saves on a single Enter", async () => {
    const { calls } = await renderApp();
    const dialog = await createEventWithPopover("運動会");
    const startInput = await openClockStep(dialog);
    fireEvent.change(startInput, { target: { value: "09:30" } });
    fireEvent.blur(startInput);
    const endInput = within(dialog).getByLabelText("終了（直接入力）");
    fireEvent.change(endInput, { target: { value: "11:00" } });
    fireEvent.keyDown(endInput, { key: "Enter" });
    await waitFor(() => expect(clockSave(calls)).toBeDefined());
    expect(clockSave(calls)?.event["time"]).toEqual({
      kind: "clock",
      startsAt: "09:30",
      endsAt: "11:00",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("the time step holds the focus: arrows switch the kind and Enter confirms", async () => {
    const { calls } = await renderApp();
    const dialog = await createEventWithPopover("運動会");
    // From the person step an empty Enter moves on; from the
    // location step Enter takes the highlighted place, saves it,
    // and lands on the time step.
    fireEvent.keyDown(within(dialog).getByLabelText("担当者"), { key: "Enter" });
    const locationInput = await within(dialog).findByLabelText("場所");
    fireEvent.keyDown(locationInput, { key: "Enter" });
    await waitFor(() => expect(calls.updateEvent).toHaveLength(1));
    expect(calls.updateEvent[0]?.event).toMatchObject({ locationId: "loc-gym" });

    // The selected kind's chip holds the focus (6.5), so the
    // keyboard is never stranded on this step.
    const allDayChip = await within(dialog).findByRole("button", { name: "終日" });
    await waitFor(() => expect(document.activeElement).toBe(allDayChip));

    // The arrows move the selection — and the focus — across
    // the kinds; the pickers open under 時刻指定 without the
    // focus leaving the chips.
    fireEvent.keyDown(allDayChip, { key: "ArrowRight" });
    const clockChip = within(dialog).getByRole("button", { name: "時刻指定" });
    expect(clockChip).toHaveAttribute("aria-pressed", "true");
    expect(document.activeElement).toBe(clockChip);
    expect(within(dialog).getByLabelText("開始（直接入力）")).toBeInTheDocument();
    fireEvent.keyDown(clockChip, { key: "ArrowLeft" });
    expect(allDayChip).toHaveAttribute("aria-pressed", "true");
    expect(document.activeElement).toBe(allDayChip);

    // Enter on the chip confirms the step; the time step is the
    // last one, so the popover closes, with nothing more saved.
    fireEvent.keyDown(allDayChip, { key: "Enter" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.updateEvent).toHaveLength(1);
  });

  it("Esc closes the popover even when the keydown never reaches it", async () => {
    await renderApp();
    const dialog = await createEventWithPopover("運動会");
    expect(dialog).toBeInTheDocument();
    // The keydown is dispatched outside the popover (focus lost
    // to the page): Esc is heard at the document level too.
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("an end time earlier than the start is stopped on screen", async () => {
    const { calls } = await renderApp();
    const dialog = await createEventWithPopover("運動会");
    const startInput = await openClockStep(dialog);
    fireEvent.change(startInput, { target: { value: "10:00" } });
    fireEvent.blur(startInput);
    const endInput = within(dialog).getByLabelText("終了（直接入力）");
    fireEvent.change(endInput, { target: { value: "09:00" } });
    fireEvent.blur(endInput);
    fireEvent.click(within(dialog).getByRole("button", { name: "確定" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "終了は開始より後の時刻にしてください",
    );
    expect(clockSave(calls)).toBeUndefined();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("the time step's floating dial picks without closing the popover (Issue #333)", async () => {
    await renderApp();
    const dialog = await createEventWithPopover("運動会");
    await openClockStep(dialog);
    const dialButton = within(dialog).getByRole("button", { name: "開始を時計盤で選ぶ" });
    fireEvent.click(dialButton);
    // The dial floats at the page root, outside the popover's box.
    const overlay = document.querySelector(".clock-picker-overlay") as HTMLElement;
    expect(overlay).toBeInTheDocument();
    expect(dialog.contains(overlay)).toBe(false);
    // A press on the dial is no press outside the popover.
    const hour = within(overlay).getByRole("button", { name: "9時" });
    fireEvent.pointerDown(hour, { button: 0 });
    fireEvent.click(hour);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("開始（直接入力）")).toHaveValue("09:00");
    // Esc on the dial closes the dial alone: the popover stays,
    // and the focus is back on the 時計盤 button.
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    expect(document.querySelector(".clock-picker-overlay")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(document.activeElement).toBe(dialButton);
  });
});

describe("the person step (Issue #335)", () => {
  const templateOf = (bootstrap: BootstrapData, key: string) =>
    bootstrap.kindTemplates.find((t) => t.key === key)!;

  const tripTarget = (bootstrap: BootstrapData, staffId: string | null): QuickPopoverTarget => ({
    subjectKind: "absence",
    template: templateOf(bootstrap, "business_trip"),
    record: {
      id: "absence-1",
      revision: 1,
      staffId,
      fromDate: DATE,
      toDate: DATE,
      time: { kind: "all_day" },
      kind: "business_trip",
      certainty: "confirmed",
    },
  });

  const eventTarget = (bootstrap: BootstrapData, assignees: unknown[]): QuickPopoverTarget => ({
    subjectKind: "event",
    template: templateOf(bootstrap, "event"),
    record: {
      id: "event-1",
      revision: 1,
      title: "運動会",
      kind: "event",
      startsOn: DATE,
      endsOn: DATE,
      time: { kind: "all_day" },
      assignees,
    },
  });

  function renderPopover(makeTarget: (bootstrap: BootstrapData) => QuickPopoverTarget) {
    const bootstrap = makeBootstrap();
    const fake = makeFakeApi(bootstrap);
    render(
      <QuickPopover
        target={makeTarget(bootstrap)}
        bootstrap={bootstrap}
        api={fake.api}
        onSaved={() => {}}
        onUnauthorizedError={() => {}}
        onClose={() => {}}
      />,
    );
    return { ...fake, dialog: screen.getByRole("dialog") };
  }

  const box = (dialog: HTMLElement, name: string) => within(dialog).getByRole("checkbox", { name });
  const head = (dialog: HTMLElement, name: string) => within(dialog).getByRole("button", { name });

  it("a trip made from a roster name opens on the step after the person", async () => {
    const { calls } = await renderApp();
    const movementCell = cell(DATE, 1);
    fireEvent.click(movementCell);
    const input = within(movementCell).getByLabelText(/職員動静の入力/);
    fireEvent.change(input, { target: { value: "田中一郎" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const dialog = await screen.findByRole("dialog", { name: "田中一郎のクイック入力" });

    expect(head(dialog, "2. 用務")).toHaveAttribute("aria-current", "step");
    expect(within(dialog).getByLabelText("用務")).toHaveFocus();

    // The person step still stands, and shows the current holder.
    fireEvent.click(head(dialog, "1. 出張者"));
    await waitFor(() => expect(head(dialog, "1. 出張者")).toHaveAttribute("aria-current", "step"));
    expect(within(dialog).getByText("現在：田中一郎")).toBeInTheDocument();
    expect(box(dialog, "田中一郎")).toBeChecked();
    expect(calls.updateAbsence).toHaveLength(0);
  });

  it("an entry with no person yet opens on the person step", () => {
    const { dialog } = renderPopover((b) => tripTarget(b, null));
    expect(head(dialog, "1. 出張者")).toHaveAttribute("aria-current", "step");
    cleanup();
    const event = renderPopover((b) => eventTarget(b, []));
    expect(head(event.dialog, "1. 担当者")).toHaveAttribute("aria-current", "step");
  });

  it("an event with an assignee opens on the step after the person", () => {
    const { dialog } = renderPopover((b) =>
      eventTarget(b, [{ kind: "free_text", name: "外部講師", role: "担当者" }]),
    );
    expect(head(dialog, "2. 場所")).toHaveAttribute("aria-current", "step");
    expect(head(dialog, "1. 担当者")).toBeInTheDocument();
  });

  it("only a leading person step with a step after it is passed over", () => {
    const bootstrap = makeBootstrap();
    const startOf = (target: QuickPopoverTarget) =>
      initialStepIndex(target, popoverSteps(target, bootstrap));
    const withSteps = (steps: QuickPopoverTarget["template"]["steps"]): QuickPopoverTarget => {
      const target = tripTarget(bootstrap, "staff-1");
      return { ...target, template: { ...target.template, steps } };
    };
    expect(startOf(withSteps([{ kind: "person" }, { kind: "time" }]))).toBe(1);
    expect(startOf(withSteps([{ kind: "person" }]))).toBe(0);
    expect(startOf(withSteps([{ kind: "time" }, { kind: "person" }]))).toBe(0);
    expect(startOf(tripTarget(bootstrap, ""))).toBe(0);
    // A provisional trip has an assignee but no person step (Issue #200).
    expect(
      startOf({
        ...eventTarget(bootstrap, [{ kind: "free_text", name: "山田太郎", role: "出張者" }]),
        template: templateOf(bootstrap, "business_trip"),
      }),
    ).toBe(0);
  });

  it("an event's checklist adds and removes people, saved by the confirm", async () => {
    const { calls, dialog } = renderPopover((b) => eventTarget(b, []));
    fireEvent.click(box(dialog, "田中一郎"));
    fireEvent.click(box(dialog, "佐藤花"));
    expect(box(dialog, "田中一郎")).toBeChecked();
    expect(box(dialog, "佐藤花")).toBeChecked();
    expect(within(chosenPeople(dialog)).getAllByRole("listitem")).toHaveLength(2);
    expect(calls.updateEvent).toHaveLength(0);

    fireEvent.click(head(dialog, "次へ"));
    await waitFor(() => expect(calls.updateEvent).toHaveLength(1));
    expect(calls.updateEvent[0]?.event["assignees"]).toEqual([
      { kind: "staff", staffId: "staff-1", role: "担当者" },
      { kind: "staff", staffId: "staff-2", role: "担当者" },
    ]);

    // Back on the step, clearing a box takes the person out; the
    // heading's jump saves the step as it leaves.
    await within(dialog).findByLabelText("場所");
    fireEvent.click(head(dialog, "1. 担当者"));
    fireEvent.click(await within(dialog).findByRole("checkbox", { name: "田中一郎" }));
    expect(box(dialog, "田中一郎")).not.toBeChecked();
    fireEvent.click(head(dialog, "3. 時間"));
    await waitFor(() => expect(calls.updateEvent).toHaveLength(2));
    expect(calls.updateEvent[1]?.event["assignees"]).toEqual([
      { kind: "staff", staffId: "staff-2", role: "担当者" },
    ]);
  });

  it("the checklist leaves an event's free-text people alone", async () => {
    const guest = { kind: "free_text", name: "外部講師", role: "担当者" };
    const { calls, dialog } = renderPopover((b) => eventTarget(b, [guest]));
    fireEvent.click(head(dialog, "1. 担当者"));
    fireEvent.click(await within(dialog).findByRole("checkbox", { name: "佐藤花" }));
    expect(within(dialog).queryByRole("checkbox", { name: "外部講師" })).not.toBeInTheDocument();
    expect(within(chosenPeople(dialog)).getByText("外部講師")).toBeInTheDocument();
    // Enter on the checklist confirms the step, like the field's.
    fireEvent.keyDown(box(dialog, "佐藤花"), { key: "Enter" });
    await waitFor(() => expect(calls.updateEvent).toHaveLength(1));
    expect(calls.updateEvent[0]?.event["assignees"]).toEqual([
      guest,
      { kind: "staff", staffId: "staff-2", role: "担当者" },
    ]);
  });

  it("an absence's checklist holds one person and switches between them", async () => {
    const { calls, dialog } = renderPopover((b) => tripTarget(b, null));
    fireEvent.click(box(dialog, "田中一郎"));
    expect(within(dialog).getByText("現在：田中一郎")).toBeInTheDocument();
    fireEvent.click(box(dialog, "佐藤花"));
    expect(box(dialog, "佐藤花")).toBeChecked();
    expect(box(dialog, "田中一郎")).not.toBeChecked();
    // The holder's own box does not go back to undecided.
    fireEvent.click(box(dialog, "佐藤花"));
    expect(box(dialog, "佐藤花")).toBeChecked();
    expect(calls.updateAbsence).toHaveLength(0);

    fireEvent.click(head(dialog, "次へ"));
    await waitFor(() => expect(calls.updateAbsence).toHaveLength(1));
    expect(calls.updateAbsence[0]?.absence["staffId"]).toBe("staff-2");
  });

  it("the typed text narrows the checklist, and a check clears it", () => {
    const { dialog } = renderPopover((b) => eventTarget(b, []));
    expect(within(dialog).getAllByRole("checkbox")).toHaveLength(2);
    const input = within(dialog).getByLabelText("担当者");
    fireEvent.change(input, { target: { value: "佐藤" } });
    expect(within(dialog).getAllByRole("checkbox")).toHaveLength(1);
    fireEvent.click(box(dialog, "佐藤花"));
    // Left in the field, the text would be added as a free-text
    // name by the next Enter.
    expect(input).toHaveValue("");
    expect(within(dialog).getAllByRole("checkbox")).toHaveLength(2);
    expect(box(dialog, "佐藤花")).toBeChecked();
  });
});

describe("clock picker (Issue #36)", () => {
  it("the dial picks the hour, then the minute in 5-minute steps", () => {
    const seen: string[] = [];
    function Harness() {
      const [value, setValue] = useState("");
      return (
        <ClockPicker
          label="開始"
          value={value}
          onChange={(v) => {
            seen.push(v);
            setValue(v);
          }}
        />
      );
    }
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "開始を時計盤で選ぶ" }));
    fireEvent.click(screen.getByRole("button", { name: "9時" }));
    expect(seen).toEqual(["09:00"]);
    fireEvent.click(screen.getByRole("button", { name: "30分" }));
    expect(seen).toEqual(["09:00", "09:30"]);
  });

  it("the hour dial is a 24-hour double ring with no AM/PM buttons (Issue #192)", () => {
    const seen: string[] = [];
    function Harness() {
      const [value, setValue] = useState("");
      return (
        <ClockPicker
          label="開始"
          value={value}
          onChange={(v) => {
            seen.push(v);
            setValue(v);
          }}
        />
      );
    }
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "開始を時計盤で選ぶ" }));
    // The outer ring is 0–11 and the inner ring 12–23, every
    // hour a button of its own; AM/PM buttons are gone.
    for (const h of [0, 5, 11, 12, 15, 23]) {
      expect(screen.getByRole("button", { name: `${h}時` })).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: "午前" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "午後" })).not.toBeInTheDocument();
    // One press on the inner ring picks an afternoon hour and
    // moves on to the minutes.
    fireEvent.click(screen.getByRole("button", { name: "15時" }));
    expect(seen).toEqual(["15:00"]);
    fireEvent.click(screen.getByRole("button", { name: "45分" }));
    expect(seen).toEqual(["15:00", "15:45"]);
  });

  it("the text field commits an HH:MM entry", () => {
    const onChange = vi.fn();
    render(<ClockPicker label="開始" value="" onChange={onChange} />);
    const input = screen.getByLabelText("開始（直接入力）");
    fireEvent.change(input, { target: { value: "13:05" } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith("13:05");
  });

  it("the text field's Enter hands the committed value to onEnter", () => {
    const onChange = vi.fn();
    const onEnter = vi.fn();
    render(<ClockPicker label="開始" value="" onChange={onChange} onEnter={onEnter} />);
    const input = screen.getByLabelText("開始（直接入力）");
    fireEvent.change(input, { target: { value: "09:30" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenLastCalledWith("09:30");
    expect(onEnter).toHaveBeenCalledTimes(1);
    expect(onEnter).toHaveBeenCalledWith("09:30");
  });
});

describe("clock picker floats its dial (Issue #333)", () => {
  function Harness({ onOuterKey }: { onOuterKey?: () => void }) {
    const [value, setValue] = useState("");
    return (
      <div onKeyDown={onOuterKey}>
        <ClockPicker label="開始" value={value} onChange={setValue} />
        <button type="button">外のボタン</button>
      </div>
    );
  }
  const dialButton = () => screen.getByRole("button", { name: "開始を時計盤で選ぶ" });
  const overlay = () => document.querySelector(".clock-picker-overlay") as HTMLElement | null;

  it("opens the dial in an overlay outside the picker, not under its field", () => {
    render(<Harness />);
    fireEvent.click(dialButton());
    const box = overlay();
    expect(box).toBeInTheDocument();
    expect(box?.parentElement).toBe(document.body);
    expect(box?.querySelector(".clock-dial-box")).not.toBeNull();
    const picker = document.querySelector(".clock-picker") as HTMLElement;
    expect(picker.querySelector(".clock-dial-box")).toBeNull();
    expect(dialButton()).toHaveAttribute("aria-expanded", "true");
    // A second press on the button closes it again.
    fireEvent.click(dialButton());
    expect(overlay()).not.toBeInTheDocument();
    expect(dialButton()).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps the dial on screen at the edges: clamped left and opened above", () => {
    render(<Harness />);
    const rect = { left: 2000, right: 2060, top: 700, bottom: 724, width: 60, height: 24 };
    vi.spyOn(dialButton(), "getBoundingClientRect").mockReturnValue({
      ...rect,
      x: rect.left,
      y: rect.top,
      toJSON: () => rect,
    } as DOMRect);
    fireEvent.click(dialButton());
    const box = overlay() as HTMLElement;
    expect(box.style.left).toBe(`${window.innerWidth - 268 - 8}px`);
    // No room below the button: the dial opens above it.
    expect(box.style.top).toBe(`${Math.max(8, 700 - 348 - 6)}px`);
  });

  it("Esc on the dial closes the dial alone and hands focus to the button", () => {
    const outer = vi.fn();
    render(<Harness onOuterKey={outer} />);
    fireEvent.click(dialButton());
    // Picking the hour moves the focus onto the dial's face.
    fireEvent.click(within(overlay() as HTMLElement).getByRole("button", { name: "9時" }));
    expect(overlay()?.contains(document.activeElement)).toBe(true);
    const docKey = vi.fn();
    document.addEventListener("keydown", docKey);
    try {
      fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    } finally {
      document.removeEventListener("keydown", docKey);
    }
    expect(overlay()).not.toBeInTheDocument();
    expect(outer).not.toHaveBeenCalled();
    expect(docKey).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(dialButton());
    expect(screen.getByLabelText("開始（直接入力）")).toHaveValue("09:00");
  });

  it("the focus moving outside closes the dial and stays where it went (Issue #351)", () => {
    render(<Harness />);
    fireEvent.click(dialButton());
    // The picker's own field and the dial leave it open.
    act(() => screen.getByLabelText("開始（直接入力）").focus());
    expect(overlay()).toBeInTheDocument();
    act(() =>
      within(overlay() as HTMLElement)
        .getByRole("button", { name: "9時" })
        .focus(),
    );
    expect(overlay()).toBeInTheDocument();
    const outside = screen.getByRole("button", { name: "外のボタン" });
    act(() => outside.focus());
    expect(overlay()).not.toBeInTheDocument();
    expect(document.activeElement).toBe(outside);
  });

  it("a press outside closes the dial; a press on the dial or the picker does not", () => {
    render(<Harness />);
    fireEvent.click(dialButton());
    fireEvent.pointerDown(within(overlay() as HTMLElement).getByRole("button", { name: "9時" }), {
      button: 0,
    });
    expect(overlay()).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByLabelText("開始（直接入力）"), { button: 0 });
    expect(overlay()).toBeInTheDocument();
    // A secondary press (a context menu) leaves it open too.
    fireEvent.pointerDown(screen.getByRole("button", { name: "外のボタン" }), { button: 2 });
    expect(overlay()).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole("button", { name: "外のボタン" }), { button: 0 });
    expect(overlay()).not.toBeInTheDocument();
    expect(document.activeElement).toBe(dialButton());
  });

  it("the dial's close button and a scroll close it, the focus back on the button", () => {
    render(<Harness />);
    fireEvent.click(dialButton());
    fireEvent.click(within(overlay() as HTMLElement).getByRole("button", { name: "閉じる" }));
    expect(overlay()).not.toBeInTheDocument();
    expect(document.activeElement).toBe(dialButton());
    fireEvent.click(dialButton());
    fireEvent.scroll(window);
    expect(overlay()).not.toBeInTheDocument();
    expect(document.activeElement).toBe(dialButton());
  });

  it("Tab from the button steps into the dial and cycles inside it", () => {
    render(<Harness />);
    fireEvent.click(dialButton());
    dialButton().focus();
    fireEvent.keyDown(dialButton(), { key: "Tab" });
    const box = overlay() as HTMLElement;
    const buttons = Array.from(box.querySelectorAll("button"));
    expect(document.activeElement).toBe(buttons[0]);
    fireEvent.keyDown(buttons[0] as Element, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(buttons[buttons.length - 1]);
    fireEvent.keyDown(buttons[buttons.length - 1] as Element, { key: "Tab" });
    expect(document.activeElement).toBe(buttons[0]);
  });
});
