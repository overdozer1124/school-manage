import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { ApiError, type RelaySaveResult, type ScheduleApi } from "../src/api";
import { CalendarGrid } from "../src/CalendarGrid";
import type { CellEditorContext } from "../src/cells";
import { createDevApi } from "../src/devAdapter";
import { MoveConfirmDialog, useEventDrag, type EventDragContext } from "../src/drag";
import { dayDiff, movedEventRecord, rangeFor } from "../src/lib";
import type { BootstrapData, RangeData } from "../src/types";

afterEach(cleanup);

// Drag & drop moving tests (Issue #50; DESIGN schedule
// 6.2-4.1): an event grabbed in one day's cell and dropped on
// another day moves through the updateEvent relay with only
// its dates changed; a multi-day event moves as a whole span;
// a conflict (the platform's 409) puts the display back to the
// latest content with a notice; absences are not grabbed. The
// API is the development adapter with an updateEvent spy (and,
// for the conflict, a 409 armed) over it. jsdom has no layout,
// so the drag's hit-testing (document.elementFromPoint) is
// stood in by the intended target element for each gesture.

type UpdateCall = {
  id: string;
  revision: number;
  event: Record<string, unknown>;
};

function eventRecord(partial: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: "ev-drag",
    kind: "event",
    kindLabel: null,
    title: "ドラッグ会議",
    datePrecision: "day",
    startsOn: "2026-11-16",
    endsOn: "2026-11-16",
    time: { kind: "clock", startsAt: "13:00", endsAt: "14:00" },
    locationId: null,
    locationText: null,
    description: null,
    certainty: "confirmed",
    visibility: "staff_only",
    targets: [],
    impacts: [],
    assignees: [{ kind: "staff", staffId: "teacher-1", role: "担当者" }],
    ...partial,
  };
}

function spiedApi(base: ScheduleApi, calls: UpdateCall[]): ScheduleApi {
  return {
    ...base,
    updateEvent: async (input) => {
      calls.push(input);
      return base.updateEvent(input);
    },
  };
}

function rowOf(date: string): HTMLElement {
  const row = document.querySelector(`tbody tr[data-date="${date}"]`);
  if (!row) throw new Error(`no row for ${date}`);
  return row as HTMLElement;
}

function dropCellOf(date: string): HTMLElement {
  const cell = rowOf(date).querySelector("td[data-drop-date]");
  if (!cell) throw new Error(`no drop cell for ${date}`);
  return cell as HTMLElement;
}

/** The entry-open button of one entry line, by its text. */
function entryButton(scope: HTMLElement, text: string): HTMLElement {
  const found = [...scope.querySelectorAll("button.entry-open")].find((b) =>
    (b.textContent ?? "").includes(text),
  );
  if (!found) throw new Error(`no entry button for ${text}`);
  return found as HTMLElement;
}

/** One full drag gesture: press on the entry, travel (past the
 *  threshold, with the hit-test pointed at the target), let go. */
function dragEntry(from: HTMLElement, target: Element) {
  document.elementFromPoint = () => target;
  fireEvent.pointerDown(from, { clientX: 10, clientY: 10, button: 0, pointerType: "mouse" });
  fireEvent.pointerMove(window, { clientX: 90, clientY: 60 });
  fireEvent.pointerUp(window);
}

/** The confirmation's ［移す］ (Issue #222, decision 2): the
 *  drop alone saves nothing — this is what runs the save. */
function confirmPendingMove() {
  fireEvent.click(screen.getByRole("button", { name: "移す" }));
}

/** The confirmation's ［やめる］: the move is dropped unsaved. */
function cancelPendingMove() {
  fireEvent.click(screen.getByRole("button", { name: "やめる" }));
}

