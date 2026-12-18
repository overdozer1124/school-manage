import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { ScheduleApi } from "../src/api";
import { SegmentedText } from "../src/cellText";
import { createDevApi } from "../src/devAdapter";

// The rows table's reading aids: today's row is marked (for the
// accent the stylesheet gives it, and for assistive technology
// through aria-current), each row names its day kind (for the
// Saturday and Sunday / holiday tints), the short mark columns
// are told apart so they can stand centred, and each duty line
// is its own box so its warning badge sits beside the name.
// Only Date is faked, so the screen's own timers still run.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 12, 9, 0));
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

async function renderNovember(api: ScheduleApi = createDevApi()) {
  render(<App api={api} initialAnchor="2026-11-15" />);
  await screen.findByText("開発用小学校");
  await waitFor(() => {
    expect(document.querySelectorAll("tbody tr")).toHaveLength(30);
  });
}

describe("the rows table's reading aids", () => {
  it("marks today's row, and no other", async () => {
    await renderNovember();
    const today = document.querySelector('tr[data-date="2026-11-12"]');
    expect(today).toHaveClass("is-today");
    expect(today?.querySelector("th")).toHaveAttribute("aria-current", "date");
    expect(document.querySelectorAll("tr.is-today")).toHaveLength(1);
    expect(document.querySelectorAll('[aria-current="date"]')).toHaveLength(1);
    // A closed day keeps its own mark alongside.
    expect(document.querySelector('tr[data-date="2026-11-01"]')).toHaveClass("closed");
    expect(document.querySelector('tr[data-date="2026-11-01"]')).not.toHaveClass("is-today");
  });

  it("writes the date as the day number and the weekday, with no brackets (Issue #196)", async () => {
    await renderNovember();
    const head = (date: string) => document.querySelector(`tr[data-date="${date}"] th`);
    // 2026-11-01 is a Sunday; 2026-11-16 is a Monday.
    expect(head("2026-11-01")?.querySelector(".date-num")).toHaveTextContent("1");
    expect(head("2026-11-01")?.querySelector(".date-weekday")).toHaveTextContent("日");
    expect(head("2026-11-01")?.textContent).toMatch(/^1 日/);
    expect(head("2026-11-16")?.querySelector(".date-num")).toHaveTextContent("16");
    expect(head("2026-11-16")?.querySelector(".date-weekday")).toHaveTextContent("月");
    expect(head("2026-11-16")?.textContent).toMatch(/^16 月/);
    for (const th of document.querySelectorAll("tbody th.date-cell")) {
      expect(th.textContent).not.toContain("（");
    }
  });

  it("marks no row when today is outside the shown month", async () => {
    vi.setSystemTime(new Date(2027, 0, 20, 9, 0));
    await renderNovember();
    expect(document.querySelectorAll("tr.is-today")).toHaveLength(0);
    expect(document.querySelectorAll('[aria-current="date"]')).toHaveLength(0);
  });

  it("marks Saturdays and Sundays / holidays on the whole row, for their tints", async () => {
    await renderNovember();
    const row = (date: string) => document.querySelector(`tr[data-date="${date}"]`);
    expect(row("2026-11-07")).toHaveClass("kind-sat");
    expect(row("2026-11-01")).toHaveClass("kind-holiday");
    // 文化の日 falls on a Tuesday and is tinted as a holiday.
    expect(row("2026-11-03")).toHaveClass("kind-holiday");
    expect(row("2026-11-02")).toHaveClass("kind-plain");
    expect(row("2026-11-02")).not.toHaveClass("kind-sat", "kind-holiday");
  });

  it("tells the mark columns apart from the text columns", async () => {
    await renderNovember();
    const headings = [...document.querySelectorAll("thead th")].map((th) => th.textContent);
    const lunch = headings.indexOf("給食");
    const dismissal = headings.indexOf("下校時刻");
    expect(lunch).toBeGreaterThan(0);
    expect(dismissal).toBeGreaterThan(0);
    const row = document.querySelector('tr[data-date="2026-11-02"]');
    const cells = row ? [...row.children] : [];
    expect(cells[lunch]).toHaveClass("cell-mark");
    expect(cells[dismissal]).not.toHaveClass("cell-mark");
  });

  it("keeps each duty line, warning included, in its own line box", async () => {
    await renderNovember();
    const warning = await screen.findByText(/出張と重なっています/);
    expect(warning).toHaveClass("duty-warning");
    expect(warning.closest(".duty-line")).not.toBeNull();
  });
});

