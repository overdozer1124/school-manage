import { useState } from "react";
import { NavIcon } from "../NavIcon";
import type { DutyDefinitionData, DutyPeriodData } from "../types";
import {
  DUTY_PERIOD_LABELS,
  DetailsNote,
  GRANULARITY_LABELS,
  OrderButtons,
  ReorderToggle,
  WEEKDAYS,
  newRowId,
  type SectionCtx,
} from "./shared";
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

type DutyForm = {
  id: string | null;
  name: string;
  granularity: string;
  applicablePeriod: string;
  startsOn: string;
  endsOn: string;
  targetGroupId: string;
  isActive: boolean;
  useRotation: boolean;
  roster: string[];
  useWeekdays: boolean;
  weekdays: string[];
  periods: DutyPeriodData[];
};

/** The editor's form as it stands for a stored duty (or
 *  the blank shape for a new one): opening the panel and
 *  telling whether the form carries a change both read
 *  the form through here. */
const formOf = (duty: DutyDefinitionData | null): DutyForm => ({
  id: duty?.id ?? null,
  name: duty?.name ?? "",
  granularity: duty?.granularity ?? "day",
  applicablePeriod: duty?.applicablePeriod ?? "all_year",
  startsOn: duty?.applicableStartsOn ?? "",
  endsOn: duty?.applicableEndsOn ?? "",
  targetGroupId: duty?.targetGroupId ?? "",
  isActive: duty?.isActive !== false,
  useRotation: duty ? duty.rotation !== null : true,
  roster: duty?.rotation?.personIds ?? [],
  useWeekdays: duty?.rotation?.changeWeekdays != null,
  weekdays: duty?.rotation?.changeWeekdays ?? ["mon"],
  periods: duty?.periods ?? [],
});

/** The change weekdays as the change check reads them: the
 *  set of days, with the first day standing first — the
 *  rest fall into the week's own order, where their order
 *  carries no meaning. */
const comparableWeekdays = (weekdays: string[]): string[] => {
  const [first, ...rest] = weekdays;
  if (first === undefined) return [];
  return [
    first,
    ...WEEKDAYS.map((day) => day.code).filter((code) => code !== first && rest.includes(code)),
  ];
};

/** The form as the change check reads it (Issue #239,
 *  point 4): what the save would not write cannot make the
 *  form count as changed — the period's dates go out only
 *  for a custom range, and the roster and the weekdays go
 *  out only with a rotation that uses them. The change
 *  weekdays are read as a set with its first day kept: the
 *  rotation itself reads the days with `includes`, so their
 *  order past the first carries no meaning, but a weekly
 *  duty takes the first day as the start of its week, so a
 *  different first day is a change. The form keeps the days
 *  in the order they stand — ticking a day adds it at the
 *  end and unticking takes it out, so unticking a day and
 *  ticking it again leaves the stored order, and with it
 *  the week's start, untouched. The roster and the periods
 *  keep their order — that order is the order the duty
 *  turns in. */
const comparableForm = (value: DutyForm): DutyForm => ({
  ...value,
  startsOn: value.applicablePeriod === "custom_range" ? value.startsOn : "",
  endsOn: value.applicablePeriod === "custom_range" ? value.endsOn : "",
  roster: value.useRotation ? value.roster : [],
  useWeekdays: value.useRotation && value.useWeekdays,
  weekdays: value.useRotation && value.useWeekdays ? comparableWeekdays(value.weekdays) : [],
});

