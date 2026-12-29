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

describe("the way in from the tables", () => {
  it("is a link in the sidebar's foot that opens the gantt beside the table", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    const link = await screen.findByRole("link", { name: "一日の動静" });
    expect(link.closest(".sidebar-foot")).not.toBeNull();
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("href", "?gantt=1");
  });
});
