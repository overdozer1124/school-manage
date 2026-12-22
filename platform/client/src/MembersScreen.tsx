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
 *
 * The list itself changes the two per-product roles and the staff
 * link in place (Issue #318): a choice is saved at once and only
 * that row is replaced. Taking Admin away (from oneself or anyone)
 * asks first; a failed save shows the server's wording beside the
 * row and puts the choice back. A staff link that another
 * membership shares is pointed out beside the row but not refused.
 * State changes and the enrolment end stay in the editor.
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
  /**
   * The signed-in person's id (/me's user.id), compared with each
   * row's personId to tell whether an Admin removal is the
   * administrator's own (Issue #318).
   */
  selfPersonId: string;
  onBack: () => void;
}

export function MembersScreen({ api, selfPersonId, onBack }: MembersScreenProps) {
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
              <MemberRow
                key={m.membershipId}
                member={m}
                api={api}
                staff={staff}
                self={m.personId === selfPersonId}
                sharedWith={items.filter(
                  (other) =>
                    m.teacherId !== null &&
                    other.membershipId !== m.membershipId &&
                    other.teacherId === m.teacherId,
                )}
                update={replaceItem}
                edit={() => open({ id: m.membershipId })}
              />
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

/** The roster entries a search finds, the one named like the member first. */
function staffMatches(staff: StaffChoice[], search: string, displayName: string) {
  const term = search.trim().toLowerCase();
  return staff
    .filter((t) => [t.name, t.shortName].some((n) => n.toLowerCase().includes(term)))
    .sort((a, b) => Number(b.name === displayName) - Number(a.name === displayName));
}

/** The staff-link choices, shared by the editor and the list rows. */
function TeacherOptions({
  staff,
  matches,
  current,
  displayName,
}: {
  staff: StaffChoice[];
  matches: StaffChoice[];
  current: string;
  displayName: string;
}) {
  return (
    <>
      <option value="">紐付けなし</option>
      {current && !matches.some((t) => t.id === current) && (
        <option value={current}>
          {staff.find((t) => t.id === current)?.name ?? "現在の紐付け"}
        </option>
      )}
      {matches.map((t) => (
        <option key={t.id} value={t.id}>
          {t.name}（{t.shortName}・{t.id}）{t.name === displayName ? " 名前一致" : ""}
        </option>
      ))}
    </>
  );
}

type Product = MemberRoleView["product"];
type RoleChoice = MemberRoleView["role"] | "";

/**
 * One row of the member list (Issue #318). The two roles and the
 * staff link are saved the moment they are chosen; while a save is
 * in flight the chosen value is shown, and afterwards the row is
 * whatever the server answered (replaced through `update`) or, on a
 * refusal, the saved value again with the server's wording beside
 * it. Taking Admin away asks first.
 */
function MemberRow({
  member,
  api,
  staff,
  self,
  sharedWith,
  update,
  edit,
}: {
  member: MemberView;
  api: MembersApi;
  staff: StaffChoice[];
  self: boolean;
  sharedWith: MemberView[];
  update: (m: MemberView) => void;
  edit: () => void;
}) {
  const id = member.membershipId;
  const [draft, setDraft] = useState<{ field: Product | "teacher"; value: string } | null>(null);
  const [confirming, setConfirming] = useState<{ product: Product; role: RoleChoice } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [search, setSearch] = useState("");
  const shown = (field: Product | "teacher") =>
    draft?.field === field
      ? draft.value
      : field === "teacher"
        ? (member.teacherId ?? "")
        : roleOf(member, field);
  const teacher = shown("teacher");
  const matches = staffMatches(staff, search, member.displayName);

  async function save(field: Product | "teacher", value: string) {
    setDraft({ field, value });
    setConfirming(null);
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      update(
        field === "teacher"
          ? await api.setTeacher(id, value || null)
          : await api.setRole(id, field, (value || null) as MemberRoleView["role"] | null),
      );
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存できませんでした");
    } finally {
      setDraft(null);
      setBusy(false);
    }
  }

  function chooseRole(product: Product, role: RoleChoice) {
    setError("");
    setSaved(false);
    const before = roleOf(member, product);
    if (role === before) {
      // Back to the saved value while asking: nothing to save.
      setDraft(null);
      setConfirming(null);
    } else if (before === "Admin") {
      setDraft({ field: product, value: role });
      setConfirming({ product, role });
    } else {
      void save(product, role);
    }
  }

  function cancel() {
    setDraft(null);
    setConfirming(null);
  }

  const label = (product: Product) => PRODUCTS.find((p) => p.product === product)!.label;
  const question =
    confirming &&
    (self
      ? `自分の${label(confirming.product)}の役割から Admin を外し、${confirming.role || "役割なし"}にします。管理の操作ができなくなることがあります。変更しますか？`
      : `${member.displayName}さんの${label(confirming.product)}の役割を Admin から${confirming.role || "役割なし"}に変更します。よろしいですか？`);
  const noMatch = search !== "" && !matches.length;
  const note = Boolean(confirming || error || saved || sharedWith.length || noMatch);

  return (
    <>
      <tr className={note ? "member-row has-note" : "member-row"}>
        <th scope="row">{member.displayName}</th>
        <td>{member.email}</td>
        <td>
          <span className={"member-status " + member.status}>{STATUS_LABEL[member.status]}</span>
        </td>
        {PRODUCTS.map(({ product, label }) => (
          <td key={product}>
            <select
              aria-label={`${member.displayName}の${label}の役割`}
              value={shown(product)}
              disabled={busy}
              onChange={(e) => chooseRole(product, e.target.value as RoleChoice)}
            >
              <option value="">役割なし</option>
              {ROLE_NAMES.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </td>
        ))}
        <td>
          <div className="member-link">
            <input
              type="search"
              aria-label={`${member.displayName}の職員名簿を検索`}
              placeholder="名前・略称"
              value={search}
              disabled={busy}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              aria-label={`${member.displayName}の教員との紐付け`}
              value={teacher}
              disabled={busy}
              onChange={(e) => void save("teacher", e.target.value)}
            >
              <TeacherOptions
                staff={staff}
                matches={matches}
                current={teacher}
                displayName={member.displayName}
              />
            </select>
          </div>
        </td>
        <td>
          <button className="secondary" onClick={edit}>
            編集
          </button>
        </td>
      </tr>
      {note && (
        <tr className="member-note">
          <td colSpan={7}>
            {confirming && (
              <div className="notice member-confirm" role="alertdialog" aria-label="変更の確認">
                <p>{question}</p>
                <button onClick={() => void save(confirming.product, confirming.role)}>
                  変更する
                </button>
                <button className="secondary" onClick={cancel}>
                  やめる
                </button>
              </div>
            )}
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            {saved && <p role="status">保存しました</p>}
            {sharedWith.length > 0 && (
              <p className="warning">
                この教員は別の人にも紐付いています（
                {sharedWith.map((other) => other.displayName).join("、")}）。
              </p>
            )}
            {noMatch && <p>一致する職員はいません。</p>}
          </td>
        </tr>
      )}
    </>
  );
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
  const matches = staffMatches(staff, search, member.displayName);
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
            <TeacherOptions
              staff={staff}
              matches={matches}
              current={teacher}
              displayName={member.displayName}
            />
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
