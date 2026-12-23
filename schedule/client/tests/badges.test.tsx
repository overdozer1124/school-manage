import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import type { ScheduleApi } from "../src/api";
import { createDevApi } from "../src/devAdapter";

afterEach(cleanup);

// Entry badges (Issue #251) on the screens: a badge stands
// before the title it marks — after the time, when the line
// carries one — in the tables; the detail modal offers the
// school's words and saves the choice on the record; the daily
// value editor offers the same choice and its saves carry it;
// and the settings screen keeps the words themselves. The
// development adapter stands in for the server, seeded with
// the two shipped words （確認・重要！), an excursion wearing
// 重要！ and a conference trip wearing 確認.

function cellFor(date: string, columnIndex: number): HTMLElement {
  const row = document.querySelector(`tr[data-date="${date}"]`);
  if (!row) throw new Error(`no row for ${date}`);
  const cell = row.querySelectorAll("td")[columnIndex];
  if (!cell) throw new Error(`no cell ${columnIndex} for ${date}`);
  return cell as HTMLElement;
}

async function renderApp(api: ScheduleApi) {
  render(<App api={api} initialAnchor="2026-11-15" />);
  await screen.findByText("開発用小学校");
  await waitFor(() => expect(document.querySelector('tr[data-date="2026-11-16"]')).not.toBeNull());
}

