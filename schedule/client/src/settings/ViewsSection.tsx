import { useEffect, useRef, useState, type DragEvent as ReactDragEvent } from "react";
import { COL_HEAD_CLASS, COL_HEAD_LABEL_CLASS, useHeadingFit } from "../headingFit";
import {
  COLUMN_WIDTH_MAX,
  DATE_COLUMN_WIDTH_FLOOR,
  clampColumnWidth,
  clampDateColumnWidth,
  dateColumnWidthOf,
  effectiveColumnWidth,
  defaultDateColumnWidth,
  headingStandsVertical,
  minColumnWidth,
  columnPadsNarrow,
  columnStandsVertical,
} from "../columnWidth";
import { NavIcon } from "../NavIcon";
import { EmptyState, Panel, ScreenHead, Switch, useListReturn } from "./ui";
import { NameMarkStyleSection, SpanStyleSection } from "./PresetSection";
import { VerticalParts } from "../cellText";
import { PIN_DATE_COLUMN_LAYOUTS, columnLabel, formatIssuedAt } from "../lib";
import type {
  BootstrapData,
  ItemDefinitionData,
  PublicViewTokenData,
  ViewColumnData,
  ViewDefinitionData,
} from "../types";
import {
  LAYOUT_LABELS,
  PERIOD_SCOPE_LABELS,
  ViewAudienceButtons,
  newRowId,
  type SectionCtx,
} from "./shared";

/** The views screen (Issue #166): one view at a time, chosen
 *  at the top, worked on in tabs — 列と見た目 (the name, who it
 *  is shown to, the shape and period, the columns and a sample
 *  of the finished table), 公開URL (issue / revoke / history),
 *  and しまう・削除. Columns move by dragging — the column
 *  rows and the sample's headings alike — or by the up / down
 *  buttons; the sample under the columns shows a few days'
 *  rows, not only the headings, so the shape of the finished
 *  table is visible before saving. A staff-only item is dimmed
 *  in the column picker while the view is shown to families —
 *  it could never appear there.
 *
 *  Issue #237: the views are chosen from a vertical list —
 *  name, shape and who it is shown to on each row — with
 *  表を足す and 複製 standing apart below it, and the print
 *  settings (the paper and its kin, kept on the table screen's
 *  発行・印刷） are one press away from here. */
type ViewTab = "columns" | "public" | "archive";

/** The layouts with a dated column whose width a view sets
 *  (Issue #315): the month and week rows, the two-column
 *  table, and the year table, whose month blocks share the one
 *  width. The calendar, the timeline and the transposed table
 *  have no dated column of this kind. */
const DATE_COLUMN_LAYOUTS: ReadonlySet<string> = new Set([
  "month_rows",
  "week_rows",
  "two_column",
  "year_columns",
]);

/** Who a view is shown to, in the audience buttons' own
 *  words (shared.tsx's ViewAudienceButtons). */
const VIEW_AUDIENCE_LABELS: Record<string, string> = {
  staff: "職員だけ",
  family: "保護者・生徒まで",
  public: "公開",
};

interface ViewForm {
  id: string | null;
  name: string;
  layout: string;
  audience: string;
  periodScope: string;
  layoutParams: Record<string, unknown> | null;
  printSettings: Record<string, unknown> | null;
  columns: ViewColumnData[];
}

function formOf(view: ViewDefinitionData | null): ViewForm {
  return {
    id: view?.id ?? null,
    name: view?.name ?? "",
    layout: view?.layout ?? "month_rows",
    audience: view?.audience ?? "staff",
    periodScope: view?.periodScope ?? "month",
    layoutParams: view?.layoutParams ?? null,
    printSettings: view?.printSettings ?? null,
    columns: view ? structuredClone(view.columns) : [],
  };
}

