import { useState } from "react";
import type { LocationData } from "../types";
import { OrderButtons, ReorderToggle, newRowId, type SectionCtx } from "./shared";

/** The locations screen (DESIGN schedule 4.5.1, rebuilt in
 *  Issue #168): this app's own places as a table, with the
 *  editing in a panel on the right. Order is by dragging or
 *  by the up / down buttons — no number to type — standing
 *  only in the list's reorder shape (Issue #239). Places are
 *  not school information: they belong to this app alone, so
 *  the screen carries no shared-masters note. */
export function LocationsSection({ ctx }: { ctx: SectionCtx }) {
  const { defs, api, run, busy, deleteButton, setDefs } = ctx;
  const locations = defs?.locations ?? [];
  const [formOpen, setFormOpen] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [form, setForm] = useState<{
    id: string | null;
    name: string;
    kind: string;
    isActive: boolean;
  } | null>(null);

  const openForm = (location: LocationData | null) => {
    setForm({
      id: location?.id ?? null,
      name: location?.name ?? "",
      kind: location?.kind ?? "",
      isActive: location?.isActive !== false,
    });
    setFormOpen(true);
  };

  const editing = locations.find((l) => l.id === form?.id) ?? null;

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

  return (
    <div>
      <h2>場所</h2>
      <p className="dim">場所は、出張や行事の行き先として選べる候補です（例：体育館、市役所）。</p>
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
                <th>種別</th>
                <th>状態</th>
                {reordering && <th>並び</th>}
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {locations.map((location, index) => (
                <tr
                  key={location.id}
                  aria-selected={formOpen && form?.id === location.id}
                  draggable={reordering}
                  onDragStart={() => setDragId(location.id)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragId) move(dragId, location.id);
                    setDragId(null);
                  }}
                  onClick={() => openForm(location)}
                >
                  <td>{location.name}</td>
                  <td className="settings-nowrap">{location.kind ?? ""}</td>
                  <td className="settings-nowrap">
                    {location.isActive === false ? "停止中" : "使用中"}
                  </td>
                  {reordering && (
                    <td>
                      <OrderButtons
                        name={location.name}
                        index={index}
                        count={locations.length}
                        disabled={busy}
                        onStep={(dir) => step(location, dir)}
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
        {formOpen && form && (
          <aside className="settings-editor" aria-label="場所の編集">
            <h3>{editing ? `${editing.name}を直す` : "場所を追加"}</h3>
            <label>
              場所の名前{" "}
              <input
                aria-label="場所の名前"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>
            <label>
              種別{" "}
              <input
                aria-label="場所の種別"
                value={form.kind}
                onChange={(e) => setForm({ ...form, kind: e.target.value })}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
              />{" "}
              使用中
            </label>
            <div className="settings-editor-foot">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() =>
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
                  )
                }
              >
                場所を保存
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
                deleteButton(`location:${editing.id}`, "削除", async () => {
                  await api.deleteLocation({ id: editing.id });
                  setDefs((current) =>
                    current
                      ? {
                          ...current,
                          locations: current.locations.filter((l) => l.id !== editing.id),
                        }
                      : current,
                  );
                  setFormOpen(false);
                })}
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
            場所を追加
          </button>
        </p>
      )}
    </div>
  );
}
