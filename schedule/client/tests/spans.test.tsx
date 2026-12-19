import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import { createDevApi } from "../src/devAdapter";

afterEach(cleanup);

// Entries covering several days (Issue #267): the month and week
// rows and the transposed table draw such an entry across its
// days, the way the school chose in its settings — 案C the line
// (the default), 案A the arrow, 案B the frame with the name in
// vertical writing. The development fixtures carry 修学旅行
// (11/4–11/6), 読書週間 (11/5–11/9, beside it), 秋の作品展
// (10/29–11/2, cut by the month's start), 個人面談 (11/27–12/2,
// cut by its end), a three-day trip in 職員動静 and two club
// events in the 部活動表.

function rowOf(date: string): HTMLElement {
  return document.querySelector(`tbody tr[data-date="${date}"]`) as HTMLElement;
}

/** The cell of a row that holds the given words. */
function cellWith(date: string, text: string): HTMLElement {
  const cell = [...rowOf(date).querySelectorAll("td")].find((td) =>
    (td.textContent ?? "").includes(text),
  );
  if (!cell) throw new Error(`no cell on ${date} with ${text}`);
  return cell as HTMLElement;
}

async function openApp(api = createDevApi()) {
  render(<App api={api} initialAnchor="2026-11-15" />);
  await screen.findByText("開発用小学校");
  await waitFor(() => expect(rowOf("2026-11-05")).not.toBeNull());
  return api;
}

