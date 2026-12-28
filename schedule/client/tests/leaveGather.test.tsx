import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import type { ScheduleApi } from "../src/api";
import { NameMarkProvider } from "../src/cellText";
import { createDevApi } from "../src/devAdapter";
import { RowsTable } from "../src/RowsTable";
import type { BootstrapData, RangeData } from "../src/types";

afterEach(cleanup);

// The staff month table's leave column (Issue #387): on a day of
// three leaves or more, those of one time and classification stand
// in one line, and every name is still pressed on its own.

const DATE = "2026-11-12";
const AFTERNOON = { kind: "clock", startsAt: "13:25", endsAt: "16:40" };

const leave = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `leave-${n}`,
  staffId: `teacher-${n}`,
  fromDate: DATE,
  toDate: DATE,
  kind: "leave",
  purpose: null,
  subdivisionKey: "annual",
  time: { kind: "all_day" },
  certainty: "confirmed",
  roleId: null,
  groupId: null,
  note: null,
  location: null,
  textColor: null,
  bold: false,
  badgeId: null,
  revision: 1,
  ...extra,
});

/** The bootstrap with six teachers, and the month with `absences`
 *  on DATE. */
async function month(absences: Record<string, unknown>[], role?: string) {
  const api = createDevApi();
  const boot = await api.getBootstrap();
  const view = boot.views.find((v) => v.id === "view-month-staff")!;
  const range = await api.getRange({ viewId: view.id, from: DATE, to: "2026-11-14" });
  const bootstrap: BootstrapData = {
    ...boot,
    ...(role ? { role: role as BootstrapData["role"] } : {}),
    masters: {
      ...boot.masters,
      staff: [
        ...boot.masters.staff,
        ...[4, 5, 6].map((n) => ({
          ...boot.masters.staff[0]!,
          id: `teacher-${n}`,
          name: `教員${n}`,
        })),
      ],
    },
  };
  const days = range.days.map((d) => ({
    ...d,
    absences: absences.filter(
      (a) => String(a["fromDate"]) <= d.date && d.date <= String(a["toDate"]),
    ),
  }));
  return { api, bootstrap, range: { ...range, days } as RangeData };
}

async function show(
  absences: Record<string, unknown>[],
  change: { role?: string; range?: (range: RangeData) => RangeData } = {},
) {
  const { api, bootstrap, range } = await month(absences, change.role);
  render(
    <NameMarkProvider bootstrap={bootstrap}>
      <RowsTable
        bootstrap={bootstrap}
        range={change.range ? change.range(range) : range}
        editor={{
          api: api as ScheduleApi,
          onSaved: () => {},
          onUnauthorizedError: () => {},
        }}
      />
    </NameMarkProvider>,
  );
  const headings = [...document.querySelectorAll("thead th")].map((th) => th.textContent);
  const row = document.querySelector(`tr[data-date="${DATE}"]`) as HTMLElement;
  return row.children[headings.indexOf("休暇")] as HTMLElement;
}

const lines = (cell: HTMLElement) =>
  [...cell.querySelectorAll(".entry-line")].map((line) => line.textContent);

