import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import type { ScheduleApi } from "../src/api";
import { createDevApi } from "../src/devAdapter";
import { formatIssuedAt } from "../src/lib";
import { nextPeriodDraft } from "../src/settings/MastersSection";
import type { BootstrapData, ItemDefinitionData, ViewDefinitionData } from "../src/types";

function withRole(api: ScheduleApi, role: string, permissions: string[]): ScheduleApi {
  return {
    ...api,
    getBootstrap: async (): Promise<BootstrapData> => {
      const bootstrap = await api.getBootstrap();
      return { ...bootstrap, role, permissions };
    },
  };
}

/**
 * The settings page (Issue #166): reached from the table
 * screen's 設定 button, it is a page of its own — an index on
 * the left, one screen on the right, and 表に戻る at the top.
 * These tests walk the page's operations as the reader meets
 * them: the item screen's table and right-hand editor, the
 * view screen's tabs, the public URL's two-step revoke, and
 * the stage-2 screens standing in their present form behind
 * the same index.
 */

async function openSettings() {
  fireEvent.click(screen.getByRole("button", { name: "設定" }));
  const page = (await screen.findByRole("heading", { name: "設定" })).closest(
    ".settings-page",
  ) as HTMLElement;
  return within(page);
}

function goTo(inPage: ReturnType<typeof within>, name: string) {
  fireEvent.click(inPage.getByRole("button", { name }));
}

afterEach(cleanup);

