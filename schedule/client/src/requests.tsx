import { useCallback, useEffect, useId, useState } from "react";
import { ApiError, ForbiddenError, UnauthorizedError, type ScheduleApi } from "./api";
import { buildAbsenceRecord, buildEventRecord } from "./cells";
import { DetailModal, RequestSubmitHeld, type DetailValueInput } from "./DetailModal";
import {
  absenceKindLabel,
  dayLabel,
  eventTimeText,
  eventTitle,
  formatIssuedAt,
  staffName,
  templateForKind,
} from "./lib";
import { useDialogFocus } from "./useDialogFocus";
import type {
  BootstrapData,
  EntryRequestData,
  EntryRequestDuplicateData,
  KindTemplateData,
} from "./types";

/**
 * The staff's requests on the screen (Issue #266, ODN's
 * decisions of 2026-12-19).
 *
 * - A Viewer sends one from a cell (「要望を出す」): the same
 *   fields an entry is made of, in the detail modal's request
 *   mode, with a short memo to whoever decides.
 * - A request is never drawn as an entry. Its cell wears a small
 *   speech-bubble mark (RequestMark), shown only to the readers
 *   the server sends the request to, and the mark opens the
 *   requests of that cell (RequestsDialog).
 * - An Editor or an Admin settles a request in the confirmation
 *   queue, or from the mark: approve as sent, correct and
 *   approve (the request form again), or reject with a reason.
 * - The sender follows their own requests in 「自分の要望」
 *   (MyRequestsPanel): waiting, approved, rejected with why.
 *
 * Everything shown here is what the server chose to send: the
 * visibility setting and the leave privacy rule are judged
 * there (canViewEntryRequest), never here.
 */

/** The kind template a request was made under, or the one of
 *  its kind. */
export function requestTemplateOf(
  request: Pick<EntryRequestData, "templateKey" | "subjectKind" | "kind">,
  bootstrap: BootstrapData,
): KindTemplateData | null {
  return (
    bootstrap.kindTemplates.find((t) => t.key === request.templateKey) ??
    templateForKind(bootstrap, request.subjectKind, request.kind)
  );
}

/** The request's kind in words: 行事 / 出張 / 休暇 …. */
export function requestKindLabel(request: EntryRequestData, bootstrap: BootstrapData): string {
  if (request.subjectKind === "absence") return absenceKindLabel(request.kind);
  return requestTemplateOf(request, bootstrap)?.name ?? "予定";
}

/** What the request asks for, in one line. */
export function requestTitle(request: EntryRequestData, bootstrap: BootstrapData): string {
  const record = request.record;
  if (request.subjectKind === "event") return eventTitle(record);
  const person = staffName(bootstrap, request.staffId);
  const purpose = typeof record["purpose"] === "string" ? (record["purpose"] as string) : null;
  return purpose ? `${person}（${purpose}）` : person;
}

function requestDateText(request: EntryRequestData): string {
  const record = request.record;
  if (request.subjectKind === "event") {
    if (record["datePrecision"] === "undecided")
      return `${request.fromDate.slice(0, 4)}年度（時期は未定）`;
    if (record["datePrecision"] === "month") {
      return `${Number(request.fromDate.slice(5, 7))}月（日は未定）`;
    }
  }
  return request.toDate !== request.fromDate
    ? `${dayLabel(request.fromDate)} 〜 ${dayLabel(request.toDate)}`
    : dayLabel(request.fromDate);
}

function placeText(request: EntryRequestData, bootstrap: BootstrapData): string | null {
  const record = request.record;
  if (request.subjectKind === "absence") {
    return typeof record["location"] === "string" && record["location"] !== ""
      ? (record["location"] as string)
      : null;
  }
  const id = typeof record["locationId"] === "string" ? (record["locationId"] as string) : null;
  const registered = id ? bootstrap.locations.find((l) => l.id === id)?.name : undefined;
  return (
    registered ??
    (typeof record["locationText"] === "string" ? (record["locationText"] as string) : null)
  );
}

