import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { BoardApp } from "../src/BoardApp";
import { PublicApp } from "../src/PublicApp";
import { createDevApi, createDevPublicApi } from "../src/devAdapter";
import { localToday } from "../src/lib";
import { isPastDue } from "../src/tasks";
import type { ScheduleApi } from "../src/api";
import type { TaskData } from "../src/types";

// The members' tasks on the screen (Issue #380): the list and its
// form, the lines in the 〆切 column, and the tables that never
// carry them.

afterEach(cleanup);

const DUE = "2026-12-21";

async function renderApp(api: ScheduleApi) {
  render(<App api={api} initialAnchor="2026-12-15" />);
  await screen.findByText("開発用小学校");
  await waitFor(() => expect(document.querySelector(`tr[data-date="${DUE}"]`)).not.toBeNull());
}

async function openPanel() {
  fireEvent.click(screen.getByRole("button", { name: "タスク" }));
  const dialog = await screen.findByRole("dialog", { name: "タスク" });
  await within(dialog).findByText(/^未完了（/);
  return within(dialog);
}

const create = (api: ScheduleApi, extra: Partial<TaskData> = {}) =>
  api.createTask!({
    scope: "personal",
    title: "成績の入力",
    dueDate: DUE,
    dueTime: null,
    memo: null,
    ...extra,
  });

const lines = () =>
  [...document.querySelectorAll(".task-line")].map((el) => [
    el.closest("tr")?.getAttribute("data-date"),
    el.textContent,
  ]);

