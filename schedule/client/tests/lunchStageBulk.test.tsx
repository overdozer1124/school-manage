import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { ScheduleApi } from "../src/api";
import type { CellEditorContext } from "../src/cells";
import { gradeStageGroups } from "../src/lib";
import { RowsTable } from "../src/RowsTable";
import { createUndoableApi } from "../src/undo";
import type {
  BootstrapData,
  DailyValueData,
  ItemDefinitionData,
  MasterEntry,
  RangeData,
  TargetRefData,
  ViewDefinitionData,
} from "../src/types";

afterEach(cleanup);

/**
 * 給食's 課程 一括指定 and the few-choice buttons (Issue #319):
 * the 課程 headings of a grade-axis item come from the grade
 * master's own stage data, not from the grades' positions; on
 * 給食 each heading carries an 一括指定 that writes the chosen
 * value to every grade of the 課程 in turn, through the per-grade
 * save, gathered into one undo entry; a write that fails stops
 * the run and says how far it got. A symbol item with three
 * choices or fewer (基本に従う / （なし） counted) is chosen with
 * buttons; more stay a drop-down.
 */

const DATE = "2026-11-16";

const LUNCH: ItemDefinitionData = {
  id: "item-lunch",
  key: "lunch",
  name: "給食",
  valueType: "symbol",
  targetGroupId: null,
  targetPlatformAxis: "grade",
  granularity: "day",
  defaultVisibility: "staff_only",
  sort: 1,
  options: [
    { id: "opt-yes", code: "yes", label: "○", sort: 1 },
    { id: "opt-no", code: "no", label: "×", sort: 2 },
  ],
} as ItemDefinitionData;

const DISMISSAL: ItemDefinitionData = {
  id: "item-dismissal",
  key: "dismissal",
  name: "下校時刻",
  valueType: "time",
  targetGroupId: null,
  targetPlatformAxis: "grade",
  granularity: "day",
  defaultVisibility: "staff_only",
  sort: 2,
  options: [],
} as ItemDefinitionData;

const WEATHER: ItemDefinitionData = {
  id: "item-weather",
  key: "weather",
  name: "天気",
  valueType: "symbol",
  targetGroupId: null,
  targetPlatformAxis: null,
  granularity: "day",
  defaultVisibility: "staff_only",
  sort: 3,
  options: [
    { id: "opt-sun", code: "sun", label: "晴", sort: 1 },
    { id: "opt-cloud", code: "cloud", label: "曇", sort: 2 },
    { id: "opt-rain", code: "rain", label: "雨", sort: 3 },
  ],
} as ItemDefinitionData;

const STAGED_GRADES: MasterEntry[] = [
  { id: "grade-1", name: "1年", stage: "前期課程" },
  { id: "grade-2", name: "2年", stage: "前期課程" },
  { id: "grade-3", name: "3年", stage: "前期課程" },
  { id: "grade-4", name: "7年", stage: "後期課程" },
  { id: "grade-5", name: "8年", stage: "後期課程" },
];

function view(itemId: string): ViewDefinitionData {
  return {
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
        id: "col-item",
        viewDefinitionId: "view-month",
        sourceKind: "daily_item",
        itemDefinitionId: itemId,
        dutyDefinitionId: null,
        targetGroupId: null,
        groupSameValues: true,
        lineBreakParts: false,
        widthHint: null,
        sort: 1,
      },
    ],
  } as ViewDefinitionData;
}

function makeBootstrap(grades: MasterEntry[]): BootstrapData {
  return {
    school: { id: "school-1", name: "テスト学園" },
    user: { name: "山田先生" },
    schools: [{ schoolId: "school-1", name: "テスト学園", slug: "school-1" }],
    userId: "user-1",
    teacherId: "staff-1",
    role: "Editor",
    permissions: ["view.read", "daily.write"],
    views: [],
    itemDefinitions: [LUNCH, DISMISSAL, WEATHER],
    targetGroups: [],
    kindTemplates: [],
    dutyDefinitions: [],
    locations: [],
    badges: [],
    absenceSubdivisions: [],
    leaveSlots: [],
    inputOpener: "popover",
    masters: { staff: [{ id: "staff-1", name: "山田" }], grades, dayPatterns: [] },
  } as unknown as BootstrapData;
}

