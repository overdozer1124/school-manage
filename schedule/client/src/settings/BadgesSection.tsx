import { useEffect, useState } from "react";
import { BadgeMark } from "../cellText";
import { ENTRY_TEXT_COLOR_OPTIONS } from "../detail/EntryStyleFields";
import type { BadgeDefinitionData } from "../types";
import { OrderButtons, ReorderToggle, newRowId, type SectionCtx } from "./shared";

/** The badges screen (Issue #251): the school's badge words —
 *  the short words an entry can wear before its title — as a
 *  table, with the editing in a panel on the right, in the
 *  shape of the locations screen. A word carries one colour
 *  from the fixed palette of Issue #250; the order here is the
 *  order the word is offered in. Deleting a word that entries
 *  still wear first says how many wear it: the delete takes
 *  the badge off every one of them (the Issue's 終わりの条件）. */
export function BadgesSection({ ctx }: { ctx: SectionCtx }) {
  const { defs, api, run, busy, deleteButton, setDefs } = ctx;
  const badges = [...(defs?.badges ?? [])].sort((a, b) => a.sort - b.sort);
  const [formOpen, setFormOpen] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [form, setForm] = useState<{
    id: string | null;
    label: string;
    color: string;
  } | null>(null);
  // How many entries wear the badge being edited, read when
  // the editor opens on one: the delete's confirmation carries
  // the count, so the reader decides knowing what comes off.
  const [usage, setUsage] = useState<{
    events: number;
    absences: number;
    dailyValues: number;
  } | null>(null);

  const openForm = (badge: BadgeDefinitionData | null) => {
    setForm({
      id: badge?.id ?? null,
      label: badge?.label ?? "",
      color: badge?.color ?? "red",
    });
    setUsage(null);
    setFormOpen(true);
  };

  const editing = badges.find((b) => b.id === form?.id) ?? null;

  useEffect(() => {
    if (!editing) return;
    let live = true;
    api
      .getBadgeUsage({ id: editing.id })
      .then((found) => {
        if (live) setUsage(found);
      })
      .catch(() => {
        if (live) setUsage(null);
      });
    return () => {
      live = false;
    };
  }, [editing?.id, api]);

  const upsertBadge = (row: BadgeDefinitionData, sort: number) =>
    api.upsertBadgeDefinition({ id: row.id, label: row.label, color: row.color, sort });

  const saveOrder = (reordered: BadgeDefinitionData[]) =>
    void run(
      async () => {
        const savedById = new Map<string, BadgeDefinitionData>();
        for (const [i, row] of reordered.entries()) {
          const sort = i + 1;
          if (row.sort === sort) continue;
          savedById.set(row.id, await upsertBadge(row, sort));
        }
        setDefs((current) =>
          current
            ? {
                ...current,
                badges: reordered.map((row, i) => savedById.get(row.id) ?? { ...row, sort: i + 1 }),
              }
            : current,
        );
      },
      undefined,
      "save",
      { reloadOnFailure: true },
    );

  const move = (fromId: string, toId: string) => {
    const fromIndex = badges.findIndex((b) => b.id === fromId);
    const toIndex = badges.findIndex((b) => b.id === toId);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
    const reordered = [...badges];
    const [moved] = reordered.splice(fromIndex, 1);
    if (!moved) return;
    reordered.splice(toIndex, 0, moved);
    saveOrder(reordered);
  };

  const step = (badge: BadgeDefinitionData, dir: -1 | 1) => {
    const index = badges.findIndex((b) => b.id === badge.id);
    const neighbour = badges[index + dir];
    if (neighbour) move(badge.id, neighbour.id);
  };

  const usageTotal = usage ? usage.events + usage.absences + usage.dailyValues : 0;
  const deleteNote =
    usage && usageTotal > 0
      ? `このバッジは、行事${usage.events}件・不在${usage.absences}件・日々の値${usage.dailyValues}件に付いています。削除すると、すべてからバッジが外れます。`
      : undefined;

  return (
    <div>
      <h2>バッジ</h2>
      <p className="dim">
        バッジは、予定のタイトルの前に付ける短い言葉です（例：確認、重要！）。編集者と管理者が、入力画面と詳細画面で予定に付けられます。色は言葉ごとに決めます。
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
                <th>言葉</th>
                <th>色</th>
                {reordering && <th>並び</th>}
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {badges.map((badge, index) => (
                <tr
                  key={badge.id}
                  aria-selected={formOpen && form?.id === badge.id}
                  draggable={reordering}
                  onDragStart={() => setDragId(badge.id)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragId) move(dragId, badge.id);
                    setDragId(null);
                  }}
                  onClick={() => openForm(badge)}
                >
                  <td>
                    <BadgeMark badge={badge} />
                  </td>
                  <td className="settings-nowrap">
                    {ENTRY_TEXT_COLOR_OPTIONS.find((o) => o.value === badge.color)?.label ??
                      badge.color}
                  </td>
                  {reordering && (
                    <td>
                      <OrderButtons
                        name={badge.label}
                        index={index}
                        count={badges.length}
                        disabled={busy}
                        onStep={(dir) => step(badge, dir)}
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
                        openForm(badge);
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
          <aside className="settings-editor" aria-label="バッジの編集">
            <h3>{editing ? `「${editing.label}」を直す` : "バッジを追加"}</h3>
            <label>
              言葉{" "}
              <input
                aria-label="バッジの言葉"
                value={form.label}
                maxLength={20}
                onChange={(e) => setForm({ ...form, label: e.target.value })}
              />
            </label>
            <label>
              色{" "}
              <select
                aria-label="バッジの色"
                value={form.color}
                onChange={(e) => setForm({ ...form, color: e.target.value })}
              >
                {ENTRY_TEXT_COLOR_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <p>
              <BadgeMark
                badge={{
                  id: form.id ?? "preview",
                  label: form.label || "言葉",
                  color: form.color,
                  sort: 0,
                }}
              />
            </p>
            <div className="settings-editor-foot">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || form.label.trim() === ""}
                onClick={() =>
                  void run(
                    async () => {
                      const saved = await api.upsertBadgeDefinition({
                        id: form.id ?? newRowId("badge"),
                        label: form.label.trim(),
                        color: form.color,
                        sort: editing
                          ? editing.sort
                          : badges.reduce((max, b) => Math.max(max, b.sort), 0) + 1,
                      });
                      setDefs((current) =>
                        current
                          ? {
                              ...current,
                              badges: [
                                ...(current.badges ?? []).filter((b) => b.id !== saved.id),
                                saved,
                              ].sort((a, b) => a.sort - b.sort),
                            }
                          : current,
                      );
                    },
                    () => setFormOpen(false),
                  )
                }
              >
                バッジを保存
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
                deleteButton(
                  `badge:${editing.id}`,
                  "削除",
                  async () => {
                    await api.deleteBadgeDefinition({ id: editing.id });
                    setDefs((current) =>
                      current
                        ? {
                            ...current,
                            badges: (current.badges ?? []).filter((b) => b.id !== editing.id),
                          }
                        : current,
                    );
                    setFormOpen(false);
                  },
                  deleteNote,
                )}
            </div>
          </aside>
        )}
      </div>
      {!formOpen && (
        <p>
          <button
            className="btn btn-primary"
            type="button"
            disabled={busy}
            onClick={() => openForm(null)}
          >
            バッジを追加
          </button>
        </p>
      )}
    </div>
  );
}