describe("the task list", () => {
  it("lets a Viewer register a shared task, which then stands in the 〆切 column", async () => {
    const api = createDevApi({ role: "Viewer" });
    await renderApp(api);
    const panel = await openPanel();
    expect(panel.getByText("未完了のタスクはありません。")).toBeInTheDocument();
    fireEvent.click(panel.getByRole("button", { name: "タスクを登録" }));
    // The kind starts as the one nobody else sees.
    expect(panel.getByRole("radio", { name: /自分のタスク/ })).toBeChecked();
    fireEvent.click(panel.getByRole("button", { name: "登録する" }));
    expect(panel.getByRole("alert")).toHaveTextContent("件名を入れてください");

    fireEvent.click(panel.getByRole("radio", { name: /共通タスク/ }));
    fireEvent.change(panel.getByLabelText("件名"), { target: { value: "学校評価アンケート" } });
    fireEvent.change(panel.getByLabelText("締め切りの日付"), { target: { value: DUE } });
    fireEvent.change(panel.getByLabelText("時刻（任意）"), { target: { value: "16:30" } });
    fireEvent.change(panel.getByLabelText("メモ（任意）"), { target: { value: "職員室の箱へ" } });
    fireEvent.click(panel.getByRole("button", { name: "登録する" }));

    expect(await panel.findByRole("status")).toHaveTextContent("共通タスクに登録しました");
    const card = panel.getByRole("listitem");
    expect(card).toHaveTextContent("2026年12/21（月） 16:30まで");
    expect(card).toHaveTextContent("職員室の箱へ");
    await waitFor(() => expect(lines()).toEqual([[DUE, "共通 16:30まで 学校評価アンケート"]]));
  });

  it("marks a task finished and takes it back, in the list and the column", async () => {
    const api = createDevApi();
    await create(api);
    await renderApp(api);
    const panel = await openPanel();
    fireEvent.click(panel.getByRole("checkbox", { name: "「成績の入力」を完了にする" }));
    expect(await panel.findByText("完了済み（1件）")).toBeInTheDocument();
    await waitFor(() => expect(lines()).toEqual([[DUE, "自分 成績の入力（済）"]]));
    fireEvent.click(panel.getByRole("checkbox", { name: "「成績の入力」を完了にする" }));
    expect(await panel.findByText(/^未完了（1件/)).toBeInTheDocument();
    await waitFor(() => expect(lines()).toEqual([[DUE, "自分 成績の入力"]]));
  });

  it("says in words which unfinished tasks are overdue", async () => {
    const api = createDevApi();
    await create(api, { title: "昔のタスク", dueDate: "2020-01-10" });
    await create(api, { title: "先のタスク", dueDate: "2099-01-10" });
    await renderApp(api);
    const panel = await openPanel();
    expect(panel.getByText("未完了（2件、うち期限切れ1件）")).toBeInTheDocument();
    const [old, future] = panel.getAllByRole("listitem");
    expect(old).toHaveTextContent("昔のタスク");
    expect(within(old!).getByText("期限切れ")).toBeInTheDocument();
    expect(within(future!).queryByText("期限切れ")).toBeNull();
    fireEvent.click(within(old!).getByRole("checkbox"));
    await panel.findByText("完了済み（1件）");
    expect(panel.queryByText("期限切れ")).toBeNull();
  });

  it("changes and deletes a task, asking before it goes from everyone", async () => {
    const api = createDevApi();
    await create(api, { scope: "shared", title: "アンケート" });
    await renderApp(api);
    const panel = await openPanel();
    fireEvent.click(panel.getByRole("button", { name: "変更" }));
    // The kind is not offered again.
    expect(panel.queryByRole("radio")).toBeNull();
    fireEvent.change(panel.getByLabelText("件名"), { target: { value: "保護者アンケート" } });
    fireEvent.click(panel.getByRole("button", { name: "変更を保存" }));
    await waitFor(() => expect(lines()).toEqual([[DUE, "共通 保護者アンケート"]]));

    fireEvent.click(await panel.findByRole("button", { name: "削除" }));
    expect(panel.getByText(/全員の一覧と〆切の列から消えます/)).toBeInTheDocument();
    expect((await api.getTasks!()).items).toHaveLength(1);
    fireEvent.click(panel.getByRole("button", { name: "削除する" }));
    await waitFor(() => expect(lines()).toEqual([]));
    expect(panel.getByText("未完了のタスクはありません。")).toBeInTheDocument();
  });

  it("opens everyone's completion for a shared task the reader manages, and offers nothing on another's", async () => {
    const base = createDevApi();
    await create(base, { scope: "shared", title: "自分が出した" });
    const { items } = await base.getTasks!();
    const others: TaskData = {
      ...items[0]!,
      id: "others",
      title: "同僚が出した",
      creatorTeacherId: "teacher-2",
      mine: false,
      canManage: false,
    };
    const api = { ...base, getTasks: async () => ({ items: [items[0]!, others] }) };
    await renderApp(api);
    const panel = await openPanel();
    const [mine, theirs] = panel.getAllByRole("listitem");
    expect(theirs).toHaveTextContent("登録した人：佐藤先生");
    expect(within(theirs!).queryAllByRole("button")).toHaveLength(0);
    expect(within(theirs!).getByRole("checkbox")).toBeEnabled();
    fireEvent.click(within(mine!).getByRole("button", { name: "みんなの完了状況" }));
    const progress = await within(mine!).findByRole("group", { name: /完了状況/ });
    expect(progress).toHaveTextContent("まだ（2人）");
    expect(progress).toHaveTextContent("佐藤先生");
  });

  it("keeps the form when a save fails, and says why", async () => {
    const api = {
      ...createDevApi(),
      createTask: vi.fn(() => Promise.reject(new Error("つながりません"))),
    };
    await renderApp(api);
    const panel = await openPanel();
    fireEvent.click(panel.getByRole("button", { name: "タスクを登録" }));
    fireEvent.change(panel.getByLabelText("件名"), { target: { value: "書きかけ" } });
    fireEvent.click(panel.getByRole("button", { name: "登録する" }));
    expect(await panel.findByRole("alert")).toHaveTextContent("つながりません");
    expect(panel.getByLabelText("件名")).toHaveValue("書きかけ");
  });
});

