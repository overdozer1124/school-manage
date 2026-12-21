import { useState } from "react";
import type { BulkResult, MemberRoleView, MembersApi } from "./api";

type Product = MemberRoleView["product"];
type Roles = Record<Product, MemberRoleView["role"] | "">;
type Row = {
  extraColumns?: boolean;
  email: string;
  name: string;
  roles: Roles;
  teacherId: string;
  result: BulkResult;
};
const products = ["schedule", "timetable"] as const;
const labels = { schedule: "行事予定", timetable: "時間割" };

// Quoted cells can contain commas, escaped quotes and line breaks.
export function parseRoster(text: string, delimiter: string) {
  const rows: string[][] = [];
  let fields: string[] = [],
    value = "",
    quoted = false;
  const source = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  for (let i = 0; i <= source.length; i++) {
    const c = source[i] ?? "\n";
    if (c === '"') {
      if (quoted && source[i + 1] === '"') {
        value += '"';
        i++;
      } else if (quoted || !value) quoted = !quoted;
      else value += c;
    } else if (!quoted && (c === delimiter || c === "\n")) {
      fields.push(value.trim());
      value = "";
      if (c === "\n") {
        if (fields.some(Boolean)) rows.push(fields);
        fields = [];
      }
    } else value += c;
  }
  if (quoted) throw new Error("引用符が閉じていません。");
  if (
    /^(email|メールアドレス)$/i.test(rows[0]?.[0] ?? "") &&
    /^(name|名前|氏名)$/i.test(rows[0]?.[1] ?? "")
  )
    rows.shift();
  if (!rows.length) throw new Error("登録する行がありません。");
  return rows.map(([email = "", name = "", ...extra]) => ({
    email,
    name,
    ...(extra.length ? { extraColumns: true } : {}),
  }));
}

function RoleFields({ roles, change }: { roles: Roles; change: (r: Roles) => void }) {
  return (
    <div className="member-fields">
      {products.map((product) => (
        <label key={product}>
          {labels[product]}
          <select
            value={roles[product]}
            onChange={(e) => change({ ...roles, [product]: e.target.value })}
          >
            <option value="">なし</option>
            {["Viewer", "Editor", "Admin"].map((role) => (
              <option key={role}>{role}</option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}

export function BulkMembers({ api, refresh }: { api: MembersApi; refresh: () => Promise<void> }) {
  const [text, setText] = useState("");
  const [file, setFile] = useState<File>();
  const [defaults, setDefaults] = useState<Roles>({ schedule: "", timetable: "" });
  const [date, setDate] = useState("");
  const [approve, setApprove] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const eligible = rows.filter((r) => !r.result.reason);
  function edit(index: number, patch: Partial<Row>) {
    setRows(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }
  async function run(preview: boolean) {
    setBusy(true);
    setError("");
    try {
      const input: Row[] = preview
        ? parseRoster(file ? await file.text() : text, file ? "," : "\t").map((r) => ({
            ...r,
            roles: defaults,
            teacherId: "",
            result: {},
          }))
        : eligible;
      const response = await api.bulk({
        preview,
        approve,
        ...(date ? { startsOn: date } : {}),
        rows: input.map(({ email, name, roles, teacherId, extraColumns }) => ({
          ...(extraColumns ? { extraColumns } : {}),
          email,
          name,
          ...(teacherId ? { teacherId } : {}),
          roles: products.flatMap((product) => {
            const role = roles[product];
            return role ? [{ product, role }] : [];
          }),
        })),
      });
      if (preview) {
        setDate(response.startsOn);
        setRows(input.map((r, i) => ({ ...r, result: response.items[i]! })));
      } else {
        let index = 0;
        setRows(
          rows.map((r) => (r.result.reason ? r : { ...r, result: response.items[index++]! })),
        );
        setDone(true);
        await refresh();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "処理できませんでした");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="bulk-members">
      <h1>名簿から一括登録</h1>
      <fieldset disabled={busy}>
        {!rows.length ? (
          <>
            <p>メールアドレス、名前の順に2列で入力してください。</p>
            <label>
              表から貼り付け（タブ区切り）
              <textarea
                rows={5}
                disabled={!!file}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
            <label>
              または CSV ファイル（UTF-8）
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => {
                  setFile(e.target.files?.[0]);
                  if (e.target.files?.length) setText("");
                }}
              />
            </label>
            <label>
              在籍開始日（省略時は当日）
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <p>共通の役割</p>
            <RoleFields roles={defaults} change={setDefaults} />
            <button type="button" onClick={() => void run(true)}>
              一覧で確認
            </button>
          </>
        ) : (
          <>
            <p role="status">
              {done ? "登録済み" : "登録対象"} {eligible.length}人 ／ 対象外{" "}
              {rows.length - eligible.length}人 開始日 {date}
            </p>
            <div className="member-scroll">
              <table>
                <thead>
                  <tr>
                    <th>名前</th>
                    <th>メールアドレス</th>
                    <th>状態</th>
                    <th>役割</th>
                    <th>教員との紐付け</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ email, name, result, roles, teacherId }, i) => (
                    <tr key={i}>
                      <th scope="row">{name}</th>
                      <td>{email}</td>
                      {result.reason ? (
                        <td colSpan={3}>対象外（{result.reason}）</td>
                      ) : result.member ? (
                        <td colSpan={3}>
                          登録済み（{result.member.status === "approved" ? "承認済み" : "招待中"}）
                        </td>
                      ) : (
                        <>
                          <td>登録対象</td>
                          <td>
                            <RoleFields roles={roles} change={(roles) => edit(i, { roles })} />
                          </td>
                          <td>
                            {result.candidates?.length ? (
                              <label>
                                職員名簿の紐付け候補
                                <select
                                  value={teacherId}
                                  onChange={(e) => edit(i, { teacherId: e.target.value })}
                                >
                                  <option value="">紐付けない</option>
                                  {result.candidates.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.name}（{c.shortName}・{c.id}）
                                    </option>
                                  ))}
                                </select>
                              </label>
                            ) : (
                              "候補なし"
                            )}
                          </td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!done && (
              <>
                <label>
                  登録後の状態
                  <select
                    value={approve ? "approved" : "invited"}
                    onChange={(e) => setApprove(e.target.value === "approved")}
                  >
                    <option value="invited">招待中のまま</option>
                    <option value="approved">全員を承認済みにする</option>
                  </select>
                </label>
                <button type="button" disabled={!eligible.length} onClick={() => void run(false)}>
                  {eligible.length}人を登録
                </button>
              </>
            )}
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setRows([]);
                setDone(false);
                setFile(undefined);
                setError("");
                if (done) {
                  setText("");
                  setDate("");
                  setApprove(false);
                }
              }}
            >
              {done ? "別の名簿を入力" : "入力に戻る"}
            </button>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </fieldset>
    </div>
  );
}
