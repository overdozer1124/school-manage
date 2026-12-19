import { useState } from "react";
import { NavIcon } from "../NavIcon";
import type { AbsenceSubdivisionData } from "../types";
import type { SettingsScreenId } from "./HomeScreen";
import {
  ABSENCE_KINDS,
  DetailsNote,
  OrderButtons,
  ReorderToggle,
  SharedMasterNote,
  autoKey,
  newRowId,
  type SectionCtx,
} from "./shared";
import { EmptyState, Field, Panel, SaveBar, ScreenHead, Switch, useListReturn } from "./ui";

/**
 * The absence subdivisions screen (Issue #84, rebuilt in
 * #168): the school's own classifications under the fixed
 * absence kinds — 年休・特休 under 休暇， and any the school
 * adds under the other kinds — one kind per tab, its
 * classifications as a table, and the editing on a
 * full-width screen of its own (Issue #249, point 8), in
 * the items screen's shape. The definitions live in the
 * platform (Issue #25); this screen maintains them through
 * the relay actions, which are the Admin's alone
 * (school.admin), and what is saved here is what the absence
 * modal and the quick-entry popover offer, through the
 * bootstrap the App reads again after every save.
 *
 * Each classification carries its own display order within
 * its kind (Issue #91): the platform returns the definitions
 * by kind, then that order, and the modal offers them in it.
 * A row moves within its kind by dragging or by the up /
 * down buttons — standing only in the list's reorder shape
 * (Issue #239) — and the kind's orders are rewritten as steps
 * of ten, so a move is one save per row whose number
 * changed. A key is chosen only when a classification is
 * added: absences name their classification by its key, so
 * the platform cannot move a key a record already uses, and
 * the form never offers to change an existing one (only the
 * name is editable). Deleting a classification an absence
 * still uses is the platform's call to refuse; the refusal
 * arrives as a wording the page's error line can show as-is.
 */
