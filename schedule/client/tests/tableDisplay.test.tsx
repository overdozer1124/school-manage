import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { defaults, tableStyle } from "../src/TableDisplay";
import { App } from "../src/App";
import { PublicApp } from "../src/PublicApp";
import { createDevApi, createDevPublicApi } from "../src/devAdapter";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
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
