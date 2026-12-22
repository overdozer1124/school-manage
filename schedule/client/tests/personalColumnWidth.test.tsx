import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import type { ScheduleApi } from "../src/api";
import { createDevApi, createDevPublicApi } from "../src/devAdapter";
import {
  PERSONAL_COLUMN_WIDTH_KEY,
  restorePersonalWidths,
  withPersonalView,
} from "../src/personalColumnWidth";
import { PublicApp } from "../src/PublicApp";
import type { ViewColumnData, ViewDefinitionData } from "../src/types";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const VIEW = "view-month-staff";

/** The dev API with every method call recorded by name, so a
 *  test can tell that a Viewer's drag sends nothing. */
function recording(role: "Admin" | "Editor" | "Viewer") {
  const inner = createDevApi({ role });
  const calls: string[] = [];
  const api = new Proxy(inner, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        calls.push(String(prop));
        return (value as (...a: unknown[]) => unknown).apply(target, args);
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

const stored = () => JSON.parse(localStorage.getItem(PERSONAL_COLUMN_WIDTH_KEY) ?? "null");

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
    localStorage.setItem(PERSONAL_COLUMN_WIDTH_KEY, "{not json");
    expect(restorePersonalWidths()).toEqual({});
    localStorage.setItem(PERSONAL_COLUMN_WIDTH_KEY, JSON.stringify([1, 2]));
    expect(restorePersonalWidths()).toEqual({});
    localStorage.setItem(
      PERSONAL_COLUMN_WIDTH_KEY,
      JSON.stringify({
        a: { columns: { c1: 180.4, c2: "wide", c3: null, c4: 99999, c5: 1 }, date: 5 },
        b: "broken",
        c: { columns: [], date: "x" },
        d: { date: 2000 },
      }),
    );
    expect(restorePersonalWidths()).toEqual({
      a: { columns: { c1: 180, c4: 1200, c5: 24 }, date: 80 },
      d: { columns: {}, date: 1200 },
    });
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

describe("an Admin / Editor's drag stays the school's (Issue #320)", () => {
  it.each(["Admin", "Editor"] as const)(
    "%s: saves on the server and writes nothing to the device",
    async (role) => {
      const { api, inner, calls } = recording(role);
      const columnId = await eventColumnId(inner);
      render(<App api={api} initialAnchor="2026-11-15" />);
      await screen.findByText("開発用小学校");
      const columnEdge = await handle(".col-resize-handle");
      calls.length = 0;
      drag(columnEdge, 100, 300);
      drag(await handle(".date-resize-handle"), 100, 130);
      await waitFor(async () => {
        const boot = await inner.getBootstrap();
        const view = boot.views.find((v) => v.id === VIEW)!;
        expect(view.columns.find((c) => c.id === columnId)?.widthHint).toBe(200);
        expect(view.layoutParams?.["dateColumnWidth"]).toBe(130);
      });
      expect(calls).toContain("updateViewColumnWidth");
      expect(calls).toContain("updateViewDateColumnWidth");
      expect(localStorage.getItem(PERSONAL_COLUMN_WIDTH_KEY)).toBeNull();
      await waitFor(() => expect(dateWidth()).toBe("130px"));
      expect(eventColWidth()).toBe("200px");
    },
    20000,
  );

  it.each(["Admin", "Editor"] as const)(
    "%s: a server save keeps this device's personal widths, which still stand (Issue #329)",
    async (role) => {
      const { api, inner, calls } = recording(role);
      const columnId = await eventColumnId(inner);
      const personal = { [VIEW]: { columns: { [columnId]: 400 }, date: 170 } };
      localStorage.setItem(PERSONAL_COLUMN_WIDTH_KEY, JSON.stringify(personal));
      const first = render(<App api={api} initialAnchor="2026-11-15" />);
      // The personal widths stand first (the read's priority).
      await waitFor(() => expect(eventColWidth()).toBe("400px"));
      expect(dateWidth()).toBe("170px");
      calls.length = 0;
      drag(await handle(".col-resize-handle"), 100, 50);
      drag(await handle(".date-resize-handle"), 100, 80);
      // The drags are saved as the school's widths.
      await waitFor(async () => {
        const boot = await inner.getBootstrap();
        const view = boot.views.find((v) => v.id === VIEW)!;
        expect(view.columns.find((c) => c.id === columnId)?.widthHint).toBe(350);
        expect(view.layoutParams?.["dateColumnWidth"]).toBe(150);
      });
      expect(calls).toContain("updateViewColumnWidth");
      expect(calls).toContain("updateViewDateColumnWidth");
      // The device's personal widths are untouched, even after the
      // saves have been read back…
      await waitFor(() =>
        expect(calls.lastIndexOf("getRange")).toBeGreaterThan(
          calls.lastIndexOf("updateViewDateColumnWidth"),
        ),
      );
      expect(stored()).toEqual(personal);
      first.unmount();

      // …and a fresh page on the same device shows them over the
      // school's widths just saved.
      render(<App api={api} initialAnchor="2026-11-15" />);
      await waitFor(() => expect(eventColWidth()).toBe("400px"));
      expect(dateWidth()).toBe("170px");
      expect(stored()).toEqual(personal);
    },
    20000,
  );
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
    localStorage.setItem(PERSONAL_COLUMN_WIDTH_KEY, saved);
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
    expect(localStorage.getItem(PERSONAL_COLUMN_WIDTH_KEY)).toBe(saved);
  }, 20000);
});
