import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import type { ScheduleApi } from "../src/api";
import { createDevApi } from "../src/devAdapter";

afterEach(cleanup);

// The leave slots' settings screen (Issue #202): an Admin
// maintains the school's divisions of a leave day — the
// platform master beside the leave classifications — and what
// is saved is what the leave input offers, through the
// bootstrap the App reads again after every save. The
// development adapter stands in for the two servers; its
// fixture carries one municipality's five slots.
type MasterCall = { kind: string; id?: string; record: Record<string, unknown> };

function spiedApi() {
  const base = createDevApi();
  const calls: MasterCall[] = [];
  const api: ScheduleApi = {
    ...base,
    createMaster: async (input) => {
      calls.push({ kind: input.kind, record: input.record });
      return base.createMaster(input);
    },
    updateMaster: async (input) => {
      calls.push({ kind: input.kind, id: input.id, record: input.record });
      return base.updateMaster(input);
    },
  };
  return { api, calls };
}

async function openSettings(api: ScheduleApi) {
  render(<App api={api} initialAnchor="2026-11-15" />);
  await screen.findByText("開発用小学校");
  fireEvent.click(screen.getByRole("button", { name: "設定" }));
  const page = (await screen.findByRole("heading", { name: "設定" })).closest(
    ".settings-page",
  ) as HTMLElement;
  // The heading also appears while the settings data is still loading.
  await within(page).findByRole("navigation", { name: "設定の目次" });
  return { page, inPage: within(page) };
}

async function openLeaveSlots(api: ScheduleApi) {
  const { page, inPage } = await openSettings(api);
  fireEvent.click(inPage.getByRole("button", { name: "年休の区分" }));
  await waitFor(() => expect(inPage.queryByText("年休①")).toBeInTheDocument(), {
    timeout: 5000,
  });
  return { page, inPage };
}

function editorOf(): HTMLElement {
  const editor = document.querySelector(".settings-editor");
  if (!editor) throw new Error("the leave slots editor did not open");
  return editor as HTMLElement;
}

describe("leave slots in the settings (Issue #202)", () => {
  it("lists the school's slots with their marks, spans and day types", async () => {
    const { api } = spiedApi();
    const { inPage } = await openLeaveSlots(api);
    expect(inPage.getByText("年休①")).toBeInTheDocument();
    expect(inPage.getByText("08:10〜12:55")).toBeInTheDocument();
    expect(inPage.getByText("年休⑤")).toBeInTheDocument();
    expect(inPage.getByText("12:55〜16:40")).toBeInTheDocument();
    // ④⑤ are long-vacation slots: their day-type cell says so.
    const row4 = inPage.getByText("年休④").closest("tr") as HTMLElement;
    expect(within(row4).getByText("長期休業")).toBeInTheDocument();
  });

  it("adds a slot through the relay, under the classifications chosen", async () => {
    const { api, calls } = spiedApi();
    const { inPage } = await openLeaveSlots(api);
    fireEvent.click(inPage.getByRole("button", { name: "区分を追加" }));
    const editor = within(editorOf());
    fireEvent.change(editor.getByLabelText("区分の名前"), { target: { value: "年休⑥" } });
    fireEvent.change(editor.getByLabelText("短い印"), { target: { value: "⑥" } });
    fireEvent.change(editor.getByLabelText("開始（直接入力）"), { target: { value: "17:00" } });
    fireEvent.keyDown(editor.getByLabelText("開始（直接入力）"), { key: "Enter" });
    fireEvent.change(editor.getByLabelText("終了（直接入力）"), { target: { value: "17:30" } });
    fireEvent.keyDown(editor.getByLabelText("終了（直接入力）"), { key: "Enter" });
    fireEvent.click(editor.getByRole("button", { name: "区分を保存" }));
    await waitFor(() => expect(calls.some((c) => c.kind === "leave_slot")).toBe(true));
    const created = calls.find((c) => c.kind === "leave_slot");
    expect(created?.record).toMatchObject({
      name: "年休⑥",
      mark: "⑥",
      startsAt: "17:00",
      endsAt: "17:30",
      dayTypes: ["class_day"],
      active: true,
    });
    expect(created?.record["subdivisionKeys"]).toContain("annual");
    await waitFor(() => expect(inPage.queryByText("年休⑥")).toBeInTheDocument());
  });

  it("edits a slot's mark and retires it out of the choices", async () => {
    const { api, calls } = spiedApi();
    const { inPage } = await openLeaveSlots(api);
    const row2 = inPage.getByText("年休②").closest("tr") as HTMLElement;
    fireEvent.click(within(row2).getByRole("button", { name: "編集" }));
    const editor = within(editorOf());
    fireEvent.change(editor.getByLabelText("短い印"), { target: { value: "2" } });
    fireEvent.click(editor.getByLabelText(/使用中/));
    fireEvent.click(editor.getByRole("button", { name: "区分を保存" }));
    await waitFor(() =>
      expect(calls.some((c) => c.kind === "leave_slot" && c.id === "slot-2")).toBe(true),
    );
    const updated = calls.find((c) => c.id === "slot-2");
    expect(updated?.record).toMatchObject({ mark: "2", active: false });
    await waitFor(() => expect(inPage.queryByText("停止中")).toBeInTheDocument());
  });

  it("the classifications screen and the standard setup point at this screen", async () => {
    const { api } = spiedApi();
    const { inPage } = await openSettings(api);
    fireEvent.click(inPage.getByRole("button", { name: "休暇の分類" }));
    await waitFor(
      () => expect(inPage.queryByText(/左の目次の「年休の区分」で登録します/)).toBeInTheDocument(),
      { timeout: 5000 },
    );
    fireEvent.click(inPage.getByRole("button", { name: "標準の構成" }));
    await waitFor(
      () => expect(inPage.queryByText(/標準の構成には含まれません/)).toBeInTheDocument(),
      { timeout: 5000 },
    );
  });
});
