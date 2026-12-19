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
import { BadgesSection } from "./settings/BadgesSection";
import { LocationsSection } from "./settings/LocationsSection";
import { DayPatternsSection, GradesClassesSection, StaffSection } from "./settings/MastersSection";
import { DutyConflictKindsEditor, StandardSetupSection } from "./settings/PresetSection";
import { RequestsSection } from "./settings/RequestsSection";
import { SubdivisionsSection } from "./settings/SubdivisionsSection";
import { TargetsSection } from "./settings/TargetsSection";
import { TemplatesSection } from "./settings/TemplatesSection";
import { ViewsSection } from "./settings/ViewsSection";
import type { RunFn, SectionCtx } from "./settings/shared";
import { Notice } from "./settings/ui";
import { NavIcon } from "./NavIcon";

/**
 * The settings page (Issue #166, first stage; Issue #168,
 * second stage): settings leaves the overlay panel for a page
 * of its own, reached from the table screen and left by
 * 「表に戻る」. The index on the left names every screen —
 * the first stage's （はじめ / 表 / 項目） and the second
 * stage's, all in the rebuilt form — and one screen stands
 * on the right. Issue #237 regroups the index by the work at
 * hand and puts a search over it, found by a screen's name or
 * by the name of a setting it holds.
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

/** The index, grouped by the work at hand (Issue #237):
 *  the tables and their printing; the duties, with the roles
 *  the staff movement names; the leave and absences, with the
 *  kinds that count against a duty standing beside the
 *  classifications; the school's basics; and the first setup.
 *  The 入力のしかた setting has no screen of its own — it
 *  stands on the 入力のひな形 screen. */
const INDEX: { group: string | null; items: { id: SettingsScreenId; label: string }[] }[] = [
  { group: null, items: [{ id: "home", label: "はじめ" }] },
  {
    group: "表と印刷",
    items: [
      { id: "views", label: "表" },
      { id: "items", label: "項目" },
      { id: "templates", label: "入力のひな形" },
    ],
  },
  {
    group: "当番",
    items: [
      { id: "duties", label: "当番と順番" },
      { id: "roles", label: "役職" },
    ],
  },
  {
    group: "休暇と不在",
    items: [
      { id: "subdivisions", label: "休暇の分類" },
      { id: "leave-slots", label: "年休の区分" },
      { id: "conflict", label: "当番の競合として数える種別" },
    ],
  },
  {
    group: "学校の基本",
    items: [
      { id: "staff", label: "教職員" },
      { id: "grades", label: "学年・クラス" },
      { id: "patterns", label: "日課と時限" },
      { id: "locations", label: "場所" },
      { id: "badges", label: "バッジ" },
      { id: "targets", label: "対象のまとまり" },
    ],
  },
  {
    group: "要望",
    items: [{ id: "requests", label: "要望の見える範囲" }],
  },
  {
    group: "最初の用意",
    items: [{ id: "standard", label: "標準の構成" }],
  },
];

/** What the search above the index finds a screen by, beyond
 *  its name (Issue #237): the settings a reader names when
 *  they come looking — an item on the screen, not the screen
 *  itself. */
const SEARCH_KEYWORDS: Partial<Record<SettingsScreenId, string[]>> = {
  views: ["時刻を表示", "公開URL", "列の幅", "見せる相手", "印刷"],
  items: ["見せる相手", "書き方"],
  templates: ["入力のしかた", "聞く順番", "種別コード"],
  duties: ["交代曜日", "期間ごとの順番"],
  roles: ["担当者"],
  subdivisions: ["年休", "特休", "分類"],
  "leave-slots": ["区分", "年休"],
  conflict: ["競合の種別", "当番の競合"],
  staff: ["異動"],
  grades: ["学年", "クラス"],
  patterns: ["時限", "時刻"],
  targets: ["スクールバス便", "課程"],
  badges: ["確認", "重要", "目印", "バッジの言葉"],
  standard: ["プリセット", "既定のひな形", "既定の休暇分類"],
  requests: ["公開範囲", "承認", "要望"],
};

/** Whether the page opens on a narrow screen, where the index
 *  starts folded. A browser without matchMedia (the tests')
 *  counts as wide. */
function narrowScreen(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(max-width: 760px)").matches;
}

