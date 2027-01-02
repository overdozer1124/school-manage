import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(cleanup);
import { describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { ForbiddenError, UnauthorizedError, type ScheduleApi } from "../src/api";
import { createDevApi } from "../src/devAdapter";
import type { BootstrapData } from "../src/types";

// Screen tests (Issue #34): the L1 month table and the L2 week
// table drawn from the development adapter's preset data, the view
// switch and period movement, and the 401 / 403 handling of
// DESIGN-AUTH-TENANCY 4.8.
describe("schedule screen with the development adapter", () => {
  it("draws the L1 month table for November 2026 from the bus preset", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    // The month's rows: one per day, in date order.
    expect(await screen.findByText("開発用小学校")).toBeInTheDocument();
    // The sidebar's period names the school year and the
    // month as two words (Issues #242 / #252).
    const sidebar0 = document.querySelector(".app-sidebar");
    expect(sidebar0?.querySelector(".period-year-word")?.textContent).toBe("2026年度");
    expect(sidebar0?.querySelector(".period-word")?.textContent).toBe("11月");
    await waitFor(() => {
      expect(document.querySelectorAll("tbody tr")).toHaveLength(30);
    });
    const rows = document.querySelectorAll("tbody tr");
    expect(rows[0]?.getAttribute("data-date")).toBe("2026-11-01");
    expect(rows[29]?.getAttribute("data-date")).toBe("2026-11-30");
    // Preset columns and sample content.
    expect(screen.getByText("スクールバス")).toBeInTheDocument();
    expect(screen.getByText("授業参観")).toBeInTheDocument();
    // A value of several parts is drawn part by part (cellText.tsx),
    // so the whole value is the text of its wrapper.
    expect(
      screen.getAllByText(
        (_, el) =>
          el?.classList.contains("seg-text") === true &&
          el.textContent === "1～3年 14:30／4～6年 15:20",
      ).length,
    ).toBeGreaterThan(0);
    // The holiday is named in text, not only coloured.
    expect(screen.getByText(/文化の日/)).toBeInTheDocument();
    // The undecided section shows this month's and the year's.
    expect(screen.getByText("その月の未定")).toBeInTheDocument();
    expect(screen.getByText("作品展")).toBeInTheDocument();
    expect(screen.getByText("研究発表会")).toBeInTheDocument();
  });

  it("switches to the L2 two-week table and moves by weeks", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const viewTabs = screen.getByRole("group", { name: "表の切り替え" });
    fireEvent.click(within(viewTabs).getByRole("button", { name: "職員用週表（2週間）" }));
    await waitFor(() => {
      expect(document.querySelectorAll("tbody tr")).toHaveLength(14);
    });
    // The period word names the week's span (Issues #242 /
    // #252), in the sidebar as in the head.
    expect(document.querySelector(".app-sidebar .period-word")?.textContent).toBe("11/9〜11/22");
    fireEvent.click(screen.getAllByRole("button", { name: "次の週" })[0] as HTMLElement);
    await waitFor(() => {
      expect(document.querySelector(".app-sidebar .period-word")?.textContent).toBe("11/23〜12/6");
    });
    expect(document.querySelectorAll("tbody tr")).toHaveLength(14);
  });

  it("does not offer an archived view in the switcher, and opens on the first listed view", async () => {
    const api = createDevApi();
    await api.setViewArchived({ id: "view-month-staff", archived: true });
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const viewTabs = screen.getByRole("group", { name: "表の切り替え" });
    const buttons = within(viewTabs).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual([
      "職員用週表（2週間）",
      "職員用カレンダー",
      "職員用年間表",
      "保護者用月表",
      "生徒用月表",
      "職員用タイムライン",
      "職員用タイムライン（時限）",
      "部活動表",
    ]);
    expect(buttons[0]).toHaveAttribute("aria-current", "true");
    // The two-week table is what opens.
    await waitFor(() => {
      expect(document.querySelectorAll("tbody tr")).toHaveLength(14);
    });
  });

  it("moves by months in the L1 view", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    fireEvent.click(screen.getAllByRole("button", { name: "次の月" })[0] as HTMLElement);
    await waitFor(() => {
      expect(document.querySelector(".app-sidebar .period-word")?.textContent).toBe("12月");
    });
    expect(document.querySelectorAll("tbody tr")).toHaveLength(31);
  });

  it("gives the sidebar the common button classes (Issues #169, #176)", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    // The duty button waits for the range, like the table does.
    await waitFor(() => {
      expect(document.querySelectorAll("tbody tr")).toHaveLength(30);
    });
    // The sidebar's buttons all carry .btn; the table screen
    // has no primary button, and the logout is the quiet kind.
    // The period's steps stand in the head too, so they are
    // read within the sidebar.
    const sidebar0 = document.querySelector(".app-sidebar") as HTMLElement;
    for (const name of ["前の月", "次の月"]) {
      expect(within(sidebar0).getByRole("button", { name })).toHaveClass("btn");
    }
    for (const name of ["確認待ち", "設定", "発行・印刷"]) {
      expect(screen.getByRole("button", { name })).toHaveClass("btn");
    }
    expect(screen.getByRole("button", { name: /^当番・競合/ })).toHaveClass("btn");
    expect(screen.getByRole("button", { name: "ログアウト" })).toHaveClass("btn", "btn-quiet");
    // The membership link is a link wearing the button's look.
    expect(screen.getByRole("link", { name: "所属の管理" })).toHaveClass("btn");
    // Nothing in the sidebar keeps the browser's own button look.
    const sidebar = document.querySelector(".app-sidebar");
    expect(sidebar).not.toBeNull();
    for (const button of sidebar?.querySelectorAll("button") ?? []) {
      expect(button).toHaveClass("btn");
    }
  });
});

