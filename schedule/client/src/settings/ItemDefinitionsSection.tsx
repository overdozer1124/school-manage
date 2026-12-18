import { useEffect, useRef, useState } from "react";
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
import { NavIcon } from "../NavIcon";
import { EmptyState, Field, Fields, Panel, SaveBar, ScreenHead, Switch, Tag } from "./ui";

/** The items screen (Issue #166): the school's items as a
 *  table — name, how a value is written, who it is shown to,
 *  its target, the views that use it, its state. Issue #249
 *  rebuilds it in the mockups' shape: the list in one panel,
 *  and the editing on a full-width screen of its own (point 8)
 *  with the save bar at its foot; back on the list, the
 *  keyboard returns to the button that opened the editor. The making-side details (the key, the options'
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
  const [inputHint, setInputHint] = useState("");
  const [options, setOptions] = useState<Omit<ItemOptionData, "sort">[]>([]);
  const [dragId, setDragId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  // The form's values as they stood when the panel was
  // opened, as one string: the save button takes the
  // primary colour only while the form carries a change
  // (Issue #239, point 4), in the view form's shape.
  const [openedSnapshot, setOpenedSnapshot] = useState("");
  const returnFocusKey = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const formSnapshot = (values: {
    name: string;
    key: string;
    valueType: string;
    granularity: string;
    visibility: string;
    axis: string;
    isActive: boolean;
    inputHint: string;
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
      inputHint: itemDef?.inputHint ?? "",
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
    setInputHint(values.inputHint);
    setOptions(values.options);
    setOpenedSnapshot(formSnapshot(values));
    returnFocusKey.current = itemDef ? `edit:${itemDef.id}` : "add";
    setFormOpen(true);
  };

  /** Back to the list (Issue #249, point 8): the list stands
   *  where it stood, and the keyboard lands on the button that
   *  opened the editor — the row's 編集, or 項目を追加. */
  const closeForm = () => setFormOpen(false);
  useEffect(() => {
    if (formOpen || !returnFocusKey.current) return;
    const target = listRef.current?.querySelector<HTMLElement>(
      `[data-focus-key="${CSS.escape(returnFocusKey.current)}"]`,
    );
    returnFocusKey.current = null;
    target?.focus();
  }, [formOpen]);

  const dirty =
    formOpen &&
    formSnapshot({
      name,
      key,
      valueType,
      granularity,
      visibility,
      axis,
      isActive,
      inputHint,
      options,
    }) !== openedSnapshot;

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
    return run(async () => {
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
        inputHint: inputHint.trim() === "" ? null : inputHint.trim(),
        // A new item stands after the largest stored number:
        // the count of rows can already be taken by a stored
        // number when the numbers have gaps or a tie (PR
        // #171 review).
        sort: editing ? editing.sort : items.reduce((max, i) => Math.max(max, i.sort), 0) + 1,
        options: options.map((o, i) => {
          const code = o.code.trim() || autoKey(o.label || o.meaning || "", usedOptionCodes, "opt");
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
    }, closeForm);
  };

  const editingItem = items.find((i) => i.id === editingId) ?? null;

  const visibilityLabel = (code: string): string =>
    code === "staff_only"
      ? "職員だけ"
      : code === "family"
        ? "保護者・生徒まで"
        : code === "public"
          ? "公開"
          : code;

  // The editor (Issue #249, point 8): a screen of its own, the
  // full width, in place of the list — the mockup's 項目の編集.
  if (formOpen) {
    const reset = () => {
      const original = items.find((i) => i.id === editingId) ?? null;
      openForm(original);
    };
    return (
      <section className="settings-editor settings-editor-wide sx-editor" aria-label="項目の編集">
        <button type="button" className="btn btn-quiet sx-backlink" onClick={closeForm}>
          <NavIcon name="back" />
          一覧へ戻る
        </button>
        <ScreenHead
          eyebrow="設定 / 項目"
          title={editingItem ? `${editingItem.name}を直す` : "項目を追加"}
          lead="項目の名前、書き方、見せる相手を決めます。"
        />
        <Panel title="基本">
          <div className="sx-panelbody">
            <Fields>
              <Field label="名前" required hint="表の列の見出しに使う名前です。">
                {({ id, describedBy }) => (
                  <input
                    id={id}
                    aria-describedby={describedBy}
                    aria-label="項目の名前"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                )}
              </Field>
              <Field label="書き方">
                {({ id, describedBy }) => (
                  <select
                    id={id}
                    aria-describedby={describedBy}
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
                )}
              </Field>
              <Field
                label="対象"
                hint={
                  <>
                    <span className="shared-badge">共有</span>{" "}
                    学年・クラス・特別支援学級は学校の情報です。それ以外は、このアプリの対象のまとまりです。
                  </>
                }
              >
                {({ id, describedBy }) => (
                  <select
                    id={id}
                    aria-describedby={describedBy}
                    aria-label="対象"
                    value={axis}
                    onChange={(e) => setAxis(e.target.value)}
                  >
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
                )}
              </Field>
            </Fields>
            <div className="sx-field sx-field-wide">
              <span className="sx-field-label" id="item-visibility-label">
                見せる相手
              </span>
              <VisibilityButtons value={visibility} onChange={setVisibility} disabled={busy} />
              <p className="sx-hint">選んでいない相手の表には出しません。</p>
            </div>
            <Switch
              label="使用中"
              checked={isActive}
              onChange={setIsActive}
              hint="切ると、この項目は表にも入力にも出なくなります。記録は残ります。"
            />
          </div>
        </Panel>
        {(valueType === "symbol" || valueType === "code") && (
          <Panel title="選べる値" count={`${options.length}件`}>
            <div className="sx-panelbody">
              {options.length === 0 && <EmptyState>まだ選べる値がありません。</EmptyState>}
              {options.map((option, i) => (
                <div key={option.id || i} className="sx-option-row">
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
                    className="btn btn-small"
                    onClick={() => setOptions((list) => list.filter((_, j) => j !== i))}
                  >
                    外す
                  </button>
                </div>
              ))}
              <div>
                <button
                  type="button"
                  className="btn btn-small"
                  onClick={() =>
                    setOptions((list) => [...list, { id: "", code: "", label: "", meaning: null }])
                  }
                >
                  選べる値を追加
                </button>
              </div>
            </div>
          </Panel>
        )}
        {/* 詳しい設定: the 入力時の補足 (Issue #249, point 6),
            and the key and the options' codes (Issue #236
            論点1). The fold starts closed for a new item too,
            because a blank key or code is made from the name
            when the item is saved. An existing item's key is
            settled and uneditable. */}
        <details className="sx-panel sx-details">
          <summary>詳しい設定</summary>
          <div className="sx-panelbody">
            <Field
              label="入力時の補足"
              hint="この項目を入力するときに、入力欄のそばに出す説明です。空欄なら出しません。"
            >
              {({ id, describedBy }) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  maxLength={200}
                  placeholder="例：開始時刻を入れてください"
                  value={inputHint}
                  onChange={(e) => setInputHint(e.target.value)}
                />
              )}
            </Field>
            <Fields>
              <Field
                label="キー（英数字）"
                hint={
                  editingItem !== null
                    ? "キーは作るときだけ決められます。あとからは変えません。"
                    : "空欄なら、名前から自動で付けます。"
                }
              >
                {({ id, describedBy }) => (
                  <input
                    id={id}
                    aria-describedby={describedBy}
                    aria-label="項目のキー"
                    value={key}
                    disabled={editingItem !== null}
                    onChange={(e) => setKey(e.target.value)}
                  />
                )}
              </Field>
              <Field label="書く単位">
                {({ id, describedBy }) => (
                  <select
                    id={id}
                    aria-describedby={describedBy}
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
                )}
              </Field>
            </Fields>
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
                <p className="sx-hint">空欄なら、表示から自動で付けます。</p>
              </fieldset>
            )}
          </div>
        </details>
        {editingItem && (
          <Panel title="削除">
            <div className="sx-panelbody settings-danger-zone">
              <p className="sx-hint">
                使うのをやめるだけなら、削除ではなく、上の「使用中」を切って停止してください。
              </p>
              <div>
                {deleteButton(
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
                    returnFocusKey.current = "add";
                    setFormOpen(false);
                  },
                  "削除すると、この項目の日次値・行事の追加項目・選べる値が全年度分すべて消えます。使うのをやめるだけなら、削除ではなく、上の「使用中」を切って停止してください。",
                )}
              </div>
            </div>
          </Panel>
        )}
        <SaveBar
          dirty={dirty || editingItem === null}
          busy={busy}
          onCancel={reset}
          onSave={() => void save()}
          saveLabel="項目を保存"
        />
      </section>
    );
  }

  return (
    <div ref={listRef}>
      <ScreenHead
        eyebrow="設定 / 表と印刷"
        title="項目"
        lead="行事予定の表で使う項目の名前、書き方、見せる相手を決めます。"
      />
      <Panel
        title="登録済みの項目"
        count={`${items.length}件${reordering ? "・上へ／下へで順番を変えられます" : ""}`}
        actions={
          <ReorderToggle
            active={reordering}
            onToggle={() => setReordering((r) => !r)}
            disabled={busy}
          />
        }
      >
        {items.length === 0 ? (
          <div className="sx-panelbody">
            <EmptyState>まだ項目がありません。「項目を追加」から作ります。</EmptyState>
          </div>
        ) : (
          <div className="sx-tablewrap">
            <table className="settings-table sx-table">
              <thead>
                <tr>
                  <th scope="col">名前</th>
                  <th scope="col">書き方</th>
                  <th scope="col">見せる相手</th>
                  <th scope="col">対象</th>
                  <th scope="col">使っている表</th>
                  <th scope="col">状態</th>
                  {reordering && <th scope="col">並び</th>}
                  <th scope="col" aria-label="操作" />
                </tr>
              </thead>
              <tbody>
                {items.map((itemDef, index) => (
                  <tr
                    key={itemDef.id}
                    draggable={reordering}
                    onDragStart={() => setDragId(itemDef.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragId) move(dragId, itemDef.id);
                      setDragId(null);
                    }}
                    onClick={() => {
                      if (!reordering) openForm(itemDef);
                    }}
                  >
                    <td className="sx-cell-name">{itemDef.name}</td>
                    <td className="settings-nowrap" data-label="書き方">
                      {VALUE_TYPE_LABELS[itemDef.valueType] ?? itemDef.valueType}
                    </td>
                    <td className="settings-nowrap" data-label="見せる相手">
                      {visibilityLabel(itemDef.defaultVisibility)}
                    </td>
                    <td className="settings-nowrap" data-label="対象">
                      {targetLabel(itemDef)}
                    </td>
                    <td data-label="使っている表">{usedByLabel(itemDef)}</td>
                    <td className="settings-nowrap" data-label="状態">
                      {itemDef.isActive === false ? (
                        <Tag tone="off">停止中</Tag>
                      ) : (
                        <Tag tone="on">使用中</Tag>
                      )}
                    </td>
                    {reordering && (
                      <td className="settings-nowrap sx-cell-actions">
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
                    <td className="sx-cell-actions">
                      <button
                        type="button"
                        className="btn btn-small"
                        data-focus-key={`edit:${itemDef.id}`}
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
          項目を追加
        </button>
      </div>
    </div>
  );
}