// Issue #394: a shared task narrowed to some members.
describe("the assignees of a shared task", () => {
  it("offers the choice on a shared task alone, and says that nobody chosen is everyone", async () => {
    const api = createDevApi();
    const createTask = vi.spyOn(api, "createTask");
    await renderApp(api);
    const panel = await openPanel();
    fireEvent.click(panel.getByRole("button", { name: "タスクを登録" }));
    expect(panel.queryByRole("group", { name: /割り当てる相手/ })).toBeNull();
    fireEvent.click(panel.getByRole("radio", { name: /共通タスク/ }));
    const field = panel.getByRole("group", { name: /割り当てる相手/ });
    expect(field).toHaveTextContent("誰も選ばなければ、全員が対象です");
    expect(field).toHaveTextContent("今の対象：全員");
    const names = await within(field).findByRole("list", { name: "名簿から選ぶ" });
    expect(within(names).getAllByRole("checkbox")).toHaveLength(2);

    fireEvent.change(panel.getByLabelText("件名"), { target: { value: "全員へ" } });
    fireEvent.click(panel.getByRole("button", { name: "登録する" }));
    await panel.findByRole("status");
    expect(createTask).toHaveBeenCalledWith(expect.objectContaining({ assigneeIds: [] }));
    expect(panel.getByRole("listitem")).not.toHaveTextContent("対象：");
  });

  it("registers for those chosen, names them, and offers the registrant left out no completion", async () => {
    const api = createDevApi();
    await renderApp(api);
    const panel = await openPanel();
    fireEvent.click(panel.getByRole("button", { name: "タスクを登録" }));
    fireEvent.click(panel.getByRole("radio", { name: /共通タスク/ }));
    fireEvent.change(panel.getByLabelText("件名"), { target: { value: "調査の回答" } });
    fireEvent.change(panel.getByLabelText("締め切りの日付"), { target: { value: "2020-01-10" } });
    const search = await panel.findByLabelText("名前で絞り込む");
    fireEvent.change(search, { target: { value: "佐藤" } });
    expect(panel.queryByRole("checkbox", { name: "田中先生" })).toBeNull();
    fireEvent.click(panel.getByRole("checkbox", { name: "佐藤先生" }));
    expect(panel.getByRole("group", { name: /割り当てる相手/ })).toHaveTextContent(
      "今の対象：佐藤先生（1人）",
    );
    fireEvent.click(panel.getByRole("button", { name: "登録する" }));

    expect(await panel.findByText("自分は対象でない共通タスク（1件）")).toBeInTheDocument();
    const card = panel.getByRole("listitem");
    expect(card).toHaveTextContent("対象：佐藤先生（1人）");
    // Not the reader's to finish: neither a box to check, nor
    // counted, nor overdue.
    expect(within(card).queryByRole("checkbox")).toBeNull();
    expect(within(card).queryByText("期限切れ")).toBeNull();
    expect(panel.getByText("未完了（0件）")).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "対象の人の完了状況" }));
    const progress = await within(card).findByRole("group", { name: /完了状況/ });
    expect(progress).toHaveTextContent("まだ（1人）");
    expect(progress).not.toHaveTextContent("田中先生");
    fireEvent.click(within(card).getByRole("button", { name: "削除" }));
    expect(card).toHaveTextContent("対象の人の一覧と〆切の列から消えます");
  });

  it("changes them, back to everyone too, and keeps one who has left the roster in sight", async () => {
    const api = createDevApi();
    await create(api, {
      scope: "shared",
      title: "調査の回答",
      assigneeIds: ["dev-user", "someone-gone"],
    });
    const updateTask = vi.spyOn(api, "updateTask");
    await renderApp(api);
    const panel = await openPanel();
    expect(await panel.findByText("対象：田中先生、ほか1人（2人）")).toBeInTheDocument();
    fireEvent.click(panel.getByRole("button", { name: "変更" }));
    expect(panel.getByRole("checkbox", { name: "田中先生" })).toBeChecked();
    expect(panel.getByRole("checkbox", { name: "佐藤先生" })).not.toBeChecked();
    fireEvent.click(panel.getByRole("checkbox", { name: "今は行事予定を使えない人" }));
    fireEvent.click(panel.getByRole("checkbox", { name: "田中先生" }));
    expect(panel.getByRole("group", { name: /割り当てる相手/ })).toHaveTextContent(
      "今の対象：全員",
    );
    fireEvent.click(panel.getByRole("button", { name: "変更を保存" }));
    expect(await panel.findByRole("status")).toHaveTextContent("変更しました");
    expect(updateTask).toHaveBeenCalledWith(expect.objectContaining({ assigneeIds: [] }));
    expect(panel.queryByText(/^対象：/)).toBeNull();
  });

  it("keeps the assignees through a change made while the names cannot be read", async () => {
    const api = {
      ...createDevApi(),
      getTaskRoster: () => Promise.reject(new Error("名簿につながりません")),
    };
    await create(api, { scope: "shared", assigneeIds: ["dev-user"] });
    await renderApp(api);
    const panel = await openPanel();
    expect(panel.getByText("対象：1人")).toBeInTheDocument();
    fireEvent.click(panel.getByRole("button", { name: "変更" }));
    expect(await panel.findByRole("alert")).toHaveTextContent("名簿につながりません");
    fireEvent.click(panel.getByRole("button", { name: "変更を保存" }));
    await panel.findByRole("status");
    expect((await api.getTasks!()).items[0]?.assigneeIds).toEqual(["dev-user"]);
  });

  it("does not register the task on Enter in the name filter", async () => {
    const api = createDevApi();
    await renderApp(api);
    const panel = await openPanel();
    fireEvent.click(panel.getByRole("button", { name: "タスクを登録" }));
    fireEvent.click(panel.getByRole("radio", { name: /共通タスク/ }));
    const search = await panel.findByLabelText("名前で絞り込む");
    // False: the browser's own submission was held back.
    expect(fireEvent.keyDown(search, { key: "Enter" })).toBe(false);
  });
});