describe("day entry order (Issues #178 and #228)", () => {
  const cellLines = (date: string): string[] => {
    const row = document.querySelector(`tbody tr[data-date="${date}"]`);
    const cell = row?.querySelector(".entry-cell");
    return [...(cell?.querySelectorAll(".entry-line") ?? [])].map((li) => li.textContent ?? "");
  };

  const openPanel = async (date: string): Promise<void> => {
    const row = document.querySelector(`tbody tr[data-date="${date}"]`);
    const cell = row?.querySelector(".entry-cell");
    fireEvent.click(cell?.closest("td") as HTMLElement);
    fireEvent.click(await screen.findByRole("button", { name: "並べ替え" }));
    expect(screen.getByRole("dialog", { name: "行の並び順" })).toBeInTheDocument();
  };

  it("keeps clock-timed lines in start-time order, ahead of the saved order, and unmovable in the panel", async () => {
    const api = createDevApi();
    // 2026-11-10 holds two clock-timed events. Seed a saved
    // order naming them in reverse time order: the clock
    // still wins (Issue #228).
    const range = await api.getRange({
      from: "2026-11-10",
      to: "2026-11-10",
      viewId: "view-month-staff",
    });
    const events = range.days[0]?.events ?? [];
    const idOf = (title: string): string =>
      events.find((event) => event["title"] === title)?.["id"] as string;
    await api.setDayEntryOrder({
      date: "2026-11-10",
      entries: [
        { kind: "event", id: idOf("学年会議") },
        { kind: "event", id: idOf("研究授業") },
      ],
    });
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    await waitFor(() => {
      expect(cellLines("2026-11-10")).toEqual(["09:00〜10:30 研究授業", "10:00〜11:00 学年会議"]);
    });
    // In the panel the timed lines stand dimmed at the head,
    // their move buttons disabled, under the note that timed
    // entries stand in time order.
    await openPanel("2026-11-10");
    expect(screen.getByText(/時刻つきの予定は、時刻の順に並びます/)).toBeInTheDocument();
    const dialog = screen.getByRole("dialog", { name: "行の並び順" });
    expect(dialog.querySelectorAll(".sidebar-order-row.timed")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "10:00〜11:00 学年会議を上へ" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "09:00〜10:30 研究授業を下へ" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "保存する" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "行の並び順" })).not.toBeInTheDocument();
    });
    // The re-read range still shows the time order.
    await waitFor(() => {
      expect(cellLines("2026-11-10")).toEqual(["09:00〜10:30 研究授業", "10:00〜11:00 学年会議"]);
    });
  });

  it("reorders untimed lines in the panel and reads the new order back", async () => {
    const api = createDevApi();
    const untimed = (id: string, title: string) => ({
      event: {
        id,
        kind: "event",
        kindLabel: null,
        title,
        datePrecision: "day",
        startsOn: "2026-11-20",
        endsOn: "2026-11-20",
        time: null,
        locationId: null,
        locationText: null,
        description: null,
        certainty: "confirmed",
        visibility: "staff_only",
        targets: [],
        impacts: [],
        assignees: [],
      },
    });
    await api.createEvent(untimed("ev-order-a", "準備A"));
    await api.createEvent(untimed("ev-order-b", "準備B"));
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    await waitFor(() => {
      expect(cellLines("2026-11-20")).toEqual(["準備A", "準備B"]);
    });
    await openPanel("2026-11-20");
    // Move the second line up, then save.
    fireEvent.click(screen.getByRole("button", { name: "準備Bを上へ" }));
    fireEvent.click(screen.getByRole("button", { name: "保存する" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "行の並び順" })).not.toBeInTheDocument();
    });
    // The re-read range shows the saved order.
    await waitFor(() => {
      expect(cellLines("2026-11-20")).toEqual(["準備B", "準備A"]);
    });
  });

  it("stands an untimed line below the timed ones, whatever the saved order says", async () => {
    const api = createDevApi();
    // 2026-11-16 holds three clock-timed events; add one
    // untimed event and seed a saved order that names the
    // untimed one first and the timed ones reversed.
    await api.createEvent({
      event: {
        id: "ev-order-memo",
        kind: "event",
        kindLabel: null,
        title: "連絡メモ",
        datePrecision: "day",
        startsOn: "2026-11-16",
        endsOn: "2026-11-16",
        time: null,
        locationId: null,
        locationText: null,
        description: null,
        certainty: "confirmed",
        visibility: "staff_only",
        targets: [],
        impacts: [],
        assignees: [],
      },
    });
    const range = await api.getRange({
      from: "2026-11-16",
      to: "2026-11-16",
      viewId: "view-month-staff",
    });
    const events = range.days[0]?.events ?? [];
    const idOf = (title: string): string =>
      events.find((event) => event["title"] === title)?.["id"] as string;
    await api.setDayEntryOrder({
      date: "2026-11-16",
      entries: [
        { kind: "event", id: idOf("連絡メモ") },
        { kind: "event", id: idOf("職員会議") },
        { kind: "event", id: idOf("朝会") },
        { kind: "event", id: idOf("打ち合わせ") },
      ],
    });
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    await waitFor(() => {
      expect(cellLines("2026-11-16")).toEqual([
        "08:30〜08:50 朝会",
        "08:40〜09:30 打ち合わせ",
        "15:30〜16:30 職員会議",
        "連絡メモ",
      ]);
    });
  });
});

