import { useState } from "react";
import type { ItemDefinitionData, ItemOptionData } from "../types";
import {
  GRANULARITY_LABELS,
  ReorderToggle,
  VALUE_TYPE_LABELS,
  VisibilityButtons,
  autoKey,
  newRowId,
  type SectionCtx,
} from "./shared";

/** The items screen (Issue #166): the school's items as a
 *  table — name, how a value is written, who it is shown to,
 *  its target, the views that use it — with the editing in a
 *  panel on the right, so the list stays in view while a row is
 *  changed. The making-side details (the key, the options'
 *  codes, the unit a value is written in) fold away under
 *  詳しい設定； a key or code left blank there is made from
 *  the name when the item is saved (Issue #236). Order is by dragging a row or by the
 *  up / down buttons — no number to type — and those stand
 *  only in the list's reorder shape (Issue #239). Deleting stands at
 *  the panel's foot, behind the panel's own second step. */
export function ItemsSection({ ctx }: { ctx: SectionCtx }) {
  const { defs, api, run, busy, deleteButton, setDefs, views, reloadDefinitions } = ctx;
  const items = defs?.itemDefinitions ?? [];
  const groups = defs?.targetGroups ?? [];
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [valueType, setValueType] = useState("event_list");
  const [granularity, setGranularity] = useState("day");
  // A new item's reach starts closed (DESIGN 9: 既定は閉じる側
  // に倒す — staff only), never at family (PR #78 re-review).
  // Editing an existing item shows its own value.
  const [visibility, setVisibility] = useState("staff_only");
  const [axis, setAxis] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [options, setOptions] = useState<Omit<ItemOptionData, "sort">[]>([]);
  const [dragId, setDragId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  // The form's values as they stood when the panel was
  // opened, as one string: the save button takes the
  // primary colour only while the form carries a change
  // (Issue #239, point 4), in the view form's shape.
  const [openedSnapshot, setOpenedSnapshot] = useState("");

  const formSnapshot = (values: {
    name: string;
    key: string;
    valueType: string;
    granularity: string;
    visibility: string;
    axis: string;
    isActive: boolean;
    options: Omit<ItemOptionData, "sort">[];
  }): string => JSON.stringify(values);

  const openForm = (itemDef: ItemDefinitionData | null) => {
    const values = {
      name: itemDef?.name ?? "",
      key: itemDef?.key ?? "",
      valueType: itemDef?.valueType ?? "event_list",
      granularity: itemDef?.granularity ?? "day",
      visibility: itemDef?.defaultVisibility ?? "staff_only",
      axis: itemDef?.targetPlatformAxis
        ? `platform:${itemDef.targetPlatformAxis}`
        : itemDef?.targetGroupId
          ? `group:${itemDef.targetGroupId}`
          : "",
      isActive: itemDef?.isActive !== false,
      options: (itemDef?.options ?? []).map((o) => ({
        id: o.id,
        code: o.code,
        label: o.label,
        meaning: o.meaning ?? null,
      })),
    };
    setEditingId(itemDef?.id ?? null);
    setName(values.name);
    setKey(values.key);
    setValueType(values.valueType);
    setGranularity(values.granularity);
    setVisibility(values.visibility);
    setAxis(values.axis);
    setIsActive(values.isActive);
    setOptions(values.options);
    setOpenedSnapshot(formSnapshot(values));
    setFormOpen(true);
  };

  const dirty =
    formOpen &&
    formSnapshot({ name, key, valueType, granularity, visibility, axis, isActive, options }) !==
      openedSnapshot;

  const targetLabel = (itemDef: ItemDefinitionData): string => {
    if (itemDef.targetPlatformAxis === "grade") return "学年";
    if (itemDef.targetPlatformAxis === "class") return "クラス";
    if (itemDef.targetPlatformAxis === "special_needs_class") return "特別支援学級";
    if (itemDef.targetGroupId) {
      return groups.find((g) => g.id === itemDef.targetGroupId)?.name ?? "対象のまとまり";
    }
    return "なし（全体）";
  };

  const usedByLabel = (itemDef: ItemDefinitionData): string => {
    const names = views
      .filter(
        (v) =>
          !v.isArchived &&
          v.columns.some((c) => c.sourceKind === "daily_item" && c.itemDefinitionId === itemDef.id),
      )
      .map((v) => v.name);
    return names.length > 0 ? names.join("、") : "—";
  };

  const upsertRow = async (itemDef: ItemDefinitionData, sort: number) => {
    const saved = await api.upsertItemDefinition({
      id: itemDef.id,
      key: itemDef.key,
      name: itemDef.name,
      valueType: itemDef.valueType,
      targetGroupId: itemDef.targetGroupId,
      targetPlatformAxis: itemDef.targetPlatformAxis,
      granularity: itemDef.granularity,
      defaultVisibility: itemDef.defaultVisibility,
      isActive: itemDef.isActive !== false,
      sort,
      options: itemDef.options.map((o, i) => ({
        id: o.id,
        code: o.code,
        label: o.label,
        meaning: o.meaning ?? null,
        sort: i + 1,
      })),
    });
    return saved;
  };

  /** Move a row to another row's place — one step for the
   *  buttons, across the rows between for a drag: the moved
   *  row takes the place and the rows in between shift along,
   *  instead of two rows trading places. The new order is
   *  renumbered from 1 and every row whose number changed is
   *  saved, in the subdivisions' shape (Issue #108): rows that
   *  share a stored number today — the production school has
   *  職員動静 and 部活動 both at 7 — still move, and a save
   *  that fails part-way reads the definitions back, so the
   *  screen shows what is stored and the next move works on
   *  the stored rows instead of failing the same way (PR #171
   *  review). */
  const move = (fromId: string, toId: string) => {
    const fromIndex = items.findIndex((i) => i.id === fromId);
    const toIndex = items.findIndex((i) => i.id === toId);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
    const reordered = [...items];
    const [moved] = reordered.splice(fromIndex, 1);
    if (!moved) return;
    reordered.splice(toIndex, 0, moved);
    void run(
      async () => {
        const savedById = new Map<string, ItemDefinitionData>();
        try {
          for (const [i, row] of reordered.entries()) {
            const sort = i + 1;
            if (row.sort === sort) continue;
            savedById.set(row.id, await upsertRow(row, sort));
          }
        } catch (cause) {
          // Read the definitions back so the screen returns
          // to the saved state. A re-read that itself fails
          // must not hide the original error, so its failure
          // is dropped here and the save's error is the one
          // the page's error line shows.
          await reloadDefinitions().catch(() => undefined);
          throw cause;
        }
        setDefs((current) =>
          current
            ? {
                ...current,
                itemDefinitions: reordered.map(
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
  };

  const step = (itemDef: ItemDefinitionData, dir: -1 | 1) => {
    const index = items.findIndex((i) => i.id === itemDef.id);
    const neighbour = items[index + dir];
    if (neighbour) move(itemDef.id, neighbour.id);
  };

  const save = () => {
    const editing = items.find((i) => i.id === editingId);
    // A new item's key is no longer typed as a matter of
    // course (Issue #236 論点1): 詳しい設定 may name one,
    // and a blank there is made from the item's name. The
    // same holds for an option's code, which lives in
    // 詳しい設定 too. An existing item's key is settled and
    // uneditable, so only the making of an item is filled in.
    return run(
      async () => {
        const usedOptionCodes: string[] = [];
        const saved = await api.upsertItemDefinition({
          id: editingId ?? newRowId("item"),
          key: editing
            ? editing.key
            : key.trim() ||
              autoKey(
                name,
                items.map((i) => i.key),
                "item",
              ),
          name,
          valueType,
          targetGroupId: axis.startsWith("group:") ? axis.slice("group:".length) : null,
          targetPlatformAxis: axis.startsWith("platform:") ? axis.slice("platform:".length) : null,
          granularity,
          defaultVisibility: visibility,
          isActive,
          // A new item stands after the largest stored number:
          // the count of rows can already be taken by a stored
          // number when the numbers have gaps or a tie (PR
          // #171 review).
          sort: editing ? editing.sort : items.reduce((max, i) => Math.max(max, i.sort), 0) + 1,
          options: options.map((o, i) => {
            const code =
              o.code.trim() || autoKey(o.label || o.meaning || "", usedOptionCodes, "opt");
            usedOptionCodes.push(code);
            return {
              id: o.id || newRowId("opt"),
              code,
              label: o.label,
              meaning: o.meaning || null,
              sort: i + 1,
            };
          }),
        });
        setDefs((current) =>
          current
            ? {
                ...current,
                itemDefinitions: [
                  ...current.itemDefinitions.filter((i) => i.id !== saved.id),
                  saved,
                ].sort((a, b) => a.sort - b.sort),
              }
            : current,
        );
      },
      () => setFormOpen(false),
    );
  };

  const editingItem = items.find((i) => i.id === editingId) ?? null;

  return (
    <div>
      <h2>項目</h2>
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
                <th>書き方</th>
                <th>見せる相手</th>
                <th>対象</th>
                <th>使っている表</th>
                {reordering && <th>並び</th>}
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {items.map((itemDef, index) => (
                <tr
                  key={itemDef.id}
                  aria-selected={formOpen && editingId === itemDef.id}
                  draggable={reordering}
                  onDragStart={() => setDragId(itemDef.id)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragId) move(dragId, itemDef.id);
                    setDragId(null);
                  }}
                  onClick={() => openForm(itemDef)}
                >
                  <td>
                    {itemDef.name}
                    {itemDef.isActive === false && <span className="dim">（停止中）</span>}
                  </td>
                  <td className="settings-nowrap">
                    {VALUE_TYPE_LABELS[itemDef.valueType] ?? itemDef.valueType}
                  </td>
                  <td className="settings-nowrap">
                    {itemDef.defaultVisibility === "staff_only"
                      ? "職員だけ"
                      : itemDef.defaultVisibility === "family"
                        ? "保護者・生徒まで"
                        : itemDef.defaultVisibility === "public"
                          ? "公開"
                          : itemDef.defaultVisibility}
                  </td>
                  <td className="settings-nowrap">{targetLabel(itemDef)}</td>
                  <td>{usedByLabel(itemDef)}</td>
                  {reordering && (
                    <td>
                      <button
                        type="button"
                        className="btn btn-small"
                        aria-label={`${itemDef.name}を上へ`}
                        disabled={busy || index === 0}
                        onClick={(e) => {
                          e.stopPropagation();
                          step(itemDef, -1);
                        }}
                      >
                        上へ
                      </button>{" "}
                      <button
                        type="button"
                        className="btn btn-small"
                        aria-label={`${itemDef.name}を下へ`}
                        disabled={busy || index === items.length - 1}
                        onClick={(e) => {
                          e.stopPropagation();
                          step(itemDef, 1);
                        }}
                      >
                        下へ
                      </button>
                    </td>
                  )}
                  <td>
                    <button
                      type="button"
                      className="btn btn-small"
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        openForm(itemDef);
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
        {formOpen && (
          <aside className="settings-editor" aria-label="項目の編集">
            <h3>{editingItem ? `${editingItem.name}を直す` : "項目を追加"}</h3>
            <label>
              名前{" "}
              <input
                aria-label="項目の名前"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              書き方{" "}
              <select
                aria-label="書き方"
                value={valueType}
                onChange={(e) => setValueType(e.target.value)}
              >
                {Object.entries(VALUE_TYPE_LABELS).map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <div>
              <span className="detail-label">見せる相手</span>
              <VisibilityButtons value={visibility} onChange={setVisibility} disabled={busy} />
            </div>
            <label>
              対象{" "}
              <select aria-label="対象" value={axis} onChange={(e) => setAxis(e.target.value)}>
                <option value="">なし（全体）</option>
                <option value="platform:grade">学年</option>
                <option value="platform:class">クラス</option>
                <option value="platform:special_needs_class">特別支援学級</option>
                {groups.map((group) => (
                  <option key={group.id} value={`group:${group.id}`}>
                    {group.name}
                  </option>
                ))}
              </select>
            </label>
            <p className="dim">
              <span className="shared-badge">共有</span>{" "}
              学年・クラス・特別支援学級は学校の情報です。それ以外は、このアプリの対象のまとまりです。
            </p>
            <label>
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
              />{" "}
              使用中
            </label>
            {(valueType === "symbol" || valueType === "code") && (
              <fieldset className="settings-checks">
                <legend>選べる値</legend>
                {options.map((option, i) => (
                  <div key={option.id || i} className="settings-row">
                    <input
                      aria-label="選べる値の表示"
                      placeholder="表示（○ など）"
                      value={option.label}
                      onChange={(e) =>
                        setOptions((list) =>
                          list.map((o, j) => (j === i ? { ...o, label: e.target.value } : o)),
                        )
                      }
                    />
                    <input
                      aria-label="選べる値の意味"
                      placeholder="意味（出席 など）"
                      value={option.meaning ?? ""}
                      onChange={(e) =>
                        setOptions((list) =>
                          list.map((o, j) => (j === i ? { ...o, meaning: e.target.value } : o)),
                        )
                      }
                    />
                    <button
                      type="button"
                      className="btn btn-small btn-quiet"
                      onClick={() => setOptions((list) => list.filter((_, j) => j !== i))}
                    >
                      外す
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="btn btn-small"
                  onClick={() =>
                    setOptions((list) => [...list, { id: "", code: "", label: "", meaning: null }])
                  }
                >
                  選べる値を追加
                </button>
              </fieldset>
            )}
            {/* The key and the options' codes live in the
                詳しい設定 (Issue #236 論点1): the fold starts
                closed for a new item too, because a blank key
                or code is made from the name when the item is
                saved. An existing item's key is settled and
                uneditable. */}
            <details>
              <summary>詳しい設定</summary>
              <div className="settings-detail-fields">
                <label>
                  キー（英数字）{" "}
                  <input
                    aria-label="項目のキー"
                    value={key}
                    disabled={editingItem !== null}
                    onChange={(e) => setKey(e.target.value)}
                  />
                </label>
                {editingItem !== null ? (
                  <p className="dim">キーは作るときだけ決められます。あとからは変えません。</p>
                ) : (
                  <p className="dim">空欄なら、名前から自動で付けます。</p>
                )}
                {options.length > 0 && (
                  <fieldset className="settings-checks">
                    <legend>選べる値の記号（コード）</legend>
                    {options.map((option, i) => (
                      <label key={option.id || i}>
                        {option.label || option.meaning || `${i + 1}番目の値`}{" "}
                        <input
                          aria-label={`選べる値${i + 1}のコード`}
                          value={option.code}
                          onChange={(e) =>
                            setOptions((list) =>
                              list.map((o, j) => (j === i ? { ...o, code: e.target.value } : o)),
                            )
                          }
                        />
                      </label>
                    ))}
                    <p className="dim">空欄なら、表示から自動で付けます。</p>
                  </fieldset>
                )}
                <label>
                  書く単位{" "}
                  <select
                    aria-label="書く単位"
                    value={granularity}
                    onChange={(e) => setGranularity(e.target.value)}
                  >
                    {Object.entries(GRANULARITY_LABELS).map(([code, label]) => (
                      <option key={code} value={code}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </details>
            <div className="settings-editor-foot">
              <button
                type="button"
                className={dirty ? "btn btn-primary" : "btn"}
                disabled={busy}
                onClick={() => void save()}
              >
                項目を保存
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => setFormOpen(false)}
              >
                やめる
              </button>
              {editingItem &&
                deleteButton(
                  `item:${editingItem.id}`,
                  "削除",
                  async () => {
                    await api.deleteItemDefinition({ id: editingItem.id });
                    setDefs((current) =>
                      current
                        ? {
                            ...current,
                            itemDefinitions: current.itemDefinitions.filter(
                              (i) => i.id !== editingItem.id,
                            ),
                          }
                        : current,
                    );
                    setFormOpen(false);
                  },
                  "削除すると、この項目の日次値・行事の追加項目・選べる値が全年度分すべて消えます。使うのをやめるだけなら、削除ではなく、上の「使用中」のチェックを外して停止してください。",
                )}
            </div>
          </aside>
        )}
      </div>
      {!formOpen && (
        <p>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => openForm(null)}
          >
            項目を追加
          </button>
        </p>
      )}
    </div>
  );
}
