import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { datesInRange } from "@school-manage/calendar-types";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import { ApiError, ForbiddenError, type ScheduleApi } from "../src/api";
import type {
  BootstrapData,
  DailyValueData,
  EventValueData,
  RangeData,
  RangeDayData,
} from "../src/types";

afterEach(cleanup);

// Cell input tests (Issue #35): typing in a selected cell and
// pressing Enter saves one entry and the cell stays ready for the
// next; a leave entry's typed name becomes the holder through the
// staff roster; daily values follow their value type; a failed
// save keeps the typed text. The API is a fake with the same
// in-memory semantics as the development adapter: a write is what
// the next getRange shows.

const STAFF = [
  { id: "staff-1", name: "田中一郎" },
  { id: "staff-2", name: "佐藤花" },
];
const GRADES = [
  { id: "grade-1", name: "1年" },
  { id: "grade-2", name: "2年" },
];
const DATE = "2026-11-16"; // a Monday

function makeBootstrap(
  role: string,
  teacherId: string | null,
  withMovement = false,
  withRange = false,
  withRoles = false,
  withLeave = false,
  withDeadline = false,
): BootstrapData {
  const item = (
    id: string,
    key: string,
    name: string,
    valueType: string,
    sort: number,
    extra: Partial<BootstrapData["itemDefinitions"][number]> = {},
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
    ...extra,
  });
  const template = (
    key: string,
    name: string,
    subjectKind: "event" | "absence",
    personLabel: string,
    displaySource: "title" | "person" | "person_title",
    sort: number,
  ): BootstrapData["kindTemplates"][number] => ({
    id: `tpl-${key}`,
    key,
    name,
    subjectKind,
    kindCode: key,
    personLabel,
    displaySource,
    // The steps follow the real templates (devAdapter): a trip
    // asks for its purpose and place, a leave for its
    // classification. The detail modal's provisional form keys
    // its 件名・場所 fields off the purpose step (Issue #200).
    steps:
      key === "business_trip"
        ? [{ kind: "person" }, { kind: "purpose" }, { kind: "location" }, { kind: "time" }]
        : key === "leave"
          ? [{ kind: "person" }, { kind: "subdivision" }, { kind: "time" }]
          : [{ kind: "person" }, { kind: "time" }],
    itemDefinitionIds: [],
    sort,
  });
  return {
    school: { id: "school-1", name: "テスト学校" },
    user: { name: "山田先生" },
    schools: [{ schoolId: "school-1", name: "テスト学校", slug: "school-1" }],
    userId: "user-1",
    teacherId,
    role,
    permissions: role === "Viewer" ? ["view.read"] : ["view.read", "daily.write", "event.write"],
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
          {
            id: "col-events",
            viewDefinitionId: "view-month",
            sourceKind: "event_category",
            itemDefinitionId: null,
            dutyDefinitionId: null,
            targetGroupId: null,
            groupSameValues: true,
            lineBreakParts: false,
            widthHint: null,
            sort: 1,
          },
          {
            id: "col-lunch",
            viewDefinitionId: "view-month",
            sourceKind: "daily_item",
            itemDefinitionId: "item-lunch",
            dutyDefinitionId: null,
            targetGroupId: null,
            groupSameValues: true,
            lineBreakParts: false,
            widthHint: null,
            sort: 2,
          },
          {
            id: "col-dismissal",
            viewDefinitionId: "view-month",
            sourceKind: "daily_item",
            itemDefinitionId: "item-dismissal",
            dutyDefinitionId: null,
            targetGroupId: null,
            groupSameValues: true,
            lineBreakParts: false,
            widthHint: null,
            sort: 3,
          },
          ...(withMovement
            ? [
                {
                  id: "col-staff-movement",
                  viewDefinitionId: "view-month",
                  sourceKind: "daily_item" as const,
                  itemDefinitionId: "item-staff-movement",
                  dutyDefinitionId: null,
                  targetGroupId: null,
                  groupSameValues: true,
                  lineBreakParts: false,
                  widthHint: null,
                  sort: 4,
                },
              ]
            : []),
          ...(withRange
            ? [
                {
                  id: "col-range",
                  viewDefinitionId: "view-month",
                  sourceKind: "daily_item" as const,
                  itemDefinitionId: "item-range",
                  dutyDefinitionId: null,
                  targetGroupId: null,
                  groupSameValues: true,
                  lineBreakParts: false,
                  widthHint: null,
                  sort: 5,
                },
              ]
            : []),
          ...(withLeave
            ? [
                {
                  id: "col-leave",
                  viewDefinitionId: "view-month",
                  sourceKind: "daily_item" as const,
                  itemDefinitionId: "item-leave",
                  dutyDefinitionId: null,
                  targetGroupId: null,
                  groupSameValues: true,
                  lineBreakParts: false,
                  widthHint: null,
                  sort: 5,
                },
              ]
            : []),
          ...(withDeadline
            ? [
                {
                  id: "col-deadline",
                  viewDefinitionId: "view-month",
                  sourceKind: "daily_item" as const,
                  itemDefinitionId: "item-deadline",
                  dutyDefinitionId: null,
                  targetGroupId: null,
                  groupSameValues: true,
                  lineBreakParts: false,
                  widthHint: null,
                  sort: 6,
                },
              ]
            : []),
        ],
      },
    ],
    itemDefinitions: [
      item("item-lunch", "lunch", "給食", "symbol", 1, {
        options: [
          { id: "opt-lunch-yes", code: "yes", label: "○", sort: 1 },
          { id: "opt-lunch-no", code: "no", label: "×", sort: 2 },
        ],
      }),
      item("item-dismissal", "dismissal", "下校", "time", 2, {
        targetPlatformAxis: "grade",
      }),
      ...(withMovement
        ? [item("item-staff-movement", "staff_movement", "職員動静", "event_list", 3)]
        : []),
      ...(withRange ? [item("item-range", "range", "時間帯", "time_range", 4)] : []),
      ...(withLeave ? [item("item-leave", "leave", "休暇", "event_list", 5)] : []),
      ...(withDeadline ? [item("item-deadline", "deadline", "〆切", "event_list", 6)] : []),
    ],
    targetGroups: [],
    kindTemplates: [
      template("event", "行事", "event", "担当者", "title", 1),
      template("business_trip", "出張", "absence", "出張者", "person_title", 2),
      template("deadline", "〆切", "event", "担当者", "title", 3),
      template("leave", "休暇", "absence", "取得者", "person", 4),
    ],
    dutyDefinitions: [],
    // The quick-entry popover's raw materials (Issue #36): these
    // fixtures predate it — no places, no subdivisions, and the
    // default behaviour, the popover.
    locations: [],
    absenceSubdivisions: [],
    leaveSlots: [],
    inputOpener: "popover",
    masters: { staff: STAFF, grades: GRADES, dayPatterns: [] },
    // Roles (Issue #204): one post, held by 田中一郎 all year.
    ...(withRoles
      ? {
          roles: [
            {
              id: "role-1",
              name: "教務主任",
              shortName: "教務",
              sortOrder: 1,
              active: true,
              revision: 1,
            },
          ],
          roleAssignments: [
            {
              id: "ra-1",
              roleId: "role-1",
              staffId: "staff-1",
              fromDate: "2026-04-01",
              toDate: null,
              revision: 1,
            },
          ],
        }
      : {}),
  };
}

interface FakeState {
  events: Record<string, unknown>[];
  absences: Record<string, unknown>[];
  daily: Map<string, DailyValueData[]>;
  eventValues: Map<string, EventValueData[]>;
}

function dailyValue(partial: Partial<DailyValueData> & { date: string }): DailyValueData {
  return {
    id: `dv-${Math.random().toString(36).slice(2)}`,
    itemDefinitionId: "item-lunch",
    targetId: null,
    targetRef: null,
    slot: "all_day",
    valueText: null,
    valueTime: null,
    valueTimeEnd: null,
    valueNumber: null,
    valueBoolean: null,
    valueOptionId: null,
    valuePersonId: null,
    textColor: null,
    bold: false,
    ...partial,
  };
}

