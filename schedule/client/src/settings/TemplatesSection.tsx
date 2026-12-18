import { useState } from "react";
import type { KindTemplateData } from "../types";
import type { SettingsScreenId } from "./HomeScreen";
import { InputSettingsSection } from "./PresetSection";
import {
  OrderButtons,
  ReorderToggle,
  STEP_KIND_LABELS,
  autoKey,
  newRowId,
  type SectionCtx,
} from "./shared";

type TemplateForm = {
  id: string | null;
  key: string;
  name: string;
  subjectKind: "event" | "absence";
  kindCode: string;
  personLabel: string;
  displaySource: string;
  steps: { kind: string; itemDefinitionId: string | null }[];
  itemDefinitionIds: string[];
};

/** The editor's form as it stands for a stored template
 *  (or the blank shape for a new one): opening the panel
 *  and telling whether the form carries a change both
 *  read the form through here. */
const formOf = (template: KindTemplateData | null): TemplateForm => ({
  id: template?.id ?? null,
  key: template?.key ?? "",
  name: template?.name ?? "",
  subjectKind: template?.subjectKind ?? "event",
  kindCode: template?.kindCode ?? "event",
  personLabel: template?.personLabel ?? "担当者",
  displaySource: template?.displaySource ?? "title",
  steps: template
    ? template.steps.map((s) => ({
        kind: s.kind,
        itemDefinitionId: s.itemDefinitionId ?? null,
      }))
    : [{ kind: "person", itemDefinitionId: null }],
  itemDefinitionIds: template?.itemDefinitionIds ?? [],
});

/** The form as the change check reads it (Issue #239,
 *  point 4): the additional items are a set of ticks, so
 *  both sides are read in sorted order before they are
 *  compared — unticking an item and ticking it again
 *  restores the stored shape, instead of leaving the save
 *  lit on the order of the ticking. The steps keep their
 *  order: that order is the order the input asks in. */
const comparableForm = (value: TemplateForm): TemplateForm => ({
  ...value,
  itemDefinitionIds: [...value.itemDefinitionIds].sort(),
});

/** The input templates screen (Issues #29 / #36, rebuilt in
 *  #168): one kind of entry's shape — which platform record it
 *  saves as, and the steps the quick input walks through — as
 *  a table, with the editing in a panel on the right. The
 *  steps stand in the order they are actually asked, both in
 *  the table's 入力の順番 column and in the editor, where they
 *  move by the up / down buttons. The key stands under
 *  詳しい設定 and may be left blank when a template is made:
 *  one is then made from the name (Issue #236).
 *
 *  Issue #237: applying the default templates lives on the
 *  標準の構成 screen alone now — this screen only points
 *  there — and the 入力のしかた setting (how cell input
 *  opens), a screen of its own until now, stands at this
 *  screen's foot. */
