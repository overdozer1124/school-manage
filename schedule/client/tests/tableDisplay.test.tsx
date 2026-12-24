import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CSSProperties } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { defaults, tableStyle } from "../src/TableDisplay";
import { App } from "../src/App";
import { useDateColumnResize } from "../src/columnWidth";
import { PublicApp } from "../src/PublicApp";
import { createDevApi, createDevPublicApi } from "../src/devAdapter";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  delete (Element.prototype as { currentCSSZoom?: number }).currentCSSZoom;
});

it("combines viewport and personal scales and limits both extremes", () => {
  expect(tableStyle(1440, defaults)).toMatchObject({
    "--table-heading": "18px",
    "--table-heading-small": "14px",
    "--table-date": "18px",
    "--table-kind": "10px",
    "--table-body": "14px",
    "--table-compact": "11px",
    "--table-border": "#aab6c6",
    "--table-line": "#bcc7d6",
    "--table-line-soft": "#cdd6e2",
  });
  expect(tableStyle(1296, defaults)["--table-date"]).toBe("16.2px");
  expect(tableStyle(1584, { ...defaults, body: 125 })["--table-body"]).toBe("19.25px");
  expect(tableStyle(320, { ...defaults, body: 75, date: 75 })).toMatchObject({
    "--table-date": "14px",
    "--table-body": "12px",
    "--table-kind": "9px",
    "--table-heading": "16.2px",
  });
  expect(tableStyle(8000, { ...defaults, heading: 150, kind: 150 })).toMatchObject({
    "--table-date": "22.5px",
    "--table-heading": "30px",
    "--table-kind": "17px",
  });
});

it("interpolates through the current colours without changing navy lines", () => {
  const at = (lines: number) => tableStyle(1440, { ...defaults, lines });
  expect(at(0)).toMatchObject({
    "--table-border": "#c3cdda",
    "--table-line": "#d2dae6",
    "--table-line-soft": "#e3e8f0",
  });
  expect(at(25)["--table-line"]).toBe("#c7d1de");
  expect(at(75)["--table-line"]).toBe("#b1bece");
  expect(at(100)["--table-border"]).toBe("#919fb2");
  expect(at(100)).not.toHaveProperty("--head-line");
});

it("floats over the same layout, updates immediately, restores and resets only in the staff app", async () => {
  vi.stubGlobal("innerWidth", 1440);
  const app = render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
  await waitFor(() => expect(document.querySelector(".rows-table tbody tr")).toBeInTheDocument());
  const root = () => document.querySelector<HTMLElement>(".schedule-app")!;
  const layout = () =>
    [".schedule-app", ".app-layout", ".app-content", ".rows-table-wrap", ".rows-table"].map(
      (selector) => {
        const node = document.querySelector(selector)!;
        return [node.className, node.getAttribute("style")];
      },
    );
  const before = layout();
  const toggle = () => screen.findByRole("button", { name: "表の表示調整" });
  fireEvent.click(await toggle());
  expect(layout()).toEqual(before);
  const css = readFileSync(join(__dirname, "../src/theme.css"), "utf8");
  expect(css.match(/\.table-display\s*\{([^}]*)/)?.[1]).toContain("position: fixed");
  const adjust = (name: string, value: string) =>
    fireEvent.input(screen.getByLabelText(name), { target: { value } });
  adjust("本文", "125");
  adjust("列の見出し", "120");
  adjust("日付と曜日", "110");
  adjust("日の種類", "130");
  expect(root().style.getPropertyValue("--table-heading")).toBe("21.6px");
  expect(root().style.getPropertyValue("--table-heading-small")).toBe("16.8px");
  expect(root().style.getPropertyValue("--table-date")).toBe("19.8px");
  expect(root().style.getPropertyValue("--table-kind")).toBe("13px");
  adjust("罫線の濃さ", "0");
  expect(root().style.getPropertyValue("--table-body")).toBe("17.5px");
  expect(root().style.getPropertyValue("--table-line")).toBe("#d2dae6");
  fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
  expect(screen.queryByRole("slider")).toBeNull();
  app.unmount();
  const key = "schedule.tableDisplay.v1";
  const saved = localStorage.getItem(key);
  expect(saved).not.toBeNull();
  const publicApp = render(<PublicApp api={createDevPublicApi("dev-public-token")} />);
  await screen.findByRole("group", { name: "表示期間" });
  expect(screen.queryByRole("button", { name: "表の表示調整" })).toBeNull();
  expect(screen.queryByRole("slider", { hidden: true })).toBeNull();
  expect(root().style.cssText).not.toContain("--table-");
  publicApp.unmount();
  expect(localStorage.getItem(key)).toBe(saved);

  render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
  fireEvent.click(await toggle());
  expect(screen.getByLabelText("本文")).toHaveValue("125");
  expect(root().style.getPropertyValue("--table-line")).toBe("#d2dae6");
  fireEvent.click(screen.getByRole("button", { name: "初期値に戻す" }));
  expect(root().style.getPropertyValue("--table-body")).toBe("14px");
  expect(root().style.getPropertyValue("--table-line")).toBe("#bcc7d6");
  vi.stubGlobal("innerWidth", 1800);
  fireEvent(window, new Event("resize"));
  expect(root().style.getPropertyValue("--table-body")).toBe("17.5px");
});

