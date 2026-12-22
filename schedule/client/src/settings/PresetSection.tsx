import { useEffect, useState } from "react";
import {
  DEFAULT_NAME_MARK_STYLE,
  DEFAULT_SPAN_STYLE,
  NAME_MARK_STYLES,
  NAME_MARK_STYLE_LABELS,
  SPAN_STYLES,
  SPAN_STYLE_LABELS,
  SPAN_STYLE_NOTES,
  parseNameMarkStyle,
  parseSpanStyle,
  type NameMarkStyle,
  type SpanStyle,
} from "@school-manage/calendar-types";
import { NameMark } from "../cellText";
import type { KindTemplateData } from "../types";
import { ABSENCE_KINDS, DetailsNote, PRESETS, type SectionCtx } from "./shared";
import { Field, Panel, SaveBar, ScreenHead } from "./ui";

/**
 * What the old PresetSection held, in the settings page's own
 * screens (Issue #166), finished in Issue #168: the 入力のしかた
 * screen carries only how cell input opens; the absence kinds
 * that count for duty conflicts moved to the bottom of the
 * 当番と順番 screen (DutyConflictKindsEditor below); and the
 * 標準の構成 screen gathers the standard setup, the presets,
 * the default input templates and the default absence
 * classifications in one place, with the screen itself saying
 * these are rarely used and never overwrite what the school
 * already has.
 *
 * Issue #237 moves both strays to where they belong: the
 * conflict kinds stand on their own screen in the 休暇と不在
 * group (DutyConflictKindsEditor below, a screen of its own
 * now), and the 入力のしかた setting joins the 入力のひな形
 * screen (InputSettingsSection below, used by
 * TemplatesSection).
 *
 * Issue #249 puts all three on the shared parts: the
 * standard setup's two panels, the conflict kinds' panel
 * with the shared save bar, and the input setting as a panel
 * on the templates screen.
 */

export function StandardSetupSection({ ctx }: { ctx: SectionCtx }) {
  const { api, run, busy, reloadDefinitions, setNotice, setTemplates, setSubdivisions } = ctx;
  return (
    <div>
      <ScreenHead eyebrow="設定 / 最初の用意" title="標準の構成" />
      <Panel title="標準の構成と学校の種類ごとのひな形">
        <div className="sx-panelbody">
          <DetailsNote summary="この画面の操作は、学校の最初の用意のときに使うもので、ふだんはめったに使いません。">
            どの操作も、すでにあるものは上書きしません（足りないものだけが追加されます）。標準の構成を適用すると、校種に合わせた項目・表・当番などが、足りないものだけ追加されます（すでにあるものはそのまま残ります）。年休の区分（年休①など）は自治体ごとに違うため、標準の構成には含まれません。左の目次の「年休の区分」から、お住まいの自治体の区分を登録してください。
          </DetailsNote>
          <div className="settings-row">
            <button
              className="btn btn-small"
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const result = await api.applyStandardSetup();
                  await reloadDefinitions();
                  setNotice(
                    `標準の構成を適用しました（項目 ${result.insertedItemDefinitions} 件・表 ${result.insertedViews} 件を追加）`,
                  );
                })
              }
            >
              標準の構成を適用（足りないものだけ追加）
            </button>
          </div>
          <DetailsNote summary="学校の種類ごとのひな形は、最初の用意のための初期値です。">
            すでに同じキーの項目がある学校では、その項目はそのまま残ります。
          </DetailsNote>
          <div className="settings-row">
            {PRESETS.map((preset) => (
              <button
                className="btn btn-small"
                key={preset.key}
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(
                    async () => {
                      await api.applyPreset({ preset: preset.key });
                      await reloadDefinitions();
                    },
                    () => setNotice(`ひな形「${preset.label}」を適用しました`),
                  )
                }
              >
                {preset.label}を適用
              </button>
            ))}
          </div>
          <p className="dim">{PRESETS.map((p) => `${p.label}：${p.note}`).join("／")}</p>
        </div>
      </Panel>
      <Panel title="既定のひな形と分類">
        <div className="sx-panelbody">
          <p className="dim">
            既定の入力のひな形と、休暇の既定の分類を入れます。すでにあるものはそのまま残ります。
          </p>
          <div className="settings-row">
            <button
              className="btn btn-small"
              type="button"
              disabled={busy}
              onClick={() =>
                void run(
                  async () => {
                    const applied = (await api.applyDefaultKindTemplates()) as KindTemplateData[];
                    if (Array.isArray(applied)) setTemplates(applied);
                  },
                  () => setNotice("既定のひな形を入れました"),
                )
              }
            >
              既定のひな形を入れる
            </button>
            <button
              className="btn btn-small"
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const { items } = await api.applyDefaultSubdivisions();
                  const { items: now } = await api.getSubdivisions();
                  setSubdivisions(now);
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
          </div>
        </div>
      </Panel>
    </div>
  );
}

