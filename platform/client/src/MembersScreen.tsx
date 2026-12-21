import { BulkMembers } from "./BulkMembers";
import { useEffect, useState, type FormEvent } from "react";
import {
  ApiError,
  loginPageUrl,
  type MemberRoleView,
  type MembersApi,
  type MemberView,
} from "./api";

/**
 * The membership administration screen (Issue #130): a school
 * administrator invites teaching staff, approves or suspends their
 * membership, changes the per-product roles (D-4), links the
 * shared staff master (teacher_id, DESIGN-INTEGRATION 8-2-1), and
 * closes an enrolment when a person leaves. Every operation goes
 * to the members API of Issue #128, which checks again that the
 * caller administers the session's school — this screen only
 * offers the operations; a refusal (403 for a non-administrator,
 * 409 for a state conflict such as removing the school's last
 * administrator) is shown with the server's wording.
 *
 * An invitation carries no email: the API answers with the new
 * membership, and the administrator passes the login page's URL to
 * the invitee themselves (Issue #128), so a successful invite
 * shows that URL with a copy button.
 */

const PRODUCTS: { product: MemberRoleView["product"]; label: string }[] = [
  { product: "schedule", label: "行事予定" },
  { product: "timetable", label: "時間割" },
];

const ROLE_NAMES: MemberRoleView["role"][] = ["Admin", "Editor", "Viewer"];

const STATUS_LABEL: Record<MemberView["status"], string> = {
  invited: "招待中",
  approved: "承認済み",
  suspended: "停止中",
};

export interface MembersScreenProps {
  api: MembersApi;
  onBack: () => void;
}

export function MembersScreen({ api, onBack }: MembersScreenProps) {
  const [items, setItems] = useState<MemberView[] | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ membershipId: string; message: string } | null>(null);
  const [invited, setInvited] = useState<MemberView | null>(null);
  const [copied, setCopied] = useState(false);

  async function refresh() {
    try {
      setItems(await api.list());
      setLoadError(null);
    } catch (cause) {
      if (cause instanceof ApiError) {
        setLoadError(cause);
      } else {
        setLoadError(new ApiError(500, "読み込めませんでした"));
      }
    }
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await api.list();
        if (!cancelled) setItems(list);
      } catch (cause) {
        if (!cancelled) {
          setLoadError(
            cause instanceof ApiError ? cause : new ApiError(500, "読み込めませんでした"),
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api]);

  function replaceItem(view: MemberView) {
    setItems((current) =>
      current === null
        ? current
        : current.map((item) => (item.membershipId === view.membershipId ? view : item)),
    );
  }

  async function runAction(member: MemberView, action: () => Promise<MemberView>, done: string) {
    setRowError(null);
    try {
      replaceItem(await action());
      setNotice(done);
    } catch (cause) {
      setRowError({
        membershipId: member.membershipId,
        message: cause instanceof Error ? cause.message : "操作できませんでした",
      });
    }
  }

  async function copyLoginUrl() {
    try {
      await navigator.clipboard.writeText(loginPageUrl());
      setCopied(true);
    } catch {
      /* the URL stays on screen to copy by hand */
    }
  }

  if (loadError) {
    const forbidden = loadError.status === 403;
    return (
      <section className="card wide">
        <h1>所属の管理</h1>
        <p role="alert">{forbidden ? "権限がありません" : loadError.message}</p>
        <p>
          {forbidden
            ? "この画面は、学校の管理者だけが開けます。"
            : "読み込みに失敗しました。もう一度お試しください。"}
        </p>
        {!forbidden ? (
          <button type="button" onClick={() => void refresh()}>
            もう一度読み込む
          </button>
        ) : null}
        <button type="button" className="secondary" onClick={onBack}>
          戻る
        </button>
      </section>
    );
  }

  if (items === null) {
    return (
      <section className="card wide">
        <h1>所属の管理</h1>
        <p>読み込み中…</p>
      </section>
    );
  }

  return (
    <section className="card wide">
      <h1>所属の管理</h1>
      {notice ? (
        <p className="notice" role="status">
          {notice}
        </p>
      ) : null}

      <BulkMembers api={api} refresh={refresh} />
      <InviteForm
        api={api}
        onInvited={(view) => {
          setInvited(view);
          setCopied(false);
          setNotice(null);
          void refresh();
        }}
      />
      {invited ? (
        <div className="invite-result">
          <p>
            {invited.displayName}（{invited.email}）を招待しました。下の URL
            を招待した人に渡してください。その人がこの URL から Google
            でログインすると、承認待ちの状態になります。承認すると使えるようになります。
          </p>
          <p className="invite-url">{loginPageUrl()}</p>
          <button type="button" onClick={() => void copyLoginUrl()}>
            {copied ? "コピーしました" : "URLをコピー"}
          </button>
        </div>
      ) : null}

      <h2>所属の一覧</h2>
      {items.length === 0 ? <p>所属はまだありません。</p> : null}
      <ul className="members">
        {items.map((member) => (
          <MemberRow
            key={member.membershipId}
            member={member}
            api={api}
            error={rowError?.membershipId === member.membershipId ? rowError.message : null}
            onAction={runAction}
          />
        ))}
      </ul>
      <button type="button" className="secondary" onClick={onBack}>
        戻る
      </button>
    </section>
  );
}

interface InviteFormProps {
  api: MembersApi;
  onInvited: (view: MemberView) => void;
}

