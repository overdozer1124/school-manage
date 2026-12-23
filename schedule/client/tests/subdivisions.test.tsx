import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import type { ScheduleApi } from "../src/api";
import { createDevApi } from "../src/devAdapter";

afterEach(cleanup);

// The absence subdivisions' settings section (Issue #84): an
// Admin maintains the school's classifications — the platform's
// definitions, kept through the relay — and what is saved is
// what the absence modal offers, through the bootstrap the App
// reads again after every save. The development adapter stands
// in for the two servers with the platform's verdicts mirrored:
// a classification an absence still uses cannot be deleted, and
// the refusal is a wording, not a raw error. An existing
// classification's key cannot change either — absences name
// their classification by key, so the form offers the key only
// when adding, and the adapter refuses a changed key outright.

function cellFor(date: string, columnIndex: number): HTMLElement {
  const row = document.querySelector(`tr[data-date="${date}"]`);
  if (!row) throw new Error(`no row for ${date}`);
  const cell = row.querySelectorAll("td")[columnIndex];
  if (!cell) throw new Error(`no cell ${columnIndex} for ${date}`);
  return cell as HTMLElement;
}

async function openSettings(api: ScheduleApi = createDevApi()) {
  render(<App api={api} initialAnchor="2026-11-15" />);
  await screen.findByText("開発用小学校");
  fireEvent.click(screen.getByRole("button", { name: "設定" }));
  // The settings are a page now (Issue #166): the subdivisions
  // stand on their own screen of it, in their present form.
  const page = (await screen.findByRole("heading", { name: "設定" })).closest(
    ".settings-page",
  ) as HTMLElement;
  const inDialog = within(page);
  fireEvent.click(inDialog.getByRole("button", { name: "休暇の分類" }));
  // The section's rows land with the page's loads.
  await waitFor(() => expect(inDialog.queryByText("年休")).toBeInTheDocument(), {
    timeout: 5000,
  });
  return { dialog: page, inDialog };
}

function rowOf(inDialog: ReturnType<typeof within>, text: string): HTMLElement {
  const row = inDialog.getByText(text).closest("tr");
  if (!row) throw new Error(`no settings row for ${text}`);
  return row as HTMLElement;
}

/** The delete stands in the row's editor now (Issue #168):
 *  open the editor, arm the delete there, and confirm it
 *  there. The note that spells out the refusal stands in the
 *  editor, next to the armed button. */
function editorOf(): HTMLElement {
  const editor = document.querySelector(".settings-editor");
  if (!editor) throw new Error("the subdivisions editor did not open");
  return editor as HTMLElement;
}

async function deleteViaEditor(
  inDialog: ReturnType<typeof within>,
  text: string,
): Promise<HTMLElement> {
  fireEvent.click(within(rowOf(inDialog, text)).getByRole("button", { name: "編集" }));
  const editor = editorOf();
  const inEditor = within(editor);
  fireEvent.click(inEditor.getByRole("button", { name: "削除" }));
  return editor;
}

