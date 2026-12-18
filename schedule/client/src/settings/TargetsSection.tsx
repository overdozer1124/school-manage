import { useState } from "react";
import { NavIcon } from "../NavIcon";
import type { TargetData, TargetGroupData } from "../types";
import { OrderButtons, ReorderToggle, autoKey, newRowId, type SectionCtx } from "./shared";
import { EmptyState, Field, Panel, SaveBar, ScreenHead, useListReturn } from "./ui";

/** The target groups screen (rebuilt in Issue #168): the
 *  app's own groupings — grades and clubs that are not the
 *  platform's masters live here — the groups in one panel
 *  and the chosen group's members in another, with the
 *  editing on a full-width screen of its own for each
 *  (Issue #249, point 8), in the items screen's shape.
 *  Order within a group is by dragging or by the up / down
 *  buttons — standing only in the list's reorder shape
 *  (Issue #239); no number is typed. */
export function TargetsSection({ ctx }: { ctx: SectionCtx }) {
  const { defs, api, run, busy, deleteButton, setDefs } = ctx;
  const groups = defs?.targetGroups ?? [];
  const [reordering, setReordering] = useState(false);
  const [dragTargetId, setDragTargetId] = useState<string | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const selected = groups.find((g) => g.id === selectedGroupId) ?? groups[0] ?? null;
  const [groupForm, setGroupForm] = useState<{
    id: string | null;
    name: string;
    key: string;
  } | null>(null);
  const [targetForm, setTargetForm] = useState<{
    groupId: string;
    id: string | null;
    name: string;
    code: string;
    parentTargetId: string;
  } | null>(null);
  const [groupSnapshot, setGroupSnapshot] = useState("");
  const [targetSnapshot, setTargetSnapshot] = useState("");
  const editorOpen = groupForm !== null || targetForm !== null;
  const { listRef, leaveList, returnTo } = useListReturn(editorOpen);

  const replaceGroup = (group: TargetGroupData) =>
    setDefs((current) =>
      current
        ? {
            ...current,
            targetGroups: [...current.targetGroups.filter((g) => g.id !== group.id), group].sort(
              (a, b) => a.sort - b.sort,
            ),
          }
        : current,
    );

  const replaceTargets = (groupId: string, targets: TargetData[]) =>
    setDefs((current) =>
      current
        ? {
            ...current,
            targetGroups: current.targetGroups.map((g) =>
              g.id === groupId ? { ...g, targets } : g,
            ),
          }
        : current,
    );

  /** Move a target to another target's place — across the
   *  rows between, for a drag, where the buttons step one
   *  place: the moved target takes the place and the rows
   *  in between shift along, in the items screen's shape
   *  (Issue #239, point 2). */
  const moveTargetTo = (group: TargetGroupData, fromId: string, toId: string) => {
    const rows = group.targets;
    const fromIndex = rows.findIndex((t) => t.id === fromId);
    const toIndex = rows.findIndex((t) => t.id === toId);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
    const reordered = [...rows];
    const [moved] = reordered.splice(fromIndex, 1);
    if (!moved) return;
    reordered.splice(toIndex, 0, moved);
    void run(
      async () => {
        const savedById = new Map<string, TargetData>();
        for (const [i, row] of reordered.entries()) {
          const sort = i + 1;
          if (row.sort === sort) continue;
          savedById.set(
            row.id,
            (await api.upsertTarget({
              id: row.id,
              targetGroupId: group.id,
              code: row.code ?? null,
              name: row.name,
              sort,
              parentTargetId: null,
            })) as TargetData,
          );
        }
        replaceTargets(
          group.id,
          reordered.map((row, i) => savedById.get(row.id) ?? { ...row, sort: i + 1 }),
        );
      },
      undefined,
      "save",
      { reloadOnFailure: true },
    );
  };

  const moveTarget = (group: TargetGroupData, target: TargetData, dir: -1 | 1) => {
    const neighbour = group.targets[group.targets.findIndex((t) => t.id === target.id) + dir];
    if (neighbour) moveTargetTo(group, target.id, neighbour.id);
  };

  const openGroupForm = (group: TargetGroupData | null) => {
    const values = { id: group?.id ?? null, name: group?.name ?? "", key: group?.key ?? "" };
    setGroupForm(values);
    setGroupSnapshot(JSON.stringify(values));
    if (!editorOpen) leaveList(group ? `group:${group.id}` : "group:add");
  };

  const openTargetForm = (group: TargetGroupData, target: TargetData | null) => {
    const values = {
      groupId: group.id,
      id: target?.id ?? null,
      name: target?.name ?? "",
      code: target?.code ?? "",
      // The stored rows carry no parent on the client
      // (TargetData has none): the form opens with なし, as
      // it did before the rebuild.
      parentTargetId: "",
    };
    setTargetForm(values);
    setTargetSnapshot(JSON.stringify(values));
    if (!editorOpen) leaveList(target ? `target:${target.id}` : "target:add");
  };

  // The group editor (Issue #249, point 8): a screen of its
  // own, the full width, in place of the list.
  if (groupForm) {
    const editingGroup = groups.find((g) => g.id === groupForm.id) ?? null;
    const reset = () => openGroupForm(editingGroup);
    return (
      <section
        className="settings-editor settings-editor-wide sx-editor"
        aria-label="まとまりの編集"
      >
        <button
          type="button"
          className="btn btn-quiet sx-backlink"
          onClick={() => setGroupForm(null)}
        >
          <NavIcon name="back" />
          一覧へ戻る
        </button>
        <ScreenHead
          eyebrow="設定 / 対象のまとまり"
          title={editingGroup ? `${editingGroup.name}を直す` : "対象のまとまりを追加"}
        />
        <Panel title="基本">
          <div className="sx-panelbody">
            <Field label="まとまりの名前" required>
              {({ id, describedBy }) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  aria-label="軸の名前"
                  value={groupForm.name}
                  onChange={(e) => setGroupForm({ ...groupForm, name: e.target.value })}
                />
              )}
            </Field>
          </div>
        </Panel>
        <details className="sx-panel sx-details">
          <summary>詳しい設定</summary>
          <div className="sx-panelbody">
            <Field
              label="まとまりのキー"
              hint={
                groupForm.id !== null
                  ? "キーは作るときだけ決められます。あとからは変えません。"
                  : "空欄なら、名前から自動で付けます。"
              }
            >
              {({ id, describedBy }) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  aria-label="軸のキー"
                  value={groupForm.key}
                  disabled={groupForm.id !== null}
                  onChange={(e) => setGroupForm({ ...groupForm, key: e.target.value })}
                />
              )}
            </Field>
          </div>
        </details>
        {groupForm.id && (
          <Panel title="削除">
            <div className="sx-panelbody settings-danger-zone">
              <div>
                {deleteButton(`group:${groupForm.id}`, "まとまりを削除", async () => {
                  await api.deleteTargetGroup({ id: groupForm.id as string });
                  setDefs((current) =>
                    current
                      ? {
                          ...current,
                          targetGroups: current.targetGroups.filter((g) => g.id !== groupForm.id),
                        }
                      : current,
                  );
                  returnTo("group:add");
                  setGroupForm(null);
                })}
              </div>
            </div>
          </Panel>
        )}
        <SaveBar
          dirty={JSON.stringify(groupForm) !== groupSnapshot || editingGroup === null}
          busy={busy}
          onCancel={reset}
          onSave={() => {
            void run(
              async () => {
                const existing = groups.find((g) => g.id === groupForm.id);
                const saved = (await api.upsertTargetGroup({
                  id: groupForm.id ?? newRowId("tg"),
                  // No key typed: one is made from
                  // the name (Issue #236 論点1).
                  key:
                    groupForm.key.trim() ||
                    autoKey(
                      groupForm.name,
                      groups.map((g) => g.key),
                      "group",
                    ),
                  name: groupForm.name,
                  sort: existing
                    ? existing.sort
                    : groups.reduce((max, g) => Math.max(max, g.sort), 0) + 1,
                })) as TargetGroupData;
                replaceGroup({
                  ...saved,
                  targets: groups.find((g) => g.id === saved.id)?.targets ?? [],
                });
                setSelectedGroupId(saved.id);
              },
              () => setGroupForm(null),
            );
          }}
          saveLabel="まとまりを保存"
        />
      </section>
    );
  }

  // The target editor, in the same shape.
  if (targetForm) {
    const formGroup = groups.find((g) => g.id === targetForm.groupId) ?? null;
    const editingTarget = formGroup?.targets.find((t) => t.id === targetForm.id) ?? null;
    const reset = () => {
      if (formGroup) openTargetForm(formGroup, editingTarget);
    };
    return (
      <section className="settings-editor settings-editor-wide sx-editor" aria-label="対象の編集">
        <button
          type="button"
          className="btn btn-quiet sx-backlink"
          onClick={() => setTargetForm(null)}
        >
          <NavIcon name="back" />
          一覧へ戻る
        </button>
        <ScreenHead
          eyebrow="設定 / 対象のまとまり"
          title={editingTarget ? `${editingTarget.name}を直す` : "対象を追加"}
          lead={formGroup ? `${formGroup.name}の中身です。` : undefined}
        />
        <Panel title="基本">
          <div className="sx-panelbody">
            <Field label="対象の名前" required>
              {({ id, describedBy }) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  aria-label="対象の名前"
                  value={targetForm.name}
                  onChange={(e) => setTargetForm({ ...targetForm, name: e.target.value })}
                />
              )}
            </Field>
            <Field label="上位の対象">
              {({ id, describedBy }) => (
                <select
                  id={id}
                  aria-describedby={describedBy}
                  aria-label="上位の対象"
                  value={targetForm.parentTargetId}
                  onChange={(e) => setTargetForm({ ...targetForm, parentTargetId: e.target.value })}
                >
                  <option value="">なし</option>
                  {(groups.find((g) => g.id === targetForm.groupId)?.targets ?? [])
                    .filter((t) => t.id !== targetForm.id)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                </select>
              )}
            </Field>
          </div>
        </Panel>
        <details className="sx-panel sx-details">
          <summary>詳しい設定</summary>
          <div className="sx-panelbody">
            <Field label="記号（コード）">
              {({ id, describedBy }) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  aria-label="対象のコード"
                  value={targetForm.code}
                  onChange={(e) => setTargetForm({ ...targetForm, code: e.target.value })}
                />
              )}
            </Field>
          </div>
        </details>
        {targetForm.id && (
          <Panel title="削除">
            <div className="sx-panelbody settings-danger-zone">
              <div>
                {deleteButton(`target:${targetForm.id}`, "削除", async () => {
                  await api.deleteTarget({ id: targetForm.id as string });
                  setDefs((current) =>
                    current
                      ? {
                          ...current,
                          targetGroups: current.targetGroups.map((g) =>
                            g.id === targetForm.groupId
                              ? {
                                  ...g,
                                  targets: g.targets.filter((t) => t.id !== targetForm.id),
                                }
                              : g,
                          ),
                        }
                      : current,
                  );
                  returnTo("target:add");
                  setTargetForm(null);
                })}
              </div>
            </div>
          </Panel>
        )}
        <SaveBar
          dirty={JSON.stringify(targetForm) !== targetSnapshot || editingTarget === null}
          busy={busy}
          onCancel={reset}
          onSave={() => {
            void run(
              async () => {
                const group = groups.find((g) => g.id === targetForm.groupId);
                const existing = group?.targets.find((t) => t.id === targetForm.id);
                const saved = (await api.upsertTarget({
                  id: targetForm.id ?? newRowId("tgt"),
                  targetGroupId: targetForm.groupId,
                  code: targetForm.code || null,
                  name: targetForm.name,
                  sort: existing
                    ? existing.sort
                    : (group?.targets.reduce((max, t) => Math.max(max, t.sort), 0) ?? 0) + 1,
                  parentTargetId: targetForm.parentTargetId || null,
                })) as TargetData;
                setDefs((current) =>
                  current
                    ? {
                        ...current,
                        targetGroups: current.targetGroups.map((g) =>
                          g.id === targetForm.groupId
                            ? {
                                ...g,
                                targets: [
                                  ...g.targets.filter((t) => t.id !== saved.id),
                                  saved,
                                ].sort((a, b) => a.sort - b.sort),
                              }
                            : g,
                        ),
                      }
                    : current,
                );
              },
              () => setTargetForm(null),
            );
          }}
          saveLabel="対象を保存"
        />
      </section>
    );
  }

  return (
    <div ref={listRef}>
      <ScreenHead
        eyebrow="設定 / 学校の基本"
        title="対象のまとまり"
        lead="対象のまとまりは、このアプリの中で使うグループ分けです（例：スクールバスの便）。学年・クラスとは別に、学校の実情に合わせて作れます。"
      />
      <Panel title="対象のまとまり" count={`${groups.length}件`}>
        {groups.length === 0 ? (
          <div className="sx-panelbody">
            <EmptyState>まとまりがまだありません。</EmptyState>
          </div>
        ) : (
          <div className="sx-tablewrap">
            <table className="settings-table sx-table" aria-label="対象のまとまりの一覧">
              <thead>
                <tr>
                  <th scope="col">まとまり</th>
                  <th scope="col" aria-label="操作" />
                </tr>
              </thead>
              <tbody>
                {groups.map((group) => (
                  <tr
                    key={group.id}
                    aria-selected={selected?.id === group.id}
                    onClick={() => setSelectedGroupId(group.id)}
                  >
                    <td className="sx-cell-name">{group.name}</td>
                    <td className="sx-cell-actions">
                      <button
                        type="button"
                        className="btn btn-small"
                        data-focus-key={`group:${group.id}`}
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedGroupId(group.id);
                          openGroupForm(group);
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
          data-focus-key="group:add"
          disabled={busy}
          onClick={() => openGroupForm(null)}
        >
          <NavIcon name="plus" />
          対象のまとまりを追加
        </button>
      </div>
      {selected ? (
        <>
          <Panel
            title={`${selected.name}の中身`}
            count={`${selected.targets.length}件`}
            actions={
              <ReorderToggle
                active={reordering}
                onToggle={() => setReordering((r) => !r)}
                disabled={busy}
              />
            }
          >
            {selected.targets.length === 0 ? (
              <div className="sx-panelbody">
                <EmptyState>まだ対象がありません。</EmptyState>
              </div>
            ) : (
              <div className="sx-tablewrap">
                <table className="settings-table sx-table" aria-label="対象の一覧">
                  <thead>
                    <tr>
                      <th scope="col">名前</th>
                      {reordering && <th scope="col">並び</th>}
                      <th scope="col" aria-label="操作" />
                    </tr>
                  </thead>
                  <tbody>
                    {selected.targets.map((target, index) => (
                      <tr
                        key={target.id}
                        draggable={reordering}
                        onDragStart={() => setDragTargetId(target.id)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => {
                          if (dragTargetId) moveTargetTo(selected, dragTargetId, target.id);
                          setDragTargetId(null);
                        }}
                        onClick={() => {
                          if (!reordering) openTargetForm(selected, target);
                        }}
                      >
                        <td className="sx-cell-name">{target.name}</td>
                        {reordering && (
                          <td className="settings-nowrap">
                            <OrderButtons
                              name={target.name}
                              index={index}
                              count={selected.targets.length}
                              disabled={busy}
                              onStep={(dir) => moveTarget(selected, target, dir)}
                            />
                          </td>
                        )}
                        <td className="sx-cell-actions">
                          <button
                            type="button"
                            className="btn btn-small"
                            data-focus-key={`target:${target.id}`}
                            disabled={busy}
                            onClick={(e) => {
                              e.stopPropagation();
                              openTargetForm(selected, target);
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
              data-focus-key="target:add"
              disabled={busy}
              onClick={() => openTargetForm(selected, null)}
            >
              <NavIcon name="plus" />
              {selected.name}に対象を追加
            </button>
          </div>
        </>
      ) : (
        <p className="sx-note">まとまりがまだありません。</p>
      )}
    </div>
  );
}