function InviteForm({ api, onInvited }: InviteFormProps) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [roles, setRoles] = useState<Record<MemberRoleView["product"], string>>({
    schedule: "",
    timetable: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const roleEntries: MemberRoleView[] = [];
    for (const { product } of PRODUCTS) {
      const role = roles[product];
      if (role) roleEntries.push({ product, role: role as MemberRoleView["role"] });
    }
    try {
      const view = await api.invite({
        email,
        ...(name.trim() ? { name: name.trim() } : {}),
        roles: roleEntries,
        ...(startsOn ? { startsOn } : {}),
      });
      setEmail("");
      setName("");
      setStartsOn("");
      setRoles({ schedule: "", timetable: "" });
      onInvited(view);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "招待できませんでした");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="invite-form">
      <h2>教職員の招待</h2>
      <label>
        メールアドレス
        <input
          type="email"
          autoComplete="off"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
      </label>
      <label>
        名前（任意）
        <input
          type="text"
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      {PRODUCTS.map(({ product, label }) => (
        <label key={product}>
          {label}の役割
          <select
            value={roles[product]}
            onChange={(event) =>
              setRoles((current) => ({ ...current, [product]: event.target.value }))
            }
          >
            <option value="">役割なし</option>
            {ROLE_NAMES.map((role) => (
              <option key={role} value={role}>
                {role}
              </option>
            ))}
          </select>
        </label>
      ))}
      <label>
        在籍の開始日（任意）
        <input type="date" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
      </label>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <button type="submit" disabled={busy}>
        招待する
      </button>
    </form>
  );
}

interface MemberRowProps {
  member: MemberView;
  api: MembersApi;
  error: string | null;
  onAction: (member: MemberView, action: () => Promise<MemberView>, done: string) => Promise<void>;
}

function MemberRow({ member, api, error, onAction }: MemberRowProps) {
  const [teacherInput, setTeacherInput] = useState(member.teacherId ?? "");
  const [endsOn, setEndsOn] = useState("");
  const roleOf = (product: MemberRoleView["product"]) =>
    member.roles.find((entry) => entry.product === product)?.role ?? "";

  return (
    <li className="member">
      <div className="member-head">
        <strong>{member.displayName}</strong>
        <span>{member.email}</span>
        <span className="member-status">{STATUS_LABEL[member.status]}</span>
      </div>
      <p className="member-period">
        在籍期間：{member.startsOn ?? "—"} 〜 {member.endsOn ?? "（終了日なし）"}
        {member.teacherId ? `／教員ID：${member.teacherId}` : "／教員との紐付けなし"}
      </p>
      <div className="member-actions">
        {member.status === "invited" ? (
          <button
            type="button"
            onClick={() =>
              void onAction(member, () => api.approve(member.membershipId), "承認しました")
            }
          >
            承認する
          </button>
        ) : null}
        {member.status === "approved" ? (
          <button
            type="button"
            className="secondary"
            onClick={() =>
              void onAction(member, () => api.suspend(member.membershipId), "停止しました")
            }
          >
            停止する
          </button>
        ) : null}
        {member.status === "suspended" ? (
          <button
            type="button"
            onClick={() =>
              void onAction(member, () => api.unsuspend(member.membershipId), "停止を解除しました")
            }
          >
            停止を解除する
          </button>
        ) : null}
      </div>
      <div className="member-fields">
        {PRODUCTS.map(({ product, label }) => (
          <label key={product}>
            {label}の役割
            <select
              aria-label={`${member.displayName}の${label}の役割`}
              value={roleOf(product)}
              onChange={(event) => {
                const value = event.target.value;
                void onAction(
                  member,
                  () =>
                    api.setRole(
                      member.membershipId,
                      product,
                      value === "" ? null : (value as MemberRoleView["role"]),
                    ),
                  "役割を変更しました",
                );
              }}
            >
              <option value="">役割なし</option>
              {ROLE_NAMES.map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </select>
          </label>
        ))}
        <label>
          教員ID
          <input
            type="text"
            aria-label={`${member.displayName}の教員ID`}
            value={teacherInput}
            onChange={(event) => setTeacherInput(event.target.value)}
          />
        </label>
        <button
          type="button"
          className="secondary"
          disabled={teacherInput.trim() === ""}
          onClick={() =>
            void onAction(
              member,
              () => api.setTeacher(member.membershipId, teacherInput.trim()),
              "教員と紐付けました",
            )
          }
        >
          教員と紐付ける
        </button>
        {member.teacherId ? (
          <button
            type="button"
            className="secondary"
            onClick={() =>
              void onAction(
                member,
                () => api.setTeacher(member.membershipId, null),
                "紐付けを解除しました",
              )
            }
          >
            紐付けを解除
          </button>
        ) : null}
        {!member.endsOn ? (
          <>
            <label>
              在籍の終了日
              <input
                type="date"
                aria-label={`${member.displayName}の在籍の終了日`}
                value={endsOn}
                onChange={(event) => setEndsOn(event.target.value)}
              />
            </label>
            <button
              type="button"
              className="secondary"
              disabled={endsOn === ""}
              onClick={() =>
                void onAction(
                  member,
                  () => api.end(member.membershipId, endsOn),
                  "在籍を終了しました",
                )
              }
            >
              在籍を終了する
            </button>
          </>
        ) : null}
      </div>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  );
}
