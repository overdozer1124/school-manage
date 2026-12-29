import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { UnauthorizedError, type ScheduleApi } from "./api";
import { isCommitEnter } from "./cells";
import { entryNarrowRef } from "./entryNarrow";
import { dayLabel, formatIssuedAt, localToday } from "./lib";
import { RosterChecklist, rosterMatches } from "./RosterChecklist";
import { useDialogFocus } from "./useDialogFocus";
import type {
  BootstrapData,
  DeadlineTaskData,
  TaskData,
  TaskProgressData,
  TaskRosterData,
} from "./types";

/**
 * The members' tasks on the screen (Issue #380, ODN's decisions of
 * 2026-12-28).
 *
 * - TasksPanel is each member's own list — their personal tasks
 *   and the shared ones, in deadline order — where tasks are
 *   registered, changed and marked finished. The registrant of a
 *   shared task (and the Admin) opens everyone's completion there.
 *   A shared task may be narrowed to some members (Issue #394);
 *   choosing nobody leaves it everyone's.
 * - DeadlineTaskLine is a task's line in the 〆切 column of a staff
 *   table, and of the staff-room board (only the tasks shared with
 *   everyone).
 *
 * What a reader may see is the server's to judge: another member's
 * personal task, a task narrowed to others, and other members'
 * completions are never sent.
 */

const SCOPE_LABELS: Record<TaskData["scope"], string> = {
  personal: "自分のタスク",
  shared: "共通タスク",
};

function errorText(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

/** Whether a deadline has passed: a timed one at its minute, one
 *  that names the day alone when the day is over. */
export function isPastDue(
  task: Pick<TaskData, "dueDate" | "dueTime">,
  now: Date = new Date(),
): boolean {
  const today = localToday(now);
  if (task.dueDate !== today) return task.dueDate < today;
  if (task.dueTime === null) return false;
  const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  return task.dueTime < time;
}

function dueText(task: Pick<TaskData, "dueDate" | "dueTime">): string {
  const year = task.dueDate.slice(0, 4);
  return `${year}年${dayLabel(task.dueDate)}${task.dueTime ? ` ${task.dueTime}` : ""}まで`;
}

/** One task in a 〆切 cell. With onOpen it opens the task in the
 *  list; the board's lines have nothing to press. */
export function DeadlineTaskLine({
  task,
  onOpen,
}: {
  task: DeadlineTaskData;
  onOpen?: ((id: string) => void) | undefined;
}) {
  const personal = task.scope === "personal";
  const content = (
    <>
      <span className="task-chip">{personal ? "自分" : "共通"}</span>{" "}
      {task.dueTime && <span className="task-time">{task.dueTime}まで </span>}
      <span className="task-line-title">{task.title}</span>
      {task.done && <span className="task-done-mark">（済）</span>}
    </>
  );
  return (
    <li
      className={`entry-line task-line task-line-${task.scope}${task.done ? " task-line-done" : ""}`}
      ref={entryNarrowRef}
    >
      {onOpen ? (
        <button
          type="button"
          className="entry-text entry-open"
          title={personal ? "自分のタスク（自分だけに見えています）" : "共通タスク"}
          onClick={(e) => {
            // The press opens the task, not the cell's own input.
            e.stopPropagation();
            onOpen(task.id);
          }}
        >
          {content}
        </button>
      ) : (
        <span className="entry-text">{content}</span>
      )}
    </li>
  );
}

/** The members to choose from: null while they are read, or the
 *  reason they could not be. */
type TaskRoster = TaskRosterData["members"] | { error: string } | null;

const NAMES_SHOWN = 5;

/** Whom a narrowed task is for: the names, the first few when there
 *  are many. One no longer on the roster is counted, not named. */
function assigneesText(ids: string[], roster: TaskRoster): string {
  const names = Array.isArray(roster)
    ? roster.filter((m) => ids.includes(m.userId)).map((m) => m.name)
    : [];
  const shown = names.slice(0, NAMES_SHOWN);
  if (shown.length === 0) return `${ids.length}人`;
  const rest = ids.length - shown.length;
  return `${shown.join("、")}${rest > 0 ? `、ほか${rest}人` : ""}（${ids.length}人）`;
}

/** Chooses whom a shared task is for (Issue #394), from the names an
 *  unnarrowed task counts. The line above the list always says in
 *  words whom the task goes to, nobody chosen being everyone. */
function AssigneeField({
  chosen,
  roster,
  onChange,
  onCommit,
}: {
  chosen: string[];
  roster: TaskRoster;
  onChange(ids: string[]): void;
  /** Enter on a checkbox saves, as in the form's other fields. */
  onCommit(): void;
}) {
  const [query, setQuery] = useState("");
  // Those on the task when the form opened: one who has left the
  // roster since stays on the list, to be seen and taken off.
  const [initial] = useState(chosen);
  const members = Array.isArray(roster) ? roster : [];
  const left = initial.filter((id) => !members.some((m) => m.userId === id));
  const people = [
    ...members.map((m) => ({ id: m.userId, name: m.name })),
    ...left.map((id) => ({ id, name: "今は行事予定を使えない人" })),
  ];
  return (
    <fieldset className="task-assignees">
      <legend>割り当てる相手（任意）</legend>
      <p className="dim">選んだ人だけに出ます。誰も選ばなければ、全員が対象です。</p>
      <p className="task-assignee-names" aria-live="polite">
        今の対象：<strong>{chosen.length === 0 ? "全員" : assigneesText(chosen, roster)}</strong>
      </p>
      {roster === null && <p className="dim">名簿を読み込み中…</p>}
      {roster !== null && !Array.isArray(roster) && (
        <p className="duty-panel-error" role="alert">
          {roster.error}
        </p>
      )}
      {Array.isArray(roster) && (
        <>
          <input
            type="text"
            aria-label="名前で絞り込む"
            placeholder="名前で絞り込む"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // Enter here ends the narrowing; it must not register a
              // task whose assignees are still being chosen.
              if (isCommitEnter(e)) e.preventDefault();
            }}
          />
          <RosterChecklist
            staff={people}
            query={query}
            isChosen={(id) => chosen.includes(id)}
            disabled={false}
            onToggle={(id) =>
              onChange(chosen.includes(id) ? chosen.filter((c) => c !== id) : [...chosen, id])
            }
            onCommit={onCommit}
          />
          {rosterMatches(people, query).length === 0 && (
            <p className="dim">当てはまる人がいません。</p>
          )}
        </>
      )}
    </fieldset>
  );
}