describe("the 〆切 column", () => {
  it("opens the pressed task in the list, and starts no input in the cell", async () => {
    const api = createDevApi();
    await create(api);
    await renderApp(api);
    fireEvent.click(await screen.findByRole("button", { name: /自分 成績の入力/ }));
    const dialog = await screen.findByRole("dialog", { name: "タスク" });
    expect((await within(dialog).findByRole("listitem")).className).toContain("task-focused");
    expect(document.querySelector(".entry-editor")).toBeNull();
  });

  it("drops the tasks when the reader turns to a family table", async () => {
    const base = createDevApi();
    await create(base, { scope: "shared" });
    const asked = vi.fn(base.getDeadlineTasks!);
    const api = { ...base, getDeadlineTasks: asked };
    await renderApp(api);
    await waitFor(() => expect(lines()).toHaveLength(1));
    asked.mockClear();
    const family = (await api.getBootstrap()).views.find(
      (v) => v.audience === "family" && !v.isArchived,
    )!;
    fireEvent.click(screen.getByRole("button", { name: family.name }));
    await waitFor(() => expect(lines()).toEqual([]));
    expect(asked).not.toHaveBeenCalled();
  });

  it("carries only the shared tasks on the staff-room board", async () => {
    const api = createDevApi();
    const today = localToday();
    await create(api, { dueDate: today });
    const shared = await create(api, { dueDate: today, scope: "shared", title: "アンケート" });
    await api.setTaskDone!({ id: shared.id, done: true });
    await create(api, {
      dueDate: today,
      scope: "shared",
      title: "一部の人へ",
      assigneeIds: ["dev-user"],
    });
    render(<BoardApp api={api} mode="today" />);
    const heading = await screen.findByRole("heading", { level: 2, name: "〆切" });
    const column = heading.closest("section") as HTMLElement;
    expect(column.querySelectorAll(".task-line")).toHaveLength(1);
    expect(column).toHaveTextContent("共通 アンケート");
    expect(document.body).not.toHaveTextContent("成績の入力");
    expect(document.body).not.toHaveTextContent("一部の人へ");
    expect(document.body).not.toHaveTextContent("（済）");
  });
});

it("never offers tasks on the public page", async () => {
  const api = createDevApi();
  const view = (await api.getBootstrap()).views.find((v) => v.audience === "family")!;
  const { token } = await api.createPublicViewToken({ viewId: view.id });
  render(<PublicApp api={createDevPublicApi(token)} />);
  await waitFor(() => expect(document.querySelector("table")).not.toBeNull());
  expect(document.querySelector(".task-line")).toBeNull();
  expect(screen.queryByText("タスク")).toBeNull();
});

it("judges a deadline by its minute, or by the end of its day", () => {
  const now = new Date(2026, 11, 21, 16, 30);
  const past = (dueDate: string, dueTime: string | null) => isPastDue({ dueDate, dueTime }, now);
  expect(past("2026-12-20", null)).toBe(true);
  expect(past("2026-12-21", null)).toBe(false);
  expect(past("2026-12-21", "16:29")).toBe(true);
  expect(past("2026-12-21", "16:30")).toBe(false);
  expect(past("2026-12-22", "08:00")).toBe(false);
});
