import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import { createDevApi } from "../src/devAdapter";

/**
 * The staff's requests (Issue #266): a member who cannot write
 * the table sends a request from a cell; an editor (an
 * administrator, for leave) approves it — corrected first if
 * need be — or rejects it with a reason; the sender follows it
 * in 自分の要望; who may see a request is a school setting.
 */

afterEach(cleanup);

/** The events column is the first data cell of a day's row. */
function cell(date: string, columnIndex: number): HTMLElement {
  const row = document.querySelector(`tr[data-date="${date}"]`);
  if (!row) throw new Error(`row not found: ${date}`);
  const td = row.querySelectorAll("td")[columnIndex];
  if (!td) throw new Error(`cell not found: ${date} col ${columnIndex}`);
  return td as HTMLElement;
}

async function renderApp(api: ReturnType<typeof createDevApi>) {
  render(<App api={api} initialAnchor="2026-12-15" />);
  await screen.findByText("開発用小学校");
  await waitFor(() => expect(document.querySelector('tr[data-date="2026-12-21"]')).not.toBeNull());
}

/** Sends an event request through the API, as another member's
 *  screen would. */
async function sendEventRequest(
  api: ReturnType<typeof createDevApi>,
  title: string,
  date: string,
  memo: string | null = null,
) {
  if (!api.submitRequest) throw new Error("no submitRequest");
  return api.submitRequest({
    subjectKind: "event",
    templateKey: "event",
    record: {
      id: `draft-${title}`,
      kind: "event",
      title,
      kindLabel: null,
      datePrecision: "day",
      startsOn: date,
      endsOn: date,
      time: null,
      locationId: null,
      locationText: null,
      purpose: null,
      description: null,
      visibility: "staff_only",
      targets: [],
      impacts: [],
      assignees: [],
    },
    values: [],
    memo,
  });
}

/** The events on the table for one day. */
async function eventsOn(api: ReturnType<typeof createDevApi>, date: string) {
  const bootstrap = await api.getBootstrap();
  const viewId = bootstrap.views[0]?.id ?? "";
  const range = await api.getRange({ from: date, to: date, viewId });
  return range.days.flatMap((d) => d.events);
}

