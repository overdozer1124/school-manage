import { useState } from "react";
import { ClockPicker } from "../ClockPicker";
import type { MasterEntry } from "../types";
import {
  DetailsNote,
  OrderButtons,
  ReorderToggle,
  SharedMasterNote,
  newRowId,
  type SectionCtx,
} from "./shared";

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

export function LeaveSlotsSection({ ctx }: { ctx: SectionCtx }) {
  const { masters, setMasters, subdivisions, api, run, busy, deleteButton } = ctx;
  const [dragId, setDragId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [form, setForm] = useState<SlotForm | null>(null);

  const rows: SlotRecord[] = [...((masters?.leave_slot ?? []) as SlotRecord[])].sort(
    (a, b) => num(a, "sortOrder") - num(b, "sortOrder"),
  );
  const leaveSubdivisions = (subdivisions ?? []).filter((s) => s.code === "leave");
  const editing = rows.find((r) => r["id"] === form?.id) ?? null;

  const refresh = async () => {
    setMasters(await api.getMasters());
  };

  const openForm = (record: SlotRecord | null) =>
    setForm(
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
        : {
            id: null,
            revision: 1,
            name: "",
            mark: "",
            startsAt: "",
            endsAt: "",
            dayTypes: ["class_day"],
            subdivisionKeys: leaveSubdivisions.map((s) => s.key),
            active: true,
          },
    );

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

  return (
    <div>
      <h2>年休の区分</h2>
      <SharedMasterNote />
      <DetailsNote summary="区分は、休暇を時間帯で分けるものです（例：年休① 8:10〜12:55）。">
        休暇の入力で分類と一緒に選べるようになり、表には「年休②③」のように分類の名前と印で出ます。並び順は、印の並ぶ順と入力で出る順を決めます。区分の初期値は入っていません。お住まいの自治体の区分をここで登録してください。
      </DetailsNote>
      <div className="settings-with-editor">
        <div className="settings-table-wrap">
          <div className="settings-table-tools">
            <ReorderToggle
              active={reordering}
              onToggle={() => setReordering((r) => !r)}
              disabled={busy}
            />
          </div>
          <table className="settings-table">
            <thead>
              <tr>
                <th>名前</th>
                <th>印</th>
                <th>時間帯</th>
                <th>日の種別</th>
                <th>使える分類</th>
                {reordering && <th>並び</th>}
                <th>使用中</th>
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {rows.map((record, index) => (
                <tr
                  key={record["id"] as string}
                  aria-selected={form?.id === record["id"]}
                  draggable={reordering}
                  onDragStart={() => setDragId(record["id"] as string)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragId) moveTo(dragId, record["id"] as string);
                    setDragId(null);
                  }}
                  onClick={() => openForm(record)}
                >
                  <td>{text(record, "name")}</td>
                  <td className="settings-nowrap">{text(record, "mark")}</td>
                  <td className="settings-nowrap">
                    {text(record, "startsAt")}〜{text(record, "endsAt")}
                  </td>
                  <td>
                    {DAY_TYPE_OPTIONS.filter((o) => list(record, "dayTypes").includes(o.code))
                      .map((o) => o.label)
                      .join("・")}
                  </td>
                  <td>
                    {list(record, "subdivisionKeys")
                      .map((key) => leaveSubdivisions.find((s) => s.key === key)?.label ?? key)
                      .join("・")}
                  </td>
                  {reordering && (
                    <td>
                      <OrderButtons
                        name={text(record, "name")}
                        index={index}
                        count={rows.length}
                        disabled={busy}
                        onStep={(dir) => move(record, dir)}
                      />
                    </td>
                  )}
                  <td className="settings-nowrap">
                    {record["active"] === false ? "停止中" : "使用中"}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-small"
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
          {rows.length === 0 && (
            <p className="dim">
              区分はまだ登録されていません。「区分を追加」から登録してください。
            </p>
          )}
        </div>
        {form && (
          <aside className="settings-editor settings-form" aria-label="区分の編集">
            <h3>{editing ? `${text(editing, "name")}を直す` : "区分を追加"}</h3>
            <label>
              名前{" "}
              <input
                aria-label="区分の名前"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>
            <label>
              短い印{" "}
              <input
                aria-label="短い印"
                value={form.mark}
                onChange={(e) => setForm({ ...form, mark: e.target.value })}
              />
            </label>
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
            <fieldset>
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
            <fieldset>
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
            <label>
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) => setForm({ ...form, active: e.target.checked })}
              />
              使用中（外すと入力の選択肢から消えます）
            </label>
            <div className="settings-editor-foot">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() =>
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
                  )
                }
              >
                区分を保存
              </button>
              <button className="btn" type="button" disabled={busy} onClick={() => setForm(null)}>
                やめる
              </button>
              {editing &&
                deleteButton(
                  `leave-slot:${editing["id"] as string}`,
                  "削除",
                  async () => {
                    await api.deleteMaster({
                      kind: "leave_slot",
                      id: editing["id"] as string,
                      revision: num(editing, "revision"),
                    });
                    await refresh();
                    setForm(null);
                  },
                  "使っている不在がある区分は削除できません。選択肢から消すだけなら「使用中」を外してください。",
                )}
            </div>
          </aside>
        )}
      </div>
      <div className="settings-row">
        {form === null && (
          <button
            className="btn btn-primary"
            type="button"
            disabled={busy}
            onClick={() => openForm(null)}
          >
            区分を追加
          </button>
        )}
      </div>
    </div>
  );
}