describe("absence subdivisions in the settings (Issue #84)", () => {
  it("a classification added and renamed in the settings is offered by the absence modal", async () => {
    const { dialog, inDialog } = await openSettings();

    fireEvent.click(inDialog.getByRole("button", { name: "休暇の分類を追加" }));
    fireEvent.change(inDialog.getByLabelText("分類の名前"), { target: { value: "介護休暇" } });
    fireEvent.change(inDialog.getByLabelText("分類のキー"), { target: { value: "care" } });
    fireEvent.click(inDialog.getByRole("button", { name: "分類を保存" }));
    await waitFor(() => expect(inDialog.queryByText("介護休暇")).toBeInTheDocument(), {
      timeout: 5000,
    });

    // Rename it: the modal will offer the school's new word.
    fireEvent.click(within(rowOf(inDialog, "介護休暇")).getByRole("button", { name: "編集" }));
    fireEvent.change(inDialog.getByLabelText("分類の名前"), {
      target: { value: "介護休暇（家族）" },
    });
    fireEvent.click(inDialog.getByRole("button", { name: "分類を保存" }));
    await waitFor(() => expect(inDialog.queryByText("介護休暇（家族）")).toBeInTheDocument(), {
      timeout: 5000,
    });

    fireEvent.click(inDialog.getByRole("button", { name: "表に戻る" }));
    await waitFor(() => expect(document.querySelector(".settings-page")).not.toBeInTheDocument());

    // The leave on 11/13: its classification select now offers
    // the added classification under its renamed label.
    fireEvent.click(
      within(cellFor("2026-11-13", 8)).getByRole("button", { name: "佐藤先生 年休1日" }),
    );
    const leave = await screen.findByRole("dialog", { name: "休暇の詳細" });
    const select = within(leave).getByLabelText("休暇分類") as HTMLSelectElement;
    expect([...select.options].map((o) => o.text)).toContain("介護休暇（家族）");
    expect(dialog).not.toBeInTheDocument();
  }, 20000);

  it("an unused classification can be deleted, and a used one stops with the reason", async () => {
    const { inDialog } = await openSettings();

    // 病休 is named by no absence in the fixture: it deletes.
    const sickEditor = await deleteViaEditor(inDialog, "病休");
    fireEvent.click(within(sickEditor).getByRole("button", { name: "本当に削除" }));
    await waitFor(() => expect(inDialog.queryByText("病休")).not.toBeInTheDocument(), {
      timeout: 5000,
    });

    // 年休 is the leave on 11/13's classification: arming the
    // delete in its editor says so, and confirming is refused
    // with the reason in the page's error line — the row stays.
    const annualEditor = await deleteViaEditor(inDialog, "年休");
    expect(
      within(annualEditor).getByText("使っている不在がある分類は削除できません。"),
    ).toBeInTheDocument();
    fireEvent.click(within(annualEditor).getByRole("button", { name: "本当に削除" }));
    await waitFor(
      () =>
        expect(
          inDialog.queryByText(/この分類は不在で使われているため削除できません/),
        ).toBeInTheDocument(),
      { timeout: 5000 },
    );
    // The editor is a screen of its own (Issue #249): back on
    // the list, the refused classification's row still stands.
    fireEvent.click(inDialog.getByRole("button", { name: "一覧へ戻る" }));
    expect(inDialog.queryByText("年休")).toBeInTheDocument();
  }, 20000);

  it("the staff-visibility toggle saves with the classification, with the word about existing absences (Issue #203)", async () => {
    const api = createDevApi();
    const { inDialog } = await openSettings(api);

    fireEvent.click(within(rowOf(inDialog, "年休")).getByRole("button", { name: "編集" }));
    // The toggle is the shared parts' switch (Issue #249):
    // its state stands in aria-checked.
    const toggle = inDialog.getByLabelText("ほかの職員にもこの分類を見せる");
    // The shipped classifications start hidden.
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(
      inDialog.queryByText("切り替えると、この分類ですでにある休暇の見え方も変わります。"),
    ).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "true");
    // Flipping it says what it reaches: the absences already
    // taken under this classification change their showing too.
    expect(
      inDialog.getByText("切り替えると、この分類ですでにある休暇の見え方も変わります。"),
    ).toBeInTheDocument();

    fireEvent.click(inDialog.getByRole("button", { name: "分類を保存" }));
    await waitFor(async () => {
      const { items } = await api.getSubdivisions();
      expect(items.find((s) => s.key === "annual")?.visibleToStaff).toBe(true);
    });

    // Reopening the editor shows the stored setting.
    fireEvent.click(within(rowOf(inDialog, "年休")).getByRole("button", { name: "編集" }));
    expect(inDialog.getByLabelText("ほかの職員にもこの分類を見せる")).toHaveAttribute(
      "aria-checked",
      "true",
    );

    // A classification added without the toggle starts hidden.
    const { items } = await api.getSubdivisions();
    expect(items.find((s) => s.key === "sick")?.visibleToStaff).toBe(false);
  }, 20000);

  it("an existing classification's key cannot be changed in the edit form", async () => {
    const { inDialog } = await openSettings();

    fireEvent.click(within(rowOf(inDialog, "年休")).getByRole("button", { name: "編集" }));
    const keyInput = inDialog.getByLabelText("分類のキー") as HTMLInputElement;
    expect(keyInput).toBeDisabled();
    expect(keyInput.value).toBe("annual");

    // The name still edits, and the saved row keeps its key.
    fireEvent.change(inDialog.getByLabelText("分類の名前"), {
      target: { value: "年次休暇" },
    });
    fireEvent.click(inDialog.getByRole("button", { name: "分類を保存" }));
    await waitFor(() => expect(inDialog.queryByText("年次休暇")).toBeInTheDocument(), {
      timeout: 5000,
    });
  }, 20000);

  it("the development adapter refuses a key change on an existing classification", async () => {
    const api = createDevApi();
    const { items } = await api.getSubdivisions();
    const annual = items.find((s) => s.key === "annual");
    if (!annual) throw new Error("no annual subdivision in the fixture");
    await expect(
      api.updateSubdivision({ id: annual.id, record: { ...annual, key: "nenkyu" } }),
    ).rejects.toThrow("すでにある分類のキーは変更できません");

    // A name-only update still goes through, key untouched.
    const renamed = await api.updateSubdivision({
      id: annual.id,
      record: { ...annual, label: "年次休暇" },
    });
    expect(renamed.label).toBe("年次休暇");
    expect(renamed.key).toBe("annual");
  });

  it("moving a classification in the settings reorders the modal's choices (Issue #91)", async () => {
    const { inDialog } = await openSettings();

    const rowLabels = () =>
      [...document.querySelectorAll(".settings-table tbody tr")].map(
        (tr) => tr.querySelector("td")?.textContent,
      );
    // The shipped order is the school's reading order, not the
    // key's: その他 is last.
    expect(rowLabels()).toEqual([
      "年休",
      "特休",
      "夏特",
      "病休",
      "看護",
      "振休",
      "職専免",
      "その他",
    ]);

    // The move buttons stand only in the list's reorder
    // shape (Issue #239).
    fireEvent.click(inDialog.getByRole("button", { name: "並べ替える" }));

    // The first row cannot move up; moving 年休 down swaps it
    // with 特休.
    const annualRow = rowOf(inDialog, "年休");
    expect(within(annualRow).getByRole("button", { name: "年休を上へ" })).toBeDisabled();
    fireEvent.click(within(annualRow).getByRole("button", { name: "年休を下へ" }));
    await waitFor(() => expect(rowLabels()[0]).toBe("特休"), { timeout: 5000 });
    expect(rowLabels()[1]).toBe("年休");

    fireEvent.click(inDialog.getByRole("button", { name: "表に戻る" }));
    await waitFor(() => expect(document.querySelector(".settings-page")).not.toBeInTheDocument());

    // The absence modal offers the classifications in the new
    // order.
    fireEvent.click(
      within(cellFor("2026-11-13", 8)).getByRole("button", { name: "佐藤先生 年休1日" }),
    );
    const leave = await screen.findByRole("dialog", { name: "休暇の詳細" });
    const select = within(leave).getByLabelText("休暇分類") as HTMLSelectElement;
    expect([...select.options].map((o) => o.text)).toEqual([
      "（なし）",
      "特休",
      "年休",
      "夏特",
      "病休",
      "看護",
      "振休",
      "職専免",
      "その他",
    ]);
  }, 20000);

  it("the development adapter appends a classification created without a sort (Issue #91)", async () => {
    const api = createDevApi();
    const created = await api.createSubdivision({
      record: { id: "subdiv-care", code: "leave", key: "care", label: "介護休暇" },
    });
    expect(created.sort).toBe(90);
    const { items } = await api.getSubdivisions();
    expect(items[items.length - 1]?.key).toBe("care");
    // And a rename that sends no sort keeps the stored one.
    const renamed = await api.updateSubdivision({
      id: "subdiv-care",
      record: { ...created, label: "介護休暇（家族）" },
    });
    expect(renamed.sort).toBe(90);
  });

  it("applying the defaults brings back a deleted default classification", async () => {
    const { inDialog } = await openSettings();

    const compensatoryEditor = await deleteViaEditor(inDialog, "振休");
    fireEvent.click(within(compensatoryEditor).getByRole("button", { name: "本当に削除" }));
    await waitFor(() => expect(inDialog.queryByText("振休")).not.toBeInTheDocument(), {
      timeout: 5000,
    });

    // The defaults are applied from the 標準の構成 screen
    // alone (Issue #237): this screen only points there.
    expect(
      inDialog.queryByRole("button", { name: "既定の休暇分類を入れる" }),
    ).not.toBeInTheDocument();
    fireEvent.click(inDialog.getByRole("button", { name: "標準の構成を開く" }));
    await inDialog.findByRole("heading", { name: "標準の構成" });
    fireEvent.click(inDialog.getByRole("button", { name: "既定の休暇分類を入れる" }));
    expect(
      await inDialog.findByText("既定の休暇分類を1件入れました", undefined, { timeout: 5000 }),
    ).toBeInTheDocument();

    // And with every default in place, the same button says so.
    fireEvent.click(inDialog.getByRole("button", { name: "既定の休暇分類を入れる" }));
    await waitFor(
      () => expect(inDialog.queryByText("既定の休暇分類はすでに入っています")).toBeInTheDocument(),
      { timeout: 5000 },
    );

    // Back on this screen, the restored classification stands.
    fireEvent.click(inDialog.getByRole("button", { name: "休暇の分類" }));
    await waitFor(() => expect(inDialog.queryByText("振休")).toBeInTheDocument(), {
      timeout: 5000,
    });
  }, 20000);
});

