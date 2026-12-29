import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { GanttApp } from "../src/GanttApp";
import { ForbiddenError, UnauthorizedError } from "../src/api";
import { createDevApi } from "../src/devAdapter";
import { localToday } from "../src/lib";

// The one-day gantt's screen (Issue #395), over the fixture: on
// 2026-11-17 佐藤先生 is on leave 10:00〜11:00 and the school has
// 総合学習発表 in periods 2 and 3.

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});

const rowOf = (name: string) =>
  screen.getByRole("rowheader", { name }).closest("tr") as HTMLTableRowElement;
const shownDate = () => document.querySelector(".gantt")?.getAttribute("data-date");

async function renderDay(date: string, api = createDevApi()) {
  const onUnauthorized = vi.fn();
  render(<GanttApp api={api} initialDate={date} onUnauthorized={onUnauthorized} />);
  await waitFor(() => expect(screen.queryByText("読み込み中…")).toBeNull());
  return onUnauthorized;
}

describe("the one-day gantt", () => {
  it("shows the day's events over a row for everyone on the roster", async () => {
    await renderDay("2026-11-17");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("2026年11月17日（火）");
    expect(screen.getAllByRole("rowheader").map((th) => th.textContent)).toEqual([
      "行事",
      "不在の人数",
      // The one with a bar over the rest, who keep the roster's order.
      "佐藤先生",
      "田中先生",
      "鈴木先生",
    ]);
    const events = within(rowOf("行事")).getAllByRole("img");
    expect(events.map((bar) => bar.textContent)).toEqual(["2〜3限 総合学習発表"]);
    expect(within(rowOf("田中先生")).queryByRole("img")).toBeNull();
    expect(screen.getByText(/不在のある人/)).toHaveTextContent("1人");
  });

  it("draws a bar at its time, a leave apart from an event", async () => {
    await renderDay("2026-11-17");
    const leave = within(rowOf("佐藤先生")).getByRole("img");
    expect(leave).toHaveTextContent("10:00〜11:00 年休1h");
    const bar = leave.closest("li")!;
    // 8:00 to 17:00: two hours in, one hour long.
    expect(parseFloat(bar.style.left)).toBeCloseTo((2 / 9) * 100);
    expect(parseFloat(bar.style.width)).toBeCloseTo((1 / 9) * 100);
    expect(bar).toHaveClass("tone-leave");
    expect(within(rowOf("行事")).getByRole("img").closest("li")).toHaveClass("tone-event");
  });

  it("writes the periods in navy on white cells (Issue #400)", async () => {
    const css = ["theme.css", "gantt.css"].map((name) =>
      readFileSync(join(__dirname, "../src", name), "utf8"),
    );
    render(<style>{css.join("\n")}</style>);
    await renderDay("2026-11-17");
    const periods = [...document.querySelectorAll(".gantt-periods > span")];
    expect(periods.map((period) => period.textContent)).toContain("1限");
    for (const period of periods) {
      const style = getComputedStyle(period);
      expect(style.backgroundColor).toBe("rgb(255, 255, 255)");
      expect(style.color).toBe("rgb(30, 58, 95)");
    }
  });

  it("gives the whole text under the pointer and on the keyboard's focus", async () => {
    await renderDay("2026-11-17");
    const bar = within(rowOf("佐藤先生")).getByRole("img");
    expect(bar).toHaveAttribute("tabindex", "0");
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.mouseEnter(bar);
    expect(screen.getByRole("tooltip")).toHaveTextContent("佐藤先生：10:00〜11:00 年休1h");
    fireEvent.mouseLeave(bar);
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.focus(bar);
    expect(screen.getByRole("tooltip")).toHaveTextContent("年休1h");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.focus(bar);
    fireEvent.blur(bar);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("moves to the day before, the day after and a day picked, the address with it", async () => {
    const api = createDevApi();
    const getDayGantt = vi.spyOn(api, "getDayGantt" as never);
    await renderDay("2026-11-17", api);
    fireEvent.click(screen.getByRole("button", { name: "前日" }));
    await waitFor(() => expect(rowOf("行事")).toHaveTextContent("職員会議"));
    expect(shownDate()).toBe("2026-11-16");
    expect(window.location.search).toBe("?gantt=1&date=2026-11-16");
    fireEvent.click(screen.getByRole("button", { name: "翌日" }));
    expect(shownDate()).toBe("2026-11-17");
    // The day before's bars do not stand under the new date.
    expect(screen.queryByText(/職員会議/)).toBeNull();
    fireEvent.change(screen.getByLabelText("日付を選ぶ"), { target: { value: "2026-11-20" } });
    await waitFor(() => expect(rowOf("田中先生")).toHaveTextContent("終日 県教研大会"));
    expect(shownDate()).toBe("2026-11-20");
    expect(getDayGantt).toHaveBeenLastCalledWith({ date: "2026-11-20" });
    fireEvent.click(screen.getByRole("button", { name: "今日" }));
    expect(shownDate()).toBe(localToday());
  });

  it("is read-only: its only controls change the day", async () => {
    await renderDay("2026-11-17");
    const controls = [...document.querySelectorAll("button, input, select, textarea")];
    expect(controls.map((el) => el.textContent || el.getAttribute("type"))).toEqual([
      "前日",
      "今日",
      "翌日",
      "date",
    ]);
  });

  it("never holds a leave's purpose or note", async () => {
    const api = createDevApi();
    const [stored] = (
      await api.getRange({ from: "2026-11-17", to: "2026-11-17", viewId: "view-month-staff" })
    ).days[0]!.absences;
    await api.updateAbsence({
      id: "abs-4",
      revision: 1,
      absence: { ...stored, purpose: "通院のため", note: "内密の備考", location: "市民病院" },
    } as never);
    const answer = JSON.stringify(await api.getDayGantt!({ date: "2026-11-17" }));
    expect(answer).toContain("abs-4");
    expect(answer).not.toMatch(/通院|内密|病院/);
    await renderDay("2026-11-17", api);
    expect(document.body.innerHTML).not.toMatch(/通院|内密|病院/);
  });

  it("shows nothing to a caller without the right to read", async () => {
    const api = createDevApi();
    api.getDayGantt = () => Promise.reject(new UnauthorizedError());
    const onUnauthorized = vi.fn();
    render(<GanttApp api={api} initialDate="2026-11-17" onUnauthorized={onUnauthorized} />);
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalled());
    expect(screen.queryByRole("table")).toBeNull();
    cleanup();
    api.getDayGantt = () => Promise.reject(new ForbiddenError());
    await renderDay("2026-11-17", api);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("the staff's rows (Issue #404)", () => {
  it("tints every other row as shown, the events' row and the count's apart", async () => {
    const css = ["theme.css", "gantt.css"].map((name) =>
      readFileSync(join(__dirname, "../src", name), "utf8"),
    );
    render(<style>{css.join("\n")}</style>);
    // 佐藤先生 is moved to the top on the 17th, 田中先生 on the 20th.
    for (const date of ["2026-11-17", "2026-11-20"]) {
      const { unmount } = render(<GanttApp api={createDevApi()} initialDate={date} />);
      await waitFor(() => expect(screen.queryByText("読み込み中…")).toBeNull());
      const grounds = [...document.querySelectorAll(".gantt-staff > tr > td")].map(
        (td) => getComputedStyle(td).backgroundColor,
      );
      expect(grounds.length).toBeGreaterThan(2);
      const tint = grounds[1];
      expect(tint).toBe("rgb(238, 243, 251)");
      grounds.forEach((ground, i) =>
        i % 2 ? expect(ground).toBe(tint) : expect(ground).not.toBe(tint),
      );
      expect(getComputedStyle(rowOf("行事").querySelector("td")!).backgroundColor).not.toBe(tint);
      unmount();
    }
  });
});

describe("the way in from the tables and back (Issue #404)", () => {
  const dateLink = (date: string) =>
    waitFor(() => {
      const found = [...document.querySelectorAll<HTMLAnchorElement>("a.day-gantt-link")].find(
        (a) => new URLSearchParams(a.search).get("date") === date,
      );
      expect(found).toBeDefined();
      return found!;
    });
  const currentTable = () =>
    within(screen.getByRole("group", { name: "表の切り替え" }))
      .getAllByRole("button")
      .find((tab) => tab.hasAttribute("aria-current"))?.textContent;

  it("has no tab and no sidebar entry; the board's stays in the sidebar", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await dateLink("2026-11-17");
    expect(screen.queryByText("一日の動静")).toBeNull();
    expect(document.querySelector(".sheet-tabs a")).toBeNull();
    const foot = document.querySelector(".sidebar-foot") as HTMLElement;
    expect(within(foot).getByRole("link", { name: "掲示表示" })).toBeInTheDocument();
  });

  it.each([
    "month_rows",
    "week_rows",
    "year_columns",
    "calendar_grid",
    "week_timeline",
    "transposed",
    "two_column",
  ])("links each date of a staff table in the %s layout, a family one's not", async (layout) => {
    const api = createDevApi();
    const boot = await api.getBootstrap();
    const view = boot.views.find((v) => v.layout === layout)!;
    const show = (audience: typeof view.audience) =>
      render(
        <App
          api={{
            ...api,
            getBootstrap: async () => ({ ...boot, views: [{ ...view, audience }] }),
          }}
          initialAnchor="2026-11-17"
        />,
      );
    const { unmount } = show("staff");
    const link = await dateLink("2026-11-17");
    expect(link).toHaveTextContent("17");
    expect(link).toHaveAttribute("title", "11月17日の動静を開く");
    expect(link).toHaveAttribute(
      "href",
      `?view=${view.id}&anchor=2026-11-17&gantt=1&date=2026-11-17`,
    );
    expect(link).not.toHaveAttribute("target");
    // One link a day, and nothing the cells are pressed for in it.
    const hrefs = [...document.querySelectorAll("a.day-gantt-link")].map((a) =>
      a.getAttribute("href"),
    );
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(link.querySelector("button, input")).toBeNull();
    unmount();
    show("family");
    await waitFor(() =>
      expect(
        document.querySelector(".date-num, .grid-date-num, .timeline-day-label"),
      ).not.toBeNull(),
    );
    expect(document.querySelector("a.day-gantt-link")).toBeNull();
  });

  it("leaves the calendar's cell its day detail", async () => {
    const api = createDevApi();
    render(<App api={api} initialAnchor="2026-11-15" />);
    fireEvent.click(await screen.findByRole("button", { name: "職員用カレンダー" }));
    await waitFor(() => expect(document.querySelector(".grid-cell")).not.toBeNull());
    fireEvent.click(await dateLink("2026-11-17"));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(document.querySelector('.grid-cell[data-date="2026-11-17"]')!);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("comes back to the same table and period, by the link and by the browser's Back", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    fireEvent.click(await screen.findByRole("button", { name: "職員用週表（2週間）" }));
    await waitFor(() => expect(document.querySelectorAll("tbody tr[data-date]")).toHaveLength(14));
    const days = () =>
      [...document.querySelectorAll("tbody tr[data-date]")].map((tr) =>
        tr.getAttribute("data-date"),
      );
    const before = days();
    const link = await dateLink(before[3]!);
    // Another tab leaves this one's address alone.
    fireEvent.click(link, { ctrlKey: true });
    expect(window.location.search).toBe("");
    fireEvent.click(link);
    const place = window.location.search;
    expect(new URLSearchParams(place).get("anchor")).toBe("2026-11-15");
    const href = link.getAttribute("href")!;
    cleanup();

    window.history.replaceState(null, "", href);
    await renderDay(before[3]!);
    fireEvent.click(screen.getByRole("button", { name: "翌日" }));
    const back = screen.getByRole("link", { name: "職員用週表（2週間）に戻る" });
    // At the top left: ahead of the day and of the day's moves.
    expect(document.querySelector(".gantt-head")!.firstElementChild).toBe(back);
    expect(back).toHaveAttribute("href", `/${place}`);
    cleanup();

    window.history.replaceState(null, "", back.getAttribute("href")!);
    render(<App api={createDevApi()} />);
    await waitFor(() => expect(days()).toEqual(before));
    expect(currentTable()).toBe("職員用週表（2週間）");
    // Read once, the table does not stay in the address.
    expect(window.location.search).toBe("");
  });

  it("names the table a bare address goes back to", async () => {
    await renderDay("2026-11-17");
    expect(screen.getByRole("link", { name: "職員用月表に戻る" })).toBeInTheDocument();
  });

  it("saves a time being typed before leaving, and stays when it cannot", async () => {
    const api = createDevApi();
    const setDailyValue = vi.spyOn(api, "setDailyValue");
    render(<App api={api} initialAnchor="2026-11-15" />);
    const link = await dateLink("2026-11-18");
    const row = document.querySelector<HTMLElement>('tbody tr[data-date="2026-11-17"]')!;
    const column = [...document.querySelectorAll("thead th")].findIndex((th) =>
      th.textContent?.includes("下校時刻"),
    );
    const cell = row.children[column] as HTMLElement;
    fireEvent.click(cell);
    const input = within(cell).getByLabelText("下校時刻（1年）");
    fireEvent.change(input, { target: { value: "25:00" } });
    fireEvent.pointerDown(link, { button: 0 });
    fireEvent.click(link);
    await within(row).findByText("時刻は HH:MM の形で入力してください");
    expect(window.location.search).toBe("");
    expect(setDailyValue).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "15:20" } });
    fireEvent.pointerDown(link, { button: 0 });
    fireEvent.click(link);
    await waitFor(() => expect(window.location.search).toContain("anchor=2026-11-15"));
    expect(setDailyValue).toHaveBeenCalledTimes(1);
  });
});