export function SubdivisionsSection({
  ctx,
  go,
}: {
  ctx: SectionCtx;
  go: (screen: SettingsScreenId) => void;
}) {
  const { subdivisions, setSubdivisions, api, run, busy, deleteButton } = ctx;
  // The screen opens on 休暇： it is the kind with the school's
  // own classifications in daily use, and the one the default
  // classifications belong to.
  const [tab, setTab] = useState("leave");
  const [reordering, setReordering] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [form, setForm] = useState<{
    id: string | null;
    code: string;
    revision: number;
    key: string;
    label: string;
    visibleToStaff: boolean;
  } | null>(null);
  const [openedSnapshot, setOpenedSnapshot] = useState("");
  const formOpen = form !== null;
  const { listRef, leaveList, returnTo } = useListReturn(formOpen);

  const refresh = async () => {
    const { items } = await api.getSubdivisions();
    setSubdivisions(items);
  };

  /** Saves a kind's rows in a new order (Issue #91): the
   *  rows are renumbered in steps of ten in their new order,
   *  and every row whose number changed is saved, so the
   *  stored order and the shown order cannot drift apart
   *  even if two rows shared a number. A save that fails
   *  part-way leaves the rows before it already saved, with
   *  new revisions, so the list is read back on failure too
   *  (Issue #98): the screen then shows what is actually
   *  stored, and the next move works on the stored revisions
   *  instead of failing the same way again. Those rows are
   *  stored all the same, so the run also asks for the reload
   *  behind the page on failure (Issue #108): the absence
   *  modal's choices come from the bootstrap, and without the
   *  reload they would keep the order from before the move
   *  until the next save or a reopen. */
  const saveOrder = (reordered: AbsenceSubdivisionData[]) =>
    void run(
      async () => {
        try {
          for (const [i, row] of reordered.entries()) {
            const sort = (i + 1) * 10;
            if (row.sort === sort) continue;
            await api.updateSubdivision({
              id: row.id,
              record: {
                id: row.id,
                code: row.code,
                key: row.key,
                label: row.label,
                revision: row.revision,
                sort,
                visibleToStaff: row.visibleToStaff,
              },
            });
          }
        } catch (cause) {
          // Read the list back so the screen returns to the
          // saved state (Issue #98). A re-read that itself
          // fails must not hide the original error, so its
          // failure is dropped here and the save's error is
          // the one the page's error line shows.
          await refresh().catch(() => undefined);
          throw cause;
        }
        await refresh();
      },
      undefined,
      "save",
      { reloadOnFailure: true },
    );

  const moveTo = (rows: AbsenceSubdivisionData[], fromId: string, toId: string) => {
    const fromIndex = rows.findIndex((s) => s.id === fromId);
    const toIndex = rows.findIndex((s) => s.id === toId);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
    const reordered = [...rows];
    const [moved] = reordered.splice(fromIndex, 1);
    if (!moved) return;
    reordered.splice(toIndex, 0, moved);
    saveOrder(reordered);
  };

  const move = (rows: AbsenceSubdivisionData[], record: AbsenceSubdivisionData, dir: -1 | 1) => {
    const index = rows.findIndex((s) => s.id === record.id);
    const neighbour = rows[index + dir];
    if (index < 0 || !neighbour) return;
    moveTo(rows, record.id, neighbour.id);
  };

  const openForm = (code: string, record: AbsenceSubdivisionData | null) => {
    const values = {
      id: record?.id ?? null,
      code,
      revision: record?.revision ?? 1,
      key: record?.key ?? "",
      label: record?.label ?? "",
      visibleToStaff: record?.visibleToStaff ?? false,
    };
    setForm(values);
    setOpenedSnapshot(JSON.stringify(values));
    if (!formOpen) leaveList(record ? `edit:${record.id}` : "add");
  };

  const closeForm = () => setForm(null);

  const activeKind =
    ABSENCE_KINDS.find((k) => k.code === tab) ??
    (ABSENCE_KINDS[2] as { code: string; label: string });
  const rows = (subdivisions ?? []).filter((s) => s.code === activeKind.code);
  const editing = rows.find((r) => r.id === form?.id) ?? null;

  const dirty = form !== null && JSON.stringify(form) !== openedSnapshot;

  // The editor (Issue #249, point 8): a screen of its own,
  // the full width, in place of the list.
  if (form) {
    const reset = () => openForm(form.code, editing);
    return (
      <section className="settings-editor settings-editor-wide sx-editor" aria-label="分類の編集">
        <button type="button" className="btn btn-quiet sx-backlink" onClick={closeForm}>
          <NavIcon name="back" />
          一覧へ戻る
        </button>
        <ScreenHead
          eyebrow="設定 / 休暇の分類"
          title={editing ? `${editing.label}を直す` : "分類を追加"}
          lead={`${activeKind.label}の分類です。`}
        />
        <Panel title="基本">
          <div className="sx-panelbody">
            <Field label="名前" required>
              {({ id, describedBy }) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  aria-label="分類の名前"
                  value={form.label}
                  onChange={(e) => setForm({ ...form, label: e.target.value })}
                />
              )}
            </Field>
            <Switch
              label="ほかの職員にもこの分類を見せる"
              checked={form.visibleToStaff}
              onChange={(next) => setForm({ ...form, visibleToStaff: next })}
              hint="見せても、その休暇の用務・メモ・場所は管理者と本人にしか見えません。"
            />
            {editing && form.visibleToStaff !== editing.visibleToStaff && (
              <p className="sx-hint">
                切り替えると、この分類ですでにある休暇の見え方も変わります。
              </p>
            )}
          </div>
        </Panel>
        <details className="sx-panel sx-details">
          <summary>詳しい設定</summary>
          <div className="sx-panelbody">
            <Field
              label="キー（英数字）"
              hint={
                form.id !== null
                  ? "キーは追加のときに決めるもので、あとから変更はできません。"
                  : "空欄なら、名前から自動で付けます。"
              }
            >
              {({ id, describedBy }) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  aria-label="分類のキー"
                  value={form.key}
                  disabled={form.id !== null}
                  onChange={(e) => setForm({ ...form, key: e.target.value })}
                />
              )}
            </Field>
          </div>
        </details>
        {editing && (
          <Panel title="削除">
            <div className="sx-panelbody settings-danger-zone">
              <div>
                {deleteButton(
                  `subdivision:${editing.id}`,
                  "削除",
                  async () => {
                    await api.deleteSubdivision({ id: editing.id, revision: editing.revision });
                    await refresh();
                    returnTo("add");
                    setForm(null);
                  },
                  "使っている不在がある分類は削除できません。",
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
                  await api.createSubdivision({
                    record: {
                      id: newRowId("subdiv"),
                      code: form.code,
                      // No key typed: one is made from
                      // the name (Issue #236 論点1).
                      key:
                        form.key.trim() ||
                        autoKey(
                          form.label,
                          (subdivisions ?? []).map((s) => s.key),
                          "classification",
                        ),
                      label: form.label,
                      visibleToStaff: form.visibleToStaff,
                    },
                  });
                } else {
                  await api.updateSubdivision({
                    id: form.id,
                    record: {
                      id: form.id,
                      code: form.code,
                      key: form.key,
                      label: form.label,
                      revision: form.revision,
                      visibleToStaff: form.visibleToStaff,
                    },
                  });
                }
                await refresh();
              },
              () => setForm(null),
            );
          }}
          saveLabel="分類を保存"
        />
      </section>
    );
  }

  return (
    <div ref={listRef}>
      <ScreenHead eyebrow="設定 / 休暇と不在" title="休暇の分類" />
      <SharedMasterNote />
      <p className="sx-note">
        分類は、不在の種別（出張・研修・休暇・その他）の中で学校が分ける、細かい分け方です（例：休暇の中の年休・特休）。時間帯で分ける区分は「年休の区分」で登録します。
      </p>
      <DetailsNote summary="並びは、種類ごとに付けた順番で決まります。">
        入力の画面の選択肢もこの順に出ます。行をつまんで動かすか、「上へ」「下へ」で順番を変えられます。キーは「詳しい設定」の中で決めるもので、あとから変更はできません（名前は変更できます）。
      </DetailsNote>
      {tab === "leave" && (
        <p className="sx-note">
          休暇を時間帯で分ける区分（年休①など）は、左の目次の「年休の区分」で登録します。区分ごとに、使える分類をここで登録した分類から選べます。
        </p>
      )}
      <div className="settings-tabs" role="tablist" aria-label="不在の種類">
        {ABSENCE_KINDS.map((kind) => (
          <button
            key={kind.code}
            type="button"
            role="tab"
            aria-selected={tab === kind.code}
            className="settings-tab"
            onClick={() => {
              setTab(kind.code);
              setForm(null);
            }}
          >
            {kind.label}
          </button>
        ))}
      </div>
      <Panel
        title={`${activeKind.label}の分類`}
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
              まだ{activeKind.label}の分類がありません。「{activeKind.label}
              の分類を追加」から作ります。
            </EmptyState>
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
                {rows.map((record, index) => (
                  <tr
                    key={record.id}
                    draggable={reordering}
                    onDragStart={() => setDragId(record.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragId) moveTo(rows, dragId, record.id);
                      setDragId(null);
                    }}
                    onClick={() => {
                      if (!reordering) openForm(activeKind.code, record);
                    }}
                  >
                    <td className="sx-cell-name">{record.label}</td>
                    {reordering && (
                      <td className="settings-nowrap">
                        <OrderButtons
                          name={record.label}
                          index={index}
                          count={rows.length}
                          disabled={busy}
                          onStep={(dir) => move(rows, record, dir)}
                        />
                      </td>
                    )}
                    <td className="sx-cell-actions">
                      <button
                        type="button"
                        className="btn btn-small"
                        data-focus-key={`edit:${record.id}`}
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          openForm(activeKind.code, record);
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
      <div className="sx-under settings-row">
        <button
          type="button"
          className="btn btn-primary"
          data-focus-key="add"
          disabled={busy}
          onClick={() => openForm(activeKind.code, null)}
        >
          <NavIcon name="plus" />
          {activeKind.label}の分類を追加
        </button>
        {activeKind.code === "leave" && (
          <>
            <span className="dim">既定の休暇分類は、標準の構成から入れます。</span>
            <button
              className="btn btn-small"
              type="button"
              disabled={busy}
              onClick={() => go("standard")}
            >
              標準の構成を開く
            </button>
          </>
        )}
      </div>
    </div>
  );
}