export function TemplatesSection({
  ctx,
  go,
}: {
  ctx: SectionCtx;
  go: (screen: SettingsScreenId) => void;
}) {
  const { templates, setTemplates, api, run, busy, deleteButton, defs } = ctx;
  const items = defs?.itemDefinitions ?? [];
  const [formOpen, setFormOpen] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [form, setForm] = useState<TemplateForm | null>(null);

  const openForm = (template: KindTemplateData | null) => {
    setForm(formOf(template));
    setFormOpen(true);
  };

  const editing = templates.find((t) => t.id === form?.id) ?? null;

  // The save button takes the primary colour only while
  // the form carries a change (Issue #239, point 4), in
  // the view form's shape.
  const dirty =
    form !== null &&
    JSON.stringify(comparableForm(form)) !== JSON.stringify(comparableForm(formOf(editing)));

  const upsertTemplate = (row: KindTemplateData, sort: number) =>
    api.upsertKindTemplate({
      id: row.id,
      key: row.key,
      name: row.name,
      subjectKind: row.subjectKind,
      kindCode: row.kindCode,
      personLabel: row.personLabel,
      displaySource: row.displaySource,
      steps: row.steps.map((s) => ({ kind: s.kind, itemDefinitionId: s.itemDefinitionId ?? null })),
      itemDefinitionIds: row.itemDefinitionIds,
      sort,
    });

  /** Renumber the templates from 1 in a new order and save
   *  every row whose number changed, in the items screen's
   *  shape: a part-way failure asks the page to reload behind
   *  the screen, so what is shown is what is stored. */
  const saveOrder = (reordered: KindTemplateData[]) =>
    void run(
      async () => {
        const savedById = new Map<string, KindTemplateData>();
        for (const [i, row] of reordered.entries()) {
          const sort = i + 1;
          if (row.sort === sort) continue;
          savedById.set(row.id, await upsertTemplate(row, sort));
        }
        setTemplates(reordered.map((row, i) => savedById.get(row.id) ?? { ...row, sort: i + 1 }));
      },
      undefined,
      "save",
      { reloadOnFailure: true },
    );

  const move = (fromId: string, toId: string) => {
    const fromIndex = templates.findIndex((t) => t.id === fromId);
    const toIndex = templates.findIndex((t) => t.id === toId);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
    const reordered = [...templates];
    const [moved] = reordered.splice(fromIndex, 1);
    if (!moved) return;
    reordered.splice(toIndex, 0, moved);
    saveOrder(reordered);
  };

  const step = (template: KindTemplateData, dir: -1 | 1) => {
    const index = templates.findIndex((t) => t.id === template.id);
    const neighbour = templates[index + dir];
    if (neighbour) move(template.id, neighbour.id);
  };

  const stepLabel = (s: { kind: string; itemDefinitionId?: string | null }): string =>
    s.kind === "item"
      ? (items.find((i) => i.id === s.itemDefinitionId)?.name ?? "追加項目")
      : (STEP_KIND_LABELS[s.kind] ?? s.kind);

  return (
    <div>
      <h2>入力のひな形</h2>
      <p className="dim">
        ひな形は、行事や不在を入力するときに、どの順番で何を聞くかを決めるものです。種別（出張・研修・休暇など）ごとに作ります。
      </p>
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
                <th>保存先</th>
                <th>入力の順番</th>
                {reordering && <th>並び</th>}
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {templates.map((template, index) => (
                <tr
                  key={template.id}
                  aria-selected={formOpen && form?.id === template.id}
                  draggable={reordering}
                  onDragStart={() => setDragId(template.id)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragId) move(dragId, template.id);
                    setDragId(null);
                  }}
                  onClick={() => openForm(template)}
                >
                  <td>{template.name}</td>
                  <td className="settings-nowrap">
                    {template.subjectKind === "absence" ? "不在" : "行事"}
                  </td>
                  <td>{template.steps.map(stepLabel).join(" → ")}</td>
                  {reordering && (
                    <td>
                      <OrderButtons
                        name={template.name}
                        index={index}
                        count={templates.length}
                        disabled={busy}
                        onStep={(dir) => step(template, dir)}
                      />
                    </td>
                  )}
                  <td>
                    <button
                      type="button"
                      className="btn btn-small"
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        openForm(template);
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
        {formOpen && form && (
          <aside className="settings-editor" aria-label="入力のひな形の編集">
            <h3>{editing ? `${editing.name}を直す` : "入力のひな形を追加"}</h3>
            <label>
              名前{" "}
              <input
                aria-label="ひな形の名前"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>
            <label>
              保存先{" "}
              <select
                aria-label="保存先"
                value={form.subjectKind}
                onChange={(e) =>
                  setForm({
                    ...form,
                    subjectKind: e.target.value as "event" | "absence",
                    kindCode: e.target.value === "absence" ? "business_trip" : "event",
                  })
                }
              >
                <option value="event">行事</option>
                <option value="absence">不在（出張・休暇）</option>
              </select>
            </label>
            <label>
              種別{" "}
              <select
                aria-label="種別"
                value={form.kindCode}
                onChange={(e) => setForm({ ...form, kindCode: e.target.value })}
              >
                {(form.subjectKind === "absence"
                  ? [
                      ["business_trip", "出張"],
                      ["training", "研修"],
                      ["leave", "休暇"],
                      ["other", "その他"],
                    ]
                  : [
                      ["event", "行事"],
                      ["meeting", "会議"],
                      ["exam", "考査"],
                      ["deadline", "〆切"],
                      ["other", "その他"],
                    ]
                ).map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              人の呼び名{" "}
              <input
                aria-label="人の呼び名"
                value={form.personLabel}
                onChange={(e) => setForm({ ...form, personLabel: e.target.value })}
              />
            </label>
            <label>
              セルの表示{" "}
              <select
                aria-label="セルの表示"
                value={form.displaySource}
                onChange={(e) => setForm({ ...form, displaySource: e.target.value })}
              >
                <option value="title">件名で表示</option>
                <option value="person">人で表示</option>
                <option value="person_title">人と件名で表示</option>
              </select>
            </label>
            <fieldset className="settings-checks">
              <legend>入力の順番（実際に聞かれる順）</legend>
              {form.steps.map((stepRow, i) => (
                <div key={i} className="settings-row">
                  <span>{i + 1}.</span>
                  <select
                    aria-label="聞く順番の種類"
                    value={stepRow.kind}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        steps: form.steps.map((s, j) =>
                          j === i ? { ...s, kind: e.target.value } : s,
                        ),
                      })
                    }
                  >
                    {Object.entries(STEP_KIND_LABELS).map(([code, label]) => (
                      <option key={code} value={code}>
                        {label}
                      </option>
                    ))}
                  </select>
                  {stepRow.kind === "item" && (
                    <select
                      aria-label="聞く順番の項目"
                      value={stepRow.itemDefinitionId ?? ""}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          steps: form.steps.map((s, j) =>
                            j === i ? { ...s, itemDefinitionId: e.target.value || null } : s,
                          ),
                        })
                      }
                    >
                      <option value="">項目を選ぶ</option>
                      {items.map((itemDef) => (
                        <option key={itemDef.id} value={itemDef.id}>
                          {itemDef.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <OrderButtons
                    name={`${i + 1}番目の入力`}
                    index={i}
                    count={form.steps.length}
                    onStep={(dir) => {
                      const j = i + dir;
                      const other = form.steps[j];
                      const current = form.steps[i];
                      if (!other || !current) return;
                      setForm({
                        ...form,
                        steps: form.steps.map((s, k) => (k === i ? other : k === j ? current : s)),
                      });
                    }}
                  />
                  <button
                    className="btn btn-small btn-quiet"
                    type="button"
                    onClick={() =>
                      setForm({ ...form, steps: form.steps.filter((_, j) => j !== i) })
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
                  setForm({
                    ...form,
                    steps: [...form.steps, { kind: "time", itemDefinitionId: null }],
                  })
                }
              >
                聞く順番を追加
              </button>
            </fieldset>
            <fieldset className="settings-checks">
              <legend>追加項目（詳細で付ける項目）</legend>
              {items.map((itemDef) => (
                <label key={itemDef.id}>
                  <input
                    type="checkbox"
                    checked={form.itemDefinitionIds.includes(itemDef.id)}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        itemDefinitionIds: e.target.checked
                          ? [...form.itemDefinitionIds, itemDef.id]
                          : form.itemDefinitionIds.filter((id) => id !== itemDef.id),
                      })
                    }
                  />{" "}
                  {itemDef.name}
                </label>
              ))}
            </fieldset>
            <details>
              <summary>詳しい設定</summary>
              <div className="settings-detail-fields">
                <label>
                  キー（英数字）{" "}
                  <input
                    aria-label="ひな形のキー"
                    value={form.key}
                    disabled={editing !== null}
                    onChange={(e) => setForm({ ...form, key: e.target.value })}
                  />
                </label>
                {editing !== null ? (
                  <p className="dim">キーは作るときだけ決められます。あとからは変えません。</p>
                ) : (
                  <p className="dim">空欄なら、名前から自動で付けます。</p>
                )}
              </div>
            </details>
            <div className="settings-editor-foot">
              <button
                type="button"
                className={dirty ? "btn btn-primary" : "btn"}
                disabled={busy}
                onClick={() =>
                  void run(
                    async () => {
                      const saved = await api.upsertKindTemplate({
                        id: form.id ?? newRowId("tpl"),
                        // No key typed: one is made from
                        // the name (Issue #236 論点1).
                        key:
                          form.key.trim() ||
                          autoKey(
                            form.name,
                            templates.map((t) => t.key),
                            "template",
                          ),
                        name: form.name,
                        subjectKind: form.subjectKind,
                        kindCode: form.kindCode,
                        personLabel: form.personLabel,
                        displaySource: form.displaySource,
                        steps: form.steps,
                        itemDefinitionIds: form.itemDefinitionIds,
                        sort: editing
                          ? editing.sort
                          : templates.reduce((max, t) => Math.max(max, t.sort), 0) + 1,
                      });
                      setTemplates((list) =>
                        [...list.filter((t) => t.id !== saved.id), saved].sort(
                          (a, b) => a.sort - b.sort,
                        ),
                      );
                    },
                    () => setFormOpen(false),
                  )
                }
              >
                ひな形を保存
              </button>
              <button
                className="btn"
                type="button"
                disabled={busy}
                onClick={() => setFormOpen(false)}
              >
                やめる
              </button>
              {editing &&
                deleteButton(`template:${editing.id}`, "削除", async () => {
                  await api.deleteKindTemplate({ id: editing.id });
                  setTemplates((list) => list.filter((t) => t.id !== editing.id));
                  setFormOpen(false);
                })}
            </div>
          </aside>
        )}
      </div>
      <div className="settings-row">
        {!formOpen && (
          <button
            className="btn btn-primary"
            type="button"
            disabled={busy}
            onClick={() => openForm(null)}
          >
            入力のひな形を追加
          </button>
        )}
        <span className="dim">既定のひな形は、標準の構成から入れます。</span>
        <button
          className="btn btn-small"
          type="button"
          disabled={busy}
          onClick={() => go("standard")}
        >
          標準の構成を開く
        </button>
      </div>
      <InputSettingsSection ctx={ctx} />
    </div>
  );
}