function assigneeText(request: EntryRequestData, bootstrap: BootstrapData): string | null {
  const list = request.record["assignees"];
  if (!Array.isArray(list) || list.length === 0) return null;
  return list
    .map((a) => {
      const entry = a as Record<string, unknown>;
      if (entry["kind"] === "staff") return staffName(bootstrap, String(entry["staffId"]));
      if (entry["kind"] === "free_text") return String(entry["name"]);
      return null;
    })
    .filter((name): name is string => name !== null)
    .join("・");
}

function senderText(request: EntryRequestData, bootstrap: BootstrapData): string {
  if (request.mine) return "自分";
  return request.requesterTeacherId ? staffName(bootstrap, request.requesterTeacherId) : "職員";
}

const STATUS_LABELS: Record<EntryRequestData["status"], string> = {
  pending: "承認待ち",
  approving: "承認の処理中",
  approved: "承認済み",
  rejected: "却下",
};

/** The duplicate warning, in the words of what was found: an
 *  event by its title, a trip or a leave by its person. */
export function duplicateText(
  duplicate: EntryRequestDuplicateData,
  subjectKind: EntryRequestData["subjectKind"],
  kind: string,
): string {
  if (duplicate === "same_person" || subjectKind === "absence") {
    return `同じ職員の${absenceKindLabel(kind)}が、この期間にすでにあります。`;
  }
  return "同じ日に同じ件名の予定がすでにあります。";
}

/** What an approval's answer says to the decider. */
function approvedText(result: { valuesSaved?: boolean } | undefined): string {
  return result?.valuesSaved === false
    ? "要望を承認して予定に入れましたが、追加の項目を保存できませんでした。予定を開いて、追加の項目を入れ直してください。"
    : "要望を承認しました。予定に入りました。";
}

/**
 * Asks the server whether an entry like this record already
 * stands — the record as it is about to be approved — for a
 * reader who may decide. Undefined until the answer comes (or
 * when it cannot be asked); the note is a help, not a gate.
 */
function useDuplicateCheck(
  api: ScheduleApi,
  subjectKind: EntryRequestData["subjectKind"],
  record: Record<string, unknown>,
  enabled: boolean,
  known?: EntryRequestDuplicateData | null,
): EntryRequestDuplicateData | null | undefined {
  const [found, setFound] = useState<EntryRequestDuplicateData | null | undefined>(known);
  const key = JSON.stringify(record);
  useEffect(() => {
    if (!enabled || known !== undefined || !api.checkRequestDuplicate) return;
    let cancelled = false;
    // A new record asks afresh: until its answer comes, the old
    // answer does not stand for it.
    setFound(undefined);
    api
      .checkRequestDuplicate({ subjectKind, record })
      .then((result) => {
        if (!cancelled) setFound(result.duplicate);
      })
      // A check that cannot be made does not hold the approval
      // back for good: the decider sees no note, as before.
      .catch(() => {
        if (!cancelled) setFound(null);
      });
    return () => {
      cancelled = true;
    };
    // The record is compared by its contents (key), so a new
    // object with the same contents asks nothing again.
  }, [api, subjectKind, key, enabled, known]);
  return known !== undefined ? known : found;
}

/** Whether a duplicate check is still on its way: the approval
 *  waits for its answer, so the note is seen before the entry is
 *  made (PR #269 re-review). */
function duplicateCheckPending(
  api: ScheduleApi,
  enabled: boolean,
  known: EntryRequestDuplicateData | null | undefined,
  answer: EntryRequestDuplicateData | null | undefined,
): boolean {
  return enabled && known === undefined && !!api.checkRequestDuplicate && answer === undefined;
}