/** The absence kinds that count as duty conflicts: a screen
 *  of its own in the 休暇と不在 group (Issue #237; it stood at
 *  the bottom of the duties screen from Issue #168 until
 *  then). Saving keeps the school's other setting — how cell
 *  input opens — as it stands, because the two halves of the
 *  school settings are one stored record. */
export function DutyConflictKindsEditor({ ctx }: { ctx: SectionCtx }) {
  const { defs, api, run, busy, reloadDefinitions, setNotice } = ctx;
  const settings = defs?.settings ?? null;
  const [kinds, setKinds] = useState<string[] | null>(null);
  useEffect(() => {
    if (settings) setKinds(settings.dutyConflictAbsenceKinds);
  }, [settings]);

  const stored = settings?.dutyConflictAbsenceKinds ?? null;
  const dirty = JSON.stringify(kinds) !== JSON.stringify(stored);

  return (
    <div>
      <ScreenHead eyebrow="設定 / 休暇と不在" title="当番の競合として数える種別" />
      <Panel title="競合の種別">
        <div className="sx-panelbody">
          <fieldset className="settings-checks">
            <legend>当番の競合として数える不在の種別</legend>
            <label>
              <input
                type="checkbox"
                checked={kinds === null}
                onChange={(e) => setKinds(e.target.checked ? null : [])}
              />{" "}
              すべての種別
            </label>
            {ABSENCE_KINDS.map((kind) => (
              <label key={kind.code}>
                <input
                  type="checkbox"
                  disabled={kinds === null}
                  checked={kinds !== null && kinds.includes(kind.code)}
                  onChange={(e) =>
                    setKinds((current) => {
                      const base = current ?? [];
                      return e.target.checked
                        ? [...base, kind.code]
                        : base.filter((c) => c !== kind.code);
                    })
                  }
                />{" "}
                {kind.label}
              </label>
            ))}
          </fieldset>
        </div>
      </Panel>
      <SaveBar
        dirty={dirty}
        busy={busy}
        alwaysSave
        onCancel={() => setKinds(stored)}
        onSave={() => {
          void run(
            async () => {
              await api.saveSettings({
                inputOpener: settings?.inputOpener ?? "popover",
                dutyConflictAbsenceKinds: kinds,
              });
              await reloadDefinitions();
            },
            () => setNotice("競合の種別を保存しました"),
          );
        }}
        saveLabel="競合の種別を保存"
      />
    </div>
  );
}

export function InputSettingsSection({ ctx }: { ctx: SectionCtx }) {
  const { defs, api, run, busy, reloadDefinitions, setNotice } = ctx;
  const settings = defs?.settings ?? null;
  const [opener, setOpener] = useState<"popover" | "modal">("popover");
  useEffect(() => {
    if (settings) {
      setOpener(settings.inputOpener);
    }
  }, [settings]);

  const dirty = settings !== null && opener !== settings.inputOpener;

  return (
    <>
      <Panel title="入力のしかた">
        <div className="sx-panelbody">
          <Field label="セル入力のあとに開くもの">
            {({ id, describedBy }) => (
              <select
                id={id}
                aria-describedby={describedBy}
                aria-label="セル入力のあとに開くもの"
                value={opener}
                onChange={(e) => setOpener(e.target.value as "popover" | "modal")}
              >
                <option value="popover">すぐ下に出る小さな入力欄</option>
                <option value="modal">詳しい入力の画面</option>
              </select>
            )}
          </Field>
        </div>
      </Panel>
      <SaveBar
        dirty={dirty}
        busy={busy}
        onCancel={() => {
          if (settings) setOpener(settings.inputOpener);
        }}
        onSave={() => {
          void run(
            async () => {
              await api.saveSettings({
                inputOpener: opener,
                // The conflict kinds live on their own
                // screen now (Issue #237); the stored
                // record is one, so this save carries the
                // kinds as they stand.
                dutyConflictAbsenceKinds: settings?.dutyConflictAbsenceKinds ?? null,
              });
              await reloadDefinitions();
            },
            () => setNotice("入力のしかたを保存しました"),
          );
        }}
        saveLabel="入力のしかたを保存"
      />
    </>
  );
}

/**
 * The school's drawing for an entry covering several days
 * (Issue #267): the rows tables (month and week), the
 * transposed table and their printed documents draw it the one
 * way chosen here — 案C the line (the default), 案A the arrow,
 * 案B the frame. A school setting, so the save is an Admin's
 * (school.admin), as the input settings' is; the settings
 * screen offers it on the 表 screen, under the list of tables.
 */
