import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ApiError } from "../src/api";
import { RowsTable } from "../src/RowsTable";
import { TransposedTable } from "../src/TransposedTable";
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
    const choice = (await inPage.findByLabelText(/矢印/)) as HTMLInputElement;
    expect((inPage.getByLabelText(/左端の縦線/) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(choice);
    fireEvent.click(inPage.getByRole("button", { name: "表し方を保存" }));
    await waitFor(async () => expect((await api.getBootstrap()).spanStyle).toBe("arrow"));
    fireEvent.click(screen.getByRole("button", { name: "表に戻る" }));
    await waitFor(() => expect(cellWith("2026-11-04", "修学旅行")).toHaveClass("span-arrow"));
    expect(
      cellWith("2026-11-04", "修学旅行").querySelector(".span-seg-arrow.span-head"),
    ).not.toBeNull();
    const first = cellWith("2026-11-04", "修学旅行");
    expect(
      first.querySelector<HTMLElement>(".span-label")?.style.getPropertyValue("--span-color"),
    ).toBe(
      "#" +
        first
          .querySelector<HTMLElement>(".span-seg-arrow")
          ?.style.color.match(/\d+/g)
          ?.map((n) => Number(n).toString(16).padStart(2, "0"))
          .join(""),
    );
    // 案A writes the name on the first day only: the 5th shows
    // 読書週間 (its own first day) and no 修学旅行 label.
    const middle = cellWith("2026-11-05", "読書週間");
    expect([...middle.querySelectorAll(".span-label")].map((l) => l.textContent)).toEqual([
      "読書週間",
    ]);
    expect(middle.querySelectorAll(":scope > .span-seg-arrow")).toHaveLength(2);
  }, 30000);

  it("案B: one frame repeats the complete name", async () => {
    const api = createDevApi();
    await api.saveSettings({ inputOpener: "popover", spanStyle: "frame" });
    await openApp(api);
    const chunk = (date: string) =>
      rowOf(date).querySelector("td.span-frame .span-seg-frame .span-frame-text")?.textContent;
    expect(chunk("2026-11-04")).toBe("修学旅行");
    expect(
      rowOf("2026-11-04").querySelectorAll(".span-frame-flow .span-frame-text").length,
    ).toBeGreaterThan(1);
    expect(rowOf("2026-11-04").querySelector("td.span-frame .span-label")).toBeNull();
    // The frame's cell keeps the height its share of the name needs.
    const cell = rowOf("2026-11-04").querySelector("td.span-frame") as HTMLElement;
    expect(cell.style.height).toBe("calc(1.9em + 12px)");
  }, 20000);
});