describe("the rows table's look for a long month", () => {
  it("opens each week with its own mark, from the second week on", async () => {
    await renderNovember();
    const row = (date: string) => document.querySelector(`tr[data-date="${date}"]`);
    // Mondays open a week; the month's first row never carries
    // the mark, whatever its weekday.
    expect(row("2026-11-02")).toHaveClass("week-start");
    expect(row("2026-11-09")).toHaveClass("week-start");
    expect(row("2026-11-01")).not.toHaveClass("week-start");
    expect(row("2026-11-03")).not.toHaveClass("week-start");
    expect(document.querySelectorAll("tr.week-start")).toHaveLength(5);
  });

  it("centres the heading of a mark column, and only of one", async () => {
    await renderNovember();
    const heading = (name: string) =>
      [...document.querySelectorAll("thead th")].find((th) => th.textContent === name);
    expect(heading("給食")).toHaveClass("col-mark");
    expect(heading("下校時刻")).not.toHaveClass("col-mark");
    expect(heading("行事")).not.toHaveClass("col-mark");
  });

  it("sets an entry's time apart from its title, keeping the line's text", async () => {
    await renderNovember();
    // The time's text stands in its two boxes (Issue #212), so
    // no single element carries it as one text node; the time
    // column is found by the text its boxes make together.
    const time = [...document.querySelectorAll(".entry-time")].find(
      (el) => el.textContent === "09:00〜10:30",
    );
    expect(time).toBeDefined();
    expect(time).toHaveClass("entry-time");
    const entry = time?.closest(".entry-timed");
    expect(entry).toHaveTextContent(/^09:00〜10:30 研究授業$/);
    expect(entry?.querySelector(".entry-title")).toHaveTextContent("研究授業");
    // An entry without a time stays plain text.
    expect(screen.getByText("授業参観").querySelector(".entry-time")).toBeNull();
  });

  it("draws a value of several parts part by part, keeping its text", async () => {
    await renderNovember();
    const row = document.querySelector('tr[data-date="2026-11-02"]');
    const value = row?.querySelector(".seg-text");
    expect(value).toHaveTextContent(/^1～3年 14:30／4～6年 15:20$/);
    expect(value?.querySelectorAll(".seg")).toHaveLength(2);
    expect(value?.querySelectorAll(".seg-sep")).toHaveLength(1);
  });

  it("stands a column's parts one per line when the column asks for it (Issue #240)", async () => {
    // The dismissal column of the shown view asks for one
    // part per line; the range's view is the columns' carrier,
    // so the wrapped API rewrites it there.
    const base = createDevApi();
    const api: ScheduleApi = {
      ...base,
      getRange: async (input) => {
        const range = await base.getRange(input);
        return {
          ...range,
          view: {
            ...range.view,
            columns: range.view.columns.map((c) =>
              c.itemDefinitionId === "item-dismissal" ? { ...c, lineBreakParts: true } : c,
            ),
          },
        };
      },
    };
    await renderNovember(api);
    const row = document.querySelector('tr[data-date="2026-11-02"]');
    const value = row?.querySelector(".seg-lines");
    expect(value).not.toBeNull();
    const lines = value?.querySelectorAll(".seg-line");
    expect(lines).toHaveLength(2);
    expect(lines?.[0]).toHaveTextContent(/^1～3年 14:30$/);
    expect(lines?.[1]).toHaveTextContent(/^4～6年 15:20$/);
    // Each line is short, so each carries the one-line stand
    // (the .seg-line class of theme.css, whose nowrap keeps
    // an automatic column from shrinking until the line
    // breaks inside itself — Issue #240, review).
    expect(lines?.[0]).toHaveClass("seg-line");
    expect(lines?.[0]).not.toHaveClass("seg-line-long");
    expect(lines?.[1]).toHaveClass("seg-line");
    expect(lines?.[1]).not.toHaveClass("seg-line-long");
    // The cell's text is the parts on their own lines, with
    // no "／" left between them.
    expect(value?.textContent).toBe("1～3年 14:30\n4～6年 15:20");
  });

  it("draws an unassigned slot as a quiet note, apart from the overlap badge", async () => {
    // The fixture world keeps every class day assigned, so the
    // range is read with one day's 日番 taken away and its
    // unassigned conflict added — the shape the server gives.
    const base = createDevApi();
    const api: ScheduleApi = {
      ...base,
      getRange: async (input) => {
        const range = await base.getRange(input);
        if (range.days.every((d) => d.date !== "2026-11-02")) return range;
        return {
          ...range,
          days: range.days.map((d) =>
            d.date === "2026-11-02"
              ? {
                  ...d,
                  dutyAssignments: d.dutyAssignments.filter(
                    (a) => a.dutyDefinitionId !== "duty-day",
                  ),
                }
              : d,
          ),
          conflicts: [
            ...range.conflicts,
            {
              kind: "unassigned",
              assignmentId: null,
              otherAssignmentId: null,
              dutyDefinitionId: "duty-day",
              dutyName: "日番",
              date: "2026-11-02",
              slot: "all_day",
              personId: null,
              absenceId: null,
              absenceKind: null,
              certainty: null,
            },
          ],
        };
      },
    };
    await renderNovember(api);
    const note = await screen.findByText("未割当です");
    expect(note).toHaveClass("duty-warning", "duty-unassigned");
    expect(note.textContent).not.toContain("⚠");
    expect(note.closest(".duty-line")).toHaveClass("duty-line-unassigned");
    // A real overlap keeps the amber badge.
    const overlap = await screen.findByText(/出張と重なっています/);
    expect(overlap).toHaveClass("duty-warning");
    expect(overlap).not.toHaveClass("duty-unassigned");
    expect(overlap.closest(".duty-line")).not.toHaveClass("duty-line-unassigned");
  });

  it("shows the warning count as a badge, keeping the button's name", async () => {
    await renderNovember();
    const button = await screen.findByRole("button", { name: /^当番・競合（警告\d+件）$/ });
    const badge = button.querySelector(".count-badge");
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toMatch(/^（警告\d+件）$/);
  });
});

