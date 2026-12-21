import { BulkMembers } from "./BulkMembers";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import {
  ApiError,
  loginPageUrl,
  type MemberRoleView,
  type MembersApi,
  type MemberView,
  type StaffChoice,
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

  const [page, setPage] = useState<"list" | "invite" | "bulk" | { id: string }>("list");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<MemberView["status"] | "all">("all");
  const [staff, setStaff] = useState<StaffChoice[]>([]);
  const [staffError, setStaffError] = useState(false);
  const position = useRef<{ top: number; left: number } | null>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  function open(next: typeof page) {
    position.current = { top: window.scrollY, left: wrapper.current?.scrollLeft ?? 0 };
    setPage(next);
  }
  useLayoutEffect(() => {
    if (!position.current) return;
    document.documentElement.scrollTop = page === "list" ? position.current.top : 0;
    if (wrapper.current) wrapper.current.scrollLeft = position.current.left;
  }, [page]);
  const authorized = items !== null;
  useEffect(() => {
    if (!authorized) return;
    let active = true;
    void api.staff().then(
      (list) => {
        if (active) setStaff(list);
      },
      () => {
        if (active) setStaffError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [api, authorized]);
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

  const back = (
    <button className="secondary" onClick={() => setPage("list")}>
      一覧に戻る
    </button>
  );
  if (page === "bulk")
    return (
      <section className="card wide directory">
        <BulkMembers api={api} refresh={refresh} />
        {back}
      </section>
    );
  if (page === "invite")
    return (
      <section className="card wide">
        <InviteForm
          api={api}
          onInvited={(view) => {
            setInvited(view);
            setCopied(false);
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

        {back}
      </section>
    );
  const rosterWarning = staffError && <p role="alert">職員名簿を読み込めませんでした。</p>;
  if (typeof page === "object") {
    const member = items.find((m) => m.membershipId === page.id);
    if (!member) {
      return (
        <section className="card wide">
          <h1>所属の編集</h1>
          <p role="alert">この所属は見つかりませんでした。</p>
          {back}
        </section>
      );
    }
    return (
      <section className="card wide">
        <h1>所属の編集</h1>
        {rosterWarning}
        <MemberEditor
          key={member.membershipId}
          member={member}
          api={api}
          staff={staff}
          update={replaceItem}
          back={() => setPage("list")}
        />
      </section>
    );
  }
  const term = query.trim().toLowerCase();
  const visible = items.filter(
    (m) =>
      (status === "all" || m.status === status) &&
      [m.displayName, m.email].some((value) => value.toLowerCase().includes(term)),
  );
  const names = new Map(staff.map((t) => [t.id, t.name]));
  return (
    <section className="card wide directory">
      <div className="member-actions">
        <h1>所属の管理</h1>
        <button
          onClick={() => {
            setInvited(null);
            open("invite");
          }}
        >
          教職員を招待
        </button>
        <button className="secondary" onClick={() => open("bulk")}>
          名簿から一括登録
        </button>
      </div>
      {rosterWarning}
      <input
        type="search"
        aria-label="名前・メールアドレスで検索"
        placeholder="名前・メールアドレスで検索"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="member-actions" role="group" aria-label="状態">
        {(["all", "invited", "approved", "suspended"] as const).map((key) => (
          <button
            key={key}
            aria-pressed={status === key}
            className={status === key ? "" : "secondary"}
            onClick={() => setStatus(key)}
          >
            {key === "all" ? "すべて" : STATUS_LABEL[key]}
          </button>
        ))}
        <span>{visible.length}人</span>
      </div>
      <div className="member-scroll" ref={wrapper}>
        <table aria-label="所属の一覧">
          <thead>
            <tr>
              {[
                "名前",
                "メールアドレス",
                "状態",
                "行事予定の役割",
                "時間割の役割",
                "教員との紐付け",
                "操作",
              ].map((title) => (
                <th key={title}>{title}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((m) => (
              <tr key={m.membershipId}>
                <th scope="row">{m.displayName}</th>
                <td>{m.email}</td>
                <td>
                  <span className={"member-status " + m.status}>{STATUS_LABEL[m.status]}</span>
                </td>
                {PRODUCTS.map(({ product }) => (
                  <td key={product}>{roleOf(m, product) || "なし"}</td>
                ))}
                <td>{m.teacherId ? (names.get(m.teacherId) ?? "紐付け済み") : "なし"}</td>
                <td>
                  <button className="secondary" onClick={() => open({ id: m.membershipId })}>
                    編集
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!visible.length && (
        <p>{items.length ? "条件に一致する人はいません。" : "所属はまだありません。"}</p>
      )}
      <button className="secondary" onClick={onBack}>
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
      <h1>教職員を招待</h1>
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

function roleOf(member: MemberView, product: MemberRoleView["product"]) {
  return member.roles.find((r) => r.product === product)?.role ?? "";
}

function MemberEditor({
  member,
  api,
  staff,
  update,
  back,
}: {
  member: MemberView;
  api: MembersApi;
  staff: StaffChoice[];
  update: (m: MemberView) => void;
  back: () => void;
}) {
  const [roles, setRoles] = useState<
    Record<MemberRoleView["product"], MemberRoleView["role"] | "">
  >({
    schedule: roleOf(member, "schedule"),
    timetable: roleOf(member, "timetable"),
  });
  const [teacher, setTeacher] = useState(member.teacherId ?? "");
  const [search, setSearch] = useState("");
  const [end, setEnd] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const id = member.membershipId;
  const matches = staff
    .filter((t) =>
      [t.name, t.shortName].some((n) => n.toLowerCase().includes(search.trim().toLowerCase())),
    )
    .sort((a, b) => Number(b.name === member.displayName) - Number(a.name === member.displayName));
  const [changeStatus, setChangeStatus] = useState(false);
  const action = {
    invited: { label: "承認する", run: api.approve },
    approved: { label: "停止する", run: api.suspend },
    suspended: { label: "停止を解除する", run: api.unsuspend },
  }[member.status];
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await task();
      setNotice("保存しました");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "操作できませんでした");
    } finally {
      setBusy(false);
    }
  }
  const changed = PRODUCTS.filter(({ product }) => roles[product] !== roleOf(member, product));
  const linkChanged = teacher !== (member.teacherId ?? "");
  async function save() {
    // Each endpoint commits independently. Keep successful changes even if a later request fails.
    for (const { product } of changed)
      update(await api.setRole(id, product, roles[product] || null));
    if (linkChanged) update(await api.setTeacher(id, teacher || null));
    if (changeStatus) {
      update(await action.run(id));
      setChangeStatus(false);
    }
    if (end && !member.endsOn) {
      update(await api.end(id, end));
      setEnd("");
    }
  }
  return (
    <>
      <fieldset disabled={busy} className="member-editor" onChange={() => setNotice("")}>
        <div className="member-actions">
          <strong>{member.displayName}</strong>
          {member.email}
          <span className={"member-status " + member.status}>{STATUS_LABEL[member.status]}</span>
          <button
            className="secondary"
            aria-pressed={changeStatus}
            onClick={() => {
              setNotice("");
              setChangeStatus(!changeStatus);
            }}
          >
            {changeStatus ? "状態変更を取り消す" : action.label}
          </button>
        </div>
        {changeStatus && <p>保存時の操作：{action.label}</p>}
        <div className="member-fields">
          {PRODUCTS.map(({ product, label }) => (
            <label key={product}>
              {label}の役割
              <select
                value={roles[product]}
                onChange={(e) =>
                  setRoles({ ...roles, [product]: e.target.value as MemberRoleView["role"] | "" })
                }
              >
                <option value="">役割なし</option>
                {ROLE_NAMES.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <label>
          職員名簿を検索
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="名前・略称"
          />
        </label>
        <label>
          教員との紐付け
          <select value={teacher} onChange={(e) => setTeacher(e.target.value)}>
            <option value="">紐付けなし</option>
            {teacher && !matches.some((t) => t.id === teacher) && (
              <option value={teacher}>
                {staff.find((t) => t.id === teacher)?.name ?? "現在の紐付け"}
              </option>
            )}
            {matches.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}（{t.shortName}・{t.id}）{t.name === member.displayName ? " 名前一致" : ""}
              </option>
            ))}
          </select>
        </label>
        {search && !matches.length && <p>一致する職員はいません。</p>}
        <p>在籍開始日：{member.startsOn ?? "—"}</p>
        {member.endsOn ? (
          <p>在籍終了日：{member.endsOn}</p>
        ) : (
          <label>
            在籍の終了日
            <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {notice && (
          <p className="notice" role="status">
            {notice}
          </p>
        )}
        <button
          disabled={!changed.length && !linkChanged && !changeStatus && !end}
          onClick={() => void run(save)}
        >
          保存する
        </button>
        <button className="secondary" onClick={back}>
          一覧に戻る
        </button>
      </fieldset>
    </>
  );
}
