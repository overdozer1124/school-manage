import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import type { ScheduleApi } from "../src/api";
import { createDevApi } from "../src/devAdapter";

afterEach(cleanup);

// The roles' settings screen (Issue #204): an Admin maintains
// the school's posts and who holds them, with the periods, and
// the screen also carries the re-assignment confirmation for
// the future absences a holder change leaves behind. The
// development adapter stands in for the two servers; its
// fixture carries 教務主任 (held by 田中先生) and 学年主任
// (held by 佐藤先生 and 鈴木先生).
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

async function openRoles(api: ScheduleApi) {
  render(<App api={api} initialAnchor="2026-11-15" />);
  await screen.findByText("開発用小学校");
  fireEvent.click(screen.getByRole("button", { name: "設定" }));
  const page = (await screen.findByRole("heading", { name: "設定" })).closest(
    ".settings-page",
  ) as HTMLElement;
  const inPage = within(page);
  fireEvent.click(inPage.getByRole("button", { name: "役職" }));
  await waitFor(() => expect(inPage.queryByText("教務主任")).toBeInTheDocument(), {
    timeout: 5000,
  });
  return { page, inPage };
}

function editorOf(): HTMLElement {
  const editor = document.querySelector(".settings-editor");
  if (!editor) throw new Error("the roles editor did not open");
  return editor as HTMLElement;
}

