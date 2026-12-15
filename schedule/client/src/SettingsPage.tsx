import { useCallback, useEffect, useRef, useState } from "react";
import type { ScheduleApi } from "./api";
import type {
  AbsenceSubdivisionData,
  BootstrapData,
  DefinitionSetData,
  DutyDefinitionData,
  KindTemplateData,
  MastersData,
  ViewDefinitionData,
} from "./types";
import { DutiesSection } from "./settings/DutiesSection";
import { HomeScreen, type SettingsScreenId } from "./settings/HomeScreen";
import { ItemsSection } from "./settings/ItemDefinitionsSection";
import { LeaveSlotsSection } from "./settings/LeaveSlotsSection";
import { RolesSection } from "./settings/RolesSection";
import { LocationsSection } from "./settings/LocationsSection";
import { DayPatternsSection, GradesClassesSection, StaffSection } from "./settings/MastersSection";
import { InputSettingsSection, StandardSetupSection } from "./settings/PresetSection";
import { SubdivisionsSection } from "./settings/SubdivisionsSection";
import { TargetsSection } from "./settings/TargetsSection";
import { TemplatesSection } from "./settings/TemplatesSection";
import { ViewsSection } from "./settings/ViewsSection";
import type { RunFn, SectionCtx } from "./settings/shared";

/**
 * The settings page (Issue #166, first stage; Issue #168,
 * second stage): settings leaves the overlay panel for a page
 * of its own, reached from the table screen and left by
 * 「表に戻る」. The index on the left names every screen —
 * the first stage's （はじめ / 表 / 項目） and the second
 * stage's, all in the rebuilt form — and one screen stands
 * on the right.
 *
 * The state and the run / delete helpers are the old panel's,
 * unchanged: the loaded definition set and masters, the
 * bootstrap's views / duties / templates, and the two-step
 * delete whose second step spells out what disappears. Who
 * sees this page is the App's choice (Admin only, by the
 * definition.write permission); the guard that matters is the
 * server's, and a refusal surfaces here as the page's error
 * line.
 */

/** The error line's text (Issue #99): the head names the
 *  operation that failed — 保存 / 削除 / 読み込み — and the
 *  detail after it is the error's own wording, unchanged. With
 *  no detail to show, the line is the bare text (for the first
 *  load, the page's own "the settings could not be read"). */
function errorLine(head: string, cause: unknown, bare = head): string {
  return cause instanceof Error && cause.message ? `${head}：${cause.message}` : bare;
}

const INDEX: { group: string | null; items: { id: SettingsScreenId; label: string }[] }[] = [
  { group: null, items: [{ id: "home", label: "はじめ" }] },
  {
    group: "表と項目",
    items: [
      { id: "views", label: "表" },
      { id: "items", label: "項目" },
      { id: "templates", label: "入力のひな形" },
    ],
  },
  { group: "当番", items: [{ id: "duties", label: "当番と順番" }] },
  {
    group: "学校の情報",
    items: [
      { id: "staff", label: "教職員" },
      { id: "grades", label: "学年・クラス" },
      { id: "patterns", label: "日課と時限" },
      { id: "locations", label: "場所" },
      { id: "targets", label: "対象のまとまり" },
      { id: "subdivisions", label: "休暇の分類" },
      { id: "leave-slots", label: "年休の区分" },
      { id: "roles", label: "役職" },
    ],
  },
  {
    group: "学校の設定",
    items: [
      { id: "input", label: "入力のしかた" },
      { id: "standard", label: "標準の構成" },
    ],
  },
];