describe("requests (Issue #266)", () => {
  it("a Viewer sends a request from a cell; it waits, marked, off the table", async () => {
    const api = createDevApi({ role: "Viewer" });
    await renderApp(api);

    const events = cell("2026-12-21", 0);
    fireEvent.click(events);
    fireEvent.click(within(events).getByRole("button", { name: "要望を出す" }));
    const dialog = await screen.findByRole("dialog", { name: "要望を出す（行事）" });
    const inDialog = within(dialog);
    // Only what the entry needs: no style, no attachments, no
    // delete — and a note to whoever decides.
    expect(inDialog.queryByRole("button", { name: "削除" })).not.toBeInTheDocument();
    expect(inDialog.queryByText("添付ファイル")).not.toBeInTheDocument();
    fireEvent.change(inDialog.getByLabelText("件名"), { target: { value: "読み聞かせ会" } });
    fireEvent.change(inDialog.getByLabelText(/ひとことメモ/), {
      target: { value: "図書委員会で相談済みです" },
    });
    fireEvent.click(inDialog.getByRole("button", { name: "要望を出す" }));

    expect(await within(events).findByRole("status")).toHaveTextContent(
      "要望を出しました。承認されると表に入ります。",
    );
    // Off the table: no event was written.
    const written = { items: await eventsOn(api, "2026-12-21") };
    expect(written.items.map((e) => e["title"])).not.toContain("読み聞かせ会");
    // Kept as a request, with the note.
    const mine = await api.getMyRequests?.();
    expect(mine?.items).toHaveLength(1);
    expect(mine?.items[0]).toMatchObject({
      status: "pending",
      memo: "図書委員会で相談済みです",
      fromDate: "2026-12-21",
    });
    // The cell carries the mark; it opens the request.
    const mark = await within(cell("2026-12-21", 0)).findByRole("button", {
      name: "要望（1件）を見る",
    });
    fireEvent.click(mark);
    const list = await screen.findByRole("dialog", { name: /の要望$/ });
    expect(within(list).getByText(/読み聞かせ会/)).toBeInTheDocument();
    // The sender may withdraw it while it waits.
    fireEvent.click(within(list).getByRole("button", { name: "取り下げる" }));
    expect(await within(list).findByText("要望を取り下げました。")).toBeInTheDocument();
    expect((await api.getMyRequests?.())?.items).toHaveLength(0);
  });

  it("an editor approves a request from the confirmation queue, and undo takes it back", async () => {
    const api = createDevApi();
    await sendEventRequest(api, "読み聞かせ会", "2026-12-21", "図書委員会で相談済みです");
    await renderApp(api);

    // The queue's button carries the count of requests to decide.
    const queue = await screen.findByRole("button", { name: /^確認待ち（要望1件）$/ });
    fireEvent.click(queue);
    const dialog = await screen.findByRole("dialog", { name: "確認待ちの一覧" });
    const inDialog = within(dialog);
    const card = (await inDialog.findByText(/読み聞かせ会/)).closest("li") as HTMLElement;
    expect(within(card).getByText("図書委員会で相談済みです")).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "承認する" }));
    await waitFor(() => expect(inDialog.queryByText(/読み聞かせ会/)).not.toBeInTheDocument());

    // On the table, as a confirmed entry.
    const written = { items: await eventsOn(api, "2026-12-21") };
    const entry = written.items.find((e) => e["title"] === "読み聞かせ会");
    expect(entry).toBeDefined();
    const [approved] = (await api.getRequests?.({ status: "approved" }))?.items ?? [];
    expect(approved?.createdSubjectId).toBe(entry?.["id"]);

    // Undo walks the approval back: the entry leaves the
    // table, the request waits again.
    fireEvent.click(inDialog.getByRole("button", { name: "閉じる" }));
    fireEvent.click(await screen.findByRole("button", { name: /元に戻す/ }));
    await waitFor(async () => {
      const after = { items: await eventsOn(api, "2026-12-21") };
      expect(after.items.map((e) => e["title"])).not.toContain("読み聞かせ会");
    });
    const pending = (await api.getRequests?.({ status: "pending" }))?.items ?? [];
    expect(pending.map((r) => r.status)).toEqual(["pending"]);
  });

  it("an editor corrects a request before approving it", async () => {
    const api = createDevApi();
    await sendEventRequest(api, "読み聞かせ", "2026-12-21");
    await renderApp(api);

    fireEvent.click(await screen.findByRole("button", { name: /^確認待ち/ }));
    const dialog = await screen.findByRole("dialog", { name: "確認待ちの一覧" });
    const card = (await within(dialog).findByText(/読み聞かせ/)).closest("li") as HTMLElement;
    fireEvent.click(within(card).getByRole("button", { name: "直して承認する" }));
    const form = await screen.findByRole("dialog", { name: "要望を直して承認する（行事）" });
    fireEvent.change(within(form).getByLabelText("件名"), { target: { value: "読み聞かせ会" } });
    fireEvent.click(within(form).getByRole("button", { name: "この内容で承認する" }));

    await waitFor(async () => {
      const written = { items: await eventsOn(api, "2026-12-21") };
      expect(written.items.map((e) => e["title"])).toContain("読み聞かせ会");
    });
    const written = { items: await eventsOn(api, "2026-12-21") };
    expect(written.items.map((e) => e["title"])).not.toContain("読み聞かせ");
  });

  it("a rejection carries its reason back to the sender", async () => {
    const api = createDevApi();
    await sendEventRequest(api, "お楽しみ会", "2026-12-25");
    await renderApp(api);

    fireEvent.click(await screen.findByRole("button", { name: /^確認待ち/ }));
    const dialog = await screen.findByRole("dialog", { name: "確認待ちの一覧" });
    const card = (await within(dialog).findByText(/お楽しみ会/)).closest("li") as HTMLElement;
    fireEvent.click(within(card).getByRole("button", { name: "却下する" }));
    fireEvent.change(within(card).getByLabelText(/却下の理由/), {
      target: { value: "終業式の日なので、前の日にしてください" },
    });
    fireEvent.click(within(card).getByRole("button", { name: "却下を確定する" }));
    await waitFor(() => expect(within(dialog).queryByText(/お楽しみ会/)).not.toBeInTheDocument());

    const [rejected] = (await api.getMyRequests?.())?.items ?? [];
    expect(rejected).toMatchObject({
      status: "rejected",
      rejectReason: "終業式の日なので、前の日にしてください",
    });
    const written = { items: await eventsOn(api, "2026-12-25") };
    expect(written.items.map((e) => e["title"])).not.toContain("お楽しみ会");
  });

  it("an Editor is shown only the count of leave requests, which the administrator handles", async () => {
    const api = createDevApi({ role: "Editor", seedRequests: true });
    await renderApp(api);

    fireEvent.click(await screen.findByRole("button", { name: /^確認待ち/ }));
    const dialog = await screen.findByRole("dialog", { name: "確認待ちの一覧" });
    const inDialog = within(dialog);
    expect(await inDialog.findByText(/2年 学年集会/)).toBeInTheDocument();
    expect(inDialog.getByText(/このほかに、休暇の要望が 1 件あります/)).toBeInTheDocument();
    // Neither whose leave it is nor why.
    expect(inDialog.queryByText(/通院のため/)).not.toBeInTheDocument();
  });

  it("a Viewer follows what they sent in 自分の要望", async () => {
    const api = createDevApi({ role: "Viewer", seedRequests: true });
    await renderApp(api);

    // A Viewer has no confirmation queue; its place is their
    // own requests.
    expect(screen.queryByRole("button", { name: /^確認待ち/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "自分の要望" }));
    const panel = await screen.findByRole("dialog", { name: "自分の要望" });
    const inPanel = within(panel);
    expect(await inPanel.findByText(/読み聞かせ/)).toBeInTheDocument();
    expect(inPanel.getByRole("heading", { name: /承認待ち/ })).toBeInTheDocument();
    expect(inPanel.getByRole("heading", { name: /承認済み/ })).toBeInTheDocument();
    expect(inPanel.getByRole("heading", { name: /却下/ })).toBeInTheDocument();
    expect(inPanel.getByText("終業式の日なので、前の日にしてください")).toBeInTheDocument();
    // Someone else's requests are not theirs to see under the
    // default setting.
    expect(inPanel.queryByText(/2年 学年集会/)).not.toBeInTheDocument();
  });

  it("the settings choose who may see the requests", async () => {
    const api = createDevApi();
    await renderApp(api);
    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    const page = (await screen.findByRole("heading", { name: "設定" })).closest(
      ".settings-page",
    ) as HTMLElement;
    const inPage = within(page);
    await inPage.findByRole("heading", { name: "はじめに" });
    fireEvent.click(inPage.getByRole("button", { name: "要望の見える範囲" }));
    await inPage.findByRole("heading", { name: "要望の見える範囲" });

    expect(inPage.getByRole("radio", { name: /出した本人と/ })).toBeChecked();
    fireEvent.click(inPage.getByRole("radio", { name: /教職員全員/ }));
    fireEvent.click(inPage.getByRole("button", { name: "見える範囲を保存" }));
    await waitFor(async () =>
      expect((await api.getDefinitions()).settings?.requestVisibility).toBe("all_staff"),
    );
  });
});
