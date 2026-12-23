import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import type { ScheduleApi } from "../src/api";
import { createDevApi, createDevPublicApi } from "../src/devAdapter";
import {
  personalColumnWidthKey,
  restorePersonalWidths,
  usePersonalColumnWidths,
  withPersonalView,
} from "../src/personalColumnWidth";
import { PublicApp } from "../src/PublicApp";
import type { ViewColumnData, ViewDefinitionData } from "../src/types";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const VIEW = "view-month-staff";
/** The dev API's signed-in account (its bootstrap's userId). */
const DEV_USER = "dev-user";
/** The per-device key before Issue #332, never read any more. */
const LEGACY_KEY = "schedule.columnWidths.v1";

/** The dev API with every method call recorded by name, so a
 *  test can tell that a drag sends nothing. With a userId, the
 *  bootstrap names that account instead of the dev one, so two
 *  accounts can share one school (and one device). */
function recording(
  role: "Admin" | "Editor" | "Viewer",
  options: { inner?: ScheduleApi; userId?: string } = {},
) {
  const inner = options.inner ?? createDevApi({ role });
  const calls: string[] = [];
  const api = new Proxy(inner, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        calls.push(String(prop));
        const result = (value as (...a: unknown[]) => unknown).apply(target, args);
        if (prop === "getBootstrap" && options.userId !== undefined) {
          const userId = options.userId;
          return (result as Promise<Record<string, unknown>>).then((boot) => ({
            ...boot,
            userId,
          }));
        }
        return result;
      };
    },
  }) as ScheduleApi;
  return { api, inner, calls };
}

async function eventColumnId(api: ScheduleApi): Promise<string> {
  const boot = await api.getBootstrap();
  const view = boot.views.find((v) => v.id === VIEW)!;
  return view.columns.find((c) => c.sourceKind === "event_category")!.id;
}

const stored = (userId: string = DEV_USER) =>
  JSON.parse(localStorage.getItem(personalColumnWidthKey(userId)) ?? "null");

/** Every localStorage entry, to tell that nothing was written. */
const snapshot = () =>
  Object.fromEntries(
    Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).map((k) => [
      k,
      localStorage.getItem(k),
    ]),
  );

const handle = (selector: string) =>
  waitFor(() => {
    const found = document.querySelector(selector);
    if (!found) throw new Error(`no ${selector} yet`);
    return found as HTMLElement;
  });

function drag(el: HTMLElement, from: number, to: number) {
  fireEvent.pointerDown(el, { clientX: from, clientY: 10, button: 0, pointerType: "mouse" });
  fireEvent.pointerMove(window, { clientX: to, clientY: 10 });
  fireEvent.pointerUp(window);
}

const table = () => document.querySelector(".rows-table") as HTMLElement;
const dateWidth = () => table().style.getPropertyValue("--date-col-width");
/** The event column's <col> width (the first view column). */
const eventColWidth = () =>
  (document.querySelectorAll(".rows-table colgroup col")[1] as HTMLElement | undefined)?.style
    .width;