describe("lib: the moved record", () => {
  it("shifts only the dates, the whole span together", () => {
    const event = {
      id: "e1",
      title: "合宿",
      startsOn: "2026-11-17",
      endsOn: "2026-11-19",
      time: { kind: "clock", startsAt: "09:00", endsAt: "10:00" },
      assignees: [{ kind: "staff", staffId: "s1", role: "担当者" }],
      revision: 3,
    };
    // Grabbed by its middle day, dropped two days later: the
    // grabbed day lands on the drop day, the span follows.
    const moved = movedEventRecord(event, "2026-11-18", "2026-11-20");
    expect(moved).toEqual({ ...event, startsOn: "2026-11-19", endsOn: "2026-11-21" });
    expect(moved).not.toBe(event);
    expect(event.startsOn).toBe("2026-11-17");
  });

  it("moves backwards, and counts whole days across a month edge", () => {
    expect(
      movedEventRecord(
        { startsOn: "2026-11-16", endsOn: "2026-11-16" },
        "2026-11-16",
        "2026-11-13",
      )?.["startsOn"],
    ).toBe("2026-11-13");
    expect(dayDiff("2026-11-16", "2026-11-18")).toBe(2);
    expect(dayDiff("2026-11-18", "2026-11-16")).toBe(-2);
    expect(dayDiff("2026-11-30", "2026-12-02")).toBe(2);
  });

  it("is null for a same-day drop or a record with no usable span", () => {
    expect(
      movedEventRecord(
        { startsOn: "2026-11-16", endsOn: "2026-11-16" },
        "2026-11-16",
        "2026-11-16",
      ),
    ).toBeNull();
    expect(movedEventRecord({ title: "x" }, "2026-11-16", "2026-11-17")).toBeNull();
    expect(
      movedEventRecord(
        { startsOn: "2026-11-19", endsOn: "2026-11-17" },
        "2026-11-17",
        "2026-11-18",
      ),
    ).toBeNull();
  });
});

