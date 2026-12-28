import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { createScheduleApi, UnauthorizedError, type ScheduleApi } from "../src/api";
import { createDevApi, createDevPublicApi, DEV_BOOTSTRAP } from "../src/devAdapter";
import { DayDetail } from "../src/DayDetail";
import { PublicApp } from "../src/PublicApp";
import { RowsTable } from "../src/RowsTable";
import type { BootstrapData, DutyAssignmentData, RangeData } from "../src/types";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// The change popup of a duty holder's name (Issue #358): both
// forms arranged from the table, through the duty panel's own
// actions, offered only to whoever may arrange the assignment.

const popup = () => document.querySelector<HTMLElement>("body > .duty-change-overlay");
const rowOf = (date: string) => document.querySelector(`tr[data-date="${date}"]`) as HTMLElement;
const holderOf = (date: string) =>
  rowOf(date).querySelector<HTMLButtonElement>("button.duty-holder") as HTMLButtonElement;

async function openMonth(api: ScheduleApi) {
  render(<App api={api} initialAnchor="2026-11-15" />);
  await screen.findByText("開発用小学校");
  await waitFor(() => expect(document.querySelectorAll("tbody tr")).toHaveLength(30));
}

async function openPopup(date: string): Promise<HTMLElement> {
  fireEvent.click(holderOf(date));
  const dialog = await screen.findByRole("dialog", { name: /日番/ });
  await waitFor(() => expect(within(dialog).queryByText("読み込み中…")).toBeNull());
  return dialog;
}