describe("the time column (Issue #191)", () => {
  const extraEvents = [
    {
      id: "ev-191-range",
      kind: "event",
      title: "保護者来校",
      time: { kind: "clock", startsAt: "09:00", endsAt: "10:00" },
      startsOn: "2026-11-18",
      endsOn: "2026-11-18",
      certainty: "confirmed",
      visibility: "family",
      revision: 1,
    },
    {
      id: "ev-191-start",
      kind: "event",
      title: "臨時会議",
      time: { kind: "clock", startsAt: "16:00" },
      startsOn: "2026-11-18",
      endsOn: "2026-11-18",
      certainty: "confirmed",
      visibility: "family",
      revision: 1,
    },
    {
      id: "ev-191-half",
      kind: "event",
      title: "午前参観",
      time: { kind: "half_day", half: "am" },
      startsOn: "2026-11-18",
      endsOn: "2026-11-18",
      certainty: "confirmed",
      visibility: "family",
      revision: 1,
    },
  ];

  const apiWith = (showEventTime: boolean | null) => {
    const base = createDevApi();
    const api: ScheduleApi = {
      ...base,
      getRange: async (input) => {
        const range = await base.getRange(input);
        return {
          ...range,
          view:
            showEventTime === null
              ? range.view
              : { ...range.view, layoutParams: { ...range.view.layoutParams, showEventTime } },
          days: range.days.map((d) =>
            d.date === "2026-11-18"
              ? { ...d, events: [...d.events, ...(extraEvents as never)] }
              : d,
          ),
        };
      },
    };
    return api;
  };

  it("puts a start-only line's time in the same column as a range's", async () => {
    await renderNovember(apiWith(null));
    const row = document.querySelector('tr[data-date="2026-11-18"]');
    expect(row).not.toBeNull();
    const timed = [...(row?.querySelectorAll(".entry-timed") ?? [])];
    const byTime = new Map(timed.map((el) => [el.querySelector(".entry-time")?.textContent, el]));
    // The start-only time reads with the wave dash, and every
    // timed line's text is the plain line — the column is made
    // by the stylesheet's width, never by padding characters.
    expect(byTime.get("09:00〜10:00")?.textContent).toBe("09:00〜10:00 保護者来校");
    expect(byTime.get("16:00〜")?.textContent).toBe("16:00〜 臨時会議");
    expect(byTime.get("午前")?.textContent).toBe("午前 午前参観");
    for (const el of timed) {
      expect(el.querySelector(".entry-time")).not.toBeNull();
      expect(el.querySelector(".entry-title")).not.toBeNull();
    }
  });

  it("hides the times, column and all, when the view says so", async () => {
    await renderNovember(apiWith(false));
    const row = document.querySelector('tr[data-date="2026-11-18"]');
    expect(row).not.toBeNull();
    expect(row?.querySelector(".entry-time")).toBeNull();
    expect(row?.textContent).toContain("保護者来校");
    expect(row?.textContent).toContain("臨時会議");
    expect(row?.textContent).not.toContain("09:00");
    expect(row?.textContent).not.toContain("16:00");
  });

  // Issue #212: a range's time is two boxes — the start with
  // its wave dash, and the end — so a narrow cell can stack the
  // end under the start. The boxes add no characters: the line's
  // text is the time as it was.
  it("splits a range's time into a start box and an end box, keeping the text", async () => {
    await renderNovember(apiWith(null));
    const row = document.querySelector('tr[data-date="2026-11-18"]');
    expect(row).not.toBeNull();
    const timed = [...(row?.querySelectorAll(".entry-timed") ?? [])];
    const byTime = new Map(timed.map((el) => [el.querySelector(".entry-time")?.textContent, el]));
    const range = byTime.get("09:00〜10:00");
    expect(range?.querySelector(".entry-time-start")).toHaveTextContent("09:00〜");
    expect(range?.querySelector(".entry-time-end")).toHaveTextContent("10:00");
    expect(range?.textContent).toBe("09:00〜10:00 保護者来校");
    // A start-only time and a half day stay in the one box:
    // no end box, and the start box carries the whole time.
    for (const time of ["16:00〜", "午前"]) {
      const el = byTime.get(time);
      expect(el?.querySelector(".entry-time-start")).toHaveTextContent(time);
      expect(el?.querySelector(".entry-time-end")).toBeNull();
      expect(el?.querySelector(".entry-time")?.textContent).toBe(time);
    }
  });
});

