import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { BOARD_CLOCK_MS, BOARD_REFRESH_MS, BoardApp } from "../src/BoardApp";
import { ForbiddenError, UnauthorizedError, type ScheduleApi } from "../src/api";
import type { BoardMode } from "../src/board";
import { createDevApi } from "../src/devAdapter";
import type { RangeData, RangeDayData } from "../src/types";

// The staff-room board (Issue #372): one day of a staff table that
// stands all day, reads by itself, and follows the date. The clock
// and the intervals are faked together, so a night passes at once.

beforeEach(() => {
  vi.useFakeTimers();
  // A Friday.
  vi.setSystemTime(new Date(2026, 10, 13, 9, 0));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const shownDate = () => document.querySelector(".board")?.getAttribute("data-date");
const column = (name: string) =>
  screen.getByRole("heading", { level: 2, name }).closest("section") as HTMLElement;

/** The fixture's API, each day it reads passed through `edit`. */
function editedApi(edit: (day: RangeDayData) => RangeDayData): ScheduleApi {
  const api = createDevApi();
  return {
    ...api,
    getRange: async (input) => {
      const range: RangeData = await api.getRange(input);
      return { ...range, days: range.days.map(edit) };
    },
  };
}

async function renderBoard(mode: BoardMode, api: ScheduleApi = createDevApi()) {
  const onUnauthorized = vi.fn();
  render(<BoardApp api={api} mode={mode} onUnauthorized={onUnauthorized} />);
  await settle();
  return onUnauthorized;
}

describe("the staff-room board", () => {
  it("shows today's date and every column of the table, with nothing to edit", async () => {
    const api = createDevApi();
    await renderBoard("today", api);
    expect(shownDate()).toBe("2026-11-13");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("11月13日（金）");
    const { views } = await api.getBootstrap();
    const shown = [...document.querySelectorAll("[data-column-id]")].map((el) =>
      el.getAttribute("data-column-id"),
    );
    const table = views.find((v) => v.columns.some((c) => c.id === shown[0]))!;
    expect(shown.sort()).toEqual(table.columns.map((c) => c.id).sort());
    // The one field is the foot's way to another day (Issue #392).
    const fields = [...document.querySelectorAll("button, input, select, textarea")];
    expect(fields).toEqual([screen.getByLabelText("日付を選ぶ")]);
  });

  it("shows the next working day over the weekend", async () => {
    await renderBoard("next");
    expect(shownDate()).toBe("2026-11-16");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("11月16日（月）");
  });

  it("reads only what a staff table reads", async () => {
    const api = createDevApi();
    const called = new Set<string>();
    const watched = new Proxy(api, {
      get(target, key, receiver) {
        const value: unknown = Reflect.get(target, key, receiver);
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          called.add(String(key));
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    await renderBoard("next", watched);
    await settle(BOARD_REFRESH_MS);
    expect([...called].sort()).toEqual(["getBootstrap", "getDeadlineTasks", "getRange"]);
  });

  it("draws an entry added since, on the next reading", async () => {
    const api = createDevApi();
    await renderBoard("today", api);
    expect(screen.queryByText(/臨時の打ち合わせ/)).toBeNull();
    const template = (
      await api.getRange({
        from: "2026-11-06",
        to: "2026-11-06",
        viewId: "view-month-staff",
      })
    ).days[0]!.events[0]!;
    const original = api.getRange.bind(api);
    api.getRange = async (input) => {
      const range = await original(input);
      return {
        ...range,
        days: range.days.map((day) =>
          day.date === "2026-11-13"
            ? {
                ...day,
                events: [
                  ...day.events,
                  { ...template, id: "ev-new", date: day.date, title: "臨時の打ち合わせ" },
                ],
              }
            : day,
        ),
      };
    };
    await settle(BOARD_REFRESH_MS);
    expect(within(column("行事")).getByText(/臨時の打ち合わせ/)).toBeInTheDocument();
  });

  it("follows the date at midnight, today and the next working day both", async () => {
    vi.setSystemTime(new Date(2026, 10, 15, 23, 59, 50)); // a Sunday night
    await renderBoard("today");
    expect(shownDate()).toBe("2026-11-15");
    await settle(BOARD_CLOCK_MS);
    expect(shownDate()).toBe("2026-11-16");
    cleanup();

    vi.setSystemTime(new Date(2026, 10, 15, 23, 59, 50));
    await renderBoard("next");
    expect(shownDate()).toBe("2026-11-16");
    await settle(BOARD_CLOCK_MS);
    expect(shownDate()).toBe("2026-11-17");
  });

  it("follows the date even while the network is down", async () => {
    const api = createDevApi();
    vi.setSystemTime(new Date(2026, 10, 15, 23, 59, 50));
    await renderBoard("today", api);
    api.getBootstrap = () => Promise.reject(new Error("offline"));
    await settle(BOARD_CLOCK_MS);
    expect(shownDate()).toBe("2026-11-16");
    expect(screen.getByRole("alert")).toHaveTextContent("更新できていません");
  });

  it("keeps the last good day on a failed read, says so, and recovers", async () => {
    const api = createDevApi();
    const good = api.getRange;
    await renderBoard("today", api);
    api.getRange = () => Promise.reject(new Error("offline"));
    await settle(BOARD_REFRESH_MS);
    expect(shownDate()).toBe("2026-11-13");
    expect(screen.getByRole("alert")).toHaveTextContent("9:00 時点の内容");
    api.getRange = good;
    await settle(BOARD_REFRESH_MS);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("takes everything down once the right to read is gone", async () => {
    const api = createDevApi();
    const onUnauthorized = await renderBoard("today", api);
    api.getBootstrap = () => Promise.reject(new UnauthorizedError());
    await settle(BOARD_REFRESH_MS);
    expect(onUnauthorized).toHaveBeenCalled();
    expect(shownDate()).toBeNull();
    cleanup();

    const denied = createDevApi();
    await renderBoard("today", denied);
    denied.getRange = () => Promise.reject(new ForbiddenError());
    await settle(BOARD_REFRESH_MS);
    expect(shownDate()).toBeNull();
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("reads further ahead when two weeks hold no working day", async () => {
    await renderBoard(
      "next",
      editedApi((day) =>
        day.date <= "2026-12-06" ? { ...day, day: { ...day.day, dayType: "closed_day" } } : day,
      ),
    );
    expect(shownDate()).toBe("2026-12-07");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("falls back to the next weekday, and says so, when the calendar names none", async () => {
    await renderBoard(
      "next",
      editedApi((day) => ({ ...day, day: { ...day.day, dayType: "closed_day" } })),
    );
    expect(shownDate()).toBe("2026-11-16");
    expect(screen.getByRole("status")).toHaveTextContent("次の平日を表示しています");
  });
});

describe("the board of a named day (Issue #392)", () => {
  async function renderDate(date: string, api: ScheduleApi = createDevApi()) {
    const onNavigate = vi.fn<(href: string) => void>();
    render(<BoardApp api={api} mode="date" date={date} onNavigate={onNavigate} />);
    await settle();
    return onNavigate;
  }

  it("shows a past day and a far one, each with its own entries", async () => {
    // Today is 2026-11-13; the fixture's 授業参観 is on the 6th.
    await renderDate("2026-11-06");
    expect(shownDate()).toBe("2026-11-06");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("11月6日（金）");
    expect(document.querySelector(".board-mode")).toHaveTextContent("指定した日");
    expect(document.title).toBe("掲示表示（指定した日）");
    expect(within(column("行事")).getByText(/授業参観/)).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    cleanup();

    await renderDate("2027-06-01");
    expect(shownDate()).toBe("2027-06-01");
  });

  it("asks for the named day alone, its shared tasks included", async () => {
    const api = createDevApi();
    await api.createTask!({
      scope: "shared",
      title: "アンケート",
      memo: null,
      dueDate: "2026-11-06",
      dueTime: null,
    });
    const getRange = vi.spyOn(api, "getRange");
    const getDeadlineTasks = vi.spyOn(api, "getDeadlineTasks");
    await renderDate("2026-11-06", api);
    const day = { from: "2026-11-06", to: "2026-11-06" };
    expect(getRange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(day));
    expect(getDeadlineTasks).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ ...day, sharedOnly: true }),
    );
    expect(column("〆切")).toHaveTextContent("アンケート");
  });

  it("stays on its day past midnight, and keeps reading that day", async () => {
    const api = createDevApi();
    const getRange = vi.spyOn(api, "getRange");
    vi.setSystemTime(new Date(2026, 10, 13, 23, 59, 50));
    // The day shown is today itself: the likeliest one to slip.
    await renderDate("2026-11-13", api);
    await settle(BOARD_CLOCK_MS);
    expect(new Date().getDate()).toBe(14);
    expect(shownDate()).toBe("2026-11-13");
    expect(getRange).toHaveBeenCalledTimes(1);
    await settle(BOARD_REFRESH_MS);
    expect(getRange).toHaveBeenCalledTimes(2);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(getRange).toHaveBeenCalledTimes(3);
    for (const [input] of getRange.mock.calls)
      expect(input).toMatchObject({ from: "2026-11-13", to: "2026-11-13" });
    expect(shownDate()).toBe("2026-11-13");
  });

  it("holds the shown day in its picker, beside the ways back", async () => {
    await renderDate("2026-11-06");
    const nav = within(screen.getByRole("navigation", { name: "掲示表示の切り替え" }));
    expect(nav.getByLabelText("日付を選ぶ")).toHaveValue("2026-11-06");
    expect(nav.getByRole("link", { name: "今日" })).toHaveAttribute("href", "?board=today");
    expect(nav.getByRole("link", { name: "次の業務日" })).toHaveAttribute("href", "?board=next");
  });

  it("opens the day picked, keeping the table the address names", async () => {
    const onNavigate = vi.fn();
    render(
      <BoardApp
        api={createDevApi()}
        mode="today"
        viewId="view-month-staff"
        onNavigate={onNavigate}
      />,
    );
    await settle();
    const picker = screen.getByLabelText("日付を選ぶ");
    expect(picker).toHaveValue("");
    fireEvent.change(picker, { target: { value: "2026-11-20" } });
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(
      "?board=date&date=2026-11-20&view=view-month-staff",
    );
  });

  it("waits for a typed date to be finished", async () => {
    const onNavigate = await renderDate("2026-11-06");
    const picker = screen.getByLabelText("日付を選ぶ");
    // The 1 of 12 passes through January.
    fireEvent.keyDown(picker, { key: "1" });
    fireEvent.change(picker, { target: { value: "2026-01-06" } });
    // A reading in between leaves the field alone.
    await settle(BOARD_REFRESH_MS);
    expect(picker).toHaveValue("2026-01-06");
    fireEvent.keyDown(picker, { key: "2" });
    fireEvent.change(picker, { target: { value: "2026-12-06" } });
    expect(onNavigate).not.toHaveBeenCalled();
    fireEvent.keyDown(picker, { key: "Enter" });
    fireEvent.blur(picker);
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("?board=date&date=2026-12-06");
  });

  it("goes nowhere for a cleared field or a year half typed", async () => {
    const onNavigate = await renderDate("2026-11-06");
    const picker = screen.getByLabelText("日付を選ぶ");
    fireEvent.change(picker, { target: { value: "" } });
    fireEvent.change(picker, { target: { value: "0202-11-06" } });
    fireEvent.blur(picker);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("offers the picker while loading and after a failed read", async () => {
    const api = createDevApi();
    api.getBootstrap = () => Promise.reject(new Error("offline"));
    render(<BoardApp api={api} mode="date" date="2026-11-06" />);
    expect(screen.getByText("読み込み中…")).toBeInTheDocument();
    expect(screen.getByLabelText("日付を選ぶ")).toHaveValue("2026-11-06");
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("offline");
    expect(screen.getByLabelText("日付を選ぶ")).toHaveValue("2026-11-06");
  });
});

describe("the board's head (Issue #386)", () => {
  /** Leaves of the fixture's staff on every day read. */
  const withLeaves = (leaves: Record<string, unknown>[]) =>
    editedApi((day) => ({
      ...day,
      absences: leaves.map((leave, i) => ({
        id: `leave-${i}`,
        kind: "leave",
        fromDate: day.date,
        toDate: day.date,
        subdivisionKey: "annual",
        time: { kind: "all_day" },
        ...leave,
      })),
    }));

  it("stands the duty next to the date, before the leave, on both boards", async () => {
    for (const mode of ["today", "next"] as const) {
      await renderBoard(mode);
      const head = document.querySelector(".board-head")!;
      expect(head.children[0]).toHaveClass("board-date");
      expect(head.children[1]).toHaveClass("board-duty");
      expect([...head.children].at(-1)).toHaveClass("board-leave");
      expect([...head.children].at(-1)).toBe(column("休暇"));
      cleanup();
    }
  });

  it("draws a gathered line's names each in its own frame", async () => {
    const { masters } = await createDevApi().getBootstrap();
    const [a, b, c] = masters.staff;
    await renderBoard(
      "today",
      withLeaves([
        { staffId: a!.id, time: { kind: "clock", startsAt: "13:25", endsAt: "16:40" } },
        { staffId: b!.id },
        { staffId: c!.id },
      ]),
    );
    const lines = within(column("休暇")).getAllByRole("listitem");
    expect(lines.map((line) => line.textContent)).toEqual([
      `年休1日：${b!.name}・${c!.name}`,
      `13:25〜16:40 年休：${a!.name}`,
    ]);
    expect(
      lines.map((line) => [...line.querySelectorAll(".name-mark")].map((mark) => mark.textContent)),
    ).toEqual([[b!.name, c!.name], [a!.name]]);
  });

  it("keeps each person's colour and marks inside the line", async () => {
    const { masters } = await createDevApi().getBootstrap();
    const [a, b] = masters.staff;
    await renderBoard(
      "today",
      withLeaves([{ staffId: a!.id, textColor: "red", cancelled: true }, { staffId: b!.id }]),
    );
    const line = within(column("休暇")).getByRole("listitem");
    expect(line).not.toHaveClass("entry-color-red");
    const [first, second] = line.querySelectorAll(".board-leave-name");
    expect(first).toHaveClass("entry-color-red");
    expect(first).toHaveTextContent("中止");
    expect(first!.querySelector("s")).toHaveTextContent(a!.name as string);
    expect(second).not.toHaveClass("entry-color-red");
    expect(second!.querySelector("s")).toBeNull();
  });

  it("does not put a leave's purpose or note on the wall", async () => {
    const { masters } = await createDevApi().getBootstrap();
    await renderBoard(
      "today",
      withLeaves([{ staffId: masters.staff[0]!.id, purpose: "通院のため", note: "内密の備考" }]),
    );
    expect(document.body).not.toHaveTextContent(/通院|内密/);
  });
});

describe("the way in from the tables", () => {
  it("is a link in the sidebar's foot that opens the board beside the table", async () => {
    vi.useRealTimers();
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    const link = await screen.findByRole("link", { name: "掲示表示" });
    expect(link.closest(".sidebar-foot")).not.toBeNull();
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("href")).toMatch(/^\?board=today/);
  });
});
