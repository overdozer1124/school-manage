import { useState } from "react";
import type { TargetData, TargetGroupData } from "../types";
import { OrderButtons, ReorderToggle, autoKey, newRowId, type SectionCtx } from "./shared";

/** The target groups screen (rebuilt in Issue #168): the
 *  app's own groupings — grades and clubs that are not the
 *  platform's masters live here — in two columns: the groups
 *  on the left, the chosen group's members on the right, each
 *  with its editing in a panel beside its list. Order within
 *  a group is by dragging or by the up / down buttons —
 *  standing only in the list's reorder shape (Issue #239);
 *  no number is typed. */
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

  return (
    <div>
      <h2>対象のまとまり</h2>
      <p className="dim">
        対象のまとまりは、このアプリの中で使うグループ分けです（例：スクールバスの便）。学年・クラスとは別に、学校の実情に合わせて作れます。
      </p>
      <div className="settings-two-columns">
        <div className="settings-table-wrap">
          <table className="settings-table" aria-label="対象のまとまりの一覧">
            <thead>
              <tr>
                <th>まとまり</th>
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => (
                <tr
                  key={group.id}
                  aria-selected={selected?.id === group.id}
                  onClick={() => setSelectedGroupId(group.id)}
                >
                  <td>{group.name}</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-small"
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedGroupId(group.id);
                        setGroupForm({ id: group.id, name: group.name, key: group.key });
                      }}
                    >
                      編集
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!groupForm && (
            <p>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => setGroupForm({ id: null, name: "", key: "" })}
              >
                対象のまとまりを追加
              </button>
            </p>
          )}
          {groupForm && (
            <div className="settings-form" aria-label="まとまりの編集">
              <label>
                まとまりの名前{" "}
                <input
                  aria-label="軸の名前"
                  value={groupForm.name}
                  onChange={(e) => setGroupForm({ ...groupForm, name: e.target.value })}
                />
              </label>
              <details>
                <summary>詳しい設定</summary>
                <div className="settings-detail-fields">
                  <label>
                    まとまりのキー{" "}
                    <input
                      aria-label="軸のキー"
                      value={groupForm.key}
                      disabled={groupForm.id !== null}
                      onChange={(e) => setGroupForm({ ...groupForm, key: e.target.value })}
                    />
                  </label>
                  {groupForm.id !== null ? (
                    <p className="dim">キーは作るときだけ決められます。あとからは変えません。</p>
                  ) : (
                    <p className="dim">空欄なら、名前から自動で付けます。</p>
                  )}
                </div>
              </details>
              <div className="settings-row">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() =>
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
                    )
                  }
                >
                  まとまりを保存
                </button>
                <button
                  className="btn"
                  type="button"
                  disabled={busy}
                  onClick={() => setGroupForm(null)}
                >
                  やめる
                </button>
                {groupForm.id &&
                  deleteButton(`group:${groupForm.id}`, "まとまりを削除", async () => {
                    await api.deleteTargetGroup({ id: groupForm.id as string });
                    setDefs((current) =>
                      current
                        ? {
                            ...current,
                            targetGroups: current.targetGroups.filter((g) => g.id !== groupForm.id),
                          }
                        : current,
                    );
                    setGroupForm(null);
                  })}
              </div>
            </div>
          )}
        </div>
        <div className="settings-table-wrap">
          {selected ? (
            <>
              <h3>{selected.name}の中身</h3>
              <div className="settings-table-tools">
                <ReorderToggle
                  active={reordering}
                  onToggle={() => setReordering((r) => !r)}
                  disabled={busy}
                />
              </div>
              <table className="settings-table" aria-label="対象の一覧">
                <thead>
                  <tr>
                    <th>名前</th>
                    {reordering && <th>並び</th>}
                    <th aria-label="操作" />
                  </tr>
                </thead>
                <tbody>
                  {selected.targets.map((target, index) => (
                    <tr
                      key={target.id}
                      aria-selected={targetForm?.id === target.id}
                      draggable={reordering}
                      onDragStart={() => setDragTargetId(target.id)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (dragTargetId) moveTargetTo(selected, dragTargetId, target.id);
                        setDragTargetId(null);
                      }}
                      onClick={() =>
                        setTargetForm({
                          groupId: selected.id,
                          id: target.id,
                          name: target.name,
                          code: target.code ?? "",
                          parentTargetId: "",
                        })
                      }
                    >
                      <td>{target.name}</td>
                      {reordering && (
                        <td>
                          <OrderButtons
                            name={target.name}
                            index={index}
                            count={selected.targets.length}
                            disabled={busy}
                            onStep={(dir) => moveTarget(selected, target, dir)}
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
                            setTargetForm({
                              groupId: selected.id,
                              id: target.id,
                              name: target.name,
                              code: target.code ?? "",
                              parentTargetId: "",
                            });
                          }}
                        >
                          編集
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!targetForm && (
                <p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={() =>
                      setTargetForm({
                        groupId: selected.id,
                        id: null,
                        name: "",
                        code: "",
                        parentTargetId: "",
                      })
                    }
                  >
                    {selected.name}に対象を追加
                  </button>
                </p>
              )}
              {targetForm && (
                <div className="settings-form" aria-label="対象の編集">
                  <label>
                    対象の名前{" "}
                    <input
                      aria-label="対象の名前"
                      value={targetForm.name}
                      onChange={(e) => setTargetForm({ ...targetForm, name: e.target.value })}
                    />
                  </label>
                  <details>
                    <summary>詳しい設定</summary>
                    <div className="settings-detail-fields">
                      <label>
                        記号（コード）{" "}
                        <input
                          aria-label="対象のコード"
                          value={targetForm.code}
                          onChange={(e) => setTargetForm({ ...targetForm, code: e.target.value })}
                        />
                      </label>
                    </div>
                  </details>
                  <label>
                    上位の対象{" "}
                    <select
                      aria-label="上位の対象"
                      value={targetForm.parentTargetId}
                      onChange={(e) =>
                        setTargetForm({ ...targetForm, parentTargetId: e.target.value })
                      }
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
                  </label>
                  <div className="settings-row">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy}
                      onClick={() =>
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
                                : (group?.targets.reduce((max, t) => Math.max(max, t.sort), 0) ??
                                    0) + 1,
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
                        )
                      }
                    >
                      対象を保存
                    </button>
                    <button
                      className="btn"
                      type="button"
                      disabled={busy}
                      onClick={() => setTargetForm(null)}
                    >
                      やめる
                    </button>
                    {targetForm.id &&
                      deleteButton(`target:${targetForm.id}`, "削除", async () => {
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
                        setTargetForm(null);
                      })}
                  </div>
                </div>
              )}
            </>
          ) : (
            <p className="dim">まとまりがまだありません。</p>
          )}
        </div>
      </div>
    </div>
  );
}