export function SpanStyleSection({ ctx }: { ctx: SectionCtx }) {
  const { defs, api, run, busy, reloadDefinitions, setNotice } = ctx;
  const settings = defs?.settings ?? null;
  const stored = parseSpanStyle(settings?.spanStyle ?? DEFAULT_SPAN_STYLE);
  const [style, setStyle] = useState<SpanStyle>(stored);
  useEffect(() => {
    setStyle(stored);
  }, [stored]);
  const dirty = settings !== null && style !== stored;
  return (
    <>
      <Panel title="日付をまたぐ予定の表し方">
        <div className="sx-panelbody">
          <fieldset className="settings-checks span-style-choice">
            <legend>
              修学旅行のように何日も続く予定を、行の表（月・週）と転置の表、その印刷でどう表すかを選びます。
            </legend>
            {SPAN_STYLES.map((option) => (
              <label key={option}>
                <input
                  type="radio"
                  name="span-style"
                  aria-label={SPAN_STYLE_LABELS[option]}
                  value={option}
                  checked={style === option}
                  onChange={() => setStyle(option)}
                />{" "}
                {SPAN_STYLE_LABELS[option]}
                <span className="dim span-style-note">{SPAN_STYLE_NOTES[option]}</span>
              </label>
            ))}
          </fieldset>
        </div>
      </Panel>
      <SaveBar
        dirty={dirty}
        busy={busy}
        onCancel={() => setStyle(stored)}
        onSave={() => {
          void run(
            async () => {
              await api.saveSettings({
                inputOpener: settings?.inputOpener ?? "popover",
                dutyConflictAbsenceKinds: settings?.dutyConflictAbsenceKinds ?? null,
                spanStyle: style,
              });
              await reloadDefinitions();
            },
            () => setNotice("日付をまたぐ予定の表し方を保存しました"),
          );
        }}
        saveLabel="表し方を保存"
      />
    </>
  );
}

/** The sample the name-frame choices draw (Issue #317). */
const NAME_MARK_SAMPLE = { name: "山田", rest: "出張" };

/**
 * The school's frame for a title's leading 【名前】 (Issue
 * #317): when the bracketed word is a name on the staff
 * roster, the tables, the calendar, the week timeline, the day
 * detail and the issued documents draw it the one way chosen
 * here — the rounded box by default. A display choice only:
 * the titles keep their 【】 as written. A school setting, so
 * the save is an Admin's, and it stands on the 表 screen beside
 * the span drawing (Issue #267), as that one does.
 */
export function NameMarkStyleSection({ ctx }: { ctx: SectionCtx }) {
  const { defs, api, run, busy, reloadDefinitions, setNotice } = ctx;
  const settings = defs?.settings ?? null;
  const stored = parseNameMarkStyle(settings?.nameMarkStyle ?? DEFAULT_NAME_MARK_STYLE);
  const [style, setStyle] = useState<NameMarkStyle>(stored);
  useEffect(() => {
    setStyle(stored);
  }, [stored]);
  const dirty = settings !== null && style !== stored;
  return (
    <>
      <Panel title="予定の題名の【名前】の囲み方">
        <div className="sx-panelbody">
          <fieldset className="settings-checks name-mark-choice">
            <legend>
              「【山田】出張」のように題名の先頭にある【】の中身が職員名簿の名前のとき、表・カレンダー・印刷でその名前をどう囲むかを選びます。題名そのもの（入力画面の文字）は【】のままです。
            </legend>
            {NAME_MARK_STYLES.map((option) => (
              <label key={option}>
                <input
                  type="radio"
                  name="name-mark-style"
                  aria-label={NAME_MARK_STYLE_LABELS[option]}
                  value={option}
                  checked={style === option}
                  onChange={() => setStyle(option)}
                />{" "}
                {NAME_MARK_STYLE_LABELS[option]}
                <span className="name-mark-sample" aria-hidden="true">
                  <NameMark style={option} name={NAME_MARK_SAMPLE.name} hasRest />
                  {NAME_MARK_SAMPLE.rest}
                </span>
              </label>
            ))}
          </fieldset>
        </div>
      </Panel>
      <SaveBar
        dirty={dirty}
        busy={busy}
        onCancel={() => setStyle(stored)}
        onSave={() => {
          void run(
            async () => {
              await api.saveSettings({
                inputOpener: settings?.inputOpener ?? "popover",
                dutyConflictAbsenceKinds: settings?.dutyConflictAbsenceKinds ?? null,
                nameMarkStyle: style,
              });
              await reloadDefinitions();
            },
            () => setNotice("【名前】の囲み方を保存しました"),
          );
        }}
        saveLabel="囲み方を保存"
      />
    </>
  );
}
