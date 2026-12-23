import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import type { ScheduleApi } from "../src/api";
import { leaveHoursNotice } from "../src/detail/LeaveSlotsEditor";
import { DetailModal } from "../src/DetailModal";
import { createDevApi, DEV_BOOTSTRAP } from "../src/devAdapter";
import type { BootstrapData } from "../src/types";

afterEach(cleanup);

// The detail modal (Issue #37; DESIGN schedule 6.3 / 6.3.1):
// clicking an existing entry opens it, the fields follow the
// entry's kind template, and every field of the record can be
// settled there — the clock dial and direct text entry being two
// hands on the same time (6.4). The development adapter stands
// in for the server, with its in-memory semantics: a write is
// what the next getRange shows.

function withRole(api: ScheduleApi, role: string, permissions: string[]): ScheduleApi {
  return {
    ...api,
    getBootstrap: async (): Promise<BootstrapData> => {
      const bootstrap = await api.getBootstrap();
      return { ...bootstrap, role, permissions };
    },
  };
}

/** Binds a 提出先 text item to the deadline template, the way a
 *  school would in the settings screen (追加項目）. The values
 *  live in this wrapper's own map: the adapter's setEventValues
 *  resolves item definitions against its own fixture, which does
 *  not know the item this wrapper binds. */
function withSubmitItem(api: ScheduleApi): ScheduleApi {
  const values = new Map<string, { itemDefinitionId: string; valueText: string }[]>();
  return {
    ...api,
    getBootstrap: async (): Promise<BootstrapData> => {
      const bootstrap = await api.getBootstrap();
      return {
        ...bootstrap,
        itemDefinitions: [
          ...bootstrap.itemDefinitions,
          {
            id: "item-submit-to",
            key: "submit_to",
            name: "提出先",
            valueType: "text",
            targetGroupId: null,
            targetPlatformAxis: null,
            granularity: "event",
            defaultVisibility: "staff_only",
            sort: 9,
            options: [],
          },
        ],
        kindTemplates: bootstrap.kindTemplates.map((t) =>
          t.key === "deadline" ? { ...t, itemDefinitionIds: ["item-submit-to"] } : t,
        ),
      };
    },
    getEventValues: async (input) =>
      (values.get(input.subjectId) ?? []).map((row, i) => ({
        id: `wrap-v-${i}`,
        itemDefinitionId: row.itemDefinitionId,
        targetId: null,
        targetRef: null,
        valueText: row.valueText,
        valueTime: null,
        valueTimeEnd: null,
        valueNumber: null,
        valueBoolean: null,
        valueOptionId: null,
        valuePersonId: null,
      })),
    setEventValues: async (input) => {
      values.set(
        input.subjectId,
        input.values.map((v) => ({
          itemDefinitionId: v.itemDefinitionId,
          valueText: v.value as string,
        })),
      );
      return [];
    },
  };
}

/** Binds a 集合時刻 time item to the event template, the way a
 *  school would in the settings screen （追加項目）. The values
 *  live in this wrapper's own map, for the same reason as
 *  withSubmitItem's; savedValues reads back what a save sent. */
function withClockItem(api: ScheduleApi): {
  api: ScheduleApi;
  savedValues: () => { itemDefinitionId: string; value: unknown }[];
} {
  const values = new Map<string, { itemDefinitionId: string; value: unknown }[]>();
  const wrapped: ScheduleApi = {
    ...api,
    getBootstrap: async (): Promise<BootstrapData> => {
      const bootstrap = await api.getBootstrap();
      return {
        ...bootstrap,
        itemDefinitions: [
          ...bootstrap.itemDefinitions,
          {
            id: "item-gather-time",
            key: "gather_time",
            name: "集合時刻",
            valueType: "time",
            targetGroupId: null,
            targetPlatformAxis: null,
            granularity: "event",
            defaultVisibility: "staff_only",
            sort: 9,
            options: [],
          },
        ],
        kindTemplates: bootstrap.kindTemplates.map((t) =>
          t.key === "event" ? { ...t, itemDefinitionIds: ["item-gather-time"] } : t,
        ),
      };
    },
    getEventValues: async (input) =>
      (values.get(input.subjectId) ?? []).map((row, i) => ({
        id: `wrap-v-${i}`,
        itemDefinitionId: row.itemDefinitionId,
        targetId: null,
        targetRef: null,
        valueText: null,
        valueTime: typeof row.value === "string" ? row.value : null,
        valueTimeEnd: null,
        valueNumber: null,
        valueBoolean: null,
        valueOptionId: null,
        valuePersonId: null,
      })),
    setEventValues: async (input) => {
      values.set(
        input.subjectId,
        input.values.map((v) => ({ itemDefinitionId: v.itemDefinitionId, value: v.value })),
      );
      return [];
    },
  };
  return { api: wrapped, savedValues: () => [...values.values()].flat() };
}

/** The button that opens an entry's detail modal: the entry's
 *  own line, told apart from the 編集 / 削除 buttons beside it
 *  (their aria-labels carry the entry's text too). */
function entryButton(cell: HTMLElement, text: string): HTMLElement {
  const found = [...cell.querySelectorAll<HTMLElement>("button.entry-open")].find((b) =>
    b.textContent?.includes(text),
  );
  if (!found) throw new Error(`no entry button for ${text}`);
  return found;
}

