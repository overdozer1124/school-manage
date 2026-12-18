import { useEffect, useState } from "react";
import { BadgeMark } from "../cellText";
import { ENTRY_TEXT_COLOR_OPTIONS } from "../detail/EntryStyleFields";
import { NavIcon } from "../NavIcon";
import type { BadgeDefinitionData } from "../types";
import { OrderButtons, ReorderToggle, newRowId, type SectionCtx } from "./shared";
import { EmptyState, Field, Fields, Panel, SaveBar, ScreenHead, useListReturn } from "./ui";

/** The badges screen (Issue #251): the school's badge words —
 *  the short words an entry can wear before its title — as a
 *  table, with the editing on a full-width screen of its own
 *  (Issue #249, point 8), in the items screen's shape. A word
 *  carries one colour from the fixed palette of Issue #250;
 *  the order here is the order the word is offered in.
 *  Deleting a word that entries still wear first says how
 *  many wear it: the delete takes the badge off every one of
 *  them (the Issue's 終わりの条件）. */
export function BadgesSection({ ctx }: { ctx: SectionCtx }) {
  const { defs, api, run, busy, deleteButton, setDefs } = ctx;
  const badges = [...(defs?.badges ?? [])].sort((a, b) => a.sort - b.sort);
  const [formOpen, setFormOpen] = useState(false);
  const { listRef, leaveList, returnTo } = useListReturn(formOpen);
  const [reordering, setReordering] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [form, setForm] = useState<{
    id: string | null;
    label: string;
    color: string;
  } | null>(null);
  const [openedSnapshot, setOpenedSnapshot] = useState("");
  // How many entries wear the badge being edited, read when
  // the editor opens on one: the delete's confirmation carries
  // the count, so the reader decides knowing what comes off.
  const [usage, setUsage] = useState<{
    events: number;
    absences: number;
    dailyValues: number;
  } | null>(null);
  // Which opening of the editor this is: the delete button's
  // key carries it, so an armed 本当に削除 never survives
  // into a later opening — coming back to the same badge
  // starts the two steps over, with the count read afresh.
  const [openSeq, setOpenSeq] = useState(0);

  const openForm = (badge: BadgeDefinitionData | null) => {
    const values = {
      id: badge?.id ?? null,
      label: badge?.label ?? "",
      color: badge?.color ?? "red",
    };
    // The count is cleared only when the form turns to a
    // different badge: 変更をやめる reopens the same badge,
    // and its count — already read — stands.
    if (form?.id !== values.id) setUsage(null);
    setForm(values);
    setOpenedSnapshot(JSON.stringify({ label: values.label, color: values.color }));
    if (!formOpen) {
      leaveList(badge ? `edit:${badge.id}` : "add");
      setOpenSeq((n) => n + 1);
    }
    setFormOpen(true);
  };

  const closeForm = () => setFormOpen(false);

  const editing = badges.find((b) => b.id === form?.id) ?? null;

  const dirty =
    form !== null && JSON.stringify({ label: form.label, color: form.color }) !== openedSnapshot;

  // The count is read on every opening of the editor, not
  // only when the badge changes: going back to the list and
  // opening the same badge again reads it afresh, so the
  // delete's note never goes missing on a reopening.
  useEffect(() => {
    if (!formOpen || !editing) return;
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
  }, [formOpen, editing?.id, api]);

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

  // The editor (Issue #249, point 8): a screen of its own,
  // the full width, in place of the list.
  if (formOpen && form) {
    const reset = () => openForm(editing);
    return (
      <section className="settings-editor settings-editor-wide sx-editor" aria-label="バッジの編集">
        <button type="button" className="btn btn-quiet sx-backlink" onClick={closeForm}>
          <NavIcon name="back" />
          一覧へ戻る
        </button>
        <ScreenHead
          eyebrow="設定 / バッジ"
          title={editing ? `「${editing.label}」を直す` : "バッジを追加"}
          lead="バッジは、予定のタイトルの前に付ける短い言葉です。色は言葉ごとに決めます。"
        />
        <Panel title="基本">
          <div className="sx-panelbody">
            <Fields>
              <Field label="言葉" required>
                {({ id, describedBy }) => (
                  <input
                    id={id}
                    aria-describedby={describedBy}
                    aria-label="バッジの言葉"
                    value={form.label}
                    maxLength={20}
                    onChange={(e) => setForm({ ...form, label: e.target.value })}
                  />
                )}
              </Field>
              <Field label="色">
                {({ id, describedBy }) => (
                  <select
                    id={id}
                    aria-describedby={describedBy}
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
                )}
              </Field>
            </Fields>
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
          </div>
        </Panel>
        {editing && (
          <Panel title="削除">
            <div className="sx-panelbody settings-danger-zone">
              <div>
                {deleteButton(
                  `badge:${editing.id}:${openSeq}`,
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
                    returnTo("add");
                    setFormOpen(false);
                  },
                  deleteNote,
                )}
              </div>
            </div>
          </Panel>
        )}
        <SaveBar
          dirty={(dirty || editing === null) && form.label.trim() !== ""}
          busy={busy}
          onCancel={reset}
          onSave={() => {
            if (!form) return;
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
            );
          }}
          saveLabel="バッジを保存"
        />
      </section>
    );
  }

  return (
    <div ref={listRef}>
      <ScreenHead
        eyebrow="設定 / 学校の基本"
        title="バッジ"
        lead="バッジは、予定のタイトルの前に付ける短い言葉です（例：確認、重要！）。編集者と管理者が、入力画面と詳細画面で予定に付けられます。色は言葉ごとに決めます。"
      />
      <Panel
        title="登録済みのバッジ"
        count={`${badges.length}件`}
        actions={
          <ReorderToggle
            active={reordering}
            onToggle={() => setReordering((r) => !r)}
            disabled={busy}
          />
        }
      >
        {badges.length === 0 ? (
          <div className="sx-panelbody">
            <EmptyState>まだバッジがありません。「バッジを追加」から作ります。</EmptyState>
          </div>
        ) : (
          <div className="sx-tablewrap">
            <table className="settings-table sx-table">
              <thead>
                <tr>
                  <th scope="col">言葉</th>
                  <th scope="col">色</th>
                  {reordering && <th scope="col">並び</th>}
                  <th scope="col" aria-label="操作" />
                </tr>
              </thead>
              <tbody>
                {badges.map((badge, index) => (
                  <tr
                    key={badge.id}
                    draggable={reordering}
                    onDragStart={() => setDragId(badge.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragId) move(dragId, badge.id);
                      setDragId(null);
                    }}
                    onClick={() => {
                      if (!reordering) openForm(badge);
                    }}
                  >
                    <td className="sx-cell-name">
                      <BadgeMark badge={badge} />
                    </td>
                    <td className="settings-nowrap" data-label="色">
                      {ENTRY_TEXT_COLOR_OPTIONS.find((o) => o.value === badge.color)?.label ??
                        badge.color}
                    </td>
                    {reordering && (
                      <td className="settings-nowrap">
                        <OrderButtons
                          name={badge.label}
                          index={index}
                          count={badges.length}
                          disabled={busy}
                          onStep={(dir) => step(badge, dir)}
                        />
                      </td>
                    )}
                    <td className="sx-cell-actions">
                      <button
                        type="button"
                        className="btn btn-small"
                        data-focus-key={`edit:${badge.id}`}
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
          バッジを追加
        </button>
      </div>
    </div>
  );
}
