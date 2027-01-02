import { useEffect, useState } from "react";
import type { SchoolType } from "@school-manage/calendar-types";
import { ApiError, type LoginApi, type OperatorSchool } from "./api";

/**
 * The operator's section of the signed-in screen (Issue #417):
 * every school on the platform, each with the way into its
 * schedule. It stands apart from the person's own schools — 学校を
 * 選び直す enters by membership, this enters as an operator. The
 * screen mounts it only when /me says the person is an operator,
 * and that is for display alone: the server judges the list and
 * every entry again. A refusal (the entry switched off, an operator
 * removed since) is shown in the server's wording.
 */

// The names are calendar-types' SCHOOL_TYPE_LABELS, repeated here
// because importing the value would bring the package's schemas
// into this small page; the type keeps the two in step.
const SCHOOL_TYPE_NAMES: Record<SchoolType, string> = {
  elementary: "小学校",
  junior_high: "中学校",
  compulsory: "義務教育学校",
};

type ListState =
  | { name: "loading" }
  | { name: "failed"; message: string }
  | { name: "ready"; schools: OperatorSchool[] };

export interface OperatorSectionProps {
  api: LoginApi;
  navigate: (url: string) => void;
}

/** The server's wording when it answered, else the given one: a
 *  lost connection throws the browser's own English message. */
function reasonOf(cause: unknown, fallback: string): string {
  return cause instanceof ApiError ? cause.message : fallback;
}

export function OperatorSection({ api, navigate }: OperatorSectionProps) {
  const [list, setList] = useState<ListState>({ name: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [entering, setEntering] = useState(false);
  const [entryError, setEntryError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setList({ name: "loading" });
    api.operatorSchools().then(
      (schools) => {
        if (!cancelled) setList({ name: "ready", schools });
      },
      (cause: unknown) => {
        if (cancelled) return;
        setList({
          name: "failed",
          message: reasonOf(cause, "通信できませんでした。接続を確かめてください。"),
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [api, attempt]);

  async function handleEnter(school: OperatorSchool) {
    setEntering(true);
    setEntryError(null);
    try {
      await api.enterAsOperator(school.schoolId);
      // Always the chosen school's schedule: a return path belongs
      // to the login that carried it, not to this entry.
      navigate(`/${school.slug}/schedule/`);
    } catch (cause) {
      setEntryError(
        `${school.name}に入室できませんでした。${reasonOf(cause, "通信できませんでした。時間をおいてもう一度お試しください。")}`,
      );
    } finally {
      setEntering(false);
    }
  }

  return (
    <section className="operator" aria-labelledby="operator-heading">
      <h2 id="operator-heading">運営者として入室する学校</h2>
      <p>所属とは別に、運営者として各学校の行事予定表を開きます。</p>
      {entryError ? (
        <p className="error" role="alert">
          {entryError}
        </p>
      ) : null}
      {list.name === "loading" ? <p>学校の一覧を読み込み中…</p> : null}
      {list.name === "failed" ? (
        <>
          <p className="error" role="alert">
            学校の一覧を読み込めませんでした。{list.message}
          </p>
          <button
            type="button"
            className="secondary"
            onClick={() => setAttempt((current) => current + 1)}
          >
            もう一度読み込む
          </button>
        </>
      ) : null}
      {list.name === "ready" && list.schools.length === 0 ? (
        <p>入室できる学校がありません。</p>
      ) : null}
      {list.name === "ready" && list.schools.length > 0 ? (
        <ul className="operator-schools">
          {list.schools.map((school) => (
            <li key={school.schoolId}>
              <span>
                {school.name}
                {school.schoolType ? (
                  <span className="school-type">{SCHOOL_TYPE_NAMES[school.schoolType]}</span>
                ) : null}
              </span>
              <button
                type="button"
                className="secondary"
                aria-label={`${school.name}の行事予定表を開く`}
                disabled={entering}
                onClick={() => void handleEnter(school)}
              >
                行事予定表を開く
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
