import { useEffect, useState } from "react";
import type { RequestVisibilityData } from "../types";
import type { SectionCtx } from "./shared";
import { Panel, SaveBar, ScreenHead } from "./ui";

/**
 * Who may see the staff's requests (Issue #266 論点4, ODN's own
 * words: 「公開範囲は設定で変えられるようにしてください」): a
 * screen of its own, saved on the school's settings record. The
 * server holds the line — a request a reader may not see is
 * never sent to them — so this screen only chooses.
 *
 * A leave request's contents stay with the Admin and the person
 * under either choice (論点4付随); the screen says so plainly.
 * Saving keeps the record's other halves (how cell input opens,
 * the conflict kinds) as they stand.
 */
const CHOICES: { value: RequestVisibilityData; label: string; note: string }[] = [
  {
    value: "requester_and_editors",
    label: "出した本人と、行事担当・管理者だけ",
    note: "ほかの教職員には、要望も表の印も見えません（初めはこちらです）。",
  },
  {
    value: "all_staff",
    label: "教職員全員",
    note: "すべての教職員が、要望の中身と表の印を見られます。承認・却下できるのは行事担当と管理者だけです。",
  },
];

export function RequestsSection({ ctx }: { ctx: SectionCtx }) {
  const { defs, api, run, busy, reloadDefinitions, setNotice } = ctx;
  const settings = defs?.settings ?? null;
  const stored: RequestVisibilityData = settings?.requestVisibility ?? "requester_and_editors";
  const [choice, setChoice] = useState<RequestVisibilityData>(stored);
  useEffect(() => {
    setChoice(stored);
  }, [stored]);

  return (
    <div>
      <ScreenHead
        eyebrow="設定 / 要望"
        title="要望の見える範囲"
        lead="閲覧だけの教職員が出す、行事・出張・休暇の要望を、だれが見られるかを決めます。"
      />
      <Panel title="見える範囲">
        <div className="sx-panelbody">
          <fieldset className="settings-checks request-visibility">
            <legend>要望が見える人</legend>
            {CHOICES.map((c) => (
              <label key={c.value} className="request-visibility-choice">
                <input
                  type="radio"
                  name="request-visibility"
                  value={c.value}
                  checked={choice === c.value}
                  onChange={() => setChoice(c.value)}
                />{" "}
                <span>
                  <strong>{c.label}</strong>
                  <span className="request-visibility-note">{c.note}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <p className="input-hint">
            休暇の要望の中身（分類・理由など）は、どちらを選んでも、出した本人・休暇を取る本人・管理者だけが見られます。休暇の要望を承認できるのは管理者だけです。
          </p>
        </div>
      </Panel>
      <SaveBar
        dirty={choice !== stored}
        busy={busy}
        onCancel={() => setChoice(stored)}
        onSave={() => {
          void run(
            async () => {
              await api.saveSettings({
                inputOpener: settings?.inputOpener ?? "popover",
                dutyConflictAbsenceKinds: settings?.dutyConflictAbsenceKinds ?? null,
                requestVisibility: choice,
              });
              await reloadDefinitions();
            },
            () => setNotice("要望の見える範囲を保存しました"),
          );
        }}
        saveLabel="見える範囲を保存"
      />
    </div>
  );
}