describe("the span drawing on the month rows (Issue #267)", () => {
  it("案C by default: the line in its lane, the period on the first day, the name quiet after", async () => {
    await openApp();
    const start = cellWith("2026-11-04", "修学旅行 4日〜6日");
    expect(start).toHaveClass("span-cell", "span-line", "span-down");
    expect(start.querySelector(".span-seg.span-seg-line.span-head")).not.toBeNull();
    const middle = cellWith("2026-11-05", "読書週間 5日〜9日");
    // Two spanning entries side by side: two lanes, each its own
    // piece, the second a lane further right.
    const segs = [...middle.querySelectorAll<HTMLElement>(":scope > .span-seg")];
    expect(segs).toHaveLength(2);
    expect(segs.map((s) => s.style.left)).toEqual(["2px", "10px"]);
    // The room the lanes keep on the cell's left edge.
    expect(middle.style.paddingLeft).toBe("calc(26px)");
    const labels = [...middle.querySelectorAll(".span-label")].map((l) => l.textContent);
    expect(labels).toEqual(["修学旅行", "読書週間 5日〜9日"]);
    expect(middle.querySelector(".span-label")).toHaveClass("span-label-quiet");
    expect(cellWith("2026-11-06", "修学旅行").querySelector(".span-seg.span-tail")).not.toBeNull();
  }, 20000);

  it("puts the spanning entries first and the day's own lines after them (論点4)", async () => {
    await openApp();
    const cell = cellWith("2026-11-06", "授業参観");
    const lines = [...cell.querySelectorAll(".entry-line")].map((l) => l.textContent);
    expect(lines.indexOf("授業参観")).toBeGreaterThan(lines.indexOf("修学旅行"));
    expect(lines.indexOf("授業参観")).toBeGreaterThan(lines.indexOf("読書週間"));
    expect(lines[lines.length - 1]).toBe("授業参観");
  }, 20000);

  it("says where the month cuts a period", async () => {
    await openApp();
    const first = cellWith("2026-11-01", "秋の作品展");
    expect(first).toHaveTextContent("秋の作品展 10月29日〜11月2日");
    expect(first.querySelector(".span-seg.span-cut-head")).not.toBeNull();
    const last = cellWith("2026-11-30", "個人面談");
    expect(last).toHaveTextContent("個人面談（12月2日まで続く）");
    expect(last.querySelector(".span-seg.span-cut-tail")).not.toBeNull();
  }, 20000);

  it("draws a trip over several days in 職員動静 too (論点3)", async () => {
    await openApp();
    const cell = cellWith("2026-11-04", "県外視察");
    expect(cell).toHaveClass("span-cell");
    expect(cell).toHaveTextContent("佐藤先生 県外視察 4日〜6日");
  }, 20000);

  it("opens the one entry from its line as from its name (論点5)", async () => {
    await openApp();
    const middle = cellWith("2026-11-05", "読書週間 5日〜9日");
    fireEvent.click(within(middle).getByRole("button", { name: "修学旅行（4日〜6日）" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByDisplayValue("修学旅行")).toBeInTheDocument();
  }, 20000);
});

describe("the school's choice of drawing (Issue #267, 論点1)", () => {
  it("saves 案A on the 表 settings screen and draws the arrow", async () => {
    const api = await openApp();
    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    const page = (await screen.findByRole("heading", { name: "設定" })).closest(
      ".settings-page",
    ) as HTMLElement;
    const inPage = within(page);
    fireEvent.click(inPage.getByRole("button", { name: "表" }));
    const choice = (await inPage.findByLabelText(/矢印（案A）/)) as HTMLInputElement;
    expect((inPage.getByLabelText(/左端の線と期間（案C）/) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(choice);
    fireEvent.click(inPage.getByRole("button", { name: "表し方を保存" }));
    await waitFor(async () => expect((await api.getBootstrap()).spanStyle).toBe("arrow"));
    fireEvent.click(screen.getByRole("button", { name: "表に戻る" }));
    await waitFor(() => expect(cellWith("2026-11-04", "修学旅行")).toHaveClass("span-arrow"));
    expect(
      cellWith("2026-11-04", "修学旅行").querySelector(".span-seg-arrow.span-head"),
    ).not.toBeNull();
    // 案A writes the name on the first day only: the 5th shows
    // 読書週間 (its own first day) and no 修学旅行 label.
    const middle = cellWith("2026-11-05", "読書週間");
    expect([...middle.querySelectorAll(".span-label")].map((l) => l.textContent)).toEqual([
      "読書週間",
    ]);
    expect(middle.querySelectorAll(":scope > .span-seg-arrow")).toHaveLength(2);
  }, 30000);

  it("案B: the frame stands the name shared out over the days", async () => {
    const api = createDevApi();
    await api.saveSettings({ inputOpener: "popover", spanStyle: "frame" });
    await openApp(api);
    const chunk = (date: string) =>
      rowOf(date).querySelector("td.span-frame .span-seg-frame .span-frame-text")?.textContent;
    expect(chunk("2026-11-04")).toBe("修学");
    expect(chunk("2026-11-05")).toBe("旅行");
    expect(rowOf("2026-11-04").querySelector("td.span-frame .span-label")).toBeNull();
    // The frame's cell keeps the height its share of the name needs.
    const cell = rowOf("2026-11-04").querySelector("td.span-frame") as HTMLElement;
    expect(cell.style.height).toBe("calc(1.9em + 12px)");
  }, 20000);
});

describe("which tables draw spans (Issue #267, 論点2)", () => {
  async function openView(name: string) {
    await openApp();
    const select = screen.getAllByRole("combobox")[0] as HTMLSelectElement;
    const option = [...select.options].find((o) => o.textContent === name) as HTMLOptionElement;
    fireEvent.change(select, { target: { value: option.value } });
  }

  it("the transposed table draws a club's event across its row", async () => {
    await openView("部活動表");
    await waitFor(() => expect(document.querySelector(".transposed-table")).not.toBeNull());
    const brass = document.querySelector('tbody tr[data-target="tgt-club-brass"]') as HTMLElement;
    const cells = [...brass.querySelectorAll("td")];
    const spanning = cells.filter((td) => td.classList.contains("span-across"));
    // 合宿 7〜9日 and 演奏会準備 8〜9日, side by side: three days
    // drawn, the 8th and the 9th in two lanes.
    expect(spanning).toHaveLength(3);
    const ninth = cells.find(
      (td) => td.querySelector(".span-seg") && td.textContent?.includes("定期演奏会準備"),
    );
    expect(ninth?.querySelectorAll(":scope > .span-seg")).toHaveLength(2);
    expect(brass).toHaveTextContent("吹奏楽部 合宿 7日〜9日");
  }, 20000);

  it("the two-column student table keeps the repetition", async () => {
    await openView("生徒用月表");
    await waitFor(() => expect(document.querySelector(".two-column, .rows-table")).not.toBeNull());
    expect(document.querySelector("td.span-cell")).toBeNull();
  }, 20000);

  it("the year table keeps the repetition", async () => {
    await openView("職員用年間表");
    await waitFor(() => expect(document.querySelector(".year-table, table")).not.toBeNull());
    expect(document.querySelector("td.span-cell")).toBeNull();
  }, 20000);
});