describe("the left sidebar (Issue #176)", () => {
  const sidebarItemTexts = () =>
    [...document.querySelectorAll(".sidebar-items > *")].map((el) => el.textContent ?? "");

  const openApp = async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    await waitFor(() => {
      expect(document.querySelectorAll("tbody tr")).toHaveLength(30);
    });
  };

  it("stands everything the top rows held, school name and period included", async () => {
    await openApp();
    expect(document.querySelector(".app-header")).toBeNull();
    const sidebar = document.querySelector(".app-sidebar");
    expect(sidebar).not.toBeNull();
    expect(sidebar?.querySelector(".sidebar-school")?.textContent).toBe("開発用小学校");
    // The period stands in the sidebar now, not above the table:
    // the school-year word and the month word (Issues #242/#252).
    expect(sidebar?.querySelector(".period-year-word")?.textContent).toBe("2026年度");
    expect(sidebar?.querySelector(".period-word")?.textContent).toBe("11月");
    for (const name of ["確認待ち", "設定", "発行・印刷", "ログアウト"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    // The sidebar's period carries the head move's own buttons
    // (the table's head carries them too, so these are read
    // within the sidebar).
    for (const name of ["前の月", "次の月", "今日"]) {
      expect(within(sidebar as HTMLElement).getByRole("button", { name })).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: /^当番・競合/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "所属の管理" })).toBeInTheDocument();
    expect(sidebarItemTexts()).toHaveLength(8);
    localStorage.clear();
  });

  it("reorders from the panel, keeps the order across a reload, and resets", async () => {
    await openApp();
    const before = sidebarItemTexts();
    expect(before[0]).toContain("期間");
    fireEvent.click(screen.getByRole("button", { name: "並びを変える" }));
    // Move the period move down one: the undo pair takes the top.
    fireEvent.click(screen.getByRole("button", { name: "期間の移動を下へ" }));
    const after = sidebarItemTexts();
    expect(after[0]).toContain("元に戻す");
    expect(after[1]).toContain("期間");
    expect(JSON.parse(localStorage.getItem("schedule.sidebarOrder") ?? "[]")).toEqual([
      "undo",
      "period",
      "tasks",
      "duties",
      "pending",
      "publish",
      "settings",
      "members",
    ]);
    // A fresh mount reads the saved order back.
    cleanup();
    await openApp();
    expect(sidebarItemTexts()[0]).toContain("元に戻す");
    // The reset restores the standard order.
    fireEvent.click(screen.getByRole("button", { name: "並びを変える" }));
    fireEvent.click(screen.getByRole("button", { name: "標準の並びに戻す" }));
    expect(sidebarItemTexts()[0]).toContain("期間");
    localStorage.clear();
  });

  it("a saved order with unknown and missing ids still shows every item", async () => {
    localStorage.setItem("schedule.sidebarOrder", JSON.stringify(["settings", "bogus", "view"]));
    await openApp();
    const texts = sidebarItemTexts();
    expect(texts).toHaveLength(8);
    expect(texts[0]).toContain("設定");
    // The ids the save predates stand after the saved ones —
    // except the undo pair, which a save without it gets in
    // its standard place, second from the top. This save has
    // no period move to follow, so the pair stands ahead of
    // the appended period move (Issue #243).
    expect(texts[1]).toContain("元に戻す");
    expect(texts[2]).toContain("期間");
    expect(texts[7]).toContain("所属の管理");
    // The insert is written back, so it happens only once.
    expect(JSON.parse(localStorage.getItem("schedule.sidebarOrder") ?? "[]")).toEqual([
      "settings",
      "undo",
      "period",
      "tasks",
      "duties",
      "pending",
      "publish",
      "members",
    ]);
    localStorage.clear();
  });

  it("puts the pair right after a period move saved away from its standard place (Issue #243)", async () => {
    // The save carries the period move, but last among the
    // saved ids rather than first: the pair follows the
    // period move where the save actually put it.
    localStorage.setItem("schedule.sidebarOrder", JSON.stringify(["settings", "duties", "period"]));
    await openApp();
    const texts = sidebarItemTexts();
    expect(texts).toHaveLength(8);
    expect(texts[0]).toContain("設定");
    expect(texts[1]).toContain("当番");
    expect(texts[2]).toContain("期間");
    expect(texts[3]).toContain("元に戻す");
    expect(JSON.parse(localStorage.getItem("schedule.sidebarOrder") ?? "[]")).toEqual([
      "settings",
      "duties",
      "period",
      "undo",
      "tasks",
      "pending",
      "publish",
      "members",
    ]);
    localStorage.clear();
  });

  it("stands the undo pair in the order panel as one row, and moves it as one (Issue #243)", async () => {
    await openApp();
    // The pair stands second in the standard order, right
    // after the period move, in the items themselves.
    const before = sidebarItemTexts();
    expect(before[1]).toContain("元に戻す");
    expect(before[1]).toContain("やり直す");
    fireEvent.click(screen.getByRole("button", { name: "並びを変える" }));
    const rowLabels = [...document.querySelectorAll(".sidebar-order-label")].map(
      (el) => el.textContent,
    );
    expect(rowLabels).toEqual([
      "期間の移動",
      "元に戻す・やり直す",
      "タスク",
      "当番・競合",
      "確認待ち",
      "発行・印刷",
      "設定",
      "所属の管理",
    ]);
    // Moving the one row moves both buttons together.
    fireEvent.click(screen.getByRole("button", { name: "元に戻す・やり直すを下へ" }));
    const after = sidebarItemTexts();
    expect(after[1]).toContain("タスク");
    expect(after[2]).toContain("元に戻す");
    expect(JSON.parse(localStorage.getItem("schedule.sidebarOrder") ?? "[]")).toEqual([
      "period",
      "tasks",
      "undo",
      "duties",
      "pending",
      "publish",
      "settings",
      "members",
    ]);
    localStorage.clear();
  });

  it("keeps the place a reader chose for the pair on the next open (Issue #243)", async () => {
    // A save that already carries the pair — here at the end —
    // is the reader's own choice: no second insert moves it.
    localStorage.setItem(
      "schedule.sidebarOrder",
      JSON.stringify(["period", "duties", "pending", "publish", "settings", "members", "undo"]),
    );
    await openApp();
    const texts = sidebarItemTexts();
    expect(texts).toHaveLength(8);
    expect(texts[6]).toContain("元に戻す");
    localStorage.clear();
  });

  it("offers a Viewer no undo pair, in the items or the order panel (Issue #243)", async () => {
    const base = createDevApi();
    const api: ScheduleApi = {
      ...base,
      getBootstrap: async () => {
        const bootstrap = await base.getBootstrap();
        return { ...bootstrap, role: "Viewer", permissions: ["view.read"] };
      },
    };
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    expect(screen.queryByRole("button", { name: "元に戻す" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "やり直す" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "並びを変える" }));
    const rowLabels = [...document.querySelectorAll(".sidebar-order-label")].map(
      (el) => el.textContent,
    );
    expect(rowLabels).not.toContain("元に戻す・やり直す");
    localStorage.clear();
  });

  it("switches between pinned and auto-hide, and keeps the choice", async () => {
    await openApp();
    const sidebar = document.querySelector(".app-sidebar");
    expect(sidebar?.classList.contains("is-overlay")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "常に出す" }));
    expect(localStorage.getItem("schedule.sidebarMode")).toBe("auto");
    expect(sidebar?.classList.contains("is-overlay")).toBe(true);
    expect(sidebar?.classList.contains("is-open")).toBe(false);
    // The edge strip is offered, and focusing into the sidebar
    // opens it; Escape closes it again.
    expect(screen.getByRole("button", { name: "メニューを開く" })).toBeInTheDocument();
    fireEvent.focus(screen.getByRole("button", { name: "ログアウト" }));
    expect(sidebar?.classList.contains("is-open")).toBe(true);
    fireEvent.keyDown(sidebar as Element, { key: "Escape" });
    expect(sidebar?.classList.contains("is-open")).toBe(false);
    // A fresh mount keeps the auto choice.
    cleanup();
    await openApp();
    expect(document.querySelector(".app-sidebar")?.classList.contains("is-overlay")).toBe(true);
    localStorage.clear();
  });

  it("overlays the sidebar on a narrow screen, whatever the saved preference (Issue #176 review)", async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("767px"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    try {
      await openApp();
      // Nothing is saved (the default is pinned), yet the layout
      // is the overlay one: a phone's width leaves the table its
      // full measure, and the edge handle stands.
      expect(document.querySelector(".app-layout")?.classList.contains("is-auto")).toBe(true);
      expect(document.querySelector(".app-sidebar")?.classList.contains("is-overlay")).toBe(true);
      expect(screen.getByRole("button", { name: "メニューを開く" })).toBeInTheDocument();
      // The pin toggle is a wide-screen choice; it is not
      // offered on a narrow screen.
      expect(screen.queryByRole("button", { name: /常に出す|自動で隠す/ })).not.toBeInTheDocument();
      // Opened with the handle, a press outside the sidebar
      // closes it again: touch has no mouseleave and no Esc
      // (Issue #176 review).
      fireEvent.click(screen.getByRole("button", { name: "メニューを開く" }));
      expect(document.querySelector(".app-sidebar")?.classList.contains("is-open")).toBe(true);
      fireEvent.pointerDown(document.querySelector(".app-content") as Element);
      expect(document.querySelector(".app-sidebar")?.classList.contains("is-open")).toBe(false);
    } finally {
      window.matchMedia = original;
    }
  });

  it("keeps the overlay sidebar open while its own period list is pressed (Issue #242 review)", async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("767px"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    try {
      await openApp();
      fireEvent.click(screen.getByRole("button", { name: "メニューを開く" }));
      const sidebar = document.querySelector(".app-sidebar") as HTMLElement;
      expect(sidebar.classList.contains("is-open")).toBe(true);
      // The sidebar's own period move: open its month list.
      // The list stands at the document root (PeriodNav's
      // portal), not inside the sidebar.
      fireEvent.click(within(sidebar).getByRole("button", { name: "11月、表示する月を選ぶ" }));
      const list = screen.getByRole("group", { name: "表示する月を選ぶ" });
      // A press on the list's head — no button there — is a
      // press inside the sidebar's own business: the
      // sidebar's outside-press close once read it as a
      // press outside, closed the sidebar, and left the
      // list floating alone on the screen.
      fireEvent.pointerDown(list.querySelector(".period-picker-year") as Element);
      expect(sidebar.classList.contains("is-open")).toBe(true);
      expect(screen.getByRole("group", { name: "表示する月を選ぶ" })).toBeTruthy();
      // Nor does the pointer resting on the list — outside
      // the sidebar's own box, the list standing at the
      // document root — run the sidebar's leave-and-close
      // timer out from under it.
      fireEvent.mouseLeave(sidebar);
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(sidebar.classList.contains("is-open")).toBe(true);
      expect(screen.getByRole("group", { name: "表示する月を選ぶ" })).toBeTruthy();
      // A press on a month itself, pointer down first as a
      // real press goes, picks it, and the sidebar stands.
      const pick = within(list).getByRole("button", { name: "7月" });
      fireEvent.pointerDown(pick);
      fireEvent.click(pick);
      expect(screen.queryByRole("group", { name: "表示する月を選ぶ" })).toBeNull();
      expect(sidebar.classList.contains("is-open")).toBe(true);
      expect(within(sidebar).getByRole("button", { name: "7月、表示する月を選ぶ" })).toBeTruthy();
    } finally {
      window.matchMedia = original;
    }
    localStorage.clear();
  });
});