describe("arranging a duty change from the table", () => {
  it("floats over the page, and a substitute changes that one turn", async () => {
    const api = createDevApi();
    const propose = vi.spyOn(api, "proposeDutyChange");
    await openMonth(api);
    // 2026-11-10 is 田中先生's, with no conflict on it.
    expect(rowOf("2026-11-10").textContent).not.toContain("⚠");
    const before = holderOf("2026-11-10").textContent;
    const later = holderOf("2026-11-13").textContent;
    const dialog = await openPopup("2026-11-10");
    // Portaled to the page: nothing is added to the row.
    expect(popup()).toBe(dialog);
    expect(rowOf("2026-11-10").contains(dialog)).toBe(false);

    const submit = within(dialog).getByRole("button", { name: "人を選んでください" });
    expect(submit).toBeDisabled();
    const candidates = within(within(dialog).getByRole("list", { name: "候補" })).getAllByRole(
      "radio",
    );
    expect(candidates).toHaveLength(2);
    const chosen = (candidates[0] as HTMLElement).closest("label")?.textContent as string;
    expect(chosen).not.toBe(before);
    fireEvent.click(candidates[0] as HTMLElement);
    fireEvent.change(within(dialog).getByLabelText(/理由/), { target: { value: " 会議のため " } });
    fireEvent.click(within(dialog).getByRole("button", { name: `${chosen}に代わる` }));

    await waitFor(() => expect(rowOf("2026-11-10").textContent).toContain(`${chosen}（交代）`));
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(holderOf("2026-11-10"));
    expect(holderOf("2026-11-13").textContent).toBe(later);
    expect(propose).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "substitute", reason: "会議のため", assignmentBId: null }),
    );
    expect(await api.getDutyChanges({})).toEqual([
      expect.objectContaining({ kind: "substitute", status: "applied", reason: "会議のため" }),
    ]);
  });

  it("swaps two turns together, another month's among them", async () => {
    const api = createDevApi();
    await openMonth(api);
    const a = holderOf("2026-11-10").textContent as string;
    const dialog = await openPopup("2026-11-10");
    fireEvent.click(within(dialog).getByRole("radio", { name: /交換/ }));
    const b = holderOf("2026-11-11").textContent as string;
    expect(b).not.toBe(a);
    fireEvent.click(within(dialog).getByRole("radio", { name: b }));
    const days = within(dialog).getByRole("list", { name: "交換する日" });
    // The other person's turns alone, beyond the month on screen.
    expect(within(days).getByRole("radio", { name: "11/11（水）" })).toBeInTheDocument();
    expect(within(days).queryByRole("radio", { name: "11/10（火）" })).toBeNull();
    expect(within(days).getAllByRole("radio", { name: /^12\// }).length).toBeGreaterThan(0);
    expect(
      within(dialog).getByRole("button", { name: "交換する日を選んでください" }),
    ).toBeDisabled();
    fireEvent.click(within(days).getByRole("radio", { name: "11/11（水）" }));
    fireEvent.click(within(dialog).getByRole("button", { name: `${b}の11/11（水）と交換する` }));

    await waitFor(() => {
      expect(rowOf("2026-11-10").textContent).toContain(`${b}（交代）`);
      expect(rowOf("2026-11-11").textContent).toContain(`${a}（交代）`);
    });
  });

  it("offers the rest of the roster below the candidates, narrowed by the text", async () => {
    const api = createDevApi();
    vi.spyOn(api, "getDutyChangeCandidates").mockResolvedValue(["teacher-2"]);
    await openMonth(api);
    const dialog = await openPopup("2026-11-12");
    const rest = within(dialog).getByRole("list", { name: "候補以外の名簿" });
    expect(rest.textContent).toBe("田中先生");
    fireEvent.change(within(dialog).getByLabelText("名前で絞り込む"), {
      target: { value: "佐藤" },
    });
    expect(within(dialog).queryByRole("list", { name: "候補以外の名簿" })).toBeNull();
    expect(within(dialog).getByRole("list", { name: "候補" }).textContent).toBe("佐藤先生");
  });

  it("closes on Esc and on a press outside, not on one inside", async () => {
    await openMonth(createDevApi());
    let dialog = await openPopup("2026-11-10");
    fireEvent.pointerDown(within(dialog).getByLabelText("名前で絞り込む"), { button: 0 });
    expect(popup()).not.toBeNull();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(holderOf("2026-11-10"));
    dialog = await openPopup("2026-11-10");
    fireEvent.pointerDown(document.body, { button: 0 });
    expect(popup()).toBeNull();
  });

  it("closes on a scroll that moves the name, not on one that leaves it", async () => {
    await openMonth(createDevApi());
    await openPopup("2026-11-10");
    fireEvent.scroll(window);
    expect(popup()).not.toBeNull();
    vi.spyOn(holderOf("2026-11-10"), "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, -40, 50, 20),
    );
    fireEvent.scroll(window);
    expect(popup()).toBeNull();
  });

  it("flips above the name near the window's bottom, and stays inside its right edge", async () => {
    await openMonth(createDevApi());
    const right = window.innerWidth;
    const bottom = window.innerHeight;
    vi.spyOn(holderOf("2026-11-10"), "getBoundingClientRect").mockReturnValue(
      new DOMRect(right - 60, bottom - 40, 50, 20),
    );
    const dialog = await openPopup("2026-11-10");
    expect(dialog).toHaveClass("up");
    expect(dialog.style.top).toBe(`${bottom - 44}px`);
    expect(parseFloat(dialog.style.left) + parseFloat(dialog.style.width)).toBe(right - 8);
  });

  it("keeps the proposal in words when applying it fails, and never records it twice", async () => {
    const api = createDevApi();
    const propose = vi.spyOn(api, "proposeDutyChange");
    vi.spyOn(api, "applyDutyChange").mockRejectedValue(new Error("down"));
    await openMonth(api);
    const dialog = await openPopup("2026-11-10");
    fireEvent.click(within(dialog).getByRole("radio", { name: "佐藤先生" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "佐藤先生に代わる" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "申し出は記録されました。適用できなかったので",
    );
    expect(within(dialog).queryByRole("button", { name: /代わる/ })).toBeNull();
    expect(propose).toHaveBeenCalledTimes(1);
  });

  it("keeps the choice when the proposal itself is refused", async () => {
    const api = createDevApi();
    vi.spyOn(api, "proposeDutyChange").mockRejectedValue(new Error("保存できません"));
    await openMonth(api);
    const dialog = await openPopup("2026-11-10");
    fireEvent.click(within(dialog).getByRole("radio", { name: "佐藤先生" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "佐藤先生に代わる" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("保存できません");
    expect(within(dialog).getByRole("button", { name: "佐藤先生に代わる" })).toBeEnabled();
  });
});

describe("the popup's way in, by role and by screen", () => {
  it("gives a Viewer their own duties alone, and records a proposal only", async () => {
    const api = createDevApi({ role: "Viewer" });
    const apply = vi.spyOn(api, "applyDutyChange");
    await openMonth(api);
    const holders = [...document.querySelectorAll(".duty-holder")];
    expect(holders.length).toBeGreaterThan(0);
    expect(new Set(holders.map((h) => h.textContent))).toEqual(new Set(["田中先生"]));
    // A colleague's name still stands, as text.
    expect(rowOf("2026-11-12").textContent).toContain("鈴木先生");
    expect(holderOf("2026-11-12")).toBeNull();

    const own = (holders[0] as HTMLElement).closest("tr")?.dataset["date"] as string;
    const dialog = await openPopup(own);
    fireEvent.click(within(dialog).getByRole("radio", { name: "佐藤先生" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "佐藤先生への代理を申し出る" }));
    expect(await within(dialog).findByRole("status")).toHaveTextContent("交代を申し出ました");
    expect(apply).not.toHaveBeenCalled();
    expect(rowOf(own).textContent).toContain("田中先生");
    expect(await api.getDutyChanges({})).toEqual([expect.objectContaining({ status: "proposed" })]);
  });

  const dayWith = (dutyAssignments: DutyAssignmentData[]) => ({
    date: "2026-11-10",
    day: { date: "2026-11-10", dayType: "class_day" },
    holidays: [],
    events: [],
    absences: [],
    entryOrder: [],
    dailyValues: [],
    dutyAssignments,
  });
  const half = (slot: string, personId: string, origin = "auto"): DutyAssignmentData => ({
    id: `as-${slot}`,
    dutyDefinitionId: "duty-day",
    date: "2026-11-10",
    slot,
    personId,
    targetId: null,
    origin,
    note: null,
  });
  const halvesRange = (verticalWriting: boolean): RangeData => {
    const staff = DEV_BOOTSTRAP.views.find((v) => v.id === "view-month-staff");
    const view = structuredClone(staff) as RangeData["view"];
    view.columns = view.columns
      .filter((c) => c.sourceKind === "duty")
      .map((c) => ({ ...c, verticalWriting }));
    return {
      view,
      from: "2026-11-10",
      to: "2026-11-10",
      days: [dayWith([half("am", "teacher-1", "swap"), half("pm", "teacher-2")])],
      undecided: [],
      eventValues: [],
      monthNotes: [],
      conflicts: [],
    };
  };
  const editorOf = (api: ScheduleApi) => ({
    api,
    onSaved: vi.fn(),
    onUnauthorizedError: vi.fn(),
  });

  it.each([false, true])("opens from either half of a split day (vertical: %s)", async (v) => {
    const api = createDevApi();
    const candidates = vi.spyOn(api, "getDutyChangeCandidates").mockResolvedValue(["teacher-3"]);
    render(<RowsTable bootstrap={DEV_BOOTSTRAP} range={halvesRange(v)} editor={editorOf(api)} />);
    const names = [...document.querySelectorAll<HTMLElement>(".duty-holder")];
    // Vertical: the afternoon stands left, without slot labels.
    expect(names.map((n) => n.textContent)).toEqual(
      v ? ["佐藤先生", "田中先生"] : ["午前 田中先生", "午後 佐藤先生"],
    );
    expect(document.querySelector("tbody td")?.textContent).toBe(
      v ? "佐藤先生田中先生（交代）" : "午前 田中先生（交代）午後 佐藤先生",
    );
    fireEvent.click(names[v ? 0 : 1] as HTMLElement);
    expect(await screen.findByRole("dialog", { name: /（午後）の日番：佐藤先生/ })).toBe(popup());
    expect(candidates).toHaveBeenCalledWith({ assignmentId: "as-pm" });
  });

  it("opens from an upright name in a column only narrowed (Issue #384)", async () => {
    const api = createDevApi();
    const candidates = vi.spyOn(api, "getDutyChangeCandidates").mockResolvedValue(["teacher-3"]);
    const range = halvesRange(false);
    range.view.columns = range.view.columns.map((c) => ({ ...c, widthHint: 24 }));
    render(<RowsTable bootstrap={DEV_BOOTSTRAP} range={range} editor={editorOf(api)} />);
    const names = [...document.querySelectorAll<HTMLElement>(".v-strip .duty-holder")];
    expect(names.map((n) => n.textContent)).toEqual(["佐藤先生", "田中先生"]);
    expect(document.querySelector("tbody td")?.textContent).toBe("佐藤先生田中先生（交代）");
    fireEvent.click(names[0] as HTMLElement);
    expect(await screen.findByRole("dialog", { name: /（午後）の日番：佐藤先生/ })).toBe(popup());
    expect(candidates).toHaveBeenCalledWith({ assignmentId: "as-pm" });
  });

  it("over the day detail, Esc closes the popup alone", async () => {
    const range = halvesRange(false);
    const onClose = vi.fn();
    render(
      <DayDetail
        bootstrap={DEV_BOOTSTRAP}
        range={range}
        day={range.days[0] as RangeData["days"][number]}
        editor={editorOf(createDevApi())}
        onClose={onClose}
      />,
    );
    fireEvent.click(document.querySelector(".duty-holder") as HTMLElement);
    await waitFor(() => expect(popup()).not.toBeNull());
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    expect(popup()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stays plain text without an editor, and on the public screen", async () => {
    render(<RowsTable bootstrap={DEV_BOOTSTRAP} range={halvesRange(false)} />);
    expect(document.querySelector("tbody td")?.textContent).toContain("田中先生");
    expect(document.querySelector(".duty-holder")).toBeNull();
    cleanup();
    render(<PublicApp api={createDevPublicApi("dev-public-token")} />);
    await waitFor(() => expect(document.querySelector("table")).not.toBeNull());
    expect(document.querySelector(".duty-holder")).toBeNull();
  });

  it("sends an ended session to the login", async () => {
    const api = createDevApi();
    vi.spyOn(api, "getDutyChangeCandidates").mockRejectedValue(new UnauthorizedError());
    const editor = editorOf(api);
    render(<RowsTable bootstrap={DEV_BOOTSTRAP} range={halvesRange(false)} editor={editor} />);
    fireEvent.click(document.querySelector(".duty-holder") as HTMLElement);
    await waitFor(() => expect(editor.onUnauthorizedError).toHaveBeenCalled());
  });

  it("does not make a holder who is not staff pressable", () => {
    const range = halvesRange(false);
    const bootstrap: BootstrapData = DEV_BOOTSTRAP;
    range.days = [dayWith([{ ...half("all_day", ""), personId: null, targetId: "grade-1" }])];
    render(<RowsTable bootstrap={bootstrap} range={range} editor={editorOf(createDevApi())} />);
    expect(document.querySelector(".duty-holder")).toBeNull();
  });

  it("reads the period's assignments from the server's own action", async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response("[]", { status: 200, headers: { "content-type": "application/json" } }),
    );
    vi.stubGlobal("fetch", fetchImpl);
    try {
      await createScheduleApi().getDutyAssignments?.({ from: "2026-11-01", to: "2026-11-30" });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(String(fetchImpl.mock.calls[0]?.[0])).toMatch(/getDutyAssignments$/);
  });
});
