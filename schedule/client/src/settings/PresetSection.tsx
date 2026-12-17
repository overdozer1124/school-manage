import { useEffect, useState } from "react";
import type { KindTemplateData } from "../types";
import { ABSENCE_KINDS, PRESETS, Section, type SectionCtx } from "./shared";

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
 */

export function StandardSetupSection({ ctx }: { ctx: SectionCtx }) {
  const { api, run, busy, reloadDefinitions, setNotice, setTemplates, setSubdivisions } = ctx;
  return (
    <div>
      <Section title="標準の構成とプリセット">
        <p className="dim">
          この画面の操作は、学校の最初の用意のときに使うもので、ふだんはめったに使いません。どの操作も、すでにあるものは上書きしません（足りないものだけが追加されます）。
        </p>
        <p className="dim">
          標準の構成を適用すると、校種に合わせた項目・表・当番などが、足りないものだけ追加されます（すでにあるものはそのまま残ります）。
        </p>
        <p className="dim">
          休暇の区分（年休①など）は自治体ごとに違うため、標準の構成には含まれません。左の目次の「年休の区分」から、お住まいの自治体の区分を登録してください。
        </p>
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
        <p className="dim">
          プリセットは初期値です。すでに同じキーの項目がある学校では、その項目はそのまま残ります。
        </p>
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
                  () => setNotice(`プリセット「${preset.label}」を適用しました`),
                )
              }
            >
              {preset.label}を適用
            </button>
          ))}
        </div>
        <p className="dim">{PRESETS.map((p) => `${p.label}：${p.note}`).join("／")}</p>
      </Section>
      <Section title="既定のひな形と分類">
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
                () => setNotice("既定の種別テンプレートを適用しました"),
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
      </Section>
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

  return (
    <div>
      <h2>当番の競合として数える種別</h2>
      <div className="settings-form">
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
        <div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() =>
              void run(
                async () => {
                  await api.saveSettings({
                    inputOpener: settings?.inputOpener ?? "popover",
                    dutyConflictAbsenceKinds: kinds,
                  });
                  await reloadDefinitions();
                },
                () => setNotice("学校設定を保存しました"),
              )
            }
          >
            競合の種別を保存
          </button>
        </div>
      </div>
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

  return (
    <Section title="入力のしかた">
      <div className="settings-form">
        <label>
          セル入力のあとに開くもの{" "}
          <select
            aria-label="セル入力のあとに開くもの"
            value={opener}
            onChange={(e) => setOpener(e.target.value as "popover" | "modal")}
          >
            <option value="popover">クイック入力ポップオーバー</option>
            <option value="modal">詳細モーダル</option>
          </select>
        </label>
        <div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() =>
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
                () => setNotice("学校設定を保存しました"),
              )
            }
          >
            学校設定を保存
          </button>
        </div>
      </div>
    </Section>
  );
}