describe("reading the personal widths (Issue #320)", () => {
  it("falls back to none on a damaged value, and keeps only the well-formed widths", () => {
    const key = personalColumnWidthKey(DEV_USER);
    localStorage.setItem(key, "{not json");
    expect(restorePersonalWidths(DEV_USER)).toEqual({});
    localStorage.setItem(key, JSON.stringify([1, 2]));
    expect(restorePersonalWidths(DEV_USER)).toEqual({});
    localStorage.setItem(
      key,
      JSON.stringify({
        a: { columns: { c1: 180.4, c2: "wide", c3: null, c4: 99999, c5: 1 }, date: 5 },
        b: "broken",
        c: { columns: [], date: "x" },
        d: { date: 2000 },
      }),
    );
    expect(restorePersonalWidths(DEV_USER)).toEqual({
      a: { columns: { c1: 180, c4: 1200, c5: 24 }, date: 80 },
      d: { columns: {}, date: 1200 },
    });
    // Another account's key holds nothing of this one's.
    expect(restorePersonalWidths("someone-else")).toEqual({});
  });

  it("keys the widths by account, and never reads the old per-device key (Issue #332)", () => {
    expect(personalColumnWidthKey("a")).not.toBe(personalColumnWidthKey("b"));
    expect(personalColumnWidthKey("a")).not.toBe(LEGACY_KEY);
    localStorage.setItem(LEGACY_KEY, JSON.stringify({ v: { columns: { c: 300 } } }));
    expect(restorePersonalWidths(DEV_USER)).toEqual({});
  });

  it("reads and writes nothing before the account is known, then reads that account's (Issue #332)", () => {
    localStorage.setItem(
      personalColumnWidthKey("a"),
      JSON.stringify({ v: { columns: { c: 300 } } }),
    );
    localStorage.setItem(personalColumnWidthKey("b"), JSON.stringify({ v: { date: 150 } }));
    const before = snapshot();
    const { result, rerender } = renderHook(
      ({ userId }: { userId: string | null }) => usePersonalColumnWidths(userId),
      { initialProps: { userId: null as string | null } },
    );
    expect(result.current.widths).toEqual({});
    act(() => result.current.saveColumn("v", "c", 200));
    act(() => result.current.clearAll());
    expect(result.current.widths).toEqual({});
    expect(snapshot()).toEqual(before);

    rerender({ userId: "a" });
    expect(result.current.widths).toEqual({ v: { columns: { c: 300 } } });
    act(() => result.current.saveDate("v", 130));
    expect(stored("a")).toEqual({ v: { columns: { c: 300 }, date: 130 } });

    // Switching accounts reads the other account's widths, and its
    // reset leaves the first account's alone.
    rerender({ userId: "b" });
    expect(result.current.widths).toEqual({ v: { columns: {}, date: 150 } });
    act(() => result.current.clearAll());
    expect(stored("b")).toEqual({});
    expect(stored("a")).toEqual({ v: { columns: { c: 300 }, date: 130 } });
  });

  it("lays a view's personal widths over it, and hands the view back untouched with none", () => {
    const column = (id: string, widthHint: number | null) =>
      ({ id, widthHint }) as unknown as ViewColumnData;
    const view = {
      columns: [column("c1", 200), column("c2", null)],
      layoutParams: { showEventTime: false },
    } as Pick<ViewDefinitionData, "columns" | "layoutParams">;
    expect(withPersonalView(view, undefined)).toBe(view);
    expect(withPersonalView(view, { columns: { other: 300 } })).toBe(view);
    const shown = withPersonalView(view, { columns: { c2: 240 }, date: 130 });
    expect(shown.columns.map((c) => c.widthHint)).toEqual([200, 240]);
    expect(shown.layoutParams).toEqual({ showEventTime: false, dateColumnWidth: 130 });
    // The view as read is never rewritten.
    expect(view.columns[1]!.widthHint).toBeNull();
    expect(view.layoutParams).toEqual({ showEventTime: false });
  });
});

