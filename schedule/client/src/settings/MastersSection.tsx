import { useState } from "react";
import { ClockPicker } from "../ClockPicker";
import { NavIcon } from "../NavIcon";
import type { MasterKindData } from "../types";
import { OrderButtons, ReorderToggle, SharedMasterNote, newRowId, type SectionCtx } from "./shared";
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

const MASTER_KIND_LABELS: Record<MasterKindData, string> = {
  staff: "教職員",
  grade: "学年",
  class: "クラス",
  special_needs_class: "特別支援学級",
  day_pattern: "日課・時限",
  leave_slot: "年休の区分",
  role: "役職",
  role_assignment: "役職の担当者",
};
const DAY_PATTERN_KIND_LABELS: Record<string, string> = {
  normal: "通常",
  shortened: "短縮",
  exam: "考査",
  special: "特別",
};

type MasterRecord = Record<string, unknown>;

function masterText(record: MasterRecord, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}
function masterNum(record: MasterRecord, key: string): number {
  const value = record[key];
  return typeof value === "number" ? value : 0;
}

interface PeriodDraft {
  period: string;
  label: string;
  startsAt: string;
  endsAt: string;
}

interface MasterForm {
  kind: MasterKindData;
  id: string | null;
  revision: number;
  fields: Record<string, string | boolean>;
  periods: PeriodDraft[];
}

/** "HH:MM" plus minutes, wrapped into the day. */
function addMinutes(time: string, minutes: number): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match) return time;
  const total = (Number(match[1]) * 60 + Number(match[2]) + minutes) % (24 * 60);
  const wrapped = total < 0 ? total + 24 * 60 : total;
  return `${String(Math.floor(wrapped / 60)).padStart(2, "0")}:${String(wrapped % 60).padStart(2, "0")}`;
}

