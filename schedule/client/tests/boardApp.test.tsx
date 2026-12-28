import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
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
    expect(document.querySelectorAll("button, input, select, textarea")).toHaveLength(0);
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