describe("the month table's leaves gathered (Issue #387)", () => {
  it("writes one time and one classification with the names in a row, in the table's order", async () => {
    const cell = await show([
      leave(1),
      leave(2, { time: AFTERNOON }),
      leave(3, { subdivisionKey: "special" }),
      leave(4),
      leave(5, { time: AFTERNOON }),
      leave(6),
    ]);
    const drawn = lines(cell);
    expect(drawn).toHaveLength(3);
    // The clock-timed line first, then the whole days as they stood.
    expect(drawn[0]).toBe("13:25〜16:40 佐藤先生・教員5（年休）");
    expect(drawn[1]).toBe("田中先生・教員4・教員6 年休1日");
    expect(drawn[2]).toMatch(/^鈴木先生 .+1日$/);
    // Each name keeps its own frame.
    expect([...cell.querySelectorAll(".name-mark")].map((m) => m.textContent)).toEqual([
      "佐藤先生",
      "教員5",
      "田中先生",
      "教員4",
      "教員6",
      "鈴木先生",
    ]);
  });

  it("opens the pressed name's own detail and starts no input behind it", async () => {
    const cell = await show([leave(1), leave(4), leave(6)]);
    const name = within(cell).getByRole("button", { name: "教員4" });
    expect(name).toHaveAttribute("title", "教員4 年休1日");
    fireEvent.click(name);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("教員4");
    expect(dialog).not.toHaveTextContent("教員6 ");
    expect(cell.querySelector(".entry-editor")).toBeNull();
  });

  it("starts input from the shared words, as from the cell", async () => {
    const cell = await show([leave(1), leave(4), leave(6)]);
    fireEvent.click(cell.querySelector(".leave-label") as HTMLElement);
    await waitFor(() => expect(cell.querySelector(".entry-editor")).not.toBeNull());
  });

  it("keeps one line a leave on a day of one or two (要件5)", async () => {
    const cell = await show([leave(1), leave(4)]);
    expect(lines(cell)).toEqual(["田中先生 年休1日", "教員4 年休1日"]);
    expect(cell.querySelector(".leave-gathered")).toBeNull();
  });

  it("keeps each name's own colour, the shared words plain unless all agree", async () => {
    const cell = await show([leave(1, { textColor: "red" }), leave(4), leave(6)]);
    const names = [...cell.querySelectorAll("button.entry-open")];
    expect(names[0]).toHaveClass("entry-color-red");
    expect(names[1]).not.toHaveClass("entry-color-red");
    expect(cell.querySelector(".leave-gathered > .entry-text")).not.toHaveClass("entry-color-red");
  });

  it("lets a Viewer press only the names their own lines would", async () => {
    // Another person's leave as the server serves a Viewer.
    const hidden = (n: number): Record<string, unknown> =>
      Object.fromEntries(
        Object.entries(leave(n)).filter(([key]) => key !== "purpose" && key !== "subdivisionKey"),
      );
    const cell = await show([leave(1, { subdivisionKey: null }), hidden(4), hidden(6)], {
      role: "Viewer",
    });
    expect(lines(cell)).toEqual(["田中先生・教員4・教員6"]);
    expect(
      within(cell)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["田中先生"]);
  });

  it("leaves a leave across several days its own drawing, the rest gathered", async () => {
    const cell = await show([leave(1, { toDate: "2026-11-13" }), leave(4), leave(6)]);
    expect(cell.querySelectorAll(".span-label")).toHaveLength(1);
    expect(cell.querySelector(".leave-gathered")).toHaveTextContent(/^教員4・教員6 年休1日$/);
  });

  it("gathers in the month table alone, and not in a vertical column", async () => {
    const all = [leave(1), leave(4), leave(6)];
    const layout = (name: string) => (range: RangeData) => ({
      ...range,
      view: { ...range.view, layout: name },
    });
    expect(lines(await show(all, { range: layout("week_rows") }))).toHaveLength(3);
    cleanup();
    const vertical = (range: RangeData) => ({
      ...range,
      view: {
        ...range.view,
        columns: range.view.columns.map((c) => ({ ...c, verticalWriting: true })),
      },
    });
    expect(lines(await show(all, { range: vertical }))).toHaveLength(3);
  });

  it("draws the App's month table so", async () => {
    const api = createDevApi();
    for (const n of [1, 2, 3]) await api.createAbsence({ absence: leave(n) });
    render(<App api={api} initialAnchor="2026-11-15" />);
    await waitFor(
      () =>
        expect(document.querySelector(".leave-gathered")).toHaveTextContent(
          /^田中先生・佐藤先生・鈴木先生 年休1日$/,
        ),
      { timeout: 10000 },
    );
  }, 20000);
});