function minutesOf(time: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** The next period's first guess (Issue #168): it starts
 *  where the last period ends, and lasts as long as the last
 *  period lasted (50 minutes when there is nothing to learn
 *  the length from). Its number is one past the largest
 *  number in use, so a period added after one in the middle
 *  was taken out does not reuse a number, and its end is
 *  held at 23:59 rather than wrapping past midnight to a
 *  time before it starts (Issue #168 review). Exported for
 *  the screen's tests. */
export function nextPeriodDraft(periods: PeriodDraft[]): PeriodDraft {
  const last = periods[periods.length - 1];
  const number = periods.reduce((max, p) => Math.max(max, Number(p.period) || 0), 0) + 1;
  if (!last) {
    return { period: "1", label: "1限", startsAt: "08:45", endsAt: "09:35" };
  }
  const startsAt = last.endsAt;
  const start = minutesOf(last.startsAt);
  const end = minutesOf(last.endsAt);
  const length = start !== null && end !== null && end > start ? end - start : 50;
  const startMinute = minutesOf(startsAt);
  const endsAt =
    startMinute !== null && startMinute + length > 23 * 60 + 59
      ? "23:59"
      : addMinutes(startsAt, length);
  return {
    period: String(number),
    label: `${number}限`,
    startsAt,
    endsAt,
  };
}

/** The form's fields as they stand for a stored record (or
 *  the blank shape for a new one): opening the editor and
 *  telling whether the form carries a change both read the
 *  record through here. */
function fieldsForRecord(
  kind: MasterKindData,
  record: MasterRecord | null,
  grades: MasterRecord[],
): Record<string, string | boolean> {
  const fields: Record<string, string | boolean> = {};
  if (kind === "staff") {
    fields.name = record ? masterText(record, "name") : "";
    fields.shortName = record ? masterText(record, "shortName") : "";
    fields.active = record ? record["active"] !== false : true;
    fields.personId = record ? masterText(record, "personId") : "";
  } else if (kind === "grade") {
    fields.name = record ? masterText(record, "name") : "";
    fields.stage = record ? masterText(record, "stage") : "";
  } else if (kind === "class") {
    fields.name = record ? masterText(record, "name") : "";
    fields.gradeId = record ? masterText(record, "gradeId") : ((grades[0]?.["id"] as string) ?? "");
  } else if (kind === "special_needs_class") {
    fields.name = record ? masterText(record, "name") : "";
  } else {
    fields.code = record ? masterText(record, "code") : "";
    fields.name = record ? masterText(record, "name") : "";
    fields.kind = record ? masterText(record, "kind") || "normal" : "normal";
  }
  return fields;
}

/** A day pattern's periods as the form's drafts (a pattern
 *  with none stored starts from the one-period guess). */
function periodsForRecord(record: MasterRecord | null): PeriodDraft[] {
  return (
    (record?.["periods"] as
      { period: number; label: string; startsAt: string; endsAt: string }[] | undefined) ?? [
      { period: 1, label: "1限", startsAt: "08:45", endsAt: "09:35" },
    ]
  ).map((p) => ({
    period: String(p.period),
    label: p.label,
    startsAt: p.startsAt,
    endsAt: p.endsAt,
  }));
}

/** The form state and saves the three school-information
 *  screens share: the masters are the platform's, written
 *  through the relay with their revision, and a conflict
 *  comes back as the platform's wording on the page's error
 *  line — all as before the rebuild (Issue #168). */
function useMasterForm(ctx: SectionCtx) {
  const { masters, setMasters, api, run } = ctx;
  const [form, setForm] = useState<MasterForm | null>(null);

  const listOf = (kind: MasterKindData): MasterRecord[] =>
    masters ? (masters[kind] as MasterRecord[]) : [];

  const replaceRecord = (kind: MasterKindData, record: MasterRecord) =>
    setMasters((current) =>
      current
        ? {
            ...current,
            [kind]: [
              ...(current[kind] as MasterRecord[]).filter((r) => r["id"] !== record["id"]),
              record,
            ].sort((a, b) => masterNum(a, "sortOrder") - masterNum(b, "sortOrder")),
          }
        : current,
    );

  const openForm = (kind: MasterKindData, record: MasterRecord | null) => {
    setForm({
      kind,
      id: record ? String(record["id"]) : null,
      revision: record ? masterNum(record, "revision") || 1 : 1,
      fields: fieldsForRecord(kind, record, listOf("grade")),
      periods: kind === "day_pattern" ? periodsForRecord(record) : [],
    });
  };

  const buildRecord = (target: MasterForm, sortOrder: number): MasterRecord => {
    const f = target.fields;
    const base: MasterRecord = { id: target.id ?? newRowId("m") };
    if (target.kind === "staff") {
      base.name = f.name;
      base.shortName = f.shortName || f.name;
      base.sortOrder = sortOrder;
      base.active = f.active === true;
      base.personId = f.personId ? String(f.personId) : null;
    } else if (target.kind === "grade") {
      base.name = f.name;
      base.sortOrder = sortOrder;
      base.stage = f.stage ? String(f.stage) : null;
    } else if (target.kind === "class") {
      base.gradeId = f.gradeId;
      base.name = f.name;
      base.sortOrder = sortOrder;
    } else if (target.kind === "special_needs_class") {
      base.name = f.name;
      base.sortOrder = sortOrder;
    } else {
      base.code = f.code;
      base.name = f.name;
      base.kind = f.kind;
      base.periods = target.periods.map((p) => ({
        period: Number(p.period) || 0,
        label: p.label,
        startsAt: p.startsAt,
        endsAt: p.endsAt,
      }));
    }
    return base;
  };

  const saveForm = () => {
    if (!form) return;
    const existing = listOf(form.kind).find((r) => r["id"] === form.id);
    const sortOrder = existing
      ? masterNum(existing, "sortOrder")
      : listOf(form.kind).reduce((max, r) => Math.max(max, masterNum(r, "sortOrder")), 0) + 1;
    void run(
      async () => {
        const record = buildRecord(form, sortOrder);
        const saved =
          form.id === null
            ? await api.createMaster({ kind: form.kind, record })
            : await api.updateMaster({
                kind: form.kind,
                id: form.id,
                record: { ...record, revision: form.revision },
              });
        replaceRecord(form.kind, saved as MasterRecord);
      },
      () => setForm(null),
    );
  };

  /** Put the showing rows in a new order (visibleRows; the
   *  kind's whole list when the screen shows it all): the
   *  rows not showing keep the places they hold in the
   *  whole list and the showing rows take the remaining
   *  places in their new order; the whole list is then
   *  renumbered from 1 and every changed row is saved
   *  through the relay with its revision (no number to
   *  type, Issue #166). Working on the showing rows instead
   *  of the whole list keeps a move from being spent
   *  swapping with a row the reader cannot see, so the
   *  screen would stand still (Issue #168 review). Day
   *  patterns carry no order of their own and are not
   *  moved. */
  const saveVisibleOrder = (
    kind: MasterKindData,
    visible: MasterRecord[],
    newVisible: MasterRecord[],
  ) => {
    const rows = listOf(kind);
    const visibleIds = new Set(visible.map((r) => String(r["id"])));
    let nextVisible = 0;
    const reordered = rows.map((row) =>
      visibleIds.has(String(row["id"])) ? (newVisible[nextVisible++] as MasterRecord) : row,
    );
    void run(
      async () => {
        for (const [i, row] of reordered.entries()) {
          const sort = i + 1;
          if (masterNum(row, "sortOrder") === sort) continue;
          const draft: MasterForm = {
            kind,
            id: String(row["id"]),
            revision: masterNum(row, "revision") || 1,
            fields: fieldsOf(kind, row),
            periods: [],
          };
          const saved = await api.updateMaster({
            kind,
            id: String(row["id"]),
            record: { ...buildRecord(draft, sort), revision: draft.revision },
          });
          replaceRecord(kind, saved as MasterRecord);
        }
      },
      undefined,
      "save",
      { reloadOnFailure: true },
    );
  };

  /** Move a row one step among the rows the screen is
   *  showing: classes move within their grade, and staff
   *  move among the people on screen, since those who have
   *  left are hidden until asked for. */
  const moveRecord = (
    kind: MasterKindData,
    record: MasterRecord,
    dir: -1 | 1,
    visibleRows?: MasterRecord[],
  ) => {
    const visible = visibleRows ?? listOf(kind);
    const vIndex = visible.findIndex((r) => r["id"] === record["id"]);
    const vNeighbour = visible[vIndex + dir];
    if (vIndex < 0 || !vNeighbour) return;
    moveRecordTo(kind, record, vNeighbour, visible);
  };

  /** Move a row to another row's place — across the rows
   *  between, for a drag, where the buttons step one place:
   *  the moved row takes the place and the rows in between
   *  shift along, in the items screen's shape (Issue #239,
   *  point 2: the reorder shape carries the drag beside the
   *  buttons). A drop outside the rows the row may move
   *  among does not move it: a class dropped on another
   *  grade's rows is not among the visible rows the drop
   *  offers, so the classes stay within their grade. */
  const moveRecordTo = (
    kind: MasterKindData,
    record: MasterRecord,
    target: MasterRecord,
    visibleRows?: MasterRecord[],
  ) => {
    const visible = visibleRows ?? listOf(kind);
    const vFrom = visible.findIndex((r) => r["id"] === record["id"]);
    const vTo = visible.findIndex((r) => r["id"] === target["id"]);
    if (vFrom < 0 || vTo < 0 || vFrom === vTo) return;
    const newVisible = [...visible];
    const [moved] = newVisible.splice(vFrom, 1);
    if (!moved) return;
    newVisible.splice(vTo, 0, moved);
    saveVisibleOrder(kind, visible, newVisible);
  };

  const fieldsOf = (
    kind: MasterKindData,
    record: MasterRecord,
  ): Record<string, string | boolean> => {
    if (kind === "staff") {
      return {
        name: masterText(record, "name"),
        shortName: masterText(record, "shortName"),
        active: record["active"] !== false,
        personId: masterText(record, "personId"),
      };
    }
    if (kind === "grade") {
      return { name: masterText(record, "name"), stage: masterText(record, "stage") };
    }
    if (kind === "class") {
      return { name: masterText(record, "name"), gradeId: masterText(record, "gradeId") };
    }
    return { name: masterText(record, "name") };
  };

  /** Deletes the record and takes it out of the list, but
   *  leaves the editor open: the caller names where focus
   *  returns (returnTo) before closing the editor itself.
   *  Closing here, first, would stand the list again while
   *  the return still names the opener — the deleted row's
   *  own ［編集］ — and the focus would land nowhere
   *  (PR #262 review). */
  const deleteFor = (kind: MasterKindData, record: MasterRecord) => async () => {
    await api.deleteMaster({
      kind,
      id: String(record["id"]),
      revision: masterNum(record, "revision") || 1,
    });
    setMasters((current) =>
      current
        ? {
            ...current,
            [kind]: (current[kind] as MasterRecord[]).filter((r) => r["id"] !== record["id"]),
          }
        : current,
    );
  };

  return { form, setForm, openForm, saveForm, moveRecord, moveRecordTo, deleteFor, listOf };
}

type MasterFormApi = ReturnType<typeof useMasterForm>;

/** The editor the three school-information screens share:
 *  since Issue #249 it is its own full-width screen on the
 *  shared parts, where the side panel stood before. For a
 *  day pattern the periods stand as rows in the editor
 *  (時限・表示・始まり・終わり), each time picked on the
 *  24-hour dial (Issue #192). */
function MasterEditor({
  ctx,
  masters,
  eyebrow,
  returnTo,
  deleteFocusKey,
}: {
  ctx: SectionCtx;
  masters: MasterFormApi;
  eyebrow: string;
  returnTo: (key: string) => void;
  /** Where focus lands after a delete: the screen's own
   *  ［追加］ button. The key is the screen's to give — the
   *  grades screen carries one add button per kind
   *  (`add:grade` and its kin), where the staff and day
   *  pattern screens carry the plain `add`. */
  deleteFocusKey: string;
}) {
  const { busy, deleteButton } = ctx;
  const { form, setForm, saveForm, deleteFor, listOf } = masters;
  if (!form) return null;
  const kind = form.kind;
  const grades = listOf("grade");
  const editing = listOf(kind).find((r) => r["id"] === form.id) ?? null;
  const setField = (key: string, value: string | boolean) =>
    setForm((current) =>
      current ? { ...current, fields: { ...current.fields, [key]: value } } : current,
    );

  const storedFields = editing ? fieldsForRecord(kind, editing, grades) : null;
  const storedPeriods = kind === "day_pattern" ? periodsForRecord(editing) : [];
  const dirty =
    editing === null ||
    JSON.stringify(form.fields) !== JSON.stringify(storedFields) ||
    JSON.stringify(form.periods) !== JSON.stringify(storedPeriods);
  const reset = () => {
    setForm({
      kind,
      id: editing ? String(editing["id"]) : null,
      revision: editing ? masterNum(editing, "revision") || 1 : 1,
      fields: fieldsForRecord(kind, editing, grades),
      periods: kind === "day_pattern" ? periodsForRecord(editing) : [],
    });
  };

  return (
    <section
      className="settings-editor settings-editor-wide settings-form sx-editor"
      aria-label="学校の情報の編集"
    >
      <button
        type="button"
        className="btn btn-quiet sx-backlink"
        disabled={busy}
        onClick={() => setForm(null)}
      >
        <NavIcon name="back" />
        一覧へ戻る
      </button>
      <ScreenHead
        eyebrow={eyebrow}
        title={
          editing
            ? `${masterText(editing, "name") || MASTER_KIND_LABELS[kind]}を直す`
            : `${MASTER_KIND_LABELS[kind]}を追加`
        }
      />
      <Panel title="内容">
        <div className="sx-panelbody">
          <Fields>
            {kind === "day_pattern" && (
              <Field label="記号（コード）">
                {({ id, describedBy }) => (
                  <input
                    id={id}
                    aria-describedby={describedBy}
                    aria-label="日課の記号（コード）"
                    value={String(form.fields.code ?? "")}
                    onChange={(e) => setField("code", e.target.value)}
                  />
                )}
              </Field>
            )}
            <Field label="名前" required>
              {({ id, describedBy }) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  aria-label="マスタの名前"
                  value={String(form.fields.name ?? "")}
                  onChange={(e) => setField("name", e.target.value)}
                />
              )}
            </Field>
            {kind === "staff" && (
              <>
                <Field label="略称">
                  {({ id, describedBy }) => (
                    <input
                      id={id}
                      aria-describedby={describedBy}
                      aria-label="略称"
                      value={String(form.fields.shortName ?? "")}
                      onChange={(e) => setField("shortName", e.target.value)}
                    />
                  )}
                </Field>
                <Field label="ログイン利用者のID" hint="任意です。">
                  {({ id, describedBy }) => (
                    <input
                      id={id}
                      aria-describedby={describedBy}
                      aria-label="ログイン利用者のID"
                      value={String(form.fields.personId ?? "")}
                      onChange={(e) => setField("personId", e.target.value)}
                    />
                  )}
                </Field>
              </>
            )}
            {kind === "grade" && (
              <Field label="課程" hint="全日制・定時制など。任意です。">
                {({ id, describedBy }) => (
                  <input
                    id={id}
                    aria-describedby={describedBy}
                    aria-label="課程"
                    value={String(form.fields.stage ?? "")}
                    onChange={(e) => setField("stage", e.target.value)}
                  />
                )}
              </Field>
            )}
            {kind === "class" && (
              <Field label="学年">
                {({ id, describedBy }) => (
                  <select
                    id={id}
                    aria-describedby={describedBy}
                    aria-label="クラスが属する学年"
                    value={String(form.fields.gradeId ?? "")}
                    onChange={(e) => setField("gradeId", e.target.value)}
                  >
                    {grades.map((grade) => (
                      <option key={String(grade["id"])} value={String(grade["id"])}>
                        {masterText(grade, "name")}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
            {kind === "day_pattern" && (
              <Field label="種別">
                {({ id, describedBy }) => (
                  <select
                    id={id}
                    aria-describedby={describedBy}
                    aria-label="日課の種別"
                    value={String(form.fields.kind ?? "normal")}
                    onChange={(e) => setField("kind", e.target.value)}
                  >
                    {Object.entries(DAY_PATTERN_KIND_LABELS).map(([code, label]) => (
                      <option key={code} value={code}>
                        {label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
          </Fields>
          {kind === "staff" && (
            <Switch
              label="在籍中"
              checked={form.fields.active === true}
              onChange={(next) => setField("active", next)}
            />
          )}
        </div>
      </Panel>
      {kind === "day_pattern" && (
        <Panel title="時限と時刻">
          <div className="sx-panelbody">
            <fieldset className="settings-checks">
              <legend className="visually-hidden">時限と時刻</legend>
              {form.periods.map((period, i) => (
                <div key={i} className="settings-row">
                  <input
                    aria-label="時限番号"
                    type="number"
                    value={period.period}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        periods: form.periods.map((p, j) =>
                          j === i ? { ...p, period: e.target.value } : p,
                        ),
                      })
                    }
                  />
                  <input
                    aria-label="時限の表示"
                    value={period.label}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        periods: form.periods.map((p, j) =>
                          j === i ? { ...p, label: e.target.value } : p,
                        ),
                      })
                    }
                  />
                  <ClockPicker
                    label="開始"
                    value={period.startsAt}
                    onChange={(v) =>
                      setForm({
                        ...form,
                        periods: form.periods.map((p, j) => (j === i ? { ...p, startsAt: v } : p)),
                      })
                    }
                  />
                  <ClockPicker
                    label="終了"
                    value={period.endsAt}
                    onChange={(v) =>
                      setForm({
                        ...form,
                        periods: form.periods.map((p, j) => (j === i ? { ...p, endsAt: v } : p)),
                      })
                    }
                  />
                  <button
                    className="btn btn-small btn-quiet"
                    type="button"
                    onClick={() =>
                      setForm({ ...form, periods: form.periods.filter((_, j) => j !== i) })
                    }
                  >
                    外す
                  </button>
                </div>
              ))}
              <button
                className="btn btn-small"
                type="button"
                onClick={() =>
                  setForm({ ...form, periods: [...form.periods, nextPeriodDraft(form.periods)] })
                }
              >
                時限を追加
              </button>
            </fieldset>
          </div>
        </Panel>
      )}
      {editing && (
        <Panel title="削除">
          <div className="sx-panelbody settings-danger-zone">
            <div>
              {deleteButton(`master:${kind}:${String(editing["id"])}`, "削除", async () => {
                await deleteFor(kind, editing)();
                // Name the return before closing the editor:
                // the list stands again as the editor closes,
                // and the focus return looks for the key as
                // it stands then (PR #262 review).
                returnTo(deleteFocusKey);
                setForm(null);
              })}
            </div>
          </div>
        </Panel>
      )}
      <SaveBar
        dirty={dirty}
        busy={busy}
        onCancel={reset}
        onSave={() => saveForm()}
        saveLabel={`${MASTER_KIND_LABELS[kind]}を保存`}
      />
    </section>
  );
}

/** The staff screen (Issue #168): a table of 名前・表での
 *  略称・ログイン・状態. People who have left are hidden
 *  until the reader asks for them. The login link stays a
 *  typed ID (Issue #168: choosing from a user list is a
 *  separate Issue). Issue #249 puts the list on the shared
 *  parts and the editor on its own screen. */
export function StaffSection({ ctx }: { ctx: SectionCtx }) {
  const masters = useMasterForm(ctx);
  const { busy } = ctx;
  const [showInactive, setShowInactive] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const { listRef, leaveList, returnTo } = useListReturn(masters.form !== null);
  const all = masters.listOf("staff");
  const rows = all.filter((r) => showInactive || r["active"] !== false);

  const openMaster = (record: MasterRecord | null) => {
    leaveList(record ? `edit:${String(record["id"])}` : "add");
    masters.openForm("staff", record);
  };

  if (masters.form) {
    return (
      <MasterEditor
        ctx={ctx}
        masters={masters}
        eyebrow="設定 / 学校の情報"
        returnTo={returnTo}
        deleteFocusKey="add"
      />
    );
  }

  return (
    <div ref={listRef}>
      <ScreenHead eyebrow="設定 / 学校の情報" title="教職員" />
      <SharedMasterNote />
      <label>
        <input
          type="checkbox"
          checked={showInactive}
          onChange={(e) => setShowInactive(e.target.checked)}
        />{" "}
        在籍していない人も表示
      </label>
      <Panel
        title="登録済みの教職員"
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
              教職員はまだ登録されていません。「教職員を追加」から登録してください。
            </EmptyState>
          </div>
        ) : (
          <div className="sx-tablewrap">
            <table className="settings-table sx-table">
              <thead>
                <tr>
                  <th scope="col">名前</th>
                  <th scope="col">表での略称</th>
                  <th scope="col">ログイン</th>
                  <th scope="col">状態</th>
                  {reordering && <th scope="col">並び</th>}
                  <th scope="col" aria-label="操作" />
                </tr>
              </thead>
              <tbody>
                {rows.map((record, index) => (
                  <tr
                    key={String(record["id"])}
                    draggable={reordering}
                    onDragStart={() => setDragId(String(record["id"]))}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      const dragged = rows.find((r) => String(r["id"]) === dragId);
                      if (dragged) masters.moveRecordTo("staff", dragged, record, rows);
                      setDragId(null);
                    }}
                    onClick={() => {
                      if (!reordering) openMaster(record);
                    }}
                  >
                    <td className="sx-cell-name">{masterText(record, "name")}</td>
                    <td className="settings-nowrap" data-label="表での略称">
                      {masterText(record, "shortName")}
                    </td>
                    <td className="settings-nowrap" data-label="ログイン">
                      {masterText(record, "personId") ? "結び付け済み" : "未設定"}
                    </td>
                    <td className="settings-nowrap" data-label="状態">
                      {record["active"] === false ? (
                        <Tag tone="off">在籍していない</Tag>
                      ) : (
                        <Tag tone="on">在籍中</Tag>
                      )}
                    </td>
                    {reordering && (
                      <td className="settings-nowrap">
                        <OrderButtons
                          name={masterText(record, "name")}
                          index={index}
                          count={rows.length}
                          disabled={busy}
                          onStep={(dir) => masters.moveRecord("staff", record, dir, rows)}
                        />
                      </td>
                    )}
                    <td className="sx-cell-actions">
                      <button
                        type="button"
                        className="btn btn-small"
                        data-focus-key={`edit:${String(record["id"])}`}
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          openMaster(record);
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
          onClick={() => openMaster(null)}
        >
          <NavIcon name="plus" />
          教職員を追加
        </button>
      </div>
    </div>
  );
}

/** The grades and classes screen (Issue #168): each grade's
 *  classes stand under the grade's own row, and the
 *  special-needs classes stand in their own table at the
 *  foot of the same screen. Issue #249 puts both tables in
 *  panels of their own and the editor on its own screen. */
export function GradesClassesSection({ ctx }: { ctx: SectionCtx }) {
  const masters = useMasterForm(ctx);
  const { busy } = ctx;
  const [reordering, setReordering] = useState(false);
  const [dragRow, setDragRow] = useState<{ kind: MasterKindData; id: string } | null>(null);
  const { listRef, leaveList, returnTo } = useListReturn(masters.form !== null);
  const grades = masters.listOf("grade");
  const classes = masters.listOf("class");
  const specialNeeds = masters.listOf("special_needs_class");

  const openMaster = (kind: MasterKindData, record: MasterRecord | null) => {
    leaveList(record ? `edit:${kind}:${String(record["id"])}` : `add:${kind}`);
    masters.openForm(kind, record);
  };

  /** A drop on a row of the dragged row's own kind moves
   *  the dragged row among the rows the drop stands in —
   *  for a class, its own grade's classes, so a class never
   *  leaves its grade by a drag (Issue #239, point 2). */
  const dropOn = (kind: MasterKindData, target: MasterRecord, visible: MasterRecord[]) => {
    if (dragRow && dragRow.kind === kind) {
      const dragged = visible.find((r) => String(r["id"]) === dragRow.id);
      if (dragged) masters.moveRecordTo(kind, dragged, target, visible);
    }
    setDragRow(null);
  };

  if (masters.form) {
    return (
      <MasterEditor
        ctx={ctx}
        masters={masters}
        eyebrow="設定 / 学校の情報"
        returnTo={returnTo}
        deleteFocusKey={`add:${masters.form.kind}`}
      />
    );
  }

  return (
    <div ref={listRef}>
      <ScreenHead eyebrow="設定 / 学校の情報" title="学年・クラス" />
      <SharedMasterNote />
      <Panel
        title="学年とクラス"
        count={`${grades.length}学年`}
        actions={
          <ReorderToggle
            active={reordering}
            onToggle={() => setReordering((r) => !r)}
            disabled={busy}
          />
        }
      >
        <div className="sx-tablewrap">
          <table className="settings-table sx-table">
            <thead>
              <tr>
                <th scope="col">学年・クラス</th>
                <th scope="col">課程</th>
                {reordering && <th scope="col">並び</th>}
                <th scope="col" aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {grades.map((grade, gradeIndex) => {
                const gradeClasses = classes.filter((c) => c["gradeId"] === grade["id"]);
                return [
                  <tr
                    key={String(grade["id"])}
                    draggable={reordering}
                    onDragStart={() => setDragRow({ kind: "grade", id: String(grade["id"]) })}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => dropOn("grade", grade, grades)}
                    onClick={() => {
                      if (!reordering) openMaster("grade", grade);
                    }}
                  >
                    <td className="sx-cell-name">
                      <strong>{masterText(grade, "name")}</strong>
                    </td>
                    <td className="settings-nowrap" data-label="課程">
                      {masterText(grade, "stage")}
                    </td>
                    {reordering && (
                      <td className="settings-nowrap">
                        <OrderButtons
                          name={masterText(grade, "name")}
                          index={gradeIndex}
                          count={grades.length}
                          disabled={busy}
                          onStep={(dir) => masters.moveRecord("grade", grade, dir)}
                        />
                      </td>
                    )}
                    <td className="sx-cell-actions">
                      <button
                        type="button"
                        className="btn btn-small"
                        data-focus-key={`edit:grade:${String(grade["id"])}`}
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          openMaster("grade", grade);
                        }}
                      >
                        編集
                      </button>
                    </td>
                  </tr>,
                  ...gradeClasses.map((record, classIndex) => (
                    <tr
                      key={String(record["id"])}
                      draggable={reordering}
                      onDragStart={() => setDragRow({ kind: "class", id: String(record["id"]) })}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => dropOn("class", record, gradeClasses)}
                      onClick={() => {
                        if (!reordering) openMaster("class", record);
                      }}
                    >
                      <td className="sx-cell-name">└ {masterText(record, "name")}</td>
                      <td />
                      {reordering && (
                        <td className="settings-nowrap">
                          <OrderButtons
                            name={masterText(record, "name")}
                            index={classIndex}
                            count={gradeClasses.length}
                            disabled={busy}
                            onStep={(dir) =>
                              // Classes move within their grade:
                              // the mover is given the grade's own
                              // classes as the rows on screen.
                              masters.moveRecord("class", record, dir, gradeClasses)
                            }
                          />
                        </td>
                      )}
                      <td className="sx-cell-actions">
                        <button
                          type="button"
                          className="btn btn-small"
                          data-focus-key={`edit:class:${String(record["id"])}`}
                          disabled={busy}
                          onClick={(e) => {
                            e.stopPropagation();
                            openMaster("class", record);
                          }}
                        >
                          編集
                        </button>
                      </td>
                    </tr>
                  )),
                ];
              })}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title="特別支援学級" count={`${specialNeeds.length}件`}>
        {specialNeeds.length === 0 ? (
          <div className="sx-panelbody">
            <EmptyState>特別支援学級はまだ登録されていません。</EmptyState>
          </div>
        ) : (
          <div className="sx-tablewrap">
            <table className="settings-table sx-table">
              <thead>
                <tr>
                  <th scope="col">名前</th>
                  {reordering && <th scope="col">並び</th>}
                  <th scope="col" aria-label="操作" />
                </tr>
              </thead>
              <tbody>
                {specialNeeds.map((record, index) => (
                  <tr
                    key={String(record["id"])}
                    draggable={reordering}
                    onDragStart={() =>
                      setDragRow({ kind: "special_needs_class", id: String(record["id"]) })
                    }
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => dropOn("special_needs_class", record, specialNeeds)}
                    onClick={() => {
                      if (!reordering) openMaster("special_needs_class", record);
                    }}
                  >
                    <td className="sx-cell-name">{masterText(record, "name")}</td>
                    {reordering && (
                      <td className="settings-nowrap">
                        <OrderButtons
                          name={masterText(record, "name")}
                          index={index}
                          count={specialNeeds.length}
                          disabled={busy}
                          onStep={(dir) => masters.moveRecord("special_needs_class", record, dir)}
                        />
                      </td>
                    )}
                    <td className="sx-cell-actions">
                      <button
                        type="button"
                        className="btn btn-small"
                        data-focus-key={`edit:special_needs_class:${String(record["id"])}`}
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          openMaster("special_needs_class", record);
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
          data-focus-key="add:grade"
          disabled={busy}
          onClick={() => openMaster("grade", null)}
        >
          <NavIcon name="plus" />
          学年を追加
        </button>
        <button
          type="button"
          className="btn"
          data-focus-key="add:class"
          disabled={busy}
          onClick={() => openMaster("class", null)}
        >
          クラスを追加
        </button>
        <button
          type="button"
          className="btn"
          data-focus-key="add:special_needs_class"
          disabled={busy}
          onClick={() => openMaster("special_needs_class", null)}
        >
          特別支援学級を追加
        </button>
      </div>
    </div>
  );
}

/** The day patterns screen (Issue #168): the patterns stand
 *  in a table; choosing one opens its editor, where the
 *  periods stand as rows. Adding a period pre-fills the
 *  continuation of the last period's time. The side-by-side
 *  preview table the list used to carry under the patterns
 *  goes away in Issue #249: the editor itself now holds the
 *  periods, on its own full-width screen like every other
 *  editor. */
export function DayPatternsSection({ ctx }: { ctx: SectionCtx }) {
  const masters = useMasterForm(ctx);
  const { busy } = ctx;
  const { listRef, leaveList, returnTo } = useListReturn(masters.form !== null);
  const patterns = masters.listOf("day_pattern");

  const openMaster = (record: MasterRecord | null) => {
    leaveList(record ? `edit:${String(record["id"])}` : "add");
    masters.openForm("day_pattern", record);
  };

  if (masters.form) {
    return (
      <MasterEditor
        ctx={ctx}
        masters={masters}
        eyebrow="設定 / 学校の情報"
        returnTo={returnTo}
        deleteFocusKey="add"
      />
    );
  }

  return (
    <div ref={listRef}>
      <ScreenHead eyebrow="設定 / 学校の情報" title="日課と時限" />
      <SharedMasterNote />
      <Panel title="登録済みの日課" count={`${patterns.length}件`}>
        {patterns.length === 0 ? (
          <div className="sx-panelbody">
            <EmptyState>
              日課はまだ登録されていません。「日課・時限を追加」から登録してください。
            </EmptyState>
          </div>
        ) : (
          <div className="sx-tablewrap">
            <table className="settings-table sx-table">
              <thead>
                <tr>
                  <th scope="col">日課</th>
                  <th scope="col">種別</th>
                  <th scope="col">時限</th>
                  <th scope="col" aria-label="操作" />
                </tr>
              </thead>
              <tbody>
                {patterns.map((record) => (
                  <tr key={String(record["id"])} onClick={() => openMaster(record)}>
                    <td className="sx-cell-name">
                      {masterText(record, "code")} {masterText(record, "name")}
                    </td>
                    <td className="settings-nowrap" data-label="種別">
                      {DAY_PATTERN_KIND_LABELS[masterText(record, "kind")] ??
                        masterText(record, "kind")}
                    </td>
                    <td className="settings-nowrap" data-label="時限">
                      {Array.isArray(record["periods"])
                        ? `${(record["periods"] as unknown[]).length}時限`
                        : ""}
                    </td>
                    <td className="sx-cell-actions">
                      <button
                        type="button"
                        className="btn btn-small"
                        data-focus-key={`edit:${String(record["id"])}`}
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          openMaster(record);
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
          onClick={() => openMaster(null)}
        >
          <NavIcon name="plus" />
          日課・時限を追加
        </button>
      </div>
    </div>
  );
}
