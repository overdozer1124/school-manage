import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import type { ScheduleApi } from "../src/api";
import { createDevApi } from "../src/devAdapter";
import { settingsHints, setupSteps } from "../src/settings/HomeScreen";
import type { MastersData, ViewDefinitionData } from "../src/types";

/**
 * The settings home screen's 「見ておくとよいところ」 (Issue
 * #166): judged on the client from the loaded state, each hint
 * naming what is off and ending by saying the app works as it
 * stands. These tests pin the three judgements and the
 * screen's own rendering against the dev fixture.
 */

function view(
  id: string,
  audience: string,
  columnItemIds: string[],
  isArchived = false,
): ViewDefinitionData {
  return {
    id,
    name: id,
    layout: "month_rows",
    layoutParams: null,
    audience,
    periodScope: "month",
    printSettings: null,
    isArchived,
    columns: columnItemIds.map((itemId, i) => ({
      id: `${id}-col-${i}`,
      viewDefinitionId: id,
      sourceKind: "daily_item" as const,
      itemDefinitionId: itemId,
      dutyDefinitionId: null,
      targetGroupId: null,
      groupSameValues: true,
      lineBreakParts: false,
      widthHint: null,
      sort: i + 1,
    })),
  };
}

const items = [
  { id: "item-a", name: "項目A", isActive: true },
  { id: "item-b", name: "項目B", isActive: true },
  { id: "item-off", name: "止めた項目", isActive: false },
] as Parameters<typeof settingsHints>[0]["items"];

function masters(staff: unknown[]): MastersData {
  return { staff, grades: [], dayPatterns: [] } as unknown as MastersData;
}

const linkedStaff = [{ id: "s1", name: "田中先生", personId: "p1", active: true }];

afterEach(cleanup);

describe("settingsHints", () => {
  it("family views whose columns differ are pointed out, by name", () => {
    const hints = settingsHints({
      views: [
        view("保護者用月表", "family", ["item-a", "item-b"]),
        view("生徒用月表", "family", ["item-a"]),
      ],
      items,
      masters: masters(linkedStaff),
    });
    expect(hints).toHaveLength(1);
    expect(hints[0]?.text).toContain(
      "保護者・生徒向けの表で、列がそろっていないものがあります（生徒用月表）",
    );
    expect(hints[0]?.text).toContain("直さなくても使えます。");
    expect(hints[0]?.screen).toBe("views");
  });

  it("family views with the same columns, and archived ones, raise nothing", () => {
    const hints = settingsHints({
      views: [
        view("保護者用月表", "family", ["item-a"]),
        view("生徒用月表", "family", ["item-a"]),
        view("しまった表", "family", ["item-b"], true),
      ],
      items: [
        { id: "item-a", name: "項目A", isActive: true },
        { id: "item-off", name: "止めた項目", isActive: false },
      ] as Parameters<typeof settingsHints>[0]["items"],
      masters: masters(linkedStaff),
    });
    expect(hints).toHaveLength(0);
  });

  it("an active item no view carries is pointed out; a stopped one is not", () => {
    const hints = settingsHints({
      views: [view("職員用月表", "staff", ["item-a"])],
      items,
      masters: masters(linkedStaff),
    });
    expect(hints.map((h) => h.text)).toEqual([
      expect.stringContaining("どの表の列にも入っていない項目があります（項目B）"),
    ]);
  });

  it("a staff record with no account link is pointed out", () => {
    const hints = settingsHints({
      views: [view("職員用月表", "staff", ["item-a", "item-b"])],
      items,
      masters: masters([
        { id: "s1", name: "田中先生", personId: "p1", active: true },
        { id: "s2", name: "佐藤先生", personId: null, active: true },
      ]),
    });
    expect(hints.map((h) => h.text)).toEqual([
      expect.stringContaining("ログインの利用者と結び付いていない教職員がいます（佐藤先生）"),
    ]);
  });
});

describe("setupSteps (Issue #237)", () => {
  it("stands in the setup's order, each step done when its screen holds something", () => {
    const steps = setupSteps({
      staff: 3,
      grades: 0,
      dayPatterns: 2,
      items: 0,
      views: 5,
      duties: 0,
    });
    expect(steps.map((s) => [s.label, s.screen, s.done])).toEqual([
      ["教職員", "staff", true],
      ["学年・クラス", "grades", false],
      ["日課", "patterns", true],
      ["項目", "items", false],
      ["表", "views", true],
      ["当番", "duties", false],
    ]);
  });
});

describe("settings home screen", () => {
  it("shows the counts, the hints and the common-fix paths", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    await screen.findByRole("heading", { name: "はじめに" });

    // The dev fixture's staff beyond the first carry no account
    // link, so the hint stands on the home screen.
    expect(
      screen.getByText(/ログインの利用者と結び付いていない教職員がいます/),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/直さなくても使えます。/).length).toBeGreaterThan(0);

    // A common-fix path leads to its screen.
    fireEvent.click(screen.getByRole("button", { name: "表に列を追加" }));
    expect(await screen.findByRole("heading", { name: "表" })).toBeInTheDocument();
  }, 20000);

  it("a finished setup folds its steps away, under the common fixes", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    await screen.findByRole("heading", { name: "はじめに" });

    // The development fixture is fully set up: the steps are
    // folded, and opening the list shows every step done.
    expect(screen.getByText("最初の用意は、すべて済んでいます。")).toBeInTheDocument();
    expect(screen.queryByText("次にすること")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "一覧を見る" }));
    expect(screen.getAllByText("✓ 済み")).toHaveLength(6);
  }, 20000);

  it("an unfinished setup names the next step, in order", async () => {
    const dev = createDevApi();
    const emptyMasters: MastersData = {
      staff: [],
      grade: [],
      class: [],
      special_needs_class: [],
      day_pattern: [],
      leave_slot: [],
      role: [],
      role_assignment: [],
    };
    const api: ScheduleApi = {
      ...dev,
      getMasters: async () => structuredClone(emptyMasters),
      getDefinitions: async () => ({
        ...(await dev.getDefinitions()),
        itemDefinitions: [],
      }),
    };
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    await screen.findByRole("heading", { name: "はじめに" });

    // No staff, grades, day patterns or items yet: the first
    // step is the next thing to do, and the steps that already
    // hold something (the fixture's views and duties) read as
    // done.
    const nextRow = await screen.findByText("次にすること");
    expect(nextRow.closest("li")?.textContent).toContain("教職員");
    expect(screen.getAllByText("✓ 済み")).toHaveLength(2);
    expect(screen.getAllByText("まだ")).toHaveLength(3);

    // The step's own button leads to its screen.
    fireEvent.click(screen.getByRole("button", { name: "教職員の画面へ" }));
    expect(await screen.findByRole("heading", { name: "教職員" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("読み込み中…")).not.toBeInTheDocument());
  }, 20000);
});
