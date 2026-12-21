import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import type { ScheduleApi } from "../src/api";
import { createDevApi } from "../src/devAdapter";

afterEach(cleanup);

// Issue #250 re-review: a value on one of the item's own
// target groups (a club, a bus route, a course) is stored
// under its target id alone — the server keeps no targetRef
// for an app-axis row — and the row-to-input conversion used
// to refuse such a row, so a colour chosen for a standing
// value was never saved: the swatch showed the colour, the
// save never went out. The same conversion feeds the undo's
// write-back, so undoing an edit of such a value failed the
// same way. These walk the review's own reproductions on the
// development school: the school bus in the staff month
// table, and a club's day in the transposed club table.

function recordingApi() {
  const inner = createDevApi();
  const setCalls: Record<string, unknown>[] = [];
  const baseSet = inner.setDailyValue.bind(inner);
  const api: ScheduleApi = {
    ...inner,
    setDailyValue: async (input) => {
      setCalls.push(input as unknown as Record<string, unknown>);
      return baseSet(input);
    },
  };
  return { api, setCalls };
}

function columnCell(date: string, headerText: string): HTMLElement {
  const headers = [...document.querySelectorAll("thead th")];
  const headerIndex = headers.findIndex((th) => th.textContent?.includes(headerText));
  if (headerIndex < 1) throw new Error(`the ${headerText} column was not found`);
  const row = document.querySelector(`tr[data-date="${date}"]`);
  if (!row) throw new Error(`row not found: ${date}`);
  const td = row.querySelectorAll("td")[headerIndex - 1];
  if (!td) throw new Error(`cell not found: ${date} ${headerText}`);
  return td as HTMLElement;
}

function editorRow(cellEl: HTMLElement, label: string): HTMLElement {
  const input = within(cellEl).getByLabelText(label);
  const row = input.closest(".daily-editor-row");
  if (!row) throw new Error(`editor row not found: ${label}`);
  return row as HTMLElement;
}

describe("a target-group daily value's text style (Issue #250 re-review)", () => {
  it("saves a colour chosen for a standing school-bus value, and undoes it", async () => {
    const { api, setCalls } = recordingApi();
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    await waitFor(() => expect(document.querySelectorAll("tbody tr")).toHaveLength(30));

    // 2026-11-16 is a Monday class day: ①便 14:40, ②便 15:30.
    const DATE = "2026-11-16";
    fireEvent.click(columnCell(DATE, "スクールバス"));
    const routeRow = editorRow(columnCell(DATE, "スクールバス"), "スクールバス（①便）");
    fireEvent.click(within(routeRow).getByText("見た目"));
    fireEvent.click(within(routeRow).getByRole("button", { name: "緑" }));
    await waitFor(() =>
      expect(
        setCalls.some(
          (c) =>
            c["textColor"] === "green" &&
            c["value"] === "14:40" &&
            (c["target"] as { id?: string })?.id === "tgt-bus-1",
        ),
      ).toBe(true),
    );

    // The colour stands on the cell once the editor closes.
    const input = within(columnCell(DATE, "スクールバス")).getByLabelText("スクールバス（①便）");
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() =>
      expect(columnCell(DATE, "スクールバス").querySelector(".entry-color-green")).not.toBeNull(),
    );
    expect(columnCell(DATE, "スクールバス")).toHaveTextContent("14:40");

    // Undo takes the colour back off: the write-back converts
    // the same target-group row, which used to fail outright.
    fireEvent.click(screen.getByRole("button", { name: "元に戻す" }));
    await waitFor(() =>
      expect(columnCell(DATE, "スクールバス").querySelector(".entry-color-green")).toBeNull(),
    );
    expect(columnCell(DATE, "スクールバス")).toHaveTextContent("14:40");
  });

  it("saves a colour chosen for a standing club value in the transposed table", async () => {
    const { api, setCalls } = recordingApi();
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const viewTabs = screen.getByRole("group", { name: "表の切り替え" });
    fireEvent.click(within(viewTabs).getByRole("button", { name: "部活動表" }));

    // Tuesday 2026-11-17: baseball is off (休).
    const selector = '.transposed-cell[data-date="2026-11-17"][data-target="tgt-club-baseball"]';
    await waitFor(() => expect(document.querySelector(selector)).not.toBeNull());
    const cellEl = document.querySelector(selector) as HTMLElement;
    expect(cellEl).toHaveTextContent("休");
    fireEvent.click(cellEl);
    const active = document.querySelector(`${selector}.cell-active`) as HTMLElement;
    if (!active) throw new Error("the club cell did not open its editor");
    fireEvent.click(within(active).getByText("見た目"));
    fireEvent.click(within(active).getByRole("button", { name: "緑" }));
    await waitFor(() =>
      expect(
        setCalls.some(
          (c) =>
            c["textColor"] === "green" &&
            c["value"] === "off" &&
            (c["target"] as { id?: string })?.id === "tgt-club-baseball",
        ),
      ).toBe(true),
    );
    fireEvent.keyDown(active, { key: "Escape" });
    await waitFor(() =>
      expect(
        (document.querySelector(selector) as HTMLElement).querySelector(".entry-color-green"),
      ).not.toBeNull(),
    );
  });
});