/** The duties screen (rebuilt in Issue #168): the school's
 *  duties as a table — name, the unit they turn in, their
 *  period, the rotation's faces in order, whether they are in
 *  use. The duties themselves reorder by dragging or by the
 *  up / down buttons, standing only in the list's reorder
 *  shape (Issue #239); the rotation's order is the order the
 *  duty turns in, and its faces are added by searching the
 *  staff by name rather than by picking through the whole
 *  roster. The absence kinds that count as duty conflicts
 *  stood at the foot of this screen from Issue #168; Issue
 *  #237 gives them a screen of their own in the 休暇と不在
 *  group.
 *
 *  The editing is its own full-width screen (Issue #238):
 *  the list steps aside while a duty is open, and the form
 *  stands in three headed parts — the basics, the order
 *  (the rotation's faces and the changeover weekdays), and
 *  the per-period orders. The two later parts start folded
 *  for a school that does not use them, and stand open when
 *  the duty already carries them. The roster's candidates
 *  stay hidden until a name is typed or 全員から選ぶ is
 *  pressed, so a long staff list never floods the form.
 *  Issue #249 puts the screen on the shared parts: the list
 *  in one panel, the editor's parts as panels, the shared
 *  save bar at its foot, and the list return behind
 *  useListReturn. */
export function DutiesSection({ ctx }: { ctx: SectionCtx }) {
  const { duties, setDuties, api, run, busy, deleteButton, bootstrap, defs } = ctx;
  const staff = bootstrap.masters.staff;
  const [formOpen, setFormOpen] = useState(false);
  const { listRef, leaveList, returnTo } = useListReturn(formOpen);
  const [reordering, setReordering] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [rosterQuery, setRosterQuery] = useState("");
  const [showAllCandidates, setShowAllCandidates] = useState(false);
  const [openParts, setOpenParts] = useState<{ order: boolean; periods: boolean }>({
    order: true,
    periods: false,
  });
  const [dragPersonId, setDragPersonId] = useState<string | null>(null);
  const [form, setForm] = useState<DutyForm | null>(null);

  const openForm = (duty: DutyDefinitionData | null) => {
    setForm(formOf(duty));
    setRosterQuery("");
    setShowAllCandidates(false);
    // A part the duty already uses stands open; a part it
    // does not use starts folded (Issue #238, 論点2). The
    // per-period part in particular must not fold away
    // orders a school has already registered.
    setOpenParts({
      order: duty ? duty.rotation !== null : true,
      periods: (duty?.periods ?? []).length > 0,
    });
    if (!formOpen) leaveList(duty ? `edit:${duty.id}` : "add");
    setFormOpen(true);
  };

  const closeForm = () => setFormOpen(false);

  const editing = duties.find((d) => d.id === form?.id) ?? null;

  // The save button takes the primary colour only while
  // the form carries a change (Issue #239, point 4), in
  // the view form's shape.
  const dirty =
    form !== null &&
    JSON.stringify(comparableForm(form)) !== JSON.stringify(comparableForm(formOf(editing)));

  const upsertDuty = (row: DutyDefinitionData, sort: number) =>
    api.upsertDutyDefinition({
      id: row.id,
      name: row.name,
      granularity: row.granularity,
      applicablePeriod: row.applicablePeriod,
      applicableStartsOn: row.applicableStartsOn ?? null,
      applicableEndsOn: row.applicableEndsOn ?? null,
      targetGroupId: row.targetGroupId ?? null,
      sort,
      isActive: row.isActive !== false,
      rotation: row.rotation
        ? { personIds: row.rotation.personIds, changeWeekdays: row.rotation.changeWeekdays }
        : null,
      periods: row.periods ?? [],
    });

  /** Renumber the duties from 1 in a new order, saving every
   *  row whose number changed (the items screen's shape). */
  const saveOrder = (reordered: DutyDefinitionData[]) =>
    void run(
      async () => {
        const savedById = new Map<string, DutyDefinitionData>();
        for (const [i, row] of reordered.entries()) {
          const sort = i + 1;
          if (row.sort === sort) continue;
          savedById.set(row.id, await upsertDuty(row, sort));
        }
        setDuties(reordered.map((row, i) => savedById.get(row.id) ?? { ...row, sort: i + 1 }));
      },
      undefined,
      "save",
      { reloadOnFailure: true },
    );

  const move = (fromId: string, toId: string) => {
    const fromIndex = duties.findIndex((d) => d.id === fromId);
    const toIndex = duties.findIndex((d) => d.id === toId);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
    const reordered = [...duties];
    const [moved] = reordered.splice(fromIndex, 1);
    if (!moved) return;
    reordered.splice(toIndex, 0, moved);
    saveOrder(reordered);
  };

  const stepDuty = (duty: DutyDefinitionData, dir: -1 | 1) => {
    const index = duties.findIndex((d) => d.id === duty.id);
    const neighbour = duties[index + dir];
    if (neighbour) move(duty.id, neighbour.id);
  };

  const movePerson = (roster: string[], fromId: string, toId: string): string[] => {
    const fromIndex = roster.indexOf(fromId);
    const toIndex = roster.indexOf(toId);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return roster;
    const next = [...roster];
    const [moved] = next.splice(fromIndex, 1);
    if (!moved) return roster;
    next.splice(toIndex, 0, moved);
    return next;
  };

  const candidates = staff.filter(
    (s) =>
      form !== null &&
      !form.roster.includes(s.id) &&
      (rosterQuery.trim() === "" || (s.name ?? "").includes(rosterQuery.trim())),
  );
  // The candidates stand hidden until a name is typed or
  // 全員から選ぶ is pressed (Issue #238, 論点3).
  const showCandidates = rosterQuery.trim() !== "" || showAllCandidates;

  if (formOpen && form) {
    const reset = () => {
      setForm(formOf(editing));
      setRosterQuery("");
      setShowAllCandidates(false);
    };
    return (
      <section className="settings-editor settings-editor-wide sx-editor" aria-label="当番の編集">
        <button
          type="button"
          className="btn btn-quiet sx-backlink"
          disabled={busy}
          onClick={closeForm}
        >
          <NavIcon name="back" />
          一覧へ戻る
        </button>
        <ScreenHead
          eyebrow="設定 / 当番と順番"
          title={editing ? `${editing.name}を直す` : "当番を追加"}
        />
        <Panel title="基本">
          <div className="sx-panelbody">
            <Fields>
              <Field label="当番の名前" required>
                {({ id, describedBy }) => (
                  <input
                    id={id}
                    aria-describedby={describedBy}
                    aria-label="当番の名前"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                )}
              </Field>
              <Field label="書く単位">
                {({ id, describedBy }) => (
                  <select
                    id={id}
                    aria-describedby={describedBy}
                    aria-label="当番の粒度"
                    value={form.granularity}
                    onChange={(e) => setForm({ ...form, granularity: e.target.value })}
                  >
                    <option value="day">日ごと</option>
                    <option value="am_pm">午前・午後</option>
                    <option value="week">週ごと</option>
                    <option value="period">時限ごと</option>
                  </select>
                )}
              </Field>
              <Field label="適用期間">
                {({ id, describedBy }) => (
                  <select
                    id={id}
                    aria-describedby={describedBy}
                    aria-label="適用期間"
                    value={form.applicablePeriod}
                    onChange={(e) => setForm({ ...form, applicablePeriod: e.target.value })}
                  >
                    {Object.entries(DUTY_PERIOD_LABELS).map(([code, label]) => (
                      <option key={code} value={code}>
                        {label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </Fields>
            {form.applicablePeriod === "custom_range" && (
              <Fields>
                <Field label="開始日">
                  {({ id, describedBy }) => (
                    <input
                      id={id}
                      aria-describedby={describedBy}
                      aria-label="適用開始日"
                      type="date"
                      value={form.startsOn}
                      onChange={(e) => setForm({ ...form, startsOn: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="終了日">
                  {({ id, describedBy }) => (
                    <input
                      id={id}
                      aria-describedby={describedBy}
                      aria-label="適用終了日"
                      type="date"
                      value={form.endsOn}
                      onChange={(e) => setForm({ ...form, endsOn: e.target.value })}
                    />
                  )}
                </Field>
              </Fields>
            )}
            <Field label="対象のまとまり（生徒の当番のとき）">
              {({ id, describedBy }) => (
                <select
                  id={id}
                  aria-describedby={describedBy}
                  aria-label="当番の対象軸"
                  value={form.targetGroupId}
                  onChange={(e) => setForm({ ...form, targetGroupId: e.target.value })}
                >
                  <option value="">なし（教職員）</option>
                  {(defs?.targetGroups ?? []).map((group) => (
                    <option key={group.id} value={group.id}>
                      {group.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Switch
              label="使用中"
              checked={form.isActive}
              onChange={(next) => setForm({ ...form, isActive: next })}
              hint="切ると、この当番は割り当てられなくなります。記録は残ります。"
            />
          </div>
        </Panel>
        <section className="sx-panel settings-editor-part" aria-label="順番">
          <div className="sx-panelhead">
            <h3>順番</h3>
            <div className="sx-panelhead-actions">
              <button
                type="button"
                className="btn btn-small btn-quiet"
                aria-expanded={openParts.order}
                onClick={() => setOpenParts({ ...openParts, order: !openParts.order })}
              >
                {openParts.order ? "たたむ" : "開く"}
              </button>
            </div>
          </div>
          {openParts.order && (
            <div className="sx-panelbody">
              <label>
                <input
                  type="checkbox"
                  checked={form.useRotation}
                  onChange={(e) => setForm({ ...form, useRotation: e.target.checked })}
                />{" "}
                順番に回して自動的に割り当てる
              </label>
              {form.useRotation && (
                <>
                  <fieldset className="settings-checks">
                    <legend>順番に回る顔ぶれ（この順に回ります）</legend>
                    {form.roster.map((personId, i) => (
                      <div
                        key={personId}
                        className="settings-row"
                        draggable
                        onDragStart={() => setDragPersonId(personId)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => {
                          if (dragPersonId) {
                            setForm({
                              ...form,
                              roster: movePerson(form.roster, dragPersonId, personId),
                            });
                          }
                          setDragPersonId(null);
                        }}
                      >
                        <span>
                          {i + 1}. {staff.find((s) => s.id === personId)?.name ?? personId}
                        </span>
                        <OrderButtons
                          name={staff.find((s) => s.id === personId)?.name ?? personId}
                          index={i}
                          count={form.roster.length}
                          onStep={(dir) => {
                            const other = form.roster[i + dir];
                            if (other) {
                              setForm({
                                ...form,
                                roster: movePerson(form.roster, personId, other),
                              });
                            }
                          }}
                        />
                        <button
                          className="btn btn-small btn-quiet"
                          type="button"
                          onClick={() =>
                            setForm({
                              ...form,
                              roster: form.roster.filter((p) => p !== personId),
                            })
                          }
                        >
                          外す
                        </button>
                      </div>
                    ))}
                    <label>
                      名前で探して追加{" "}
                      <input
                        aria-label="順番に追加する人を探す"
                        type="search"
                        value={rosterQuery}
                        onChange={(e) => setRosterQuery(e.target.value)}
                      />
                    </label>
                    {showCandidates ? (
                      <>
                        {candidates.map((s) => (
                          <div key={s.id} className="settings-row">
                            <span className="dim">{s.name}</span>
                            <button
                              className="btn btn-small"
                              type="button"
                              onClick={() => setForm({ ...form, roster: [...form.roster, s.id] })}
                            >
                              順番に追加
                            </button>
                          </div>
                        ))}
                        {candidates.length === 0 &&
                          (rosterQuery.trim() !== "" ? (
                            <p className="dim">その名前の教職員は、順番の候補にいません。</p>
                          ) : (
                            <p className="dim">順番に入っていない教職員はいません。</p>
                          ))}
                      </>
                    ) : (
                      <div>
                        <button
                          className="btn btn-small"
                          type="button"
                          onClick={() => setShowAllCandidates(true)}
                        >
                          全員から選ぶ
                        </button>
                      </div>
                    )}
                  </fieldset>
                  <label>
                    <input
                      type="checkbox"
                      checked={form.useWeekdays}
                      onChange={(e) => setForm({ ...form, useWeekdays: e.target.checked })}
                    />{" "}
                    交代する曜日を決める（決めない場合は、当番のある日ごとに1人ずつ進みます）
                  </label>
                  {form.useWeekdays && (
                    <fieldset className="settings-checks">
                      <legend>交代曜日</legend>
                      {WEEKDAYS.map((day) => (
                        <label key={day.code}>
                          <input
                            type="checkbox"
                            checked={form.weekdays.includes(day.code)}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                // The days stand in the order
                                // they were ticked in: a tick
                                // adds the day at the end, an
                                // untick takes it out. The
                                // order is not read away — a
                                // weekly duty takes the first
                                // day as the start of its week,
                                // so the stored order stands
                                // until a tick truly moves it.
                                weekdays: e.target.checked
                                  ? [...form.weekdays, day.code]
                                  : form.weekdays.filter((d) => d !== day.code),
                              })
                            }
                          />{" "}
                          {day.label}
                        </label>
                      ))}
                    </fieldset>
                  )}
                </>
              )}
            </div>
          )}
        </section>
        {form.targetGroupId === "" && (
          <section className="sx-panel settings-editor-part" aria-label="期間ごとの順番">
            <div className="sx-panelhead">
              <h3>期間ごとの順番</h3>
              <div className="sx-panelhead-actions">
                <button
                  type="button"
                  className="btn btn-small btn-quiet"
                  aria-expanded={openParts.periods}
                  onClick={() => setOpenParts({ ...openParts, periods: !openParts.periods })}
                >
                  {openParts.periods ? "たたむ" : "開く"}
                </button>
              </div>
            </div>
            {openParts.periods && (
              <div className="sx-panelbody">
                <DetailsNote summary="夏休みなど、期間ごとに別の順番（くじ引きの順）で回すときに使います。">
                  期間の初日はその順番の1番から始まり、期間が終わると通常の順番は休みの前の続きから再開します。期間の中でも土日・祝日・閉庁日には置きません。
                </DetailsNote>
                {form.periods.map((period, index) => (
                  <DutyPeriodEditor
                    key={period.id}
                    period={period}
                    staff={staff}
                    onChange={(next) =>
                      setForm({
                        ...form,
                        periods: form.periods.map((p, i) => (i === index ? next : p)),
                      })
                    }
                    onRemove={() =>
                      setForm({ ...form, periods: form.periods.filter((_, i) => i !== index) })
                    }
                  />
                ))}
                <div>
                  <button
                    className="btn btn-small"
                    type="button"
                    onClick={() =>
                      setForm({
                        ...form,
                        periods: [
                          ...form.periods,
                          {
                            id: newRowId("period"),
                            name: "",
                            startsOn: "",
                            endsOn: "",
                            personIds: [],
                            granularity: null,
                            sort: form.periods.length + 1,
                          },
                        ],
                      })
                    }
                  >
                    期間を追加
                  </button>
                </div>
              </div>
            )}
          </section>
        )}
        {editing && (
          <Panel title="削除">
            <div className="sx-panelbody settings-danger-zone">
              <div>
                {deleteButton(
                  `duty:${editing.id}`,
                  "削除",
                  async () => {
                    await api.deleteDutyDefinition({ id: editing.id });
                    setDuties((list) => list.filter((d) => d.id !== editing.id));
                    returnTo("add");
                    setFormOpen(false);
                  },
                  "削除すると、この当番の割当・交代の履歴・見送りの記録が全年度分すべて消えます。使うのをやめるだけなら、削除ではなく、編集で「使用中」を切って停止してください。",
                )}
              </div>
            </div>
          </Panel>
        )}
        <SaveBar
          dirty={dirty || editing === null}
          busy={busy}
          alwaysSave
          onCancel={reset}
          onSave={() => {
            void run(
              async () => {
                const saved = await api.upsertDutyDefinition({
                  id: form.id ?? newRowId("duty"),
                  name: form.name,
                  granularity: form.granularity,
                  applicablePeriod: form.applicablePeriod,
                  applicableStartsOn:
                    form.applicablePeriod === "custom_range" ? form.startsOn || null : null,
                  applicableEndsOn:
                    form.applicablePeriod === "custom_range" ? form.endsOn || null : null,
                  targetGroupId: form.targetGroupId || null,
                  sort: editing
                    ? editing.sort
                    : duties.reduce((max, d) => Math.max(max, d.sort), 0) + 1,
                  isActive: form.isActive,
                  rotation: form.useRotation
                    ? {
                        personIds: form.roster,
                        changeWeekdays: form.useWeekdays ? form.weekdays : null,
                      }
                    : null,
                  periods: form.periods,
                });
                setDuties((list) =>
                  [...list.filter((d) => d.id !== saved.id), saved].sort((a, b) => a.sort - b.sort),
                );
              },
              () => setFormOpen(false),
            );
          }}
          saveLabel="当番を保存"
        />
      </section>
    );
  }

  return (
    <div ref={listRef}>
      <ScreenHead eyebrow="設定 / 当番" title="当番と順番" />
      <Panel
        title="登録済みの当番"
        count={`${duties.length}件`}
        actions={
          <ReorderToggle
            active={reordering}
            onToggle={() => setReordering((r) => !r)}
            disabled={busy}
          />
        }
      >
        {duties.length === 0 ? (
          <div className="sx-panelbody">
            <EmptyState>まだ当番がありません。「当番を追加」から作ります。</EmptyState>
          </div>
        ) : (
          <div className="sx-tablewrap">
            <table className="settings-table sx-table">
              <thead>
                <tr>
                  <th scope="col">名前</th>
                  <th scope="col">書く単位</th>
                  <th scope="col">適用期間</th>
                  <th scope="col">順番に回す</th>
                  <th scope="col">状態</th>
                  {reordering && <th scope="col">並び</th>}
                  <th scope="col" aria-label="操作" />
                </tr>
              </thead>
              <tbody>
                {duties.map((duty, index) => (
                  <tr
                    key={duty.id}
                    draggable={reordering}
                    onDragStart={() => setDragId(duty.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragId) move(dragId, duty.id);
                      setDragId(null);
                    }}
                    onClick={() => {
                      if (!reordering) openForm(duty);
                    }}
                  >
                    <td className="sx-cell-name">{duty.name}</td>
                    <td className="settings-nowrap" data-label="書く単位">
                      {GRANULARITY_LABELS[duty.granularity] ?? duty.granularity}
                    </td>
                    <td className="settings-nowrap" data-label="適用期間">
                      {DUTY_PERIOD_LABELS[duty.applicablePeriod] ?? duty.applicablePeriod}
                    </td>
                    <td data-label="順番に回す">
                      {duty.rotation
                        ? duty.rotation.personIds
                            .map((id) => staff.find((s) => s.id === id)?.name ?? id)
                            .join(" → ")
                        : "設定なし"}
                    </td>
                    <td className="settings-nowrap" data-label="状態">
                      {duty.isActive === false ? (
                        <Tag tone="off">停止中</Tag>
                      ) : (
                        <Tag tone="on">使用中</Tag>
                      )}
                    </td>
                    {reordering && (
                      <td className="settings-nowrap">
                        <OrderButtons
                          name={duty.name}
                          index={index}
                          count={duties.length}
                          disabled={busy}
                          onStep={(dir) => stepDuty(duty, dir)}
                        />
                      </td>
                    )}
                    <td className="sx-cell-actions">
                      <button
                        type="button"
                        className="btn btn-small"
                        data-focus-key={`edit:${duty.id}`}
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          openForm(duty);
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
          当番を追加
        </button>
      </div>
    </div>
  );
}

/**
 * One season's editor (Issue #215): its name, its dates, the
 * unit it turns in (its own, or the duty's), and its roster in
 * order — the season's lottery order, searched and added like
 * the normal rotation's.
 */
function DutyPeriodEditor({
  period,
  staff,
  onChange,
  onRemove,
}: {
  period: DutyPeriodData;
  staff: SectionCtx["bootstrap"]["masters"]["staff"];
  onChange: (next: DutyPeriodData) => void;
  onRemove: () => void;
}) {
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const moveInRoster = (fromId: string, toId: string): string[] => {
    const fromIndex = period.personIds.indexOf(fromId);
    const toIndex = period.personIds.indexOf(toId);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return period.personIds;
    const next = [...period.personIds];
    const [moved] = next.splice(fromIndex, 1);
    if (!moved) return period.personIds;
    next.splice(toIndex, 0, moved);
    return next;
  };
  const candidates = staff.filter(
    (s) =>
      !period.personIds.includes(s.id) &&
      (query.trim() === "" || (s.name ?? "").includes(query.trim())),
  );
  // The candidates stand hidden until a name is typed or
  // 全員から選ぶ is pressed, as in the rotation's roster
  // (Issue #238, 論点3).
  const showCandidates = query.trim() !== "" || showAll;
  return (
    <div className="settings-subeditor">
      <label>
        期間の名前{" "}
        <input
          aria-label="期間の名前"
          value={period.name}
          onChange={(e) => onChange({ ...period, name: e.target.value })}
        />
      </label>
      <label>
        開始日{" "}
        <input
          aria-label="期間の開始日"
          type="date"
          value={period.startsOn}
          onChange={(e) => onChange({ ...period, startsOn: e.target.value })}
        />
      </label>
      <label>
        終了日{" "}
        <input
          aria-label="期間の終了日"
          type="date"
          value={period.endsOn}
          onChange={(e) => onChange({ ...period, endsOn: e.target.value })}
        />
      </label>
      <label>
        この期間の書く単位{" "}
        <select
          aria-label="期間の書く単位"
          value={period.granularity ?? ""}
          onChange={(e) =>
            onChange({ ...period, granularity: e.target.value === "" ? null : e.target.value })
          }
        >
          <option value="">当番の単位に従う</option>
          <option value="day">日ごと（1日1人）</option>
          <option value="am_pm">午前・午後</option>
        </select>
      </label>
      <p className="dim">この期間の順番（この順に回ります）</p>
      {period.personIds.map((personId, i) => (
        <div key={personId} className="settings-row">
          <span>
            {i + 1}. {staff.find((s) => s.id === personId)?.name ?? personId}
          </span>
          <OrderButtons
            name={staff.find((s) => s.id === personId)?.name ?? personId}
            index={i}
            count={period.personIds.length}
            onStep={(dir) => {
              const other = period.personIds[i + dir];
              if (other) onChange({ ...period, personIds: moveInRoster(personId, other) });
            }}
          />
          <button
            className="btn btn-small btn-quiet"
            type="button"
            onClick={() =>
              onChange({ ...period, personIds: period.personIds.filter((p) => p !== personId) })
            }
          >
            外す
          </button>
        </div>
      ))}
      <label>
        名前で探して追加{" "}
        <input
          aria-label="期間の順番に追加する人を探す"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      {showCandidates ? (
        <>
          {candidates.map((s) => (
            <div key={s.id} className="settings-row">
              <span className="dim">{s.name}</span>
              <button
                className="btn btn-small"
                type="button"
                onClick={() => onChange({ ...period, personIds: [...period.personIds, s.id] })}
              >
                この期間に追加
              </button>
            </div>
          ))}
          {candidates.length === 0 && (
            <p className="dim">
              {query.trim() !== ""
                ? "その名前の教職員は、この期間の順番の外にはいません。"
                : "この期間の順番に入っていない教職員はいません。"}
            </p>
          )}
        </>
      ) : (
        <div>
          <button className="btn btn-small" type="button" onClick={() => setShowAll(true)}>
            全員から選ぶ
          </button>
        </div>
      )}
      <div>
        <button className="btn btn-small btn-quiet" type="button" onClick={onRemove}>
          この期間を消す
        </button>
      </div>
    </div>
  );
}
