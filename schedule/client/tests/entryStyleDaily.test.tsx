import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import type { ScheduleApi } from "../src/api";
import { createDevApi } from "../src/devAdapter";

afterEach(cleanup);

// Issue #250 review: a daily value's style draft is spent once
// the style has been saved. The draft used to stand for the
// rest of the cell's life, so after an undo took the colour
// back off, the next text-only save quietly put the colour on
// again — and would have overwritten a newer colour someone
// else saved meanwhile in the same way. This walks the
// review's own reproduction on the development school: colour
// a standing dismissal time, change the time, undo both saves,
// then change the time again and look at what is saved and
// what is shown.

const DATE = "2026-11-16"; // a Monday: dismissal 14:30 for grades 1–3

function cell(date: string, columnIndex: number): HTMLElement {
  const row = document.querySelector(`tr[data-date="${date}"]`);
  if (!row) throw new Error(`row not found: ${date}`);
  const td = row.querySelectorAll("td")[columnIndex];
  if (!td) throw new Error(`cell not found: ${date} col ${columnIndex}`);
  return td as HTMLElement;
}

function dismissalCell(date: string): HTMLElement {
  const headers = [...document.querySelectorAll("thead th")];
  const headerIndex = headers.findIndex((th) => th.textContent?.includes("下校時刻"));
  if (headerIndex < 1) throw new Error("the dismissal column was not found");
  return cell(date, headerIndex - 1);
}

function gradeRow(cellEl: HTMLElement, label: string): HTMLElement {
  const input = within(cellEl).getByLabelText(label);
  const row = input.closest(".daily-editor-row");
  if (!row) throw new Error(`editor row not found: ${label}`);
  return row as HTMLElement;
}

describe("a daily value's text style after its save (Issue #250 review)", () => {
  it("does not come back over an undo when only the text is saved next", async () => {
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
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    await waitFor(() => expect(document.querySelectorAll("tbody tr")).toHaveLength(30));

    // Colour the standing 14:30 for grade 1 red: the style is
    // saved at once, carrying the colour.
    fireEvent.click(dismissalCell(DATE));
    const firstRow = gradeRow(dismissalCell(DATE), "下校時刻（1年）");
    fireEvent.click(within(firstRow).getByText("見た目"));
    fireEvent.click(within(firstRow).getByRole("button", { name: "赤" }));
    await waitFor(() =>
      expect(
        setCalls.some(
          (c) => c["textColor"] === "red" && (c["target"] as { id?: string })?.id === "grade-1",
        ),
      ).toBe(true),
    );

    // Change the time in the same sitting. The colour already
    // stands on the row, so this save is about the text alone
    // and carries no style of its own.
    const callsBeforeTime = setCalls.length;
    const timeInput = within(dismissalCell(DATE)).getByLabelText("下校時刻（1年）");
    fireEvent.change(timeInput, { target: { value: "15:10" } });
    fireEvent.keyDown(timeInput, { key: "Enter" });
    await waitFor(() => expect(setCalls.length).toBeGreaterThan(callsBeforeTime));
    const timeSave = setCalls[setCalls.length - 1] as Record<string, unknown>;
    expect(timeSave["value"]).toBe("15:10");
    expect(timeSave).not.toHaveProperty("textColor");

    // Undo both saves: the time returns to 14:30 and the colour
    // comes off.
    fireEvent.keyDown(timeInput, { key: "Escape" });
    const undoButton = screen.getByRole("button", { name: "元に戻す" });
    fireEvent.click(undoButton);
    await waitFor(() => expect(dismissalCell(DATE)).toHaveTextContent("14:30"));
    fireEvent.click(screen.getByRole("button", { name: "元に戻す" }));
    await waitFor(() => expect(dismissalCell(DATE).querySelector(".entry-color-red")).toBeNull());
    expect(dismissalCell(DATE)).toHaveTextContent("14:30");

    // Open the cell again: no colour is chosen any more.
    fireEvent.click(dismissalCell(DATE));
    const reopenedRow = gradeRow(dismissalCell(DATE), "下校時刻（1年）");
    expect(within(reopenedRow).getByRole("button", { name: "赤" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(within(reopenedRow).getByRole("button", { name: "色なし" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Save a new time, text only: the colour stays off, in the
    // call that goes out and in what the table shows.
    const callsBeforeRetype = setCalls.length;
    const retyped = within(dismissalCell(DATE)).getByLabelText("下校時刻（1年）");
    fireEvent.change(retyped, { target: { value: "15:20" } });
    fireEvent.keyDown(retyped, { key: "Enter" });
    await waitFor(() => expect(setCalls.length).toBeGreaterThan(callsBeforeRetype));
    const retypeSave = setCalls[setCalls.length - 1] as Record<string, unknown>;
    expect(retypeSave["value"]).toBe("15:20");
    expect(retypeSave).not.toHaveProperty("textColor");
    fireEvent.keyDown(retyped, { key: "Escape" });
    await waitFor(() => expect(dismissalCell(DATE)).toHaveTextContent("15:20"));
    expect(dismissalCell(DATE).querySelector(".entry-color-red")).toBeNull();
  });
});

it("applies the bus base to blank routes while keeping overrides and appearance separate", async () => {
  render(<App api={createDevApi()} initialAnchor={DATE} />);
  await waitFor(() => expect(cell(DATE, 3)).toHaveTextContent("14:40"));
  const bus = cell(DATE, 3);
  fireEvent.click(bus);
  expect(within(bus).getByText(/空欄の便/)).toBeInTheDocument();
  const toggles = within(bus).getAllByText("見た目");
  fireEvent.click(toggles[0]!);
  fireEvent.click(within(bus).getByRole("button", { name: "赤" }));
  fireEvent.click(within(bus).getByLabelText("太字"));
  expect(toggles[0]).toHaveClass("entry-color-red", "entry-bold");
  expect(toggles[1]).not.toHaveClass("entry-bold");
  const input = within(bus).getByLabelText("スクールバス（基本（全校一律））");
  fireEvent.change(input, { target: { value: "16:10" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() =>
    expect(within(bus).getByLabelText("スクールバス（③便）")).toHaveAttribute(
      "placeholder",
      "16:10",
    ),
  );
  fireEvent.keyDown(input, { key: "Escape" });
  await waitFor(() =>
    expect(bus.querySelector(".entry-color-red.entry-bold")).toHaveTextContent("16:10"),
  );
  expect(bus).toHaveTextContent("14:40");
  expect(bus).toHaveTextContent("15:30");
});