describe("a Viewer's drag (Issue #320)", () => {
  it("offers the edges, keeps the widths on this device and sends nothing to the server", async () => {
    const { api, inner, calls } = recording("Viewer");
    const columnId = await eventColumnId(inner);
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const columnEdge = await handle(".col-resize-handle");
    const dateEdge = await handle(".date-resize-handle");
    // Let the first reads settle before counting.
    await waitFor(() => expect(document.querySelector(".rows-table tbody tr")).toBeInTheDocument());
    calls.length = 0;

    drag(columnEdge, 100, 300);
    drag(dateEdge, 100, 130);

    await waitFor(() => expect(eventColWidth()).toBe("200px"));
    expect(dateWidth()).toBe("130px");
    expect(stored()).toEqual({ [VIEW]: { columns: { [columnId]: 200 }, date: 130 } });
    // No request of any kind followed the drags.
    expect(calls).toEqual([]);
    // The school's view is untouched.
    const boot = await inner.getBootstrap();
    const view = boot.views.find((v) => v.id === VIEW)!;
    expect(view.columns.find((c) => c.id === columnId)?.widthHint).toBeNull();
    expect(view.layoutParams?.["dateColumnWidth"]).toBeUndefined();
  }, 20000);

  it("stands its personal widths over the school's, and keeps them across a reload", async () => {
    const admin = createDevApi();
    const columnId = await eventColumnId(admin);
    const { api, inner } = recording("Viewer");
    // The school's widths, as an Admin would have saved them.
    await inner.updateViewColumnWidth({ viewId: VIEW, columnId, widthHint: 260 });
    await inner.updateViewDateColumnWidth({ viewId: VIEW, dateColumnWidth: 140 });
    const first = render(<App api={api} initialAnchor="2026-11-15" />);
    await waitFor(() => expect(eventColWidth()).toBe("260px"));
    expect(dateWidth()).toBe("140px");

    drag(await handle(".col-resize-handle"), 100, 140);
    drag(await handle(".date-resize-handle"), 100, 80);
    await waitFor(() => expect(eventColWidth()).toBe("300px"));
    expect(dateWidth()).toBe("120px");
    first.unmount();

    // A fresh page on the same device reads them back over the
    // school's widths, which stay as they were.
    render(<App api={api} initialAnchor="2026-11-15" />);
    await waitFor(() => expect(eventColWidth()).toBe("300px"));
    expect(dateWidth()).toBe("120px");
    const boot = await inner.getBootstrap();
    const view = boot.views.find((v) => v.id === VIEW)!;
    expect(view.columns.find((c) => c.id === columnId)?.widthHint).toBe(260);
    expect(view.layoutParams?.["dateColumnWidth"]).toBe(140);
  }, 20000);

  it("clears the personal widths from the display panel, back to the school's", async () => {
    const { api, inner } = recording("Viewer");
    const columnId = await eventColumnId(inner);
    await inner.updateViewDateColumnWidth({ viewId: VIEW, dateColumnWidth: 140 });
    render(<App api={api} initialAnchor="2026-11-15" />);
    await waitFor(() => expect(dateWidth()).toBe("140px"));

    fireEvent.click(await screen.findByRole("button", { name: "表の表示調整" }));
    const reset = screen.getByRole("button", { name: "列幅を初期値に戻す" });
    // Nothing personal is kept yet.
    expect(reset).toBeDisabled();

    drag(await handle(".col-resize-handle"), 100, 300);
    drag(await handle(".date-resize-handle"), 100, 150);
    await waitFor(() => expect(dateWidth()).toBe("190px"));
    expect(eventColWidth()).toBe("200px");
    expect(stored()?.[VIEW]?.columns?.[columnId]).toBe(200);
    expect(reset).toBeEnabled();

    fireEvent.click(reset);
    expect(stored()).toEqual({});
    expect(dateWidth()).toBe("140px");
    // No column has a width of its own again: the automatic layout.
    expect(table()).not.toHaveClass("cols-fixed");
    expect(reset).toBeDisabled();
    // The display preferences' own reset is still there.
    expect(screen.getByRole("button", { name: "初期値に戻す" })).toBeInTheDocument();
  }, 20000);
});

