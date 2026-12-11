import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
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

async function renderNovember() {
  render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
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