function makeFakeApi(
  bootstrap: BootstrapData,
  seedEvents: Record<string, unknown>[] = [],
  seedAbsences: Record<string, unknown>[] = [],
) {
  const state: FakeState = {
    events: [
      {
        id: "ev-existing",
        kind: "event",
        kindLabel: null,
        title: "職員会議",
        datePrecision: "day",
        startsOn: DATE,
        endsOn: DATE,
        time: null,
        locationId: null,
        locationText: null,
        description: null,
        certainty: "confirmed",
        visibility: "staff_only",
        targets: [],
        impacts: [],
        assignees: [],
        revision: 3,
      },
      ...seedEvents,
    ],
    absences: [...seedAbsences],
    daily: new Map([[DATE, [dailyValue({ date: DATE, valueOptionId: "opt-lunch-no" })]]]),
    eventValues: new Map(),
  };
  const calls = {
    createEvent: [] as { event: Record<string, unknown> }[],
    updateEvent: [] as { id: string; revision: number; event: Record<string, unknown> }[],
    deleteEvent: [] as { id: string; revision: number }[],
    createAbsence: [] as { absence: Record<string, unknown> }[],
    updateAbsence: [] as unknown[],
    deleteAbsence: [] as unknown[],
    setDailyValue: [] as {
      date: string;
      itemDefinitionId: string;
      target?: unknown;
      value: unknown;
    }[],
    deleteDailyValue: [] as unknown[],
    setEventValues: [] as {
      subjectKind: "event" | "absence";
      subjectId: string;
      values: { itemDefinitionId: string; target?: unknown; value: unknown }[];
    }[],
  };
  const control = {
    failCreateEvent: false,
    failDeleteEvent: false,
    failSetDailyValue: null as Error | null,
  };
  const itemsById = new Map(bootstrap.itemDefinitions.map((i) => [i.id, i]));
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
        dailyValues: state.daily.get(date) ?? [],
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
      if (control.failCreateEvent) {
        throw new ApiError(500, "サーバーでエラーが起きました");
      }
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
    deleteEvent: async (input) => {
      calls.deleteEvent.push(input);
      if (control.failDeleteEvent) {
        throw new ApiError(409, "他の人が変更しました");
      }
      state.events = state.events.filter((e) => e["id"] !== input.id);
      return { deleted: true };
    },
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
      return { record: input.absence, values: null };
    },
    deleteAbsence: async (input) => {
      calls.deleteAbsence.push(input);
      state.absences = state.absences.filter((a) => a["id"] !== input.id);
      return { deleted: true };
    },
    setDailyValue: async (input) => {
      calls.setDailyValue.push(input);
      if (control.failSetDailyValue) throw control.failSetDailyValue;
      const itemDef = itemsById.get(input.itemDefinitionId);
      const target = input.target as { id: string } | null | undefined;
      const columns: Partial<DailyValueData> =
        itemDef?.valueType === "symbol"
          ? { valueOptionId: itemDef.options.find((o) => o.code === input.value)?.id ?? null }
          : itemDef?.valueType === "time"
            ? { valueTime: input.value as string }
            : {};
      const values = state.daily.get(input.date) ?? [];
      const targetId = target?.id ?? null;
      const existing = values.find(
        (v) =>
          v.itemDefinitionId === input.itemDefinitionId &&
          (v.targetId ?? v.targetRef?.id ?? null) === targetId,
      );
      if (existing) {
        Object.assign(existing, { valueOptionId: null, valueTime: null, ...columns });
        return existing;
      }
      const stored = dailyValue({
        date: input.date,
        itemDefinitionId: input.itemDefinitionId,
        targetRef: target ? { axis: "grade", id: target.id } : null,
        ...columns,
      });
      values.push(stored);
      state.daily.set(input.date, values);
      return stored;
    },
    deleteDailyValue: async (input) => {
      calls.deleteDailyValue.push(input);
      return { deleted: true };
    },
    // A record's additional items (Issue #36): held per subject
    // and rewritten as one set, as the server's action does.
    getEventValues: async (input) => state.eventValues.get(input.subjectId) ?? [],
    setEventValues: async (input) => {
      calls.setEventValues.push(input);
      const rows = input.values.map((entry, i) => {
        const itemDef = itemsById.get(entry.itemDefinitionId);
        return {
          id: `evv-${input.subjectId}-${i}`,
          itemDefinitionId: entry.itemDefinitionId,
          targetId: null,
          targetRef: null,
          valueText: itemDef?.valueType === "text" ? (entry.value as string) : null,
          valueTime: null,
          valueTimeEnd: null,
          valueNumber: null,
          valueBoolean: null,
          valueOptionId:
            itemDef?.valueType === "symbol" || itemDef?.valueType === "code"
              ? (itemDef.options.find((o) => o.code === entry.value)?.id ?? null)
              : null,
          valuePersonId: null,
        };
      });
      state.eventValues.set(input.subjectId, rows);
      return rows;
    },
    // The duty panel's actions (Issue #38) are not exercised by
    // these tests; the fake refuses them like an unused endpoint.
    previewRotation: async (): Promise<never> => {
      throw new Error("not used");
    },
    applyRotation: async (): Promise<never> => {
      throw new Error("not used");
    },
    rebuildDutyAssignments: async (): Promise<never> => {
      throw new Error("not used");
    },
    proposeDutyChange: async (): Promise<never> => {
      throw new Error("not used");
    },
    applyDutyChange: async (): Promise<never> => {
      throw new Error("not used");
    },
    declineDutyChange: async (): Promise<never> => {
      throw new Error("not used");
    },
    getDutyChanges: async (): Promise<never> => {
      throw new Error("not used");
    },
    getDutyConflicts: async (): Promise<never> => {
      throw new Error("not used");
    },
    waiveConflict: async (): Promise<never> => {
      throw new Error("not used");
    },
    getDutyChangeCandidates: async (): Promise<never> => {
      throw new Error("not used");
    },
    // The settings screens and the confirmation queue (Issue
    // #39) are not exercised by these tests either.
    getDefinitions: async (): Promise<never> => {
      throw new Error("not used");
    },
    upsertItemDefinition: async (): Promise<never> => {
      throw new Error("not used");
    },
    deleteItemDefinition: async (): Promise<never> => {
      throw new Error("not used");
    },
    upsertTargetGroup: async (): Promise<never> => {
      throw new Error("not used");
    },
    deleteTargetGroup: async (): Promise<never> => {
      throw new Error("not used");
    },
    upsertTarget: async (): Promise<never> => {
      throw new Error("not used");
    },
    deleteTarget: async (): Promise<never> => {
      throw new Error("not used");
    },
    upsertLocation: async (): Promise<never> => {
      throw new Error("not used");
    },
    deleteLocation: async (): Promise<never> => {
      throw new Error("not used");
    },
    upsertBadgeDefinition: async (): Promise<never> => {
      throw new Error("not used");
    },
    getBadgeUsage: async (): Promise<never> => {
      throw new Error("not used");
    },
    deleteBadgeDefinition: async (): Promise<never> => {
      throw new Error("not used");
    },
    saveSettings: async (): Promise<never> => {
      throw new Error("not used");
    },
    applyPreset: async (): Promise<never> => {
      throw new Error("not used");
    },
    applyStandardSetup: async (): Promise<never> => {
      throw new Error("not used");
    },
    upsertViewDefinition: async (): Promise<never> => {
      throw new Error("not used");
    },
    updateViewColumnWidth: async (): Promise<never> => {
      throw new Error("not used");
    },
    updateViewDateColumnWidth: async (): Promise<never> => {
      throw new Error("not used");
    },
    setViewArchived: async (): Promise<never> => {
      throw new Error("not used");
    },
    setDayEntryOrder: async (): Promise<never> => {
      throw new Error("unused");
    },
    setViewMonthNote: async (): Promise<never> => {
      throw new Error("not used");
    },
    deleteViewDefinition: async (): Promise<never> => {
      throw new Error("not used");
    },
    upsertDutyDefinition: async (): Promise<never> => {
      throw new Error("not used");
    },
    deleteDutyDefinition: async (): Promise<never> => {
      throw new Error("not used");
    },
    upsertKindTemplate: async (): Promise<never> => {
      throw new Error("not used");
    },
    deleteKindTemplate: async (): Promise<never> => {
      throw new Error("not used");
    },
    applyDefaultKindTemplates: async (): Promise<never> => {
      throw new Error("not used");
    },
    getMasters: async (): Promise<never> => {
      throw new Error("not used");
    },
    createMaster: async (): Promise<never> => {
      throw new Error("not used");
    },
    updateMaster: async (): Promise<never> => {
      throw new Error("not used");
    },
    deleteMaster: async (): Promise<never> => {
      throw new Error("not used");
    },
    getPendingAbsences: async (): Promise<never> => {
      throw new Error("not used");
    },
    confirmAbsence: async (): Promise<never> => {
      throw new Error("not used");
    },
    getPendingEvents: async (): Promise<never> => {
      throw new Error("not used");
    },
    confirmEvent: async (): Promise<never> => {
      throw new Error("not used");
    },
    createPublication: async (): Promise<never> => {
      throw new Error("not used");
    },
    getPublications: async (): Promise<never> => {
      throw new Error("not used");
    },
    getPublication: async (): Promise<never> => {
      throw new Error("not used");
    },
    updatePublication: async (): Promise<never> => {
      throw new Error("not used");
    },
    cancelPublication: async (): Promise<never> => {
      throw new Error("not used");
    },
    getPublicationDiff: async (): Promise<never> => {
      throw new Error("not used");
    },
    createPublicViewToken: async (): Promise<never> => {
      throw new Error("not used");
    },
    getPublicViewTokens: async (): Promise<never> => {
      throw new Error("not used");
    },
    revokePublicViewToken: async (): Promise<never> => {
      throw new Error("not used");
    },
    getSubdivisions: async (): Promise<never> => {
      throw new Error("not used");
    },
    createSubdivision: async (): Promise<never> => {
      throw new Error("not used");
    },
    updateSubdivision: async (): Promise<never> => {
      throw new Error("not used");
    },
    deleteSubdivision: async (): Promise<never> => {
      throw new Error("not used");
    },
    getRoleReassignments: async () => ({ horizon: "2026-11-17", candidates: [] }),
    applyRoleReassignments: async () => ({ applied: [], failed: [] }),
    applyDefaultSubdivisions: async (): Promise<never> => {
      throw new Error("not used");
    },
  };
  return { api, calls, control, state };
}

function cell(date: string, columnIndex: number): HTMLElement {
  const row = document.querySelector(`tr[data-date="${date}"]`);
  if (!row) throw new Error(`row not found: ${date}`);
  const td = row.querySelectorAll("td")[columnIndex];
  if (!td) throw new Error(`cell not found: ${date} col ${columnIndex}`);
  return td as HTMLElement;
}

async function renderApp(
  role = "Admin",
  teacherId: string | null = "staff-9",
  options: {
    seedEvents?: Record<string, unknown>[];
    seedAbsences?: Record<string, unknown>[];
    withMovement?: boolean;
    withRange?: boolean;
    withRoles?: boolean;
    withLeave?: boolean;
    withDeadline?: boolean;
    /** 給食's 入力時の補足 (Issue #249). */
    lunchHint?: string;
  } = {},
) {
  const bootstrap = makeBootstrap(
    role,
    teacherId,
    options.withMovement ?? false,
    options.withRange ?? false,
    options.withRoles ?? false,
    options.withLeave ?? false,
    options.withDeadline ?? false,
  );
  if (options.lunchHint !== undefined) {
    bootstrap.itemDefinitions = bootstrap.itemDefinitions.map((item) =>
      item.id === "item-lunch" ? { ...item, inputHint: options.lunchHint ?? null } : item,
    );
  }
  const fake = makeFakeApi(bootstrap, options.seedEvents ?? [], options.seedAbsences ?? []);
  render(<App api={fake.api} initialAnchor={DATE} />);
  await screen.findByText("テスト学校");
  await waitFor(() => expect(document.querySelectorAll("tbody tr")).toHaveLength(30));
  return fake;
}