describe("the folded sidebar rail (Issue #227)", () => {
  afterEach(() => localStorage.clear());

  const openApp = async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    await waitFor(() => {
      expect(document.querySelectorAll("tbody tr")).toHaveLength(30);
    });
  };

  const fold = async () => {
    fireEvent.click(screen.getByRole("button", { name: "メニューを折りたたむ" }));
    await waitFor(() => {
      expect(document.querySelector(".app-sidebar")?.classList.contains("is-rail")).toBe(true);
    });
  };

  it("folds and unfolds from the button at the top, and keeps the choice", async () => {
    await openApp();
    expect(localStorage.getItem("schedule.sidebarRail")).toBeNull();
    await fold();
    expect(localStorage.getItem("schedule.sidebarRail")).toBe("rail");
    // The school name gives its place to its first letter's disc,
    // and the same place now offers the way back.
    expect(document.querySelector(".sidebar-school")).toBeNull();
    expect(screen.getByRole("img", { name: "開発用小学校" })).toHaveTextContent("開");
    expect(screen.getByRole("button", { name: "メニューを展開する" })).toBeInTheDocument();
    // A fresh mount opens folded, as the device saved: the
    // school name is the mark's name there, not a text.
    cleanup();
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByRole("img", { name: "開発用小学校" });
    await waitFor(() => {
      expect(document.querySelectorAll("tbody tr")).toHaveLength(30);
    });
    expect(document.querySelector(".app-sidebar")?.classList.contains("is-rail")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "メニューを展開する" }));
    await waitFor(() => {
      expect(document.querySelector(".app-sidebar")?.classList.contains("is-rail")).toBe(false);
    });
    expect(localStorage.getItem("schedule.sidebarRail")).toBe("full");
    expect(screen.getByText("開発用小学校")).toBeInTheDocument();
    localStorage.clear();
  });

  it("names every rail item, and says the name in a tooltip on hover and on focus", async () => {
    await openApp();
    await fold();
    for (const name of [
      "期間",
      "元に戻す",
      "やり直す",
      "確認待ち",
      "発行・印刷",
      "設定",
      "並びを変える",
    ]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: "表の切り替え" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "所属の管理" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^当番・競合/ })).toBeInTheDocument();
    // The words are gone from the rail itself: nothing but the
    // period's short word is text there.
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    // Hover names the item at once, in the app's own tooltip.
    const publish = screen.getByRole("button", { name: "発行・印刷" });
    fireEvent.mouseEnter(publish);
    expect(document.querySelector(".sidebar-tooltip")?.textContent).toBe("発行・印刷");
    fireEvent.mouseLeave(publish);
    expect(document.querySelector(".sidebar-tooltip")).toBeNull();
    // Focus names it too, for the keyboard reader.
    fireEvent.focus(screen.getByRole("button", { name: "設定" }));
    expect(document.querySelector(".sidebar-tooltip")?.textContent).toBe("設定");
    fireEvent.blur(screen.getByRole("button", { name: "設定" }));
    expect(document.querySelector(".sidebar-tooltip")).toBeNull();
    localStorage.clear();
  });

  it("carries the duty warning count on the icon's corner", async () => {
    await openApp();
    await fold();
    const duties = screen.getByRole("button", { name: /^当番・競合/ });
    const named = duties.getAttribute("aria-label")?.match(/警告(\d+)件/);
    if (named) {
      expect(document.querySelector(".rail-count")?.textContent).toBe(named[1]);
    } else {
      expect(document.querySelector(".rail-count")).toBeNull();
    }
    localStorage.clear();
  });

  it("switches views from the bottom tabs, with no view switch in the rail (#304)", async () => {
    await openApp();
    await fold();
    expect(screen.queryByRole("button", { name: "表の切り替え" })).not.toBeInTheDocument();
    const viewTabs = screen.getByRole("group", { name: "表の切り替え" });
    const weekTab = within(viewTabs).getByRole("button", { name: "職員用週表（2週間）" });
    fireEvent.click(weekTab);
    await waitFor(() => {
      expect(document.querySelectorAll("tbody tr")).toHaveLength(14);
    });
    expect(weekTab).toHaveAttribute("aria-current", "true");
    localStorage.clear();
  });

  it("steps the period from the rail, and shows the full label in its fly-out", async () => {
    await openApp();
    await fold();
    expect(document.querySelector(".rail-period-text")?.textContent).toBe("11月");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    await waitFor(() => {
      expect(document.querySelector(".rail-period-text")?.textContent).toBe("12月");
    });
    fireEvent.click(screen.getByRole("button", { name: "期間" }));
    const flyout = document.querySelector(".sidebar-flyout");
    expect(flyout?.querySelector(".period-year-word")?.textContent).toBe("2026年度");
    expect(flyout?.querySelector(".period-word")?.textContent).toBe("12月");
    // The fly-out's own stepper moves the same period.
    const flyoutNext = [...(flyout?.querySelectorAll("button") ?? [])].find(
      (b) => b.getAttribute("aria-label") === "次の月",
    );
    fireEvent.click(flyoutNext as HTMLElement);
    await waitFor(() => {
      expect(flyout?.querySelector(".period-word")?.textContent).toBe("1月");
    });
    // January 2027 still stands in the 2026 school year.
    expect(flyout?.querySelector(".period-year-word")?.textContent).toBe("2026年度");
    // Escape closes the fly-out.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.querySelector(".sidebar-flyout")).toBeNull();
    localStorage.clear();
  });

  it("closes the fly-out's period list first on Escape, and returns the focus in steps", async () => {
    await openApp();
    await fold();
    const railPeriod = screen.getByRole("button", { name: "期間" });
    fireEvent.click(railPeriod);
    const flyout = document.querySelector(".sidebar-flyout") as HTMLElement;
    expect(flyout).not.toBeNull();
    const monthToggle = within(flyout).getByRole("button", {
      name: "11月、表示する月を選ぶ",
    });
    fireEvent.click(monthToggle);
    // The list stands at the document root, not inside the
    // fly-out (PeriodNav's portal, Issue #242 review), so it
    // is looked up on the screen, not within the fly-out.
    const list = screen.getByRole("group", { name: "表示する月を選ぶ" });
    expect(list).toBeTruthy();
    // The first Escape closes the list alone: the fly-out
    // stands, and the focus is back on the list's button.
    fireEvent.keyDown(within(list).getByRole("button", { name: "4月" }), { key: "Escape" });
    expect(screen.queryByRole("group", { name: "表示する月を選ぶ" })).toBeNull();
    expect(document.querySelector(".sidebar-flyout")).not.toBeNull();
    expect(document.activeElement).toBe(monthToggle);
    // The second Escape closes the fly-out itself, and the
    // focus goes back to the rail's period button.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.querySelector(".sidebar-flyout")).toBeNull();
    expect(document.activeElement).toBe(railPeriod);
    localStorage.clear();
  });

  it("returns the focus to the rail's period button after a pick in the fly-out", async () => {
    await openApp();
    await fold();
    const railPeriod = screen.getByRole("button", { name: "期間" });
    fireEvent.click(railPeriod);
    const flyout = document.querySelector(".sidebar-flyout") as HTMLElement;
    fireEvent.click(within(flyout).getByRole("button", { name: "11月、表示する月を選ぶ" }));
    fireEvent.click(
      // The list stands at the document root (PeriodNav's
      // portal, Issue #242 review), not inside the fly-out.
      within(screen.getByRole("group", { name: "表示する月を選ぶ" })).getByRole("button", {
        name: "12月",
      }),
    );
    expect(document.querySelector(".sidebar-flyout")).toBeNull();
    expect(document.activeElement).toBe(railPeriod);
    localStorage.clear();
  });

  it("picks a month in the fly-out's list under a real press, pointer down first", async () => {
    await openApp();
    await fold();
    const railPeriod = screen.getByRole("button", { name: "期間" });
    fireEvent.click(railPeriod);
    const flyout = document.querySelector(".sidebar-flyout") as HTMLElement;
    fireEvent.click(within(flyout).getByRole("button", { name: "11月、表示する月を選ぶ" }));
    const pick = within(screen.getByRole("group", { name: "表示する月を選ぶ" })).getByRole(
      "button",
      { name: "12月" },
    );
    // A real press begins with pointerdown: the fly-out's
    // outside-press close once read the list — standing at
    // the document root, outside the fly-out — as a press
    // outside, and closed the fly-out and the list before
    // the click could land, so the pick never happened
    // (Issue #242 review). fireEvent.click alone, sending
    // no pointerdown, never showed it.
    fireEvent.pointerDown(pick);
    expect(document.querySelector(".sidebar-flyout")).not.toBeNull();
    expect(screen.getByRole("group", { name: "表示する月を選ぶ" })).toBeTruthy();
    fireEvent.click(pick);
    // The pick lands, and closes the fly-out as a pick does.
    expect(document.querySelector(".sidebar-flyout")).toBeNull();
    expect(document.querySelector(".rail-period-text")?.textContent).toBe("12月");
    expect(document.activeElement).toBe(railPeriod);
    localStorage.clear();
  });

  it("opens the reorder panel from the rail, and the saved order rules the rail too", async () => {
    await openApp();
    await fold();
    const railLabels = () =>
      [...document.querySelectorAll(".sidebar-items .rail-btn")].map((el) =>
        el.getAttribute("aria-label"),
      );
    expect(railLabels()[0]).toBe("期間");
    fireEvent.click(screen.getByRole("button", { name: "並びを変える" }));
    fireEvent.click(screen.getByRole("button", { name: "期間の移動を下へ" }));
    expect(railLabels()[0]).toBe("元に戻す");
    expect(railLabels()[1]).toBe("やり直す");
    expect(railLabels()[2]).toBe("期間");
    localStorage.clear();
  });

  it("logs out from the user menu at the rail's foot", async () => {
    const base = createDevApi();
    const logout = vi.fn(async () => {});
    const onLogout = vi.fn();
    render(<App api={{ ...base, logout }} initialAnchor="2026-11-15" onLogout={onLogout} />);
    await screen.findByText("開発用小学校");
    await fold();
    // The reader's mark stands at the foot, initial letter first.
    fireEvent.click(screen.getByRole("button", { name: "利用者メニュー" }));
    const flyout = document.querySelector(".sidebar-flyout");
    expect(flyout?.querySelector(".flyout-user")?.textContent).toBe("田中先生 さん");
    // One school only: no school switch is offered.
    expect(flyout?.textContent).not.toContain("学校を選び直す");
    fireEvent.click(screen.getByRole("button", { name: "ログアウト" }));
    await waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onLogout).toHaveBeenCalledTimes(1));
    localStorage.clear();
  });

  // Issue #414: the fly-outs open downwards from their button,
  // and the user menu's stands at the rail's foot. jsdom lays
  // nothing out, so the button's place and the fly-out's height
  // are given here.
  describe("keeps the fly-outs inside the screen", () => {
    const MARGIN = 8;
    const originalHeight = window.innerHeight;
    const setScreenHeight = (height: number) => {
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        writable: true,
        value: height,
      });
    };

    afterEach(() => {
      vi.restoreAllMocks();
      setScreenHeight(originalHeight);
      localStorage.clear();
    });

    const openFlyout = async (
      name: string,
      at: { screen: number; buttonTop: number; height: number },
    ) => {
      setScreenHeight(at.screen);
      vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
        this: HTMLElement,
      ) {
        return this.classList.contains("sidebar-flyout") ? at.height : 0;
      });
      await openApp();
      await fold();
      const button = screen.getByRole("button", { name });
      vi.spyOn(button, "getBoundingClientRect").mockReturnValue(
        new DOMRect(8, at.buttonTop, 40, 40),
      );
      fireEvent.click(button);
      const flyout = document.querySelector<HTMLElement>(".sidebar-flyout");
      expect(flyout).not.toBeNull();
      return flyout as HTMLElement;
    };

    it.each(["利用者メニュー", "期間"])("pulls %s up from the bottom edge", async (name) => {
      const flyout = await openFlyout(name, { screen: 700, buttonTop: 650, height: 120 });
      const top = parseFloat(flyout.style.top);
      expect(top + 120).toBe(700 - MARGIN);
      // Only the height moves: it still stands at the button's side.
      expect(flyout.style.left).toBe("56px");
    });

    it("leaves a fly-out that fits level with its button", async () => {
      const flyout = await openFlyout("期間", { screen: 700, buttonTop: 100, height: 120 });
      expect(flyout.style.top).toBe("100px");
    });

    it("keeps the top on the screen when the fly-out is taller than it", async () => {
      const flyout = await openFlyout("利用者メニュー", {
        screen: 100,
        buttonTop: 60,
        height: 120,
      });
      expect(flyout.style.top).toBe(`${MARGIN}px`);
    });

    it("follows the window when it shrinks under an open fly-out", async () => {
      const flyout = await openFlyout("利用者メニュー", {
        screen: 700,
        buttonTop: 500,
        height: 120,
      });
      expect(flyout.style.top).toBe("500px");
      setScreenHeight(400);
      fireEvent(window, new Event("resize"));
      expect(parseFloat(flyout.style.top) + 120).toBe(400 - MARGIN);
    });
  });

  it("keeps the pin toggle's work in the rail", async () => {
    await openApp();
    await fold();
    fireEvent.click(screen.getByRole("button", { name: "常に出す" }));
    expect(localStorage.getItem("schedule.sidebarMode")).toBe("auto");
    const sidebar = document.querySelector(".app-sidebar");
    expect(sidebar?.classList.contains("is-overlay")).toBe(true);
    expect(sidebar?.classList.contains("is-rail")).toBe(true);
    localStorage.clear();
  });

  it("never folds on a narrow screen, whatever the device saved", async () => {
    localStorage.setItem("schedule.sidebarRail", "rail");
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("767px"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    try {
      await openApp();
      expect(document.querySelector(".app-sidebar")?.classList.contains("is-rail")).toBe(false);
      expect(
        screen.queryByRole("button", { name: /メニューを折りたたむ|メニューを展開する/ }),
      ).not.toBeInTheDocument();
      // The saved fold itself is untouched, for the wide screen.
      expect(localStorage.getItem("schedule.sidebarRail")).toBe("rail");
    } finally {
      window.matchMedia = original;
    }
    localStorage.clear();
  });
});

