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

    // The button walks it back, with the notice beside the table.
    fireEvent.click(undoButton);
    await waitFor(() =>
      expect(within(entryList(DATE)).queryByText("遠足")).not.toBeInTheDocument(),
    );
    expect(await screen.findByText("『遠足』の追加を元に戻しました")).toBeInTheDocument();
    await waitFor(() => expect(redoButton).toBeEnabled());
    expect(redoButton).toHaveAttribute("title", "やり直す：『遠足』の追加");

    // Ctrl+Shift+Z walks it forward again.
    fireEvent.keyDown(document.body, { key: "Z", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(within(entryList(DATE)).getByText("遠足")).toBeInTheDocument());
    expect(await screen.findByText("『遠足』の追加をやり直しました")).toBeInTheDocument();

    // Inside a text field, Ctrl+Z is the field's own and the
    // table's history does not move.
    const cellInput = within(cell(DATE, 0)).getByLabelText(/行事の入力/);
    fireEvent.keyDown(cellInput, { key: "z", ctrlKey: true });
    expect(within(entryList(DATE)).getByText("遠足")).toBeInTheDocument();
    expect(undoButton).toBeEnabled();

    // On the table, Ctrl+Z walks it back once more.
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    await waitFor(() =>
      expect(within(entryList(DATE)).queryByText("遠足")).not.toBeInTheDocument(),
    );
  });
});