describe("an Admin / Editor's drag is personal too (Issue #332)", () => {
  it.each(["Admin", "Editor"] as const)(
    "%s: with view.layout, keeps the widths personal and sends nothing to the server",
    async (role) => {
      const { api, inner, calls } = recording(role);
      const columnId = await eventColumnId(inner);
      // The person may save the school's layout…
      expect((await inner.getBootstrap()).permissions).toContain("view.layout");
      render(<App api={api} initialAnchor="2026-11-15" />);
      await screen.findByText("開発用小学校");
      const columnEdge = await handle(".col-resize-handle");
      const dateEdge = await handle(".date-resize-handle");
      await waitFor(() =>
        expect(document.querySelector(".rows-table tbody tr")).toBeInTheDocument(),
      );
      calls.length = 0;
      drag(columnEdge, 100, 300);
      drag(dateEdge, 100, 130);

      // …yet the drags stay this account's own, on this device.
      await waitFor(() => expect(eventColWidth()).toBe("200px"));
      expect(dateWidth()).toBe("130px");
      expect(stored()).toEqual({ [VIEW]: { columns: { [columnId]: 200 }, date: 130 } });
      expect(calls).toEqual([]);
      expect(calls).not.toContain("updateViewColumnWidth");
      expect(calls).not.toContain("updateViewDateColumnWidth");
      const boot = await inner.getBootstrap();
      const view = boot.views.find((v) => v.id === VIEW)!;
      expect(view.columns.find((c) => c.id === columnId)?.widthHint).toBeNull();
      expect(view.layoutParams?.["dateColumnWidth"]).toBeUndefined();
    },
    20000,
  );

  it.each(["Admin", "Editor"] as const)(
    "%s: a school-shared save keeps the personal widths, which still stand (Issue #329)",
    async (role) => {
      const { api, inner, calls } = recording(role);
      const columnId = await eventColumnId(inner);
      const personal = { [VIEW]: { columns: { [columnId]: 400 }, date: 170 } };
      localStorage.setItem(personalColumnWidthKey(DEV_USER), JSON.stringify(personal));
      const first = render(<App api={api} initialAnchor="2026-11-15" />);
      // The personal widths stand first (the read's priority).
      await waitFor(() => expect(eventColWidth()).toBe("400px"));
      expect(dateWidth()).toBe("170px");
      calls.length = 0;
      // A drag moves the personal widths, never the school's.
      drag(await handle(".col-resize-handle"), 100, 50);
      drag(await handle(".date-resize-handle"), 100, 80);
      const dragged = { [VIEW]: { columns: { [columnId]: 350 }, date: 150 } };
      await waitFor(() => expect(eventColWidth()).toBe("350px"));
      expect(dateWidth()).toBe("150px");
      expect(stored()).toEqual(dragged);
      expect(calls).toEqual([]);
      first.unmount();

      // The school's widths saved elsewhere (as the settings
      // screen's number inputs would) leave the personal widths
      // as they were, standing over the school's on a fresh page.
      await inner.updateViewColumnWidth({ viewId: VIEW, columnId, widthHint: 260 });
      await inner.updateViewDateColumnWidth({ viewId: VIEW, dateColumnWidth: 140 });
      render(<App api={api} initialAnchor="2026-11-15" />);
      await waitFor(() => expect(eventColWidth()).toBe("350px"));
      expect(dateWidth()).toBe("150px");
      expect(stored()).toEqual(dragged);
    },
    20000,
  );
});