describe("401 / 403 handling", () => {
  const failingApi = (error: Error): ScheduleApi => {
    const fail = async (): Promise<never> => {
      throw error;
    };
    return {
      getBootstrap: fail,
      logout: fail,
      getSummary: fail,
      getRange: fail,
      createEvent: fail,
      updateEvent: fail,
      deleteEvent: fail,
      createAbsence: fail,
      updateAbsence: fail,
      deleteAbsence: fail,
      setDailyValue: fail,
      deleteDailyValue: fail,
      getEventValues: fail,
      setEventValues: fail,
      previewRotation: fail,
      applyRotation: fail,
      rebuildDutyAssignments: fail,
      proposeDutyChange: fail,
      applyDutyChange: fail,
      declineDutyChange: fail,
      getDutyChanges: fail,
      getDutyConflicts: fail,
      waiveConflict: fail,
      getDutyChangeCandidates: fail,
      getDefinitions: fail,
      upsertItemDefinition: fail,
      deleteItemDefinition: fail,
      upsertTargetGroup: fail,
      deleteTargetGroup: fail,
      upsertTarget: fail,
      deleteTarget: fail,
      upsertLocation: fail,
      deleteLocation: fail,
      upsertBadgeDefinition: fail,
      getBadgeUsage: fail,
      deleteBadgeDefinition: fail,
      saveSettings: fail,
      applyPreset: fail,
      applyStandardSetup: fail,
      upsertViewDefinition: fail,
      updateViewColumnWidth: fail,
      updateViewDateColumnWidth: fail,
      deleteViewDefinition: fail,
      setViewArchived: fail,
      setViewMonthNote: fail,
      setDayEntryOrder: fail,
      upsertDutyDefinition: fail,
      deleteDutyDefinition: fail,
      upsertKindTemplate: fail,
      deleteKindTemplate: fail,
      applyDefaultKindTemplates: fail,
      getMasters: fail,
      createMaster: fail,
      updateMaster: fail,
      deleteMaster: fail,
      getPendingAbsences: fail,
      confirmAbsence: fail,
      getPendingEvents: fail,
      confirmEvent: fail,
      createPublication: fail,
      getPublications: fail,
      getPublication: fail,
      updatePublication: fail,
      cancelPublication: fail,
      getPublicationDiff: fail,
      createPublicViewToken: fail,
      getPublicViewTokens: fail,
      revokePublicViewToken: fail,
      getSubdivisions: fail,
      createSubdivision: fail,
      updateSubdivision: fail,
      deleteSubdivision: fail,
      applyDefaultSubdivisions: fail,
      getRoleReassignments: fail,
      applyRoleReassignments: fail,
    };
  };

  it("a 401 hands off to the platform login instead of showing the table", async () => {
    const onUnauthorized = vi.fn();
    render(<App api={failingApi(new UnauthorizedError())} onUnauthorized={onUnauthorized} />);
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("権限がありません")).not.toBeInTheDocument();
  });

  it("a 403 shows 「権限がありません」 and does not hand off to the login", async () => {
    const onUnauthorized = vi.fn();
    render(<App api={failingApi(new ForbiddenError())} onUnauthorized={onUnauthorized} />);
    expect(await screen.findByText("権限がありません")).toBeInTheDocument();
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("a 403 shows the server's own wording for the refusal (Issue #131)", async () => {
    const wording =
      "この学校では、行事予定を使う役割が割り当てられていません。学校の管理者に相談してください。";
    render(<App api={failingApi(new ForbiddenError(wording))} />);
    expect(await screen.findByText(wording)).toBeInTheDocument();
  });

  it("offers the membership administration link only to a school administrator (Issue #130)", async () => {
    // The development adapter's user administers the school.
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const link = screen.getByRole("link", { name: "所属の管理" });
    expect(link).toHaveAttribute("href", "/platform/login?members=1");

    cleanup();

    // The same screens without the administrator standing: the
    // link is not offered (the platform checks again regardless).
    const inner = createDevApi();
    const api: ScheduleApi = {
      ...inner,
      getBootstrap: async () => ({ ...(await inner.getBootstrap()), isSchoolAdmin: false }),
    };
    render(<App api={api} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    expect(screen.queryByRole("link", { name: "所属の管理" })).not.toBeInTheDocument();
  });
});

describe("the way to the school's timetable (Issue #371)", () => {
  const NAME = "時間割表（新しいタブで開く）";
  const openWith = async (overrides: Partial<BootstrapData>, api = createDevApi()) => {
    render(
      <App
        api={{
          ...api,
          getBootstrap: async () => ({ ...(await api.getBootstrap()), ...overrides }),
        }}
        initialAnchor="2026-11-15"
      />,
    );
    await screen.findByRole("button", { name: "設定" });
  };

  it("opens the session's own school's timetable in a new tab", async () => {
    // The person belongs to two schools; the one this session is
    // at names the address, whichever comes first in the list.
    await openWith({
      schools: [
        { schoolId: "other", name: "別の学校", slug: "other-school" },
        { schoolId: "dev-school", name: "開発用小学校", slug: "kaihatsu" },
      ],
    });
    const link = screen.getByRole("link", { name: NAME });
    expect(link).toHaveAttribute("href", "/kaihatsu/timetable/");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("stays through a view switch, and in the folded rail with its name in the tooltip", async () => {
    await openWith({});
    for (const name of ["職員用カレンダー", "職員用タイムライン"]) {
      const tab = screen.getByRole("button", { name });
      fireEvent.click(tab);
      await waitFor(() => expect(tab).toHaveAttribute("aria-current", "true"));
      expect(screen.getByRole("link", { name: NAME })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("button", { name: "メニューを折りたたむ" }));
    const link = screen.getByRole("link", { name: NAME });
    expect(link).toHaveClass("rail-btn");
    expect(link).toHaveAttribute("href", "/dev-school/timetable/");
    expect(link).toHaveAttribute("target", "_blank");
    fireEvent.mouseEnter(link);
    expect(document.querySelector(".sidebar-tooltip")?.textContent).toBe(NAME);
    localStorage.clear();
  });

  it("is offered to a Viewer too", async () => {
    render(<App api={createDevApi({ role: "Viewer" })} initialAnchor="2026-11-15" />);
    expect(await screen.findByRole("link", { name: NAME })).toBeInTheDocument();
  });

  it("is not offered while the school's slug is not known", async () => {
    await openWith({ schools: [{ schoolId: "dev-school", name: "開発用小学校", slug: null }] });
    expect(screen.queryByRole("link", { name: NAME })).not.toBeInTheDocument();
  });
});

describe("the header's session area (Issue #131)", () => {
  it("shows the person's name beside the school name, and a logout button", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    expect(await screen.findByText("開発用小学校")).toBeInTheDocument();
    expect(screen.getByText("田中先生 さん")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "ログアウト" })).toBeInTheDocument();
  });

  it("logout ends the session and hands over to /platform/login", async () => {
    const base = createDevApi();
    const logout = vi.fn(async () => {});
    const onLogout = vi.fn();
    render(<App api={{ ...base, logout }} initialAnchor="2026-11-15" onLogout={onLogout} />);
    await screen.findByText("開発用小学校");
    fireEvent.click(screen.getByRole("button", { name: "ログアウト" }));
    await waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onLogout).toHaveBeenCalledTimes(1));
  });

  it("still hands over to /platform/login when the logout call itself fails", async () => {
    const base = createDevApi();
    const logout = vi.fn(async () => {
      throw new Error("network down");
    });
    const onLogout = vi.fn();
    render(<App api={{ ...base, logout }} initialAnchor="2026-11-15" onLogout={onLogout} />);
    await screen.findByText("開発用小学校");
    fireEvent.click(screen.getByRole("button", { name: "ログアウト" }));
    await waitFor(() => expect(onLogout).toHaveBeenCalledTimes(1));
  });

  it("offers the school switch only to a person at several schools", async () => {
    const base = createDevApi();
    const boot = await base.getBootstrap();
    const twoSchools: ScheduleApi = {
      ...base,
      getBootstrap: async () => ({
        ...boot,
        schools: [...boot.schools, { schoolId: "school-2", name: "第二小学校", slug: "school-2" }],
      }),
    };
    render(<App api={twoSchools} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    const link = screen.getByRole("link", { name: "学校を選び直す" });
    expect(link).toHaveAttribute("href", "/platform/login");
  });

  it("offers no school switch to a person at one school", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    await screen.findByText("開発用小学校");
    expect(screen.queryByRole("link", { name: "学校を選び直す" })).not.toBeInTheDocument();
  });
});