export function ViewsSection({ ctx }: { ctx: SectionCtx }) {
  const { views, setViews, api, run, busy, deleteButton, bootstrap, defs } = ctx;
  const items = defs?.itemDefinitions ?? [];
  const listed = views.filter((v) => !v.isArchived);
  const archivedViews = views.filter((v) => v.isArchived);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<ViewForm | null>(null);
  const [tab, setTab] = useState<ViewTab>("columns");
  const [showArchived, setShowArchived] = useState(false);
  const [addKind, setAddKind] = useState("daily_item");
  const [addRef, setAddRef] = useState("");
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  // The preview's column headings follow the tables' size rule
  // (Issue #271 論点1, #356); the preview lays out automatically,
  // so its columns widen to the headings by themselves.
  const previewRef = useRef<HTMLDivElement | null>(null);
  useHeadingFit(previewRef);

  const selected = views.find((v) => v.id === selectedId) ?? null;

  const { listRef, leaveList, returnTo } = useListReturn(form !== null);

  const select = (view: ViewDefinitionData) => {
    if (form === null) leaveList(`view:${view.id}`);
    setSelectedId(view.id);
    setForm(formOf(view));
    setTab("columns");
    setAddRef("");
  };

  // Back to the list (Issue #249, point 8): the editor is a
  // screen of its own, and leaving it hands the keyboard to the
  // button that opened it — the view's name, or 表を追加.
  const closeForm = () => {
    returnTo(selectedId ? `view:${selectedId}` : "add");
    setSelectedId(null);
    setForm(null);
  };

  const startNew = () => {
    if (form === null) leaveList("add");
    setSelectedId(null);
    setForm(formOf(null));
    setTab("columns");
    setAddRef("");
  };

  const startDuplicate = () => {
    if (!selected) return;
    const copy = formOf(selected);
    copy.id = null;
    copy.name = `${selected.name}のコピー`;
    // The copy's columns carry ids of their own: a column's
    // id is unique across the school's views (the view_columns
    // primary key is (school_id, id)), so keeping the original
    // ids would make the server refuse the copy — under a
    // message about the name, which never clashed (PR #171
    // review). The development adapter does not check this,
    // which is why the tests spell it out below.
    copy.columns = copy.columns.map((column) => ({ ...column, id: newRowId("col") }));
    setSelectedId(null);
    setForm(copy);
    setTab("columns");
    setAddRef("");
  };

  const setArchived = (view: ViewDefinitionData, archived: boolean) =>
    void run(async () => {
      const saved = await api.setViewArchived({ id: view.id, archived });
      setViews((list) => list.map((v) => (v.id === saved.id ? saved : v)));
      if (archived) {
        // Put away from its editor: back to the list, where
        // the view has left the rows (Issue #249).
        returnTo("add");
        setSelectedId(null);
        setForm(null);
      } else if (form) {
        select(saved);
      }
    });

  const previewBootstrap: BootstrapData = {
    ...bootstrap,
    itemDefinitions: items,
    dutyDefinitions: ctx.duties,
  };

  const sampleValue = (column: ViewColumnData): string => {
    if (column.sourceKind === "event_category") return "行事";
    if (column.sourceKind === "day_attribute") return "授業日";
    if (column.sourceKind === "duty") return "田中";
    const itemDef = items.find((i) => i.id === column.itemDefinitionId);
    if (!itemDef) return "見本";
    if (itemDef.options.length > 0)
      return (itemDef.options[0] as ItemDefinitionData["options"][number]).label;
    if (itemDef.valueType === "time") return "15:30";
    if (itemDef.valueType === "time_range") return "9:00–10:00";
    if (itemDef.valueType === "number") return "3";
    if (itemDef.valueType === "boolean") return "○";
    return "見本";
  };

  const moveColumn = (from: number, to: number) => {
    if (!form || from === to || to < 0 || to >= form.columns.length) return;
    const columns = [...form.columns];
    const [moved] = columns.splice(from, 1);
    columns.splice(to, 0, moved as ViewColumnData);
    setForm({ ...form, columns });
  };

  // One drag state serves both drag surfaces — the column
  // rows and the sample's headings name the same columns in
  // the same order, so a drag begun on one can land on the
  // other and the highlight follows either way.
  const beginColumnDrag = (e: ReactDragEvent, i: number) => {
    setDragIndex(i);
    // Firefox starts no drag at all unless the drag carries
    // data; the index itself is never read back (the state
    // above is the record), it only has to be present.
    e.dataTransfer?.setData("text/plain", String(i));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
  };
  const endColumnDrag = () => {
    setDragIndex(null);
    setDragOverIndex(null);
  };
  const columnDragProps = (i: number) => ({
    draggable: true,
    onDragStart: (e: ReactDragEvent) => beginColumnDrag(e, i),
    onDragOver: (e: ReactDragEvent) => {
      e.preventDefault();
      if (dragIndex !== null && dragIndex !== i) setDragOverIndex(i);
    },
    onDrop: () => {
      if (dragIndex !== null) moveColumn(dragIndex, i);
      endColumnDrag();
    },
    onDragEnd: endColumnDrag,
  });
  // The line marks where the dragged column lands: above the
  // target when moving up, below it when moving down — the
  // move itself takes the item out first, so a downward drop
  // ends up after the target row.
  const dragClass = (i: number) => {
    let cls = dragIndex === i ? " dragging" : "";
    if (dragOverIndex === i && dragIndex !== null && dragIndex !== i) {
      cls += dragIndex < i ? " drag-over-after" : " drag-over";
    }
    return cls;
  };

  // Whether this form's table shows the event times, as the
  // table itself reads it (Issue #191): an event column's
  // width floor is wider while the times stand in it (Issue
  // #223).
  const formShowEventTime = form?.layoutParams?.["showEventTime"] !== false;

  // Whether the form in hand differs from the stored view
  // (Issue #239, point 4): the save bar at the form's foot
  // stands quiet until there is something to save. Both
  // sides come out of formOf, so the comparison is between
  // two shapes of the one maker's making.
  /** Sets one display choice in the form's layout params. */
  const setLayoutParam = (key: string, value: boolean) => {
    if (!form) return;
    setForm({ ...form, layoutParams: { ...(form.layoutParams ?? {}), [key]: value } });
  };

  // The dated column's width (Issue #315), kept in the layout
  // params as dateColumnWidth: empty is the layout's default
  // (the month 100px, the week 120px), and 初期値に戻す takes a
  // set one out again — the column widths' hand (Issue #223).
  const rawDateWidth = form?.layoutParams?.["dateColumnWidth"];
  const formDateWidth = typeof rawDateWidth === "number" ? rawDateWidth : null;
  const setDateColumnWidth = (width: number | null) => {
    if (!form) return;
    const params = { ...(form.layoutParams ?? {}) };
    if (width === null) delete params["dateColumnWidth"];
    else params["dateColumnWidth"] = width;
    setForm({ ...form, layoutParams: params });
  };
  const formHasDateColumn = form !== null && DATE_COLUMN_LAYOUTS.has(form.layout);

  const dirty = form !== null && JSON.stringify(form) !== JSON.stringify(formOf(selected));

  /** The width a column stands at in the preview: its set width
   *  inside its bounds, or null while it has none. */
  const previewWidthOf = (column: ViewColumnData): number | null =>
    effectiveColumnWidth(column, formShowEventTime, items);

  const setColumnWidth = (index: number, widthHint: number | null) => {
    if (!form) return;
    setForm({
      ...form,
      columns: form.columns.map((c, j) => (j === index ? { ...c, widthHint } : c)),
    });
  };

  const setColumnVertical = (index: number, verticalWriting: boolean) => {
    if (!form) return;
    setForm({
      ...form,
      columns: form.columns.map((c, j) => (j === index ? { ...c, verticalWriting } : c)),
    });
  };

  const setColumnLineBreakParts = (index: number, lineBreakParts: boolean) => {
    if (!form) return;
    setForm({
      ...form,
      columns: form.columns.map((c, j) => (j === index ? { ...c, lineBreakParts } : c)),
    });
  };

  const save = () => {
    if (!form) return;
    void run(async () => {
      const saved = await api.upsertViewDefinition({
        id: form.id ?? newRowId("view"),
        name: form.name,
        layout: form.layout,
        // A dated column's width typed here is stored inside its
        // bounds, as the table's drag keeps it (Issue #315).
        layoutParams:
          formDateWidth === null
            ? form.layoutParams
            : { ...form.layoutParams, dateColumnWidth: clampDateColumnWidth(formDateWidth) },
        audience: form.audience,
        periodScope: form.periodScope,
        printSettings: form.printSettings,
        columns: form.columns.map((c, i) => ({
          id: c.id,
          sourceKind: c.sourceKind,
          itemDefinitionId: c.itemDefinitionId,
          dutyDefinitionId: c.dutyDefinitionId,
          targetGroupId: c.targetGroupId,
          groupSameValues: c.groupSameValues,
          verticalWriting: c.verticalWriting ?? false,
          lineBreakParts: c.lineBreakParts,
          // A width typed here is stored inside its column's
          // bounds, as the table's drag keeps it (Issue #223).
          widthHint:
            c.widthHint == null ? null : clampColumnWidth(c, c.widthHint, formShowEventTime, items),
          sort: i + 1,
        })),
      });
      setViews((list) => [...list.filter((v) => v.id !== saved.id), saved]);
      setSelectedId(saved.id);
      setForm(formOf(saved));
    }, undefined);
  };

  // The editor (Issue #249, point 8): a full-width screen in
  // place of the list, its tabs as before.
  if (form) {
    return (
      <section className="settings-editor sx-editor sx-view-editor" aria-label="表の編集">
        <button type="button" className="btn btn-quiet sx-backlink" onClick={closeForm}>
          <NavIcon name="back" />
          一覧へ戻る
        </button>
        <ScreenHead
          eyebrow="設定 / 表"
          title={selected ? `${selected.name}の設定` : "表を追加"}
          lead="表の名前と形、列の順番と幅、時刻などの見せ方を決めます。"
          actions={
            selected && (
              <button
                type="button"
                className="btn btn-small"
                disabled={busy}
                onClick={startDuplicate}
              >
                この表を複製して追加
              </button>
            )
          }
        />

        <div className="settings-tabs" role="tablist" aria-label="表の編集">
          <button
            type="button"
            role="tab"
            className="settings-tab"
            aria-selected={tab === "columns"}
            onClick={() => setTab("columns")}
          >
            列と見た目
          </button>
          <button
            type="button"
            role="tab"
            className="settings-tab"
            aria-selected={tab === "public"}
            onClick={() => setTab("public")}
          >
            公開URL
          </button>
          <button
            type="button"
            role="tab"
            className="settings-tab"
            aria-selected={tab === "archive"}
            onClick={() => setTab("archive")}
          >
            しまう・削除
          </button>
        </div>
        {tab === "columns" && (
          <div className="settings-form sx-view-form">
            <Panel title="基本">
              <div className="sx-panelbody sx-fields">
                <label>
                  表の名前{" "}
                  <input
                    aria-label="表の名前"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </label>
                <div>
                  <span className="detail-label">見せる相手</span>
                  <ViewAudienceButtons
                    value={form.audience}
                    onChange={(audience) => setForm({ ...form, audience })}
                    disabled={busy}
                  />
                </div>
                <label>
                  形{" "}
                  <select
                    aria-label="形"
                    value={form.layout}
                    onChange={(e) => setForm({ ...form, layout: e.target.value })}
                  >
                    {Object.entries(LAYOUT_LABELS).map(([code, label]) => (
                      <option key={code} value={code}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  期間{" "}
                  <select
                    aria-label="期間"
                    value={form.periodScope}
                    onChange={(e) => setForm({ ...form, periodScope: e.target.value })}
                  >
                    {Object.entries(PERIOD_SCOPE_LABELS).map(([code, label]) => (
                      <option key={code} value={code}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </Panel>
            {/* 表示のオプション (Issue #249): the view's display
                  choices, each a switch kept in the layout
                  params — a view that never said shows each
                  (except truncateEntries, which defaults to
                  off).
                  - 時刻を表示する (Issue #191): the entry lines'
                    times, the absences' too (Issue #225). The
                    timeline names no such switch: its times are
                    positions, not text.
                  - 曜日を表示する (point 6): the weekday beside
                    each date. The calendar's weekday heads are
                    its columns' names, so it names none.
                  - 土日を色で区別する (point 6): Saturdays and
                    Sundays coloured; a holiday keeps its own.
                  - 予定を省略する (Issue #310): calendar_grid
                    only — caps each day cell to three lines with
                    「他◯件」 when turned on; off (and unset)
                    shows every entry in full. */}
            <Panel title="表示のオプション">
              <div className="sx-switchlist">
                {form.layout !== "week_timeline" && (
                  <Switch
                    label="時刻を表示する"
                    hint="行事などの開始時刻を表に出します。"
                    checked={form.layoutParams?.["showEventTime"] !== false}
                    onChange={(next) => setLayoutParam("showEventTime", next)}
                  />
                )}
                {form.layout !== "calendar_grid" && (
                  <Switch
                    label="曜日を表示する"
                    hint="日付の横に曜日を出します。"
                    checked={form.layoutParams?.["showWeekday"] !== false}
                    onChange={(next) => setLayoutParam("showWeekday", next)}
                  />
                )}
                <Switch
                  label="土日を色で区別する"
                  hint="土曜日と日曜日に色を付けます。祝日の色は、切っても残ります。"
                  checked={form.layoutParams?.["weekendColor"] !== false}
                  onChange={(next) => setLayoutParam("weekendColor", next)}
                />
                {form.layout === "calendar_grid" && (
                  <Switch
                    label="予定を省略する"
                    hint="1日に予定が多い日は3件だけ出して、残りを「他◯件」にまとめます。切ると、すべての予定を出します。"
                    checked={form.layoutParams?.["truncateEntries"] === true}
                    onChange={(next) => setLayoutParam("truncateEntries", next)}
                  />
                )}
                {/* 日付列を固定する (Issue #315): the month and
                    week rows and the two-column table keep their
                    dated column at the left edge while the table
                    scrolls sideways; on unless turned off. The
                    year table has a dated column per month and
                    names no such switch. */}
                {PIN_DATE_COLUMN_LAYOUTS.has(form.layout) && (
                  <Switch
                    label="日付列を固定する"
                    hint="表を横にスクロールしても、日付の列を左端に残します。印刷には影響しません。"
                    checked={form.layoutParams?.["pinDateColumn"] !== false}
                    onChange={(next) => setLayoutParam("pinDateColumn", next)}
                  />
                )}
              </div>
            </Panel>
            <Panel title="表示する列">
              <fieldset className="settings-checks sx-columns">
                <legend>列（上から順に左から並びます。ドラッグでも並び替えられます）</legend>
                {/* The dated column's width (Issue #315): it
                    always stands first and does not move, so its
                    row carries the width alone. Empty is the
                    layout's default; the table's heading drag
                    saves into the same setting. */}
                {formHasDateColumn && (
                  <div className="settings-date-column-row">
                    <span className="settings-column-name">日付</span>
                    <span className="settings-column-width">
                      <label>
                        幅{" "}
                        <input
                          type="number"
                          aria-label="日付の列の幅（px）"
                          placeholder={`初期値 ${defaultDateColumnWidth(form.layout)}`}
                          min={DATE_COLUMN_WIDTH_FLOOR}
                          max={COLUMN_WIDTH_MAX}
                          step={1}
                          value={formDateWidth ?? ""}
                          onChange={(e) => {
                            const raw = e.target.value;
                            const parsed = raw === "" ? null : Number.parseInt(raw, 10);
                            setDateColumnWidth(
                              parsed === null || Number.isNaN(parsed) ? null : parsed,
                            );
                          }}
                          onBlur={() => {
                            if (formDateWidth === null) return;
                            const clamped = clampDateColumnWidth(formDateWidth);
                            if (clamped !== formDateWidth) setDateColumnWidth(clamped);
                          }}
                        />{" "}
                        px
                      </label>
                      {formDateWidth !== null && (
                        <button
                          type="button"
                          className="btn btn-small btn-quiet"
                          onClick={() => setDateColumnWidth(null)}
                        >
                          初期値に戻す
                        </button>
                      )}
                    </span>
                  </div>
                )}
                {form.columns.map((column, i) => {
                  const columnItem =
                    column.sourceKind === "daily_item"
                      ? items.find((it) => it.id === column.itemDefinitionId)
                      : undefined;
                  const staffOnlyInFamilyView =
                    columnItem?.defaultVisibility === "staff_only" && form.audience !== "staff";
                  return (
                    <div
                      key={column.id}
                      className={`settings-row settings-column-row${dragClass(i)}`}
                      {...columnDragProps(i)}
                    >
                      <span
                        className="settings-drag-handle"
                        aria-hidden="true"
                        title="ドラッグで並び替え"
                      >
                        ⠿
                      </span>
                      <span className="settings-column-name">
                        {columnLabel(column, previewBootstrap)}
                      </span>
                      {staffOnlyInFamilyView && (
                        <span className="dim">（職員だけの項目です。この表には出ません）</span>
                      )}
                      {/* The column's width in px (Issue #223):
                          empty is the automatic width, and
                          自動に戻す clears a set one. The drag
                          on the row itself is for reordering, so
                          these controls keep it from starting. */}
                      <span
                        className="settings-column-width"
                        onDragStart={(e) => e.stopPropagation()}
                      >
                        <label>
                          幅{" "}
                          <input
                            type="number"
                            aria-label={`${columnLabel(column, previewBootstrap)}の幅（px）`}
                            placeholder="自動"
                            min={minColumnWidth(column, formShowEventTime, items)}
                            max={COLUMN_WIDTH_MAX}
                            step={1}
                            value={column.widthHint ?? ""}
                            onChange={(e) => {
                              const raw = e.target.value;
                              const parsed = raw === "" ? null : Number.parseInt(raw, 10);
                              setColumnWidth(
                                i,
                                parsed === null || Number.isNaN(parsed) ? null : parsed,
                              );
                            }}
                            onBlur={() => {
                              if (column.widthHint == null) return;
                              const clamped = clampColumnWidth(
                                column,
                                column.widthHint,
                                formShowEventTime,
                                items,
                              );
                              if (clamped !== column.widthHint) setColumnWidth(i, clamped);
                            }}
                          />{" "}
                          px
                        </label>
                        {column.widthHint != null && (
                          <button
                            type="button"
                            className="btn btn-small btn-quiet"
                            onClick={() => setColumnWidth(i, null)}
                          >
                            自動に戻す
                          </button>
                        )}
                      </span>
                      {/* Vertical writing for this column
                          (Issue #241): the heading and the
                          values stand upright in vertical
                          strips on the rows tables and the
                          publications. A day column may then
                          stand as narrow as 24px, as a duty
                          column may without it (Issue #384:
                          narrowed, it turns by itself);
                          the event column and a free text
                          column keep their own width floors
                          either way (Issue #241 review). The
                          transposed table keeps its horizontal
                          text either way. */}
                      <label
                        className="settings-column-vertical"
                        onDragStart={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          aria-label={`${columnLabel(column, previewBootstrap)}を縦書きで表示する`}
                          checked={column.verticalWriting ?? false}
                          onChange={(e) => setColumnVertical(i, e.target.checked)}
                        />{" "}
                        縦書きで表示する
                      </label>
                      {/* A daily item's parts — one per target
                          group, "1年 14:40／6年 15:35" — stand
                          one per line instead of the one-line
                          join (Issue #240). Only a daily item's
                          column has parts to break; a duty
                          column keeps its joined form, as the
                          Issue decided. An event_list item's
                          column draws entry lines, not parts,
                          so the switch would change nothing
                          there and is not offered (Issue #240,
                          review). */}
                      {column.sourceKind === "daily_item" &&
                        columnItem?.valueType !== "event_list" && (
                          <label>
                            <input
                              type="checkbox"
                              aria-label={`${columnLabel(column, previewBootstrap)}をパートごとに改行する`}
                              checked={column.lineBreakParts}
                              onChange={(e) => setColumnLineBreakParts(i, e.target.checked)}
                            />{" "}
                            パートごとに改行する
                          </label>
                        )}
                      <button
                        type="button"
                        className="btn btn-small"
                        aria-label={`${columnLabel(column, previewBootstrap)}の列を上へ`}
                        disabled={i === 0}
                        onClick={() => moveColumn(i, i - 1)}
                      >
                        上へ
                      </button>
                      <button
                        type="button"
                        className="btn btn-small"
                        aria-label={`${columnLabel(column, previewBootstrap)}の列を下へ`}
                        disabled={i === form.columns.length - 1}
                        onClick={() => moveColumn(i, i + 1)}
                      >
                        下へ
                      </button>
                      <button
                        type="button"
                        className="btn btn-small btn-quiet"
                        onClick={() =>
                          setForm({
                            ...form,
                            columns: form.columns.filter((_, j) => j !== i),
                          })
                        }
                      >
                        列を外す
                      </button>
                    </div>
                  );
                })}
                <div className="settings-row">
                  <select
                    aria-label="列の種類"
                    value={addKind}
                    onChange={(e) => {
                      setAddKind(e.target.value);
                      setAddRef("");
                    }}
                  >
                    <option value="event_category">行事（種別ごとの列）</option>
                    <option value="daily_item">項目の列</option>
                    <option value="duty">当番の列</option>
                    <option value="day_attribute">日の種別</option>
                  </select>
                  {addKind === "daily_item" && (
                    <select
                      aria-label="列にする項目"
                      value={addRef}
                      onChange={(e) => setAddRef(e.target.value)}
                    >
                      <option value="">項目を選ぶ</option>
                      {items.map((itemDef) => {
                        const staffOnly = itemDef.defaultVisibility === "staff_only";
                        return (
                          <option
                            key={itemDef.id}
                            value={itemDef.id}
                            disabled={staffOnly && form.audience !== "staff"}
                          >
                            {itemDef.name}
                            {staffOnly && form.audience !== "staff" ? "（職員だけ）" : ""}
                          </option>
                        );
                      })}
                    </select>
                  )}
                  {addKind === "duty" && (
                    <select
                      aria-label="列にする当番"
                      value={addRef}
                      onChange={(e) => setAddRef(e.target.value)}
                    >
                      <option value="">当番を選ぶ</option>
                      {ctx.duties.map((duty) => (
                        <option key={duty.id} value={duty.id}>
                          {duty.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    className="btn btn-small"
                    disabled={(addKind === "daily_item" || addKind === "duty") && addRef === ""}
                    onClick={() => {
                      const viewId = form.id ?? "new-view";
                      setForm({
                        ...form,
                        columns: [
                          ...form.columns,
                          {
                            id: newRowId("col"),
                            viewDefinitionId: viewId,
                            sourceKind: addKind as ViewColumnData["sourceKind"],
                            itemDefinitionId: addKind === "daily_item" ? addRef : null,
                            dutyDefinitionId: addKind === "duty" ? addRef : null,
                            targetGroupId: null,
                            groupSameValues: true,
                            verticalWriting: false,
                            lineBreakParts: false,
                            widthHint: null,
                            sort: form.columns.length + 1,
                          },
                        ],
                      });
                      setAddRef("");
                    }}
                  >
                    列を追加
                  </button>
                </div>
              </fieldset>
            </Panel>
            <Panel title="仕上がりの見本">
              <div ref={previewRef} className="sx-preview">
                <table
                  className={`rows-table settings-preview${
                    form.columns.some((c) => c.widthHint != null) ? " cols-fixed" : ""
                  }`}
                >
                  {form.columns.some((c) => c.widthHint != null) && (
                    <colgroup>
                      {/* The form's dated column width, inside its
                          bounds (Issue #315). */}
                      <col style={{ width: dateColumnWidthOf(form) }} />
                      {form.columns.map((column) => (
                        <col
                          key={column.id}
                          style={
                            column.widthHint != null
                              ? {
                                  width: clampColumnWidth(
                                    column,
                                    column.widthHint,
                                    formShowEventTime,
                                    items,
                                  ),
                                }
                              : undefined
                          }
                        />
                      ))}
                    </colgroup>
                  )}
                  <thead>
                    <tr>
                      <th>日付</th>
                      {form.columns.map((column, i) => (
                        <th
                          key={column.id}
                          className={`${COL_HEAD_CLASS} settings-preview-head${dragClass(i)}${
                            // The same side padding as the tables' own
                            // heading (Issue #271 review, MUST 3), so the
                            // preview's heading has the same room.
                            columnPadsNarrow(column, previewWidthOf(column), items)
                              ? " col-narrow"
                              : ""
                          }${columnStandsVertical(column, previewWidthOf(column)) ? " col-vertical" : ""}`}
                          title="ドラッグで並び替え"
                          {...columnDragProps(i)}
                        >
                          {headingStandsVertical(
                            column,
                            // The preview judges the heading by
                            // the width the column stands at in
                            // it, as the real tables do (Issue
                            // #241 re-review): a width it was
                            // given, inside its bounds — a column
                            // with none stands at the automatic
                            // width the preview cannot measure,
                            // so it is judged by no width.
                            previewWidthOf(column),
                            items,
                          ) ? (
                            <span className="v-head">{columnLabel(column, previewBootstrap)}</span>
                          ) : (
                            <span className={COL_HEAD_LABEL_CLASS}>
                              {columnLabel(column, previewBootstrap)}
                            </span>
                          )}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {["1 月", "2 火", "3 水"].map((day) => (
                      <tr key={day}>
                        <td>{day}</td>
                        {form.columns.map((column) => (
                          <td key={column.id}>
                            {columnStandsVertical(column, previewWidthOf(column)) ? (
                              <VerticalParts parts={[sampleValue(column)]} />
                            ) : (
                              sampleValue(column)
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
            {/* The save bar (Issue #239, point 4): held at
                  the screen's foot, so a long column list never
                  has to be scrolled past to save; the save
                  button takes the primary colour only while
                  the form carries a change. */}
            <div className="settings-save-bar">
              <button
                type="button"
                className={dirty ? "btn btn-primary" : "btn"}
                disabled={busy}
                onClick={save}
              >
                表を保存
              </button>
              {selected && (
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => setForm(formOf(selected))}
                >
                  変更をやめる
                </button>
              )}
            </div>
          </div>
        )}
        {tab === "public" &&
          (selected ? (
            <PublicUrlBlock ctx={ctx} view={selected} />
          ) : (
            <p className="dim">公開URLは、表を保存してから発行できます。</p>
          ))}
        {tab === "archive" &&
          (selected ? (
            <div className="settings-danger-zone">
              {selected.isArchived ? (
                <p>
                  この表はしまっています。{" "}
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => setArchived(selected, false)}
                  >
                    戻す
                  </button>
                </p>
              ) : (
                <p>
                  使うのをやめた表は、しまうと一覧と切り替えから外れます（中身は残ります）。{" "}
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => setArchived(selected, true)}
                  >
                    しまう
                  </button>
                </p>
              )}
              <p>
                削除すると元に戻せません。{" "}
                {deleteButton(
                  `view:${selected.id}`,
                  "削除",
                  async () => {
                    await api.deleteViewDefinition({ id: selected.id });
                    setViews((list) => list.filter((v) => v.id !== selected.id));
                    setSelectedId(null);
                    setForm(null);
                  },
                  "削除すると、この表の列の定義と公開URLの記録もすべて消えます。発行した版がある表は削除できません。使うのをやめるだけなら、削除ではなく「しまう」を使ってください。",
                )}
              </p>
            </div>
          ) : (
            <p className="dim">まだ保存していない表には、この操作はありません。</p>
          ))}
      </section>
    );
  }

  return (
    <div ref={listRef}>
      <ScreenHead
        eyebrow="設定 / 表と印刷"
        title="表"
        lead="行事予定の表の名前、形、見せる相手を決めます。表を選ぶと、列や見せ方を直せます。"
      />
      {ctx.openPublish && (
        <p className="settings-print-link">
          <span className="dim">紙の大きさ・向きなどの印刷の設定は、こちらから開けます。</span>
          <button type="button" className="btn btn-small" onClick={ctx.openPublish}>
            印刷の設定を開く
          </button>
        </p>
      )}
      <Panel title="登録済みの表" count={`${listed.length}件`}>
        {listed.length === 0 ? (
          <div className="sx-panelbody">
            <EmptyState>まだ表がありません。「表を追加」から作れます。</EmptyState>
          </div>
        ) : (
          <div className="sx-tablewrap">
            <table className="settings-table sx-table settings-view-list">
              <thead>
                <tr>
                  <th scope="col">名前</th>
                  <th scope="col">形</th>
                  <th scope="col">見せる相手</th>
                  <th scope="col">列</th>
                </tr>
              </thead>
              <tbody>
                {listed.map((view) => (
                  <tr key={view.id} className="settings-view-row" onClick={() => select(view)}>
                    <td className="sx-cell-name">
                      <button
                        type="button"
                        className="settings-view-name"
                        data-focus-key={`view:${view.id}`}
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          select(view);
                        }}
                      >
                        {view.name}
                      </button>
                    </td>
                    <td className="settings-nowrap" data-label="形">
                      {LAYOUT_LABELS[view.layout] ?? view.layout}
                    </td>
                    <td className="settings-nowrap" data-label="見せる相手">
                      {VIEW_AUDIENCE_LABELS[view.audience] ?? view.audience}
                    </td>
                    <td className="settings-nowrap" data-label="列">
                      {view.columns.length}列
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
          onClick={startNew}
        >
          <NavIcon name="plus" />
          表を追加
        </button>
      </div>
      {archivedViews.length > 0 && (
        <div>
          <button
            type="button"
            className="btn btn-small btn-quiet"
            disabled={busy}
            onClick={() => setShowArchived((s) => !s)}
          >
            {showArchived ? "しまった表を隠す" : `しまった表を表示（${archivedViews.length}件）`}
          </button>
          {showArchived && (
            <ul className="settings-list">
              {archivedViews.map((view) => (
                <li key={view.id}>
                  <span>
                    {view.name}
                    <span className="dim">（しまっています）</span>
                  </span>{" "}
                  <button
                    type="button"
                    className="btn btn-small"
                    data-focus-key={`view:${view.id}`}
                    disabled={busy}
                    onClick={() => select(view)}
                  >
                    編集
                  </button>{" "}
                  <button
                    type="button"
                    className="btn btn-small"
                    disabled={busy}
                    onClick={() => setArchived(view, false)}
                  >
                    戻す
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {/* The school's span drawing (Issue #267): one choice for
          every table, an Admin's to change. */}
      {bootstrap.isSchoolAdmin === true && <SpanStyleSection ctx={ctx} />}
      {/* The school's frame for a title's leading 【名前】 (Issue
          #317): beside the span drawing, an Admin's to change. */}
      {bootstrap.isSchoolAdmin === true && <NameMarkStyleSection ctx={ctx} />}
    </div>
  );
}

/** The view's public URL (Issue #41): issue and revoke the
 *  tokens that open this view to readers with no account. Only
 *  non-staff views can be opened this way — a staff view's URL
 *  would carry duties and names, so the server refuses to issue
 *  one and this block says why instead of offering the button.
 *  An issued token's value is shown exactly once, as the full
 *  URL, in the moment it is issued; afterwards only the record
 *  (when, and whether revoked) remains. */
function PublicUrlBlock({ ctx, view }: { ctx: SectionCtx; view: ViewDefinitionData }) {
  const { api, run, busy, deleteButton } = ctx;
  const [tokens, setTokens] = useState<PublicViewTokenData[] | null>(null);
  const [issuedUrl, setIssuedUrl] = useState<string | null>(null);

  useEffect(() => {
    if (view.audience === "staff") return;
    let cancelled = false;
    api
      .getPublicViewTokens({ viewId: view.id })
      .then((rows) => {
        if (!cancelled) setTokens(rows);
      })
      .catch(() => {
        if (!cancelled) setTokens([]);
      });
    return () => {
      cancelled = true;
    };
  }, [api, view.id, view.audience]);

  if (view.audience === "staff") {
    return <p className="dim">公開URL：職員だけの表には発行できません</p>;
  }

  const issue = () =>
    void run(async () => {
      const created = await api.createPublicViewToken({ viewId: view.id });
      setTokens((list) => [...(list ?? []), created]);
      setIssuedUrl(publicUrlFor(created.token));
    });

  // Revoking is the settings' two-step button, like a delete:
  //  it takes effect at once and cannot be undone, and the URL
  //  may already be in guardians' hands, so the first click only
  //  arms it and spells that out (Issue #41 review).
  const revokeButton = (token: PublicViewTokenData) =>
    deleteButton(
      `public-token-${token.id}`,
      "無効化",
      async () => {
        const revoked = await api.revokePublicViewToken({ id: token.id });
        setTokens((list) => (list ?? []).map((t) => (t.id === token.id ? revoked : t)));
      },
      "無効化すると、この公開URLは使えなくなります。元に戻すことはできません。",
    );

  return (
    <div className="public-url-block">
      <p className="dim">公開URL：このURLを知っている人は、ログインなしでこの表を見られます</p>
      {tokens === null ? (
        <p className="dim">読み込み中です…</p>
      ) : tokens.length === 0 ? (
        <p className="dim">まだ発行されていません</p>
      ) : (
        <div className="settings-danger-zone">
          <ul className="settings-list">
            {tokens.map((token) => (
              <li key={token.id}>
                <span>
                  {formatIssuedAt(token.createdAt)} 発行
                  {token.revokedAt ? (
                    <span className="dim">（{formatIssuedAt(token.revokedAt)} に無効化済み）</span>
                  ) : (
                    <span className="dim">（有効）</span>
                  )}
                </span>{" "}
                {!token.revokedAt && revokeButton(token)}
              </li>
            ))}
          </ul>
        </div>
      )}
      <button type="button" className="btn" disabled={busy} onClick={issue}>
        公開URLを発行
      </button>
      {issuedUrl && (
        <p>
          <label>
            発行した公開URL（このURLは今だけ表示されます。必要な人に渡してください）{" "}
            <input
              aria-label="発行した公開URL"
              readOnly
              value={issuedUrl}
              size={Math.min(issuedUrl.length, 72)}
              onFocus={(e) => e.target.select()}
            />
          </label>{" "}
          <button
            type="button"
            className="btn btn-small btn-quiet"
            onClick={() => setIssuedUrl(null)}
          >
            閉じる
          </button>
        </p>
      )}
    </div>
  );
}

/** The public page's URL for a token: the app is served under
 *  `/{slug}/schedule/`, and the public page hangs off the same
 *  root as `public-view/{token}`. Only `dev=1` rides along, so a
 *  development page hands over a URL that opens against the same
 *  adapter; the rest of the settings page's query is this
 *  screen's own state and must not leak into a URL the school
 *  hands out (Issue #41 review). */
export function publicUrlFor(token: string): string {
  const { origin, pathname, search } = window.location;
  const marker = "/schedule/";
  const at = pathname.indexOf(marker);
  const root = at >= 0 ? pathname.slice(0, at + marker.length) : pathname.replace(/\/?$/, "/");
  const dev = new URLSearchParams(search).get("dev") === "1" ? "?dev=1" : "";
  return `${origin}${root}public-view/${encodeURIComponent(token)}${dev}`;
}