export function SettingsPage({
  bootstrap,
  api,
  onClose,
  onChanged,
}: {
  bootstrap: BootstrapData;
  api: ScheduleApi;
  onClose: () => void;
  /** A saved setting changed the table behind the page. */
  onChanged: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [screen, setScreen] = useState<SettingsScreenId>("home");
  const [defs, setDefs] = useState<DefinitionSetData | null>(null);
  const [masters, setMasters] = useState<MastersData | null>(null);
  const [subdivisions, setSubdivisions] = useState<AbsenceSubdivisionData[] | null>(null);
  const [views, setViews] = useState<ViewDefinitionData[]>(bootstrap.views);
  const [duties, setDuties] = useState<DutyDefinitionData[]>(bootstrap.dutyDefinitions);
  const [templates, setTemplates] = useState<KindTemplateData[]>(bootstrap.kindTemplates);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);

  // A page, not a dialog: the heading takes the focus on
  // arrival, and 「表に戻る」 hands it back to the button that
  // opened the page (the App's side of the move).
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    setViews(bootstrap.views);
    setDuties(bootstrap.dutyDefinitions);
    setTemplates(bootstrap.kindTemplates);
  }, [bootstrap]);

  const reloadDefinitions = useCallback(async () => {
    setDefs(await api.getDefinitions());
  }, [api]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.getDefinitions(), api.getMasters(), api.getSubdivisions()])
      .then(([definitionSet, masterSet, subdivisionSet]) => {
        if (cancelled) return;
        setDefs(definitionSet);
        setMasters(masterSet);
        setSubdivisions(subdivisionSet.items);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(errorLine("読み込めませんでした", cause, "設定を読み込めませんでした"));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  const run: RunFn = async (action, done, kind = "save", options) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    setConfirmKey(null);
    try {
      await action();
      done?.();
      onChanged();
    } catch (cause) {
      setError(
        errorLine(kind === "delete" ? "削除できませんでした" : "保存できませんでした", cause),
      );
      // A run that saved part of its work before failing (the
      // subdivisions' reorder, Issue #108) still changed what
      // is stored, so the table behind the page is re-read
      // too — the absence modal's choices among it. The error
      // line above stands either way.
      if (options?.reloadOnFailure) onChanged();
    } finally {
      setBusy(false);
    }
  };

  /** A two-step delete button: the first click arms it, the
   *  second (on the same row) deletes. Any other action disarms.
   *  A section may pass a confirm note naming what the delete
   *  cascades to; it is shown while the button is armed, before
   *  the second click (PR #78 re-review). */
  const deleteButton = (
    key: string,
    label: string,
    action: () => Promise<unknown>,
    confirmNote?: string,
  ) => (
    <>
      <button
        type="button"
        // Armed, the button wears the common danger look:
        // the second step of a two-step delete is where
        // btn-danger belongs (Issue #169's place for it,
        // PR #171 review).
        className={confirmKey === key ? "btn btn-danger" : undefined}
        disabled={busy}
        onClick={() => {
          if (confirmKey === key) {
            void run(action, undefined, "delete");
          } else {
            setConfirmKey(key);
          }
        }}
      >
        {confirmKey === key ? `本当に${label}` : label}
      </button>
      {confirmKey === key && confirmNote && (
        <span className="settings-delete-note">{confirmNote}</span>
      )}
    </>
  );

  const ctx: SectionCtx = {
    api,
    bootstrap,
    busy,
    run,
    deleteButton,
    defs,
    setDefs,
    masters,
    setMasters,
    views,
    setViews,
    duties,
    setDuties,
    templates,
    setTemplates,
    subdivisions,
    setSubdivisions,
    reloadDefinitions,
    setNotice,
  };

  const screenBody = () => {
    switch (screen) {
      case "home":
        return <HomeScreen ctx={ctx} go={setScreen} />;
      case "views":
        return <ViewsSection ctx={ctx} />;
      case "items":
        return <ItemsSection ctx={ctx} />;
      case "templates":
        return <TemplatesSection ctx={ctx} />;
      case "duties":
        return <DutiesSection ctx={ctx} />;
      case "staff":
        return <StaffSection ctx={ctx} />;
      case "grades":
        return <GradesClassesSection ctx={ctx} />;
      case "patterns":
        return <DayPatternsSection ctx={ctx} />;
      case "locations":
        return <LocationsSection ctx={ctx} />;
      case "targets":
        return <TargetsSection ctx={ctx} />;
      case "subdivisions":
        return <SubdivisionsSection ctx={ctx} />;
      case "leave-slots":
        return <LeaveSlotsSection ctx={ctx} />;
      case "roles":
        return <RolesSection ctx={ctx} />;
      case "input":
        return (
          <div>
            <h2>入力のしかた</h2>
            <InputSettingsSection ctx={ctx} />
          </div>
        );
      case "standard":
        return (
          <div>
            <h2>標準の構成</h2>
            <StandardSetupSection ctx={ctx} />
          </div>
        );
    }
  };

  return (
    <main className="settings-page">
      <div className="settings-topbar">
        <button type="button" className="btn btn-quiet" onClick={onClose}>
          ← 表に戻る
        </button>
        <h1 ref={headingRef} tabIndex={-1}>
          設定
        </h1>
        <span className="dim">{bootstrap.school.name}</span>
      </div>
      {error && (
        <p className="duty-panel-error" role="alert">
          {error}
        </p>
      )}
      {notice && <p className="cell-notice">{notice}</p>}
      {defs === null || masters === null || subdivisions === null ? (
        <p>読み込み中…</p>
      ) : (
        <div className="settings-layout">
          <nav className="settings-index" aria-label="設定の目次">
            {INDEX.map((entry, gi) => (
              <div key={gi} style={{ display: "contents" }}>
                {entry.group && <p className="settings-index-group">{entry.group}</p>}
                {entry.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="settings-index-item"
                    aria-current={screen === item.id ? "page" : undefined}
                    onClick={() => setScreen(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            ))}
          </nav>
          <div className="settings-screen">{screenBody()}</div>
        </div>
      )}
    </main>
  );
}
