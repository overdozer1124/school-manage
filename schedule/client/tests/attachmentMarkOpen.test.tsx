import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { createScheduleApi, type ScheduleApi } from "../src/api";
import { AttachmentMark, AttachmentUrlProvider, attachmentMarkRecord } from "../src/AttachmentMark";
import { CalendarGrid } from "../src/CalendarGrid";
import { createDevApi } from "../src/devAdapter";
import { TransposedTable } from "../src/TransposedTable";
import type { AttachmentMarkItem, RangeData } from "../src/types";
import { WeekTimeline } from "../src/WeekTimeline";

// Pressing a mark opens what it speaks of (Issue #362): a link
// in a new tab, a file as a download, a list when there are
// several — and never the entry's detail behind it.

const FILE = "添付ファイルがあります";
const LINK = "リンクがあります";
const contentUrl: NonNullable<ScheduleApi["attachmentContentUrl"]> = (id, options) =>
  `/content/${id}${options?.download ? "?download=1" : ""}`;

const link = (n: number, name = `資料${n}`): AttachmentMarkItem => ({
  id: `l${n}`,
  kind: "link",
  name,
  url: `https://example.jp/${n}`,
});
const file = (n: number): AttachmentMarkItem => ({
  id: `f${n}`,
  kind: "file",
  name: `要項${n}.pdf`,
});
const recordOf = (...items: AttachmentMarkItem[]): Record<string, unknown> => ({
  attachmentCount: items.filter((i) => i.kind === "file").length,
  linkCount: items.filter((i) => i.kind === "link").length,
  attachmentItems: items,
});

/** Every anchor followed, as the browser would have been told. */
let followed: Record<string, string | null>[] = [];
const onAnchor = (e: MouseEvent) => {
  const anchor = (e.target as Element).closest("a");
  if (!anchor) return;
  e.preventDefault();
  followed.push({
    href: anchor.getAttribute("href"),
    target: anchor.getAttribute("target"),
    rel: anchor.getAttribute("rel"),
    download: anchor.getAttribute("download"),
  });
};
beforeEach(() => {
  followed = [];
  window.addEventListener("click", onAnchor, true);
});
afterEach(() => {
  cleanup();
  window.removeEventListener("click", onAnchor, true);
});

const opened = (n: number) => ({
  href: `https://example.jp/${n}`,
  target: "_blank",
  rel: "noopener noreferrer",
  download: null,
});
const downloaded = (n: number) => ({
  href: `/content/f${n}?download=1`,
  target: null,
  rel: null,
  download: `要項${n}.pdf`,
});

/** The marks inside an entry's button inside a pressable cell,
 *  as the tables draw them. */
function renderMarks(record: Record<string, unknown>) {
  const outer = { press: vi.fn(), grab: vi.fn(), key: vi.fn() };
  render(
    <AttachmentUrlProvider contentUrl={contentUrl}>
      <div onClick={outer.press} onPointerDown={outer.grab} onKeyDown={outer.key}>
        <button type="button">
          遠足
          <AttachmentMark record={record} />
        </button>
      </div>
    </AttachmentUrlProvider>,
  );
  return outer;
}

