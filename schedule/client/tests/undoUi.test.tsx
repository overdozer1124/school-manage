import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import { createDevApi } from "../src/devAdapter";

afterEach(cleanup);

// Undo / redo on the real screen (Issue #224, 論点8): the
// sidebar's buttons stand dimmed while their stacks are empty,
// name what they would walk back, and the keyboard walks the
// same history — except inside a text field, where the
// browser's own text undo wins.

const DATE = "2026-11-16";

function cell(date: string, columnIndex: number): HTMLElement {
  const row = document.querySelector(`tr[data-date="${date}"]`);
  if (!row) throw new Error(`row not found: ${date}`);
  const td = row.querySelectorAll("td")[columnIndex];
  if (!td) throw new Error(`cell not found: ${date} col ${columnIndex}`);
  return td as HTMLElement;
}

function entryList(date: string): HTMLElement {
  return cell(date, 0).querySelector(".entry-list") as HTMLElement;
}

describe("undo / redo buttons and keys (Issue #224)", () => {
  it("walks a quick entry back and forward, by button and by keyboard", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    await waitFor(() => expect(document.querySelectorAll("tbody tr")).toHaveLength(30));

    const undoButton = screen.getByRole("button", { name: "元に戻す" });
    const redoButton = screen.getByRole("button", { name: "やり直す" });
    expect(undoButton).toBeDisabled();
    expect(redoButton).toBeDisabled();

    // One quick entry on the events cell.
    const eventsCell = cell(DATE, 0);
    eventsCell.focus();
    fireEvent.keyDown(eventsCell, { key: "遠" });
    const input = within(eventsCell).getByLabelText(/行事の入力/);
    fireEvent.change(input, { target: { value: "遠足" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(within(entryList(DATE)).getByText("遠足")).toBeInTheDocument());

    // The button names what it would walk back.
    await waitFor(() => expect(undoButton).toBeEnabled());
    expect(undoButton).toHaveAttribute("title", "元に戻す：『遠足』の追加");

    // While the quick-entry popover — a dialog — stands
    // open, the history keys belong to the dialog: Ctrl+Z
    // does not walk the table's history behind it.
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(within(entryList(DATE)).getByText("遠足")).toBeInTheDocument();
    expect(undoButton).toBeEnabled();

    // The button walks it back, with the notice beside the table.
    fireEvent.click(undoButton);
    await waitFor(() =>
      expect(within(entryList(DATE)).queryByText("遠足")).not.toBeInTheDocument(),
    );
    expect(await screen.findByText("『遠足』の追加を元に戻しました")).toBeInTheDocument();
    await waitFor(() => expect(redoButton).toBeEnabled());
    expect(redoButton).toHaveAttribute("title", "やり直す：『遠足』の追加");

    // Esc closes the popover; the keys are the table's again.
    const dialog = document.querySelector('[role="dialog"]');
    if (dialog) fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());

    // Ctrl+Shift+Z walks it forward again.
    fireEvent.keyDown(document.body, { key: "Z", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(within(entryList(DATE)).getByText("遠足")).toBeInTheDocument());
    expect(await screen.findByText("『遠足』の追加をやり直しました")).toBeInTheDocument();

    // Inside a text field, Ctrl+Z is the field's own and the
    // table's history does not move.
    const eventsCellAgain = cell(DATE, 0);
    eventsCellAgain.focus();
    fireEvent.keyDown(eventsCellAgain, { key: "遠" });
    const cellInput = within(eventsCellAgain).getByLabelText(/行事の入力/);
    fireEvent.keyDown(cellInput, { key: "z", ctrlKey: true });
    expect(within(entryList(DATE)).getByText("遠足")).toBeInTheDocument();
    expect(undoButton).toBeEnabled();
    fireEvent.keyDown(cellInput, { key: "Escape" });

    // On the table, Ctrl+Z walks it back once more.
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    await waitFor(() =>
      expect(within(entryList(DATE)).queryByText("遠足")).not.toBeInTheDocument(),
    );
  });

  it("stands in the folded rail too, named and working (Issue #227)", async () => {
    // The device remembers the folded rail (Issue #227): the
    // undo buttons fold with the rest of the foot, as icon
    // buttons whose names say what they would walk back.
    window.localStorage.setItem("schedule.sidebarRail", "rail");
    try {
      render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
      // Folded, the school's name is the head mark's label,
      // not a text on the screen.
      await waitFor(() => expect(document.querySelectorAll("tbody tr")).toHaveLength(30));
      expect(document.querySelector(".app-sidebar.is-rail")).not.toBeNull();
      expect(screen.getByLabelText("開発用小学校")).toBeInTheDocument();

      const undoButton = screen.getByRole("button", { name: "元に戻す" });
      expect(undoButton).toBeDisabled();

      const eventsCell = cell(DATE, 0);
      eventsCell.focus();
      fireEvent.keyDown(eventsCell, { key: "遠" });
      const input = within(eventsCell).getByLabelText(/行事の入力/);
      fireEvent.change(input, { target: { value: "遠足" } });
      fireEvent.keyDown(input, { key: "Enter" });
      await waitFor(() => expect(within(entryList(DATE)).getByText("遠足")).toBeInTheDocument());

      const railUndo = await screen.findByRole("button", { name: "元に戻す：『遠足』の追加" });
      expect(railUndo).toBeEnabled();
      fireEvent.click(railUndo);
      await waitFor(() =>
        expect(within(entryList(DATE)).queryByText("遠足")).not.toBeInTheDocument(),
      );
      expect(await screen.findByRole("button", { name: "やり直す：『遠足』の追加" })).toBeEnabled();
    } finally {
      window.localStorage.removeItem("schedule.sidebarRail");
    }
  });
});