describe("roles in the settings (Issue #204)", () => {
  it("lists the posts with their holders, and the editor shows the periods", async () => {
    const { api } = spiedApi();
    const { inPage } = await openRoles(api);
    expect(inPage.getByText("教務主任")).toBeInTheDocument();
    expect(inPage.getByText("学年主任")).toBeInTheDocument();
    const row = inPage.getByText("教務主任").closest("tr") as HTMLElement;
    expect(within(row).getByText("田中先生")).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "編集" }));
    const editor = editorOf();
    // The editor is its own full-width screen (Issue #238):
    // the list steps aside, and the holders stand in their
    // own tab.
    expect(inPage.queryByText("学年主任")).not.toBeInTheDocument();
    fireEvent.click(within(editor).getByRole("tab", { name: "担当者" }));
    expect(editor.textContent).toContain("田中先生（2026-04-01〜未定）");
  });

  it("adds a post through the relay", async () => {
    const { api, calls } = spiedApi();
    const { inPage } = await openRoles(api);
    fireEvent.click(inPage.getByRole("button", { name: "役職を追加" }));
    const editor = within(editorOf());
    fireEvent.change(editor.getByLabelText("役職の名前"), { target: { value: "校長" } });
    fireEvent.change(editor.getByLabelText("略称"), { target: { value: "校長" } });
    fireEvent.click(editor.getByRole("button", { name: "役職を保存" }));
    await waitFor(() => expect(calls.some((c) => c.kind === "role")).toBe(true));
    expect(calls.find((c) => c.kind === "role")?.record).toMatchObject({
      name: "校長",
      active: true,
    });
    // Saving the post keeps the editor open on the saved
    // post (the #238 review's must-fix 2); the list behind
    // it carries the new post once the admin goes back.
    await waitFor(() => expect(editorOf().textContent).toContain("校長を直す"));
    fireEvent.click(within(editorOf()).getByRole("button", { name: /一覧へ戻る/ }));
    await waitFor(() => expect(inPage.queryAllByText("校長").length).toBeGreaterThan(0));
  });

  it("keeps an assignment typed in the holders tab when the post itself is saved", async () => {
    const { api, calls } = spiedApi();
    const { inPage } = await openRoles(api);
    const row = inPage.getByText("教務主任").closest("tr") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "編集" }));
    const editor = within(editorOf());
    fireEvent.click(editor.getByRole("tab", { name: "担当者" }));
    fireEvent.click(editor.getByRole("button", { name: "担当者を追加" }));
    fireEvent.change(editor.getByLabelText("担当する人"), { target: { value: "teacher-2" } });
    fireEvent.change(editor.getByLabelText("開始日"), { target: { value: "2027-04-01" } });
    // Save the post itself from the other tab: the typed
    // assignment must survive, not vanish with the editor
    // (the #238 review's must-fix 2).
    fireEvent.click(editor.getByRole("tab", { name: "役職の内容" }));
    fireEvent.click(editor.getByRole("button", { name: "役職を保存" }));
    await waitFor(() => expect(calls.some((c) => c.kind === "role")).toBe(true));
    const editorAfter = within(editorOf());
    fireEvent.click(editorAfter.getByRole("tab", { name: "担当者" }));
    expect((editorAfter.getByLabelText("担当する人") as HTMLSelectElement).value).toBe("teacher-2");
    expect((editorAfter.getByLabelText("開始日") as HTMLInputElement).value).toBe("2027-04-01");
    fireEvent.click(editorAfter.getByRole("button", { name: "担当者を保存" }));
    await waitFor(() => expect(calls.some((c) => c.kind === "role_assignment")).toBe(true));
    expect(calls.find((c) => c.kind === "role_assignment")?.record).toMatchObject({
      roleId: "role-1",
      staffId: "teacher-2",
      fromDate: "2027-04-01",
    });
  });

  it("adds a holder with a period to a post", async () => {
    const { api, calls } = spiedApi();
    const { inPage } = await openRoles(api);
    const row = inPage.getByText("教務主任").closest("tr") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "編集" }));
    const editor = within(editorOf());
    fireEvent.click(editor.getByRole("tab", { name: "担当者" }));
    fireEvent.click(editor.getByRole("button", { name: "担当者を追加" }));
    fireEvent.change(editor.getByLabelText("担当する人"), { target: { value: "teacher-2" } });
    fireEvent.change(editor.getByLabelText("開始日"), { target: { value: "2027-04-01" } });
    fireEvent.change(editor.getByLabelText("終了日"), { target: { value: "2028-03-31" } });
    fireEvent.click(editor.getByRole("button", { name: "担当者を保存" }));
    await waitFor(() => expect(calls.some((c) => c.kind === "role_assignment")).toBe(true));
    expect(calls.find((c) => c.kind === "role_assignment")?.record).toMatchObject({
      roleId: "role-1",
      staffId: "teacher-2",
      fromDate: "2027-04-01",
      toDate: "2028-03-31",
    });
  });

  it("offers the re-assignment of a future absence and applies the chosen row", async () => {
    const base = createDevApi();
    // 佐藤先生 held 教務主任 until the end of 2026; 田中先生
    // holds it now. An absence entered under the post for the
    // former holder, on a day the link no longer covers, is
    // what the re-assignment confirmation offers.
    await base.createMaster({
      kind: "role_assignment",
      record: {
        id: "ra-former-kyomu",
        roleId: "role-1",
        staffId: "teacher-2",
        fromDate: "2026-04-01",
        toDate: "2026-12-31",
      },
    });
    await base.createAbsence({
      absence: {
        id: "abs-future-role",
        staffId: "teacher-2",
        fromDate: "2027-01-15",
        toDate: "2027-01-15",
        time: { kind: "all_day" },
        kind: "business_trip",
        subdivisionKey: null,
        purpose: "県教研大会",
        location: null,
        note: null,
        roleId: "role-1",
        groupId: "grp-future",
      },
    });
    const { inPage } = await openRoles(base);
    await waitFor(() => expect(inPage.queryByText("付け替えの確認")).toBeInTheDocument(), {
      timeout: 5000,
    });
    const section = within(document.querySelector('[aria-label="付け替えの確認"]') as HTMLElement);
    expect(section.getByText("2027-01-15")).toBeInTheDocument();
    expect(section.getByText("県教研大会")).toBeInTheDocument();
    expect(section.getByText("佐藤先生")).toBeInTheDocument();
    fireEvent.click(inPage.getByRole("button", { name: "選んだ行を付け替える" }));
    await waitFor(() => expect(inPage.queryByText(/1件を付け替えました/)).toBeInTheDocument());
    const range = await base.getRange({
      viewId: "view-month",
      from: "2027-01-01",
      to: "2027-01-31",
    });
    const day = range.days.find((d) => d.date === "2027-01-15");
    expect(day?.absences[0]?.staffId).toBe("teacher-1");
    // The entry stays an entry under the role.
    expect(day?.absences[0]?.roleId).toBe("role-1");
  });

  it("offers the re-assignment inside the editor too, where the holder change is saved", async () => {
    const base = createDevApi();
    // The same shape as the list-screen case above: a future
    // absence left pointing at a former holder.
    await base.createMaster({
      kind: "role_assignment",
      record: {
        id: "ra-former-kyomu",
        roleId: "role-1",
        staffId: "teacher-2",
        fromDate: "2026-04-01",
        toDate: "2026-12-31",
      },
    });
    await base.createAbsence({
      absence: {
        id: "abs-future-role",
        staffId: "teacher-2",
        fromDate: "2027-01-15",
        toDate: "2027-01-15",
        time: { kind: "all_day" },
        kind: "business_trip",
        subdivisionKey: null,
        purpose: "県教研大会",
        location: null,
        note: null,
        roleId: "role-1",
        groupId: "grp-future",
      },
    });
    const { inPage } = await openRoles(base);
    await waitFor(() => expect(inPage.queryByText("付け替えの確認")).toBeInTheDocument(), {
      timeout: 5000,
    });
    // Open the post's editor: the list steps aside, and the
    // confirmation stands on the editor screen as well (the
    // #238 review's must-fix 1). (The row is looked up in
    // the list's own table: the panel below names the post
    // too.)
    const listTable = document.querySelector(".settings-table-wrap table") as HTMLElement;
    const row = within(listTable).getByText("教務主任").closest("tr") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "編集" }));
    expect(editorOf()).toBeInTheDocument();
    expect(inPage.queryByText("学年主任")).not.toBeInTheDocument();
    const panel = document.querySelector('[aria-label="付け替えの確認"]') as HTMLElement;
    expect(panel).not.toBeNull();
    expect(within(panel).getByText("2027-01-15")).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole("button", { name: "選んだ行を付け替える" }));
    await waitFor(() => expect(inPage.queryByText(/1件を付け替えました/)).toBeInTheDocument());
  });
});