describe("personal widths per account (Issue #332)", () => {
  it("keeps two accounts on one device apart: neither sees nor clears the other's", async () => {
    const inner = createDevApi({ role: "Admin" });
    const columnId = await eventColumnId(inner);
    await inner.updateViewDateColumnWidth({ viewId: VIEW, dateColumnWidth: 140 });

    // Account A drags.
    const a = recording("Admin", { inner, userId: "user-a" });
    const first = render(<App api={a.api} initialAnchor="2026-11-15" />);
    await waitFor(() => expect(dateWidth()).toBe("140px"));
    drag(await handle(".col-resize-handle"), 100, 300);
    drag(await handle(".date-resize-handle"), 100, 150);
    await waitFor(() => expect(dateWidth()).toBe("190px"));
    expect(eventColWidth()).toBe("200px");
    const ofA = { [VIEW]: { columns: { [columnId]: 200 }, date: 190 } };
    expect(stored("user-a")).toEqual(ofA);
    first.unmount();

    // Account B on the same device sees the school's widths only.
    const b = recording("Admin", { inner, userId: "user-b" });
    render(<App api={b.api} initialAnchor="2026-11-15" />);
    await waitFor(() => expect(dateWidth()).toBe("140px"));
    expect(table()).not.toHaveClass("cols-fixed");
    fireEvent.click(await screen.findByRole("button", { name: "表の表示調整" }));
    const reset = screen.getByRole("button", { name: "列幅を初期値に戻す" });
    expect(reset).toBeDisabled();

    // B's own drag, then B's reset: A's widths stay untouched.
    drag(await handle(".date-resize-handle"), 100, 120);
    await waitFor(() => expect(dateWidth()).toBe("160px"));
    expect(stored("user-b")).toEqual({ [VIEW]: { columns: {}, date: 160 } });
    expect(stored("user-a")).toEqual(ofA);
    expect(reset).toBeEnabled();
    fireEvent.click(reset);
    expect(stored("user-b")).toEqual({});
    expect(dateWidth()).toBe("140px");
    expect(stored("user-a")).toEqual(ofA);
    cleanup();

    // A, back on the device, finds the widths as left.
    const again = recording("Admin", { inner, userId: "user-a" });
    render(<App api={again.api} initialAnchor="2026-11-15" />);
    await waitFor(() => expect(dateWidth()).toBe("190px"));
    expect(eventColWidth()).toBe("200px");
  }, 30000);

  it("does not carry the old per-device widths over to the account", async () => {
    const { api, inner } = recording("Viewer");
    const columnId = await eventColumnId(inner);
    await inner.updateViewDateColumnWidth({ viewId: VIEW, dateColumnWidth: 140 });
    const legacy = JSON.stringify({ [VIEW]: { columns: { [columnId]: 333 }, date: 177 } });
    localStorage.setItem(LEGACY_KEY, legacy);
    render(<App api={api} initialAnchor="2026-11-15" />);
    await waitFor(() => expect(dateWidth()).toBe("140px"));
    expect(table()).not.toHaveClass("cols-fixed");
    expect(eventColWidth()).not.toBe("333px");
    expect(stored()).toBeNull();
    expect(localStorage.getItem(LEGACY_KEY)).toBe(legacy);
  }, 20000);
});

describe("the public screen (Issue #320)", () => {
  it("neither reads nor writes the personal widths", async () => {
    const boot = await createDevApi().getBootstrap();
    const guardian = boot.views.find((v) => v.id === "view-month-guardian")!;
    const saved = JSON.stringify({
      [guardian.id]: {
        columns: Object.fromEntries(guardian.columns.map((c) => [c.id, 333])),
        date: 177,
      },
    });
    localStorage.setItem(personalColumnWidthKey(DEV_USER), saved);
    localStorage.setItem(LEGACY_KEY, saved);
    render(<PublicApp api={createDevPublicApi("dev-public-token")} />);
    await waitFor(() => expect(document.querySelector(".rows-table tbody tr")).toBeInTheDocument());
    const tables = [...document.querySelectorAll<HTMLElement>(".rows-table")];
    expect(tables.length).toBeGreaterThan(0);
    for (const t of tables) {
      expect(t.style.getPropertyValue("--date-col-width")).not.toBe("177px");
      for (const col of t.querySelectorAll<HTMLElement>("colgroup col")) {
        expect(col.style.width).not.toBe("333px");
      }
    }
    expect(document.querySelector(".col-resize-handle, .date-resize-handle")).toBeNull();
    expect(screen.queryByRole("button", { name: "列幅を初期値に戻す" })).toBeNull();
    expect(localStorage.getItem(personalColumnWidthKey(DEV_USER))).toBe(saved);
    expect(localStorage.getItem(LEGACY_KEY)).toBe(saved);
  }, 20000);
});