/** One cell of the staff month table, by date and column order:
 *  0 行事 / 1 給食 / 2 下校時刻 / 3 バス / 4 清掃 / 5 日番 /
 *  6 〆切 / 7 職員動静 / 8 休暇. */
function cellFor(date: string, columnIndex: number): HTMLElement {
  const row = document.querySelector(`tr[data-date="${date}"]`);
  if (!row) throw new Error(`no row for ${date}`);
  const cell = row.querySelectorAll("td")[columnIndex];
  if (!cell) throw new Error(`no cell ${columnIndex} for ${date}`);
  return cell as HTMLElement;
}

async function renderApp(api: ScheduleApi) {
  render(<App api={api} initialAnchor="2026-11-15" />);
  await screen.findByText("開発用小学校");
  // The range lands after the bootstrap; wait for the table's rows.
  await waitFor(() => expect(document.querySelector('tr[data-date="2026-11-16"]')).not.toBeNull());
}

async function recordOn(
  api: ScheduleApi,
  date: string,
  kind: "events" | "absences",
  match: (r: Record<string, unknown>) => boolean,
): Promise<Record<string, unknown>> {
  const range = await api.getRange({
    from: "2026-11-01",
    to: "2026-11-30",
    viewId: "view-month-staff",
  });
  const day = range.days.find((d) => d.date === date);
  const found = day?.[kind].find(match);
  if (!found) throw new Error(`record not found on ${date}`);
  return found;
}