describe("staff month tabs (#291)", () => {
  it.each([
    ["month_rows", "month"],
    ["two_column", "month"],
    ["calendar_grid", "month"],
    ["week_rows", "week"],
    ["week_timeline", "week"],
    ["year_columns", "year"],
    ["transposed", "month"],
    ["transposed", "week"],
    ["transposed", "year"],
  ] as const)(
    "shows a text heading and the appropriate tabs for %s (%s)",
    async (layout, periodScope) => {
      const api = createDevApi();
      const boot = await api.getBootstrap();
      const source = boot.views.find(
        (v) => v.layout === layout || (layout === "two_column" && v.layout === "month_rows"),
      )!;
      const view = { ...source, layout, periodScope };
      const getRange = api.getRange;
      render(
        <App
          api={{
            ...api,
            getBootstrap: async () => ({ ...boot, views: [view] }),
            getRange: async (input) => ({ ...(await getRange(input)), view }),
          }}
          initialAnchor="2026-04-15"
        />,
      );
      const heading = () => document.querySelector(".app-content .period-head-nav");
      await waitFor(() => expect(heading()).toHaveTextContent("2026年度"));
      expect(heading()?.querySelector("button")).toBeNull();
      const sheetTabs = document.querySelector(".sheet-tabs") as HTMLElement;
      expect(sheetTabs).not.toBeNull();
      const viewTabs = within(sheetTabs).getByRole("group", { name: "表の切り替え" });
      const viewButton = within(viewTabs).getByRole("button", { name: view.name });
      expect(viewButton).toHaveAttribute("aria-current", "true");
      const tabs = screen.queryByRole("group", { name: "2026年度の月" });
      if (periodScope === "year") {
        expect(tabs).toBeNull();
        return;
      }
      expect(sheetTabs.children[0]).toBe(viewTabs);
      expect(sheetTabs.children[1]).toBe(tabs);
      const buttons = within(tabs!).getAllByRole("button");
      expect(buttons.map((b) => b.textContent)).toEqual(
        [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3].map((m) => m + "月"),
      );
      expect(buttons[0]).toHaveAttribute("aria-current", "true");
      fireEvent.click(buttons[11]!);
      expect(buttons[11]).toHaveAttribute("aria-current", "true");
      expect(buttons[0]).not.toHaveAttribute("aria-current");
    },
  );

  it("maps January through March to the next year and follows sidebar steps both ways", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-04-15" />);
    const tabs = await screen.findByRole("group", { name: "2026年度の月" });
    for (const m of [1, 2, 3]) {
      fireEvent.click(within(tabs).getByText(m + "月"));
      await waitFor(() =>
        expect(document.querySelector("tbody tr")).toHaveAttribute("data-date", `2027-0${m}-01`),
      );
    }
    fireEvent.click(screen.getByRole("button", { name: "次の月" }));
    expect(
      within(await screen.findByRole("group", { name: "2027年度の月" })).getByText("4月"),
    ).toHaveAttribute("aria-current", "true");
    fireEvent.click(screen.getByRole("button", { name: "前の月" }));
    expect(
      within(await screen.findByRole("group", { name: "2026年度の月" })).getByText("3月"),
    ).toHaveAttribute("aria-current", "true");
  });

  it("includes the previous month's days in the first week", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-04-15" />);
    const viewTabs = await screen.findByRole("group", { name: "表の切り替え" });
    fireEvent.click(within(viewTabs).getByRole("button", { name: "職員用週表（2週間）" }));
    fireEvent.click(within(screen.getByRole("group", { name: "2026年度の月" })).getByText("5月"));
    await waitFor(() =>
      expect(document.querySelector("tbody tr")).toHaveAttribute("data-date", "2026-04-27"),
    );
  });

  it("shows only view tabs on a year view (#304)", async () => {
    render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
    const viewTabs = await screen.findByRole("group", { name: "表の切り替え" });
    expect(screen.queryByLabelText("表")).toBeNull();
    const monthTab = within(viewTabs).getByRole("button", { name: "職員用月表" });
    const yearTab = within(viewTabs).getByRole("button", { name: "職員用年間表" });
    expect(monthTab).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("group", { name: "2026年度の月" })).toBeInTheDocument();

    fireEvent.click(yearTab);
    await waitFor(() => {
      expect(screen.queryByRole("group", { name: "2026年度の月" })).toBeNull();
    });
    expect(yearTab).toHaveAttribute("aria-current", "true");
    expect(monthTab).not.toHaveAttribute("aria-current");
  });
});