describe("drag & drop moving in the rows tables (L1 / L2)", () => {
  it("moves an event to another day, changing only its dates", async () => {
    const base = createDevApi();
    await base.createEvent({ event: eventRecord() });
    const calls: UpdateCall[] = [];
    render(<App api={spiedApi(base, calls)} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const button = await waitFor(() => entryButton(rowOf("2026-11-16"), "ドラッグ会議"));
    dragEntry(button, dropCellOf("2026-11-18"));
    // The drop asks first (Issue #222, decision 2): the
    // confirmation names the event and the two days, and
    // nothing is saved while it stands.
    expect(
      screen.getByText(
        "『ドラッグ会議』を 11月16日（月）から11月18日（水）へ移します。よろしいですか？",
      ),
    ).toBeInTheDocument();
    expect(calls).toHaveLength(0);
    confirmPendingMove();
    await waitFor(() => expect(calls).toHaveLength(1));
    const call = calls[0] as UpdateCall;
    expect(call.id).toBe("ev-drag");
    expect(call.revision).toBe(1);
    // Only the dates changed: time, assignees and title ride
    // along untouched.
    expect(call.event["startsOn"]).toBe("2026-11-18");
    expect(call.event["endsOn"]).toBe("2026-11-18");
    expect(call.event["title"]).toBe("ドラッグ会議");
    expect(call.event["time"]).toEqual({ kind: "clock", startsAt: "13:00", endsAt: "14:00" });
    expect(call.event["assignees"]).toEqual([
      { kind: "staff", staffId: "teacher-1", role: "担当者" },
    ]);
    // The table re-reads: the entry stands on the new day only.
    await waitFor(() => {
      expect(within(rowOf("2026-11-18")).queryByText(/ドラッグ会議/)).not.toBeNull();
    });
    expect(within(rowOf("2026-11-16")).queryByText(/ドラッグ会議/)).toBeNull();
    // The landed move leaves its notice — what moved, from
    // where, to where (Issue #222, decision 3) — and the
    // notice's close button dismisses it where it stands.
    expect(
      screen.getByText("『ドラッグ会議』を 11月16日 → 11月18日 に移しました"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "お知らせを閉じる" }));
    await waitFor(() => expect(screen.queryByText(/に移しました/)).not.toBeInTheDocument());
  });

  it("moves a multi-day event as a whole span, from the grabbed day", async () => {
    const base = createDevApi();
    await base.createEvent({
      event: eventRecord({
        id: "ev-drag-span",
        title: "ドラッグ研修",
        datePrecision: "range",
        startsOn: "2026-11-17",
        endsOn: "2026-11-19",
        time: null,
        assignees: [],
      }),
    });
    const calls: UpdateCall[] = [];
    render(<App api={spiedApi(base, calls)} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    // The span stands in every day it covers; grab the middle
    // day's line and drop it on the 20th.
    const button = await waitFor(() => entryButton(rowOf("2026-11-18"), "ドラッグ研修"));
    dragEntry(button, dropCellOf("2026-11-20"));
    // A span's confirmation names both ends of both spans.
    expect(
      screen.getByText(
        "『ドラッグ研修』を 11月17日（火）〜11月19日（木）から11月19日（木）〜11月21日（土）へ移します。よろしいですか？",
      ),
    ).toBeInTheDocument();
    expect(calls).toHaveLength(0);
    confirmPendingMove();
    await waitFor(() => expect(calls).toHaveLength(1));
    const call = calls[0] as UpdateCall;
    expect(call.event["startsOn"]).toBe("2026-11-19");
    expect(call.event["endsOn"]).toBe("2026-11-21");
    // The landed notice names the span's before and after too.
    expect(
      await screen.findByText(
        "『ドラッグ研修』を 11月17日〜11月19日 → 11月19日〜11月21日 に移しました",
      ),
    ).toBeInTheDocument();
  });

  it("works the same in the L2 week table", async () => {
    const base = createDevApi();
    await base.createEvent({ event: eventRecord() });
    const calls: UpdateCall[] = [];
    render(<App api={spiedApi(base, calls)} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const viewTabs = screen.getByRole("group", { name: "表の切り替え" });
    fireEvent.click(within(viewTabs).getByRole("button", { name: "職員用週表（2週間）" }));
    // The week's own table must be the one standing before the
    // grab — the month table's button leaves the DOM with it.
    await waitFor(() =>
      expect(document.querySelector(".app-sidebar .period-word")?.textContent).toBe("11/9〜11/22"),
    );
    const button = await waitFor(() => entryButton(rowOf("2026-11-16"), "ドラッグ会議"));
    dragEntry(button, dropCellOf("2026-11-13"));
    confirmPendingMove();
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.event["startsOn"]).toBe("2026-11-13");
    expect(calls[0]?.event["endsOn"]).toBe("2026-11-13");
  });

  it("highlights the day under the drag, follows with a ghost, and swallows the trailing click", async () => {
    const base = createDevApi();
    await base.createEvent({ event: eventRecord() });
    const calls: UpdateCall[] = [];
    render(<App api={spiedApi(base, calls)} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const button = await waitFor(() => entryButton(rowOf("2026-11-16"), "ドラッグ会議"));
    const target = dropCellOf("2026-11-18");
    document.elementFromPoint = () => target;
    fireEvent.pointerDown(button, { clientX: 10, clientY: 10, button: 0, pointerType: "mouse" });
    fireEvent.pointerMove(window, { clientX: 90, clientY: 60 });
    // Mid-drag: the target day highlights and the ghost stands.
    expect(target.className).toContain("drop-target");
    expect(document.querySelector(".drag-ghost")?.textContent).toContain("ドラッグ会議");
    fireEvent.pointerUp(window);
    // The drop asks first (Issue #222, decision 2): the
    // confirmation stands and nothing is saved yet.
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText(/へ移します。よろしいですか？/)).toBeInTheDocument();
    expect(calls).toHaveLength(0);
    // The click trailing the drop is the drop, not an opening:
    // it does not open the detail modal over the confirmation.
    // (Issue #137: the suppression is a one-shot flag, not a
    // clock window, so this no longer depends on the click
    // arriving quickly.)
    fireEvent.click(button);
    expect(screen.getByRole("button", { name: "移す" })).toBeInTheDocument();
    expect(calls).toHaveLength(0);
    confirmPendingMove();
    await waitFor(() => expect(calls).toHaveLength(1));
    await waitFor(() => {
      expect(within(rowOf("2026-11-18")).queryByText(/ドラッグ会議/)).not.toBeNull();
    });
    // The suppression was spent on the trailing click alone: a
    // later, genuine click on the moved entry opens it as usual.
    fireEvent.click(entryButton(rowOf("2026-11-18"), "ドラッグ会議"));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("a conflict (409) puts the display back to the latest content, with a notice", async () => {
    const base = createDevApi();
    await base.createEvent({ event: eventRecord() });
    let fail = false;
    const api: ScheduleApi = {
      ...base,
      updateEvent: async (input) => {
        if (fail) throw new ApiError(409, "revision conflict");
        return base.updateEvent(input);
      },
    };
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const button = await waitFor(() => entryButton(rowOf("2026-11-16"), "ドラッグ会議"));
    // Another person saves first: the stored record moves on
    // (a new title, a new revision) while this screen still
    // shows the copy it read.
    await base.updateEvent({
      id: "ev-drag",
      revision: 1,
      event: eventRecord({ title: "ドラッグ会議（変更後）" }),
    });
    fail = true;
    dragEntry(button, dropCellOf("2026-11-18"));
    confirmPendingMove();
    // The failure is told, and the re-read table shows the
    // other person's version — on the original day, unmoved.
    expect(await screen.findByText(/最新の内容に戻しました/)).toBeInTheDocument();
    await waitFor(() => {
      expect(within(rowOf("2026-11-16")).queryByText(/変更後/)).not.toBeNull();
    });
    expect(within(rowOf("2026-11-18")).queryByText(/ドラッグ会議/)).toBeNull();
  });

  it("the failed move's notice can be closed, and a change of view or period clears it (Issue #125)", async () => {
    const base = createDevApi();
    await base.createEvent({ event: eventRecord() });
    const api: ScheduleApi = {
      ...base,
      updateEvent: async () => {
        throw new ApiError(409, "revision conflict");
      },
    };
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const noticeGone = () =>
      waitFor(() => expect(screen.queryByText(/最新の内容に戻しました/)).toBeNull());

    // First failure: the notice stands, and its close button
    // dismisses it where it stands.
    const button = await waitFor(() => entryButton(rowOf("2026-11-16"), "ドラッグ会議"));
    dragEntry(button, dropCellOf("2026-11-18"));
    confirmPendingMove();
    expect(await screen.findByText(/最新の内容に戻しました/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "お知らせを閉じる" }));
    await noticeGone();

    // Second failure: switching the view clears the notice.
    const buttonAgain = await waitFor(() => entryButton(rowOf("2026-11-16"), "ドラッグ会議"));
    dragEntry(buttonAgain, dropCellOf("2026-11-18"));
    confirmPendingMove();
    expect(await screen.findByText(/最新の内容に戻しました/)).toBeInTheDocument();
    const viewTabs = screen.getByRole("group", { name: "表の切り替え" });
    fireEvent.click(within(viewTabs).getByRole("button", { name: "職員用週表（2週間）" }));
    await waitFor(() =>
      expect(document.querySelector(".app-sidebar .period-word")?.textContent).toBe("11/9〜11/22"),
    );
    await noticeGone();

    // Third failure, in the week table: moving to the next
    // period clears the notice too.
    const weekButton = await waitFor(() => entryButton(rowOf("2026-11-16"), "ドラッグ会議"));
    dragEntry(weekButton, dropCellOf("2026-11-13"));
    confirmPendingMove();
    expect(await screen.findByText(/最新の内容に戻しました/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "次の週" })[0] as HTMLElement);
    await noticeGone();
  });

  it("does not grab an absence line", async () => {
    const base = createDevApi();
    const calls: UpdateCall[] = [];
    render(<App api={spiedApi(base, calls)} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    // The dev fixtures hold a leave on 2026-11-16.
    const absence = await waitFor(() => entryButton(rowOf("2026-11-16"), "年休"));
    dragEntry(absence, dropCellOf("2026-11-18"));
    expect(calls).toHaveLength(0);
    expect(document.querySelector(".drag-ghost")).toBeNull();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

/** The calendar grid with a drag context of its own: the
 *  harness stands in for the app shell, which wires the same
 *  pair together. */
function GridHarness({
  api,
  bootstrap,
  range,
}: {
  api: ScheduleApi;
  bootstrap: BootstrapData;
  range: RangeData;
}) {
  const editor: CellEditorContext = {
    api,
    onSaved: () => {},
    onUnauthorizedError: () => {},
  };
  const drag = useEventDrag(editor);
  return (
    <>
      <CalendarGrid
        bootstrap={bootstrap}
        range={range}
        anchor="2026-11-15"
        editor={editor}
        drag={drag}
      />
      {drag.ghost && <div className="drag-ghost">{drag.ghost.label}</div>}
      {drag.pendingMove && (
        <MoveConfirmDialog
          pending={drag.pendingMove}
          onConfirm={drag.confirmMove}
          onCancel={drag.cancelMove}
        />
      )}
    </>
  );
}

describe("drag & drop moving in the calendar grid (L4)", () => {
  it("moves an event line to another day cell", async () => {
    const base = createDevApi();
    await base.createEvent({
      event: eventRecord({
        id: "ev-drag-grid",
        title: "ドラッグ集会",
        startsOn: "2026-11-20",
        endsOn: "2026-11-20",
        time: null,
        assignees: [],
      }),
    });
    const calls: UpdateCall[] = [];
    const api = spiedApi(base, calls);
    const bootstrap = await api.getBootstrap();
    const view = bootstrap.views.find((v) => v.layout === "calendar_grid");
    if (!view) throw new Error("no calendar view in the dev bootstrap");
    const { from, to } = rangeFor(view, "2026-11-15");
    const range = await api.getRange({ from, to, viewId: view.id });
    render(<GridHarness api={api} bootstrap={bootstrap} range={range} />);
    const line = [...document.querySelectorAll("button.grid-entry")].find((b) =>
      (b.textContent ?? "").includes("ドラッグ集会"),
    );
    if (!line) throw new Error("no grid line for the seeded event");
    const cellEl = document.querySelector('.grid-cell[data-date="2026-11-24"]');
    if (!cellEl) throw new Error("no grid cell for 2026-11-24");
    document.elementFromPoint = () => cellEl;
    fireEvent.pointerDown(line, { clientX: 10, clientY: 10, button: 0, pointerType: "mouse" });
    fireEvent.pointerMove(window, { clientX: 90, clientY: 60 });
    expect(cellEl.className).toContain("drop-target");
    fireEvent.pointerUp(window);
    // The calendar asks first too (Issue #222, decisions 2
    // and 4): the drop alone saves nothing here either.
    expect(
      screen.getByText(
        "『ドラッグ集会』を 11月20日（金）から11月24日（火）へ移します。よろしいですか？",
      ),
    ).toBeInTheDocument();
    expect(calls).toHaveLength(0);
    confirmPendingMove();
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.id).toBe("ev-drag-grid");
    expect(calls[0]?.event["startsOn"]).toBe("2026-11-24");
    expect(calls[0]?.event["endsOn"]).toBe("2026-11-24");
    expect(calls[0]?.event["title"]).toBe("ドラッグ集会");
  });
});

describe("drag & drop moving in the week timeline (L5)", () => {
  it("moves a timed block to another day, keeping its time", async () => {
    const base = createDevApi();
    const calls: UpdateCall[] = [];
    render(<App api={spiedApi(base, calls)} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const viewTabs = screen.getByRole("group", { name: "表の切り替え" });
    fireEvent.click(within(viewTabs).getByRole("button", { name: "職員用タイムライン" }));
    // The dev fixtures hold a timed lesson on 2026-11-10.
    const block = await waitFor(() => {
      const found = [...document.querySelectorAll("button.timeline-block")].find((b) =>
        (b.textContent ?? "").includes("研究授業"),
      );
      if (!found) throw new Error("no timeline block yet");
      return found as HTMLElement;
    });
    const column = document.querySelector('.timeline-day-column[data-date="2026-11-11"]');
    if (!column) throw new Error("no day column for 2026-11-11");
    dragEntry(block, column);
    // The timeline asks first too (Issue #222, decisions 2
    // and 4).
    expect(calls).toHaveLength(0);
    expect(screen.getByText(/『研究授業』を.*へ移します。よろしいですか？/)).toBeInTheDocument();
    confirmPendingMove();
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.event["title"]).toBe("研究授業");
    expect(calls[0]?.event["startsOn"]).toBe("2026-11-11");
    expect(calls[0]?.event["endsOn"]).toBe("2026-11-11");
    expect(calls[0]?.event["time"]).toEqual({
      kind: "clock",
      startsAt: "09:00",
      endsAt: "10:30",
    });
  });
});

/** The drag hook alone, with its current context handed out:
 *  the cleanup tests (Issue #137) drive the hook directly
 *  instead of through the whole app shell. */
function DragHarness({
  editor,
  holder,
}: {
  editor: CellEditorContext;
  holder: { drag: EventDragContext | null };
}) {
  const drag = useEventDrag(editor);
  holder.drag = drag;
  return <div data-drop-date="2026-11-18" />;
}

function harnessEditor(updateEvent: ScheduleApi["updateEvent"]): {
  editor: CellEditorContext;
  onSaved: ReturnType<typeof vi.fn>;
} {
  const onSaved = vi.fn();
  const api = { updateEvent } as unknown as ScheduleApi;
  return {
    editor: { api, onSaved, onUnauthorizedError: vi.fn() },
    onSaved,
  };
}

/** One full drag gesture against the harness's drop cell. */
function driveHarnessDrag(drag: EventDragContext, target: Element) {
  document.elementFromPoint = () => target;
  drag.startDrag(eventRecord({ revision: 1 }), "2026-11-16", "ドラッグ会議", {
    clientX: 10,
    clientY: 10,
    button: 0,
    pointerType: "mouse",
  } as unknown as ReactPointerEvent);
  fireEvent.pointerMove(window, { clientX: 90, clientY: 60 });
  fireEvent.pointerUp(window);
}

describe("drag cleanup when the screen closes (Issue #137)", () => {
  it("clears the landed mark's timer on unmount, so it never fires afterwards", async () => {
    vi.useFakeTimers();
    try {
      const setSpy = vi.spyOn(window, "setTimeout");
      const clearSpy = vi.spyOn(window, "clearTimeout");
      const { editor } = harnessEditor(async () => ({ record: {}, values: null }));
      const holder: { drag: EventDragContext | null } = { drag: null };
      const { container, unmount } = render(<DragHarness editor={editor} holder={holder} />);
      const cell = container.querySelector("[data-drop-date]");
      if (!cell || !holder.drag) throw new Error("harness did not stand up");
      driveHarnessDrag(holder.drag, cell);
      holder.drag.confirmMove();
      // The save lands: the entry is marked and the mark's
      // timer is standing.
      await act(async () => {});
      expect(holder.drag?.justMovedId).toBe("ev-drag");
      const markCall = setSpy.mock.calls.findIndex((call) => call[1] === 2000);
      expect(markCall).toBeGreaterThanOrEqual(0);
      const timerId = setSpy.mock.results[markCall]?.value as number;
      // Closing the screen clears that very timer; nothing is
      // left to fire into the torn-down tree (the failure this
      // Issue is about: the suite ended 1 with "window is not
      // defined" after every test had passed).
      unmount();
      expect(clearSpy).toHaveBeenCalledWith(timerId);
      expect(() => vi.advanceTimersByTime(10_000)).not.toThrow();
    } finally {
      // The mocks come off before the real timers return:
      // the spies wrap the fake setTimeout, so restoring
      // them after useRealTimers would put the dead fake
      // back on the window, and every later test's waits
      // (findBy / waitFor poll on setTimeout) would hang.
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });

  it("a save that lands after the screen closes updates nothing", async () => {
    let settle: ((ok: boolean) => void) | null = null;
    const { editor, onSaved } = harnessEditor(
      () =>
        new Promise<RelaySaveResult>((resolve, reject) => {
          settle = (ok: boolean) =>
            ok ? resolve({ record: {}, values: null }) : reject(new Error("boom"));
        }),
    );
    const holder: { drag: EventDragContext | null } = { drag: null };
    const { container, unmount } = render(<DragHarness editor={editor} holder={holder} />);
    const cell = container.querySelector("[data-drop-date]");
    if (!cell || !holder.drag) throw new Error("harness did not stand up");
    driveHarnessDrag(holder.drag, cell);
    holder.drag.confirmMove();
    if (!settle) throw new Error("the save never started");
    unmount();
    // Both the success and the failure reply arrive too late:
    // neither re-reads the range nor leaves a notice behind.
    await act(async () => {
      settle?.(true);
    });
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("a failed save that lands after the screen closes updates nothing either", async () => {
    let settle: ((ok: boolean) => void) | null = null;
    const { editor, onSaved } = harnessEditor(
      () =>
        new Promise<RelaySaveResult>((resolve, reject) => {
          settle = (ok: boolean) =>
            ok ? resolve({ record: {}, values: null }) : reject(new Error("boom"));
        }),
    );
    const holder: { drag: EventDragContext | null } = { drag: null };
    const { container, unmount } = render(<DragHarness editor={editor} holder={holder} />);
    const cell = container.querySelector("[data-drop-date]");
    if (!cell || !holder.drag) throw new Error("harness did not stand up");
    driveHarnessDrag(holder.drag, cell);
    holder.drag.confirmMove();
    if (!settle) throw new Error("the save never started");
    unmount();
    await act(async () => {
      settle?.(false);
    });
    expect(onSaved).not.toHaveBeenCalled();
    expect(holder.drag?.notice ?? null).toBeNull();
  });
});

describe("the trailing click's suppression (Issue #137)", () => {
  it("swallows the trailing click no matter how much time has passed, exactly once", () => {
    vi.useFakeTimers();
    try {
      // The move is never confirmed, so no save ever starts:
      // the suppression is set by the drop itself, before any
      // of that.
      const { editor } = harnessEditor(() => new Promise<never>(() => {}));
      const holder: { drag: EventDragContext | null } = { drag: null };
      const { container } = render(<DragHarness editor={editor} holder={holder} />);
      const cell = container.querySelector("[data-drop-date]");
      if (!cell || !holder.drag) throw new Error("harness did not stand up");
      expect(holder.drag.shouldSuppressClick()).toBe(false);
      driveHarnessDrag(holder.drag, cell);
      // Far beyond the old 400 ms clock window: the answer is
      // the same, because no clock is consulted.
      vi.advanceTimersByTime(60_000);
      expect(holder.drag.shouldSuppressClick()).toBe(true);
      // And it is spent: the next click is a real one.
      expect(holder.drag.shouldSuppressClick()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a new press clears a suppression the trailing click never used", () => {
    const { editor } = harnessEditor(() => new Promise<never>(() => {}));
    const holder: { drag: EventDragContext | null } = { drag: null };
    const { container } = render(<DragHarness editor={editor} holder={holder} />);
    const cell = container.querySelector("[data-drop-date]");
    if (!cell || !holder.drag) throw new Error("harness did not stand up");
    driveHarnessDrag(holder.drag, cell);
    // The trailing click landed somewhere that never asks (a
    // plain cell, say): the flag must not survive into the
    // reader's next press and eat that press's click.
    fireEvent.pointerDown(window);
    expect(holder.drag.shouldSuppressClick()).toBe(false);
  });
});

describe("Issue #222: touch never drags, and a drop asks first", () => {
  // These three render the whole app and chain several
  // dialog rounds apiece — the heaviest shape in this file —
  // so they carry the longer timeout the client config's
  // note anticipates for such tests under a loaded run.
  it("a touch swipe over an entry starts no drag — and a tap still opens the entry", async () => {
    const base = createDevApi();
    await base.createEvent({ event: eventRecord() });
    const calls: UpdateCall[] = [];
    render(<App api={spiedApi(base, calls)} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const button = await waitFor(() => entryButton(rowOf("2026-11-16"), "ドラッグ会議"));
    const target = dropCellOf("2026-11-18");
    document.elementFromPoint = () => target;
    fireEvent.pointerDown(button, { clientX: 10, clientY: 10, button: 0, pointerType: "touch" });
    fireEvent.pointerMove(window, { clientX: 10, clientY: 120 });
    fireEvent.pointerUp(window);
    // No ghost, no highlight, no confirmation, no save: the
    // gesture was the page's own scroll, not a drag (decision
    // 1). The entry stands where it stood.
    expect(document.querySelector(".drag-ghost")).toBeNull();
    expect(target.className).not.toContain("drop-target");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(calls).toHaveLength(0);
    expect(within(rowOf("2026-11-16")).queryByText(/ドラッグ会議/)).not.toBeNull();
    // A tap keeps its meaning: the detail opens, by touch as
    // by mouse.
    fireEvent.click(button);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  }, 60_000);

  it("a touch or pen press records no candidate at all (hook level)", () => {
    for (const pointerType of ["touch", "pen"]) {
      const updateEvent = vi.fn(async () => ({ record: {}, values: null }));
      const { editor } = harnessEditor(updateEvent as unknown as ScheduleApi["updateEvent"]);
      const holder: { drag: EventDragContext | null } = { drag: null };
      const { container, unmount } = render(<DragHarness editor={editor} holder={holder} />);
      const cell = container.querySelector("[data-drop-date]");
      if (!cell || !holder.drag) throw new Error("harness did not stand up");
      document.elementFromPoint = () => cell;
      holder.drag.startDrag(eventRecord({ revision: 1 }), "2026-11-16", "ドラッグ会議", {
        clientX: 10,
        clientY: 10,
        button: 0,
        pointerType,
      } as unknown as ReactPointerEvent);
      fireEvent.pointerMove(window, { clientX: 90, clientY: 60 });
      expect(holder.drag.draggingId).toBeNull();
      expect(holder.drag.ghost).toBeNull();
      fireEvent.pointerUp(window);
      expect(holder.drag.pendingMove).toBeNull();
      expect(updateEvent).not.toHaveBeenCalled();
      unmount();
    }
  });

  it("［やめる］ drops the move unsaved, and Esc answers the same way", async () => {
    const base = createDevApi();
    await base.createEvent({ event: eventRecord() });
    const calls: UpdateCall[] = [];
    render(<App api={spiedApi(base, calls)} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const button = await waitFor(() => entryButton(rowOf("2026-11-16"), "ドラッグ会議"));
    dragEntry(button, dropCellOf("2026-11-18"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    cancelPendingMove();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(calls).toHaveLength(0);
    expect(within(rowOf("2026-11-16")).queryByText(/ドラッグ会議/)).not.toBeNull();
    expect(within(rowOf("2026-11-18")).queryByText(/ドラッグ会議/)).toBeNull();

    // Esc cancels a second drop the same way.
    const buttonAgain = await waitFor(() => entryButton(rowOf("2026-11-16"), "ドラッグ会議"));
    dragEntry(buttonAgain, dropCellOf("2026-11-18"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls).toHaveLength(0);
  }, 60_000);

  it("a drop on the day the event already stands on asks nothing", async () => {
    const base = createDevApi();
    await base.createEvent({ event: eventRecord() });
    const calls: UpdateCall[] = [];
    render(<App api={spiedApi(base, calls)} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const button = await waitFor(() => entryButton(rowOf("2026-11-16"), "ドラッグ会議"));
    dragEntry(button, dropCellOf("2026-11-16"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(calls).toHaveLength(0);
  }, 60_000);
});
