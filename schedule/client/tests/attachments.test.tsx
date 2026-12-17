import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import type { ScheduleApi } from "../src/api";
import { createDevApi } from "../src/devAdapter";

afterEach(cleanup);

// File attachments on the screens (Issue #253): the clip mark
// on a table entry that carries files, and the detail screen's
// attachment section — attach, open, remove — against the
// development adapter, whose in-memory store mirrors the
// platform's rules. The public side (a student table's range)
// never carries the count the mark is drawn from (論点4・6).

function cellFor(date: string, columnIndex: number): HTMLElement {
  const row = document.querySelector(`tr[data-date="${date}"]`);
  if (!row) throw new Error(`no row for ${date}`);
  const cell = row.querySelectorAll("td")[columnIndex];
  if (!cell) throw new Error(`no cell ${columnIndex} for ${date}`);
  return cell as HTMLElement;
}

async function renderApp(api: ScheduleApi) {
  render(<App api={api} initialAnchor="2026-11-15" />);
  await screen.findByText("開発用小学校");
  await waitFor(() => expect(document.querySelector('tr[data-date="2026-11-16"]')).not.toBeNull());
}

const pdfFile = (name: string): File =>
  new File(["%PDF-1.4\n% fixture\n"], name, { type: "application/pdf" });

describe("attachments on the screens (Issue #253)", () => {
  it("marks an entry that carries a file, on the staff table only", async () => {
    const api = createDevApi();
    await api.uploadAttachment?.({
      subjectKind: "event",
      subjectId: "ev-2026-11-12-0",
      file: pdfFile("マラソン大会のお知らせ.pdf"),
    });

    // The range the student table reads carries no count, so
    // the mark cannot appear there (論点4).
    const studentRange = await api.getRange({
      from: "2026-11-01",
      to: "2026-11-30",
      viewId: "view-month-student",
    });
    const studentDay = studentRange.days.find((d) => d.date === "2026-11-12");
    const studentEvent = studentDay?.events.find((e) => e["id"] === "ev-2026-11-12-0");
    expect(studentEvent).toBeDefined();
    expect(studentEvent?.["attachmentCount"]).toBeUndefined();

    await renderApp(api);
    const cell = cellFor("2026-11-12", 0);
    expect(within(cell).getByText("マラソン大会")).toBeInTheDocument();
    expect(within(cell).getByLabelText("添付ファイルがあります")).toBeInTheDocument();
  });

  it("attaches, lists and removes files on an event's detail screen", async () => {
    const api = createDevApi();
    await renderApp(api);

    fireEvent.click(within(cellFor("2026-11-12", 0)).getByRole("button", { name: /マラソン大会/ }));
    const dialog = await screen.findByRole("dialog", { name: "行事の詳細" });
    expect(within(dialog).getByText("添付ファイル")).toBeInTheDocument();
    expect(within(dialog).getByText("添付ファイルはありません")).toBeInTheDocument();

    // Attach one through the section's file input.
    const input = dialog.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [pdfFile("マラソン大会のお知らせ.pdf")] } });
    const link = await within(dialog).findByRole("link", {
      name: "マラソン大会のお知らせ.pdf",
    });
    expect(link).toHaveAttribute("target", "_blank");

    // The table behind the dialog gains the mark.
    await waitFor(() =>
      expect(
        within(cellFor("2026-11-12", 0)).getByLabelText("添付ファイルがあります"),
      ).toBeInTheDocument(),
    );

    // Remove it again.
    fireEvent.click(within(dialog).getByRole("button", { name: "外す" }));
    await waitFor(() =>
      expect(within(dialog).getByText("添付ファイルはありません")).toBeInTheDocument(),
    );
  });

  it("attaches a file to a business trip from its detail screen", async () => {
    const api = createDevApi();
    await api.uploadAttachment?.({
      subjectKind: "absence",
      subjectId: "abs-2",
      file: pdfFile("県教研大会の要項.pdf"),
    });
    await renderApp(api);

    // The trip's line in 職員動静 carries the mark.
    const cell = cellFor("2026-11-20", 7);
    expect(within(cell).getByLabelText("添付ファイルがあります")).toBeInTheDocument();

    fireEvent.click(within(cell).getByRole("button", { name: /県教研大会/ }));
    const dialog = await screen.findByRole("dialog", { name: "出張の詳細" });
    expect(
      within(dialog).getByRole("link", { name: "県教研大会の要項.pdf" }),
    ).toBeInTheDocument();
  });
});
