import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import type { ScheduleApi } from "../src/api";
import { createDevApi } from "../src/devAdapter";
import type { DutyDefinitionData } from "../src/types";

afterEach(cleanup);

/**
 * The duty editor as its own full-width screen (Issue #238),
 * in the production school's shape: 35 staff to pick from,
 * and one duty （日番） whose two registered periods — the
 * winter and spring breaks — carry their own lottery orders.
 * Opening that duty must show the periods standing open, the
 * candidate lists must stay hidden until they are asked for,
 * and a save that changes nothing about the periods must
 * hand their orders back untouched.
 */
const WINTER = ["staff-4", "staff-5", "staff-6", "staff-7", "staff-8", "staff-9"];
const SPRING = ["staff-10", "staff-11", "staff-12", "staff-13", "staff-14"];

function productionShapedApi() {
  const base = createDevApi();
  const staff35 = Array.from({ length: 35 }, (_, i) => ({
    id: `staff-${i + 1}`,
    name: `教職員${i + 1}`,
  }));
  const duty: DutyDefinitionData = {
    id: "duty-day",
    name: "日番",
    granularity: "day",
    applicablePeriod: "school_days",
    applicableStartsOn: null,
    applicableEndsOn: null,
    targetGroupId: null,
    sort: 1,
    isActive: true,
    rotation: { personIds: staff35.slice(0, 20).map((s) => s.id), changeWeekdays: null },
    periods: [
      {
        id: "period-winter",
        name: "冬休み",
        startsOn: "2026-12-25",
        endsOn: "2027-01-07",
        personIds: [...WINTER],
        granularity: "day",
        sort: 1,
      },
      {
        id: "period-spring",
        name: "春休み",
        startsOn: "2027-03-25",
        endsOn: "2027-03-31",
        personIds: [...SPRING],
        granularity: null,
        sort: 2,
      },
    ],
  };
  const savedInputs: Record<string, unknown>[] = [];
  const api: ScheduleApi = {
    ...base,
    getBootstrap: async () => {
      const boot = await base.getBootstrap();
      return {
        ...boot,
        masters: { ...boot.masters, staff: staff35 },
        dutyDefinitions: [duty],
      };
    },
    upsertDutyDefinition: async (input) => {
      savedInputs.push(input);
      return {
        id: input["id"] as string,
        name: input["name"] as string,
        granularity: input["granularity"] as string,
        applicablePeriod: input["applicablePeriod"] as string,
        applicableStartsOn: (input["applicableStartsOn"] as string | null) ?? null,
        applicableEndsOn: (input["applicableEndsOn"] as string | null) ?? null,
        targetGroupId: (input["targetGroupId"] as string | null) ?? null,
        sort: input["sort"] as number,
        isActive: input["isActive"] !== false,
        rotation: (input["rotation"] as DutyDefinitionData["rotation"]) ?? null,
        periods: (input["periods"] as DutyDefinitionData["periods"]) ?? [],
      };
    },
  };
  return { api, savedInputs };
}

async function openDuties(api: ScheduleApi) {
  render(<App api={api} initialAnchor="2026-11-15" />);
  await screen.findByText("開発用小学校");
  fireEvent.click(screen.getByRole("button", { name: "設定" }));
  const page = (await screen.findByRole("heading", { name: "設定" })).closest(
    ".settings-page",
  ) as HTMLElement;
  const inPage = within(page);
  fireEvent.click(inPage.getByRole("button", { name: "当番と順番" }));
  await waitFor(() => expect(inPage.queryByText("日番")).toBeInTheDocument(), { timeout: 5000 });
  return { page, inPage };
}

function openDutyEditor(inPage: ReturnType<typeof within>) {
  const row = inPage.getByText("日番").closest("tr") as HTMLElement;
  fireEvent.click(within(row).getByRole("button", { name: "編集" }));
  const editor = document.querySelector(".settings-editor") as HTMLElement;
  expect(editor).not.toBeNull();
  return within(editor);
}