describe("entry cells (Issue #35)", () => {
  it("typing and Enter saves one event, and a second follows in the same cell", async () => {
    const { calls } = await renderApp();
    const eventsCell = cell(DATE, 0);
    // Typing on the focused cell seeds the draft with the first
    // character, and focus moves into the input so the rest of
    // the typing lands there (PR #75 review, 必須 1).
    eventsCell.focus();
    fireEvent.keyDown(eventsCell, { key: "運" });
    const input = within(eventsCell).getByLabelText(/行事の入力/);
    expect(document.activeElement).toBe(input);
    expect(input).toHaveValue("運");
    fireEvent.change(input, { target: { value: "運動会" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createEvent).toHaveLength(1));
    expect(calls.createEvent[0]?.event).toMatchObject({
      title: "運動会",
      kind: "event",
      startsOn: DATE,
      endsOn: DATE,
    });
    // The saved entry shows, and the same cell takes the next one.
    // (The entry lines are looked for in the list itself: the
    // quick-entry popover that Enter now opens also carries the
    // title, Issue #36.)
    const entryList = () => cell(DATE, 0).querySelector(".entry-list") as HTMLElement;
    await waitFor(() => expect(within(entryList()).getByText("運動会")).toBeInTheDocument());
    const next = within(cell(DATE, 0)).getByLabelText(/行事の入力/);
    fireEvent.change(next, { target: { value: "避難訓練" } });
    fireEvent.keyDown(next, { key: "Enter" });
    await waitFor(() => expect(calls.createEvent).toHaveLength(2));
    await waitFor(() => expect(within(entryList()).getByText("避難訓練")).toBeInTheDocument());
    expect(within(entryList()).getByText("運動会")).toBeInTheDocument();
  });

  it("in a leave entry, the typed name becomes the holder", async () => {
    const { calls } = await renderApp("Admin", "staff-9", {
      withMovement: true,
      withLeave: true,
    });
    // Leave is entered from its own column (Issue #217: the
    // staff-movement column no longer takes leave, and the event
    // column takes events only).
    const leaveCell = cell(DATE, 4);
    fireEvent.click(leaveCell);
    // Clicking the cell moves focus into its input (必須 1).
    expect(document.activeElement).toBe(within(leaveCell).getByLabelText(/休暇の入力/));
    const input = within(leaveCell).getByLabelText(/休暇の入力/);
    fireEvent.change(input, { target: { value: "田中一郎" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createAbsence).toHaveLength(1));
    expect(calls.createAbsence[0]?.absence).toMatchObject({
      staffId: "staff-1",
      kind: "leave",
      fromDate: DATE,
      toDate: DATE,
    });
    expect(calls.createEvent).toHaveLength(0);
    // The new leave stands in the leave column only — not in the
    // event column, and not in the staff-movement column.
    await waitFor(() => expect(within(cell(DATE, 4)).getByText("田中一郎")).toBeInTheDocument());
    expect(within(cell(DATE, 0)).queryByText("田中一郎")).not.toBeInTheDocument();
    expect(within(cell(DATE, 3)).queryByText("田中一郎")).not.toBeInTheDocument();
  });

  it("a name matching nobody is kept as free text, not dropped", async () => {
    const { calls } = await renderApp("Admin", "staff-9", {
      withMovement: true,
      withLeave: true,
    });
    const leaveCell = cell(DATE, 4);
    fireEvent.click(leaveCell);
    const input = within(leaveCell).getByLabelText(/休暇の入力/);
    fireEvent.change(input, { target: { value: "外部講師" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createEvent).toHaveLength(1));
    expect(calls.createAbsence).toHaveLength(0);
    expect(calls.createEvent[0]?.event).toMatchObject({
      title: "外部講師（休暇）",
      assignees: [{ kind: "free_text", name: "外部講師", role: "取得者" }],
    });
    // Shown in the column it was typed in, by the name as typed —
    // the leave column, not the staff-movement column (Issue #217).
    await waitFor(() => expect(within(cell(DATE, 4)).getByText("外部講師")).toBeInTheDocument());
    expect(within(cell(DATE, 3)).queryByText("外部講師")).not.toBeInTheDocument();
  });

  it("an existing entry can be re-edited and deleted on its own", async () => {
    const { calls } = await renderApp();
    const eventsCell = cell(DATE, 0);
    // Editing and deleting live in the entry's detail (Issue
    // #174): the line itself opens it, there are no buttons on
    // the line.
    fireEvent.click(within(eventsCell).getByRole("button", { name: "職員会議" }));
    const dialog = await screen.findByRole("dialog", { name: "行事の詳細" });
    const edit = within(dialog).getByLabelText("件名");
    expect(edit).toHaveValue("職員会議");
    fireEvent.change(edit, { target: { value: "朝会" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(calls.updateEvent).toHaveLength(1));
    expect(calls.updateEvent[0]).toMatchObject({ id: "ev-existing", revision: 3 });
    expect(calls.updateEvent[0]?.event).toMatchObject({ title: "朝会" });
    await waitFor(() => expect(within(cell(DATE, 0)).getByText("朝会")).toBeInTheDocument());

    fireEvent.click(within(cell(DATE, 0)).getByRole("button", { name: "朝会" }));
    const dialogAgain = await screen.findByRole("dialog", { name: "行事の詳細" });
    fireEvent.click(within(dialogAgain).getByRole("button", { name: "この行事を削除" }));
    fireEvent.click(within(dialogAgain).getByRole("button", { name: "削除する" }));
    await waitFor(() => expect(calls.deleteEvent).toHaveLength(1));
    expect(calls.deleteEvent[0]).toEqual({ id: "ev-existing", revision: 4 });
    await waitFor(() => expect(within(cell(DATE, 0)).queryByText("朝会")).not.toBeInTheDocument());
  });

  it("a failed save keeps the typed text and says so in the cell", async () => {
    const { calls, control } = await renderApp();
    control.failCreateEvent = true;
    const eventsCell = cell(DATE, 0);
    fireEvent.click(eventsCell);
    const input = within(eventsCell).getByLabelText(/行事の入力/);
    fireEvent.change(input, { target: { value: "運動会" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createEvent).toHaveLength(1));
    await waitFor(() =>
      expect(within(cell(DATE, 0)).getByRole("alert")).toHaveTextContent(/保存できませんでした/),
    );
    expect(within(cell(DATE, 0)).getByLabelText(/行事の入力/)).toHaveValue("運動会");
    expect(within(cell(DATE, 0)).queryByText("運動会")).not.toBeInTheDocument();
  });
});

describe("provisional entries in absence columns (PR #75 review, 推奨 3)", () => {
  // A trip whose person is not settled yet: a placeholder name,
  // or a trip known only by its title (Araki's cases, 2026-11-16).
  // Both are held as events of kind "other" carrying the absence
  // template's name as kindLabel, and both belong to the column
  // of their kind — here the 職員動静 column (cell index 3).
  const provisionalName = {
    id: "ev-provisional",
    kind: "other",
    kindLabel: "出張",
    title: "生徒指導担当（出張）",
    datePrecision: "day",
    startsOn: DATE,
    endsOn: DATE,
    time: null,
    locationId: null,
    locationText: null,
    description: null,
    certainty: "tentative",
    visibility: "staff_only",
    targets: [],
    impacts: [],
    assignees: [{ kind: "free_text", name: "生徒指導担当", role: "出張者" }],
    revision: 2,
  };
  const provisionalTitle = {
    ...provisionalName,
    id: "ev-title-only",
    title: "生徒指導担当者部会",
    assignees: [],
    revision: 1,
  };

  it("a placeholder name typed in the staff-movement column stays in that column, without a kind suffix", async () => {
    const { calls } = await renderApp("Admin", "staff-9", { withMovement: true });
    const moveCell = cell(DATE, 3);
    fireEvent.click(moveCell);
    const input = within(moveCell).getByLabelText(/職員動静の入力/);
    fireEvent.change(input, { target: { value: "生徒指導担当" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createEvent).toHaveLength(1));
    expect(calls.createAbsence).toHaveLength(0);
    expect(calls.createEvent[0]?.event).toMatchObject({
      kindLabel: "出張",
      assignees: [{ kind: "free_text", name: "生徒指導担当", role: "出張者" }],
    });
    // Shown in the column it was typed in, exactly as typed —
    // no 「（出張）」 suffix — and not moved into the event column.
    await waitFor(() =>
      expect(within(cell(DATE, 3)).getByText("生徒指導担当")).toBeInTheDocument(),
    );
    expect(within(cell(DATE, 0)).queryByText(/生徒指導担当/)).not.toBeInTheDocument();
  });

  it("converting a detailed placeholder carries its purpose, place and time into the absence (Issue #200)", async () => {
    const detailed = {
      ...provisionalName,
      id: "ev-provisional-detailed",
      title: "外部講師（出張）",
      purpose: "県教委研修",
      locationText: "県庁",
      time: { kind: "clock", startsAt: "09:00", endsAt: "12:00" },
      assignees: [{ kind: "free_text", name: "外部講師", role: "出張者" }],
      revision: 3,
    };
    const { calls } = await renderApp("Admin", "staff-9", {
      withMovement: true,
      seedEvents: [detailed],
    });
    const moveCell = cell(DATE, 3);
    // The cell line reads the way a roster trip does, with the
    // time in front of it.
    await waitFor(() =>
      expect(within(moveCell).getByText(/外部講師 県教委研修（県庁）/)).toBeInTheDocument(),
    );
    fireEvent.click(within(moveCell).getByRole("button", { name: /外部講師 県教委研修/ }));
    const dialog = await screen.findByRole("dialog", { name: "出張の詳細" });
    expect(within(dialog).getByLabelText("出張者の名前")).toHaveValue("外部講師");
    expect(within(dialog).getByLabelText("件名")).toHaveValue("県教委研修");
    expect(within(dialog).getByLabelText("場所")).toHaveValue("県庁");
    fireEvent.change(within(dialog).getByLabelText("出張者の名前"), {
      target: { value: "田中一郎" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(calls.createAbsence).toHaveLength(1));
    expect(calls.createAbsence[0]?.absence).toMatchObject({
      staffId: "staff-1",
      kind: "business_trip",
      purpose: "県教委研修",
      location: "県庁",
      time: { kind: "clock", startsAt: "09:00", endsAt: "12:00" },
    });
    expect(calls.deleteEvent).toEqual([{ id: "ev-provisional-detailed", revision: 3 }]);
  });

  // A leave provisional that somehow carries a purpose and a
  // place on the event itself (the pre-fix detail offered both
  // fields for it, so a reader could put them there): a leave's
  // purpose is Admin-and-self information, and leave's input
  // shape is #202 / #203's to decide — the detail of a leave
  // provisional stays name-only (Issue #200 review).
  const provisionalLeave = {
    ...provisionalName,
    id: "ev-provisional-leave",
    kindLabel: "休暇",
    title: "外部講師（休暇）",
    purpose: "病気療養",
    locationText: "自宅",
    assignees: [{ kind: "free_text", name: "外部講師", role: "取得者" }],
    revision: 2,
  };

  it("a provisional leave shows no purpose or place fields, and its save settles neither (Issue #200 review)", async () => {
    const { calls } = await renderApp("Admin", "staff-9", {
      withMovement: true,
      withLeave: true,
      seedEvents: [provisionalLeave],
    });
    // The leave column holds the provisional leave now (Issue
    // #217): the staff-movement column leaves it to that column.
    const moveCell = cell(DATE, 4);
    fireEvent.click(within(moveCell).getByRole("button", { name: /外部講師/ }));
    const dialog = await screen.findByRole("dialog", { name: "休暇の詳細" });
    expect(within(dialog).getByLabelText("取得者の名前")).toHaveValue("外部講師");
    expect(within(dialog).queryByLabelText("件名")).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText("場所")).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(calls.updateEvent).toHaveLength(1));
    // The form settles neither field: what the event already
    // carries rides along exactly as stored — the form's own
    // (unshown) drafts never reach the save, and the stored
    // values are not cleared either.
    expect(calls.updateEvent[0]?.event["purpose"]).toBe("病気療養");
    expect(calls.updateEvent[0]?.event["locationText"]).toBe("自宅");
    expect(calls.createAbsence).toHaveLength(0);
  });

  it("converting a provisional leave carries no purpose or place into the absence (Issue #200 review)", async () => {
    const { calls } = await renderApp("Admin", "staff-9", {
      withMovement: true,
      withLeave: true,
      seedEvents: [provisionalLeave],
    });
    const moveCell = cell(DATE, 4);
    fireEvent.click(within(moveCell).getByRole("button", { name: /外部講師/ }));
    const dialog = await screen.findByRole("dialog", { name: "休暇の詳細" });
    fireEvent.change(within(dialog).getByLabelText("取得者の名前"), {
      target: { value: "田中一郎" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(calls.createAbsence).toHaveLength(1));
    expect(calls.createAbsence[0]?.absence).toMatchObject({
      staffId: "staff-1",
      kind: "leave",
      purpose: null,
      location: null,
    });
    expect(calls.deleteEvent).toEqual([{ id: "ev-provisional-leave", revision: 2 }]);
  });

  it("giving a placeholder a roster name in its detail registers it as a real absence", async () => {
    const { calls } = await renderApp("Admin", "staff-9", {
      withMovement: true,
      seedEvents: [provisionalName],
    });
    const moveCell = cell(DATE, 3);
    await waitFor(() => expect(within(moveCell).getByText("生徒指導担当")).toBeInTheDocument());
    fireEvent.click(within(moveCell).getByRole("button", { name: "生徒指導担当" }));
    const dialog = await screen.findByRole("dialog", { name: "出張の詳細" });
    const edit = within(dialog).getByLabelText("出張者の名前");
    // The draft starts from the name as typed, not the stored
    // title with its kind suffix.
    expect(edit).toHaveValue("生徒指導担当");
    fireEvent.change(edit, { target: { value: "田中一郎" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(calls.createAbsence).toHaveLength(1));
    expect(calls.createAbsence[0]?.absence).toMatchObject({
      staffId: "staff-1",
      kind: "business_trip",
      fromDate: DATE,
      toDate: DATE,
    });
    expect(calls.deleteEvent).toEqual([{ id: "ev-provisional", revision: 2 }]);
    // The provisional is gone; the absence stands in its place.
    await waitFor(() => expect(within(cell(DATE, 3)).getByText("田中一郎")).toBeInTheDocument());
    expect(within(cell(DATE, 3)).queryByText("生徒指導担当")).not.toBeInTheDocument();
  });

  it("when only removing the provisional fails, the absence stands and the leftover waits for hand deletion", async () => {
    const { calls, control } = await renderApp("Admin", "staff-9", {
      withMovement: true,
      seedEvents: [provisionalName],
    });
    control.failDeleteEvent = true;
    const moveCell = cell(DATE, 3);
    await waitFor(() => expect(within(moveCell).getByText("生徒指導担当")).toBeInTheDocument());
    fireEvent.click(within(moveCell).getByRole("button", { name: "生徒指導担当" }));
    const dialog = await screen.findByRole("dialog", { name: "出張の詳細" });
    fireEvent.change(within(dialog).getByLabelText("出張者の名前"), {
      target: { value: "田中一郎" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    // The absence was registered; only the provisional's removal
    // failed (PR #75 re-review).
    await waitFor(() => expect(calls.createAbsence).toHaveLength(1));
    expect(calls.deleteEvent).toEqual([{ id: "ev-provisional", revision: 2 }]);
    // The dedicated notice shows in the detail instead of the
    // generic failure, and the form stays open on the leftover:
    // saving again retries only the removal, so the same absence
    // cannot be registered twice.
    await waitFor(() =>
      expect(within(dialog).getByRole("alert")).toHaveTextContent(
        "不在は登録しました。仮の予定は消せなかったので、削除してください",
      ),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(calls.deleteEvent).toHaveLength(2));
    expect(calls.createAbsence).toHaveLength(1);
    // After the re-read both stand: the new absence and the
    // leftover provisional next to it.
    await waitFor(() =>
      expect(within(cell(DATE, 3)).getByRole("button", { name: "田中一郎" })).toBeInTheDocument(),
    );
    expect(within(cell(DATE, 3)).getByText("生徒指導担当")).toBeInTheDocument();
    // The leftover can still be deleted by hand, from this same
    // detail, and doing so registers nothing new.
    control.failDeleteEvent = false;
    fireEvent.click(within(dialog).getByRole("button", { name: "この出張を削除" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "削除する" }));
    await waitFor(() => expect(calls.deleteEvent).toHaveLength(3));
    await waitFor(() =>
      expect(within(cell(DATE, 3)).queryByText("生徒指導担当")).not.toBeInTheDocument(),
    );
    expect(calls.createAbsence).toHaveLength(1);
  });

  it("a title-only trip entered in the staff-movement column shows by its title", async () => {
    const { calls } = await renderApp("Admin", "staff-9", { withMovement: true });
    const moveCell = cell(DATE, 3);
    fireEvent.click(moveCell);
    fireEvent.click(within(moveCell).getByRole("button", { name: "件名のみ" }));
    const input = within(moveCell).getByLabelText(/職員動静の入力/);
    fireEvent.change(input, { target: { value: "生徒指導担当者部会" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createEvent).toHaveLength(1));
    expect(calls.createAbsence).toHaveLength(0);
    expect(calls.createEvent[0]?.event).toMatchObject({
      title: "生徒指導担当者部会",
      kindLabel: "出張",
      assignees: [],
    });
    await waitFor(() =>
      expect(within(cell(DATE, 3)).getByText("生徒指導担当者部会")).toBeInTheDocument(),
    );
    expect(within(cell(DATE, 0)).queryByText(/生徒指導担当者部会/)).not.toBeInTheDocument();
  });

  it("giving a title-only trip its person keeps the title as the purpose", async () => {
    const { calls } = await renderApp("Admin", "staff-9", {
      withMovement: true,
      seedEvents: [provisionalTitle],
    });
    const moveCell = cell(DATE, 3);
    await waitFor(() =>
      expect(within(moveCell).getByText("生徒指導担当者部会")).toBeInTheDocument(),
    );
    fireEvent.click(within(moveCell).getByRole("button", { name: "生徒指導担当者部会" }));
    const dialog = await screen.findByRole("dialog", { name: "出張の詳細" });
    const edit = within(dialog).getByLabelText("件名");
    expect(edit).toHaveValue("生徒指導担当者部会");
    fireEvent.change(edit, { target: { value: "佐藤花" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(calls.createAbsence).toHaveLength(1));
    expect(calls.createAbsence[0]?.absence).toMatchObject({
      staffId: "staff-2",
      kind: "business_trip",
      purpose: "生徒指導担当者部会",
    });
    expect(calls.deleteEvent).toEqual([{ id: "ev-title-only", revision: 1 }]);
    // The name is drawn in an element of its own (Issue #334);
    // the line around it still reads as the whole title.
    await waitFor(() => {
      const name = within(cell(DATE, 3)).getByText("佐藤花", { selector: ".name-mark" });
      expect(name.parentElement?.textContent).toBe("佐藤花 生徒指導担当者部会");
    });
  });
});

describe("entry lines without buttons (Issue #174)", () => {
  // Another person's leave, as the platform sends it to a
  // reader who may not see its detail: no purpose, no note.
  const otherLeave = {
    id: "ab-leave",
    staffId: "staff-1",
    fromDate: DATE,
    toDate: DATE,
    time: { kind: "all_day" },
    kind: "leave",
    certainty: "confirmed",
    subdivisionKey: null,
    revision: 1,
  };

  it("the event column offers only events, and the staff-movement column offers trips, not leave", async () => {
    const { calls } = await renderApp("Admin", "staff-9", {
      withMovement: true,
      withLeave: true,
    });
    const eventsCell = cell(DATE, 0);
    fireEvent.click(eventsCell);
    // No kind chips in the event column any more: what is typed
    // there is an event, and trips / leave are entered from their
    // own columns instead.
    expect(within(eventsCell).queryByRole("button", { name: "出張" })).not.toBeInTheDocument();
    expect(within(eventsCell).queryByRole("button", { name: "休暇" })).not.toBeInTheDocument();
    expect(within(eventsCell).getByLabelText(/行事の入力/)).toBeInTheDocument();
    const moveCell = cell(DATE, 3);
    fireEvent.click(moveCell);
    // Leave is no longer offered here (Issue #217): the trip is
    // the column's only kind — no kind chip stands for it, and a
    // typed name registers as a trip.
    expect(within(moveCell).queryByRole("button", { name: "休暇" })).not.toBeInTheDocument();
    const input = within(moveCell).getByLabelText(/職員動静の入力/);
    fireEvent.change(input, { target: { value: "田中一郎" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createAbsence).toHaveLength(1));
    expect(calls.createAbsence[0]?.absence).toMatchObject({ kind: "business_trip" });
  });

  it("an admin can open another person's leave in its detail and delete it there", async () => {
    // To an admin the platform hands the full record, purpose
    // and note included. The leave stands in the leave column
    // (Issue #217) — the event column never shows absences.
    const { calls } = await renderApp("Admin", "staff-9", {
      withMovement: true,
      withLeave: true,
      seedAbsences: [{ ...otherLeave, purpose: "私用のため", note: null }],
    });
    const leaveCell = cell(DATE, 4);
    await waitFor(() => expect(within(leaveCell).getByText("田中一郎")).toBeInTheDocument());
    expect(within(cell(DATE, 0)).queryByText("田中一郎")).not.toBeInTheDocument();
    // The platform hands an admin the full record even when the
    // leave is set to be hidden (ODN's decision, 2026-12-10), so
    // the line opens its detail like any other entry.
    fireEvent.click(within(leaveCell).getByRole("button", { name: "田中一郎" }));
    const dialog = await screen.findByRole("dialog", { name: "休暇の詳細" });
    fireEvent.click(within(dialog).getByRole("button", { name: "この休暇を削除" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "削除する" }));
    await waitFor(() => expect(calls.deleteAbsence).toHaveLength(1));
    expect(calls.deleteAbsence[0]).toMatchObject({ id: "ab-leave", revision: 1 });
    await waitFor(() =>
      expect(within(cell(DATE, 4)).queryByText("田中一郎")).not.toBeInTheDocument(),
    );
  });

  it("a leave whose detail the platform hides from the reader is a plain line, with no way to open or delete it", async () => {
    const { calls } = await renderApp("Editor", "staff-9", {
      withMovement: true,
      withLeave: true,
      seedAbsences: [otherLeave],
    });
    const leaveCell = cell(DATE, 4);
    await waitFor(() => expect(within(leaveCell).getByText("田中一郎")).toBeInTheDocument());
    expect(within(leaveCell).queryByRole("button", { name: /田中一郎/ })).not.toBeInTheDocument();
    fireEvent.click(within(leaveCell).getByText("田中一郎"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(calls.deleteAbsence).toHaveLength(0);
  });
});

describe("column separation (Issue #217)", () => {
  const tripAbsence = {
    id: "ab-trip",
    staffId: "staff-1",
    fromDate: DATE,
    toDate: DATE,
    time: { kind: "all_day" },
    kind: "business_trip",
    certainty: "confirmed",
    purpose: "県教研大会",
    location: "県庁",
    subdivisionKey: null,
    revision: 1,
  };
  const leaveAbsence = {
    id: "ab-leave-sep",
    staffId: "staff-2",
    fromDate: DATE,
    toDate: DATE,
    time: { kind: "all_day" },
    kind: "leave",
    certainty: "confirmed",
    subdivisionKey: null,
    revision: 1,
  };
  const deadlineEvent = {
    id: "ev-deadline",
    kind: "deadline",
    kindLabel: null,
    title: "報告書提出",
    datePrecision: "day",
    startsOn: DATE,
    endsOn: DATE,
    time: null,
    locationId: null,
    locationText: null,
    description: null,
    certainty: "confirmed",
    visibility: "staff_only",
    targets: [],
    impacts: [],
    assignees: [],
    revision: 1,
  };

  it("each absence stands in its own column only, and the event column holds events alone", async () => {
    await renderApp("Admin", "staff-9", {
      withMovement: true,
      withLeave: true,
      withDeadline: true,
      seedAbsences: [tripAbsence, leaveAbsence],
      seedEvents: [deadlineEvent],
    });
    // The event column: the plain event only — no absences, no
    // deadline (the view has a 〆切 column of its own).
    const eventsCell = cell(DATE, 0);
    await waitFor(() => expect(within(eventsCell).getByText("職員会議")).toBeInTheDocument());
    expect(within(eventsCell).queryByText(/田中一郎/)).not.toBeInTheDocument();
    expect(within(eventsCell).queryByText(/佐藤花/)).not.toBeInTheDocument();
    expect(within(eventsCell).queryByText("報告書提出")).not.toBeInTheDocument();
    // 職員動静： the trip, without the leave. The name is drawn in
    // an element of its own (Issue #334); the line around it still
    // reads as the whole title.
    const moveCell = cell(DATE, 3);
    await waitFor(() => {
      const name = within(moveCell).getByText("田中一郎", { selector: ".name-mark" });
      expect(name.parentElement?.textContent).toBe("田中一郎 県教研大会（県庁）");
    });
    expect(within(moveCell).queryByText(/佐藤花/)).not.toBeInTheDocument();
    // 休暇： the leave, without the trip.
    const leaveCell = cell(DATE, 4);
    await waitFor(() => expect(within(leaveCell).getByText("佐藤花")).toBeInTheDocument());
    expect(within(leaveCell).queryByText(/田中一郎/)).not.toBeInTheDocument();
    // 〆切： the deadline event stands in its own column.
    await waitFor(() => expect(within(cell(DATE, 5)).getByText("報告書提出")).toBeInTheDocument());
  });

  it("without a leave column, leave still leaves the staff-movement column — and shows nowhere", async () => {
    await renderApp("Admin", "staff-9", {
      withMovement: true,
      seedAbsences: [tripAbsence, leaveAbsence],
    });
    const moveCell = cell(DATE, 3);
    await waitFor(() => expect(within(moveCell).getByText(/田中一郎/)).toBeInTheDocument());
    // ODN's decision (Issue #217, 論点2): leave leaves the
    // staff-movement column in every view, leave column or not.
    expect(within(moveCell).queryByText(/佐藤花/)).not.toBeInTheDocument();
    expect(within(cell(DATE, 0)).queryByText(/佐藤花/)).not.toBeInTheDocument();
  });

  it("without a deadline column, a deadline event still stands in the event column", async () => {
    await renderApp("Admin", "staff-9", {
      withMovement: true,
      withLeave: true,
      seedEvents: [deadlineEvent],
    });
    // 論点5: only a view carrying a 〆切 column of its own leaves
    // deadlines to that column.
    await waitFor(() => expect(within(cell(DATE, 0)).getByText("報告書提出")).toBeInTheDocument());
  });

  it("provisional entries follow their kind: trips to 職員動静， leave to the leave column", async () => {
    const tripProvisional = {
      id: "ev-prov-trip",
      kind: "other",
      kindLabel: "出張",
      title: "生徒指導担当（出張）",
      datePrecision: "day",
      startsOn: DATE,
      endsOn: DATE,
      time: null,
      locationId: null,
      locationText: null,
      description: null,
      certainty: "tentative",
      visibility: "staff_only",
      targets: [],
      impacts: [],
      assignees: [{ kind: "free_text", name: "生徒指導担当", role: "出張者" }],
      revision: 1,
    };
    const leaveProvisional = {
      ...tripProvisional,
      id: "ev-prov-leave",
      kindLabel: "休暇",
      title: "外部講師（休暇）",
      assignees: [{ kind: "free_text", name: "外部講師", role: "取得者" }],
    };
    await renderApp("Admin", "staff-9", {
      withMovement: true,
      withLeave: true,
      seedEvents: [tripProvisional, leaveProvisional],
    });
    const moveCell = cell(DATE, 3);
    await waitFor(() => expect(within(moveCell).getByText("生徒指導担当")).toBeInTheDocument());
    expect(within(moveCell).queryByText("外部講師")).not.toBeInTheDocument();
    const leaveCell = cell(DATE, 4);
    await waitFor(() => expect(within(leaveCell).getByText("外部講師")).toBeInTheDocument());
    expect(within(leaveCell).queryByText("生徒指導担当")).not.toBeInTheDocument();
    // Neither provisional stands in the event column.
    expect(within(cell(DATE, 0)).queryByText(/生徒指導担当|外部講師/)).not.toBeInTheDocument();
  });
});

describe("Japanese input (IME) in cells (PR #75 review)", () => {
  it("an Enter that confirms a conversion does not save the entry", async () => {
    const { calls } = await renderApp();
    const eventsCell = cell(DATE, 0);
    fireEvent.click(eventsCell);
    const input = within(eventsCell).getByLabelText(/行事の入力/);
    fireEvent.change(input, { target: { value: "修学旅行" } });
    // The Enter that confirms the conversion is the IME's, not
    // the cell's: nothing is saved and the text stays.
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(calls.createEvent).toHaveLength(0);
    expect(input).toHaveValue("修学旅行");
    // A plain Enter afterwards saves as usual.
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createEvent).toHaveLength(1));
    expect(calls.createEvent[0]?.event).toMatchObject({ title: "修学旅行" });
  });

  it("an IME keystroke on the cell opens the input without seeding romaji", async () => {
    await renderApp();
    const eventsCell = cell(DATE, 0);
    eventsCell.focus();
    fireEvent.keyDown(eventsCell, { key: "Process" });
    const input = within(eventsCell).getByLabelText(/行事の入力/);
    expect(document.activeElement).toBe(input);
    expect(input).toHaveValue("");
  });

  it("an Enter that confirms a conversion does not save a daily time either", async () => {
    const { calls } = await renderApp();
    const dismissalCell = cell(DATE, 2);
    fireEvent.click(dismissalCell);
    const input = within(dismissalCell).getByLabelText("下校（1年）");
    fireEvent.change(input, { target: { value: "15:20" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(calls.setDailyValue).toHaveLength(0);
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.setDailyValue).toHaveLength(1));
  });
});

describe("daily-value cells (Issue #35)", () => {
  it("shows the item's 入力時の補足 under the cell's field (Issue #249)", async () => {
    await renderApp("Admin", "staff-9", { lunchHint: "欠食は前日までに" });
    const lunchCell = cell(DATE, 1);
    expect(within(lunchCell).queryByText("欠食は前日までに")).not.toBeInTheDocument();
    fireEvent.click(lunchCell);
    const hint = within(lunchCell).getByText("欠食は前日までに");
    expect(hint).toHaveClass("input-hint");
    // Under the field, as decided (point 6): the field comes
    // first in the document.
    // 給食's two choices are buttons now (Issue #319).
    const field = within(lunchCell).getByRole("group", { name: "給食" });
    expect(field).toBeDefined();
    expect(field!.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("a symbol column takes a choice", async () => {
    const { calls } = await renderApp();
    const lunchCell = cell(DATE, 1);
    expect(lunchCell).toHaveTextContent("×");
    fireEvent.click(lunchCell);
    // Three choices in all — （なし）／○／× — so buttons, not a
    // drop-down (Issue #319).
    const group = within(lunchCell).getByRole("group", { name: "給食" });
    expect(within(lunchCell).queryByRole("combobox")).not.toBeInTheDocument();
    expect(
      within(group)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["（なし）", "○", "×"]);
    expect(within(group).getByRole("button", { name: "×" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(within(group).getByRole("button", { name: "○" }));
    await waitFor(() => expect(calls.setDailyValue).toHaveLength(1));
    expect(calls.setDailyValue[0]).toMatchObject({
      date: DATE,
      itemDefinitionId: "item-lunch",
      value: "yes",
    });
    await waitFor(() =>
      expect(
        within(within(cell(DATE, 1)).getByRole("group", { name: "給食" })).getByRole("button", {
          name: "○",
        }),
      ).toHaveAttribute("aria-pressed", "true"),
    );
    expect(
      within(within(cell(DATE, 1)).getByRole("group", { name: "給食" })).getByRole("button", {
        name: "×",
      }),
    ).toHaveAttribute("aria-pressed", "false");
    // Pressing the choice already made writes nothing more.
    fireEvent.click(
      within(within(cell(DATE, 1)).getByRole("group", { name: "給食" })).getByRole("button", {
        name: "○",
      }),
    );
    expect(calls.setDailyValue).toHaveLength(1);
  });

  it("（なし）on a button clears the value (Issue #319)", async () => {
    const { calls } = await renderApp();
    const lunchCell = cell(DATE, 1);
    fireEvent.click(lunchCell);
    const group = within(lunchCell).getByRole("group", { name: "給食" });
    fireEvent.click(within(group).getByRole("button", { name: "（なし）" }));
    await waitFor(() => expect(calls.deleteDailyValue).toHaveLength(1));
    expect(calls.deleteDailyValue[0]).toMatchObject({
      date: DATE,
      itemDefinitionId: "item-lunch",
      target: null,
    });
    expect(calls.setDailyValue).toHaveLength(0);
  });

  it("a time column takes a typed time per target", async () => {
    const { calls } = await renderApp();
    const dismissalCell = cell(DATE, 2);
    fireEvent.click(dismissalCell);
    const input = within(dismissalCell).getByLabelText("下校（1年）");
    fireEvent.change(input, { target: { value: "15:20" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.setDailyValue).toHaveLength(1));
    expect(calls.setDailyValue[0]).toMatchObject({
      date: DATE,
      itemDefinitionId: "item-dismissal",
      value: "15:20",
      target: { axis: "grade", id: "grade-1" },
    });
  });

  it("a time column's clock dial picks the time without ending the edit (Issue #192)", async () => {
    const { calls } = await renderApp();
    const dismissalCell = cell(DATE, 2);
    fireEvent.click(dismissalCell);
    fireEvent.click(
      within(dismissalCell).getByRole("button", { name: "下校（1年）を時計盤で選ぶ" }),
    );
    const overlay = document.querySelector(".cell-clock-overlay");
    if (!overlay) throw new Error("the dial did not open");
    const dial = within(overlay as HTMLElement);
    // The inner ring picks an afternoon hour in one press; the
    // dial writes the field but neither saves nor ends the edit.
    fireEvent.click(dial.getByRole("button", { name: "16時" }));
    fireEvent.click(dial.getByRole("button", { name: "30分" }));
    expect(within(dismissalCell).getByLabelText("下校（1年）")).toHaveValue("16:30");
    expect(calls.setDailyValue).toHaveLength(0);
    // A press inside the dial is a press inside the editor: the
    // outside-press closer leaves the edit open.
    fireEvent.pointerDown(dial.getByRole("button", { name: "分（5分刻み）" }));
    expect(within(dismissalCell).getByLabelText("下校（1年）")).toBeInTheDocument();
    // Esc closes the dial alone; the edit continues.
    fireEvent.keyDown(dial.getByRole("button", { name: "分（5分刻み）" }), { key: "Escape" });
    expect(document.querySelector(".cell-clock-overlay")).not.toBeInTheDocument();
    expect(within(dismissalCell).getByLabelText("下校（1年）")).toHaveValue("16:30");
    // Enter saves as usual.
    fireEvent.keyDown(within(dismissalCell).getByLabelText("下校（1年）"), { key: "Enter" });
    await waitFor(() => expect(calls.setDailyValue).toHaveLength(1));
    expect(calls.setDailyValue[0]).toMatchObject({
      date: DATE,
      itemDefinitionId: "item-dismissal",
      value: "16:30",
    });
  });

  it("closing the dial hands focus back to the field, so the next Esc ends the edit (PR #193 review)", async () => {
    await renderApp();
    const dismissalCell = cell(DATE, 2);
    fireEvent.click(dismissalCell);
    fireEvent.click(
      within(dismissalCell).getByRole("button", { name: "下校（1年）を時計盤で選ぶ" }),
    );
    const overlay = document.querySelector(".cell-clock-overlay");
    if (!overlay) throw new Error("the dial did not open");
    const dial = within(overlay as HTMLElement);
    // Picking an hour with the mouse swaps the dial to minutes;
    // the focus stays inside the dial (on its face), not lost to
    // the page, so Esc still reaches it and closes the dial alone…
    fireEvent.click(dial.getByRole("button", { name: "16時" }));
    const face = dial.getByRole("group", { name: "分を選ぶ" });
    expect(document.activeElement).toBe(face);
    fireEvent.keyDown(face, { key: "Escape" });
    expect(document.querySelector(".cell-clock-overlay")).not.toBeInTheDocument();
    // …and the focus is back on the field, not lost to the page,
    // so the cell's own Esc reaches the editor and ends it.
    const input = within(dismissalCell).getByLabelText("下校（1年）");
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(within(dismissalCell).queryByLabelText("下校（1年）")).not.toBeInTheDocument();
  });

  it("a time picked on the dial saves with Enter after the dial closes (PR #193 review)", async () => {
    const { calls } = await renderApp();
    const dismissalCell = cell(DATE, 2);
    fireEvent.click(dismissalCell);
    fireEvent.click(
      within(dismissalCell).getByRole("button", { name: "下校（1年）を時計盤で選ぶ" }),
    );
    const overlay = document.querySelector(".cell-clock-overlay");
    if (!overlay) throw new Error("the dial did not open");
    const dial = within(overlay as HTMLElement);
    fireEvent.click(dial.getByRole("button", { name: "16時" }));
    fireEvent.click(dial.getByRole("button", { name: "30分" }));
    fireEvent.click(dial.getByRole("button", { name: "閉じる" }));
    expect(document.querySelector(".cell-clock-overlay")).not.toBeInTheDocument();
    const input = within(dismissalCell).getByLabelText("下校（1年）");
    expect(input).toHaveValue("16:30");
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.setDailyValue).toHaveLength(1));
    expect(calls.setDailyValue[0]).toMatchObject({
      date: DATE,
      itemDefinitionId: "item-dismissal",
      value: "16:30",
    });
  });

  it("one row's dial closes when another row's opens or another field is used (Issue #351)", async () => {
    await renderApp();
    const dismissalCell = cell(DATE, 2);
    fireEvent.click(dismissalCell);
    const dialButton = (grade: string) =>
      within(dismissalCell).getByRole("button", { name: `下校（${grade}）を時計盤で選ぶ` });
    const overlays = () => document.querySelectorAll<HTMLElement>(".cell-clock-overlay");
    fireEvent.click(dialButton("1年"));
    expect(overlays()).toHaveLength(1);
    fireEvent.click(within(overlays()[0] as HTMLElement).getByRole("button", { name: "16時" }));
    // The mouse's way: the press closes the first row's dial and
    // the click opens the second row's. The first row keeps the
    // time already picked.
    fireEvent.pointerDown(dialButton("2年"), { button: 0 });
    expect(overlays()).toHaveLength(0);
    fireEvent.click(dialButton("2年"));
    expect(overlays()).toHaveLength(1);
    expect(dialButton("1年")).toHaveAttribute("aria-expanded", "false");
    expect(dialButton("2年")).toHaveAttribute("aria-expanded", "true");
    expect(within(dismissalCell).getByLabelText("下校（1年）")).toHaveValue("16:00");
    // The row's own field and button leave its dial open.
    const own = within(dismissalCell).getByLabelText("下校（2年）");
    fireEvent.pointerDown(own, { button: 0 });
    act(() => own.focus());
    expect(overlays()).toHaveLength(1);
    fireEvent.pointerDown(dialButton("2年"), { button: 0 });
    expect(overlays()).toHaveLength(1);
    // The keyboard's way: the focus moving to another row closes
    // it, and the focus stays where it went.
    act(() => dialButton("1年").focus());
    expect(overlays()).toHaveLength(0);
    expect(document.activeElement).toBe(dialButton("1年"));
  });

  describe("saving a time cell on an outside press (Issue #194)", () => {
    const outsidePress = () =>
      fireEvent.pointerDown(document.body, { button: 0, pointerType: "mouse" });

    it("a typed time is saved when the press lands outside the cell", async () => {
      const { calls } = await renderApp();
      const dismissalCell = cell(DATE, 2);
      fireEvent.click(dismissalCell);
      const input = within(dismissalCell).getByLabelText("下校（1年）");
      fireEvent.change(input, { target: { value: "15:20" } });
      outsidePress();
      await waitFor(() => expect(calls.setDailyValue).toHaveLength(1));
      expect(calls.setDailyValue[0]).toMatchObject({
        date: DATE,
        itemDefinitionId: "item-dismissal",
        value: "15:20",
      });
      // The editor closed once the value landed…
      await waitFor(() =>
        expect(within(dismissalCell).queryByLabelText("下校（1年）")).not.toBeInTheDocument(),
      );
      // …and reopening shows the saved value.
      fireEvent.click(dismissalCell);
      expect(within(dismissalCell).getByLabelText("下校（1年）")).toHaveValue("15:20");
    });

    it("every changed field of a multi-field cell is saved", async () => {
      const { calls } = await renderApp();
      const dismissalCell = cell(DATE, 2);
      fireEvent.click(dismissalCell);
      fireEvent.change(within(dismissalCell).getByLabelText("下校（1年）"), {
        target: { value: "15:20" },
      });
      fireEvent.change(within(dismissalCell).getByLabelText("下校（2年）"), {
        target: { value: "15:30" },
      });
      outsidePress();
      await waitFor(() => expect(calls.setDailyValue).toHaveLength(2));
      expect(calls.setDailyValue.map((c) => c.value)).toEqual(["15:20", "15:30"]);
    });

    it("a time picked on the dial is saved by an outside press", async () => {
      const { calls } = await renderApp();
      const dismissalCell = cell(DATE, 2);
      fireEvent.click(dismissalCell);
      fireEvent.click(
        within(dismissalCell).getByRole("button", { name: "下校（1年）を時計盤で選ぶ" }),
      );
      const overlay = document.querySelector(".cell-clock-overlay");
      if (!overlay) throw new Error("the dial did not open");
      const dial = within(overlay as HTMLElement);
      fireEvent.click(dial.getByRole("button", { name: "16時" }));
      fireEvent.click(dial.getByRole("button", { name: "30分" }));
      outsidePress();
      await waitFor(() => expect(calls.setDailyValue).toHaveLength(1));
      expect(calls.setDailyValue[0]).toMatchObject({ value: "16:30" });
    });

    it("an untouched time cell closes without a save", async () => {
      const { calls } = await renderApp();
      const dismissalCell = cell(DATE, 2);
      fireEvent.click(dismissalCell);
      expect(within(dismissalCell).getByLabelText("下校（1年）")).toBeInTheDocument();
      outsidePress();
      await waitFor(() =>
        expect(within(dismissalCell).queryByLabelText("下校（1年）")).not.toBeInTheDocument(),
      );
      expect(calls.setDailyValue).toHaveLength(0);
      expect(calls.deleteDailyValue).toHaveLength(0);
    });

    it("an invalid time keeps the cell open with its notice, and Esc still discards", async () => {
      const { calls } = await renderApp();
      const dismissalCell = cell(DATE, 2);
      fireEvent.click(dismissalCell);
      const input = within(dismissalCell).getByLabelText("下校（1年）");
      fireEvent.change(input, { target: { value: "25:00" } });
      outsidePress();
      // The notice appears and the editor stays open — the
      // decision (a) for Issue #194's 論点1: never drop silently.
      await waitFor(() =>
        expect(
          within(dismissalCell).getByText("時刻は HH:MM の形で入力してください"),
        ).toBeInTheDocument(),
      );
      expect(within(dismissalCell).getByLabelText("下校（1年）")).toBeInTheDocument();
      expect(calls.setDailyValue).toHaveLength(0);
      fireEvent.keyDown(input, { key: "Escape" });
      expect(within(dismissalCell).queryByLabelText("下校（1年）")).not.toBeInTheDocument();
      expect(calls.setDailyValue).toHaveLength(0);
    });

    it("Esc discards a typed time without saving", async () => {
      const { calls } = await renderApp();
      const dismissalCell = cell(DATE, 2);
      fireEvent.click(dismissalCell);
      const input = within(dismissalCell).getByLabelText("下校（1年）");
      fireEvent.change(input, { target: { value: "15:20" } });
      fireEvent.keyDown(input, { key: "Escape" });
      expect(within(dismissalCell).queryByLabelText("下校（1年）")).not.toBeInTheDocument();
      expect(calls.setDailyValue).toHaveLength(0);
    });

    it("moving to another cell saves the time first", async () => {
      const { calls } = await renderApp();
      const dismissalCell = cell(DATE, 2);
      fireEvent.click(dismissalCell);
      fireEvent.change(within(dismissalCell).getByLabelText("下校（1年）"), {
        target: { value: "15:20" },
      });
      const eventsCell = cell("2026-11-17", 0);
      fireEvent.pointerDown(eventsCell, { button: 0, pointerType: "mouse" });
      fireEvent.click(eventsCell);
      await waitFor(() => expect(calls.setDailyValue).toHaveLength(1));
      expect(calls.setDailyValue[0]).toMatchObject({ value: "15:20" });
      await waitFor(() =>
        expect(within(eventsCell).getByLabelText(/行事の入力/)).toBeInTheDocument(),
      );
    });

    it("a time range is saved by an outside press", async () => {
      const { calls } = await renderApp("Admin", "staff-9", { withRange: true });
      const rangeCell = cell(DATE, 3);
      fireEvent.click(rangeCell);
      fireEvent.change(within(rangeCell).getByLabelText("時間帯 開始"), {
        target: { value: "09:00" },
      });
      fireEvent.change(within(rangeCell).getByLabelText("時間帯 終了"), {
        target: { value: "10:00" },
      });
      outsidePress();
      await waitFor(() => expect(calls.setDailyValue).toHaveLength(1));
      expect(calls.setDailyValue[0]).toMatchObject({
        itemDefinitionId: "item-range",
        value: { startsAt: "09:00", endsAt: "10:00" },
      });
    });

    it("a range whose end is not after its start keeps the cell open", async () => {
      const { calls } = await renderApp("Admin", "staff-9", { withRange: true });
      const rangeCell = cell(DATE, 3);
      fireEvent.click(rangeCell);
      fireEvent.change(within(rangeCell).getByLabelText("時間帯 開始"), {
        target: { value: "10:00" },
      });
      fireEvent.change(within(rangeCell).getByLabelText("時間帯 終了"), {
        target: { value: "09:00" },
      });
      outsidePress();
      await waitFor(() =>
        expect(
          within(rangeCell).getByText("終了は開始より後の時刻にしてください"),
        ).toBeInTheDocument(),
      );
      expect(within(rangeCell).getByLabelText("時間帯 開始")).toBeInTheDocument();
      expect(calls.setDailyValue).toHaveLength(0);
    });
  });

  it("a saved time does not shadow a newer value on the next read", async () => {
    const { calls, state } = await renderApp();
    const dismissalCell = cell(DATE, 2);
    fireEvent.click(dismissalCell);
    const first = within(dismissalCell).getByLabelText("下校（1年）");
    fireEvent.change(first, { target: { value: "15:20" } });
    fireEvent.keyDown(first, { key: "Enter" });
    await waitFor(() => expect(calls.setDailyValue).toHaveLength(1));
    // Another person's write lands before the next save re-reads
    // the range: the cell must show that value, not the draft
    // this person typed earlier (PR #75 review, 推奨 4).
    const stored = state.daily
      .get(DATE)
      ?.find((v) => v.itemDefinitionId === "item-dismissal" && v.targetRef?.id === "grade-1");
    if (!stored) throw new Error("stored dismissal value not found");
    stored.valueTime = "16:00";
    const second = within(cell(DATE, 2)).getByLabelText("下校（2年）");
    fireEvent.change(second, { target: { value: "15:30" } });
    fireEvent.keyDown(second, { key: "Enter" });
    await waitFor(() => expect(calls.setDailyValue).toHaveLength(2));
    await waitFor(() =>
      expect(within(cell(DATE, 2)).getByLabelText("下校（1年）")).toHaveValue("16:00"),
    );
  });

  it("a 403 on a daily write puts the choice back and says so", async () => {
    const { calls, control } = await renderApp();
    control.failSetDailyValue = new ForbiddenError();
    const lunchCell = cell(DATE, 1);
    fireEvent.click(lunchCell);
    const group = within(lunchCell).getByRole("group", { name: "給食" });
    expect(within(group).getByRole("button", { name: "×" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(within(group).getByRole("button", { name: "○" }));
    await waitFor(() => expect(calls.setDailyValue).toHaveLength(1));
    await waitFor(() =>
      expect(within(cell(DATE, 1)).getByRole("alert")).toHaveTextContent(/権限がありません/),
    );
    const after = within(cell(DATE, 1)).getByRole("group", { name: "給食" });
    expect(within(after).getByRole("button", { name: "×" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(after).getByRole("button", { name: "○" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });
});

describe("a Viewer's screen (Issue #35)", () => {
  it("starts no daily input, and only their own absence entries", async () => {
    const { calls } = await renderApp("Viewer", "staff-1", {
      withMovement: true,
      withLeave: true,
    });
    // Daily-value cells stay read-only text.
    const lunchCell = cell(DATE, 1);
    fireEvent.click(lunchCell);
    expect(within(lunchCell).queryByLabelText("給食")).not.toBeInTheDocument();

    // The event column takes nothing from a Viewer (Issue #174:
    // events only there, and a Viewer enters no events); their
    // own leave is entered from the leave column (Issue #217:
    // the staff-movement column no longer takes leave).
    const eventsCell = cell(DATE, 0);
    fireEvent.click(eventsCell);
    expect(within(eventsCell).queryByLabelText(/行事の入力/)).not.toBeInTheDocument();
    const leaveCell = cell(DATE, 4);
    fireEvent.click(leaveCell);
    // Their own name is already in the input; saving makes their
    // leave, as tentative.
    const input = within(leaveCell).getByLabelText(/休暇の入力/);
    expect(input).toHaveValue("田中一郎");
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createAbsence).toHaveLength(1));
    expect(calls.createAbsence[0]?.absence).toMatchObject({
      staffId: "staff-1",
      kind: "leave",
      certainty: "tentative",
    });
    expect(calls.createEvent).toHaveLength(0);
    // Other people's entries carry no controls: the line is not
    // even a button.
    expect(
      within(cell(DATE, 0)).queryByRole("button", { name: /職員会議/ }),
    ).not.toBeInTheDocument();
  });
});

describe("the development adapter's writes (Issue #35)", () => {
  it("a saved event, absence and daily value are what the next range shows", async () => {
    const { createDevApi } = await import("../src/devAdapter");
    const api = createDevApi();
    await api.createEvent({
      event: {
        id: "ev-new",
        kind: "event",
        kindLabel: null,
        title: "運動会",
        datePrecision: "day",
        startsOn: DATE,
        endsOn: DATE,
        time: null,
        locationId: null,
        locationText: null,
        description: null,
        certainty: "confirmed",
        visibility: "staff_only",
        targets: [],
        impacts: [],
        assignees: [],
      },
    });
    await api.createAbsence({
      absence: {
        id: "abs-new",
        staffId: "teacher-3",
        fromDate: DATE,
        toDate: DATE,
        time: { kind: "all_day" },
        kind: "leave",
        certainty: "confirmed",
        purpose: null,
        note: null,
        subdivisionKey: null,
      },
    });
    await api.setDailyValue({
      date: DATE,
      itemDefinitionId: "item-dismissal",
      target: { axis: "grade", id: "grade-1" },
      value: "16:00",
    });
    const range = await api.getRange({ from: DATE, to: DATE, viewId: "view-month-staff" });
    const day = range.days[0] as RangeDayData;
    expect(day.events.map((e) => e["title"])).toContain("運動会");
    expect(day.absences.map((a) => a["staffId"])).toContain("teacher-3");
    expect(
      day.dailyValues.find(
        (v) => v.itemDefinitionId === "item-dismissal" && v.targetRef?.id === "grade-1",
      )?.valueTime,
    ).toBe("16:00");
    // The fixture's own leave is there too, holder-led.
    const nov13 = await api.getRange({
      from: "2026-11-13",
      to: "2026-11-13",
      viewId: "view-month-staff",
    });
    expect(nov13.days[0]?.absences).toHaveLength(1);
    expect(nov13.days[0]?.absences[0]).toMatchObject({ kind: "leave", staffId: "teacher-2" });
  });
});

describe("closing the cell editor (Issue #173)", () => {
  it("Esc closes the editor and returns the focus to the cell", async () => {
    await renderApp();
    const eventsCell = cell(DATE, 0);
    fireEvent.click(eventsCell);
    const input = within(eventsCell).getByLabelText(/行事の入力/);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(within(eventsCell).queryByLabelText(/行事の入力/)).not.toBeInTheDocument();
    expect(document.activeElement).toBe(eventsCell);
  });

  it("a press outside the cell closes the editor and drops the draft", async () => {
    await renderApp();
    const eventsCell = cell(DATE, 0);
    fireEvent.click(eventsCell);
    const input = within(eventsCell).getByLabelText(/行事の入力/);
    fireEvent.change(input, { target: { value: "下書き" } });
    fireEvent.pointerDown(document.body, { button: 0, pointerType: "mouse" });
    expect(within(eventsCell).queryByLabelText(/行事の入力/)).not.toBeInTheDocument();
    // Reopening starts from an empty draft: the dropped text is gone.
    fireEvent.click(eventsCell);
    expect(within(eventsCell).getByLabelText(/行事の入力/)).toHaveValue("");
  });

  it("a press on a non-cell area inside the app content closes the editor (Issue #176 review)", async () => {
    // The content wrapper carries tabindex -1 (the sidebar's Esc
    // returns the focus to it); a press there is a press outside
    // the editor and must close it, like a press on the body.
    // Only a press on another cell (tabindex 0) is left to the
    // click that follows it.
    await renderApp();
    const eventsCell = cell(DATE, 0);
    fireEvent.click(eventsCell);
    expect(within(eventsCell).getByLabelText(/行事の入力/)).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByText("その月の未定"), { button: 0, pointerType: "mouse" });
    expect(within(eventsCell).queryByLabelText(/行事の入力/)).not.toBeInTheDocument();
  });

  it("clicking another cell moves the editor there", async () => {
    await renderApp();
    const first = cell(DATE, 0);
    const second = cell("2026-11-17", 0);
    fireEvent.click(first);
    expect(within(first).getByLabelText(/行事の入力/)).toBeInTheDocument();
    fireEvent.click(second);
    expect(within(first).queryByLabelText(/行事の入力/)).not.toBeInTheDocument();
    expect(within(second).getByLabelText(/行事の入力/)).toBeInTheDocument();
  });

  it("pressing another cell does not close the editor before its click lands", async () => {
    // A real mouse press fires pointerdown before click. Closing
    // on the pointerdown re-renders the table mid-press and the
    // browser retargets the click to the row, so the pressed cell
    // never activates (found in a real browser, PR #179 review).
    // The press alone must leave the editor open; the click that
    // follows is what moves it.
    await renderApp();
    const first = cell(DATE, 0);
    const second = cell("2026-11-17", 0);
    fireEvent.click(first);
    expect(within(first).getByLabelText(/行事の入力/)).toBeInTheDocument();
    fireEvent.pointerDown(second, { button: 0, pointerType: "mouse" });
    expect(within(first).getByLabelText(/行事の入力/)).toBeInTheDocument();
    fireEvent.click(second);
    expect(within(first).queryByLabelText(/行事の入力/)).not.toBeInTheDocument();
    expect(within(second).getByLabelText(/行事の入力/)).toBeInTheDocument();
  });

  it("pressing the table wrap itself (its scrollbar) keeps the editor open", async () => {
    await renderApp();
    const eventsCell = cell(DATE, 0);
    fireEvent.click(eventsCell);
    expect(within(eventsCell).getByLabelText(/行事の入力/)).toBeInTheDocument();
    const wrap = eventsCell.closest(".rows-table-wrap");
    expect(wrap).not.toBeNull();
    fireEvent.pointerDown(wrap as Element, { button: 0, pointerType: "mouse" });
    expect(within(eventsCell).getByLabelText(/行事の入力/)).toBeInTheDocument();
  });

  it("an Enter that opens nothing closes the editor", async () => {
    const { calls } = await renderApp("Admin", "staff-9", {
      withMovement: true,
      withLeave: true,
    });
    const leaveCell = cell(DATE, 4);
    fireEvent.click(leaveCell);
    const input = within(leaveCell).getByLabelText(/休暇の入力/);
    fireEvent.change(input, { target: { value: "外部講師" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createEvent).toHaveLength(1));
    // A name matching nobody is kept as free text and opens
    // neither the popover nor the modal: the turn ends here.
    await waitFor(() =>
      expect(within(leaveCell).queryByLabelText(/休暇の入力/)).not.toBeInTheDocument(),
    );
  });

  it("a press inside the quick-entry popover keeps the editor; closing the popover ends the turn", async () => {
    const { calls } = await renderApp();
    const eventsCell = cell(DATE, 0);
    fireEvent.click(eventsCell);
    const input = within(eventsCell).getByLabelText(/行事の入力/);
    fireEvent.change(input, { target: { value: "運動会" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createEvent).toHaveLength(1));
    const dialog = await screen.findByRole("dialog", { name: /クイック入力/ });
    fireEvent.pointerDown(dialog, { button: 0, pointerType: "mouse" });
    expect(within(eventsCell).getByLabelText(/行事の入力/)).toBeInTheDocument();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(within(eventsCell).queryByLabelText(/行事の入力/)).not.toBeInTheDocument();
  });
});

describe("role entry in a cell (Issue #204)", () => {
  async function typeRoleName() {
    const fake = await renderApp("Admin", "staff-9", { withMovement: true, withRoles: true });
    const moveCell = cell(DATE, 3);
    fireEvent.click(moveCell);
    const input = within(moveCell).getByLabelText(/職員動静の入力/);
    fireEvent.change(input, { target: { value: "教務主任" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const panel = await waitFor(() => {
      const el = document.querySelector(".role-pick");
      if (!el) throw new Error("the role picker did not open");
      return el as HTMLElement;
    });
    return { fake, panel: within(panel) };
  }

  it("offers the day's holder first, pre-checked, and saves the absence under the role", async () => {
    const { fake, panel } = await typeRoleName();
    // The single holder is marked 担当 and starts checked
    // (decision E); the other roster member is offered too.
    const holder = panel.getByLabelText(/田中一郎/);
    expect(holder).toBeChecked();
    expect(holder.closest("label")?.textContent).toContain("（担当）");
    expect(panel.getByLabelText(/佐藤花/)).not.toBeChecked();
    fireEvent.click(panel.getByRole("button", { name: "参加者で登録する" }));
    await waitFor(() => expect(fake.calls.createAbsence).toHaveLength(1));
    const absence = fake.calls.createAbsence[0]?.absence as Record<string, unknown>;
    expect(absence).toMatchObject({
      staffId: "staff-1",
      kind: "business_trip",
      roleId: "role-1",
      fromDate: DATE,
      toDate: DATE,
    });
    expect(typeof absence["groupId"]).toBe("string");
    expect(fake.calls.createEvent).toHaveLength(0);
  });

  it("saving several participants writes one absence each under one group", async () => {
    const { fake, panel } = await typeRoleName();
    fireEvent.click(panel.getByLabelText(/佐藤花/));
    fireEvent.click(panel.getByRole("button", { name: "参加者で登録する" }));
    await waitFor(() => expect(fake.calls.createAbsence).toHaveLength(2));
    const groups = fake.calls.createAbsence.map(
      (c) => (c.absence as Record<string, unknown>)["groupId"],
    );
    expect(groups[0]).toBe(groups[1]);
    expect(fake.calls.createAbsence.map((c) => c.absence["staffId"])).toEqual([
      "staff-1",
      "staff-2",
    ]);
  });

  it("「まだ決めない」 saves an event whose assignee is the role itself", async () => {
    const { fake, panel } = await typeRoleName();
    fireEvent.click(panel.getByRole("button", { name: "まだ決めない" }));
    await waitFor(() => expect(fake.calls.createEvent).toHaveLength(1));
    expect(fake.calls.createEvent[0]?.event).toMatchObject({
      title: "教務主任",
      assignees: [{ kind: "role", roleId: "role-1", role: "出張者" }],
    });
    expect(fake.calls.createAbsence).toHaveLength(0);
    // The cell reads the entry by the role's name.
    await waitFor(() => expect(within(cell(DATE, 3)).getByText("教務主任")).toBeInTheDocument());
  });

  it("a leave entry never offers roles (decision C)", async () => {
    const { calls } = await renderApp("Admin", "staff-9", {
      withMovement: true,
      withRoles: true,
      withLeave: true,
    });
    // Leave is entered from the leave column (Issue #217).
    const leaveCell = cell(DATE, 4);
    fireEvent.click(leaveCell);
    const input = within(leaveCell).getByLabelText(/休暇の入力/);
    fireEvent.change(input, { target: { value: "教務主任" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createEvent).toHaveLength(1));
    expect(document.querySelector(".role-pick")).not.toBeInTheDocument();
    expect(calls.createEvent[0]?.event).toMatchObject({
      assignees: [{ kind: "free_text", name: "教務主任", role: "取得者" }],
    });
  });
});

describe("the roster checklist of a name input (Issues #341, #349)", () => {
  const MOVEMENT = 3;
  const LEAVE = 4;

  async function openCell(columnIndex: number, role = "Admin", teacherId = "staff-9") {
    const fake = await renderApp(role, teacherId, {
      withMovement: true,
      withLeave: true,
      withRoles: true,
    });
    const td = cell(DATE, columnIndex);
    fireEvent.click(td);
    const input = within(td).getByLabelText(/の入力（/) as HTMLInputElement;
    return { ...fake, td, input };
  }

  // The list floats at the page root (Issue #349), outside the
  // cell whose input it belongs to.
  const overlay = () => document.querySelector<HTMLElement>("body > .cell-roster-overlay");
  const list = () => screen.queryByRole("list", { name: "名簿から選ぶ" });
  const names = () => {
    const el = overlay();
    return el
      ? within(el)
          .queryAllByRole("checkbox")
          .map((b) => b.closest("label")?.textContent)
      : [];
  };
  const box = (name: string) => {
    const el = overlay();
    if (!el) throw new Error("the roster is not open");
    return within(el).getByRole("checkbox", { name });
  };

  it("stands from the first input of an absence kind, and only for a name", async () => {
    const { td } = await openCell(MOVEMENT);
    expect(list()).toBeInTheDocument();
    expect(names()).toEqual(expect.arrayContaining(["田中一郎", "佐藤花"]));
    fireEvent.click(within(td).getByRole("button", { name: "件名のみ" }));
    expect(list()).not.toBeInTheDocument();
    fireEvent.click(within(td).getByRole("button", { name: "出張者の名前" }));
    expect(list()).toBeInTheDocument();
  });

  it("does not stand for an event kind", async () => {
    await openCell(0);
    expect(list()).not.toBeInTheDocument();
  });

  it("Enter registers the checked person, and the popover opens on the purpose step", async () => {
    const { calls, input } = await openCell(MOVEMENT);
    fireEvent.click(box("佐藤花"));
    fireEvent.keyDown(input, { key: "Enter" });
    const dialog = await screen.findByRole("dialog", { name: "佐藤花のクイック入力" });
    expect(within(dialog).getByRole("button", { name: /用務/ })).toHaveAttribute(
      "aria-current",
      "step",
    );
    expect(calls.createAbsence).toHaveLength(1);
    expect(calls.createAbsence[0]?.absence).toMatchObject({
      staffId: "staff-2",
      kind: "business_trip",
      fromDate: DATE,
      toDate: DATE,
    });
    expect(calls.createEvent).toHaveLength(0);
    // The cell's list gives way to the popover.
    expect(list()).not.toBeInTheDocument();
  });

  it("Enter on a checkbox registers too, once", async () => {
    const { calls } = await openCell(LEAVE);
    fireEvent.click(box("田中一郎"));
    fireEvent.keyDown(box("田中一郎"), { key: "Enter" });
    await screen.findByRole("dialog", { name: /クイック入力/ });
    expect(calls.createAbsence).toHaveLength(1);
    expect(calls.createAbsence[0]?.absence).toMatchObject({ staffId: "staff-1", kind: "leave" });
  });

  it("holds one person: another check switches, the same one stays", async () => {
    const { calls } = await openCell(MOVEMENT);
    fireEvent.click(box("田中一郎"));
    fireEvent.click(box("佐藤花"));
    expect(box("佐藤花")).toBeChecked();
    expect(box("田中一郎")).not.toBeChecked();
    fireEvent.click(box("佐藤花"));
    expect(box("佐藤花")).toBeChecked();
    // A check alone saves nothing.
    expect(calls.createAbsence).toHaveLength(0);
  });

  it("typing narrows the list, and a check clears the typed text", async () => {
    const { input } = await openCell(MOVEMENT);
    const all = names();
    fireEvent.change(input, { target: { value: "佐藤" } });
    expect(names()).toEqual(["佐藤花"]);
    fireEvent.click(box("佐藤花"));
    expect(input).toHaveValue("");
    expect(names()).toEqual(all);
    expect(box("佐藤花")).toBeChecked();
  });

  it("typing drops the check, and the typed name is what Enter saves", async () => {
    const { calls, input } = await openCell(MOVEMENT);
    fireEvent.click(box("佐藤花"));
    fireEvent.change(input, { target: { value: "佐" } });
    expect(box("佐藤花")).not.toBeChecked();
    fireEvent.change(input, { target: { value: "外部講師" } });
    expect(list()).not.toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createEvent).toHaveLength(1));
    expect(calls.createEvent[0]?.event).toMatchObject({
      assignees: [{ kind: "free_text", name: "外部講師", role: "出張者" }],
    });
    expect(calls.createAbsence).toHaveLength(0);
  });

  it("「件名のみ」 and the end of the turn drop the check", async () => {
    const { calls, td, input } = await openCell(MOVEMENT);
    fireEvent.click(box("佐藤花"));
    fireEvent.click(within(td).getByRole("button", { name: "件名のみ" }));
    // Nothing is left for an Enter to register.
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.click(within(td).getByRole("button", { name: "出張者の名前" }));
    expect(box("佐藤花")).not.toBeChecked();

    fireEvent.click(box("佐藤花"));
    fireEvent.keyDown(input, { key: "Escape" });
    expect(list()).not.toBeInTheDocument();
    fireEvent.click(td);
    expect(box("佐藤花")).not.toBeChecked();
    expect(calls.createAbsence).toHaveLength(0);
    expect(calls.createEvent).toHaveLength(0);
  });

  it("a failed save keeps the check", async () => {
    const { api, td, input } = await openCell(MOVEMENT);
    api.createAbsence = async () => {
      throw new Error("保存先に届きません");
    };
    fireEvent.click(box("佐藤花"));
    fireEvent.keyDown(input, { key: "Enter" });
    expect(await within(td).findByRole("alert")).toBeInTheDocument();
    expect(box("佐藤花")).toBeChecked();
  });

  it("a Viewer is offered only themselves", async () => {
    const { calls, input } = await openCell(LEAVE, "Viewer", "staff-1");
    expect(input).toHaveValue("田中一郎");
    fireEvent.change(input, { target: { value: "" } });
    expect(names()).toEqual(["田中一郎"]);
    fireEvent.click(box("田中一郎"));
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.createAbsence).toHaveLength(1));
    expect(calls.createAbsence[0]?.absence).toMatchObject({
      staffId: "staff-1",
      certainty: "tentative",
    });
  });

  it("floats at the page root, never inside the cell (Issue #349)", async () => {
    const { td } = await openCell(MOVEMENT);
    expect(overlay()).toContainElement(list());
    expect(td.querySelector(".quick-roster")).toBeNull();
    expect(document.querySelectorAll(".quick-roster")).toHaveLength(1);
  });

  it("draws no empty frame when nobody matches", async () => {
    const { input } = await openCell(MOVEMENT);
    fireEvent.change(input, { target: { value: "外部講師" } });
    expect(overlay()).toBeNull();
    fireEvent.change(input, { target: { value: "" } });
    expect(overlay()).toBeInTheDocument();
  });

  it("a press on the list keeps the editor and the list open", async () => {
    const { td } = await openCell(MOVEMENT);
    fireEvent.pointerDown(box("佐藤花"), { button: 0, pointerType: "mouse" });
    fireEvent.click(box("佐藤花"));
    expect(within(td).getByLabelText(/の入力（/)).toBeInTheDocument();
    expect(box("佐藤花")).toBeChecked();
  });

  it("Esc in the list closes it alone; typing or pressing the input reopens it", async () => {
    const { td, input } = await openCell(MOVEMENT);
    fireEvent.click(box("佐藤花"));
    box("佐藤花").focus();
    fireEvent.keyDown(box("佐藤花"), { key: "Escape" });
    expect(list()).not.toBeInTheDocument();
    expect(within(td).getByLabelText(/の入力（/)).toBe(input);
    expect(document.activeElement).toBe(input);

    // The check outlives the closed list.
    fireEvent.click(input);
    expect(box("佐藤花")).toBeChecked();
    box("佐藤花").focus();
    fireEvent.keyDown(box("佐藤花"), { key: "Escape" });
    fireEvent.change(input, { target: { value: "田" } });
    expect(names()).toEqual(["田中一郎"]);

    // Esc in the input ends the cell's turn, as ever.
    fireEvent.keyDown(input, { key: "Escape" });
    expect(list()).not.toBeInTheDocument();
    expect(input).not.toBeInTheDocument();
  });

  it("Tab steps from the input into the list and cycles there", async () => {
    const { input } = await openCell(MOVEMENT);
    const boxes = within(overlay() as HTMLElement).getAllByRole("checkbox");
    fireEvent.keyDown(input, { key: "Tab" });
    expect(document.activeElement).toBe(boxes[0]);
    fireEvent.keyDown(boxes[0] as HTMLElement, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(boxes[boxes.length - 1]);
    fireEvent.keyDown(boxes[boxes.length - 1] as HTMLElement, { key: "Tab" });
    expect(document.activeElement).toBe(boxes[0]);
  });

  it("a scroll closes the list only when it moved the input", async () => {
    const { td, input } = await openCell(MOVEMENT);
    // The list's own scrolling, or the scroll that brought the
    // input into view before the list was placed.
    fireEvent.scroll(list() as HTMLElement);
    expect(list()).toBeInTheDocument();
    const editor = td.querySelector(".entry-editor") as HTMLElement;
    editor.getBoundingClientRect = () => new DOMRect(0, -120, 200, 60);
    fireEvent.scroll(document);
    expect(list()).not.toBeInTheDocument();
    expect(input).toBeInTheDocument();
  });

  it("a press elsewhere in the cell closes the list, and a press outside ends the turn", async () => {
    const { td, input } = await openCell(MOVEMENT);
    fireEvent.pointerDown(td, { button: 0, pointerType: "mouse" });
    expect(list()).not.toBeInTheDocument();
    expect(input).toBeInTheDocument();
    fireEvent.pointerDown(document.body, { button: 0, pointerType: "mouse" });
    expect(input).not.toBeInTheDocument();
  });

  it("gives way to the participant choice of a role, and comes back after it", async () => {
    const { input } = await openCell(MOVEMENT);
    fireEvent.change(input, { target: { value: "教務主任" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.change(input, { target: { value: "" } });
    expect(document.querySelector(".role-pick")).toBeInTheDocument();
    expect(list()).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "やめる" }));
    expect(list()).toBeInTheDocument();
  });
});