// A reorder whose save fails part-way (Issue #98): the rows
// before the failure are already saved, with new numbers and
// revisions, so the section reads the list back even on
// failure — the screen shows what is actually stored, and the
// next move sends the stored revisions instead of failing
// again on the stale ones it would otherwise still hold.

/** The development adapter with another admin at work: the
 *  second subdivision save finds its row already saved by
 *  someone else (the same record written back, revision moved
 *  on), so the save's revision no longer matches and the
 *  adapter refuses it the platform's way. The first row's
 *  save, though, has already landed. */
function apiWithConcurrentSave(): ScheduleApi {
  const base = createDevApi();
  let saves = 0;
  return {
    ...base,
    async updateSubdivision(input) {
      saves += 1;
      if (saves === 2) {
        const { items } = await base.getSubdivisions();
        const current = items.find((s) => s.id === input.id);
        if (current) {
          await base.updateSubdivision({ id: current.id, record: { ...current } });
        }
      }
      return base.updateSubdivision(input);
    },
  };
}

/** The second save fails, and the re-read behind it fails
 *  too: the error line must still show the save's error, not
 *  the re-read's. */
function apiWithFailingSaveAndRead(): ScheduleApi {
  const base = createDevApi();
  let saves = 0;
  let readFails = false;
  return {
    ...base,
    async getSubdivisions() {
      if (readFails) throw new Error("分類を読み直せませんでした");
      return base.getSubdivisions();
    },
    async updateSubdivision(input) {
      saves += 1;
      if (saves === 2) {
        readFails = true;
        throw new Error("ほかの人が先に変更しました");
      }
      return base.updateSubdivision(input);
    },
  };
}