describe("which tables draw spans (Issue #267, 論点2)", () => {
  async function openView(name: string) {
    await openApp();
    const viewTabs = screen.getByRole("group", { name: "表の切り替え" });
    fireEvent.click(within(viewTabs).getByRole("button", { name }));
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

// The review's fixes (Issue #267, PR #270).

type Api = ReturnType<typeof createDevApi>;

/** The development adapter with the default view's event column
 *  changed as the test needs it: getRange hands the view back
 *  with the column's fields replaced. */
function withEventColumn(api: Api, patch: Record<string, unknown>): Api {
  return {
    ...api,
    getRange: async (input) => {
      const range = await api.getRange(input);
      const column = range.view.columns
        .slice()
        .sort((a, b) => a.sort - b.sort)
        .find((c) => c.sourceKind === "event_category");
      if (column) Object.assign(column, patch);
      return range;
    },
  } as Api;
}

/** The event column's cell of a row (the first span column). */
function eventCellOf(date: string, text: string): HTMLElement {
  return cellWith(date, text);
}

describe("the review's fixes (Issue #267)", () => {
  it("draws the spans in a column standing in vertical writing (必須1)", async () => {
    await openApp(withEventColumn(createDevApi(), { verticalWriting: true }));
    const cell = eventCellOf("2026-11-05", "読書週間");
    expect(cell).toHaveClass("span-cell", "span-line", "span-down");
    expect(cell.querySelectorAll(":scope > .span-seg")).toHaveLength(2);
    // The labels lead the upright strips, the day's own lines after.
    const list = cell.querySelector(".entry-list-vertical") as HTMLElement;
    const lines = [...list.querySelectorAll(".entry-line")];
    expect(lines[0]).toHaveClass("span-label");
    expect(lines[1]).toHaveClass("span-label");
  }, 20000);

  it("keeps a trip's line unbroken when a colleague joins for one day (必須2)", async () => {
    const api = createDevApi();
    await api.createAbsence({
      absence: {
        id: "abs-join",
        staffId: "teacher-3",
        fromDate: "2026-11-05",
        toDate: "2026-11-05",
        kind: "business_trip",
        purpose: "県外視察",
        subdivisionKey: null,
        time: { kind: "all_day" },
        certainty: "confirmed",
        roleId: null,
        groupId: null,
        note: null,
        location: null,
        textColor: null,
        bold: false,
        badgeId: null,
      },
    });
    await openApp(api);
    for (const date of ["2026-11-04", "2026-11-05", "2026-11-06"]) {
      const cell = cellWith(date, "県外視察");
      expect(cell).toHaveClass("span-cell");
      expect(cell.querySelector(":scope > .span-seg")).not.toBeNull();
    }
    // On the 5th the trip's own line runs on, and the colleague
    // stands on a line of their own, not gathered with ・.
    const middle = cellWith("2026-11-05", "県外視察");
    expect(middle).not.toHaveTextContent("・");
    const lines = [...middle.querySelectorAll(".entry-line")].map((l) => l.textContent);
    expect(lines).toContain("佐藤先生 県外視察");
    expect(lines).toContain("鈴木先生 県外視察");
    expect(lines.indexOf("佐藤先生 県外視察")).toBeLessThan(lines.indexOf("鈴木先生 県外視察"));
  }, 20000);

  it("widens a sized column's floor by the lanes it keeps (必須3)", async () => {
    await openApp(withEventColumn(createDevApi(), { widthHint: 150 }));
    const table = document.querySelector("table.rows-table") as HTMLElement;
    expect(table).toHaveClass("cols-fixed");
    const header = [...table.querySelectorAll("thead th")];
    const eventIndex = header.findIndex((th) => (th.textContent ?? "").includes("行事"));
    const col = table.querySelectorAll("colgroup col")[eventIndex] as HTMLElement;
    // The most lanes any day of the column keeps: its cells'
    // padding is the base 10px and 8px a lane.
    const lanes = Math.max(
      ...[...table.querySelectorAll<HTMLElement>("tbody tr")].map((tr) => {
        const td = tr.querySelectorAll<HTMLElement>("td")[eventIndex - 1];
        const match = /calc\((\d+)px\)/.exec(td?.style.paddingLeft ?? "");
        return match ? (Number(match[1]) - 10) / 8 : 0;
      }),
    );
    expect(lanes).toBeGreaterThanOrEqual(2);
    expect(col.style.width).toBe(`${150 + lanes * 8}px`);
  }, 20000);

  it.each(["arrow", "line"] as const)(
    "公開画面の縦書き列では期間予定の表示初日だけバッジを付ける（%s）",
    async (spanStyle) => {
      const api = withEventColumn(createDevApi(), { verticalWriting: true });
      const bootstrap = await api.getBootstrap();
      const range = await api.getRange({
        viewId: "view-month-staff",
        from: "2026-11-04",
        to: "2026-11-06",
      });
      for (const day of range.days) {
        for (const event of day.events) {
          if (event["title"] === "修学旅行") event["badgeId"] = "trip";
        }
      }
      const badges = [{ id: "trip", label: "重要", color: "red", sort: 1 }];
      render(<RowsTable bootstrap={{ ...bootstrap, spanStyle, badges }} range={range} />);
      const first = cellWith("2026-11-04", "修学旅行");
      expect(first.querySelector(".v-strip.span-label .entry-badge")).toHaveTextContent("重要");
      expect(document.querySelectorAll(".v-strip.span-label .entry-badge")).toHaveLength(1);
    },
  );

  it.each([false, true])(
    "併記した出張の2人目が競合したら1人目を元に戻す（復元時の競合あり=%s）",
    async (restoreConflict) => {
      const base = createDevApi();
      const input = { viewId: "view-month-staff", from: "2026-11-04", to: "2026-11-06" };
      const trip = (await base.getRange(input)).days[0]?.absences.find(
        (record) => record["id"] === "abs-span-1",
      );
      if (!trip) throw new Error("県外視察がありません");
      await base.createAbsence({ absence: { ...trip, id: "abs-join", staffId: "teacher-3" } });
      const calls: Parameters<Api["updateAbsence"]>[0][] = [];
      await openApp({
        ...base,
        updateAbsence: async (change) => {
          calls.push(change);
          if (calls.length === 2 || (restoreConflict && calls.length === 3)) {
            throw new ApiError(409, "revision conflict");
          }
          return base.updateAbsence(change);
        },
      });
      const cell = cellWith("2026-11-05", "県外視察");
      expect(cell).toHaveTextContent("・");
      const seg = cell.querySelector(":scope > button.span-seg") as HTMLElement;
      document.elementFromPoint = () => rowOf("2026-11-12").querySelector("td[data-drop-date]");
      fireEvent.pointerDown(seg, { clientX: 10, clientY: 10, button: 0, pointerType: "mouse" });
      fireEvent.pointerMove(window, { clientX: 90, clientY: 60 });
      fireEvent.pointerUp(window);
      fireEvent.click(screen.getByRole("button", { name: "移す" }));
      await screen.findByText(
        restoreConflict ? /一部の出張を元に戻せません/ : /他の人がこの予定を変更/,
      );
      expect(calls).toHaveLength(3);
      expect(calls[1]?.id).not.toBe(calls[0]?.id);
      expect(calls[2]).toMatchObject({
        id: calls[0]?.id,
        revision: (calls[0]?.revision ?? 0) + 1,
        absence: { fromDate: input.from, toDate: input.to },
      });
      if (!restoreConflict) {
        const records = (await base.getRange(input)).days[0]?.absences;
        expect(records?.filter((a) => a["purpose"] === "県外視察")).toHaveLength(2);
      }
    },
  );

  it("moves a trip drawn across its days from its line (必須6)", async () => {
    const base = createDevApi();
    const calls: { id: string; absence: Record<string, unknown> }[] = [];
    const api: Api = {
      ...base,
      updateAbsence: async (input) => {
        calls.push(input);
        return base.updateAbsence(input);
      },
    };
    await openApp(api);
    const seg = cellWith("2026-11-05", "県外視察").querySelector(
      ":scope > button.span-seg",
    ) as HTMLElement;
    const target = rowOf("2026-11-12").querySelector("td[data-drop-date]") as HTMLElement;
    document.elementFromPoint = () => target;
    fireEvent.pointerDown(seg, { clientX: 10, clientY: 10, button: 0, pointerType: "mouse" });
    fireEvent.pointerMove(window, { clientX: 90, clientY: 60 });
    fireEvent.pointerUp(window);
    expect(
      screen.getByText(
        /県外視察』を 11月4日（水）〜11月6日（金）から11月11日（水）〜11月13日（金）へ移します/,
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "移す" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.id).toBe("abs-span-1");
    expect(calls[0]?.absence["fromDate"]).toBe("2026-11-11");
    expect(calls[0]?.absence["toDate"]).toBe("2026-11-13");
  }, 20000);
});

describe("the transposed table's spans after the review (Issue #267)", () => {
  async function openClubs(api: Api) {
    await openApp(api);
    const viewTabs = screen.getByRole("group", { name: "表の切り替え" });
    fireEvent.click(within(viewTabs).getByRole("button", { name: "部活動表" }));
    await waitFor(() => expect(document.querySelector(".transposed-table")).not.toBeNull());
    return document.querySelector('tbody tr[data-target="tgt-club-brass"]') as HTMLElement;
  }

  it("stands 案B's name upright, its lanes as tall as the row's longest share (必須4)", async () => {
    const api = createDevApi();
    await api.saveSettings({ inputOpener: "popover", spanStyle: "frame" });
    const brass = await openClubs(api);
    const cell = [...brass.querySelectorAll<HTMLElement>("td.span-across")][1] as HTMLElement;
    // Two lanes, each as tall as the row's longest share of a
    // name (four characters: 5px + 2 × (4 × 0.95em + 12px)).
    expect(cell.style.paddingTop).toBe("calc(13.3em + 29px)");
    const frame = cell.querySelector(".span-seg-frame") as HTMLElement;
    expect(frame.style.height).toBe("calc(6.65em + 10px)");
    expect(frame.querySelector(".span-frame-text")).not.toBeNull();
  }, 20000);

  it("moves a club's event drawn across its row from its line (必須6)", async () => {
    const base = createDevApi();
    const calls: { id: string; event: Record<string, unknown> }[] = [];
    const api: Api = {
      ...base,
      updateEvent: async (input) => {
        calls.push(input);
        return base.updateEvent(input);
      },
    };
    const brass = await openClubs(api);
    const cells = [...brass.querySelectorAll<HTMLElement>("td")];
    const eighth = cells.find((td) => td.getAttribute("data-drop-date") === "2026-11-08");
    const seg = [...(eighth?.querySelectorAll<HTMLElement>(":scope > button.span-seg") ?? [])].find(
      (b) => (b.getAttribute("aria-label") ?? "").includes("合宿"),
    ) as HTMLElement;
    const target = cells.find(
      (td) => td.getAttribute("data-drop-date") === "2026-11-15",
    ) as HTMLElement;
    document.elementFromPoint = () => target;
    fireEvent.pointerDown(seg, { clientX: 10, clientY: 10, button: 0, pointerType: "mouse" });
    fireEvent.pointerMove(window, { clientX: 90, clientY: 60 });
    expect(target).toHaveClass("drop-target");
    fireEvent.pointerUp(window);
    fireEvent.click(screen.getByRole("button", { name: "移す" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.event["startsOn"]).toBe("2026-11-14");
    expect(calls[0]?.event["endsOn"]).toBe("2026-11-16");
  }, 20000);
});

describe("案B's marks stand on the frame's first shown day only (Issue #267 re-review)", () => {
  it("puts the badge in the first day's frame and not in the next", async () => {
    const api = createDevApi();
    await api.saveSettings({ inputOpener: "popover", spanStyle: "frame" });
    const bootstrap = await api.getBootstrap();
    const range = await api.getRange({
      from: "2026-11-01",
      to: "2026-11-30",
      viewId: "view-month-staff",
    });
    for (const day of range.days) {
      for (const event of day.events) {
        if (event["title"] === "修学旅行") event["badgeId"] = "badge-important";
      }
    }
    render(<RowsTable bootstrap={bootstrap} range={range} />);
    const frameOf = (date: string) =>
      [...rowOf(date).querySelectorAll<HTMLElement>(".span-seg-frame")].find((f) =>
        (f.getAttribute("title") ?? "").includes("修学旅行"),
      ) as HTMLElement;
    expect(within(frameOf("2026-11-04")).getByText("重要！")).toBeInTheDocument();
    expect(frameOf("2026-11-05")).toBeUndefined();
    expect(frameOf("2026-11-06")).toBeUndefined();
  });
});

describe("案A anchors startsBefore spans on the first shown day (Issue #312)", () => {
  it("anchors top on day 1 of a startsBefore span and keeps day 2 full-height", async () => {
    const api = createDevApi();
    const bootstrap = { ...(await api.getBootstrap()), spanStyle: "arrow" as const };
    const range = await api.getRange({
      from: "2026-11-01",
      to: "2026-11-06",
      viewId: "view-month-staff",
    });
    render(<RowsTable bootstrap={bootstrap} range={range} />);

    // 秋の作品展 (10/29–11/2): startsBefore on 11/1 (shownIndex 0), ends on 11/2 (shownIndex 1).
    const first = cellWith("2026-11-01", "秋の作品展（10月29日から）");
    const firstSeg = first.querySelector<HTMLElement>(".span-seg-arrow");
    expect(firstSeg).toHaveClass("span-cut-head");
    expect(firstSeg?.style.top).toBe("anchor(--arrow-0 bottom, 6px)");

    const second = rowOf("2026-11-02");
    const secondSeg = second.querySelector<HTMLElement>("td.span-arrow .span-seg-arrow");
    expect(secondSeg).toHaveClass("span-tail");
    expect(secondSeg?.style.top).toBe("");

    // 修学旅行 (11/4–11/6): isStart on 11/4 still anchors and day 2 stays full-height.
    const start = cellWith("2026-11-04", "修学旅行");
    const startSeg = start.querySelector<HTMLElement>(".span-seg-arrow");
    expect(startSeg?.style.top).toBe("anchor(--arrow-0 bottom, 6px)");
    const day5 = cellWith("2026-11-05", "読書週間");
    const day5Segs = day5.querySelectorAll<HTMLElement>(":scope > .span-seg-arrow");
    expect(day5Segs[0]?.style.top).toBe("");
    expect(day5Segs[1]?.style.top).toBe("anchor(--arrow-1 bottom, 6px)");
  });

  it("anchors left on day 1 of a startsBefore span in the transposed table", async () => {
    const api = createDevApi();
    const bootstrap = { ...(await api.getBootstrap()), spanStyle: "arrow" as const };
    // Starting on 11/8 cuts 吹奏楽部 合宿 (11/7–11/9) at its head (startsBefore, lane 0)
    // while 定期演奏会準備 (11/8–11/9) starts on 11/8 (isStart, lane 1).
    const range = await api.getRange({
      from: "2026-11-08",
      to: "2026-11-09",
      viewId: "view-club-staff",
    });
    render(<TransposedTable bootstrap={bootstrap} range={range} />);

    const brass = document.querySelector('tbody tr[data-target="tgt-club-brass"]') as HTMLElement;
    const [day1, day2] = [...brass.querySelectorAll<HTMLElement>("td")];
    const day1Segs = [...(day1?.querySelectorAll<HTMLElement>(":scope > .span-seg-arrow") ?? [])];
    expect(day1Segs).toHaveLength(2);
    expect(day1Segs[0]).toHaveClass("span-cut-head");
    expect(day1Segs[0]?.style.left).toContain("anchor(--arrow-0 left, 0px)");
    expect(day1Segs[0]?.style.left).toContain("6px");
    expect(day1Segs[1]).toHaveClass("span-head");
    expect(day1Segs[1]?.style.left).toContain("anchor(--arrow-1 left, 0px)");
    expect(day1Segs[1]?.style.left).toContain("6px");

    const day2Segs = [...(day2?.querySelectorAll<HTMLElement>(":scope > .span-seg-arrow") ?? [])];
    expect(day2Segs).toHaveLength(2);
    expect(day2Segs[0]?.style.left).toBe("");
    expect(day2Segs[1]?.style.left).toBe("");
  });
});

// Issue #314: the stylesheet moves a timed label's anchor to its
// time column, so the shaft starts under the label's first line
// (the time) instead of under the whole wrapped label. That rule
// needs the time column inside the label and the label carrying
// its lane's anchor name; the shaft's own inline top is unchanged.
describe("案A gives a timed label's time column to its shaft (Issue #314)", () => {
  it("renders the time column inside the anchored label and keeps the shaft's top", async () => {
    const api = createDevApi();
    const bootstrap = { ...(await api.getBootstrap()), spanStyle: "arrow" as const };
    const range = await api.getRange({
      from: "2026-11-01",
      to: "2026-11-06",
      viewId: "view-month-staff",
    });
    const timed = {
      ...range,
      days: range.days.map((d) => ({
        ...d,
        events: d.events.map((e) =>
          (e as { id?: string }).id === "ev-span-trip"
            ? { ...e, time: { kind: "clock", startsAt: "09:00", endsAt: "16:30" } }
            : e,
        ),
      })),
    } as typeof range;
    render(<RowsTable bootstrap={bootstrap} range={timed} />);

    const start = cellWith("2026-11-04", "修学旅行");
    const label = start.querySelector<HTMLElement>(".span-label");
    expect(label?.style.getPropertyValue("--origin")).toBe("--arrow-0");
    const time = label?.querySelector(".entry-time");
    expect(time).not.toBeNull();
    expect(time).toHaveTextContent("09:00〜16:30");
    const seg = start.querySelector<HTMLElement>(":scope > .span-seg-arrow");
    expect(seg?.style.top).toBe("anchor(--arrow-0 bottom, 6px)");
    // Day 2 keeps its full-height shaft: on 11/5 the trip's shaft
    // (lane 0) stands in the same cell as 読書週間's label, with no top.
    const day5 = cellWith("2026-11-05", "読書週間");
    const day5Segs = day5.querySelectorAll<HTMLElement>(":scope > .span-seg-arrow");
    expect(day5Segs[0]?.style.top).toBe("");
  });
});
