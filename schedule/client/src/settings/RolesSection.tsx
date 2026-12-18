import { useCallback, useEffect, useState } from "react";
import { NavIcon } from "../NavIcon";
import type { MasterEntry, RoleReassignmentCandidateData } from "../types";
import {
  DetailsNote,
  OrderButtons,
  ReorderToggle,
  SharedMasterNote,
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

/**
 * The roles screen (Issue #204): the school's posts （役職） —
 * 教務主任， 学年主任 and their kin — kept as a platform master
 * in the 当番 group (Issue #237), in the table-and-editor
 * shape of the leave slots screen. A role carries its name,
 * its short form
 * （略称）, its order and whether it is in force; retiring a
 * role (使用中を外す) takes it out of the input's choices
 * while the rows naming it keep reading. Under the role, its
 * assignments say who holds it over which period — several
 * holders, and one person holding several posts, are both
 * ordinary.
 *
 * When an assignment change leaves a future absence pointing
 * at someone who no longer holds the role on its day, the
 * screen offers the re-assignment (Araki's decisions B and G):
 * the past is never offered, the future starts tomorrow, and
 * only the rows the admin chooses are re-pointed — each as an
 * ordinary absence update, so the change record is the
 * absence's own.
 *
 * The editing is its own full-width screen (Issue #238):
 * the list steps aside while a post is open, and the post's
 * own fields and its holders stand in separate tabs, each
 * with its one save button, so it is plain which button
 * saves what. The re-assignment confirmation stands under
 * the editor as well as under the list, so a holder change
 * saved in the editor offers it on the spot; and saving the
 * post itself keeps the editor open, so an assignment typed
 * in the holders tab is never thrown away unseen (the
 * #238 review's two must-fixes).
 *
 * Issue #249 puts the screen on the shared parts: the list
 * in one panel, the editor's tabs over panels, the shared
 * save bar under the post's own fields, and the list return
 * behind useListReturn.
 */
type RoleRecord = MasterEntry;

function text(record: RoleRecord, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}
function num(record: RoleRecord, key: string): number {
  const value = record[key];
  return typeof value === "number" ? value : 0;
}

interface RoleForm {
  id: string | null;
  revision: number;
  name: string;
  shortName: string;
  active: boolean;
}

interface AssignmentForm {
  id: string | null;
  revision: number;
  staffId: string;
  fromDate: string;
  /** "" while the assignment runs (stored as null). */
  toDate: string;
}

export function RolesSection({ ctx }: { ctx: SectionCtx }) {
  const { masters, setMasters, api, run, busy, deleteButton, setNotice } = ctx;
  const [dragId, setDragId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [form, setForm] = useState<RoleForm | null>(null);
  const [tab, setTab] = useState<"role" | "holders">("role");
  const [assignmentForm, setAssignmentForm] = useState<AssignmentForm | null>(null);
  const [candidates, setCandidates] = useState<RoleReassignmentCandidateData[] | null>(null);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const { listRef, leaveList, returnTo } = useListReturn(form !== null);

  const rows: RoleRecord[] = [...((masters?.role ?? []) as RoleRecord[])].sort(
    (a, b) => num(a, "sortOrder") - num(b, "sortOrder"),
  );
  const assignments: RoleRecord[] = (masters?.role_assignment ?? []) as RoleRecord[];
  const staff = (masters?.staff ?? []) as RoleRecord[];
  const editing = rows.find((r) => r["id"] === form?.id) ?? null;
  const roleAssignments = editing
    ? assignments
        .filter((a) => text(a, "roleId") === editing["id"])
        .sort((a, b) => text(a, "fromDate").localeCompare(text(b, "fromDate")))
    : [];

  const staffName = (staffId: string) =>
    staff.find((s) => s["id"] === staffId)?.["name"] ?? staffId;

  const refresh = async () => {
    setMasters(await api.getMasters());
  };

  const loadCandidates = useCallback(async () => {
    try {
      const result = await api.getRoleReassignments();
      setCandidates(result.candidates);
      setPicks((current) => {
        const next: Record<string, string> = {};
        for (const candidate of result.candidates) {
          const kept = current[candidate.absenceId];
          next[candidate.absenceId] =
            kept && candidate.candidateStaffIds.includes(kept)
              ? kept
              : (candidate.candidateStaffIds[0] ?? "");
        }
        return next;
      });
    } catch {
      // The confirmation is an offer, not a gate: a failed read
      // leaves the section usable and the panel simply absent.
      setCandidates(null);
    }
  }, [api]);

  useEffect(() => {
    void loadCandidates();
  }, [loadCandidates]);

  const openForm = (record: RoleRecord | null) => {
    setAssignmentForm(null);
    setTab("role");
    leaveList(record ? `edit:${record["id"] as string}` : "add");
    setForm(
      record
        ? {
            id: record["id"] as string,
            revision: num(record, "revision"),
            name: text(record, "name"),
            shortName: text(record, "shortName"),
            active: record["active"] !== false,
          }
        : { id: null, revision: 1, name: "", shortName: "", active: true },
    );
  };

  const closeForm = () => {
    setForm(null);
    setAssignmentForm(null);
  };

  const openAssignmentForm = (record: RoleRecord | null) =>
    setAssignmentForm(
      record
        ? {
            id: record["id"] as string,
            revision: num(record, "revision"),
            staffId: text(record, "staffId"),
            fromDate: text(record, "fromDate"),
            toDate: text(record, "toDate"),
          }
        : {
            id: null,
            revision: 1,
            staffId: (staff[0]?.["id"] as string) ?? "",
            fromDate: "",
            toDate: "",
          },
    );

  const recordOf = (f: RoleForm, sortOrder: number): Record<string, unknown> => ({
    id: f.id ?? newRowId("role"),
    name: f.name.trim(),
    shortName: f.shortName.trim(),
    sortOrder,
    active: f.active,
    ...(f.id !== null ? { revision: f.revision } : {}),
  });

  const saveOrder = (reordered: RoleRecord[]) =>
    void run(async () => {
      for (const [i, row] of reordered.entries()) {
        const sortOrder = (i + 1) * 10;
        if (num(row, "sortOrder") === sortOrder) continue;
        await api.updateMaster({
          kind: "role",
          id: row["id"] as string,
          record: { ...row, sortOrder },
        });
      }
      await refresh();
    });

  const moveTo = (fromId: string, toId: string) => {
    const fromIndex = rows.findIndex((s) => s["id"] === fromId);
    const toIndex = rows.findIndex((s) => s["id"] === toId);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
    const reordered = [...rows];
    const [moved] = reordered.splice(fromIndex, 1);
    if (!moved) return;
    reordered.splice(toIndex, 0, moved);
    saveOrder(reordered);
  };

  const move = (record: RoleRecord, dir: -1 | 1) => {
    const index = rows.findIndex((s) => s["id"] === record["id"]);
    const neighbour = rows[index + dir];
    if (index < 0 || !neighbour) return;
    moveTo(record["id"] as string, neighbour["id"] as string);
  };

  const applyPicks = () =>
    void run(async () => {
      const changes = (candidates ?? [])
        .filter((c) => picks[c.absenceId])
        .map((c) => ({
          absenceId: c.absenceId,
          revision: c.revision,
          toStaffId: picks[c.absenceId] as string,
        }));
      if (changes.length === 0) return;
      const result = await api.applyRoleReassignments({ changes });
      await refresh();
      await loadCandidates();
      if (result.failed.length > 0) {
        setNotice(
          `${result.applied.length}件を付け替えました。${result.failed.length}件は付け替えできませんでした（ほかの人が先に変更した可能性があります）。`,
        );
      } else {
        setNotice(`${result.applied.length}件を付け替えました`);
      }
    });

  // The re-assignment confirmation (Issue #204, decisions B
  // and G) stands on both screens: under the list, and under
  // the editor, where a holder change is actually saved — the
  // #238 review found it missing there, so the admin only
  // noticed after going back to the list.
  const reassignmentPanel = candidates !== null && candidates.length > 0 && (
    <section className="sx-panel" aria-label="付け替えの確認">
      <div className="sx-panelhead">
        <h3>付け替えの確認</h3>
      </div>
      <div className="sx-panelbody">
        <p className="dim">
          担当者が変わった役職で登録された、明日以降の不在があります。付け替える行と、新しい担当者を選んでください。過去の行は変わりません。
        </p>
      </div>
      <div className="sx-tablewrap">
        <table className="settings-table sx-table">
          <thead>
            <tr>
              <th scope="col">日付</th>
              <th scope="col">役職</th>
              <th scope="col">件名</th>
              <th scope="col">今の担当</th>
              <th scope="col">付け替え先</th>
            </tr>
          </thead>
          <tbody>
            {candidates.map((candidate) => (
              <tr key={candidate.absenceId}>
                <td className="settings-nowrap">
                  {candidate.fromDate}
                  {candidate.toDate !== candidate.fromDate ? `〜${candidate.toDate}` : ""}
                </td>
                <td>
                  {rows.find((r) => r["id"] === candidate.roleId)?.["name"] ?? candidate.roleId}
                </td>
                <td>{candidate.purpose ?? ""}</td>
                <td>{staffName(candidate.fromStaffId)}</td>
                <td>
                  <select
                    aria-label="付け替え先"
                    value={picks[candidate.absenceId] ?? ""}
                    onChange={(e) =>
                      setPicks((current) => ({
                        ...current,
                        [candidate.absenceId]: e.target.value,
                      }))
                    }
                  >
                    <option value="">付け替えない</option>
                    {candidate.candidateStaffIds.map((staffId) => (
                      <option key={staffId} value={staffId}>
                        {staffName(staffId)}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="sx-panelbody">
        <div className="settings-row">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !candidates.some((c) => picks[c.absenceId])}
            onClick={applyPicks}
          >
            選んだ行を付け替える
          </button>
        </div>
      </div>
    </section>
  );

  if (form) {
    const roleDirty =
      editing === null ||
      form.name !== text(editing, "name") ||
      form.shortName !== text(editing, "shortName") ||
      form.active !== (editing["active"] !== false);
    const resetRole = () => {
      if (editing) {
        setForm({
          id: editing["id"] as string,
          revision: num(editing, "revision"),
          name: text(editing, "name"),
          shortName: text(editing, "shortName"),
          active: editing["active"] !== false,
        });
      } else {
        setForm({ id: null, revision: 1, name: "", shortName: "", active: true });
      }
    };
    return (
      <div>
        <section
          className="settings-editor settings-editor-wide settings-form sx-editor"
          aria-label="役職の編集"
        >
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
            eyebrow="設定 / 当番"
            title={editing ? `${text(editing, "name")}を直す` : "役職を追加"}
          />
          {editing && (
            <div className="settings-tabs" role="tablist" aria-label="役職の編集の切り替え">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "role"}
                className="settings-tab"
                onClick={() => setTab("role")}
              >
                役職の内容
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "holders"}
                className="settings-tab"
                onClick={() => setTab("holders")}
              >
                担当者
              </button>
            </div>
          )}
          {(!editing || tab === "role") && (
            <>
              <Panel title="役職の内容">
                <div className="sx-panelbody">
                  <Fields>
                    <Field label="名前" required>
                      {({ id, describedBy }) => (
                        <input
                          id={id}
                          aria-describedby={describedBy}
                          aria-label="役職の名前"
                          value={form.name}
                          onChange={(e) => setForm({ ...form, name: e.target.value })}
                        />
                      )}
                    </Field>
                    <Field label="略称">
                      {({ id, describedBy }) => (
                        <input
                          id={id}
                          aria-describedby={describedBy}
                          aria-label="役職の略称"
                          value={form.shortName}
                          onChange={(e) => setForm({ ...form, shortName: e.target.value })}
                        />
                      )}
                    </Field>
                  </Fields>
                  <Switch
                    label="使用中"
                    checked={form.active}
                    onChange={(next) => setForm({ ...form, active: next })}
                    hint="外すと入力の選択肢から消えます。"
                  />
                </div>
              </Panel>
              {editing && (
                <Panel title="削除">
                  <div className="sx-panelbody settings-danger-zone">
                    <div>
                      {deleteButton(
                        `role:${editing["id"] as string}`,
                        "削除",
                        async () => {
                          await api.deleteMaster({
                            kind: "role",
                            id: editing["id"] as string,
                            revision: num(editing, "revision"),
                          });
                          await refresh();
                          returnTo("add");
                          setForm(null);
                        },
                        "担当者の結び付きや不在・予定で使われている役職は削除できません。選択肢から消すだけなら「使用中」を外してください。",
                      )}
                    </div>
                  </div>
                </Panel>
              )}
              <SaveBar
                dirty={roleDirty}
                busy={busy}
                alwaysSave
                onCancel={resetRole}
                onSave={() =>
                  void run(async () => {
                    // Saving the post keeps the editor open
                    // (the #238 review's must-fix): closing
                    // it here silently threw away an
                    // assignment typed in the holders tab.
                    // The form is rebuilt from the saved row
                    // so its revision is the stored one, and
                    // the assignment form is left as it
                    // stands.
                    let savedId = form.id;
                    if (form.id === null) {
                      const sortOrder =
                        rows.length > 0 ? num(rows[rows.length - 1]!, "sortOrder") + 10 : 10;
                      const record = recordOf(form, sortOrder);
                      savedId = record["id"] as string;
                      await api.createMaster({
                        kind: "role",
                        record,
                      });
                    } else {
                      const current = rows.find((r) => r["id"] === form.id);
                      await api.updateMaster({
                        kind: "role",
                        id: form.id,
                        record: recordOf(form, current ? num(current, "sortOrder") : 0),
                      });
                    }
                    const fresh = await api.getMasters();
                    setMasters(fresh);
                    await loadCandidates();
                    const saved = ((fresh?.role ?? []) as RoleRecord[]).find(
                      (r) => r["id"] === savedId,
                    );
                    if (saved) {
                      setForm({
                        id: saved["id"] as string,
                        revision: num(saved, "revision"),
                        name: text(saved, "name"),
                        shortName: text(saved, "shortName"),
                        active: saved["active"] !== false,
                      });
                    } else if (savedId !== null) {
                      setForm({ ...form, id: savedId });
                    }
                    setNotice("役職を保存しました");
                  })
                }
                saveLabel="役職を保存"
              />
            </>
          )}
          {editing && tab === "holders" && (
            <Panel title="担当者">
              <div className="sx-panelbody">
                <p className="dim">
                  この役職を担当する人と、その期間です。複数人でも、1人が複数の役職でもかまいません。期間の終わりが空欄の間は続きます。
                </p>
                <ul className="settings-assignment-list">
                  {roleAssignments.map((assignment) => (
                    <li key={assignment["id"] as string}>
                      <span>
                        {staffName(text(assignment, "staffId"))}（{text(assignment, "fromDate")}〜
                        {text(assignment, "toDate") || "未定"}）
                      </span>
                      <button
                        type="button"
                        className="btn btn-small"
                        disabled={busy}
                        onClick={() => openAssignmentForm(assignment)}
                      >
                        編集
                      </button>
                      {deleteButton(
                        `role-assignment:${assignment["id"] as string}`,
                        "削除",
                        async () => {
                          await api.deleteMaster({
                            kind: "role_assignment",
                            id: assignment["id"] as string,
                            revision: num(assignment, "revision"),
                          });
                          await refresh();
                          await loadCandidates();
                        },
                      )}
                    </li>
                  ))}
                </ul>
                {assignmentForm === null && (
                  <div>
                    <button
                      type="button"
                      className="btn btn-small"
                      disabled={busy}
                      onClick={() => openAssignmentForm(null)}
                    >
                      担当者を追加
                    </button>
                  </div>
                )}
                {assignmentForm && (
                  <div className="settings-form settings-subeditor">
                    <Fields>
                      <Field label="担当する人" required>
                        {({ id, describedBy }) => (
                          <select
                            id={id}
                            aria-describedby={describedBy}
                            aria-label="担当する人"
                            value={assignmentForm.staffId}
                            onChange={(e) =>
                              setAssignmentForm({ ...assignmentForm, staffId: e.target.value })
                            }
                          >
                            {staff.map((s) => (
                              <option key={s["id"] as string} value={s["id"] as string}>
                                {text(s, "name")}
                              </option>
                            ))}
                          </select>
                        )}
                      </Field>
                      <Field label="開始日" required>
                        {({ id, describedBy }) => (
                          <input
                            id={id}
                            aria-describedby={describedBy}
                            aria-label="開始日"
                            type="date"
                            value={assignmentForm.fromDate}
                            onChange={(e) =>
                              setAssignmentForm({ ...assignmentForm, fromDate: e.target.value })
                            }
                          />
                        )}
                      </Field>
                      <Field label="終了日" hint="空欄なら継続します。">
                        {({ id, describedBy }) => (
                          <input
                            id={id}
                            aria-describedby={describedBy}
                            aria-label="終了日"
                            type="date"
                            value={assignmentForm.toDate}
                            onChange={(e) =>
                              setAssignmentForm({ ...assignmentForm, toDate: e.target.value })
                            }
                          />
                        )}
                      </Field>
                    </Fields>
                    <div className="settings-editor-foot">
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={busy || !assignmentForm.staffId || !assignmentForm.fromDate}
                        onClick={() =>
                          void run(
                            async () => {
                              const record: Record<string, unknown> = {
                                id: assignmentForm.id ?? newRowId("roleassign"),
                                roleId: editing["id"] as string,
                                staffId: assignmentForm.staffId,
                                fromDate: assignmentForm.fromDate,
                                toDate: assignmentForm.toDate || null,
                                ...(assignmentForm.id !== null
                                  ? { revision: assignmentForm.revision }
                                  : {}),
                              };
                              if (assignmentForm.id === null) {
                                await api.createMaster({ kind: "role_assignment", record });
                              } else {
                                await api.updateMaster({
                                  kind: "role_assignment",
                                  id: assignmentForm.id,
                                  record,
                                });
                              }
                              await refresh();
                              await loadCandidates();
                            },
                            () => setAssignmentForm(null),
                          )
                        }
                      >
                        担当者を保存
                      </button>
                      <button
                        className="btn"
                        type="button"
                        disabled={busy}
                        onClick={() => setAssignmentForm(null)}
                      >
                        やめる
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </Panel>
          )}
        </section>
        {reassignmentPanel}
      </div>
    );
  }

  return (
    <div ref={listRef}>
      <ScreenHead eyebrow="設定 / 当番" title="役職" />
      <SharedMasterNote />
      <DetailsNote summary="学校の役職です（例：教務主任、学年主任）。">
        職員動静の入力で、名前のほかに役職でも登録できるようになります。役職で登録すると、その日の担当者が参加者として選ばれ、不在として数えられます。並び順は、入力で役職が出る順を決めます。
      </DetailsNote>
      <Panel
        title="登録済みの役職"
        count={`${rows.length}件`}
        actions={
          <ReorderToggle
            active={reordering}
            onToggle={() => setReordering((r) => !r)}
            disabled={busy}
          />
        }
      >
        {rows.length === 0 ? (
          <div className="sx-panelbody">
            <EmptyState>
              役職はまだ登録されていません。「役職を追加」から登録してください。
            </EmptyState>
          </div>
        ) : (
          <div className="settings-table-wrap sx-tablewrap">
            <table className="settings-table sx-table">
              <thead>
                <tr>
                  <th scope="col">名前</th>
                  <th scope="col">略称</th>
                  <th scope="col">担当者</th>
                  {reordering && <th scope="col">並び</th>}
                  <th scope="col">状態</th>
                  <th scope="col" aria-label="操作" />
                </tr>
              </thead>
              <tbody>
                {rows.map((record, index) => (
                  <tr
                    key={record["id"] as string}
                    aria-selected={false}
                    draggable={reordering}
                    onDragStart={() => setDragId(record["id"] as string)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragId) moveTo(dragId, record["id"] as string);
                      setDragId(null);
                    }}
                    onClick={() => openForm(record)}
                  >
                    <td className="sx-cell-name">{text(record, "name")}</td>
                    <td className="settings-nowrap" data-label="略称">
                      {text(record, "shortName")}
                    </td>
                    <td data-label="担当者">
                      {assignments
                        .filter((a) => text(a, "roleId") === record["id"])
                        .map((a) => staffName(text(a, "staffId")))
                        .join("・") || "（なし）"}
                    </td>
                    {reordering && (
                      <td className="settings-nowrap">
                        <OrderButtons
                          name={text(record, "name")}
                          index={index}
                          count={rows.length}
                          disabled={busy}
                          onStep={(dir) => move(record, dir)}
                        />
                      </td>
                    )}
                    <td className="settings-nowrap" data-label="状態">
                      {record["active"] === false ? (
                        <Tag tone="off">停止中</Tag>
                      ) : (
                        <Tag tone="on">使用中</Tag>
                      )}
                    </td>
                    <td className="sx-cell-actions">
                      <button
                        type="button"
                        className="btn btn-small"
                        data-focus-key={`edit:${record["id"] as string}`}
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          openForm(record);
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
          className="btn btn-primary"
          type="button"
          data-focus-key="add"
          disabled={busy}
          onClick={() => openForm(null)}
        >
          <NavIcon name="plus" />
          役職を追加
        </button>
      </div>
      {reassignmentPanel}
    </div>
  );
}