export function SettingsPage({
  bootstrap,
  api,
  onClose,
  onChanged,
  onOpenPublish,
}: {
  bootstrap: BootstrapData;
  api: ScheduleApi;
  onClose: () => void;
  /** A saved setting changed the table behind the page. */
  onChanged: () => void;
  /** Opens the table screen's 発行・印刷 (Issue #237), where
   *  the print settings live. Absent when there is no table
   *  behind the page to print. */
  onOpenPublish?: (() => void) | undefined;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const focusHeadingOnMove = useRef(false);
  const [screen, setScreen] = useState<SettingsScreenId>("home");
  const [query, setQuery] = useState("");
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
  // The index on a narrow screen (Issue #249): the mockup folds
  // it into 「設定メニュー」 under 760px, so the screen comes
  // first; on a wider screen it always stands open.
  const [menuOpen, setMenuOpen] = useState(() => !narrowScreen());
  const [narrow, setNarrow] = useState(() => narrowScreen());

  // The width can change while the page stands (a phone turned
  // sideways, a window widened): follow it, and hand the index
  // back when the screen grows past the fold — up there the
  // 「設定メニュー」 summary that could reopen it is not shown,
  // so a fold left over from the narrow screen would strand
  // the index and the search with no way to open them.
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(max-width: 760px)");
    const onChange = (event: MediaQueryListEvent) => {
      setNarrow(event.matches);
      if (!event.matches) setMenuOpen(true);
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  // A page, not a dialog: the heading takes the focus on
  // arrival, and 「表に戻る」 hands it back to the button that
  // opened the page (the App's side of the move).
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  // Arriving by way of the search (Issue #237): the result
  // button that was pressed leaves the page when the query
  // clears, and the keyboard's place would go with it, so the
  // screen's own heading takes the focus instead — the same
  // landing the page's heading gives on arrival.
  const focusScreenHeading = useCallback(() => {
    const heading = screenRef.current?.querySelector("h2");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus();
    }
  }, []);

  useEffect(() => {
    if (!focusHeadingOnMove.current) return;
    focusHeadingOnMove.current = false;
    focusScreenHeading();
  }, [screen, focusScreenHeading]);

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
    openPublish: onOpenPublish,
  };

  // The search over the index (Issue #237): a screen is found
  // by its own name, or by the name of a setting it holds.
  const trimmedQuery = query.trim();
  const searchResults: {
    id: SettingsScreenId;
    label: string;
    note: string | null;
  }[] = [];
  if (trimmedQuery) {
    for (const entry of INDEX) {
      for (const item of entry.items) {
        const byName = item.label.includes(trimmedQuery);
        const matchedKeyword = (SEARCH_KEYWORDS[item.id] ?? []).find((keyword) =>
          keyword.includes(trimmedQuery),
        );
        if (byName || matchedKeyword) {
          searchResults.push({
            id: item.id,
            label: item.label,
            note: byName ? entry.group : (matchedKeyword ?? entry.group),
          });
        }
      }
    }
  }

  const screenBody = () => {
    switch (screen) {
      case "home":
        return <HomeScreen ctx={ctx} go={setScreen} />;
      case "views":
        return <ViewsSection ctx={ctx} />;
      case "items":
        return <ItemsSection ctx={ctx} />;
      case "templates":
        return <TemplatesSection ctx={ctx} go={setScreen} />;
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
      case "badges":
        return <BadgesSection ctx={ctx} />;
      case "targets":
        return <TargetsSection ctx={ctx} />;
      case "subdivisions":
        return <SubdivisionsSection ctx={ctx} go={setScreen} />;
      case "leave-slots":
        return <LeaveSlotsSection ctx={ctx} />;
      case "roles":
        return <RolesSection ctx={ctx} />;
      case "conflict":
        return <DutyConflictKindsEditor ctx={ctx} />;
      case "requests":
        return <RequestsSection ctx={ctx} />;
      case "standard":
        return <StandardSetupSection ctx={ctx} />;
    }
  };

  return (
    <main className="settings-page">
      <header className="settings-topbar">
        {/* At the band's left end, over the index (Issue #265):
            the shortest reach from the menu, first in the Tab
            order, and in the same place on a narrow screen. */}
        <button type="button" className="btn sx-back" onClick={onClose}>
          <NavIcon name="back" />
          表に戻る
        </button>
        <div className="sx-brand">
          <span className="sx-brandmark" aria-hidden="true">
            <NavIcon name="school" />
          </span>
          <div>
            <h1 ref={headingRef} tabIndex={-1}>
              設定
            </h1>
            <span className="sx-brand-sub">{bootstrap.school.name}</span>
          </div>
        </div>
      </header>
      {defs === null || masters === null || subdivisions === null ? (
        <div className="sx-loading">
          {error && <Notice tone="error">{error}</Notice>}
          <p>読み込み中…</p>
        </div>
      ) : (
        <div className="settings-layout">
          <details
            className="sx-aside"
            open={menuOpen || !narrow}
            onToggle={(e) => setMenuOpen((e.currentTarget as HTMLDetailsElement).open)}
          >
            <summary className="sx-aside-summary">設定メニュー</summary>
            <nav className="settings-index" aria-label="設定の目次">
              <div className="settings-search">
                <NavIcon name="search" />
                <input
                  type="search"
                  aria-label="設定を探す"
                  placeholder="設定を探す"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              {trimmedQuery ? (
                searchResults.length === 0 ? (
                  <p className="dim">「{trimmedQuery}」に合う設定は見つかりませんでした。</p>
                ) : (
                  searchResults.map((result) => (
                    <button
                      key={result.id}
                      type="button"
                      className="settings-index-item"
                      aria-current={screen === result.id ? "page" : undefined}
                      onClick={() => {
                        if (result.id === screen) {
                          // Already here: the heading is on the
                          // page now, so hand it the focus before
                          // this button leaves with the query.
                          focusScreenHeading();
                        } else {
                          focusHeadingOnMove.current = true;
                          setScreen(result.id);
                        }
                        setQuery("");
                      }}
                    >
                      {result.label}
                      {result.note && <span className="settings-search-note">{result.note}</span>}
                    </button>
                  ))
                )
              ) : (
                INDEX.map((entry, gi) => (
                  <div key={gi} style={{ display: "contents" }}>
                    {entry.group && <p className="settings-index-group">{entry.group}</p>}
                    {entry.items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="settings-index-item"
                        aria-current={screen === item.id ? "page" : undefined}
                        onClick={() => {
                          setScreen(item.id);
                          if (narrow) setMenuOpen(false);
                        }}
                      >
                        {item.id === "home" && <NavIcon name="home" />}
                        {item.label}
                      </button>
                    ))}
                  </div>
                ))
              )}
            </nav>
          </details>
          <div className="settings-screen" ref={screenRef}>
            {error && <Notice tone="error">{error}</Notice>}
            {notice && <Notice tone="ok">{notice}</Notice>}
            {screenBody()}
          </div>
        </div>
      )}
    </main>
  );
}
