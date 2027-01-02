import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import { BoardApp } from "../src/BoardApp";
import { GanttApp } from "../src/GanttApp";
import type { ScheduleApi } from "../src/api";
import { createDevApi } from "../src/devAdapter";
import type { BootstrapData } from "../src/types";

// The standing notice of an operator's entry (Issue #417): shown
// with the school's name on every signed-in screen while the
// bootstrap carries the mark, and never otherwise.

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

const NOTICE = "運営者として入室中：開発用小学校";

function apiWith(extra: Partial<BootstrapData>): ScheduleApi {
  const api = createDevApi();
  return { ...api, getBootstrap: async () => ({ ...(await api.getBootstrap()), ...extra }) };
}

const entered = () => apiWith({ operatorEntry: true });

describe("the operator's entry notice", () => {
  it("stands over the table with the school's name, and stays on the settings page", async () => {
    render(<App api={entered()} initialAnchor="2026-11-15" />);
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "設定" }));
    expect(await screen.findByRole("button", { name: /表に戻る/ })).toBeInTheDocument();
    expect(screen.getAllByText(NOTICE)).toHaveLength(1);
  });

  it("stands on the screen of a school without tables", async () => {
    render(<App api={apiWith({ operatorEntry: true, views: [] })} />);
    expect(await screen.findByText(/まだ表がありません/)).toBeInTheDocument();
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
  });

  it("stands on the board and the one-day gantt", async () => {
    render(<BoardApp api={entered()} mode="today" />);
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    cleanup();
    render(<GanttApp api={entered()} initialDate="2026-11-17" />);
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
  });

  it("names the school by its id when the name did not arrive", async () => {
    render(<App api={apiWith({ operatorEntry: true, school: { id: "school-x", name: null } })} />);
    expect(await screen.findByText("運営者として入室中：school-x")).toBeInTheDocument();
  });

  it.each([
    ["false", { operatorEntry: false }],
    ["absent", {}],
  ])("draws nothing when the mark is %s", async (_, extra) => {
    render(<App api={apiWith(extra)} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    expect(screen.queryByText(/運営者として入室中/)).toBeNull();
    cleanup();
    render(<BoardApp api={apiWith(extra)} mode="today" />);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByText(/運営者として入室中/)).toBeNull();
    cleanup();
    render(<GanttApp api={apiWith(extra)} initialDate="2026-11-17" />);
    await screen.findByText(/不在のある人/);
    expect(screen.queryByText(/運営者として入室中/)).toBeNull();
  });
});
