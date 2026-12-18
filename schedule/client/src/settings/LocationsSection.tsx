import { useState } from "react";
import { NavIcon } from "../NavIcon";
import type { LocationData } from "../types";
import { OrderButtons, ReorderToggle, newRowId, type SectionCtx } from "./shared";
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

/** The locations screen (DESIGN schedule 4.5.1, rebuilt in
 *  Issue #168): this app's own places as a table, with the
 *  editing on a full-width screen of its own (Issue #249,
 *  point 8), in the items screen's shape. Order is by
 *  dragging or by the up / down buttons — no number to
 *  type — standing only in the list's reorder shape (Issue
 *  #239). Places are not school information: they belong to
 *  this app alone, so the screen carries no shared-masters
 *  note. */
export function LocationsSection({ ctx }: { ctx: SectionCtx }) {
  const { defs, api, run, busy, deleteButton, setDefs } = ctx;
  const locations = defs?.locations ?? [];
  const [formOpen, setFormOpen] = useState(false);
  const { listRef, leaveList, returnTo } = useListReturn(formOpen);
  const [reordering, setReordering] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [form, setForm] = useState<{
    id: string | null;
    name: string;
    kind: string;
    isActive: boolean;
  } | null>(null);
  const [openedSnapshot, setOpenedSnapshot] = useState("");

  const openForm = (location: LocationData | null) => {
    const values = {
      id: location?.id ?? null,
      name: location?.name ?? "",
      kind: location?.kind ?? "",
      isActive: location?.isActive !== false,
    };
    setForm(values);
    setOpenedSnapshot(JSON.stringify(values));
    if (!formOpen) leaveList(location ? `edit:${location.id}` : "add");
    setFormOpen(true);
  };

  const closeForm = () => setFormOpen(false);

  const editing = locations.find((l) => l.id === form?.id) ?? null;

  const dirty = form !== null && JSON.stringify(form) !== openedSnapshot;

  const upsertLocation = (row: LocationData, sort: number) =>
    api.upsertLocation({
      id: row.id,
      name: row.name,
      kind: row.kind ?? null,
      sort,
      isActive: row.isActive !== false,
    });

  const saveOrder = (reordered: LocationData[]) =>
    void run(
      async () => {
        const savedById = new Map<string, LocationData>();
        for (const [i, row] of reordered.entries()) {
          const sort = i + 1;
          if (row.sort === sort) continue;
          savedById.set(row.id, (await upsertLocation(row, sort)) as LocationData);
        }
        setDefs((current) =>
          current
            ? {
                ...current,
                locations: reordered.map(
                  (row, i) => savedById.get(row.id) ?? { ...row, sort: i + 1 },
                ),
              }
            : current,
        );
      },
      undefined,
      "save",
      { reloadOnFailure: true },
    );

  const move = (fromId: string, toId: string) => {
    const fromIndex = locations.findIndex((l) => l.id === fromId);
    const toIndex = locations.findIndex((l) => l.id === toId);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
    const reordered = [...locations];
    const [moved] = reordered.splice(fromIndex, 1);
    if (!moved) return;
    reordered.splice(toIndex, 0, moved);
    saveOrder(reordered);
  };

  const step = (location: LocationData, dir: -1 | 1) => {
    const index = locations.findIndex((l) => l.id === location.id);
    const neighbour = locations[index + dir];
    if (neighbour) move(location.id, neighbour.id);
  };

  // The editor (Issue #249, point 8): a screen of its own,
  // the full width, in place of the list.
  if (formOpen && form) {
    const reset = () => openForm(editing);
    return (
      <section className="settings-editor settings-editor-wide sx-editor" aria-label="場所の編集">
        <button type="button" className="btn btn-quiet sx-backlink" onClick={closeForm}>
          <NavIcon name="back" />
          一覧へ戻る
        </button>
        <ScreenHead
          eyebrow="設定 / 場所"
          title={editing ? `${editing.name}を直す` : "場所を追加"}
          lead="場所は、出張や行事の行き先として選べる候補です。"
        />
        <Panel title="基本">
          <div className="sx-panelbody">
            <Fields>
              <Field label="場所の名前" required>
                {({ id, describedBy }) => (
                  <input
                    id={id}
                    aria-describedby={describedBy}
                    aria-label="場所の名前"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                )}
              </Field>
              <Field label="種別">
                {({ id, describedBy }) => (
                  <input
                    id={id}
                    aria-describedby={describedBy}
                    aria-label="場所の種別"
                    value={form.kind}
                    onChange={(e) => setForm({ ...form, kind: e.target.value })}
                  />
                )}
              </Field>
            </Fields>
            <Switch
              label="使用中"
              checked={form.isActive}
              onChange={(next) => setForm({ ...form, isActive: next })}
              hint="切ると、この場所は行き先の候補に出なくなります。記録は残ります。"
            />
          </div>
        </Panel>
        {editing && (
          <Panel title="削除">
            <div className="sx-panelbody settings-danger-zone">
              <div>
                {deleteButton(`location:${editing.id}`, "削除", async () => {
                  await api.deleteLocation({ id: editing.id });
                  setDefs((current) =>
                    current
                      ? {
                          ...current,
                          locations: current.locations.filter((l) => l.id !== editing.id),
                        }
                      : current,
                  );
                  returnTo("add");
                  setFormOpen(false);
                })}
              </div>
            </div>
          </Panel>
        )}
        <SaveBar
          dirty={dirty || editing === null}
          busy={busy}
          onCancel={reset}
          onSave={() => {
            if (!form) return;
            void run(
              async () => {
                const saved: LocationData = await api.upsertLocation({
                  id: form.id ?? newRowId("loc"),
                  name: form.name,
                  kind: form.kind || null,
                  sort: editing
                    ? editing.sort
                    : locations.reduce((max, l) => Math.max(max, l.sort), 0) + 1,
                  isActive: form.isActive,
                });
                setDefs((current) =>
                  current
                    ? {
                        ...current,
                        locations: [
                          ...current.locations.filter((l) => l.id !== saved.id),
                          saved,
                        ].sort((a, b) => a.sort - b.sort),
                      }
                    : current,
                );
              },
              () => setFormOpen(false),
            );
          }}
          saveLabel="場所を保存"
        />
      </section>
    );
  }

  return (
    <div ref={listRef}>
      <ScreenHead
        eyebrow="設定 / 学校の基本"
        title="場所"
        lead="場所は、出張や行事の行き先として選べる候補です（例：体育館、市役所）。"
      />
      <Panel
        title="登録済みの場所"
        count={`${locations.length}件`}
        actions={
          <ReorderToggle
            active={reordering}
            onToggle={() => setReordering((r) => !r)}
            disabled={busy}
          />
        }
      >
        {locations.length === 0 ? (
          <div className="sx-panelbody">
            <EmptyState>まだ場所がありません。「場所を追加」から作ります。</EmptyState>
          </div>
        ) : (
          <div className="sx-tablewrap">
            <table className="settings-table sx-table">
              <thead>
                <tr>
                  <th scope="col">名前</th>
                  <th scope="col">種別</th>
                  <th scope="col">状態</th>
                  {reordering && <th scope="col">並び</th>}
                  <th scope="col" aria-label="操作" />
                </tr>
              </thead>
              <tbody>
                {locations.map((location, index) => (
                  <tr
                    key={location.id}
                    draggable={reordering}
                    onDragStart={() => setDragId(location.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragId) move(dragId, location.id);
                      setDragId(null);
                    }}
                    onClick={() => {
                      if (!reordering) openForm(location);
                    }}
                  >
                    <td className="sx-cell-name">{location.name}</td>
                    <td className="settings-nowrap" data-label="種別">
                      {location.kind ?? ""}
                    </td>
                    <td className="settings-nowrap" data-label="状態">
                      {location.isActive === false ? (
                        <Tag tone="off">停止中</Tag>
                      ) : (
                        <Tag tone="on">使用中</Tag>
                      )}
                    </td>
                    {reordering && (
                      <td className="settings-nowrap">
                        <OrderButtons
                          name={location.name}
                          index={index}
                          count={locations.length}
                          disabled={busy}
                          onStep={(dir) => step(location, dir)}
                        />
                      </td>
                    )}
                    <td className="sx-cell-actions">
                      <button
                        type="button"
                        className="btn btn-small"
                        data-focus-key={`edit:${location.id}`}
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          openForm(location);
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
          場所を追加
        </button>
      </div>
    </div>
  );
}