describe("the duty editor (Issue #238)", () => {
  it("opens full width, with the used periods standing open and their orders untouched by a save", async () => {
    const { api, savedInputs } = productionShapedApi();
    const { page, inPage } = await openDuties(api);
    const editor = openDutyEditor(inPage);

    // The list steps aside while the duty is open, and a way
    // back stands at the top.
    expect(page.querySelector(".settings-table")).toBeNull();
    expect(editor.getByRole("button", { name: /一覧へ戻る/ })).toBeInTheDocument();

    // The per-period part stands open because the duty uses
    // it: both registered periods are on show at once, the
    // winter order starting with its first name.
    const periodNames = editor.getAllByLabelText("期間の名前") as HTMLInputElement[];
    expect(periodNames.map((input) => input.value)).toEqual(["冬休み", "春休み"]);
    const subeditors = document.querySelectorAll(".settings-subeditor");
    expect(subeditors).toHaveLength(2);
    expect(subeditors[0]?.textContent).toContain("1. 教職員4");
    expect(subeditors[1]?.textContent).toContain("1. 教職員10");

    // No candidate list floods the form: neither the
    // rotation's nor a period's add buttons are anywhere
    // until they are asked for.
    expect(editor.queryAllByRole("button", { name: "順番に追加" })).toHaveLength(0);
    expect(editor.queryAllByRole("button", { name: "この期間に追加" })).toHaveLength(0);

    // 全員から選ぶ opens the rotation's candidates: the 15
    // staff outside the 20 in the rotation.
    const rosterFieldset = editor
      .getByLabelText("順番に追加する人を探す")
      .closest("fieldset") as HTMLElement;
    fireEvent.click(within(rosterFieldset).getByRole("button", { name: "全員から選ぶ" }));
    expect(within(rosterFieldset).getAllByRole("button", { name: "順番に追加" })).toHaveLength(15);

    // Add the last of them, then save: the rotation grows by
    // that one name, and both periods' orders come back
    // exactly as they went in.
    const lastRow = within(rosterFieldset).getByText("教職員35").closest("div") as HTMLElement;
    fireEvent.click(within(lastRow).getByRole("button", { name: "順番に追加" }));
    fireEvent.click(editor.getByRole("button", { name: "当番を保存" }));
    await waitFor(() => expect(savedInputs).toHaveLength(1));
    const saved = savedInputs[0] as {
      rotation: { personIds: string[] } | null;
      periods: { name: string; personIds: string[] }[];
    };
    expect(saved.rotation?.personIds).toHaveLength(21);
    expect(saved.rotation?.personIds[20]).toBe("staff-35");
    expect(saved.periods.map((p) => [p.name, p.personIds])).toEqual([
      ["冬休み", WINTER],
      ["春休み", SPRING],
    ]);

    // The save returns to the list.
    await waitFor(() => expect(page.querySelector(".settings-table")).not.toBeNull());
  }, 20000);

  it("a save with the parts folded still sends the folded parts' contents", async () => {
    const { api, savedInputs } = productionShapedApi();
    const { inPage } = await openDuties(api);
    const editor = openDutyEditor(inPage);

    // Fold both later parts, then save from the basics
    // alone: what is folded is not dropped — the rotation
    // and both period orders go out exactly as they came in
    // (the #238 review's optional point 5).
    const periodsPart = document.querySelector('[aria-label="期間ごとの順番"]') as HTMLElement;
    fireEvent.click(within(periodsPart).getByRole("button", { name: "たたむ" }));
    expect(editor.queryByLabelText("期間の名前")).not.toBeInTheDocument();
    const orderPart = document.querySelector('[aria-label="順番"]') as HTMLElement;
    if (orderPart) {
      const fold = within(orderPart).queryByRole("button", { name: "たたむ" });
      if (fold) fireEvent.click(fold);
    }
    fireEvent.click(editor.getByRole("button", { name: "当番を保存" }));
    await waitFor(() => expect(savedInputs).toHaveLength(1));
    const saved = savedInputs[0] as {
      rotation: { personIds: string[] } | null;
      periods: { name: string; personIds: string[] }[];
    };
    expect(saved.rotation?.personIds).toHaveLength(20);
    expect(saved.periods.map((p) => [p.name, p.personIds])).toEqual([
      ["冬休み", WINTER],
      ["春休み", SPRING],
    ]);
  }, 20000);

  it("typing a name narrows the candidates without 全員から選ぶ", async () => {
    const { api } = productionShapedApi();
    const { inPage } = await openDuties(api);
    const editor = openDutyEditor(inPage);
    const search = editor.getByLabelText("順番に追加する人を探す");
    fireEvent.change(search, { target: { value: "教職員3" } });
    const rosterFieldset = search.closest("fieldset") as HTMLElement;
    // 教職員30〜35 are the matches outside the rotation
    // (教職員3 itself is already in it).
    expect(within(rosterFieldset).getAllByRole("button", { name: "順番に追加" })).toHaveLength(6);
    expect(within(rosterFieldset).getByText("教職員35")).toBeInTheDocument();
  }, 20000);

  it("a duty without periods starts with the per-period part folded", async () => {
    const { inPage } = await openDuties(createDevApi());
    const editor = openDutyEditor(inPage);
    // The fixture's 日番 has no periods: the part is folded,
    // and 開く unfolds it to the add button.
    expect(editor.queryByLabelText("期間の名前")).not.toBeInTheDocument();
    const part = document.querySelector('[aria-label="期間ごとの順番"]') as HTMLElement;
    fireEvent.click(within(part).getByRole("button", { name: "開く" }));
    expect(within(part).getByRole("button", { name: "期間を追加" })).toBeInTheDocument();

    // The fixture's rotation holds the whole staff, so
    // 全員から選ぶ answers that there is nobody outside.
    const rosterFieldset = editor
      .getByLabelText("順番に追加する人を探す")
      .closest("fieldset") as HTMLElement;
    fireEvent.click(within(rosterFieldset).getByRole("button", { name: "全員から選ぶ" }));
    expect(
      within(rosterFieldset).getByText("順番に入っていない教職員はいません。"),
    ).toBeInTheDocument();
  }, 20000);
});