describe("a press on a mark (Issue #362)", () => {
  it("opens the one link in a new tab and downloads the one file, with no list", () => {
    const outer = renderMarks(recordOf(file(1), link(1)));
    const mark = screen.getByLabelText(LINK);
    expect(mark).toHaveTextContent("🔗");
    expect(mark).toHaveAttribute("title", "押すと新しいタブで開きます：資料1");
    fireEvent.pointerDown(mark);
    fireEvent.click(mark);
    fireEvent.click(screen.getByLabelText(FILE));
    expect(followed).toEqual([opened(1), downloaded(1)]);
    expect(screen.queryByRole("dialog")).toBeNull();
    // Neither the entry, its drag nor the cell heard any of it.
    expect(outer.press).not.toHaveBeenCalled();
    expect(outer.grab).not.toHaveBeenCalled();
    // The text beside the marks is the entry's, as ever.
    fireEvent.click(screen.getByText("遠足"));
    expect(outer.press).toHaveBeenCalledTimes(1);
    // Nothing of the anchors is left behind.
    expect(document.querySelector("a")).toBeNull();
  });

  it("answers Enter and Space without pressing the entry's button", () => {
    const outer = renderMarks(recordOf(link(1)));
    for (const key of ["Enter", " "]) {
      // Not prevented, the button around would take it too.
      expect(fireEvent.keyDown(screen.getByLabelText(LINK), { key })).toBe(false);
    }
    expect(followed).toEqual([opened(1), opened(1)]);
    expect(outer.key).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByLabelText(LINK), { key: "Tab" });
    expect(outer.key).toHaveBeenCalledTimes(1);
  });

  it("offers a list of several, by kind, and closes once one is chosen", async () => {
    const outer = renderMarks(recordOf(file(1), link(1), file(2), link(2, "")));
    const mark = screen.getByLabelText(LINK);
    fireEvent.click(mark);
    expect(followed).toEqual([]);
    expect(mark).toHaveAttribute("aria-expanded", "true");
    const list = screen.getByRole("dialog", { name: "リンクの一覧" });
    // Floated over the page, never inside the row.
    expect(list.parentElement).toBe(document.body);
    const rows = within(list).getAllByRole("link");
    expect(rows.map((r) => r.textContent)).toEqual(["資料1", "https://example.jp/2"]);
    expect(rows[0]).toHaveFocus();
    fireEvent.keyDown(rows[0]!, { key: "Tab" });
    expect(rows[1]).toHaveFocus();
    fireEvent.click(rows[1]!);
    expect(followed).toEqual([opened(2)]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mark).toHaveFocus();

    fireEvent.click(screen.getByLabelText(FILE));
    const files = screen.getByRole("dialog", { name: "添付ファイルの一覧" });
    fireEvent.click(within(files).getByRole("link", { name: "要項2.pdf" }));
    expect(followed.at(-1)).toEqual(downloaded(2));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(outer.press).not.toHaveBeenCalled();
    expect(outer.key).not.toHaveBeenCalled();
  });

  it("closes the list on Esc, a press outside, a second press and a scroll", () => {
    renderMarks(recordOf(link(1), link(2)));
    const mark = screen.getByLabelText(LINK);
    const open = () => {
      fireEvent.pointerDown(mark);
      fireEvent.click(mark);
      return screen.queryByRole("dialog");
    };
    const behind = vi.fn();
    document.addEventListener("keydown", behind);
    expect(open()).not.toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    // A dialog behind the list does not hear the Esc.
    expect(behind).not.toHaveBeenCalled();
    document.removeEventListener("keydown", behind);
    expect(mark).toHaveFocus();

    expect(open()).not.toBeNull();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();

    expect(open()).not.toBeNull();
    expect(open()).toBeNull();

    expect(open()).not.toBeNull();
    fireEvent.scroll(window);
    expect(screen.queryByRole("dialog")).not.toBeNull();
    vi.spyOn(mark, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 40, 10, 10));
    fireEvent.scroll(window);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("flips the list above a mark at the window's foot and keeps it inside", () => {
    renderMarks(recordOf(link(1), link(2)));
    const mark = screen.getByLabelText(LINK);
    const { innerWidth, innerHeight } = window;
    vi.spyOn(mark, "getBoundingClientRect").mockReturnValue(
      new DOMRect(innerWidth - 12, innerHeight - 20, 12, 12),
    );
    fireEvent.click(mark);
    const list = screen.getByRole("dialog");
    expect(list).toHaveClass("up");
    expect(list.style.top).toBe(`${innerHeight - 24}px`);
    expect(parseFloat(list.style.left) + parseFloat(list.style.width)).toBe(innerWidth - 8);
  });

  it("gathers every member's on a gathered line, and only tells where there is nothing to open", () => {
    const member = (item: AttachmentMarkItem) => recordOf(item);
    renderMarks(attachmentMarkRecord({}, [member(link(1)), {}, member(link(2))]));
    fireEvent.click(screen.getByLabelText(LINK));
    expect(within(screen.getByRole("dialog")).getAllByRole("link")).toHaveLength(2);
    cleanup();
    renderMarks({ linkCount: 1, attachmentCount: 1 });
    expect(screen.getAllByRole("img")).toHaveLength(2);
  });

  it("asks the platform's own content route for a download", () => {
    const api = createScheduleApi();
    const plain = api.attachmentContentUrl!("a b");
    expect(plain).toMatch(/\/calendar\/attachments\/a%20b\/content$/);
    expect(api.attachmentContentUrl!("a b", { download: true })).toBe(`${plain}?download=1`);
  });
});