describe("the detail modal (Issue #37)", () => {
  it("the fields follow the kind template: a leave has no title and no place", async () => {
    const api = createDevApi();
    await renderApp(api);

    // The leave on 11/13, in the leave column (Issue #217).
    fireEvent.click(
      within(cellFor("2026-11-13", 8)).getByRole("button", { name: "佐藤先生 年休1日" }),
    );
    const leave = await screen.findByRole("dialog", { name: "休暇の詳細" });
    expect(within(leave).getByLabelText("取得者")).toHaveValue("teacher-2");
    expect(within(leave).getByLabelText("休暇分類")).toHaveValue("annual");
    expect(within(leave).getByLabelText("メモ")).toBeInTheDocument();
    // No title field, no place, no purpose: 6.3.1's leave form.
    expect(within(leave).queryByLabelText("件名")).not.toBeInTheDocument();
    expect(within(leave).queryByLabelText("場所")).not.toBeInTheDocument();
    expect(within(leave).queryByLabelText("用務")).not.toBeInTheDocument();
    fireEvent.keyDown(leave, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    // An event shows the full 6.3 table instead.
    fireEvent.click(within(cellFor("2026-11-06", 0)).getByRole("button", { name: "授業参観" }));
    const event = await screen.findByRole("dialog", { name: "行事の詳細" });
    expect(within(event).getByLabelText("件名")).toHaveValue("授業参観");
    expect(within(event).getByLabelText("場所")).toBeInTheDocument();
    expect(within(event).getByLabelText("登録済みの人から担当者を選ぶ")).toBeInTheDocument();
    expect(within(event).getByLabelText("見せる相手")).toBeInTheDocument();

    // A trip is led by its person and carries its purpose （用務）.
    fireEvent.keyDown(event, { key: "Escape" });
    fireEvent.click(
      within(cellFor("2026-11-20", 7)).getByRole("button", { name: "田中先生 県教研大会" }),
    );
    const trip = await screen.findByRole("dialog", { name: "出張の詳細" });
    expect(within(trip).getByLabelText("出張者")).toHaveValue("teacher-1");
    expect(within(trip).getByLabelText("用務")).toHaveValue("県教研大会");
    expect(within(trip).queryByLabelText("件名")).not.toBeInTheDocument();

    // The trip's place （場所， Issue #177): empty for this
    // fixture. Setting it saves with the record, and the cell
    // line gains it in brackets behind the purpose.
    const locationInput = within(trip).getByLabelText("場所");
    expect(locationInput).toHaveValue("");
    fireEvent.change(locationInput, { target: { value: "県庁" } });
    fireEvent.click(within(trip).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // The dialog closing and the cell line being redrawn with the
    // saved place are separate moments; wait for the redrawn line
    // itself instead of reading the cell right after the close.
    await within(cellFor("2026-11-20", 7)).findByRole("button", {
      name: "田中先生 県教研大会（県庁）",
    });
  }, 20000);

  it("a leave's time can be given as slots in the modal (Issue #202)", async () => {
    const base = createDevApi();
    const saved: Record<string, unknown>[] = [];
    const api: ScheduleApi = {
      ...base,
      updateAbsence: async (input) => {
        saved.push(input.absence);
        return base.updateAbsence(input);
      },
    };
    await renderApp(api);

    fireEvent.click(
      within(cellFor("2026-11-13", 8)).getByRole("button", { name: "佐藤先生 年休1日" }),
    );
    const leave = await screen.findByRole("dialog", { name: "休暇の詳細" });
    // The leave's modes: 終日・区分・時間帯 (no 午前・午後・
    // 時限指定 offered for a leave's input).
    fireEvent.click(within(leave).getByRole("button", { name: "区分" }));
    expect(within(leave).queryByRole("button", { name: "午前" })).not.toBeInTheDocument();
    expect(within(leave).queryByRole("button", { name: "時限指定" })).not.toBeInTheDocument();
    fireEvent.click(within(leave).getByRole("checkbox", { name: /②/ }));
    fireEvent.click(within(leave).getByRole("checkbox", { name: /③/ }));
    expect(within(leave).getByText("年休②③")).toBeInTheDocument();
    fireEvent.click(within(leave).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(saved).toHaveLength(1);
    expect(saved[0]?.["time"]).toEqual({
      kind: "leave_slots",
      slotIds: ["slot-2", "slot-3"],
      hoursBefore: null,
      hoursAfter: null,
      startsBefore: null,
      startsAfter: null,
    });
    await within(cellFor("2026-11-13", 8)).findByRole("button", {
      name: "13:25〜16:40 佐藤先生 年休②③",
    });
  }, 20000);

  it("the clock dial and direct text entry save the same time", async () => {
    const api = createDevApi();
    await renderApp(api);
    const openEvent = async () => {
      fireEvent.click(entryButton(cellFor("2026-11-06", 0), "授業参観"));
      return screen.findByRole("dialog", { name: "行事の詳細" });
    };
    const savedTime = async () =>
      (await recordOn(api, "2026-11-06", "events", (e) => e["title"] === "授業参観"))["time"];

    // Direct text entry: 9:30 typed into the start picker's input.
    let dialog = await openEvent();
    fireEvent.click(within(dialog).getByRole("button", { name: "終日" }));
    expect(within(dialog).queryByLabelText("開始（直接入力）")).toBeNull();
    expect(within(dialog).getByText(/終日のため/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "時間帯" }));
    const startInput = within(dialog).getByLabelText("開始（直接入力）");
    fireEvent.change(startInput, { target: { value: "9:30" } });
    fireEvent.keyDown(startInput, { key: "Enter" });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const directTime = await savedTime();
    expect(directTime).toEqual({ kind: "clock", startsAt: "09:30", endsAt: null });

    // Move it away by text, then bring it back with the dial:
    // 9時, 30分 — the same 09:30 the typing produced. The dial
    // is a 24-hour double ring (Issue #192), so no AM/PM button
    // is involved.
    // The reopened modal reads the cell's record, so wait until
    // the range reload has landed in the cell's line.
    await waitFor(() =>
      expect(entryButton(cellFor("2026-11-06", 0), "授業参観").textContent).toContain("09:30"),
    );
    dialog = await openEvent();
    const startInput2 = within(dialog).getByLabelText("開始（直接入力）");
    fireEvent.change(startInput2, { target: { value: "14:00" } });
    fireEvent.keyDown(startInput2, { key: "Enter" });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await savedTime()).toEqual({ kind: "clock", startsAt: "14:00", endsAt: null });

    await waitFor(() =>
      expect(entryButton(cellFor("2026-11-06", 0), "授業参観").textContent).toContain("14:00"),
    );
    dialog = await openEvent();
    fireEvent.click(within(dialog).getByRole("button", { name: "開始を時計盤で選ぶ" }));
    // The dial floats at the page root, outside the modal's box
    // (Issue #333).
    const dialBox = document.querySelector(".clock-picker-overlay .clock-dial-box");
    if (!dialBox) throw new Error("the dial did not open");
    const dial = within(dialBox as HTMLElement);
    expect(dial.queryByRole("button", { name: "午前" })).not.toBeInTheDocument();
    expect(dial.queryByRole("button", { name: "午後" })).not.toBeInTheDocument();
    fireEvent.click(dial.getByRole("button", { name: "9時" }));
    fireEvent.click(dial.getByRole("button", { name: "30分" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await savedTime()).toEqual(directTime);
  }, 20000);

  it("a time item in the modal is picked on the 24-hour dial (Issue #192)", async () => {
    const { api, savedValues } = withClockItem(createDevApi());
    await renderApp(api);
    fireEvent.click(entryButton(cellFor("2026-11-06", 0), "授業参観"));
    const dialog = await screen.findByRole("dialog", { name: "行事の詳細" });
    await waitFor(() =>
      expect(within(dialog).getByLabelText("集合時刻（直接入力）")).toBeEnabled(),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "集合時刻を時計盤で選ぶ" }));
    // The inner ring picks an afternoon hour in one press. The
    // dial floats at the page root (Issue #333).
    const overlay = document.querySelector(".clock-picker-overlay") as HTMLElement;
    // A press on the floating dial is a press inside the modal's
    // own business: neither the modal nor its cell closes.
    const hour = within(overlay).getByRole("button", { name: "15時" });
    fireEvent.pointerDown(hour, { button: 0 });
    expect(screen.getByRole("dialog", { name: "行事の詳細" })).toBeInTheDocument();
    fireEvent.click(hour);
    fireEvent.click(within(overlay).getByRole("button", { name: "45分" }));
    expect(within(dialog).getByLabelText("集合時刻（直接入力）")).toHaveValue("15:45");
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(savedValues()).toContainEqual({ itemDefinitionId: "item-gather-time", value: "15:45" });
  }, 20000);

  it("a time can be given as lesson periods of the day's pattern", async () => {
    const api = createDevApi();
    await renderApp(api);
    fireEvent.click(entryButton(cellFor("2026-11-06", 0), "授業参観"));
    const dialog = await screen.findByRole("dialog", { name: "行事の詳細" });
    fireEvent.click(within(dialog).getByRole("button", { name: "時限指定" }));
    // A click inside the modal must not activate the cell behind
    // it (no inline editor opens under the modal).
    expect(screen.queryByLabelText("行事の入力（2026-11-06）")).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("開始時限"), { target: { value: "2" } });
    fireEvent.change(within(dialog).getByLabelText("終了時限"), { target: { value: "3" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const record = await recordOn(api, "2026-11-06", "events", (e) => e["title"] === "授業参観");
    expect(record["time"]).toEqual({ kind: "periods", from: 2, to: 3 });
  }, 20000);

  it("a place from the list saves as the location; a typed place stays free text", async () => {
    const api = createDevApi();
    await renderApp(api);
    const openEvent = async () => {
      fireEvent.click(entryButton(cellFor("2026-11-25", 0), "音楽発表会"));
      return screen.findByRole("dialog", { name: "行事の詳細" });
    };
    let dialog = await openEvent();
    fireEvent.click(within(dialog).getByRole("button", { name: "終日" }));
    expect(within(dialog).queryByLabelText("開始（直接入力）")).toBeNull();
    expect(within(dialog).getByText(/終日のため/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("場所"), { target: { value: "体育館" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    let record = await recordOn(api, "2026-11-25", "events", (e) => e["title"] === "音楽発表会");
    expect(record["locationId"]).toBe("loc-gym");
    expect(record["locationText"]).toBeNull();

    dialog = await openEvent();
    fireEvent.change(within(dialog).getByLabelText("場所"), { target: { value: "市民会館" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    record = await recordOn(api, "2026-11-25", "events", (e) => e["title"] === "音楽発表会");
    expect(record["locationId"]).toBeNull();
    expect(record["locationText"]).toBe("市民会館");
  }, 20000);

  it("an Editor confirms a tentative entry from the modal; a Viewer is offered no confirmation", async () => {
    const api = createDevApi();
    await renderApp(api);
    // The tentative trip on 11/24 （鈴木先生）.
    fireEvent.click(entryButton(cellFor("2026-11-24", 7), "市教研研修会"));
    const dialog = await screen.findByRole("dialog", { name: "出張の詳細" });
    expect(within(dialog).getByLabelText("確定度")).toHaveValue("tentative");
    fireEvent.click(within(dialog).getByRole("button", { name: "確定する" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const confirmed = await recordOn(api, "2026-11-24", "absences", (a) => a["id"] === "abs-3");
    expect(confirmed["certainty"]).toBe("confirmed");
  }, 20000);

  it("a Viewer sees the certainty but no way to change it", async () => {
    const api = withRole(createDevApi(), "Viewer", ["view.read"]);
    await renderApp(api);
    // The Viewer's own trip (teacher-1) on 11/20.
    fireEvent.click(
      within(cellFor("2026-11-20", 7)).getByRole("button", { name: "田中先生 県教研大会" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "出張の詳細" });
    expect(within(dialog).queryByRole("button", { name: "確定する" })).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText("確定度")).not.toBeInTheDocument();
    expect(within(dialog).getByText("確定")).toBeInTheDocument();
  }, 20000);

  it("the text style fields are an Editor's/Admin's alone: a Viewer is not offered them (Issue #250 follow-up)", async () => {
    // As the dev Admin, the trip's detail offers the style fields.
    const adminApi = createDevApi();
    await renderApp(adminApi);
    fireEvent.click(
      within(cellFor("2026-11-20", 7)).getByRole("button", { name: "田中先生 県教研大会" }),
    );
    let dialog = await screen.findByRole("dialog", { name: "出張の詳細" });
    expect(within(dialog).getByText("文字の見た目")).toBeInTheDocument();
    expect(within(dialog).getByRole("checkbox", { name: "太字" })).toBeInTheDocument();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    cleanup();

    // A Viewer opening their own trip — a form they may fill in
    // and save — is offered no style fields: setting the style
    // is an Editor's or an Admin's work (ODN's decision,
    // 2026-12-18), and the platform takes none from them either.
    const viewerApi = withRole(createDevApi(), "Viewer", ["view.read"]);
    await renderApp(viewerApi);
    fireEvent.click(
      within(cellFor("2026-11-20", 7)).getByRole("button", { name: "田中先生 県教研大会" }),
    );
    dialog = await screen.findByRole("dialog", { name: "出張の詳細" });
    expect(within(dialog).queryByText("文字の見た目")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("group", { name: "文字の色" })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("checkbox", { name: "太字" })).not.toBeInTheDocument();
  }, 20000);

  it("a hidden leave's record — no style keys in its shape — offers no style fields (Issue #250 follow-up)", () => {
    const api = createDevApi();
    const template = DEV_BOOTSTRAP.kindTemplates.find((t) => t.key === "leave");
    if (!template) throw new Error("no leave template");
    const base = {
      id: "abs-x",
      staffId: "teacher-2",
      fromDate: "2026-11-13",
      toDate: "2026-11-13",
      time: { kind: "all_day" },
      kind: "leave",
      certainty: "confirmed",
      roleId: null,
      groupId: null,
      revision: 1,
    };
    // The restricted shape the platform answers a colleague
    // with: no subdivision, no texts — and no style keys, the
    // style being private under the subdivision's judgment.
    render(
      <DetailModal
        target={{
          subjectKind: "absence",
          template,
          record: { ...base },
          date: "2026-11-13",
          dayScheduleId: "pattern-a",
        }}
        bootstrap={DEV_BOOTSTRAP}
        api={api}
        onSaved={() => {}}
        onUnauthorizedError={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.queryByText("文字の見た目")).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "太字" })).not.toBeInTheDocument();
    cleanup();

    // The same leave in its full shape — the person's own read,
    // or an Admin's — carries the style, and the fields are
    // there, showing it.
    render(
      <DetailModal
        target={{
          subjectKind: "absence",
          template,
          record: {
            ...base,
            subdivisionKey: "annual",
            purpose: null,
            note: null,
            location: null,
            textColor: "red",
            bold: true,
          },
          date: "2026-11-13",
          dayScheduleId: "pattern-a",
        }}
        bootstrap={DEV_BOOTSTRAP}
        api={api}
        onSaved={() => {}}
        onUnauthorizedError={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText("文字の見た目")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "太字" })).toBeChecked();
  });

  it("the popover's 詳細を開く opens the modal on the new entry", async () => {
    const api = createDevApi();
    await renderApp(api);
    const eventsCell = cellFor("2026-11-16", 0);
    fireEvent.click(eventsCell);
    const input = within(eventsCell).getByLabelText(/行事の入力/);
    fireEvent.change(input, { target: { value: "運動会" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const popover = await screen.findByRole("dialog", { name: "運動会のクイック入力" });
    fireEvent.click(within(popover).getByRole("button", { name: "詳細を開く" }));
    const dialog = await screen.findByRole("dialog", { name: "行事の詳細" });
    expect(within(dialog).getByLabelText("件名")).toHaveValue("運動会");
    for (const name of ["1年", "①便"]) {
      const button = within(dialog).getByRole("button", { name });
      for (const pressed of ["true", "false"]) {
        fireEvent.click(button);
        expect(button).toHaveAttribute("aria-pressed", pressed);
      }
    }
    fireEvent.click(within(dialog).getByRole("button", { name: "赤" }));
    fireEvent.click(within(dialog).getByLabelText("太字"));
    fireEvent.change(within(dialog).getByLabelText("バッジ"), {
      target: { value: "badge-confirm" },
    });
    const preview = dialog.querySelector(".detail-preview")!;
    expect(preview).toHaveTextContent("確認");
    expect(preview.querySelector(".entry-color-red.entry-bold")).toHaveTextContent("運動会");
    expect(screen.queryByRole("dialog", { name: /クイック入力/ })).not.toBeInTheDocument();
  }, 20000);

  it("an entry can be deleted from the modal", async () => {
    const api = createDevApi();
    await renderApp(api);
    fireEvent.click(within(cellFor("2026-11-18", 0)).getByRole("button", { name: "避難訓練" }));
    const dialog = await screen.findByRole("dialog", { name: "行事の詳細" });
    fireEvent.click(within(dialog).getByRole("button", { name: "この行事を削除" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "削除する" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() =>
      expect(within(cellFor("2026-11-18", 0)).queryByText("避難訓練")).not.toBeInTheDocument(),
    );
    const range = await api.getRange({
      from: "2026-11-01",
      to: "2026-11-30",
      viewId: "view-month-staff",
    });
    expect(
      range.days
        .find((d) => d.date === "2026-11-18")
        ?.events.some((e) => e["title"] === "避難訓練"),
    ).toBe(false);
  }, 20000);

  it("a kind's bound additional item is edited in the modal and saved as an event value", async () => {
    const api = withSubmitItem(createDevApi());
    await renderApp(api);
    // A deadline typed into its own column; the popover opens and
    // is closed, then the entry itself opens the modal.
    const deadlineCell = cellFor("2026-11-16", 6);
    fireEvent.click(deadlineCell);
    const input = within(deadlineCell).getByLabelText(/〆切の入力/);
    fireEvent.change(input, { target: { value: "成績票提出" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const popover = await screen.findByRole("dialog", { name: "成績票提出のクイック入力" });
    fireEvent.click(within(popover).getByRole("button", { name: "クイック入力を閉じる" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: /クイック入力/ })).not.toBeInTheDocument(),
    );
    fireEvent.click(within(deadlineCell).getByRole("button", { name: "成績票提出" }));
    const dialog = await screen.findByRole("dialog", { name: "〆切の詳細" });
    expect(within(dialog).getByText("この〆切を削除")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("提出先").closest(".detail-place")).toContainElement(
      within(dialog).getByLabelText("場所"),
    );
    fireEvent.change(within(dialog).getByLabelText("提出先"), { target: { value: "教務部" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const created = await recordOn(api, "2026-11-16", "events", (e) => e["title"] === "成績票提出");
    const values = await api.getEventValues({
      subjectKind: "event",
      subjectId: created["id"] as string,
    });
    expect(values).toHaveLength(1);
    expect(values[0]?.valueText).toBe("教務部");
  }, 20000);

  it("the modal opens on the record as stored: a registered place shows by name", () => {
    const api = createDevApi();
    const template = DEV_BOOTSTRAP.kindTemplates.find((t) => t.key === "event");
    if (!template) throw new Error("no event template");
    render(
      <DetailModal
        target={{
          subjectKind: "event",
          template,
          record: {
            id: "ev-x",
            kind: "event",
            kindLabel: null,
            title: "音楽発表会",
            datePrecision: "day",
            startsOn: "2026-11-25",
            endsOn: "2026-11-25",
            time: { kind: "periods", from: 2, to: 3 },
            locationId: "loc-gym",
            locationText: null,
            description: null,
            certainty: "confirmed",
            visibility: "family",
            targets: [],
            impacts: [],
            assignees: [],
            revision: 1,
          },
          date: "2026-11-25",
          dayScheduleId: "pattern-a",
        }}
        bootstrap={DEV_BOOTSTRAP}
        api={api}
        onSaved={() => {}}
        onUnauthorizedError={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.getByLabelText("場所")).toHaveValue("体育館");
    expect(screen.getByLabelText("開始時限")).toHaveValue("2");
    expect(screen.getByLabelText("終了時限")).toHaveValue("3");
  });

  it("the summary shows certainty without internal confirmation metadata", () => {
    const api = createDevApi();
    const template = DEV_BOOTSTRAP.kindTemplates.find((t) => t.key === "event");
    if (!template) throw new Error("no event template");
    const base = {
      id: "ev-x",
      kind: "event",
      kindLabel: null,
      title: "音楽発表会",
      datePrecision: "day",
      startsOn: "2026-11-25",
      endsOn: "2026-11-25",
      time: null,
      locationId: null,
      locationText: null,
      description: null,
      visibility: "family",
      targets: [],
      impacts: [],
      assignees: [],
      revision: 1,
    };
    const renderModal = (record: Record<string, unknown>) =>
      render(
        <DetailModal
          target={{
            subjectKind: "event",
            template,
            record,
            date: "2026-11-25",
            dayScheduleId: "pattern-a",
          }}
          bootstrap={DEV_BOOTSTRAP}
          api={api}
          onSaved={() => {}}
          onUnauthorizedError={() => {}}
          onClose={() => {}}
        />,
      );

    const confirmed = renderModal({
      ...base,
      certainty: "confirmed",
      confirmedBy: "teacher-1",
      confirmedAt: "2026-11-02T09:30:00.000Z",
    });
    expect(confirmed.container.querySelector(".detail-summary")).toHaveTextContent("確定");
    expect(confirmed.container.querySelector(".detail-summary")?.getAttribute("title")).toMatch(
      /確定：田中先生（\d{4}-\d{2}-\d{2} \d{2}:\d{2}）/,
    );
    expect(confirmed.container).not.toHaveTextContent("teacher-1");
    expect(confirmed.container).not.toHaveTextContent("2026-11-02T");
    cleanup();

    const tentative = renderModal({
      ...base,
      certainty: "tentative",
      confirmedBy: null,
      confirmedAt: null,
    });
    expect(tentative.container.querySelector(".detail-summary")).not.toHaveAttribute("title");
    expect(within(tentative.container).queryByText(/確定：/)).not.toBeInTheDocument();
  });

  it("a provisional entry opens framed by its kind and stays a provisional when saved", async () => {
    const api = createDevApi();
    await renderApp(api);
    fireEvent.click(within(cellFor("2026-11-19", 7)).getByRole("button", { name: "生徒指導担当" }));
    const dialog = await screen.findByRole("dialog", { name: "出張の詳細" });
    expect(within(dialog).getByLabelText("出張者の名前")).toHaveValue("生徒指導担当");
    // Its name field is its person field: no picker beside it,
    // and the note points at that field (Issue #340).
    expect(within(dialog).queryByLabelText("出張者")).not.toBeInTheDocument();
    expect(
      within(dialog).getByText(/「出張者の名前」を名簿の名前に書き換えて保存/),
    ).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("メモ"), {
      target: { value: "担当は未定" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const record = await recordOn(
      api,
      "2026-11-19",
      "events",
      (e) => e["id"] === "ev-provisional-name",
    );
    // Still the provisional shape: kind "other", the template's
    // name as its label, the name carried as free text — and the
    // memo landed.
    expect(record["kind"]).toBe("other");
    expect(record["kindLabel"]).toBe("出張");
    expect(record["description"]).toBe("担当は未定");
    expect(within(cellFor("2026-11-19", 7)).getByText("生徒指導担当")).toBeInTheDocument();
  }, 20000);

  // A title-only provisional trip on 11/26 (Issue #340): its
  // text field is its 件名, and the person has a picker of its own.
  async function openTitleOnly(api: ScheduleApi): Promise<HTMLElement> {
    await renderApp(api);
    fireEvent.click(entryButton(cellFor("2026-11-26", 7), "生徒指導担当者部会"));
    return screen.findByRole("dialog", { name: "出張の詳細" });
  }
  const dayOf = async (api: ScheduleApi, date: string) => {
    const range = await api.getRange({
      from: "2026-11-01",
      to: "2026-11-30",
      viewId: "view-month-staff",
    });
    return range.days.find((d) => d.date === date)!;
  };
  const save = (dialog: HTMLElement) =>
    fireEvent.click(within(dialog).getByRole("button", { name: "保存する" }));

  it("choosing a person for a title-only provisional registers the absence, with the title, time, memo and files (Issue #340)", async () => {
    const api = createDevApi();
    await api.uploadAttachment!({
      subjectKind: "event",
      subjectId: "ev-provisional-title",
      file: new File(["%PDF-1.4"], "要項.pdf", { type: "application/pdf" }),
    });
    const dialog = await openTitleOnly(api);
    expect(within(dialog).getByLabelText("件名")).toHaveValue("生徒指導担当者部会");
    expect(within(dialog).getByText(/件名は用務として引き継がれます/)).toBeInTheDocument();
    const person = within(dialog).getByLabelText("出張者");
    expect(person).toHaveValue("");
    expect(within(person).getAllByRole("option")[0]).toHaveTextContent("選んでください");
    fireEvent.change(person, { target: { value: "teacher-2" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "午前" }));
    fireEvent.change(within(dialog).getByLabelText("メモ"), {
      target: { value: "資料を持参" },
    });
    save(dialog);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const absence = await recordOn(
      api,
      "2026-11-26",
      "absences",
      (a) => a["staffId"] === "teacher-2",
    );
    expect(absence).toMatchObject({
      kind: "business_trip",
      purpose: "生徒指導担当者部会",
      fromDate: "2026-11-26",
      toDate: "2026-11-26",
      time: { kind: "half_day", half: "am" },
      note: "資料を持参",
    });
    const day = await dayOf(api, "2026-11-26");
    expect(day.events.some((e) => e["id"] === "ev-provisional-title")).toBe(false);
    const files = await api.listAttachments!({
      subjectKind: "absence",
      subjectId: String(absence["id"]),
    });
    expect(files.map((f) => f.fileName)).toEqual(["要項.pdf"]);
  }, 20000);

  it("the purpose is the title as edited on the form when a person is chosen (Issue #340)", async () => {
    const api = createDevApi();
    const dialog = await openTitleOnly(api);
    fireEvent.change(within(dialog).getByLabelText("件名"), { target: { value: "県の部会" } });
    fireEvent.change(within(dialog).getByLabelText("出張者"), { target: { value: "teacher-2" } });
    save(dialog);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const absence = await recordOn(
      api,
      "2026-11-26",
      "absences",
      (a) => a["staffId"] === "teacher-2",
    );
    expect(absence["purpose"]).toBe("県の部会");
    // No memo on the form is no note, not an empty one.
    expect(absence["note"]).toBeNull();
  }, 20000);

  it("the title carried into the absence is trimmed when a person is chosen (Issue #340)", async () => {
    const api = createDevApi();
    const dialog = await openTitleOnly(api);
    fireEvent.change(within(dialog).getByLabelText("件名"), { target: { value: " 県の部会 " } });
    fireEvent.change(within(dialog).getByLabelText("出張者"), { target: { value: "teacher-2" } });
    save(dialog);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const absence = await recordOn(
      api,
      "2026-11-26",
      "absences",
      (a) => a["staffId"] === "teacher-2",
    );
    expect(absence["purpose"]).toBe("県の部会");
  }, 20000);

  it("a named provisional rewritten to a roster name carries its memo into the absence (Issue #340)", async () => {
    const api = createDevApi();
    const { masters } = await api.getBootstrap();
    const name = String(masters.staff.find((s) => s.id === "teacher-2")!.name);
    await renderApp(api);
    fireEvent.click(within(cellFor("2026-11-19", 7)).getByRole("button", { name: "生徒指導担当" }));
    const dialog = await screen.findByRole("dialog", { name: "出張の詳細" });
    fireEvent.change(within(dialog).getByLabelText("出張者の名前"), { target: { value: name } });
    fireEvent.change(within(dialog).getByLabelText("メモ"), {
      target: { value: "資料を持参" },
    });
    save(dialog);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const absence = await recordOn(
      api,
      "2026-11-19",
      "absences",
      (a) => a["staffId"] === "teacher-2" && a["note"] === "資料を持参",
    );
    expect(absence["kind"]).toBe("business_trip");
    const day = await dayOf(api, "2026-11-19");
    expect(day.events.some((e) => e["id"] === "ev-provisional-name")).toBe(false);
  }, 20000);

  it("a title-only provisional saved with nobody chosen stays provisional, its title edited (Issue #340)", async () => {
    const api = createDevApi();
    const before = (await dayOf(api, "2026-11-26")).absences.length;
    const dialog = await openTitleOnly(api);
    fireEvent.change(within(dialog).getByLabelText("件名"), { target: { value: "県の部会" } });
    save(dialog);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const day = await dayOf(api, "2026-11-26");
    expect(day.absences).toHaveLength(before);
    expect(day.events.find((e) => e["id"] === "ev-provisional-title")).toMatchObject({
      title: "県の部会",
      kind: "other",
      kindLabel: "出張",
      assignees: [],
    });
  }, 20000);

  it("when the title-only provisional cannot be removed, the form stays open and a retry registers nothing twice (Issue #340)", async () => {
    const base = createDevApi();
    let created = 0;
    let removals = 0;
    const api: ScheduleApi = {
      ...base,
      createAbsence: async (input) => {
        created += 1;
        return base.createAbsence(input);
      },
      deleteEvent: async (input) => {
        removals += 1;
        if (removals === 1) throw new Error("conflict");
        return base.deleteEvent(input);
      },
    };
    const dialog = await openTitleOnly(api);
    fireEvent.change(within(dialog).getByLabelText("出張者"), { target: { value: "teacher-2" } });
    save(dialog);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "不在は登録しました。仮の予定は消せなかったので、削除してください",
    );
    expect(dialog).toBeInTheDocument();
    save(dialog);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(created).toBe(1);
    expect(removals).toBe(2);
  }, 20000);

  it("a Viewer may choose only themselves for a title-only provisional (Issue #340)", async () => {
    const base = createDevApi();
    const { teacherId } = await base.getBootstrap();
    const other = teacherId === "teacher-2" ? "teacher-3" : "teacher-2";
    const before = (await dayOf(base, "2026-11-26")).absences.length;
    const bootstrap = { ...(await base.getBootstrap()), role: "Viewer" };
    const record = await recordOn(
      base,
      "2026-11-26",
      "events",
      (e) => e["id"] === "ev-provisional-title",
    );
    render(
      <DetailModal
        target={{
          subjectKind: "event",
          template: bootstrap.kindTemplates.find((t) => t.key === "business_trip")!,
          record,
          date: "2026-11-26",
          dayScheduleId: null,
        }}
        bootstrap={bootstrap}
        api={base}
        onSaved={() => undefined}
        onUnauthorizedError={() => undefined}
        onClose={() => undefined}
      />,
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("出張者"), { target: { value: other } });
    save(dialog);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "自分の出張・休暇だけ変更できます",
    );
    expect((await dayOf(base, "2026-11-26")).absences).toHaveLength(before);
  }, 20000);

  it("a title-only provisional leave converts plain but for its memo, and its note promises no title (Issue #340)", async () => {
    const base = createDevApi();
    const bootstrap = await base.getBootstrap();
    const trip = await recordOn(
      base,
      "2026-11-26",
      "events",
      (e) => e["id"] === "ev-provisional-title",
    );
    const created: Record<string, unknown>[] = [];
    render(
      <DetailModal
        target={{
          subjectKind: "event",
          template: bootstrap.kindTemplates.find((t) => t.key === "leave")!,
          record: { ...trip, kindLabel: "休暇" },
          date: "2026-11-26",
          dayScheduleId: null,
        }}
        bootstrap={bootstrap}
        api={{
          ...base,
          createAbsence: async (input) => {
            created.push(input.absence);
            return base.createAbsence(input);
          },
        }}
        onSaved={() => undefined}
        onUnauthorizedError={() => undefined}
        onClose={() => undefined}
      />,
    );
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/件名は引き継がれません/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("取得者"), { target: { value: "teacher-2" } });
    fireEvent.change(within(dialog).getByLabelText("メモ"), {
      target: { value: "午後は連絡可" },
    });
    save(dialog);
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toMatchObject({
      staffId: "teacher-2",
      kind: "leave",
      purpose: null,
      location: null,
      time: { kind: "all_day" },
      note: "午後は連絡可",
    });
  }, 20000);

  it("Esc closes the modal even when focus has moved to the cell behind it", async () => {
    const api = createDevApi();
    await renderApp(api);
    const cell = cellFor("2026-11-06", 0);
    fireEvent.click(entryButton(cell, "授業参観"));
    const dialog = await screen.findByRole("dialog", { name: "行事の詳細" });
    // The dialog itself can hold focus, so a click on an empty
    // part of it can land on the dialog rather than behind it.
    expect(dialog).toHaveAttribute("tabindex", "-1");
    // Click the heading — an empty part of the modal. In a real
    // browser the mousedown moves focus out of the modal to the
    // focusable cell behind it (the click itself is stopped, the
    // focus move is not); jsdom does not move focus on mousedown,
    // so put it there by hand.
    fireEvent.click(within(dialog).getByRole("heading", { name: "行事の詳細" }));
    cell.focus();
    expect(document.activeElement).toBe(cell);
    // Esc lands on the cell, outside the dialog: the modal must
    // still close — it listens at the document level, like the
    // quick-entry popover (PR #77).
    fireEvent.keyDown(cell, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  }, 20000);
});

it("checks the second day of a leave against its shorter pattern (#290)", async () => {
  const api = createDevApi();
  const boot = await api.getBootstrap();
  const pattern = (id: string, endsAt: string) => ({
    id,
    name: id,
    code: id,
    periods: [{ period: 1, startsAt: "08:10", endsAt }],
  });
  boot.masters.dayPatterns = [pattern("long", "13:55"), pattern("short", "13:54")];
  const getRange = api.getRange;
  api.getRange = async (input) => {
    const range = await getRange(input);
    range.days.forEach((day, i) => {
      day.day["dayScheduleId"] = i ? "short" : "long";
    });
    return range;
  };
  const check = (to: string) =>
    leaveHoursNotice(
      api,
      boot,
      {
        kind: "leave_slots",
        slotIds: ["slot-1"],
        hoursAfter: 1,
        hoursBefore: null,
        startsAfter: null,
        startsBefore: null,
      },
      "2026-11-12",
      to,
    );
  expect(await check("2026-11-12")).toBeNull();
  expect(await check("2026-11-13")).toMatch(/2026-11-13.*終業/);
});