/** A stateful stand-in for the platform's daily values: one
 *  row per date / item / target, written and cleared as the
 *  real relay does, with a grade whose write can be made to
 *  fail. */
class Store {
  rows = new Map<string, DailyValueData>();
  writes: { kind: "set" | "delete"; target: string | null; value?: unknown }[] = [];
  failFor: string | null = null;
  seq = 0;

  constructor(
    private bootstrap: BootstrapData,
    private viewDef: ViewDefinitionData,
  ) {}

  private key(itemId: string, target: TargetRefData | null): string {
    return `${itemId}|${target?.id ?? ""}`;
  }

  put(itemId: string, targetId: string | null, code: string) {
    const target = targetId ? ({ axis: "grade", id: targetId } as TargetRefData) : null;
    this.rows.set(this.key(itemId, target), this.row(itemId, target, code));
  }

  private row(itemId: string, target: TargetRefData | null, code: string): DailyValueData {
    const item = this.bootstrap.itemDefinitions.find((i) => i.id === itemId);
    this.seq += 1;
    return {
      id: `dv-${this.seq}`,
      date: DATE,
      itemDefinitionId: itemId,
      targetId: null,
      targetRef: target,
      slot: "all_day",
      valueText: null,
      valueTime: null,
      valueTimeEnd: null,
      valueNumber: null,
      valueBoolean: null,
      valueOptionId: item?.options.find((o) => o.code === code)?.id ?? null,
      valuePersonId: null,
      textColor: null,
      bold: false,
      badgeId: null,
    } as DailyValueData;
  }

  /** The option code standing for a grade, or "" for none. */
  codeOf(itemId: string, targetId: string | null): string {
    const target = targetId ? ({ axis: "grade", id: targetId } as TargetRefData) : null;
    const row = this.rows.get(this.key(itemId, target));
    const item = this.bootstrap.itemDefinitions.find((i) => i.id === itemId);
    return item?.options.find((o) => o.id === row?.valueOptionId)?.code ?? "";
  }

  range(): RangeData {
    return {
      view: this.viewDef,
      from: DATE,
      to: DATE,
      days: [
        {
          date: DATE,
          day: {
            date: DATE,
            dayType: "class_day",
            dayTypeLabel: null,
            dayScheduleId: null,
            weekdaySwap: null,
            note: null,
            source: "default",
          },
          holidays: [],
          events: [],
          absences: [],
          entryOrder: [],
          dailyValues: [...this.rows.values()],
          dutyAssignments: [],
        },
      ],
      undecided: [],
      eventValues: [],
      conflicts: [],
      monthNotes: [],
    } as unknown as RangeData;
  }

  api: ScheduleApi = {
    getBootstrap: async () => this.bootstrap,
    getRange: async () => this.range(),
    setDailyValue: async (input: Parameters<ScheduleApi["setDailyValue"]>[0]) => {
      if (this.failFor !== null && input.target?.id === this.failFor) {
        throw new Error("サーバーが応答しません");
      }
      this.writes.push({ kind: "set", target: input.target?.id ?? null, value: input.value });
      this.rows.set(
        this.key(input.itemDefinitionId, input.target ?? null),
        this.row(input.itemDefinitionId, input.target ?? null, String(input.value)),
      );
      return {};
    },
    deleteDailyValue: async (input: Parameters<ScheduleApi["deleteDailyValue"]>[0]) => {
      if (this.failFor !== null && input.target?.id === this.failFor) {
        throw new Error("サーバーが応答しません");
      }
      this.writes.push({ kind: "delete", target: input.target?.id ?? null });
      this.rows.delete(this.key(input.itemDefinitionId, input.target ?? null));
      return { deleted: true as const };
    },
  } as unknown as ScheduleApi;
}

/** The rows table over the store, re-reading it after each
 *  landed write as the app does. */
function Harness({
  store,
  bootstrap,
  api,
}: {
  store: Store;
  bootstrap: BootstrapData;
  api: ScheduleApi;
}) {
  const [range, setRange] = useState(() => store.range());
  const editor: CellEditorContext = {
    api,
    onSaved: () => setRange(store.range()),
    onUnauthorizedError: () => undefined,
  };
  return <RowsTable bootstrap={bootstrap} range={range} editor={editor} />;
}