describe("the marks on each layout (Issue #362)", () => {
  const MARATHON = { subjectKind: "event" as const, subjectId: "ev-2026-11-12-0" };

  for (const role of ["Editor", "Viewer"] as const) {
    it(`opens and downloads from the staff table as ${role}, the detail staying shut`, async () => {
      const api = createDevApi({ role });
      await api.addAttachmentLink!({ ...MARATHON, url: "https://example.jp/1", name: "コース図" });
      await api.uploadAttachment!({
        ...MARATHON,
        file: new File(["%PDF-1.4\n"], "要項1.pdf", { type: "application/pdf" }),
      });
      render(<App api={api} initialAnchor="2026-11-15" />);
      const cell = await waitFor(() => {
        const found = document.querySelector<HTMLElement>('tr[data-date="2026-11-12"] td');
        expect(found).not.toBeNull();
        return found!;
      });
      fireEvent.click(within(cell).getByLabelText(LINK));
      fireEvent.click(within(cell).getByLabelText(FILE));
      expect(followed).toHaveLength(2);
      expect(followed[0]).toEqual(opened(1));
      expect(followed[1]).toMatchObject({ download: "要項1.pdf", target: null });
      expect(followed[1]?.href).toBeTruthy();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(within(cell).queryByRole("textbox")).toBeNull();
    }, 20000);
  }

  it("puts nothing to open on a student table's range", async () => {
    const api = createDevApi();
    await api.addAttachmentLink!({ ...MARATHON, url: "https://example.jp/secret", name: "" });
    const range = await api.getRange({
      from: "2026-11-01",
      to: "2026-11-30",
      viewId: "view-month-student",
    });
    expect(JSON.stringify(range)).not.toMatch(/attachmentItems|example\.jp\/secret/);
  });

  async function marked(viewId: string, from: string, to: string) {
    const api = createDevApi();
    const range = structuredClone(await api.getRange({ from, to, viewId })) as RangeData;
    for (const day of range.days) {
      for (const event of day.events) Object.assign(event, recordOf(link(1)));
    }
    const editor = { api, onSaved: () => {}, onUnauthorizedError: () => {} };
    return { bootstrap: await api.getBootstrap(), range, editor };
  }
  const pressAll = () => {
    const marks = screen.getAllByLabelText(LINK);
    for (const mark of marks) fireEvent.click(mark);
    expect(followed).toEqual(marks.map(() => opened(1)));
    expect(screen.queryByRole("dialog")).toBeNull();
  };

  it("opens from the calendar, bars and day cells alike", async () => {
    const props = await marked("view-month-staff", "2026-11-01", "2026-11-30");
    render(<CalendarGrid {...props} anchor="2026-11-15" />);
    expect(document.querySelector(".grid-bar .entry-attachment-open")).not.toBeNull();
    expect(document.querySelector(".grid-entry .entry-attachment-open")).not.toBeNull();
    pressAll();
  });

  it("opens from the week timeline", async () => {
    const props = await marked("view-timeline-staff", "2026-11-09", "2026-11-15");
    render(<WeekTimeline {...props} />);
    pressAll();
  });

  it("opens from the transposed table", async () => {
    const props = await marked("view-club-staff", "2026-11-07", "2026-11-13");
    render(<TransposedTable {...props} />);
    pressAll();
  });
});