function errorText(cause: unknown, fallback: string): string {
  if (cause instanceof ForbiddenError) return cause.message || "権限がありません";
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

/** The small speech bubble a cell wears while requests wait on
 *  it (論点1 (a)): drawn only for readers the server sent the
 *  requests to. */
export function RequestMark({
  requests,
  onOpen,
}: {
  requests: EntryRequestData[];
  onOpen(): void;
}) {
  if (requests.length === 0) return null;
  return (
    <button
      type="button"
      className="request-mark"
      aria-label={`要望（${requests.length}件）を見る`}
      title={`要望が${requests.length}件あります`}
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
    >
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
        <path
          d="M2.5 2.5h11a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H7l-3.2 2.6V11H2.5a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1z"
          fill="currentColor"
        />
      </svg>
      {requests.length > 1 && <span className="request-mark-count">{requests.length}</span>}
    </button>
  );
}

/**
 * One request's card: what it asks for, who sent it and why, and
 * where it stands — with the decider's buttons when the reader
 * may decide it, and the sender's 「取り下げる」 while it waits.
 */
export function RequestCard({
  request,
  bootstrap,
  api,
  onChanged,
  onEdit,
  onUnauthorizedError,
}: {
  request: EntryRequestData;
  bootstrap: BootstrapData;
  api: ScheduleApi;
  /** The request moved on (approved, rejected, taken back). */
  onChanged(message: string): void;
  /** 「直して承認」: the caller opens the request form. */
  onEdit?(request: EntryRequestData): void;
  onUnauthorizedError(): void;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonId = useId();
  const time = eventTimeText(request.record).trim();
  const place = placeText(request, bootstrap);
  const people = assigneeText(request, bootstrap);
  const pending = request.status === "pending";
  // Whatever screen the card stands on (the queue, a cell's
  // requests), a decider sees whether the entry would collide.
  const duplicate = useDuplicateCheck(
    api,
    request.subjectKind,
    request.record,
    pending && request.canDecide,
    request.duplicate,
  );
  const checking = duplicateCheckPending(
    api,
    pending && request.canDecide,
    request.duplicate,
    duplicate,
  );

  const run = async <T,>(action: () => Promise<T>, message: string | ((result: T) => string)) => {
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      onChanged(typeof message === "string" ? message : message(result));
    } catch (cause) {
      if (cause instanceof UnauthorizedError) {
        onUnauthorizedError();
        return;
      }
      if (cause instanceof ApiError && cause.status === 409) {
        onChanged(`${cause.message || "ほかの人が先に処理しました"}。一覧を更新しました。`);
        return;
      }
      setError(errorText(cause, "処理できませんでした"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className={`request-card request-${request.status}`}>
      <div className="request-card-head">
        <span className="request-kind">{requestKindLabel(request, bootstrap)}</span>
        <span className="request-title">{requestTitle(request, bootstrap)}</span>
        <span className={`request-status request-status-${request.status}`}>
          {STATUS_LABELS[request.status]}
        </span>
      </div>
      <dl className="request-facts">
        <dt>日付</dt>
        <dd>
          {requestDateText(request)}
          {time && `\u3000${time}`}
        </dd>
        {place && (
          <>
            <dt>場所</dt>
            <dd>{place}</dd>
          </>
        )}
        {people && (
          <>
            <dt>担当</dt>
            <dd>{people}</dd>
          </>
        )}
        <dt>出した人</dt>
        <dd>
          {senderText(request, bootstrap)}（{formatIssuedAt(request.requestedAt)}）
        </dd>
        {request.memo && (
          <>
            <dt>メモ</dt>
            <dd className="request-memo">{request.memo}</dd>
          </>
        )}
        {request.status === "rejected" && (
          <>
            <dt>却下の理由</dt>
            <dd>{request.rejectReason ?? "（理由は書かれていません）"}</dd>
          </>
        )}
      </dl>
      {request.privateHidden && (
        <p className="input-hint request-private-note">
          休暇の中身（分類・理由など）は、休暇を取る本人と管理者だけが見られます。
        </p>
      )}
      {pending && duplicate && (
        <p className="request-duplicate" role="note">
          {duplicateText(duplicate, request.subjectKind, request.kind)}
          重なっていないか確かめてから承認してください。
        </p>
      )}
      {request.status === "approving" && request.canDecide && (
        <div className="request-actions">
          {request.approvingStale ? (
            <>
              <p className="input-hint">
                承認の途中で止まっています。「状態を確かめる」を押すと、予定ができているかを確かめて、承認を終わらせます。
              </p>
              <button
                type="button"
                className="btn btn-small"
                disabled={busy || !api.approveRequest}
                onClick={() =>
                  void run(
                    () =>
                      (api.approveRequest as NonNullable<ScheduleApi["approveRequest"]>)({
                        id: request.id,
                        revision: request.revision,
                      }),
                    approvedText,
                  )
                }
              >
                状態を確かめる
              </button>
            </>
          ) : (
            <p className="input-hint">
              予定を作っています。少し待ってから、一覧を開き直してください。
            </p>
          )}
        </div>
      )}
      {error && (
        <p className="cell-notice" role="alert">
          {error}
        </p>
      )}
      {pending && request.canDecide && !rejecting && checking && (
        <p className="input-hint" id={`${reasonId}-checking`}>
          同じような予定がないか確かめています…
        </p>
      )}
      {pending && request.canDecide && !rejecting && (
        <div className="request-actions">
          <button
            type="button"
            className="btn btn-primary btn-small"
            disabled={busy || checking || !api.approveRequest}
            aria-describedby={checking ? `${reasonId}-checking` : undefined}
            onClick={() =>
              void run(
                () =>
                  (api.approveRequest as NonNullable<ScheduleApi["approveRequest"]>)({
                    id: request.id,
                    revision: request.revision,
                  }),
                approvedText,
              )
            }
          >
            承認する
          </button>
          {onEdit && (
            <button
              type="button"
              className="btn btn-small"
              disabled={busy}
              onClick={() => onEdit(request)}
            >
              直して承認する
            </button>
          )}
          <button
            type="button"
            className="btn btn-small"
            disabled={busy}
            onClick={() => setRejecting(true)}
          >
            却下する
          </button>
        </div>
      )}
      {pending && request.canDecide && rejecting && (
        <div className="request-reject">
          <label htmlFor={reasonId} className="detail-label">
            却下の理由（出した人に伝わります）
          </label>
          <textarea
            id={reasonId}
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="request-actions">
            <button
              type="button"
              className="btn btn-danger btn-small"
              disabled={busy || !api.rejectRequest}
              onClick={() =>
                void run(
                  () =>
                    (api.rejectRequest as NonNullable<ScheduleApi["rejectRequest"]>)({
                      id: request.id,
                      revision: request.revision,
                      reason: reason.trim() || null,
                    }),
                  "要望を却下しました。",
                )
              }
            >
              却下を確定する
            </button>
            <button type="button" className="btn btn-small" onClick={() => setRejecting(false)}>
              やめる
            </button>
          </div>
        </div>
      )}
      {pending && request.mine && !request.canDecide && (
        <div className="request-actions">
          <button
            type="button"
            className="btn btn-small"
            disabled={busy || !api.withdrawRequest}
            onClick={() =>
              void run(
                () =>
                  (api.withdrawRequest as NonNullable<ScheduleApi["withdrawRequest"]>)({
                    id: request.id,
                  }),
                "要望を取り下げました。",
              )
            }
          >
            取り下げる
          </button>
        </div>
      )}
    </li>
  );
}

/** What the request form opens for: a new request from a cell,
 *  or a waiting request a decider corrects before approving. */
export type RequestFormTarget =
  | {
      kind: "submit";
      templates: KindTemplateData[];
      date: string;
      dayScheduleId: string | null;
      dayType: string | null;
    }
  | { kind: "approve"; request: EntryRequestData };

/**
 * The request form (論点3 (a)): the detail modal in its request
 * mode. Sending first asks which kind when the cell offers more
 * than one (the 職員動静 column's trips and trainings), then
 * opens the kind's fields; a new absence starts on the sender's
 * own name, and any colleague can be chosen instead (論点2 (a)).
 */
export function RequestForm({
  target,
  bootstrap,
  api,
  onDone,
  onClose,
  onUnauthorizedError,
}: {
  target: RequestFormTarget;
  bootstrap: BootstrapData;
  api: ScheduleApi;
  onDone(message: string): void;
  onClose(): void;
  onUnauthorizedError(): void;
}) {
  const [template, setTemplate] = useState<KindTemplateData | null>(() =>
    target.kind === "approve"
      ? requestTemplateOf(target.request, bootstrap)
      : target.templates.length === 1
        ? (target.templates[0] ?? null)
        : null,
  );
  const [memo, setMemo] = useState("");

  if (!template && target.kind === "submit") {
    return (
      <RequestKindChooser templates={target.templates} onPick={setTemplate} onClose={onClose} />
    );
  }
  if (!template) return null;

  if (target.kind === "approve") {
    return (
      <ApproveForm
        request={target.request}
        template={template}
        bootstrap={bootstrap}
        api={api}
        onDone={onDone}
        onClose={onClose}
        onUnauthorizedError={onUnauthorizedError}
      />
    );
  }

  const record =
    template.subjectKind === "event"
      ? buildEventRecord("", template, target.date)
      : buildAbsenceRecord(bootstrap.teacherId ?? "", template, target.date, "Admin");
  return (
    <DetailModal
      target={{
        subjectKind: template.subjectKind as "event" | "absence",
        template,
        record,
        date: target.date,
        dayScheduleId: target.dayScheduleId,
        dayType: target.dayType,
      }}
      bootstrap={bootstrap}
      api={api}
      onSaved={() => undefined}
      onUnauthorizedError={onUnauthorizedError}
      onClose={onClose}
      request={{
        heading: `要望を出す（${template.name}）`,
        submitLabel: "要望を出す",
        memo: { value: memo, onChange: setMemo },
        lead: (
          <p className="request-lead">
            行事予定を直接は変えられないので、要望として出します。管理者か行事担当が承認すると、表に入ります。
          </p>
        ),
        submit: async ({ record: finished, values }) => {
          if (!api.submitRequest) throw new Error("要望を出せませんでした");
          await api.submitRequest({
            subjectKind: template.subjectKind as "event" | "absence",
            templateKey: template.key,
            record: finished,
            values: values as DetailValueInput[],
            memo: memo.trim() || null,
          });
          onDone("要望を出しました。承認されると表に入ります。");
        },
      }}
    />
  );
}

function RequestKindChooser({
  templates,
  onPick,
  onClose,
}: {
  templates: KindTemplateData[];
  onPick(template: KindTemplateData): void;
  onClose(): void;
}) {
  const dialogRef = useDialogFocus<HTMLDivElement>(onClose);
  const headingId = useId();
  return (
    <div
      className="duty-panel-overlay"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="duty-panel request-chooser"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
      >
        <div className="duty-panel-head">
          <h2 id={headingId}>どの要望を出しますか</h2>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            閉じる
          </button>
        </div>
        <div className="kind-chips" role="group" aria-label="要望の種類">
          {templates.map((t) => (
            <button key={t.key} type="button" className="chip" onClick={() => onPick(t)}>
              {t.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The requests of one cell, opened from its mark. */
export function RequestsDialog({
  requests,
  bootstrap,
  api,
  heading,
  onClose,
  onChanged,
  onUnauthorizedError,
}: {
  requests: EntryRequestData[];
  bootstrap: BootstrapData;
  api: ScheduleApi;
  heading: string;
  onClose(): void;
  onChanged(): void;
  onUnauthorizedError(): void;
}) {
  const dialogRef = useDialogFocus<HTMLDivElement>(onClose);
  const headingId = useId();
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<EntryRequestData | null>(null);
  return (
    <div
      className="duty-panel-overlay"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="duty-panel request-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
      >
        <div className="duty-panel-head">
          <h2 id={headingId}>{heading}</h2>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            閉じる
          </button>
        </div>
        {notice && (
          <p className="move-notice move-notice-done" role="status">
            {notice}
          </p>
        )}
        {requests.length === 0 ? (
          <p>この日の要望はありません。</p>
        ) : (
          <ul className="request-list">
            {requests.map((request) => (
              <RequestCard
                key={request.id}
                request={request}
                bootstrap={bootstrap}
                api={api}
                onEdit={setEditing}
                onChanged={(message) => {
                  setNotice(message);
                  onChanged();
                }}
                onUnauthorizedError={onUnauthorizedError}
              />
            ))}
          </ul>
        )}
        {editing && (
          <RequestForm
            target={{ kind: "approve", request: editing }}
            bootstrap={bootstrap}
            api={api}
            onUnauthorizedError={onUnauthorizedError}
            onClose={() => setEditing(null)}
            onDone={(message) => {
              setEditing(null);
              setNotice(message);
              onChanged();
            }}
          />
        )}
      </div>
    </div>
  );
}

/**
 * 「自分の要望」 (論点6 (a)): the sender's own requests, newest
 * first, grouped by where they stand — waiting, approved, and
 * rejected with the reason. The screen is the only place the
 * answer is told: no mail is sent.
 */
export function MyRequestsPanel({
  bootstrap,
  api,
  onClose,
  onChanged,
  onUnauthorizedError,
}: {
  bootstrap: BootstrapData;
  api: ScheduleApi;
  onClose(): void;
  onChanged(): void;
  onUnauthorizedError(): void;
}) {
  const dialogRef = useDialogFocus<HTMLDivElement>(onClose);
  const headingId = useId();
  const [items, setItems] = useState<EntryRequestData[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!api.getMyRequests) {
      setItems([]);
      return;
    }
    const result = await api.getMyRequests();
    setItems(result.items);
  }, [api]);

  useEffect(() => {
    load().catch((cause: unknown) => {
      if (cause instanceof UnauthorizedError) onUnauthorizedError();
      else setError(errorText(cause, "自分の要望を読み込めませんでした"));
    });
  }, [load]);

  const groups: { status: EntryRequestData["status"]; title: string }[] = [
    { status: "pending", title: "承認待ち" },
    { status: "approved", title: "承認済み" },
    { status: "rejected", title: "却下" },
  ];

  return (
    <div className="duty-panel-overlay">
      <div
        ref={dialogRef}
        className="duty-panel request-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
      >
        <div className="duty-panel-head">
          <h2 id={headingId}>自分の要望</h2>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            閉じる
          </button>
        </div>
        <p className="dim">
          出した要望と、その結果です。要望は、表のセルを選んで「要望を出す」から出せます。
        </p>
        {error && (
          <p className="duty-panel-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="move-notice move-notice-done" role="status">
            {notice}
          </p>
        )}
        {items === null ? (
          <p>読み込み中…</p>
        ) : items.length === 0 ? (
          <p>まだ要望を出していません。</p>
        ) : (
          groups.map((group) => {
            // An approval under way still waits, from the
            // sender's side.
            const list = items.filter(
              (r) =>
                r.status === group.status ||
                (group.status === "pending" && r.status === "approving"),
            );
            if (list.length === 0) return null;
            return (
              <section key={group.status}>
                <h3>
                  {group.title}（{list.length}件）
                </h3>
                <ul className="request-list">
                  {list.map((request) => (
                    <RequestCard
                      key={request.id}
                      request={request}
                      bootstrap={bootstrap}
                      api={api}
                      onChanged={(message) => {
                        setNotice(message);
                        onChanged();
                        void load().catch(() => undefined);
                      }}
                      onUnauthorizedError={onUnauthorizedError}
                    />
                  ))}
                </ul>
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}

/** Whether a request belongs to a cell: its span covers the day,
 *  and the column offers its kind (the template it was made
 *  under, or one of its kind). */
export function requestsForCell(
  requests: readonly EntryRequestData[] | undefined,
  date: string,
  templates: readonly KindTemplateData[],
): EntryRequestData[] {
  if (!requests || requests.length === 0 || templates.length === 0) return [];
  return requests.filter(
    (r) =>
      (r.status === "pending" || r.status === "approving") &&
      r.fromDate <= date &&
      date <= r.toDate &&
      templates.some(
        (t) =>
          t.key === r.templateKey || (t.subjectKind === r.subjectKind && t.kindCode === r.kind),
      ),
  );
}

/**
 * Correcting a request before approving it (論点5 (a)). The
 * duplicate check follows the record as it will be approved: it
 * is asked when the form opens, and again with the corrected
 * record when 「この内容で承認する」 is pressed — a collision
 * found then holds the approval once, with the warning, and the
 * same record pressed again approves it.
 */
function ApproveForm({
  request,
  template,
  bootstrap,
  api,
  onDone,
  onClose,
  onUnauthorizedError,
}: {
  request: EntryRequestData;
  template: KindTemplateData;
  bootstrap: BootstrapData;
  api: ScheduleApi;
  onDone(message: string): void;
  onClose(): void;
  onUnauthorizedError(): void;
}) {
  const opened = useDuplicateCheck(api, request.subjectKind, request.record, true);
  /** The last check of a corrected record: its contents and what
   *  was found. A held approval goes through when pressed again
   *  with the same contents. */
  const [checked, setChecked] = useState<{
    key: string;
    duplicate: EntryRequestDuplicateData | null;
  } | null>(null);
  const duplicate = checked ? checked.duplicate : opened;
  return (
    <DetailModal
      target={{
        subjectKind: request.subjectKind,
        template,
        record: request.record,
        date: request.fromDate,
        dayScheduleId: null,
      }}
      bootstrap={bootstrap}
      api={api}
      onSaved={() => undefined}
      onUnauthorizedError={onUnauthorizedError}
      onClose={onClose}
      request={{
        heading: `要望を直して承認する（${template.name}）`,
        submitLabel: "この内容で承認する",
        initialValues: request.values,
        lead: (
          <div className="request-lead">
            <p>
              {senderText(request, bootstrap)}
              さんからの要望です。直したいところを直してから承認してください。
            </p>
            {request.memo && <p className="request-memo">メモ：{request.memo}</p>}
            {duplicate && (
              <p className="request-duplicate" role="note">
                {duplicateText(duplicate, request.subjectKind, String(request.kind))}
              </p>
            )}
          </div>
        ),
        submit: async ({ record, values }) => {
          if (!api.approveRequest) throw new Error("承認できませんでした");
          // The form's own bookkeeping (its record's revision)
          // is no part of what is approved.
          const contents: Record<string, unknown> = { ...record };
          delete contents["revision"];
          const key = JSON.stringify(contents);
          if (api.checkRequestDuplicate && checked?.key !== key) {
            let found: EntryRequestDuplicateData | null = null;
            try {
              found = (
                await api.checkRequestDuplicate({ subjectKind: request.subjectKind, record })
              ).duplicate;
            } catch {
              found = null;
            }
            setChecked({ key, duplicate: found });
            if (found) {
              const kind = typeof record["kind"] === "string" ? record["kind"] : request.kind;
              throw new RequestSubmitHeld(
                `${duplicateText(found, request.subjectKind, kind)}それでも承認するときは、もう一度「この内容で承認する」を押してください。`,
              );
            }
          }
          const result = await api.approveRequest({
            id: request.id,
            revision: request.revision,
            record,
            values,
          });
          onDone(approvedText(result));
        },
      }}
    />
  );
}
