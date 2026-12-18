import { useState } from "react";
import { ClockPicker } from "../ClockPicker";
import { NavIcon } from "../NavIcon";
import type { MasterEntry } from "../types";
import {
  DetailsNote,
  OrderButtons,
  ReorderToggle,
  SharedMasterNote,
  newRowId,
  type SectionCtx,
} from "./shared";
import {
  EmptyState,
  Field,
  Fields,
  Panel,
  SaveBar,
  ScreenHead,
  Switch,
  Tag,
  useListReturn,
} from "./ui";

/**
 * The leave slots screen (Issue #202): the school's divisions
 * of a leave day — 年休① 8:10〜12:55 and its kin — kept as a
 * platform master beside the leave classifications, in the
 * 休暇と不在 group right after them (Issue #237). A slot
 * carries its name,
 * the short mark the table display appends to the
 * classification's name, the clock span it covers, the day
 * types and the classifications it may be taken under, its
 * order, and whether it is in force. The order here is the
 * order the marks stand in (年休②③) and the order the input
 * offers the slots in. Retiring a slot (使用中を外す) takes it
 * out of the choices while the absences already naming it keep
 * reading; deleting one an absence still names is the
 * platform's call to refuse, and the refusal arrives as a
 * wording the page's error line can show as-is.
 *
 * Issue #249 rebuilds the screen on the shared parts: the
 * list in one panel, and the editing on a full-width screen
 * of its own (point 8), in the items screen's shape.
 *
 * No slots ship as a default (Araki's decision, Issue #202
 * 論点5): a school defines its own municipality's divisions
 * here, and until it does, a leave's input simply has no 区分
 * to offer.
 */
const DAY_TYPE_OPTIONS: { code: string; label: string }[] = [
  { code: "class_day", label: "授業日" },
  { code: "event_day", label: "行事日" },
  { code: "attendance_day", label: "登校日" },
  { code: "closed_day", label: "休業日" },
  { code: "long_vacation", label: "長期休業" },
];

type SlotRecord = MasterEntry;

