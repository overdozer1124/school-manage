import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import type { ScheduleApi } from "../src/api";
import { AttachmentMark } from "../src/AttachmentMark";
import { CalendarGrid } from "../src/CalendarGrid";
import { createDevApi } from "../src/devAdapter";
import { RowsTable, UndecidedSection } from "../src/RowsTable";
import { spanMarks } from "../src/spans";
import { TransposedTable } from "../src/TransposedTable";
import type { RangeData } from "../src/types";
import { WeekTimeline } from "../src/WeekTimeline";

afterEach(cleanup);

// Links on the screens (Issue #360): the detail screen's list
// and add line, and the link mark beside the clip mark on every
// layout a staff reader sees.

const FILE = "添付ファイルがあります";
const LINK = "リンクがあります";
const MARATHON = { subjectKind: "event" as const, subjectId: "ev-2026-11-12-0" };

const cellFor = (date: string, columnIndex: number): HTMLElement =>
  document.querySelectorAll<HTMLElement>(`tr[data-date="${date}"] td`)[columnIndex] as HTMLElement;

async function openMarathon(api: ScheduleApi): Promise<HTMLElement> {
  render(<App api={api} initialAnchor="2026-11-15" />);
  await screen.findByText("開発用小学校");
  await waitFor(() => expect(document.querySelector('tr[data-date="2026-11-16"]')).not.toBeNull());
  fireEvent.click(within(cellFor("2026-11-12", 0)).getByRole("button", { name: /マラソン大会/ }));
  const dialog = await screen.findByRole("dialog", { name: "行事の詳細" });
  await within(dialog).findByText("添付ファイルはありません");
  return dialog;
}

const type = (dialog: HTMLElement, label: string, value: string) =>
  fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });

describe("links on the detail screen (Issue #360)", () => {
  it("adds links with and without a name, opens them in a new tab, and removes them", async () => {
    const dialog = await openMarathon(createDevApi());
    expect(within(dialog).getByText("リンクはありません")).toBeInTheDocument();
    const add = within(dialog).getByRole("button", { name: "リンクを追加" });
    expect(add).toBeDisabled();

    type(dialog, "リンクの URL", "https://example.jp/course");
    type(dialog, "リンクの表示名（任意）", "コース図");
    fireEvent.click(add);
    const named = await within(dialog).findByRole("link", { name: "コース図" });
    expect(named).toHaveAttribute("href", "https://example.jp/course");
    expect(named).toHaveAttribute("target", "_blank");
    expect(named).toHaveAttribute("rel", "noopener noreferrer");
    expect(within(dialog).getByLabelText("リンクの URL")).toHaveValue("");

    // Enter adds too, and a link with no name shows its URL.
    type(dialog, "リンクの URL", "http://example.jp/b");
    fireEvent.keyDown(within(dialog).getByLabelText("リンクの URL"), { key: "Enter" });
    await within(dialog).findByRole("link", { name: "http://example.jp/b" });

    // A Google address with no name reads as what it opens.
    const sheet = "https://docs.google.com/spreadsheets/d/1AbC/edit?gid=0#gid=0";
    type(dialog, "リンクの URL", sheet);
    fireEvent.click(add);
    expect(
      await within(dialog).findByRole("link", { name: "Googleスプレッドシート" }),
    ).toHaveAttribute("href", sheet);

    const cell = () => within(cellFor("2026-11-12", 0));
    await waitFor(() => expect(cell().getByLabelText(LINK)).toBeInTheDocument());
    expect(cell().queryByLabelText(FILE)).toBeNull();
    // The files' own list is untouched by the links.
    expect(within(dialog).getByText("添付ファイルはありません")).toBeInTheDocument();

    for (const left of [2, 1, 0]) {
      fireEvent.click(within(dialog).getAllByRole("button", { name: "外す" })[0] as HTMLElement);
      await waitFor(() =>
        expect(within(dialog).queryAllByRole("button", { name: "外す" })).toHaveLength(left),
      );
    }
    expect(within(dialog).getByText("リンクはありません")).toBeInTheDocument();
    await waitFor(() => expect(cell().queryByLabelText(LINK)).toBeNull());
  }, 20000);

  it("refuses a URL that is not http(s), keeping what was typed", async () => {
    const dialog = await openMarathon(createDevApi());
    for (const bad of ["javascript:alert(1)", "example.jp"]) {
      type(dialog, "リンクの URL", bad);
      fireEvent.click(within(dialog).getByRole("button", { name: "リンクを追加" }));
      await within(dialog).findByText(/http:\/\/ か https:\/\/ で始まる URL/);
      expect(within(dialog).getByLabelText("リンクの URL")).toHaveValue(bad);
      expect(within(dialog).queryAllByRole("link")).toHaveLength(0);
    }
  }, 20000);

  it("hands a provisional trip's links to the absence it becomes", async () => {
    const api = createDevApi();
    await api.addAttachmentLink!({
      subjectKind: "event",
      subjectId: "ev-provisional-title",
      url: "https://example.jp/",
      name: "部会の案内",
    });
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    await waitFor(() =>
      expect(document.querySelector('tr[data-date="2026-11-26"]')).not.toBeNull(),
    );
    fireEvent.click(
      within(cellFor("2026-11-26", 7)).getByRole("button", { name: /生徒指導担当者部会/ }),
    );
    const dialog = await screen.findByRole("dialog", { name: "出張の詳細" });
    fireEvent.change(within(dialog).getByLabelText("出張者"), { target: { value: "teacher-2" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    const range = await api.getRange({
      from: "2026-11-26",
      to: "2026-11-26",
      viewId: "view-month-staff",
    });
    const absence = range.days[0]?.absences.find((a) => a["staffId"] === "teacher-2");
    expect(absence?.["linkCount"]).toBe(1);
    const links = await api.listAttachments!({
      subjectKind: "absence",
      subjectId: String(absence?.["id"]),
    });
    expect(links.map((l) => [l.kind, l.fileName])).toEqual([["link", "部会の案内"]]);
  }, 20000);

  it("never puts a link count on a student table's range", async () => {
    const api = createDevApi();
    await api.addAttachmentLink!({ ...MARATHON, url: "https://example.jp/", name: "" });
    const eventOf = async (viewId: string) =>
      (await api.getRange({ from: "2026-11-01", to: "2026-11-30", viewId })).days
        .find((d) => d.date === "2026-11-12")
        ?.events.find((e) => e["id"] === MARATHON.subjectId);
    expect((await eventOf("view-month-staff"))?.["linkCount"]).toBe(1);
    const student = await eventOf("view-month-student");
    expect(student).toBeDefined();
    expect(student).not.toHaveProperty("linkCount");
  });
});

describe("the link and clip marks on each layout (Issue #360)", () => {
  it("draws each mark by its own count", () => {
    const { rerender } = render(<AttachmentMark record={{}} />);
    const shown = () => screen.queryAllByRole("img").map((el) => el.getAttribute("aria-label"));
    expect(shown()).toEqual([]);
    rerender(<AttachmentMark record={{ linkCount: 2 }} />);
    expect(shown()).toEqual([LINK]);
    rerender(<AttachmentMark record={{ attachmentCount: 1 }} />);
    expect(shown()).toEqual([FILE]);
    rerender(<AttachmentMark record={{ attachmentCount: 1, linkCount: 1 }} />);
    expect(shown()).toEqual([FILE, LINK]);
    expect(screen.getAllByRole("img").map((el) => el.textContent)).toEqual(["📄", "🔗"]);
    rerender(<AttachmentMark record={{ attachmentCount: 0, linkCount: 0 }} />);
    expect(shown()).toEqual([]);
  });

  it("reserves a frame's room for each mark", async () => {
    const bootstrap = await createDevApi().getBootstrap();
    const chars = (record: Record<string, unknown>) => spanMarks(bootstrap, record, [record]).chars;
    expect(chars({})).toBe(0);
    expect(chars({ linkCount: 1 })).toBe(2);
    expect(chars({ attachmentCount: 3, linkCount: 1 })).toBe(4);
  });

  /** The range with one gathered trip on 11/20 whose second
   *  member alone carries the file and the link. */
  async function gathered(viewId: string, from: string, to: string) {
    const api = createDevApi();
    const range = structuredClone(await api.getRange({ from, to, viewId })) as RangeData;
    const day = range.days.find((d) => d.date === "2026-11-20")!;
    const trip = day.absences.find((a) => a["id"] === "abs-2")!;
    day.events = [];
    day.absences = [
      trip,
      { ...trip, id: "abs-x", staffId: "teacher-2", attachmentCount: 1, linkCount: 1 },
    ];
    return { bootstrap: await api.getBootstrap(), range };
  }

  it("marks a gathered line on the calendar when any member carries one", async () => {
    const props = await gathered("view-month-staff", "2026-11-01", "2026-11-30");
    render(<CalendarGrid {...props} anchor="2026-11-15" />);
    expect(screen.getAllByLabelText(LINK)).toHaveLength(1);
    expect(screen.getAllByLabelText(FILE)).toHaveLength(1);
  });

  it("marks the member who carries one in a gathered line's list", async () => {
    const props = await gathered("view-month-staff", "2026-11-20", "2026-11-20");
    const editor = { api: createDevApi(), onSaved: () => {}, onUnauthorizedError: () => {} };
    render(<RowsTable {...props} editor={editor} />);
    const line = screen.getByLabelText(LINK).closest("button")!;
    fireEvent.click(line);
    const list = screen.getByRole("dialog", { name: "参加者一覧" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getAllByLabelText(LINK)).toHaveLength(1);
    expect(within(list).getAllByLabelText(FILE)).toHaveLength(1);
  });

  it("marks a gathered line on the week timeline when any member carries one", async () => {
    const props = await gathered("view-timeline-staff", "2026-11-16", "2026-11-22");
    render(<WeekTimeline {...props} />);
    expect(screen.getAllByLabelText(LINK)).toHaveLength(1);
    expect(screen.getAllByLabelText(FILE)).toHaveLength(1);
  });

  it("marks a spanning event's label on the transposed table", async () => {
    const api = createDevApi();
    const bootstrap = { ...(await api.getBootstrap()), spanStyle: "arrow" as const };
    const range = structuredClone(
      await api.getRange({ from: "2026-11-07", to: "2026-11-09", viewId: "view-club-staff" }),
    );
    for (const day of range.days) {
      for (const event of day.events) {
        if (String(event["title"]).includes("合宿")) {
          Object.assign(event, { attachmentCount: 1, linkCount: 1 });
        }
      }
    }
    render(<TransposedTable bootstrap={bootstrap} range={range} />);
    const label = document.querySelector<HTMLElement>(".transposed-event.span-label")!;
    expect(label).toHaveTextContent("合宿");
    expect(within(label).getByLabelText(LINK)).toBeInTheDocument();
    expect(within(label).getByLabelText(FILE)).toBeInTheDocument();
  });

  it("marks an undecided event under the month's table", () => {
    render(<UndecidedSection events={[{ id: "u", title: "作品展", linkCount: 1 }]} />);
    expect(screen.getByLabelText(LINK)).toBeInTheDocument();
    expect(screen.queryByLabelText(FILE)).toBeNull();
  });
});