describe("settings page", () => {
  it("the index switches between the settings screens", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();

    // The page opens on はじめ: the school's counts and the
    // pointers at what is worth a look.
    expect(inPage.getByRole("heading", { name: "はじめに" })).toBeInTheDocument();
    expect(document.querySelector(".settings-home-counts")?.textContent).toMatch(/表\d+件/);

    goTo(inPage, "項目");
    expect(inPage.getByRole("heading", { name: "項目" })).toBeInTheDocument();
    expect(inPage.getByText("給食")).toBeInTheDocument();

    goTo(inPage, "表");
    expect(inPage.getByRole("heading", { name: "表" })).toBeInTheDocument();
    expect(inPage.getByRole("button", { name: "職員用月表" })).toBeInTheDocument();

    goTo(inPage, "はじめ");
    expect(inPage.getByRole("heading", { name: "はじめに" })).toBeInTheDocument();

    // 表に戻る hands the table screen back.
    fireEvent.click(inPage.getByRole("button", { name: "表に戻る" }));
    expect(await screen.findByRole("button", { name: "設定" })).toBeInTheDocument();
  }, 20000);

  it("adds an item in the right-hand editor and puts it in a view as a column", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "項目");

    fireEvent.click(inPage.getByRole("button", { name: "項目を追加" }));
    fireEvent.change(inPage.getByLabelText("項目の名前"), { target: { value: "連絡メモ" } });
    fireEvent.change(inPage.getByLabelText("書き方"), { target: { value: "text" } });
    // A new item may be given a key in the 詳しい設定
    // (Issue #236): it stands folded now, and a blank key
    // would be made from the name instead.
    fireEvent.change(inPage.getByLabelText("項目のキー"), { target: { value: "memo" } });
    // A new item's audience defaults to staff only, shown as
    // the pressed button of the three.
    const staffOnlyButton = inPage.getByRole("button", { name: "職員だけ" });
    expect(staffOnlyButton).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(inPage.getByRole("button", { name: "項目を保存" }));
    await waitFor(() => expect(inPage.getByText("連絡メモ")).toBeInTheDocument());
    const itemRow = inPage.getByText("連絡メモ").closest("tr") as HTMLElement;
    expect(within(itemRow).getByText("職員だけ")).toBeInTheDocument();

    goTo(inPage, "表");
    fireEvent.click(inPage.getByRole("button", { name: "職員用月表" }));
    const itemSelect = inPage.getByLabelText("列にする項目") as HTMLSelectElement;
    const option = [...itemSelect.options].find((o) => o.text === "連絡メモ");
    expect(option).toBeDefined();
    fireEvent.change(itemSelect, { target: { value: (option as HTMLOptionElement).value } });
    fireEvent.click(inPage.getByRole("button", { name: "列を追加" }));
    // The finished table's sample gains the column before saving.
    const preview = document.querySelector(".settings-preview") as HTMLElement;
    expect(within(preview).getByText("連絡メモ")).toBeInTheDocument();
    fireEvent.click(inPage.getByRole("button", { name: "表を保存" }));

    fireEvent.click(inPage.getByRole("button", { name: "表に戻る" }));
    await waitFor(() =>
      expect(document.querySelector(".rows-table thead")?.textContent).toContain("連絡メモ"),
    );
  }, 20000);

  it("the item editor opens as its own screen, and saving returns to the updated list (Issue #249)", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "項目");

    const lunchRow = inPage.getByText("給食").closest("tr") as HTMLElement;
    fireEvent.click(within(lunchRow).getByRole("button", { name: "編集" }));
    // The editor is a full-width screen of its own (Issue #249,
    // point 8): the list gives way to it.
    const nameInput = inPage.getByLabelText("項目の名前") as HTMLInputElement;
    expect(nameInput.value).toBe("給食");
    expect(inPage.getByRole("heading", { name: "給食を直す" })).toBeInTheDocument();
    expect(inPage.queryByText("下校時刻")).not.toBeInTheDocument();
    // An existing item's audience shows as the pressed button:
    // 給食 reaches families in this school (Issue #163).
    expect(inPage.getByRole("button", { name: "保護者・生徒まで" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // Its key is settled: the 詳しい設定 holds it, uneditable.
    const keyInput = inPage.getByLabelText("項目のキー") as HTMLInputElement;
    expect(keyInput.value).toBe("lunch");
    expect(keyInput.disabled).toBe(true);

    fireEvent.change(nameInput, { target: { value: "給食（変更）" } });
    fireEvent.click(inPage.getByRole("button", { name: "項目を保存" }));
    await waitFor(() => expect(inPage.getByText("給食（変更）")).toBeInTheDocument());
    // Back on the list, the keyboard lands on the row's 編集.
    const changedRow = inPage.getByText("給食（変更）").closest("tr") as HTMLElement;
    expect(within(changedRow).getByRole("button", { name: "編集" })).toHaveFocus();
  }, 20000);

  it("items reorder by the up and down buttons", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "項目");

    const rowNames = () =>
      [...document.querySelectorAll(".settings-table tbody tr")].map(
        (tr) => tr.querySelector("td")?.textContent,
      );
    expect(rowNames().slice(0, 2)).toEqual(["行事", "給食"]);
    // At rest the list carries no move buttons (Issue #239):
    // the reorder shape is entered by its switch.
    expect(inPage.queryByRole("button", { name: "行事を下へ" })).not.toBeInTheDocument();
    fireEvent.click(inPage.getByRole("button", { name: "並べ替える" }));
    expect(inPage.getByRole("button", { name: "並べ替えを終わる" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(inPage.getByRole("button", { name: "行事を下へ" }));
    await waitFor(() => expect(rowNames().slice(0, 2)).toEqual(["給食", "行事"]));
    fireEvent.click(inPage.getByRole("button", { name: "行事を上へ" }));
    await waitFor(() => expect(rowNames().slice(0, 2)).toEqual(["行事", "給食"]));
  }, 20000);

  it("items whose stored order numbers tie still move, renumbered from 1", async () => {
    const base = createDevApi();
    // Seed the tie the production school carries (PR #171
    // review): 職員動静 and 〆切 both stand at 7 there. The
    // adapter is seeded through its own upsert, so the stored
    // rows — not only the first read — hold the tie.
    const before = await base.getDefinitions();
    const deadline = before.itemDefinitions.find((i) => i.key === "deadline") as
      ItemDefinitionData | undefined;
    expect(deadline).toBeDefined();
    const tied = deadline as ItemDefinitionData;
    await base.upsertItemDefinition({
      id: tied.id,
      key: tied.key,
      name: tied.name,
      valueType: tied.valueType,
      targetGroupId: tied.targetGroupId,
      targetPlatformAxis: tied.targetPlatformAxis,
      granularity: tied.granularity,
      defaultVisibility: tied.defaultVisibility,
      isActive: tied.isActive,
      sort: 7,
      options: tied.options.map((o, i) => ({
        id: o.id,
        code: o.code,
        label: o.label,
        meaning: o.meaning ?? null,
        sort: i + 1,
      })),
    });

    render(<App api={base} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "項目");

    const rowNames = () =>
      [...document.querySelectorAll(".settings-table tbody tr")].map(
        (tr) => tr.querySelector("td")?.textContent,
      );
    const names = rowNames();
    const staffAt = names.indexOf("職員動静");
    expect(staffAt).toBeGreaterThanOrEqual(0);
    expect(names[staffAt + 1]).toBe("〆切");

    // Trading places could not move two rows at the same
    // number at all; the moved row steps over its neighbour.
    fireEvent.click(inPage.getByRole("button", { name: "並べ替える" }));
    fireEvent.click(inPage.getByRole("button", { name: "職員動静を下へ" }));
    await waitFor(() => {
      const now = rowNames();
      expect(now.indexOf("〆切")).toBeLessThan(now.indexOf("職員動静"));
    });

    // The stored numbers are renumbered from 1 in the shown
    // order — no ties and no gaps left behind.
    const after = await base.getDefinitions();
    expect(after.itemDefinitions.map((i) => i.name)).toEqual(rowNames());
    expect(after.itemDefinitions.map((i) => i.sort)).toEqual(
      after.itemDefinitions.map((_, i) => i + 1),
    );
  }, 20000);

  it("saves an item's 入力時の補足, and a reorder keeps it (Issue #249)", async () => {
    const api = createDevApi();
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "項目");

    const lunchRow = inPage.getByText("給食").closest("tr") as HTMLElement;
    fireEvent.click(within(lunchRow).getByRole("button", { name: "編集" }));
    const hint = inPage.getByLabelText("入力時の補足");
    expect(hint).toHaveAccessibleDescription(/入力欄のそばに出す説明/);
    fireEvent.change(hint, { target: { value: "  欠食は前日までに  " } });
    fireEvent.click(inPage.getByRole("button", { name: "項目を保存" }));
    await waitFor(() => expect(inPage.getByRole("heading", { name: "項目" })).toBeInTheDocument());
    const lunchOf = async () =>
      (await api.getDefinitions()).itemDefinitions.find((i) => i.id === "item-lunch");
    expect((await lunchOf())?.inputHint).toBe("欠食は前日までに");

    // A reorder sends the rows back without the hint; the
    // stored line stays.
    fireEvent.click(inPage.getByRole("button", { name: "並べ替える" }));
    fireEvent.click(inPage.getByRole("button", { name: "給食を下へ" }));
    await waitFor(async () => expect((await lunchOf())?.sort).toBeGreaterThan(2));
    expect((await lunchOf())?.inputHint).toBe("欠食は前日までに");
  }, 20000);

  it("a new item's key may be left blank: one is made from the name (Issue #236)", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "項目");

    // An existing item's key is settled: the 詳しい設定 that
    // holds it starts folded.
    const lunchRow = inPage.getByText("給食").closest("tr") as HTMLElement;
    fireEvent.click(within(lunchRow).getByRole("button", { name: "編集" }));
    const settledKey = inPage.getByLabelText("項目のキー") as HTMLInputElement;
    expect((settledKey.closest("details") as HTMLDetailsElement).open).toBe(false);
    fireEvent.click(inPage.getByRole("button", { name: "一覧へ戻る" }));

    fireEvent.click(inPage.getByRole("button", { name: "項目を追加" }));
    // A new item's fold starts folded too: the key no longer
    // has to be typed, so nothing needs it open.
    const keyInput = inPage.getByLabelText("項目のキー") as HTMLInputElement;
    expect((keyInput.closest("details") as HTMLDetailsElement).open).toBe(false);

    fireEvent.change(inPage.getByLabelText("項目の名前"), { target: { value: "キーなし" } });
    fireEvent.click(inPage.getByRole("button", { name: "項目を保存" }));
    // The save goes through with the key left blank, and the
    // row is added.
    await waitFor(() => expect(inPage.getByText("キーなし")).toBeInTheDocument());

    // The made key stands in the 詳しい設定 afterwards: the
    // name carries no ASCII, so the fallback stands, unique
    // against the school's keys.
    const newRow = inPage.getByText("キーなし").closest("tr") as HTMLElement;
    fireEvent.click(within(newRow).getByRole("button", { name: "編集" }));
    const madeKey = inPage.getByLabelText("項目のキー") as HTMLInputElement;
    expect(madeKey.value).toBe("item");
    expect(madeKey.disabled).toBe(true);
  }, 20000);

  it("a view put away leaves the switcher, and bringing it back restores it", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "表");

    // The delete stays two-step, behind its tab, with the note
    // that spells out what disappears and points at しまう
    // instead. (Selecting another view afterwards leaves this
    // one armed but untouched.)
    fireEvent.click(inPage.getByRole("button", { name: "保護者用月表" }));
    fireEvent.click(inPage.getByRole("tab", { name: "しまう・削除" }));
    fireEvent.click(inPage.getByRole("button", { name: "削除" }));
    expect(inPage.getByRole("button", { name: "本当に削除" })).toBeInTheDocument();
    expect(inPage.getByText(/列の定義と公開URLの記録もすべて消えます/)).toBeInTheDocument();
    expect(inPage.getByText(/発行した版がある表は削除できません/)).toBeInTheDocument();
    expect(inPage.getByText(/削除ではなく「しまう」を使ってください/)).toBeInTheDocument();

    // The editor is a screen of its own (Issue #249): back to
    // the list to choose another view.
    fireEvent.click(inPage.getByRole("button", { name: "一覧へ戻る" }));
    fireEvent.click(inPage.getByRole("button", { name: "職員用週表（2週間）" }));
    fireEvent.click(inPage.getByRole("tab", { name: "しまう・削除" }));
    fireEvent.click(inPage.getByRole("button", { name: "しまう" }));
    await waitFor(() =>
      expect(
        inPage.queryByRole("button", { name: "職員用週表（2週間）", pressed: true }),
      ).not.toBeInTheDocument(),
    );
    expect(inPage.getByRole("button", { name: /しまった表を表示/ })).toBeInTheDocument();

    // Behind the page, the table screen's switcher loses it too.
    fireEvent.click(inPage.getByRole("button", { name: "表に戻る" }));
    const viewTabs = await screen.findByRole("group", { name: "表の切り替え" });
    const archivedTab = within(viewTabs).queryByRole("button", { name: "職員用週表（2週間）" });
    expect(archivedTab).not.toBeInTheDocument();

    const inPageAgain = await openSettings();
    goTo(inPageAgain, "表");
    fireEvent.click(inPageAgain.getByRole("button", { name: /しまった表を表示/ }));
    const archivedRow = inPageAgain.getByText("職員用週表（2週間）").closest("li") as HTMLElement;
    // An archived view's 編集 opens its editor, and back on the
    // list the keyboard is on that 編集 again (Issue #249 review).
    fireEvent.click(within(archivedRow).getByRole("button", { name: "編集" }));
    fireEvent.click(inPageAgain.getByRole("button", { name: "一覧へ戻る" }));
    const archivedRowAgain = inPageAgain
      .getByText("職員用週表（2週間）")
      .closest("li") as HTMLElement;
    await waitFor(() =>
      expect(within(archivedRowAgain).getByRole("button", { name: "編集" })).toHaveFocus(),
    );
    fireEvent.click(within(archivedRowAgain).getByRole("button", { name: "戻す" }));
    await waitFor(() =>
      expect(inPageAgain.getByRole("button", { name: "職員用週表（2週間）" })).toBeInTheDocument(),
    );
  }, 20000);

  it("duplicating a view starts a copy under a new name", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "表");

    fireEvent.click(inPage.getByRole("button", { name: "職員用月表" }));
    // The view's 見せる相手 is the same three buttons, in the
    // same words, as the item's (Issue #166).
    expect(inPage.getByRole("button", { name: "職員だけ" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(inPage.getByRole("button", { name: "保護者・生徒まで" })).toBeInTheDocument();
    fireEvent.click(inPage.getByRole("button", { name: "この表を複製して追加" }));
    const nameInput = inPage.getByLabelText("表の名前") as HTMLInputElement;
    expect(nameInput.value).toBe("職員用月表のコピー");
    fireEvent.click(inPage.getByRole("button", { name: "表を保存" }));
    // The saved copy stays open in its editor; the list has it.
    await waitFor(() =>
      expect(inPage.getByRole("heading", { name: "職員用月表のコピーの設定" })).toBeInTheDocument(),
    );
    fireEvent.click(inPage.getByRole("button", { name: "一覧へ戻る" }));
    expect(inPage.getByRole("button", { name: "職員用月表のコピー" })).toBeInTheDocument();
  }, 20000);

  it("the view form's save stands quiet until the form carries a change (Issue #239)", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "表");

    // A view opened unchanged: the save bar at the form's foot
    // is present, but its button is quiet.
    fireEvent.click(inPage.getByRole("button", { name: "職員用月表" }));
    const saveBar = document.querySelector(".settings-save-bar");
    expect(saveBar).not.toBeNull();
    expect(inPage.getByRole("button", { name: "表を保存" })).not.toHaveClass("btn-primary");
    fireEvent.change(inPage.getByLabelText("表の名前"), {
      target: { value: "職員用月表（変更）" },
    });
    expect(inPage.getByRole("button", { name: "表を保存" })).toHaveClass("btn-primary");
    // Giving the change up restores the stored shape, and
    // the button stands quiet again.
    fireEvent.click(inPage.getByRole("button", { name: "変更をやめる" }));
    expect(inPage.getByRole("button", { name: "表を保存" })).not.toHaveClass("btn-primary");
    expect((inPage.getByLabelText("表の名前") as HTMLInputElement).value).toBe("職員用月表");
  }, 20000);

  it("the long editors' saves stand quiet until their forms carry a change (Issue #239)", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();

    // Items: opened unchanged, the save is quiet; a change
    // lights it, and undoing the change quiets it again.
    goTo(inPage, "項目");
    const lunchRow = inPage.getByText("給食").closest("tr") as HTMLElement;
    fireEvent.click(within(lunchRow).getByRole("button", { name: "編集" }));
    expect(inPage.getByRole("button", { name: "項目を保存" })).not.toHaveClass("btn-primary");
    const itemName = inPage.getByLabelText("項目の名前") as HTMLInputElement;
    fireEvent.change(itemName, { target: { value: "給食（変更）" } });
    expect(inPage.getByRole("button", { name: "項目を保存" })).toHaveClass("btn-primary");
    fireEvent.change(itemName, { target: { value: "給食" } });
    expect(inPage.getByRole("button", { name: "項目を保存" })).not.toHaveClass("btn-primary");
    fireEvent.click(inPage.getByRole("button", { name: "一覧へ戻る" }));

    // Duties: the same shape — quiet as opened, lit by the
    // 使用中 toggle.
    goTo(inPage, "当番と順番");
    const dutyRow = inPage.getByText("日番").closest("tr") as HTMLElement;
    fireEvent.click(within(dutyRow).getByRole("button", { name: "編集" }));
    expect(inPage.getByRole("button", { name: "当番を保存" })).not.toHaveClass("btn-primary");
    fireEvent.click(inPage.getByLabelText("使用中"));
    expect(inPage.getByRole("button", { name: "当番を保存" })).toHaveClass("btn-primary");
    fireEvent.click(inPage.getByRole("button", { name: "変更をやめる" }));

    // Input templates: the same shape again, on the name.
    // (The row is found by its first cell: 保存先 also
    // reads 行事, for every event template.)
    goTo(inPage, "入力のひな形");
    const templateRow = [...document.querySelectorAll(".settings-table tbody tr")].find(
      (tr) => tr.querySelector("td")?.textContent === "行事",
    ) as HTMLElement;
    fireEvent.click(within(templateRow).getByRole("button", { name: "編集" }));
    expect(inPage.getByRole("button", { name: "ひな形を保存" })).not.toHaveClass("btn-primary");
    fireEvent.change(inPage.getByLabelText("ひな形の名前"), {
      target: { value: "行事（変更）" },
    });
    expect(inPage.getByRole("button", { name: "ひな形を保存" })).toHaveClass("btn-primary");
  }, 20000);

  it("the duty save stands quiet again when a change weekday is unticked and ticked again (Issue #239 review)", async () => {
    // The fixture duty turns without change weekdays; give
    // it 月・水 so the editor opens on a stored set.
    const base = createDevApi();
    const api: ScheduleApi = {
      ...base,
      getBootstrap: async (): Promise<BootstrapData> => {
        const bootstrap = await base.getBootstrap();
        return {
          ...bootstrap,
          dutyDefinitions: bootstrap.dutyDefinitions.map((d) =>
            d.id === "duty-day" && d.rotation
              ? { ...d, rotation: { ...d.rotation, changeWeekdays: ["mon", "wed"] } }
              : d,
          ),
        };
      },
    };
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "当番と順番");

    const dutyRow = inPage.getByText("日番").closest("tr") as HTMLElement;
    fireEvent.click(within(dutyRow).getByRole("button", { name: "編集" }));
    const save = () => inPage.getByRole("button", { name: "当番を保存" });
    expect(save()).not.toHaveClass("btn-primary");
    // Unticking 水 — not the first day — lights the save;
    // ticking it again appends it where it stood, the
    // stored shape is back, and the save stands quiet.
    fireEvent.click(inPage.getByLabelText("水"));
    expect(save()).toHaveClass("btn-primary");
    fireEvent.click(inPage.getByLabelText("水"));
    expect(save()).not.toHaveClass("btn-primary");
    // Unticking 月 — the first day — and ticking it again
    // moves it to the end: the set is the same, but a
    // weekly duty takes its first day as the start of its
    // week, so the save stays lit. That is a change.
    fireEvent.click(inPage.getByLabelText("月"));
    expect(save()).toHaveClass("btn-primary");
    fireEvent.click(inPage.getByLabelText("月"));
    expect(save()).toHaveClass("btn-primary");
  }, 20000);

  it("a duty whose change weekdays start on 水 keeps that start when another day is ticked and unticked (Issue #239 re-review)", async () => {
    // A weekly duty whose stored weekdays stand [水, 月]:
    // 水 is the start of its week. Ticking 火 and unticking
    // it again must neither light the save nor, when the
    // save is pressed anyway, write the days back in the
    // week's own order — the stored order stands.
    const base = createDevApi();
    const savedWeekdays: (string[] | null)[] = [];
    const api: ScheduleApi = {
      ...base,
      getBootstrap: async (): Promise<BootstrapData> => {
        const bootstrap = await base.getBootstrap();
        return {
          ...bootstrap,
          dutyDefinitions: bootstrap.dutyDefinitions.map((d) =>
            d.id === "duty-day" && d.rotation
              ? {
                  ...d,
                  granularity: "week",
                  rotation: { ...d.rotation, changeWeekdays: ["wed", "mon"] },
                }
              : d,
          ),
        };
      },
      upsertDutyDefinition: async (input) => {
        const rotation = input["rotation"] as { changeWeekdays?: string[] | null } | null;
        savedWeekdays.push(rotation?.changeWeekdays ?? null);
        return base.upsertDutyDefinition(input);
      },
    };
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "当番と順番");

    const dutyRow = inPage.getByText("日番").closest("tr") as HTMLElement;
    fireEvent.click(within(dutyRow).getByRole("button", { name: "編集" }));
    const save = () => inPage.getByRole("button", { name: "当番を保存" });
    expect(save()).not.toHaveClass("btn-primary");
    fireEvent.click(inPage.getByLabelText("火"));
    expect(save()).toHaveClass("btn-primary");
    fireEvent.click(inPage.getByLabelText("火"));
    expect(save()).not.toHaveClass("btn-primary");
    // Saving anyway writes the stored order back untouched:
    // 水 still stands first, so the week still starts on 水.
    fireEvent.click(save());
    await waitFor(() => expect(savedWeekdays).toEqual([["wed", "mon"]]));
  }, 20000);

  it("the duty save stands quiet again when the weekday choice is given up after changing it (Issue #239 review)", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "当番と順番");

    // The fixture duty turns without change weekdays.
    // Enabling the choice lights the save — the stored
    // record would gain a set — but changing the days and
    // then giving the choice up leaves nothing the save
    // would write differently, and the save stands quiet.
    const dutyRow = inPage.getByText("日番").closest("tr") as HTMLElement;
    fireEvent.click(within(dutyRow).getByRole("button", { name: "編集" }));
    const save = () => inPage.getByRole("button", { name: "当番を保存" });
    expect(save()).not.toHaveClass("btn-primary");
    fireEvent.click(inPage.getByLabelText(/交代する曜日を決める/));
    expect(save()).toHaveClass("btn-primary");
    fireEvent.click(inPage.getByLabelText("水"));
    fireEvent.click(inPage.getByLabelText(/交代する曜日を決める/));
    expect(save()).not.toHaveClass("btn-primary");
  }, 20000);

  it("the template save stands quiet again when an additional item is unticked and ticked again (Issue #239 review)", async () => {
    // Give the 行事 template two additional items, so the
    // editor opens on a stored set of ticks.
    const base = createDevApi();
    const api: ScheduleApi = {
      ...base,
      getBootstrap: async (): Promise<BootstrapData> => {
        const bootstrap = await base.getBootstrap();
        return {
          ...bootstrap,
          kindTemplates: bootstrap.kindTemplates.map((t) =>
            t.id === "tpl-event" ? { ...t, itemDefinitionIds: ["item-lunch", "item-cleaning"] } : t,
          ),
        };
      },
    };
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "入力のひな形");
    const templateRow = [...document.querySelectorAll(".settings-table tbody tr")].find(
      (tr) => tr.querySelector("td")?.textContent === "行事",
    ) as HTMLElement;
    fireEvent.click(within(templateRow).getByRole("button", { name: "編集" }));
    const save = () => inPage.getByRole("button", { name: "ひな形を保存" });
    expect(save()).not.toHaveClass("btn-primary");
    // Unticking 給食 lights the save; ticking it again puts
    // the stored set back — appended at the array's end, but
    // the same set — and the save stands quiet.
    fireEvent.click(inPage.getByLabelText("給食"));
    expect(save()).toHaveClass("btn-primary");
    fireEvent.click(inPage.getByLabelText("給食"));
    expect(save()).not.toHaveClass("btn-primary");
  }, 20000);

  it("moving a template step up or down swaps it with its neighbour (Issue #257)", async () => {
    // Capture what the save writes, so the stored order is
    // checked, not just the editor's.
    const base = createDevApi();
    let savedStepKinds: string[] | null = null;
    const api: ScheduleApi = {
      ...base,
      upsertKindTemplate: async (input) => {
        savedStepKinds = (input.steps as { kind: string }[]).map((s) => s.kind);
        return base.upsertKindTemplate(input);
      },
    };
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "入力のひな形");
    const templateRow = [...document.querySelectorAll(".settings-table tbody tr")].find(
      (tr) => tr.querySelector("td")?.textContent === "行事",
    ) as HTMLElement;
    fireEvent.click(within(templateRow).getByRole("button", { name: "編集" }));

    const stepKinds = () =>
      (inPage.getAllByLabelText("聞く順番の種類") as HTMLSelectElement[]).map((s) => s.value);
    // The 行事 template asks 担当者 → 場所 → 時間.
    expect(stepKinds()).toEqual(["person", "location", "time"]);
    // The ends cannot move further, as before.
    expect(inPage.getByRole("button", { name: "1番目の入力を上へ" })).toBeDisabled();
    expect(inPage.getByRole("button", { name: "3番目の入力を下へ" })).toBeDisabled();

    // Down on the first step swaps it with the second: the
    // moved step stays, and nothing doubles up.
    fireEvent.click(inPage.getByRole("button", { name: "1番目の入力を下へ" }));
    expect(stepKinds()).toEqual(["location", "person", "time"]);

    // Up on the last step swaps it with the second.
    fireEvent.click(inPage.getByRole("button", { name: "3番目の入力を上へ" }));
    expect(stepKinds()).toEqual(["location", "time", "person"]);

    // Saving stores that same order.
    fireEvent.click(inPage.getByRole("button", { name: "ひな形を保存" }));
    await waitFor(() => expect(savedStepKinds).not.toBeNull());
    expect(savedStepKinds).toEqual(["location", "time", "person"]);
  }, 20000);

  it("a template opens in an editing screen of its own, and back returns to its 編集 (Issue #249)", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "入力のひな形");
    const templateRow = [...document.querySelectorAll(".settings-table tbody tr")].find(
      (tr) => tr.querySelector("td")?.textContent === "行事",
    ) as HTMLElement;
    const edit = within(templateRow).getByRole("button", { name: "編集" });
    fireEvent.click(edit);
    // The editor stands in place of the list.
    expect(inPage.getByRole("heading", { name: "行事を直す" })).toBeInTheDocument();
    expect(document.querySelector(".settings-table")).toBeNull();
    fireEvent.click(inPage.getByRole("button", { name: "一覧へ戻る" }));
    const editAgain = [...document.querySelectorAll(".settings-table tbody tr")]
      .find((tr) => tr.querySelector("td")?.textContent === "行事")
      ?.querySelector("button") as HTMLElement;
    await waitFor(() => expect(editAgain).toHaveFocus());
  }, 20000);

  it("a duplicated view's columns carry ids of their own, not the original's", async () => {
    const base = createDevApi();
    const savedInputs: Record<string, unknown>[] = [];
    const api: ScheduleApi = {
      ...base,
      upsertViewDefinition: async (input) => {
        savedInputs.push(input);
        return base.upsertViewDefinition(input);
      },
    };
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "表");

    const bootstrap = await base.getBootstrap();
    const original = bootstrap.views.find((v) => v.name === "職員用月表") as
      ViewDefinitionData | undefined;
    expect(original).toBeDefined();
    const originalIds = new Set((original as ViewDefinitionData).columns.map((c) => c.id));
    expect(originalIds.size).toBeGreaterThan(0);

    fireEvent.click(inPage.getByRole("button", { name: "職員用月表" }));
    fireEvent.click(inPage.getByRole("button", { name: "この表を複製して追加" }));
    fireEvent.click(inPage.getByRole("button", { name: "表を保存" }));
    await waitFor(() =>
      expect(inPage.getByRole("heading", { name: "職員用月表のコピーの設定" })).toBeInTheDocument(),
    );

    // A column's id is unique across the school's views on
    // the server (the view_columns primary key is (school_id,
    // id)), so a copy that kept the original's ids could not
    // be saved there (PR #171 review). The development
    // adapter does not check, so what was sent is what this
    // test reads.
    expect(savedInputs).toHaveLength(1);
    const copiedColumns = (savedInputs[0] as Record<string, unknown>).columns as { id: string }[];
    expect(copiedColumns).toHaveLength(originalIds.size);
    for (const column of copiedColumns) {
      expect(originalIds.has(column.id)).toBe(false);
    }
    expect(new Set(copiedColumns.map((c) => c.id)).size).toBe(copiedColumns.length);
  }, 20000);

  it("gives the sample's headings the table's narrow padding where the table does (Issue #271)", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    // The table's own headings: which columns stand narrow.
    const narrowIn = (selector: string) =>
      new Map(
        [...document.querySelectorAll<HTMLElement>(selector)].map((th) => [
          th.textContent ?? "",
          th.classList.contains("col-narrow"),
        ]),
      );
    await waitFor(() =>
      expect(document.querySelectorAll(".rows-table thead th.col-head").length).toBeGreaterThan(2),
    );
    const table = narrowIn(".rows-table thead th.col-head");
    expect([...table.values()]).toContain(true);
    expect([...table.values()]).toContain(false);
    const inPage = await openSettings();
    goTo(inPage, "表");
    fireEvent.click(inPage.getByRole("button", { name: "職員用月表" }));
    // The sample's headings match them, column by column, so a
    // heading has the same room in both (review MUST 3).
    expect(narrowIn(".settings-preview thead th.col-head")).toEqual(table);
  }, 20000);

  it("reorders a view's columns by dragging the column rows and the sample headings", async () => {
    const base = createDevApi();
    const savedInputs: Record<string, unknown>[] = [];
    const api: ScheduleApi = {
      ...base,
      upsertViewDefinition: async (input) => {
        savedInputs.push(input);
        return base.upsertViewDefinition(input);
      },
    };
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "表");
    fireEvent.click(inPage.getByRole("button", { name: "職員用月表" }));

    const columnRows = () => [...document.querySelectorAll<HTMLElement>(".settings-column-row")];
    const rowLabels = () =>
      columnRows().map((row) => row.querySelectorAll("span")[1]?.textContent ?? "");
    const previewHeads = () => {
      const preview = document.querySelector(".settings-preview") as HTMLElement;
      return [...preview.querySelectorAll("th")].map((th) => th.textContent ?? "");
    };

    const before = rowLabels();
    expect(before.length).toBeGreaterThan(2);
    expect(previewHeads()).toEqual(["日付", ...before]);
    // The id behind each label, in the order the screen shows
    // them, so the saved order can be checked against the drag.
    const bootstrap = await base.getBootstrap();
    const original = bootstrap.views.find((v) => v.name === "職員用月表") as ViewDefinitionData;
    const idByLabel = new Map(before.map((label, i) => [label, original.columns[i]?.id]));

    // Dragging the first column row onto the third moves it
    // there — in the list and in the sample alike. While it is
    // held, the row under the drag is marked at the edge where
    // the column will land: moving down, that is the target's
    // far edge (the move takes the column out first, so it
    // ends up after the target) — in the list and, mirrored,
    // in the sample's heading.
    fireEvent.dragStart(columnRows()[0] as HTMLElement);
    fireEvent.dragOver(columnRows()[2] as HTMLElement);
    expect(columnRows()[2]).toHaveClass("drag-over-after");
    const headsDuring = document.querySelectorAll(".settings-preview th");
    expect(headsDuring[3]).toHaveClass("drag-over-after");
    fireEvent.drop(columnRows()[2] as HTMLElement);
    const afterRowDrag = [before[1], before[2], before[0], ...before.slice(3)] as string[];
    expect(rowLabels()).toEqual(afterRowDrag);
    expect(previewHeads()).toEqual(["日付", ...afterRowDrag]);

    // The sample's headings drag too: dropping the first
    // column's heading on the second's swaps them back.
    const heads = document.querySelectorAll(".settings-preview th");
    fireEvent.dragStart(heads[1] as HTMLElement);
    fireEvent.drop(heads[2] as HTMLElement);
    const afterHeadDrag = [afterRowDrag[1], afterRowDrag[0], ...afterRowDrag.slice(2)] as string[];
    expect(rowLabels()).toEqual(afterHeadDrag);
    expect(previewHeads()).toEqual(["日付", ...afterHeadDrag]);

    // Saving sends the columns in the dragged order, numbered
    // from 1 in that order.
    fireEvent.click(inPage.getByRole("button", { name: "表を保存" }));
    await waitFor(() => expect(savedInputs).toHaveLength(1));
    const savedColumns = (savedInputs[0] as Record<string, unknown>).columns as {
      id: string;
      sort: number;
    }[];
    expect(savedColumns.map((c) => c.id)).toEqual(
      afterHeadDrag.map((label) => idByLabel.get(label)),
    );
    expect(savedColumns.map((c) => c.sort)).toEqual(savedColumns.map((_, i) => i + 1));
  }, 20000);

  it("marks the near edge when a column is dragged up, and lands it there", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "表");
    fireEvent.click(inPage.getByRole("button", { name: "職員用月表" }));

    const columnRows = () => [...document.querySelectorAll<HTMLElement>(".settings-column-row")];
    const rowLabels = () =>
      columnRows().map((row) => row.querySelectorAll("span")[1]?.textContent ?? "");
    const before = rowLabels();
    expect(before.length).toBeGreaterThan(3);

    // Dragging the fourth column's sample heading onto the
    // second's: moving up, the mark stands at the target's near
    // edge, and the column lands exactly there.
    const heads = document.querySelectorAll(".settings-preview th");
    fireEvent.dragStart(heads[4] as HTMLElement);
    fireEvent.dragOver(heads[2] as HTMLElement);
    expect(heads[2]).toHaveClass("drag-over");
    expect(heads[2]).not.toHaveClass("drag-over-after");
    expect(columnRows()[1]).toHaveClass("drag-over");
    fireEvent.drop(heads[2] as HTMLElement);
    expect(rowLabels()).toEqual([
      before[0],
      before[3],
      before[1],
      before[2],
      ...before.slice(4),
    ] as string[]);
  }, 20000);

  it("stopping a duty removes it from the rotation, and resuming restores it", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "当番と順番");

    // Stopping a duty is the editor's 使用中 switch now
    // (the shared parts, Issue #249): on and off read as
    // aria-checked rather than a checkbox's checked state.
    const dutyRow = () => inPage.getByText("日番").closest("tr") as HTMLElement;
    fireEvent.click(within(dutyRow()).getByRole("button", { name: "編集" }));
    const activeBox = inPage.getByLabelText("使用中");
    expect(activeBox).toHaveAttribute("aria-checked", "true");
    fireEvent.click(activeBox);
    fireEvent.click(inPage.getByRole("button", { name: "当番を保存" }));
    await waitFor(() => expect(within(dutyRow()).getByText(/停止中/)).toBeInTheDocument());

    // Resume it: the mark goes away.
    fireEvent.click(within(dutyRow()).getByRole("button", { name: "編集" }));
    const stoppedBox = inPage.getByLabelText("使用中");
    expect(stoppedBox).toHaveAttribute("aria-checked", "false");
    fireEvent.click(stoppedBox);
    fireEvent.click(inPage.getByRole("button", { name: "当番を保存" }));
    await waitFor(() => expect(within(dutyRow()).queryByText(/停止中/)).not.toBeInTheDocument());
  }, 20000);

  it("revoking a public URL is a two-step action on the view's public tab", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "表");
    fireEvent.click(inPage.getByRole("button", { name: "保護者用月表" }));
    fireEvent.click(inPage.getByRole("tab", { name: "公開URL" }));

    // The block lists the fixture token, issued
    // 2026-11-01T09:00:00Z on the adapter. The line shows the
    // instant in the reader's zone (lib's conversion, pinned to
    // exact zones in lib.test.ts), not the UTC slice.
    const expectedIssued = formatIssuedAt("2026-11-01T09:00:00.000Z");
    let tokenRow: HTMLElement | undefined;
    await waitFor(() => {
      tokenRow = [...document.querySelectorAll<HTMLElement>(".public-url-block li")].find((li) =>
        li.textContent?.includes(`${expectedIssued} 発行`),
      );
      expect(tokenRow).toBeDefined();
    });
    const inToken = within(tokenRow as HTMLElement);
    expect(inToken.getByText(/（有効）/)).toBeInTheDocument();

    // The first click only arms the button and spells out that
    // the URL dies for good; the token is still live.
    fireEvent.click(inToken.getByRole("button", { name: "無効化" }));
    expect(inToken.getByRole("button", { name: "本当に無効化" })).toBeInTheDocument();
    expect(inToken.getByText(/無効化すると、この公開URLは使えなくなります/)).toBeInTheDocument();
    expect(inToken.getByText(/（有効）/)).toBeInTheDocument();

    // The second click revokes, and the row says so.
    fireEvent.click(inToken.getByRole("button", { name: "本当に無効化" }));
    await waitFor(() => expect(inToken.queryByText(/に無効化済み/)).toBeInTheDocument());
    expect(inToken.queryByRole("button", { name: "無効化" })).not.toBeInTheDocument();
  }, 20000);

  it("an issued public URL carries only dev=1 from the settings page's query", async () => {
    window.history.pushState({}, "", "/test-school/schedule/?other=1&x=2");
    try {
      render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
      await screen.findByText("開発用小学校");
      const inPage = await openSettings();
      goTo(inPage, "表");
      fireEvent.click(inPage.getByRole("button", { name: "保護者用月表" }));
      fireEvent.click(inPage.getByRole("tab", { name: "公開URL" }));

      // The settings page's own query (?other=1&x=2) must not
      // leak into a URL the school hands out.
      fireEvent.click(inPage.getByRole("button", { name: "公開URLを発行" }));
      const issued = (await inPage.findByLabelText("発行した公開URL")) as HTMLInputElement;
      await waitFor(() => expect(issued.value).toContain("/public-view/"));
      expect(issued.value.startsWith(`${window.location.origin}/test-school/schedule/`)).toBe(true);
      expect(issued.value).not.toContain("?");
      expect(issued.value).not.toContain("other");

      // dev=1 — and only dev=1 — rides along, so a development
      // page hands over a URL that opens against the same adapter.
      window.history.pushState({}, "", "/test-school/schedule/?dev=1&other=1");
      fireEvent.click(inPage.getByRole("button", { name: "公開URLを発行" }));
      await waitFor(() => expect(issued.value).toContain("?dev=1"));
      expect(issued.value.endsWith("?dev=1")).toBe(true);
      expect(issued.value).not.toContain("other");
    } finally {
      window.history.pushState({}, "", "/");
    }
  }, 20000);

  it("a master added through the relay shows in the masters list", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "教職員");

    fireEvent.click(inPage.getByRole("button", { name: "教職員を追加" }));
    fireEvent.change(inPage.getByLabelText("マスタの名前"), { target: { value: "高橋先生" } });
    fireEvent.change(inPage.getByLabelText("略称"), { target: { value: "高橋" } });
    fireEvent.click(inPage.getByRole("button", { name: "教職員を保存" }));
    await waitFor(() => expect(inPage.queryByText("高橋先生")).toBeInTheDocument());
  }, 20000);

  it("a day pattern's period times are picked on the 24-hour dial (Issue #192)", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "日課と時限");

    const row = inPage.getByText(/A日課/).closest("tr") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "編集" }));
    const editor = document.querySelector(".settings-form") as HTMLElement;
    if (!editor) throw new Error("the masters editor did not open");
    const firstPeriod = editor.querySelector(".settings-checks .settings-row") as HTMLElement;
    if (!firstPeriod) throw new Error("no period row in the editor");
    const inPeriod = within(firstPeriod);
    // The period's start is a clock picker now, not a browser
    // time input: the inner ring picks an afternoon hour.
    fireEvent.click(inPeriod.getByRole("button", { name: "開始を時計盤で選ぶ" }));
    // The dial floats at the page root (Issue #333).
    const overlay = within(document.querySelector(".clock-picker-overlay") as HTMLElement);
    fireEvent.click(overlay.getByRole("button", { name: "13時" }));
    fireEvent.click(overlay.getByRole("button", { name: "15分" }));
    expect(inPeriod.getByLabelText("開始（直接入力）")).toHaveValue("13:15");
    fireEvent.click(within(editor).getByRole("button", { name: "日課・時限を保存" }));

    // Reopening the pattern shows the picked time persisted.
    await waitFor(() => expect(document.querySelector(".settings-form")).toBeNull());
    const rowAgain = inPage.getByText(/A日課/).closest("tr") as HTMLElement;
    fireEvent.click(within(rowAgain).getByRole("button", { name: "編集" }));
    const editorAgain = document.querySelector(".settings-form") as HTMLElement;
    const firstPeriodAgain = editorAgain.querySelector(
      ".settings-checks .settings-row",
    ) as HTMLElement;
    expect(within(firstPeriodAgain).getByLabelText("開始（直接入力）")).toHaveValue("13:15");
  }, 20000);

  it("an Editor sees no settings button but does see the confirmation queue", async () => {
    const api = withRole(createDevApi(), "Editor", [
      "view.read",
      "daily.write",
      "duty.write",
      "publish",
      "view.layout",
      "master.write",
    ]);
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    expect(screen.queryByRole("button", { name: "設定" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "確認待ち" })).toBeInTheDocument();
  });

  it("deleting an item a view uses is refused, headed as a delete on the error line", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "項目");

    // 給食 is a column of the seeded views. The delete, in the
    // editor's foot, is armed then confirmed; the refusal names
    // the views and the item stays in the list (Issue #88). The
    // error line heads itself after the delete, not after a
    // save (Issue #99); the detail is the server's wording,
    // unchanged by the terminology pass.
    const lunchRow = inPage.getByText("給食").closest("tr") as HTMLElement;
    fireEvent.click(within(lunchRow).getByRole("button", { name: "編集" }));
    const editor = document.querySelector(".settings-editor") as HTMLElement;
    const inEditor = within(editor);
    fireEvent.click(inEditor.getByRole("button", { name: "削除" }));
    fireEvent.click(inEditor.getByRole("button", { name: "本当に削除" }));
    await waitFor(
      () =>
        expect(inPage.getByRole("alert")).toHaveTextContent(
          "削除できませんでした：この項目はビューで使われているので削除できません（使われているビュー：保護者用月表、生徒用月表、職員用カレンダー、職員用タイムライン、職員用タイムライン（時限）、職員用年間表、職員用月表、職員用週表（2週間））",
        ),
      { timeout: 5000 },
    );
    expect(inPage.getByRole("alert").textContent).not.toContain("保存できませんでした");
    // The item stays, and so does its editor.
    expect(inPage.getByRole("heading", { name: "給食を直す" })).toBeInTheDocument();
  }, 20000);

  it("a settings load that fails is headed as a load, not a save", async () => {
    const base = createDevApi();
    const api: ScheduleApi = {
      ...base,
      getDefinitions: async () => {
        throw new Error("定義の取得に失敗しました");
      },
    };
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();

    // The page's first load failed (Issue #99): the error line
    // says the settings could not be read, and the page stays
    // on its loading line — nothing was read.
    const alert = await inPage.findByRole("alert");
    expect(alert).toHaveTextContent("読み込めませんでした：定義の取得に失敗しました");
    expect(alert.textContent).not.toContain("保存できませんでした");
    expect(inPage.getByText("読み込み中…")).toBeInTheDocument();
  }, 20000);

  it("adding a period pre-fills the continuation of the last period's time (Issue #168)", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "日課と時限");

    const row = inPage.getByText(/A日課/).closest("tr") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "編集" }));
    const editor = document.querySelector(".settings-form") as HTMLElement;
    const periodRows = () => [
      ...editor.querySelectorAll<HTMLElement>(".settings-checks .settings-row"),
    ];
    // A日課's last period runs 14:30–15:20: the added period
    // starts where it ends and lasts the same 50 minutes.
    expect(periodRows()).toHaveLength(6);
    fireEvent.click(within(editor).getByRole("button", { name: "時限を追加" }));
    expect(periodRows()).toHaveLength(7);
    const added = within(periodRows()[6] as HTMLElement);
    expect(added.getByLabelText("開始（直接入力）")).toHaveValue("15:20");
    expect(added.getByLabelText("終了（直接入力）")).toHaveValue("16:10");
    expect(added.getByLabelText("時限の表示")).toHaveValue("7限");
  }, 20000);

  it("classes stand under their grade on the grades screen (Issue #168)", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "学年・クラス");

    const firstCells = () =>
      [...document.querySelectorAll(".settings-table tbody tr")].map(
        (tr) => tr.querySelector("td")?.textContent,
      );
    const cells = firstCells();
    const gradeAt = cells.indexOf("1年");
    expect(gradeAt).toBeGreaterThanOrEqual(0);
    // 1組 and 2組 stand directly under 1年, before 2年.
    expect(cells[gradeAt + 1]).toContain("1組");
    expect(cells[gradeAt + 2]).toContain("2組");
    expect(cells[gradeAt + 3]).toBe("2年");
    // The special-needs classes stand on the same screen.
    expect(inPage.getByText("ひまわり")).toBeInTheDocument();
    expect(inPage.getByRole("heading", { name: "特別支援学級" })).toBeInTheDocument();
  }, 20000);

  it("deleting a class or a grade lands focus on that kind's add button (Issue #249 review)", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "学年・クラス");

    // A class first: its row's 編集 is gone with the delete,
    // so focus lands on ［クラスを追加］ — the add button of
    // the class's own kind — and not nowhere.
    const classRow = [...document.querySelectorAll(".settings-table tbody tr")].find((tr) =>
      tr.querySelector("td")?.textContent?.startsWith("└"),
    ) as HTMLElement;
    const className = classRow.querySelector("td")?.textContent;
    fireEvent.click(within(classRow).getByRole("button", { name: "編集" }));
    fireEvent.click(inPage.getByRole("button", { name: "削除" }));
    fireEvent.click(inPage.getByRole("button", { name: "本当に削除" }));
    await waitFor(() => expect(inPage.getByRole("button", { name: "クラスを追加" })).toHaveFocus());
    expect(
      [...document.querySelectorAll(".settings-table tbody tr")].some(
        (tr) => tr.querySelector("td")?.textContent === className,
      ),
    ).toBe(false);

    // A grade next: focus lands on ［学年を追加］ the same way.
    const gradeRow = inPage.getByText("1年").closest("tr") as HTMLElement;
    fireEvent.click(within(gradeRow).getByRole("button", { name: "編集" }));
    fireEvent.click(inPage.getByRole("button", { name: "削除" }));
    fireEvent.click(inPage.getByRole("button", { name: "本当に削除" }));
    await waitFor(() => expect(inPage.getByRole("button", { name: "学年を追加" })).toHaveFocus());
    expect(inPage.queryByText("1年")).not.toBeInTheDocument();
  }, 20000);

  it("duties reorder by the keyboard-operable up and down buttons (Issue #168)", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "当番と順番");

    const rowNames = () =>
      [...document.querySelectorAll(".settings-table tbody tr")].map(
        (tr) => tr.querySelector("td")?.textContent,
      );
    // The fixture school has one duty; add a second so there
    // is an order to change.
    fireEvent.click(inPage.getByRole("button", { name: "当番を追加" }));
    fireEvent.change(inPage.getByLabelText("当番の名前"), { target: { value: "掃除当番" } });
    fireEvent.click(inPage.getByRole("button", { name: "当番を保存" }));
    await waitFor(() => expect(rowNames()).toHaveLength(2));
    const before = rowNames();
    const first = before[0] as string;
    fireEvent.click(inPage.getByRole("button", { name: "並べ替える" }));
    fireEvent.click(inPage.getByRole("button", { name: `${first}を下へ` }));
    await waitFor(() => expect(rowNames()[1]).toBe(first));
    fireEvent.click(inPage.getByRole("button", { name: `${first}を上へ` }));
    await waitFor(() => expect(rowNames()[0]).toBe(first));
  }, 20000);

  it("staff who have left are hidden until asked for (Issue #168)", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "教職員");

    // Stop 田中先生 (mark as no longer enrolled), then the
    // row leaves the table until the show-everyone box is on.
    const row = inPage.getByText("田中先生").closest("tr") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "編集" }));
    // 在籍中 is the shared switch now (Issue #249): on and
    // off read as aria-checked rather than a checkbox's
    // checked state.
    const activeBox = inPage.getByLabelText("在籍中");
    expect(activeBox).toHaveAttribute("aria-checked", "true");
    fireEvent.click(activeBox);
    fireEvent.click(inPage.getByRole("button", { name: "教職員を保存" }));
    await waitFor(() => expect(inPage.queryByText("田中先生")).not.toBeInTheDocument());

    fireEvent.click(inPage.getByLabelText("在籍していない人も表示"));
    await waitFor(() => expect(inPage.getByText("田中先生")).toBeInTheDocument());
    const backRow = inPage.getByText("田中先生").closest("tr") as HTMLElement;
    expect(within(backRow).getByText("在籍していない")).toBeInTheDocument();
  }, 20000);

  it("a class moves within its grade in one press even when another grade's class sits between in the stored order (Issue #168 review)", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "学年・クラス");

    const firstCells = () =>
      [...document.querySelectorAll(".settings-table tbody tr")].map(
        (tr) => tr.querySelector("td")?.textContent,
      );
    const addClass = async (name: string, gradeId: string) => {
      fireEvent.click(inPage.getByRole("button", { name: "クラスを追加" }));
      fireEvent.change(inPage.getByLabelText("マスタの名前"), { target: { value: name } });
      fireEvent.change(inPage.getByLabelText("クラスが属する学年"), {
        target: { value: gradeId },
      });
      fireEvent.click(inPage.getByRole("button", { name: "クラスを保存" }));
      await waitFor(() => expect(document.querySelector(".settings-form")).toBeNull());
    };

    // A class for 2年 first, then one for 1年: each new class
    // takes the largest stored number + 1, so the 1年 class is
    // stored after the 2年 one and the stored order differs
    // from the order standing under 1年.
    await addClass("4組", "grade-2");
    await addClass("3組", "grade-1");
    let cells = firstCells();
    const gradeAt = cells.indexOf("1年");
    expect(cells[gradeAt + 1]).toContain("1組");
    expect(cells[gradeAt + 2]).toContain("2組");
    expect(cells[gradeAt + 3]).toContain("3組");

    // One press of 上へ moves 3組 one place within 1年 — the
    // press must not be spent swapping with the 2年 class
    // that sits between them in the stored order.
    fireEvent.click(inPage.getByRole("button", { name: "並べ替える" }));
    fireEvent.click(inPage.getByRole("button", { name: "3組を上へ" }));
    await waitFor(() => {
      cells = firstCells();
      expect(cells[cells.indexOf("1年") + 2]).toContain("3組");
    });
    expect(cells[cells.indexOf("1年") + 3]).toContain("2組");
  }, 20000);

  it("a staff member moves among the people on screen in one press even when someone hidden sits between in the stored order (Issue #168 review)", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "教職員");

    const rowNames = () =>
      [...document.querySelectorAll(".settings-table tbody tr")].map(
        (tr) => tr.querySelector("td")?.textContent,
      );
    // 佐藤先生 stops being enrolled: hidden by default, but
    // still stored between 田中先生 and 鈴木先生.
    const row = inPage.getByText("佐藤先生").closest("tr") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "編集" }));
    fireEvent.click(inPage.getByLabelText("在籍中"));
    fireEvent.click(inPage.getByRole("button", { name: "教職員を保存" }));
    await waitFor(() => expect(inPage.queryByText("佐藤先生")).not.toBeInTheDocument());
    expect(rowNames()).toEqual(["田中先生", "鈴木先生"]);

    // One press of 上へ moves 鈴木先生 above 田中先生 on
    // screen — the press must not be spent swapping with the
    // hidden 佐藤先生 in the stored order.
    fireEvent.click(inPage.getByRole("button", { name: "並べ替える" }));
    fireEvent.click(inPage.getByRole("button", { name: "鈴木先生を上へ" }));
    await waitFor(() => expect(rowNames()[0]).toBe("鈴木先生"));
    expect(rowNames()[1]).toBe("田中先生");
  }, 20000);

  it("a staff member moves by drag in the reorder shape (Issue #239 review)", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "教職員");

    const rowNames = () =>
      [...document.querySelectorAll(".settings-table tbody tr")].map(
        (tr) => tr.querySelector("td")?.textContent,
      );
    expect(rowNames()).toEqual(["田中先生", "佐藤先生", "鈴木先生"]);
    // Outside the reorder shape the rows do not drag.
    const before = inPage.getByText("田中先生").closest("tr") as HTMLElement;
    expect(before.draggable).toBe(false);
    fireEvent.click(inPage.getByRole("button", { name: "並べ替える" }));
    // Dragging 田中先生 onto 鈴木先生 moves 田中先生 to the
    // foot: the rows between shift along.
    const firstRow = inPage.getByText("田中先生").closest("tr") as HTMLElement;
    const lastRow = inPage.getByText("鈴木先生").closest("tr") as HTMLElement;
    expect(firstRow.draggable).toBe(true);
    fireEvent.dragStart(firstRow);
    fireEvent.dragOver(lastRow);
    fireEvent.drop(lastRow);
    await waitFor(() => expect(rowNames()).toEqual(["佐藤先生", "鈴木先生", "田中先生"]));
  }, 20000);

  it("grades and classes move by drag in the reorder shape, classes within their grade (Issue #239 review)", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "学年・クラス");

    const firstCells = () =>
      [...document.querySelectorAll(".settings-table tbody tr")].map(
        (tr) => tr.querySelector("td")?.textContent ?? "",
      );
    const rowOf = (text: string) =>
      [...document.querySelectorAll<HTMLElement>(".settings-table tbody tr")].find((tr) =>
        (tr.querySelector("td")?.textContent ?? "").includes(text),
      ) as HTMLElement;
    fireEvent.click(inPage.getByRole("button", { name: "並べ替える" }));

    // Dragging 1年 onto 3年 moves the grade there, its
    // classes following it.
    fireEvent.dragStart(rowOf("1年"));
    fireEvent.dragOver(rowOf("3年"));
    fireEvent.drop(rowOf("3年"));
    await waitFor(() => expect(firstCells().slice(0, 3)).toEqual(["2年", "3年", "1年"]));
    expect(firstCells()[3]).toContain("1組");
    expect(firstCells()[4]).toContain("2組");

    // Dragging 2組 onto 1組 swaps the classes within 1年.
    fireEvent.dragStart(rowOf("2組"));
    fireEvent.dragOver(rowOf("1組"));
    fireEvent.drop(rowOf("1組"));
    await waitFor(() => expect(firstCells()[3]).toContain("2組"));
    expect(firstCells()[4]).toContain("1組");

    // A class dropped on a grade's row does not move: a
    // class never leaves its grade by a drag.
    fireEvent.dragStart(rowOf("1組"));
    fireEvent.dragOver(rowOf("2年"));
    fireEvent.drop(rowOf("2年"));
    expect(firstCells()[3]).toContain("2組");
    expect(firstCells()[4]).toContain("1組");
  }, 20000);

  it("targets move by drag in the reorder shape (Issue #239 review)", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "対象のまとまり");

    const targetNames = () =>
      [...document.querySelectorAll<HTMLElement>('[aria-label="対象の一覧"] tbody tr')].map(
        (tr) => tr.querySelector("td")?.textContent,
      );
    expect(targetNames()).toEqual(["①便", "②便", "③便", "④便"]);
    fireEvent.click(inPage.getByRole("button", { name: "並べ替える" }));
    // Dragging ①便 onto ③便 moves ①便 there: the rows
    // between shift along.
    const firstRow = inPage.getByText("①便").closest("tr") as HTMLElement;
    const thirdRow = inPage.getByText("③便").closest("tr") as HTMLElement;
    fireEvent.dragStart(firstRow);
    fireEvent.dragOver(thirdRow);
    fireEvent.drop(thirdRow);
    await waitFor(() => expect(targetNames()).toEqual(["②便", "③便", "①便", "④便"]));
  }, 20000);

  it("an added period takes the number after the largest in use, not the count (Issue #168 review)", () => {
    const draft = nextPeriodDraft([
      { period: "1", label: "1限", startsAt: "08:45", endsAt: "09:35" },
      { period: "3", label: "3限", startsAt: "10:45", endsAt: "11:35" },
    ]);
    expect(draft.period).toBe("4");
    expect(draft.label).toBe("4限");
    expect(draft.startsAt).toBe("11:35");
    expect(draft.endsAt).toBe("12:25");
  });

  it("an added period's end is held at 23:59 instead of wrapping past midnight (Issue #168 review)", () => {
    const draft = nextPeriodDraft([
      { period: "1", label: "1限", startsAt: "23:30", endsAt: "23:50" },
    ]);
    expect(draft.startsAt).toBe("23:50");
    expect(draft.endsAt).toBe("23:59");
  });

  it("a Viewer sees neither the settings nor the confirmation queue", async () => {
    const api = withRole(createDevApi(), "Viewer", ["view.read", "duty.write"]);
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    expect(screen.queryByRole("button", { name: "設定" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "確認待ち" })).not.toBeInTheDocument();
  });
});