describe("entry badges on the screens (Issue #251)", () => {
  for (const [date, column, name] of [
    ["2026-11-12", 0, /遠足/],
    ["2026-11-20", 7, /県教研大会/],
  ] as const) {
    it(`adds and removes both movement labels for ${name}`, async () => {
      await renderApp(createDevApi());
      const line = () => within(cellFor(date, column)).getByRole("button", { name });
      for (const add of [true, false]) {
        fireEvent.click(line());
        const dialog = within(await screen.findByRole("dialog"));
        fireEvent.click(dialog.getByText(add ? "移動の印を付ける" : "移動の印を外す"));
        if (add)
          fireEvent.change(dialog.getByLabelText(/元の日/), { target: { value: "2026-11-09" } });
        fireEvent.click(dialog.getByRole("button", { name: "保存する" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        await waitFor(() => expect(line().textContent?.includes("11月9日から移動")).toBe(add));
        const source = cellFor("2026-11-09", column);
        expect(source.textContent?.includes(`→ 11月${date.slice(-2)}日へ移動`)).toBe(add);
        expect(Boolean(source.querySelector("s"))).toBe(add);
      }
    }, 20000);
    it(`cancels and restores ${name}`, async () => {
      await renderApp(createDevApi());
      const line = () => within(cellFor(date, column)).getByRole("button", { name });
      for (const cancel of [true, false]) {
        fireEvent.click(line());
        const dialog = within(await screen.findByRole("dialog"));
        if (column === 7 && cancel) {
          expect(dialog.getByText("この出張を削除")).toBeInTheDocument();
          expect(
            dialog.getByLabelText("確定度").parentElement!.nextElementSibling?.firstElementChild,
          ).toBe(dialog.getByText("中止にする"));
        }
        fireEvent.click(
          dialog.getByRole("button", { name: cancel ? "中止にする" : "中止を解除する" }),
        );
        fireEvent.click(dialog.getByRole("button", { name: "保存する" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        await waitFor(() => expect(line().textContent?.includes("中止")).toBe(cancel));
        expect(Boolean(line().querySelector("s"))).toBe(cancel);
      }
    }, 20000);
  }

  it("does not offer cancellation for leave", async () => {
    await renderApp(createDevApi());
    fireEvent.click(
      within(cellFor("2026-11-13", 8)).getByRole("button", { name: "佐藤先生 年休1日" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "休暇の詳細" });
    expect(within(dialog).queryByText("移動の印を付ける")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "中止にする" })).toBeNull();
  }, 20000);

  it("stands a seeded event's badge before its title", async () => {
    const api = createDevApi();
    await renderApp(api);

    // The excursion （遠足， 11/12) wears 重要！: the badge word
    // stands in the line, ahead of the title.
    const excursion = within(cellFor("2026-11-12", 0)).getByRole("button", {
      name: /遠足/,
    });
    const badge = excursion.querySelector(".entry-badge");
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toBe("重要！");
    expect(badge?.className).toContain("entry-badge-red");
    expect(excursion.textContent?.indexOf("重要！")).toBeLessThan(
      excursion.textContent?.indexOf("遠足") ?? 0,
    );
  }, 20000);

  it("an absence takes a badge in its modal, and the line wears it", async () => {
    const base = createDevApi();
    const saved: Record<string, unknown>[] = [];
    const api: ScheduleApi = {
      ...base,
      updateAbsence: async (input) => {
        saved.push(input.absence);
        return base.updateAbsence(input);
      },
    };
    await renderApp(api);

    fireEvent.click(
      within(cellFor("2026-11-20", 7)).getByRole("button", { name: "田中先生 県教研大会" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "出張の詳細" });
    const select = within(dialog).getByLabelText("バッジ");
    expect(select).toHaveValue("");
    fireEvent.change(select, { target: { value: "badge-confirm" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(saved[0]?.["badgeId"]).toBe("badge-confirm");
    await waitFor(() => {
      const line = within(cellFor("2026-11-20", 7)).getByRole("button", { name: /県教研大会/ });
      const badge = line.querySelector(".entry-badge");
      expect(badge?.textContent).toBe("確認");
      expect(badge?.className).toContain("entry-badge-blue");
    });
  }, 20000);

  it("the detail modal offers the school's words and saves the chosen badge on the event", async () => {
    const base = createDevApi();
    const saved: Record<string, unknown>[] = [];
    const api: ScheduleApi = {
      ...base,
      updateEvent: async (input) => {
        saved.push(input.event);
        return base.updateEvent(input);
      },
    };
    await renderApp(api);

    fireEvent.click(within(cellFor("2026-11-06", 0)).getByRole("button", { name: "授業参観" }));
    const dialog = await screen.findByRole("dialog", { name: "行事の詳細" });
    const select = within(dialog).getByLabelText("バッジ");
    expect(select).toHaveValue("");
    expect(within(dialog).getByRole("option", { name: "確認" })).toBeInTheDocument();
    expect(within(dialog).getByRole("option", { name: "重要！" })).toBeInTheDocument();

    fireEvent.change(select, { target: { value: "badge-important" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(saved).toHaveLength(1);
    expect(saved[0]?.["badgeId"]).toBe("badge-important");

    // And the line now wears it (the redraw follows the close).
    await waitFor(() => {
      const line = within(cellFor("2026-11-06", 0)).getByRole("button", { name: /授業参観/ });
      expect(line.querySelector(".entry-badge")?.textContent).toBe("重要！");
    });
  }, 20000);

  it("taking the badge off in the modal saves badgeId null", async () => {
    const base = createDevApi();
    const saved: Record<string, unknown>[] = [];
    const api: ScheduleApi = {
      ...base,
      updateEvent: async (input) => {
        saved.push(input.event);
        return base.updateEvent(input);
      },
    };
    await renderApp(api);

    fireEvent.click(within(cellFor("2026-11-12", 0)).getByRole("button", { name: /遠足/ }));
    const dialog = await screen.findByRole("dialog", { name: "行事の詳細" });
    const select = within(dialog).getByLabelText("バッジ");
    expect(select).toHaveValue("badge-important");
    fireEvent.change(select, { target: { value: "" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(saved[0]?.["badgeId"]).toBeNull();
    await waitFor(() => {
      const line = within(cellFor("2026-11-12", 0)).getByRole("button", { name: /遠足/ });
      expect(line.querySelector(".entry-badge")).toBeNull();
    });
  }, 20000);

  it("a daily value takes a badge in its cell editor, and the save carries it", async () => {
    const base = createDevApi();
    const setCalls: Record<string, unknown>[] = [];
    const baseSet = base.setDailyValue.bind(base);
    const api: ScheduleApi = {
      ...base,
      setDailyValue: async (input) => {
        setCalls.push(input as unknown as Record<string, unknown>);
        return baseSet(input);
      },
    };
    await renderApp(api);

    // The lunch cell of 11/16: choose 確認 for the standing
    // value — the badge saves at once, as a style does.
    const headers = [...document.querySelectorAll("thead th")];
    const lunchIndex = headers.findIndex((th) => th.textContent?.includes("給食"));
    if (lunchIndex < 1) throw new Error("the lunch column was not found");
    const lunchCell = cellFor("2026-11-16", lunchIndex - 1);
    fireEvent.click(lunchCell);
    const label = await within(lunchCell).findByText("基本（全校一律）");
    fireEvent.click(within(label.parentElement!).getByText("見た目"));
    const select = within(label.closest<HTMLElement>(".daily-editor-row")!).getByLabelText(
      "バッジ",
    );
    fireEvent.change(select, { target: { value: "badge-confirm" } });
    await waitFor(() => expect(setCalls.some((c) => c["badgeId"] === "badge-confirm")).toBe(true));

    // Close the editor and read the cell back: the badge stands
    // before the value.
    fireEvent.keyDown(select, { key: "Escape" });
    await waitFor(() =>
      expect(cellFor("2026-11-16", lunchIndex - 1).querySelector(".entry-badge")?.textContent).toBe(
        "確認",
      ),
    );
  }, 20000);
});

describe("badge changes in the undo history (Issue #251, 論点6)", () => {
  it("undoing a badge attach takes it off, and redoing puts it back", async () => {
    const api = createDevApi();
    await renderApp(api);

    fireEvent.click(within(cellFor("2026-11-06", 0)).getByRole("button", { name: "授業参観" }));
    const dialog = await screen.findByRole("dialog", { name: "行事の詳細" });
    fireEvent.change(within(dialog).getByLabelText("バッジ"), {
      target: { value: "badge-important" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => {
      const line = within(cellFor("2026-11-06", 0)).getByRole("button", { name: /授業参観/ });
      expect(line.querySelector(".entry-badge")?.textContent).toBe("重要！");
    });

    fireEvent.click(screen.getByRole("button", { name: "元に戻す" }));
    await waitFor(() => {
      const line = within(cellFor("2026-11-06", 0)).getByRole("button", { name: /授業参観/ });
      expect(line.querySelector(".entry-badge")).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: "やり直す" }));
    await waitFor(() => {
      const line = within(cellFor("2026-11-06", 0)).getByRole("button", { name: /授業参観/ });
      expect(line.querySelector(".entry-badge")?.textContent).toBe("重要！");
    });
  }, 20000);
});

describe("the badges settings screen (Issue #251)", () => {
  it("registers a word, and deleting a word in use first names the count", async () => {
    const base = createDevApi();
    const usageCalls: string[] = [];
    const api: ScheduleApi = {
      ...base,
      getBadgeUsage: async (input) => {
        usageCalls.push(input.id);
        return base.getBadgeUsage(input);
      },
    };
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    const page = (await screen.findByRole("heading", { name: "設定" })).closest(
      ".settings-page",
    ) as HTMLElement;
    const inPage = within(page);

    fireEvent.click(inPage.getByRole("button", { name: "バッジ" }));
    expect(inPage.getByRole("heading", { name: "バッジ" })).toBeInTheDocument();
    // The two seeded words stand in the list, drawn as badges.
    expect(page.querySelectorAll(".settings-table .entry-badge")).toHaveLength(2);

    // Register a new word.
    fireEvent.click(inPage.getByRole("button", { name: "バッジを追加" }));
    fireEvent.change(inPage.getByLabelText("バッジの言葉"), { target: { value: "提出" } });
    fireEvent.change(inPage.getByLabelText("バッジの色"), { target: { value: "green" } });
    fireEvent.click(inPage.getByRole("button", { name: "バッジを保存" }));
    await waitFor(() =>
      expect(
        [...page.querySelectorAll(".settings-table .entry-badge")].map((b) => b.textContent),
      ).toContain("提出"),
    );

    // Deleting 重要！ — which the excursion wears — first asks
    // with the count of entries wearing it.
    const row = [...page.querySelectorAll(".settings-table tbody tr")].find((tr) =>
      tr.textContent?.includes("重要！"),
    );
    if (!row) throw new Error("the 重要！ row was not found");
    fireEvent.click(within(row as HTMLElement).getByRole("button", { name: "編集" }));
    await waitFor(() => expect(usageCalls).toContain("badge-important"));
    fireEvent.click(inPage.getByRole("button", { name: "削除" }));
    expect(await inPage.findByText(/行事1件/)).toBeInTheDocument();
    fireEvent.click(inPage.getByRole("button", { name: "本当に削除" }));
    await waitFor(() =>
      expect(
        [...page.querySelectorAll(".settings-table .entry-badge")].map((b) => b.textContent),
      ).not.toContain("重要！"),
    );
  }, 20000);

  it("reopening a badge reads its count again, and the delete starts over (Issue #249 review)", async () => {
    const base = createDevApi();
    const usageCalls: string[] = [];
    const api: ScheduleApi = {
      ...base,
      getBadgeUsage: async (input) => {
        usageCalls.push(input.id);
        return base.getBadgeUsage(input);
      },
    };
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    const page = (await screen.findByRole("heading", { name: "設定" })).closest(
      ".settings-page",
    ) as HTMLElement;
    const inPage = within(page);
    fireEvent.click(inPage.getByRole("button", { name: "バッジ" }));

    const openImportant = () => {
      const row = [...page.querySelectorAll(".settings-table tbody tr")].find((tr) =>
        tr.textContent?.includes("重要！"),
      );
      if (!row) throw new Error("the 重要！ row was not found");
      fireEvent.click(within(row as HTMLElement).getByRole("button", { name: "編集" }));
    };
    const readsOfImportant = () => usageCalls.filter((id) => id === "badge-important").length;

    // The first opening reads the count, and arming the
    // delete stands the count's note beside the button.
    openImportant();
    await waitFor(() => expect(readsOfImportant()).toBe(1));
    fireEvent.click(inPage.getByRole("button", { name: "削除" }));
    expect(await inPage.findByText(/行事1件/)).toBeInTheDocument();

    // Back to the list and in again: the count is read
    // afresh, and the delete stands unarmed — the armed
    // 本当に削除 of the last visit is gone, so no one-press
    // delete waits without its warning.
    fireEvent.click(inPage.getByRole("button", { name: "一覧へ戻る" }));
    openImportant();
    await waitFor(() => expect(readsOfImportant()).toBe(2));
    expect(inPage.getByRole("button", { name: "削除" })).toBeInTheDocument();
    expect(inPage.queryByRole("button", { name: "本当に削除" })).not.toBeInTheDocument();
    fireEvent.click(inPage.getByRole("button", { name: "削除" }));
    expect(await inPage.findByText(/行事1件/)).toBeInTheDocument();

    // 変更をやめる keeps the count as well: reopen, change
    // the word, give the change up, and arming the delete
    // still stands the note — with no further read.
    fireEvent.click(inPage.getByRole("button", { name: "一覧へ戻る" }));
    openImportant();
    await waitFor(() => expect(readsOfImportant()).toBe(3));
    fireEvent.change(inPage.getByLabelText("バッジの言葉"), { target: { value: "重要" } });
    fireEvent.click(inPage.getByRole("button", { name: "変更をやめる" }));
    fireEvent.click(inPage.getByRole("button", { name: "削除" }));
    expect(await inPage.findByText(/行事1件/)).toBeInTheDocument();
    expect(readsOfImportant()).toBe(3);
  }, 20000);
});