describe("a reorder save that fails part-way (Issue #98)", () => {
  function leaveRowLabels(inDialog: ReturnType<typeof within>): (string | undefined)[] {
    void inDialog;
    return [...document.querySelectorAll(".settings-table tbody tr")].map(
      (tr) => tr.querySelector("td")?.textContent,
    );
  }

  it("a move whose second save fails leaves the list showing the saved state, with the error", async () => {
    const api = apiWithConcurrentSave();
    const { inDialog } = await openSettings(api);
    fireEvent.click(inDialog.getByRole("button", { name: "並べ替える" }));

    // 病休 down: 看護 is saved first with its new number 40,
    // then 病休's save is refused — its revision has moved on.
    fireEvent.click(within(rowOf(inDialog, "病休")).getByRole("button", { name: "病休を下へ" }));
    await waitFor(
      () => expect(inDialog.queryByText(/ほかの人が先に変更しました/)).toBeInTheDocument(),
      { timeout: 5000 },
    );

    // The list was read back: it shows what is actually
    // saved. 看護 carries its new number 40, level with
    // 病休's 40, and the key order puts 看護 first — the
    // swap the first save landed is the one on screen.
    await waitFor(
      () =>
        expect(leaveRowLabels(inDialog)).toEqual([
          "年休",
          "特休",
          "夏特",
          "看護",
          "病休",
          "振休",
          "職専免",
          "その他",
        ]),
      { timeout: 5000 },
    );
    const { items } = await api.getSubdivisions();
    expect(items.find((s) => s.key === "nursing")).toMatchObject({ sort: 40, revision: 2 });
    expect(items.find((s) => s.key === "sick")).toMatchObject({ sort: 40, revision: 2 });
  }, 20000);

  it("moving again after the failed move works, on the refreshed revisions", async () => {
    const api = apiWithConcurrentSave();
    const { inDialog } = await openSettings(api);
    fireEvent.click(inDialog.getByRole("button", { name: "並べ替える" }));

    fireEvent.click(within(rowOf(inDialog, "病休")).getByRole("button", { name: "病休を下へ" }));
    await waitFor(
      () => expect(inDialog.queryByText(/ほかの人が先に変更しました/)).toBeInTheDocument(),
      { timeout: 5000 },
    );
    await waitFor(() => expect(leaveRowLabels(inDialog)[3]).toBe("看護"), {
      timeout: 5000,
    });

    // 看護 down puts it back below 病休. Its save sends the
    // revision the re-read brought in, so it goes through —
    // on the stale revision the section held before the
    // re-read, it would be refused the same way again.
    fireEvent.click(within(rowOf(inDialog, "看護")).getByRole("button", { name: "看護を下へ" }));
    await waitFor(() => expect(leaveRowLabels(inDialog)[3]).toBe("病休"), {
      timeout: 5000,
    });
    expect(leaveRowLabels(inDialog)[4]).toBe("看護");
    expect(inDialog.queryByText(/ほかの人が先に変更しました/)).not.toBeInTheDocument();
  }, 20000);

  it("a re-read that fails after the failed save still shows the save's error", async () => {
    const api = apiWithFailingSaveAndRead();
    const { inDialog } = await openSettings(api);
    fireEvent.click(inDialog.getByRole("button", { name: "並べ替える" }));

    fireEvent.click(within(rowOf(inDialog, "病休")).getByRole("button", { name: "病休を下へ" }));
    await waitFor(
      () =>
        expect(
          inDialog.queryByText("保存できませんでした：ほかの人が先に変更しました"),
        ).toBeInTheDocument(),
      { timeout: 5000 },
    );
    expect(inDialog.queryByText(/分類を読み直せませんでした/)).not.toBeInTheDocument();
  }, 20000);
});