describe("segmented cell text (Issue #240)", () => {
  it("gives a short line the one-line stand and a long line none", () => {
    // The stand is the .seg-line class (theme.css gives it
    // nowrap, so an automatic column grows to the line's
    // width instead of breaking inside it); a line over the
    // limit takes .seg-line-long, so a long free text never
    // forces its column wide — the joined drawing's rule for
    // .seg / .seg-long, carried to the lines.
    render(
      <SegmentedText
        text={"1～3年 14:30\nスクールバス運休のため全学年いっせい下校 13:00"}
        lineBreak
      />,
    );
    const lines = document.querySelectorAll(".seg-lines > span");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toHaveClass("seg-line");
    expect(lines[0]).not.toHaveClass("seg-line-long");
    expect(lines[0]).toHaveTextContent(/^1～3年 14:30$/);
    expect(lines[1]).toHaveClass("seg-line-long");
    expect(lines[1]).not.toHaveClass("seg-line");
  });

  it("follows the column's setting, not a newline inside the value", () => {
    // A joined column whose value carries a newline of its
    // own (a note written over two lines) keeps the joined
    // drawing: the split is by "／", and the newline stands
    // inside its part (Issue #240, review).
    render(<SegmentedText text={"メモ\n2行目／2年 15:20"} />);
    expect(document.querySelector(".seg-lines")).toBeNull();
    const parts = document.querySelectorAll(".seg-text .seg");
    expect(parts).toHaveLength(2);
    expect(parts[0]?.textContent).toBe("メモ\n2行目／");
    expect(parts[1]?.textContent).toBe("2年 15:20");
  });
});

// Issue #249, point 6: the view's 曜日を表示する and
// 土日を色で区別する reach the rows table.
describe("the rows table follows the view's weekday and weekend switches (Issue #249)", () => {
  const apiWith = (layoutParams: Record<string, unknown>) => {
    const base = createDevApi();
    const api: ScheduleApi = {
      ...base,
      getRange: async (input) => {
        const range = await base.getRange(input);
        return {
          ...range,
          view: { ...range.view, layoutParams: { ...range.view.layoutParams, ...layoutParams } },
        };
      },
    };
    return api;
  };

  it("shows the weekday and colours the weekend by default", async () => {
    render(<App api={apiWith({})} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    await waitFor(() =>
      expect(document.querySelectorAll(".date-weekday").length).toBeGreaterThan(0),
    );
    expect(document.querySelector(".kind-sat")).not.toBeNull();
  });

  it("drops the weekday and the weekend colour when the view turns them off", async () => {
    render(
      <App api={apiWith({ showWeekday: false, weekendColor: false })} initialAnchor="2026-11-15" />,
    );
    await screen.findByText("開発用小学校");
    await waitFor(() => expect(document.querySelectorAll(".date-num").length).toBeGreaterThan(0));
    expect(document.querySelectorAll(".date-weekday")).toHaveLength(0);
    expect(document.querySelector(".kind-sat")).toBeNull();
  });
});