function setup(
  grades: MasterEntry[],
  itemId = LUNCH.id,
  seed: (store: Store) => void = () => undefined,
  api?: (store: Store, bootstrap: BootstrapData) => ScheduleApi,
) {
  const bootstrap = makeBootstrap(grades);
  const store = new Store(bootstrap, view(itemId));
  seed(store);
  render(
    <Harness store={store} bootstrap={bootstrap} api={api ? api(store, bootstrap) : store.api} />,
  );
  return { store, bootstrap };
}

function openCell(): HTMLElement {
  const row = document.querySelector(`tr[data-date="${DATE}"]`) as HTMLElement;
  const cells = row.querySelectorAll("td");
  const cell = cells[cells.length - 1] as HTMLElement;
  fireEvent.click(cell);
  return document.querySelector(".daily-cell") as HTMLElement;
}

function bulk(panel: HTMLElement, stage: string): HTMLElement {
  return within(panel).getByRole("group", { name: `給食（${stage}を一括指定）` });
}

function pressed(group: HTMLElement): string[] {
  return within(group)
    .getAllByRole("button")
    .filter((b) => b.getAttribute("aria-pressed") === "true")
    .map((b) => b.textContent ?? "");
}

describe("lib: gradeStageGroups (Issue #319)", () => {
  const entries = (grades: MasterEntry[]) =>
    grades.map((g) => ({ id: g.id, name: String(g.name) }));

  it("groups the grades by the master's stage, in the axis's order", () => {
    const groups = gradeStageGroups(entries(STAGED_GRADES), makeBootstrap(STAGED_GRADES));
    expect(groups?.map((g) => [g.stage, g.entries.map((e) => e.id)])).toEqual([
      ["前期課程", ["grade-1", "grade-2", "grade-3"]],
      ["後期課程", ["grade-4", "grade-5"]],
    ]);
  });

  it("is null when no grade carries a stage (blank counts as none)", () => {
    const grades = [
      { id: "grade-1", name: "1年", stage: null },
      { id: "grade-2", name: "2年", stage: "  " },
      { id: "grade-3", name: "3年" },
    ];
    expect(gradeStageGroups(entries(grades), makeBootstrap(grades))).toBeNull();
  });

  it("gathers stageless grades last when only some carry a stage, and one stage's grades together", () => {
    const grades = [
      { id: "grade-1", name: "1年", stage: "前期課程" },
      { id: "grade-2", name: "2年", stage: null },
      { id: "grade-3", name: "3年", stage: "後期課程" },
      { id: "grade-4", name: "4年", stage: "前期課程" },
    ];
    const groups = gradeStageGroups(entries(grades), makeBootstrap(grades));
    expect(groups?.map((g) => [g.stage, g.entries.map((e) => e.id)])).toEqual([
      ["前期課程", ["grade-1", "grade-4"]],
      ["後期課程", ["grade-3"]],
      [null, ["grade-2"]],
    ]);
  });
});

describe("the 課程 headings follow the grade master (Issue #319)", () => {
  it("heads each 課程's grades with its own name, whatever their positions", () => {
    setup(STAGED_GRADES);
    const panel = openCell();
    const stages = [...panel.querySelectorAll(".daily-stage")].map(
      (s) => s.querySelector(".daily-stage-name")?.textContent ?? s.textContent,
    );
    // 後期課程 starts at the fourth grade here: the old rule
    // (the 7th grade) would never have shown it.
    expect(stages).toEqual(["前期課程", "後期課程"]);
    // Each grade's row stands under its own 課程's heading.
    const order = [...panel.querySelectorAll(".daily-stage-name, .daily-target-name")].map(
      (n) => n.textContent,
    );
    expect(order).toEqual([
      "基本（全校一律）",
      "前期課程",
      "1年",
      "2年",
      "3年",
      "後期課程",
      "7年",
      "8年",
    ]);
  });

  it("shows no heading and no 一括指定 for a school without 課程 data", () => {
    setup(STAGED_GRADES.map((g) => ({ id: g.id, name: g.name as string })));
    const panel = openCell();
    expect(panel.querySelector(".daily-stage")).toBeNull();
    expect(within(panel).queryByRole("group", { name: /一括指定/ })).not.toBeInTheDocument();
    // The grades' own rows stand as before.
    expect(within(panel).getByRole("group", { name: "給食（1年）" })).toBeInTheDocument();
  });

  it("puts the grades without a stage under a plain heading of their own, with no 一括指定", () => {
    setup([
      { id: "grade-1", name: "1年", stage: "前期課程" },
      { id: "grade-2", name: "2年", stage: "前期課程" },
      { id: "grade-3", name: "3年" },
    ]);
    const panel = openCell();
    const headings = [...panel.querySelectorAll(".daily-stage")];
    const names = headings.map(
      (h) => h.querySelector(".daily-stage-name")?.textContent ?? h.textContent,
    );
    expect(names).toEqual(["前期課程", "課程の指定なし"]);
    expect(within(headings[1] as HTMLElement).queryByRole("button")).not.toBeInTheDocument();
    expect(within(panel).getAllByRole("group", { name: /一括指定/ })).toHaveLength(1);
  });

  it("heads 下校時刻's grades by 課程 too, but gives it no 一括指定", () => {
    setup(STAGED_GRADES, DISMISSAL.id);
    const panel = openCell();
    expect([...panel.querySelectorAll(".daily-stage")].map((s) => s.textContent)).toEqual([
      "前期課程",
      "後期課程",
    ]);
    expect(within(panel).queryByRole("group", { name: /一括指定/ })).not.toBeInTheDocument();
    expect(within(panel).queryAllByRole("button", { name: "○" })).toHaveLength(0);
  });
});