// The same failed move, seen from behind the panel (Issue
// #108): the rows before the failure are already stored, so
// the bootstrap the App reads is re-read even on failure —
// the absence modal offers its classifications in the stored
// order, not the order from before the move. The panel's
// error line still heads itself as a failed save.

describe("a reorder save that fails part-way, behind the panel (Issue #108)", () => {
  it("the absence modal offers the saved order after the failed move, with the save's error shown", async () => {
    const api = apiWithConcurrentSave();
    const { inDialog } = await openSettings(api);

    // 病休 down: 看護's save lands with its new number, then
    // 病休's is refused — the same failure as Issue #98's.
    fireEvent.click(inDialog.getByRole("button", { name: "並べ替える" }));
    fireEvent.click(within(rowOf(inDialog, "病休")).getByRole("button", { name: "病休を下へ" }));
    await waitFor(
      () =>
        expect(
          inDialog.queryByText("保存できませんでした：ほかの人が先に変更しました"),
        ).toBeInTheDocument(),
      { timeout: 5000 },
    );

    fireEvent.click(inDialog.getByRole("button", { name: "表に戻る" }));
    await waitFor(() => expect(document.querySelector(".settings-page")).not.toBeInTheDocument());

    // The modal's choices are the stored order: 看護 carries
    // its new number 40, level with 病休's, and the key order
    // puts 看護 first — the swap the first save landed. Before
    // this fix the bootstrap was not re-read on failure, and
    // the modal kept 病休 before 看護 until the next save or
    // a reopen.
    fireEvent.click(
      within(cellFor("2026-11-13", 8)).getByRole("button", { name: "佐藤先生 年休1日" }),
    );
    const leave = await screen.findByRole("dialog", { name: "休暇の詳細" });
    const select = within(leave).getByLabelText("休暇分類") as HTMLSelectElement;
    await waitFor(
      () =>
        expect([...select.options].map((o) => o.text)).toEqual([
          "（なし）",
          "年休",
          "特休",
          "夏特",
          "看護",
          "病休",
          "振休",
          "職専免",
          "その他",
        ]),
      { timeout: 5000 },
    );
  }, 20000);
});