describe("the view's event-time toggle (Issue #191)", () => {
  it("saves showEventTime in the view's layout params, and only that view's", async () => {
    const base = createDevApi();
    const savedInputs: Record<string, unknown>[] = [];
    const api: ScheduleApi = {
      ...base,
      upsertViewDefinition: async (input) => {
        savedInputs.push(input as Record<string, unknown>);
        return base.upsertViewDefinition(input);
      },
    };
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "表");

    fireEvent.click(inPage.getByRole("button", { name: "職員用月表" }));
    const toggle = inPage.getByRole("switch", { name: "時刻を表示する" });
    // A view that never said reads as shown.
    expect(toggle).toHaveAttribute("aria-checked", "true");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "false");
    fireEvent.click(inPage.getByRole("button", { name: "表を保存" }));
    await waitFor(() => expect(savedInputs).toHaveLength(1));
    expect(savedInputs[0]?.["layoutParams"]).toMatchObject({ showEventTime: false });
  }, 20000);

  it("offers no toggle on a timeline view, whose times are positions", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "表");

    fireEvent.click(inPage.getByRole("button", { name: "職員用タイムライン" }));
    expect(inPage.queryByRole("switch", { name: "時刻を表示する" })).not.toBeInTheDocument();
  }, 20000);
});

describe("the view's weekday and weekend-colour switches (Issue #249, point 6)", () => {
  it("saves showWeekday and weekendColor in the view's layout params", async () => {
    const base = createDevApi();
    const savedInputs: Record<string, unknown>[] = [];
    const api: ScheduleApi = {
      ...base,
      upsertViewDefinition: async (input) => {
        savedInputs.push(input as Record<string, unknown>);
        return base.upsertViewDefinition(input);
      },
    };
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "表");

    fireEvent.click(inPage.getByRole("button", { name: "職員用月表" }));
    const weekday = inPage.getByRole("switch", { name: "曜日を表示する" });
    const weekend = inPage.getByRole("switch", { name: "土日を色で区別する" });
    // A view that never said reads as shown and coloured.
    expect(weekday).toHaveAttribute("aria-checked", "true");
    expect(weekend).toHaveAttribute("aria-checked", "true");
    fireEvent.click(weekday);
    fireEvent.click(weekend);
    fireEvent.click(inPage.getByRole("button", { name: "表を保存" }));
    await waitFor(() => expect(savedInputs).toHaveLength(1));
    expect(savedInputs[0]?.["layoutParams"]).toMatchObject({
      showWeekday: false,
      weekendColor: false,
    });
  }, 20000);

  it("offers no weekday switch on a calendar, whose weekday heads name its columns", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "表");

    fireEvent.click(inPage.getByRole("button", { name: "職員用カレンダー" }));
    expect(inPage.queryByRole("switch", { name: "曜日を表示する" })).not.toBeInTheDocument();
    expect(inPage.getByRole("switch", { name: "土日を色で区別する" })).toBeInTheDocument();
  }, 20000);
});