function text(record: SlotRecord, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}
function num(record: SlotRecord, key: string): number {
  const value = record[key];
  return typeof value === "number" ? value : 0;
}
function list(record: SlotRecord, key: string): string[] {
  const value = record[key];
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

interface SlotForm {
  id: string | null;
  revision: number;
  name: string;
  mark: string;
  startsAt: string;
  endsAt: string;
  dayTypes: string[];
  subdivisionKeys: string[];
  active: boolean;
}

const formOf = (record: SlotRecord | null, defaults: () => SlotForm): SlotForm =>
  record
    ? {
        id: record["id"] as string,
        revision: num(record, "revision"),
        name: text(record, "name"),
        mark: text(record, "mark"),
        startsAt: text(record, "startsAt"),
        endsAt: text(record, "endsAt"),
        dayTypes: list(record, "dayTypes"),
        subdivisionKeys: list(record, "subdivisionKeys"),
        active: record["active"] !== false,
      }
    : defaults();

export function LeaveSlotsSection({ ctx }: { ctx: SectionCtx }) {
  const { masters, setMasters, subdivisions, api, run, busy, deleteButton } = ctx;
  const [dragId, setDragId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [form, setForm] = useState<SlotForm | null>(null);
  const [openedSnapshot, setOpenedSnapshot] = useState("");
  const formOpen = form !== null;
  const { listRef, leaveList, returnTo } = useListReturn(formOpen);

  const rows: SlotRecord[] = [...((masters?.leave_slot ?? []) as SlotRecord[])].sort(
    (a, b) => num(a, "sortOrder") - num(b, "sortOrder"),
  );
  const leaveSubdivisions = (subdivisions ?? []).filter((s) => s.code === "leave");
  const editing = rows.find((r) => r["id"] === form?.id) ?? null;

  const refresh = async () => {
    setMasters(await api.getMasters());
  };

  const blankForm = (): SlotForm => ({
    id: null,
    revision: 1,
    name: "",
    mark: "",
    startsAt: "",
    endsAt: "",
    dayTypes: ["class_day"],
    subdivisionKeys: leaveSubdivisions.map((s) => s.key),
    active: true,
  });

  const openForm = (record: SlotRecord | null) => {
    const values = formOf(record, blankForm);
    setForm(values);
    setOpenedSnapshot(JSON.stringify(values));
    if (!formOpen) leaveList(record ? `edit:${record["id"] as string}` : "add");
  };

  const closeForm = () => setForm(null);

  const dirty = form !== null && JSON.stringify(form) !== openedSnapshot;

  const recordOf = (f: SlotForm, sortOrder: number): Record<string, unknown> => ({
    id: f.id ?? newRowId("slot"),
    name: f.name.trim(),
    mark: f.mark,
    startsAt: f.startsAt,
    endsAt: f.endsAt,
    dayTypes: f.dayTypes,
    subdivisionKeys: f.subdivisionKeys,
    sortOrder,
    active: f.active,
    ...(f.id !== null ? { revision: f.revision } : {}),
  });

  /** Saves the rows in a new order: renumbered in steps of ten,
   *  one save per row whose number changed (the subdivisions'
   *  arrangement, Issue #91). */
  const saveOrder = (reordered: SlotRecord[]) =>
    void run(async () => {
      for (const [i, row] of reordered.entries()) {
        const sortOrder = (i + 1) * 10;
        if (num(row, "sortOrder") === sortOrder) continue;
        await api.updateMaster({
          kind: "leave_slot",
          id: row["id"] as string,
          record: { ...row, sortOrder },
        });
      }
      await refresh();
    });

  const moveTo = (fromId: string, toId: string) => {
    const fromIndex = rows.findIndex((s) => s["id"] === fromId);
    const toIndex = rows.findIndex((s) => s["id"] === toId);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
    const reordered = [...rows];
    const [moved] = reordered.splice(fromIndex, 1);
    if (!moved) return;
    reordered.splice(toIndex, 0, moved);
    saveOrder(reordered);
  };

  const move = (record: SlotRecord, dir: -1 | 1) => {
    const index = rows.findIndex((s) => s["id"] === record["id"]);
    const neighbour = rows[index + dir];
    if (index < 0 || !neighbour) return;
    moveTo(record["id"] as string, neighbour["id"] as string);
  };

  const toggleIn = (values: string[], code: string) =>
    values.includes(code) ? values.filter((v) => v !== code) : [...values, code];

  // The editor (Issue #249, point 8): a screen of its own,
  // the full width, in place of the list.
  if (form) {
    const reset = () => {
      const values = formOf(editing, blankForm);
      setForm(values);
      setOpenedSnapshot(JSON.stringify(values));
    };
    return (
      <section className="settings-editor settings-editor-wide sx-editor" aria-label="区分の編集">
        <button type="button" className="btn btn-quiet sx-backlink" onClick={closeForm}>
          <NavIcon name="back" />
          一覧へ戻る
        </button>
        <ScreenHead
          eyebrow="設定 / 年休の区分"
          title={editing ? `${text(editing, "name")}を直す` : "区分を追加"}
          lead="区分は、休暇を時間帯で分けるものです。"
        />
        <Panel title="基本">
          <div className="sx-panelbody">
            <Fields>
              <Field label="名前" required>
                {({ id, describedBy }) => (
                  <input
                    id={id}
                    aria-describedby={describedBy}
                    aria-label="区分の名前"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                )}
              </Field>
              <Field label="短い印">
                {({ id, describedBy }) => (
                  <input
                    id={id}
                    aria-describedby={describedBy}
                    aria-label="短い印"
                    value={form.mark}
                    onChange={(e) => setForm({ ...form, mark: e.target.value })}
                  />
                )}
              </Field>
            </Fields>
            <div className="detail-grid">
              <ClockPicker
                label="開始"
                value={form.startsAt}
                onChange={(v) => setForm({ ...form, startsAt: v })}
              />
              <ClockPicker
                label="終了"
                value={form.endsAt}
                onChange={(v) => setForm({ ...form, endsAt: v })}
              />
            </div>
            <fieldset className="settings-checks">
              <legend>使える日の種別</legend>
              {DAY_TYPE_OPTIONS.map((option) => (
                <label key={option.code}>
                  <input
                    type="checkbox"
                    checked={form.dayTypes.includes(option.code)}
                    onChange={() =>
                      setForm({ ...form, dayTypes: toggleIn(form.dayTypes, option.code) })
                    }
                  />
                  {option.label}
                </label>
              ))}
            </fieldset>
            <fieldset className="settings-checks">
              <legend>使える分類</legend>
              {leaveSubdivisions.length === 0 && (
                <p className="dim">
                  休暇の分類がまだありません。先に「休暇の分類」で登録してください。
                </p>
              )}
              {leaveSubdivisions.map((subdivision) => (
                <label key={subdivision.id}>
                  <input
                    type="checkbox"
                    checked={form.subdivisionKeys.includes(subdivision.key)}
                    onChange={() =>
                      setForm({
                        ...form,
                        subdivisionKeys: toggleIn(form.subdivisionKeys, subdivision.key),
                      })
                    }
                  />
                  {subdivision.label}
                </label>
              ))}
            </fieldset>
            <Switch
              label="使用中"
              checked={form.active}
              onChange={(next) => setForm({ ...form, active: next })}
              hint="外すと入力の選択肢から消えます。"
            />
          </div>
        </Panel>
        {editing && (
          <Panel title="削除">
            <div className="sx-panelbody settings-danger-zone">
              <div>
                {deleteButton(
                  `leave-slot:${editing["id"] as string}`,
                  "削除",
                  async () => {
                    await api.deleteMaster({
                      kind: "leave_slot",
                      id: editing["id"] as string,
                      revision: num(editing, "revision"),
                    });
                    await refresh();
                    returnTo("add");
                    setForm(null);
                  },
                  "使っている不在がある区分は削除できません。選択肢から消すだけなら「使用中」を外してください。",
                )}
              </div>
            </div>
          </Panel>
        )}
        <SaveBar
          dirty={dirty || editing === null}
          busy={busy}
          onCancel={reset}
          onSave={() => {
            void run(
              async () => {
                if (form.id === null) {
                  const sortOrder =
                    rows.length > 0 ? num(rows[rows.length - 1]!, "sortOrder") + 10 : 10;
                  await api.createMaster({
                    kind: "leave_slot",
                    record: recordOf(form, sortOrder),
                  });
                } else {
                  const current = rows.find((r) => r["id"] === form.id);
                  await api.updateMaster({
                    kind: "leave_slot",
                    id: form.id,
                    record: recordOf(form, current ? num(current, "sortOrder") : 0),
                  });
                }
                await refresh();
              },
              () => setForm(null),
            );
          }}
          saveLabel="区分を保存"
        />
      </section>
    );
  }

  return (
    <div ref={listRef}>
      <ScreenHead eyebrow="設定 / 休暇と不在" title="年休の区分" />
      <SharedMasterNote />
      <DetailsNote summary="区分は、休暇を時間帯で分けるものです（例：年休① 8:10〜12:55）。">
        休暇の入力で分類と一緒に選べるようになり、表には「年休②③」のように分類の名前と印で出ます。並び順は、印の並ぶ順と入力で出る順を決めます。区分の初期値は入っていません。お住まいの自治体の区分をここで登録してください。
      </DetailsNote>
      <Panel
        title="登録済みの区分"
        count={`${rows.length}件`}
        actions={
          <ReorderToggle
            active={reordering}
            onToggle={() => setReordering((r) => !r)}
            disabled={busy}
          />
        }
      >
        {rows.length === 0 ? (
          <div className="sx-panelbody">
            <EmptyState>
              区分はまだ登録されていません。「区分を追加」から登録してください。
            </EmptyState>
          </div>
        ) : (
          <div className="sx-tablewrap">
            <table className="settings-table sx-table">
              <thead>
                <tr>
                  <th scope="col">名前</th>
                  <th scope="col">印</th>
                  <th scope="col">時間帯</th>
                  <th scope="col">日の種別</th>
                  <th scope="col">使える分類</th>
                  {reordering && <th scope="col">並び</th>}
                  <th scope="col">使用中</th>
                  <th scope="col" aria-label="操作" />
                </tr>
              </thead>
              <tbody>
                {rows.map((record, index) => (
                  <tr
                    key={record["id"] as string}
                    draggable={reordering}
                    onDragStart={() => setDragId(record["id"] as string)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragId) moveTo(dragId, record["id"] as string);
                      setDragId(null);
                    }}
                    onClick={() => {
                      if (!reordering) openForm(record);
                    }}
                  >
                    <td className="sx-cell-name">{text(record, "name")}</td>
                    <td className="settings-nowrap" data-label="印">
                      {text(record, "mark")}
                    </td>
                    <td className="settings-nowrap" data-label="時間帯">
                      {text(record, "startsAt")}〜{text(record, "endsAt")}
                    </td>
                    <td data-label="日の種別">
                      {DAY_TYPE_OPTIONS.filter((o) => list(record, "dayTypes").includes(o.code))
                        .map((o) => o.label)
                        .join("・")}
                    </td>
                    <td data-label="使える分類">
                      {list(record, "subdivisionKeys")
                        .map((key) => leaveSubdivisions.find((s) => s.key === key)?.label ?? key)
                        .join("・")}
                    </td>
                    {reordering && (
                      <td className="settings-nowrap">
                        <OrderButtons
                          name={text(record, "name")}
                          index={index}
                          count={rows.length}
                          disabled={busy}
                          onStep={(dir) => move(record, dir)}
                        />
                      </td>
                    )}
                    <td className="settings-nowrap" data-label="使用中">
                      {record["active"] === false ? (
                        <Tag tone="off">停止中</Tag>
                      ) : (
                        <Tag tone="on">使用中</Tag>
                      )}
                    </td>
                    <td className="sx-cell-actions">
                      <button
                        type="button"
                        className="btn btn-small"
                        data-focus-key={`edit:${record["id"] as string}`}
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          openForm(record);
                        }}
                      >
                        編集
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <div className="sx-under">
        <button
          type="button"
          className="btn btn-primary"
          data-focus-key="add"
          disabled={busy}
          onClick={() => openForm(null)}
        >
          <NavIcon name="plus" />
          区分を追加
        </button>
      </div>
    </div>
  );
}
