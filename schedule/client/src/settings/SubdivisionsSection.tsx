import { useState } from "react";
import type { AbsenceSubdivisionData } from "../types";
import { ABSENCE_KINDS, newRowId, Section, type SectionCtx } from "./shared";

/**
 * The absence subdivisions (Issue #84): the school's own
 * classifications under the fixed absence kinds — 年休・特休
 * under 休暇， and any the school adds under the other kinds.
 * The definitions live in the platform (Issue #25); this section
 * maintains them through the relay actions, which are the
 * Admin's alone (school.admin), and what is saved here is what
 * the absence modal and the quick-entry popover offer, through
 * the bootstrap the App reads again after every save.
 *
 * Each classification carries its own display order within its
 * kind (Issue #91): the platform returns the definitions by
 * kind, then that order, and the modal offers them in it. The
 * 上へ・下へ buttons move a row within its kind and rewrite
 * the kind's orders as steps of ten, so a move is one save per
 * row whose number changed. A key is chosen only when a
 * classification is added: absences name their classification
 * by its key, so the platform cannot move a key a record
 * already uses, and the form never offers to change an existing
 * one (only the name is editable). Deleting a classification
 * an absence still uses is the platform's call to refuse; the
 * refusal arrives as a wording the panel's error line can show
 * as-is.
 */
export function SubdivisionsSection({ ctx }: { ctx: SectionCtx }) {
  const { subdivisions, setSubdivisions, api, run, busy, deleteButton, setNotice } = ctx;
  const [form, setForm] = useState<{
    id: string | null;
    code: string;
    revision: number;
    key: string;
    label: string;
  } | null>(null);

  const refresh = async () => {
    const { items } = await api.getSubdivisions();
    setSubdivisions(items);
  };

  /** Moves a classification one step within its kind (Issue
   *  #91): the kind's rows are renumbered in steps of ten in
   *  their new order, and every row whose number changed is
   *  saved, so the stored order and the shown order cannot
   *  drift apart even if two rows shared a number. A save that
   *  fails part-way leaves the rows before it already saved,
   *  with new revisions, so the list is read back on failure
   *  too (Issue #98): the screen then shows what is actually
   *  stored, and the next move works on the stored revisions
   *  instead of failing the same way again. Those rows are
   *  stored all the same, so the run also asks for the reload
   *  behind the panel on failure (Issue #108): the absence
   *  modal's choices come from the bootstrap, and without the
   *  reload they would keep the order from before the move
   *  until the next save or a reopen. */
  const move = (rows: AbsenceSubdivisionData[], record: AbsenceSubdivisionData, dir: -1 | 1) =>
    void run(
      async () => {
        const index = rows.findIndex((s) => s.id === record.id);
        const target = index + dir;
        if (index < 0 || target < 0 || target >= rows.length) return;
        const reordered = [...rows];
        const [moved] = reordered.splice(index, 1);
        if (!moved) return;
        reordered.splice(target, 0, moved);
        try {
          for (const [i, row] of reordered.entries()) {
            const sort = (i + 1) * 10;
            if (row.sort === sort) continue;
            await api.updateSubdivision({
              id: row.id,
              record: {
                id: row.id,
                code: row.code,
                key: row.key,
                label: row.label,
                revision: row.revision,
                sort,
              },
            });
          }
        } catch (cause) {
          // Read the list back so the screen returns to the
          // saved state (Issue #98). A re-read that itself
          // fails must not hide the original error, so its
          // failure is dropped here and the save's error is
          // the one the panel's error line shows.
          await refresh().catch(() => undefined);
          throw cause;
        }
        await refresh();
      },
      undefined,
      "save",
      { reloadOnFailure: true },
    );

  const openForm = (code: string, record: AbsenceSubdivisionData | null) =>
    setForm({
      id: record?.id ?? null,
      code,
      revision: record?.revision ?? 1,
      key: record?.key ?? "",
      label: record?.label ?? "",
    });

  return (
    <Section title="休暇分類（不在の分類）">
      <p className="dim">
        不在の分類は共通基盤の定義です。並びは種類ごとに付けた順番で決まり、モーダルの選択肢もこの順に出ます。「上へ」「下へ」で順番を変えられます。キーは追加のときに決めるもので、あとから変更はできません（名前は変更できます）。
      </p>
      {ABSENCE_KINDS.map((kind) => {
        const rows = (subdivisions ?? []).filter((s) => s.code === kind.code);
        return (
          <div key={kind.code}>
            <h4>{kind.label}</h4>
            <ul className="settings-list">
              {rows.map((record, index) => (
                <li key={record.id}>
                  <span>
                    {record.label}（キー：{record.key}）
                  </span>{" "}
                  <button
                    className="btn btn-small"
                    type="button"
                    disabled={busy || index === 0}
                    onClick={() => move(rows, record, -1)}
                  >
                    上へ
                  </button>{" "}
                  <button
                    className="btn btn-small"
                    type="button"
                    disabled={busy || index === rows.length - 1}
                    onClick={() => move(rows, record, 1)}
                  >
                    下へ
                  </button>{" "}
                  <button
                    className="btn btn-small"
                    type="button"
                    disabled={busy}
                    onClick={() => openForm(kind.code, record)}
                  >
                    編集
                  </button>{" "}
                  {deleteButton(
                    `subdivision:${record.id}`,
                    "削除",
                    async () => {
                      await api.deleteSubdivision({ id: record.id, revision: record.revision });
                      await refresh();
                    },
                    "使っている不在がある分類は削除できません。",
                  )}
                </li>
              ))}
            </ul>
            {form === null && (
              <button
                className="btn btn-small"
                type="button"
                disabled={busy}
                onClick={() => openForm(kind.code, null)}
              >
                {kind.label}の分類を追加
              </button>
            )}
            {kind.code === "leave" && (
              <>
                {" "}
                <button
                  className="btn btn-small"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const { items } = await api.applyDefaultSubdivisions();
                      await refresh();
                      setNotice(
                        items.length > 0
                          ? `既定の休暇分類を${items.length}件入れました`
                          : "既定の休暇分類はすでに入っています",
                      );
                    })
                  }
                >
                  既定の休暇分類を入れる
                </button>
              </>
            )}
          </div>
        );
      })}
      {form && (
        <div className="settings-form">
          <label>
            名前{" "}
            <input
              aria-label="分類の名前"
              value={form.label}
              onChange={(e) => setForm({ ...form, label: e.target.value })}
            />
          </label>
          <label>
            キー{" "}
            <input
              aria-label="分類のキー"
              value={form.key}
              disabled={form.id !== null}
              onChange={(e) => setForm({ ...form, key: e.target.value })}
            />
          </label>
          <div className="settings-row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() =>
                void run(
                  async () => {
                    if (form.id === null) {
                      await api.createSubdivision({
                        record: {
                          id: newRowId("subdiv"),
                          code: form.code,
                          key: form.key,
                          label: form.label,
                        },
                      });
                    } else {
                      await api.updateSubdivision({
                        id: form.id,
                        record: {
                          id: form.id,
                          code: form.code,
                          key: form.key,
                          label: form.label,
                          revision: form.revision,
                        },
                      });
                    }
                    await refresh();
                  },
                  () => setForm(null),
                )
              }
            >
              分類を保存
            </button>
            <button className="btn" type="button" disabled={busy} onClick={() => setForm(null)}>
              やめる
            </button>
          </div>
        </div>
      )}
    </Section>
  );
}