describe("the calendar's entry-truncation switch (Issue #310)", () => {
  it("defaults to off on a calendar view and saves truncateEntries in layoutParams", async () => {
    const base = createDevApi();
    const savedInputs: Record<string, unknown>[] = [];
    const api: ScheduleApi = {
      ...base,
      upsertViewDefinition: async (input) => {
        savedInputs.push(input as Record<string, unknown>);
        return base.upsertViewDefinition(input);
      },
    };
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "表");

    fireEvent.click(inPage.getByRole("button", { name: "職員用カレンダー" }));
    const toggle = inPage.getByRole("switch", { name: "予定を省略する" });
    const saveButton = () => inPage.getByRole("button", { name: "表を保存" });
    // An unset calendar view defaults to full display (switch off).
    expect(toggle).toHaveAttribute("aria-checked", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "true");
    fireEvent.click(saveButton());
    await waitFor(() => {
      expect(savedInputs).toHaveLength(1);
      expect(saveButton()).not.toBeDisabled();
      expect(saveButton()).not.toHaveClass("btn-primary");
    });
    expect(savedInputs[0]?.["layoutParams"]).toMatchObject({ truncateEntries: true });

    // Turning it back off saves false.
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "false");
    fireEvent.click(saveButton());
    await waitFor(() => expect(savedInputs).toHaveLength(2));
    expect(savedInputs[1]?.["layoutParams"]).toMatchObject({ truncateEntries: false });
  }, 20000);

  it("offers the switch only on calendar_grid views, not on other layouts", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const inPage = await openSettings();
    goTo(inPage, "表");

    for (const viewName of [
      "職員用月表",
      "職員用週表（2週間）",
      "職員用年間表",
      "職員用タイムライン",
      "部活動表",
      "生徒用月表",
    ]) {
      fireEvent.click(inPage.getByRole("button", { name: viewName }));
      expect(inPage.queryByRole("switch", { name: "予定を省略する" })).not.toBeInTheDocument();
      fireEvent.click(inPage.getByRole("button", { name: "一覧へ戻る" }));
    }

    // Switching the layout select to calendar_grid shows the switch.
    fireEvent.click(inPage.getByRole("button", { name: "職員用月表" }));
    expect(inPage.queryByRole("switch", { name: "予定を省略する" })).not.toBeInTheDocument();
    fireEvent.change(inPage.getByLabelText("形"), { target: { value: "calendar_grid" } });
    expect(inPage.getByRole("switch", { name: "予定を省略する" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    fireEvent.change(inPage.getByLabelText("形"), { target: { value: "month_rows" } });
    expect(inPage.queryByRole("switch", { name: "予定を省略する" })).not.toBeInTheDocument();
  }, 20000);
});