interface TaskDraft {
  scope: TaskData["scope"];
  title: string;
  dueDate: string;
  dueTime: string;
  memo: string;
  assigneeIds: string[];
}

/** Registers a task, or — given one — changes it. The kind is
 *  chosen once, when the task is registered. */
function TaskForm({
  task,
  roster,
  onSave,
  onCancel,
}: {
  task: TaskData | null;
  roster: TaskRoster;
  onSave(draft: TaskDraft): Promise<void>;
  onCancel(): void;
}) {
  const [draft, setDraft] = useState<TaskDraft>({
    scope: task?.scope ?? "personal",
    title: task?.title ?? "",
    dueDate: task?.dueDate ?? localToday(),
    dueTime: task?.dueTime ?? "",
    memo: task?.memo ?? "",
    assigneeIds: task?.assigneeIds ?? [],
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scopeName = useId();
  const set = (part: Partial<TaskDraft>) => setDraft((d) => ({ ...d, ...part }));

  const submit = async () => {
    if (busy) return;
    if (!draft.title.trim()) return setError("件名を入れてください");
    if (!draft.dueDate) return setError("締め切りの日付を入れてください");
    setBusy(true);
    setError(null);
    try {
      await onSave(draft);
    } catch (cause) {
      setError(errorText(cause, "保存できませんでした"));
      setBusy(false);
    }
  };

  return (
    <form
      className="task-form"
      aria-label={task ? "タスクの変更" : "タスクの登録"}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void submit();
      }}
      noValidate
    >
      {!task && (
        <fieldset className="task-scope">
          <legend>種類</legend>
          {(["personal", "shared"] as const).map((scope) => (
            <label key={scope}>
              <input
                type="radio"
                name={scopeName}
                checked={draft.scope === scope}
                onChange={() => set({ scope })}
              />
              {SCOPE_LABELS[scope]}
              <span className="dim">
                {scope === "personal"
                  ? "（自分だけに見える）"
                  : "（学校のメンバーに出す。相手も選べる）"}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <label className="task-field">
        件名
        <input
          type="text"
          autoFocus
          maxLength={200}
          value={draft.title}
          onChange={(e) => set({ title: e.target.value })}
        />
      </label>
      <div className="task-due-fields">
        <label className="task-field">
          締め切りの日付
          <input
            type="date"
            value={draft.dueDate}
            onChange={(e) => set({ dueDate: e.target.value })}
          />
        </label>
        <label className="task-field">
          時刻（任意）
          <input
            type="time"
            value={draft.dueTime}
            onChange={(e) => set({ dueTime: e.target.value })}
          />
        </label>
      </div>
      <label className="task-field">
        メモ（任意）
        <textarea
          rows={2}
          maxLength={2000}
          value={draft.memo}
          onChange={(e) => set({ memo: e.target.value })}
        />
      </label>
      {draft.scope === "shared" && (
        <AssigneeField
          chosen={draft.assigneeIds}
          roster={roster}
          onChange={(assigneeIds) => set({ assigneeIds })}
          onCommit={() => void submit()}
        />
      )}
      {error && (
        <p className="duty-panel-error" role="alert">
          {error}
        </p>
      )}
      <div className="task-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {task ? "変更を保存" : "登録する"}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          やめる
        </button>
      </div>
    </form>
  );
}

/** Everyone's completion of a shared task, for its registrant and
 *  the Admin: who has not finished comes first. */
function TaskProgress({ task, api }: { task: TaskData; api: ScheduleApi }) {
  const [progress, setProgress] = useState<TaskProgressData | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The reader's own check changes the list too.
  useEffect(() => {
    let cancelled = false;
    api
      .getTaskProgress?.({ id: task.id })
      .then((result) => {
        if (cancelled) return;
        setProgress(result);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(errorText(cause, "完了状況を読み込めませんでした"));
      });
    return () => {
      cancelled = true;
    };
  }, [api, task.id, task.completedAt]);

  if (error) {
    return (
      <p className="duty-panel-error" role="alert">
        {error}
      </p>
    );
  }
  if (!progress) return <p className="dim">読み込み中…</p>;
  if (progress.members.length === 0) {
    return <p className="dim">対象の人の中に、今この行事予定を使える人がいません。</p>;
  }
  const waiting = progress.members.filter((m) => m.completedAt === null);
  const finished = progress.members.filter((m) => m.completedAt !== null);
  return (
    <div className="task-progress" role="group" aria-label={`「${task.title}」の完了状況`}>
      <h4>まだ（{waiting.length}人）</h4>
      {waiting.length > 0 ? (
        <ul>
          {waiting.map((m) => (
            <li key={m.userId}>{m.name}</li>
          ))}
        </ul>
      ) : (
        <p className="dim">全員が完了しました。</p>
      )}
      <h4>完了（{finished.length}人）</h4>
      <ul>
        {finished.map((m) => (
          <li key={m.userId}>
            {m.name}
            <span className="dim">（{formatIssuedAt(m.completedAt as string)}）</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TaskCard({
  task,
  bootstrap,
  roster,
  api,
  focused,
  act,
}: {
  task: TaskData;
  bootstrap: BootstrapData;
  roster: TaskRoster;
  api: ScheduleApi;
  /** Opened from its line in the table. */
  focused: boolean;
  /** Runs one write, then reads the list again; throws what the
   *  write threw. */
  act(write: () => Promise<unknown>, message: string): Promise<void>;
}) {
  const [mode, setMode] = useState<"view" | "edit" | "delete">("view");
  const [progressOpen, setProgressOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cardRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    if (focused) cardRef.current?.scrollIntoView?.({ block: "center" });
  }, [focused]);

  const done = task.completedAt !== null;
  // A deadline passes only for those the task is for.
  const overdue = task.assigned && !done && isPastDue(task);
  const narrowed = task.assigneeIds.length > 0;
  const registrant = task.creatorTeacherId
    ? bootstrap.masters.staff.find((s) => s.id === task.creatorTeacherId)?.name
    : undefined;

  const run = async (write: () => Promise<unknown>, message: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await act(write, message);
    } catch (cause) {
      setError(errorText(cause, "保存できませんでした"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li
      ref={cardRef}
      className={`task-card${overdue ? " task-overdue" : ""}${done ? " task-finished" : ""}${
        focused ? " task-focused" : ""
      }`}
    >
      {mode === "edit" ? (
        <TaskForm
          task={task}
          roster={roster}
          onCancel={() => setMode("view")}
          onSave={async (draft) => {
            await act(
              () =>
                api.updateTask!({
                  id: task.id,
                  revision: task.revision,
                  title: draft.title,
                  dueDate: draft.dueDate,
                  dueTime: draft.dueTime || null,
                  memo: draft.memo || null,
                  ...(task.scope === "shared" ? { assigneeIds: draft.assigneeIds } : {}),
                }),
              `「${draft.title.trim()}」を変更しました。`,
            );
            setMode("view");
          }}
        />
      ) : (
        <>
          <div className="task-card-head">
            {task.assigned ? (
              <label className="task-check">
                <input
                  type="checkbox"
                  checked={done}
                  disabled={busy}
                  aria-label={`「${task.title}」を完了にする`}
                  onChange={() =>
                    void run(
                      () => api.setTaskDone!({ id: task.id, done: !done }),
                      done
                        ? `「${task.title}」を未完了に戻しました。`
                        : `「${task.title}」を完了にしました。`,
                    )
                  }
                />
                <span className="task-title">{task.title}</span>
              </label>
            ) : (
              <span className="task-title">{task.title}</span>
            )}
            <span className={`task-chip task-chip-${task.scope}`}>{SCOPE_LABELS[task.scope]}</span>
            {overdue && <span className="task-overdue-mark">期限切れ</span>}
          </div>
          <p className="task-due">
            {dueText(task)}
            {task.completedAt && (
              <span className="dim task-done-at">完了：{formatIssuedAt(task.completedAt)}</span>
            )}
          </p>
          {task.memo && <p className="task-memo">{task.memo}</p>}
          {narrowed && (
            <p className="task-assignee-names">対象：{assigneesText(task.assigneeIds, roster)}</p>
          )}
          {task.scope === "shared" && (
            <p className="dim">登録した人：{task.mine ? "自分" : (registrant ?? "職員")}</p>
          )}
          {task.canManage && mode === "view" && (
            <div className="task-actions">
              {task.scope === "shared" && (
                <button
                  type="button"
                  className="btn btn-small"
                  aria-expanded={progressOpen}
                  onClick={() => setProgressOpen((open) => !open)}
                >
                  {narrowed ? "対象の人の完了状況" : "みんなの完了状況"}
                </button>
              )}
              <button type="button" className="btn btn-small" onClick={() => setMode("edit")}>
                変更
              </button>
              <button type="button" className="btn btn-small" onClick={() => setMode("delete")}>
                削除
              </button>
            </div>
          )}
          {mode === "delete" && (
            <div className="task-actions" role="group" aria-label="削除の確認">
              <span>
                {task.scope === "shared"
                  ? `${narrowed ? "対象の人" : "全員"}の一覧と〆切の列から消えます。削除しますか？`
                  : "このタスクを削除しますか？"}
              </span>
              <button
                type="button"
                className="btn btn-small btn-danger"
                disabled={busy}
                onClick={() =>
                  void run(
                    () => api.deleteTask!({ id: task.id, revision: task.revision }),
                    `「${task.title}」を削除しました。`,
                  )
                }
              >
                削除する
              </button>
              <button type="button" className="btn btn-small" onClick={() => setMode("view")}>
                やめる
              </button>
            </div>
          )}
          {progressOpen && <TaskProgress task={task} api={api} />}
        </>
      )}
      {error && (
        <p className="duty-panel-error" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}

/** Each member's own task list: what is still to do on top, in
 *  deadline order, and what they have finished folded below. */
export function TasksPanel({
  bootstrap,
  api,
  focusId,
  onClose,
  onChanged,
  onUnauthorizedError,
}: {
  bootstrap: BootstrapData;
  api: ScheduleApi;
  /** The task whose line in the table opened the list. */
  focusId: string | null;
  onClose(): void;
  onChanged(): void;
  onUnauthorizedError(): void;
}) {
  const dialogRef = useDialogFocus<HTMLDivElement>(onClose);
  const headingId = useId();
  const [items, setItems] = useState<TaskData[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [roster, setRoster] = useState<TaskRoster>(null);
  const unauthorizedRef = useRef(onUnauthorizedError);
  unauthorizedRef.current = onUnauthorizedError;

  const load = useCallback(async () => {
    try {
      const result = await api.getTasks!();
      setItems(result.items);
      setError(null);
    } catch (cause) {
      if (cause instanceof UnauthorizedError) unauthorizedRef.current();
      else setError(errorText(cause, "タスクを読み込めませんでした"));
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);

  // The names, for the form and for the narrowed tasks. Without them
  // the list still stands; only the choosing waits.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let next: TaskRoster;
      try {
        next = (await api.getTaskRoster!()).members;
      } catch (cause) {
        next = { error: errorText(cause, "名簿を読み込めませんでした") };
      }
      if (!cancelled) setRoster(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [api]);

  const act = async (write: () => Promise<unknown>, message: string) => {
    setNotice(null);
    try {
      await write();
      setNotice(message);
    } catch (cause) {
      if (cause instanceof UnauthorizedError) unauthorizedRef.current();
      throw cause;
    } finally {
      // A refused write (someone changed or deleted the task first)
      // shows what stands now, too.
      await load();
      onChanged();
    }
  };

  const open = (items ?? []).filter((t) => t.assigned && t.completedAt === null);
  const finished = (items ?? []).filter((t) => t.completedAt !== null);
  // Narrowed to others, and seen as their registrant or as an Admin:
  // nothing here waits for the reader.
  const forOthers = (items ?? []).filter((t) => !t.assigned);
  const overdueCount = open.filter((t) => isPastDue(t)).length;
  const list = (tasks: TaskData[]) => (
    <ul className="task-list">
      {tasks.map((task) => (
        <TaskCard
          key={task.id}
          task={task}
          bootstrap={bootstrap}
          roster={roster}
          api={api}
          focused={task.id === focusId}
          act={act}
        />
      ))}
    </ul>
  );

  return (
    <div className="duty-panel-overlay">
      <div
        ref={dialogRef}
        className="duty-panel task-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
      >
        <div className="duty-panel-head">
          <h2 id={headingId}>タスク</h2>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            閉じる
          </button>
        </div>
        <p className="dim">
          自分のタスクと、自分が対象の共通タスクです。どちらも締め切りの日に、職員用の表の〆切の列へ出ます。
        </p>
        {notice && (
          <p className="move-notice move-notice-done" role="status">
            {notice}
          </p>
        )}
        {error && (
          <p className="duty-panel-error" role="alert">
            {error}
          </p>
        )}
        {adding ? (
          <TaskForm
            task={null}
            roster={roster}
            onCancel={() => setAdding(false)}
            onSave={async (draft) => {
              await act(
                () =>
                  api.createTask!({
                    scope: draft.scope,
                    title: draft.title,
                    dueDate: draft.dueDate,
                    dueTime: draft.dueTime || null,
                    memo: draft.memo || null,
                    // Chosen before turning to a personal task, they
                    // are not part of it.
                    ...(draft.scope === "shared" ? { assigneeIds: draft.assigneeIds } : {}),
                  }),
                `「${draft.title.trim()}」を${SCOPE_LABELS[draft.scope]}に登録しました。`,
              );
              setAdding(false);
            }}
          />
        ) : (
          <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
            タスクを登録
          </button>
        )}
        {items === null ? (
          !error && <p>読み込み中…</p>
        ) : (
          <>
            <section aria-label="未完了のタスク">
              <h3>
                未完了（{open.length}件{overdueCount > 0 && `、うち期限切れ${overdueCount}件`}）
              </h3>
              {open.length > 0 ? list(open) : <p>未完了のタスクはありません。</p>}
            </section>
            {forOthers.length > 0 && (
              <details open>
                <summary>自分は対象でない共通タスク（{forOthers.length}件）</summary>
                {list(forOthers)}
              </details>
            )}
            {finished.length > 0 && (
              <details open={finished.some((t) => t.id === focusId) || undefined}>
                <summary>完了済み（{finished.length}件）</summary>
                {list(finished)}
              </details>
            )}
          </>
        )}
      </div>
    </div>
  );
}