// jsdom has no CSS zoom: the browser's own report of it is stood in for.
const supportZoom = () =>
  Object.defineProperty(Element.prototype, "currentCSSZoom", {
    configurable: true,
    get(this: Element) {
      if (!this.closest(".app-content")) return 1;
      const root = this.closest<HTMLElement>(".schedule-app");
      return Number(root?.style.getPropertyValue("--table-zoom") || 1);
    },
  });
const zoomVar = () =>
  document.querySelector<HTMLElement>(".schedule-app")!.style.getPropertyValue("--table-zoom");
const openPanel = async () =>
  fireEvent.click(await screen.findByRole("button", { name: "表の表示調整" }));

it("zooms the tables at once and keeps the zoom on this device alone (Issue #364)", async () => {
  supportZoom();
  const key = "schedule.tableDisplay.v1";
  // Preferences saved before the zoom existed stay, at 100%.
  localStorage.setItem(
    key,
    JSON.stringify({ heading: 120, date: 100, body: 100, kind: 100, lines: 50 }),
  );
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  const api = createDevApi();
  const calls: string[] = [];
  const watched = new Proxy(api, {
    get(target, name, receiver) {
      const value = Reflect.get(target, name, receiver) as unknown;
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        calls.push(String(name));
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  const first = render(<App api={watched} initialAnchor="2026-11-15" />);
  await waitFor(() => expect(document.querySelector(".rows-table tbody tr")).toBeInTheDocument());
  await openPanel();
  expect(zoomVar()).toBe("1");
  const slider = screen.getByLabelText("表示倍率");
  expect(slider).toHaveAttribute("min", "80");
  expect(slider).toHaveAttribute("max", "120");
  expect(slider).toHaveAttribute("step", "5");
  const callsBefore = calls.length;
  fireEvent.input(slider, { target: { value: "90" } });
  expect(zoomVar()).toBe("0.9");
  fireEvent.input(slider, { target: { value: "110" } });
  expect(zoomVar()).toBe("1.1");
  // Kept in this browser's storage; nothing is asked of the server.
  expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ zoom: 110, heading: 120 });
  expect(calls).toHaveLength(callsBefore);
  expect(request).not.toHaveBeenCalled();
  first.unmount();

  // The same device again, over the same school's data.
  const again = render(<App api={api} initialAnchor="2026-11-15" />);
  await openPanel();
  expect(screen.getByLabelText("表示倍率")).toHaveValue("110");
  expect(zoomVar()).toBe("1.1");
  again.unmount();

  // Another device: its own storage, the same school's data.
  localStorage.clear();
  const other = render(<App api={api} initialAnchor="2026-11-15" />);
  await openPanel();
  expect(zoomVar()).toBe("1");
  fireEvent.input(screen.getByLabelText("表示倍率"), { target: { value: "80" } });
  fireEvent.click(screen.getByRole("button", { name: "初期値に戻す" }));
  expect(zoomVar()).toBe("1");
  other.unmount();

  // A saved zoom out of the range is brought inside it.
  localStorage.setItem(key, JSON.stringify({ zoom: 400 }));
  render(<App api={api} initialAnchor="2026-11-15" />);
  await openPanel();
  expect(zoomVar()).toBe("1.2");
});

it("offers no zoom where the browser cannot place popups over it", async () => {
  localStorage.setItem("schedule.tableDisplay.v1", JSON.stringify({ zoom: 120 }));
  render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
  await openPanel();
  expect(screen.queryByLabelText("表示倍率")).toBeNull();
  expect(screen.getByLabelText("本文")).toBeInTheDocument();
  expect(zoomVar()).toBe("1");
});

it("drags a column's edge in the zoomed table's own px", () => {
  supportZoom();
  const saved: number[] = [];
  function Head() {
    const { width, startResize } = useDateColumnResize(100, {
      onSave: () => Promise.resolve(),
      onSaveDateWidth: (next) => {
        saved.push(next);
        return Promise.resolve();
      },
    });
    return (
      <div className="schedule-app" style={{ "--table-zoom": "1.2" } as CSSProperties}>
        <div className="app-content">
          <button onPointerDown={startResize}>{width}</button>
        </div>
      </div>
    );
  }
  render(<Head />);
  const mouse = { pointerType: "mouse", button: 0 };
  fireEvent.pointerDown(screen.getByRole("button"), { ...mouse, clientX: 200 });
  fireEvent.pointerMove(window, { ...mouse, clientX: 224 });
  expect(screen.getByRole("button")).toHaveTextContent("120");
  fireEvent.pointerUp(window, mouse);
  expect(saved).toEqual([120]);
});

it("zooms the staff content alone, on the screen alone, and stops the sideways overscroll", () => {
  const css = readFileSync(join(__dirname, "../src/theme.css"), "utf8");
  expect(css).toMatch(
    /@media screen \{\s*\.app-shell \.app-content \{\s*zoom: var\(--table-zoom, 1\);/,
  );
  expect(css).toMatch(/html,\s*body \{\s*overscroll-behavior-x: none;\s*\}/);
  // The vertical direction (the pull to refresh) is left alone.
  expect(css).not.toMatch(/overscroll-behavior(-y)?:/);
});