describe("給食's 課程 一括指定 (Issue #319)", () => {
  it("writes the chosen value to each grade of the 課程 in turn, and to no other", async () => {
    const { store } = setup(STAGED_GRADES, LUNCH.id, (s) => {
      s.put(LUNCH.id, null, "yes");
      s.put(LUNCH.id, "grade-2", "no");
    });
    const panel = openCell();
    const group = bulk(panel, "前期課程");
    expect(
      within(group)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["基本に従う", "○", "×"]);
    // The grades differ (基本に従う / × / 基本に従う): none pressed.
    expect(pressed(group)).toEqual([]);
    fireEvent.click(within(group).getByRole("button", { name: "×" }));
    await waitFor(() => expect(store.writes).toHaveLength(2));
    // 2年 already held × and is left alone; 1年 and 3年 are
    // written, in the grades' order, one per-grade save each.
    expect(store.writes).toEqual([
      { kind: "set", target: "grade-1", value: "no" },
      { kind: "set", target: "grade-3", value: "no" },
    ]);
    expect(["grade-1", "grade-2", "grade-3"].map((g) => store.codeOf(LUNCH.id, g))).toEqual([
      "no",
      "no",
      "no",
    ]);
    // The 後期課程 grades and the base are untouched.
    expect(store.codeOf(LUNCH.id, "grade-4")).toBe("");
    expect(store.codeOf(LUNCH.id, null)).toBe("yes");
    // Now that every grade of the 課程 holds ×, × is pressed —
    // on the 一括指定 and on each grade's own row.
    const after = document.querySelector(".daily-cell") as HTMLElement;
    await waitFor(() => expect(pressed(bulk(after, "前期課程"))).toEqual(["×"]));
    expect(pressed(within(after).getByRole("group", { name: "給食（3年）" }))).toEqual(["×"]);
    expect(pressed(bulk(after, "後期課程"))).toEqual(["基本に従う"]);
  });

  it("基本に従う clears the grades' own values, leaving the base to show", async () => {
    const { store } = setup(STAGED_GRADES, LUNCH.id, (s) => {
      s.put(LUNCH.id, null, "yes");
      s.put(LUNCH.id, "grade-4", "no");
      s.put(LUNCH.id, "grade-5", "yes");
      s.put(LUNCH.id, "grade-1", "no");
    });
    const panel = openCell();
    fireEvent.click(within(bulk(panel, "後期課程")).getByRole("button", { name: "基本に従う" }));
    await waitFor(() => expect(store.writes).toHaveLength(2));
    expect(store.writes).toEqual([
      { kind: "delete", target: "grade-4" },
      { kind: "delete", target: "grade-5" },
    ]);
    expect(store.codeOf(LUNCH.id, "grade-1")).toBe("no");
    expect(store.codeOf(LUNCH.id, null)).toBe("yes");
  });

  it("stops at a failed write and says how far it got", async () => {
    const { store } = setup(STAGED_GRADES, LUNCH.id);
    store.failFor = "grade-2";
    const panel = openCell();
    fireEvent.click(within(bulk(panel, "前期課程")).getByRole("button", { name: "○" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "前期課程の一括指定は1年まで保存しました。2年から後は保存されていません（保存できませんでした：サーバーが応答しません）",
    );
    // 1年 landed; 2年 failed; 3年 was never tried.
    expect(store.writes).toEqual([{ kind: "set", target: "grade-1", value: "yes" }]);
    expect(store.codeOf(LUNCH.id, "grade-3")).toBe("");
    // The 一括指定 answers again once the run has ended.
    await waitFor(() =>
      expect(
        within(bulk(document.querySelector(".daily-cell") as HTMLElement, "前期課程")).getByRole(
          "button",
          { name: "○" },
        ),
      ).not.toBeDisabled(),
    );
  });

  it("says nothing was saved when the first grade's write fails", async () => {
    const { store } = setup(STAGED_GRADES, LUNCH.id);
    store.failFor = "grade-1";
    const panel = openCell();
    fireEvent.click(within(bulk(panel, "前期課程")).getByRole("button", { name: "○" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "前期課程の一括指定は保存できませんでした。どの学年も変わっていません",
    );
    expect(store.writes).toEqual([]);
  });

  it("gathers the 課程's writes into one undo entry, which puts every grade back", async () => {
    let undoable: ReturnType<typeof createUndoableApi> | null = null;
    const { store } = setup(
      STAGED_GRADES,
      LUNCH.id,
      (s) => s.put(LUNCH.id, "grade-2", "no"),
      (s, bootstrap) => {
        undoable = createUndoableApi(s.api, { getBootstrap: () => bootstrap, notify: () => {} });
        return undoable.api;
      },
    );
    const history = undoable as unknown as ReturnType<typeof createUndoableApi>;
    // The history learns the cells' standing state from a read,
    // as the app's first getRange does.
    await history.api.getRange({ from: DATE, to: DATE, viewId: "view-month" });
    const panel = openCell();
    fireEvent.click(within(bulk(panel, "前期課程")).getByRole("button", { name: "○" }));
    await waitFor(() => expect(store.writes).toHaveLength(3));
    await waitFor(() =>
      expect(
        within(bulk(document.querySelector(".daily-cell") as HTMLElement, "前期課程")).getByRole(
          "button",
          { name: "○" },
        ),
      ).not.toBeDisabled(),
    );
    expect(history.canUndo()).toBe(true);
    await history.undo();
    // One undo took back all three grades: 2年 back to ×, 1年
    // and 3年 back to no value of their own.
    expect(["grade-1", "grade-2", "grade-3"].map((g) => store.codeOf(LUNCH.id, g))).toEqual([
      "",
      "no",
      "",
    ]);
    expect(history.canUndo()).toBe(false);
  });
});

describe("few-choice symbol items are chosen with buttons (Issue #319)", () => {
  it("offers a grade row's 基本に従う／○／× as buttons, saving that grade alone on a press", async () => {
    const { store } = setup(STAGED_GRADES, LUNCH.id, (s) => s.put(LUNCH.id, null, "yes"));
    const panel = openCell();
    expect(within(panel).queryByRole("combobox")).not.toBeInTheDocument();
    const base = within(panel).getByRole("group", { name: "給食（基本（全校一律））" });
    expect(
      within(base)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["（なし）", "○", "×"]);
    expect(pressed(base)).toEqual(["○"]);
    const grade = within(panel).getByRole("group", { name: "給食（7年）" });
    expect(pressed(grade)).toEqual(["基本に従う"]);
    fireEvent.click(within(grade).getByRole("button", { name: "×" }));
    await waitFor(() => expect(store.writes).toHaveLength(1));
    expect(store.writes[0]).toEqual({ kind: "set", target: "grade-4", value: "no" });
    // Each row keeps its 見た目 button.
    expect(within(panel).getAllByRole("button", { name: "見た目" })).toHaveLength(6);
  });

  it("keeps a drop-down for a symbol item with four choices or more", () => {
    setup([], WEATHER.id);
    const panel = openCell();
    const select = within(panel).getByRole("combobox", { name: "天気" });
    expect([...select.querySelectorAll("option")].map((o) => o.textContent)).toEqual([
      "（なし）",
      "晴",
      "曇",
      "雨",
    ]);
    expect(within(panel).queryByRole("group", { name: "天気" })).not.toBeInTheDocument();
  });
});
