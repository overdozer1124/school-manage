import { useId, useState } from "react";
import { NavIcon, type NavIconName } from "../NavIcon";
import type { ItemDefinitionData, MastersData, ViewDefinitionData } from "../types";
import type { SectionCtx } from "./shared";
import { EmptyState, IconTile, ScreenHead, SectionHead, Tag } from "./ui";

/**
 * The settings page's opening screen (Issue #166): the school's
 * state at a glance (how many views, items, duties and staff),
 * the things worth a look — derived on the client from the
 * definitions already read, never a new read — and the common
 * fixes, each leading to the screen that makes it. Nothing here
 * blocks the work: a hint names what could be tidier, and says
 * the tables work as they are.
 *
 * Issue #237 adds the first setup's order at the head: until
 * every step holds something, the steps stand open with the
 * next one named; once all are done the list folds away and
 * the common fixes take the top.
 *
 * Issue #249 rebuilds the screen in the mockup's shape, from
 * the shared parts (./ui): the counts as tiles that lead to
 * their screens, the common fixes as cards with an icon and a
 * line of what each does, the hints as rows in one panel with
 * their count. The words decided in #236 / #237 stay.
 */

export type SettingsScreenId =
  | "home"
  | "views"
  | "items"
  | "templates"
  | "duties"
  | "staff"
  | "grades"
  | "patterns"
  | "locations"
  | "badges"
  | "targets"
  | "subdivisions"
  | "leave-slots"
  | "roles"
  | "conflict"
  | "requests"
  | "standard";

export interface SettingsHint {
  text: string;
  screen: SettingsScreenId;
  actionLabel: string;
}

/** The item ids a view shows as daily-item columns. */
function itemIdsOf(view: ViewDefinitionData): string[] {
  return view.columns
    .filter((c) => c.sourceKind === "daily_item" && c.itemDefinitionId)
    .map((c) => c.itemDefinitionId as string)
    .sort();
}

/** What is worth a look, from the loaded definitions alone.
 *  Pure, so the judgement itself is testable without a screen. */
export function settingsHints(input: {
  views: ViewDefinitionData[];
  items: ItemDefinitionData[];
  masters: MastersData | null;
}): SettingsHint[] {
  const hints: SettingsHint[] = [];
  const listed = input.views.filter((v) => !v.isArchived);

  // The family tables (guardian / student and their kin) are
  // printed and handed out as a set; when their columns differ,
  // the same day reads differently from one to the next.
  const familyViews = listed.filter((v) => v.audience === "family");
  if (familyViews.length >= 2) {
    const first = itemIdsOf(familyViews[0] as ViewDefinitionData).join(",");
    const differing = familyViews.filter((v) => itemIdsOf(v).join(",") !== first);
    if (differing.length > 0) {
      hints.push({
        text: `保護者・生徒向けの表で、列がそろっていないものがあります（${differing
          .map((v) => v.name)
          .join("、")}）。直さなくても使えます。`,
        screen: "views",
        actionLabel: "表の画面で見る",
      });
    }
  }

  // An item no listed view shows as a column can be filled in
  // nowhere: it was likely meant for a table, or retired.
  const usedItemIds = new Set(listed.flatMap((v) => itemIdsOf(v)));
  const unused = input.items.filter((i) => i.isActive !== false && !usedItemIds.has(i.id));
  if (unused.length > 0) {
    hints.push({
      text: `どの表の列にも入っていない項目があります（${unused
        .map((i) => i.name)
        .join("、")}）。直さなくても使えます。`,
      screen: "items",
      actionLabel: "項目の画面で見る",
    });
  }

  // A staff record with no login person linked cannot be
  // recognised as its owner anywhere the person matters.
  const staff = input.masters?.staff ?? [];
  const unlinked = staff.filter((s) => {
    const personId = s["personId"];
    return s["active"] !== false && (typeof personId !== "string" || personId === "");
  });
  if (unlinked.length > 0) {
    hints.push({
      text: `ログインの利用者と結び付いていない教職員がいます（${unlinked
        .map((s) => (typeof s["name"] === "string" ? s["name"] : ""))
        .filter(Boolean)
        .join("、")}）。直さなくても使えます。`,
      screen: "staff",
      actionLabel: "教職員の画面で見る",
    });
  }

  return hints;
}

export interface SetupStep {
  label: string;
  screen: SettingsScreenId;
  done: boolean;
}

/** The first setup's order (Issue #237): what a school
 *  prepares first, in the order the screens build on one
 *  another — the staff the duties and roles name, the grades
 *  and day patterns the tables stand on, the items the views
 *  carry as columns. A step counts as done when its screen
 *  already holds something; the judgement is the counts
 *  alone, so it is testable without a screen. */
export function setupSteps(counts: {
  staff: number;
  grades: number;
  dayPatterns: number;
  items: number;
  views: number;
  duties: number;
}): SetupStep[] {
  return [
    { label: "教職員", screen: "staff", done: counts.staff > 0 },
    { label: "学年・クラス", screen: "grades", done: counts.grades > 0 },
    { label: "日課", screen: "patterns", done: counts.dayPatterns > 0 },
    { label: "項目", screen: "items", done: counts.items > 0 },
    { label: "表", screen: "views", done: counts.views > 0 },
    { label: "当番", screen: "duties", done: counts.duties > 0 },
  ];
}

/** The common fixes (Issue #166), each with its icon and a
 *  short line of what it does (the mockup's よく使う設定
 *  cards, Issue #249). */
const COMMON_FIXES: {
  label: string;
  note: string;
  icon: NavIconName;
  screen: SettingsScreenId;
}[] = [
  { label: "表に列を追加", note: "表に出す項目を増やす", icon: "plus", screen: "views" },
  { label: "見せる相手を変える", note: "項目を見せる相手を見直す", icon: "eye", screen: "items" },
  { label: "当番の順番を直す", note: "担当する人の並びを変える", icon: "sort", screen: "duties" },
  { label: "教職員の異動", note: "教職員の情報を直す", icon: "people", screen: "staff" },
  {
    label: "日課の時刻を直す",
    note: "時限の始まりと終わりを直す",
    icon: "clock",
    screen: "patterns",
  },
  { label: "公開URLを出す", note: "公開用のリンクを確かめる", icon: "link", screen: "views" },
];

/** Which icon a hint's row wears, by the screen it leads to. */
const HINT_ICON: Partial<Record<SettingsScreenId, NavIconName>> = {
  views: "table",
  items: "list",
  staff: "people",
};

export function HomeScreen({
  ctx,
  go,
}: {
  ctx: SectionCtx;
  go: (screen: SettingsScreenId) => void;
}) {
  const { bootstrap, defs, masters, views, duties } = ctx;
  const items = defs?.itemDefinitions ?? [];
  const listedViews = views.filter((v) => !v.isArchived);
  const hints = settingsHints({ views, items, masters });
  const staffCount = masters?.staff.length ?? bootstrap.masters.staff.length;
  const [stepsOpen, setStepsOpen] = useState(false);
  const idBase = useId();

  // The first setup's progress (Issue #237): judged from the
  // loaded masters and definitions, with the bootstrap's own
  // masters as the fallback while the page's reads are the
  // record — the same fallback the staff count above uses.
  const steps = setupSteps({
    staff: staffCount,
    grades: masters ? masters.grade.length + masters.class.length : bootstrap.masters.grades.length,
    dayPatterns: masters?.day_pattern.length ?? bootstrap.masters.dayPatterns.length,
    items: items.length,
    views: listedViews.length,
    duties: duties.length,
  });
  const allDone = steps.every((step) => step.done);
  const nextIndex = steps.findIndex((step) => !step.done);
  const stepsList = (
    <ol className="settings-setup-list sx-rows">
      {steps.map((step, i) => (
        <li key={step.screen} className={i === nextIndex ? "sx-row is-next" : "sx-row"}>
          <span className="settings-setup-state">
            {step.done ? "✓ 済み" : i === nextIndex ? "次にすること" : "まだ"}
          </span>
          <span className="sx-row-main">
            {i + 1}. {step.label}
          </span>
          <button type="button" className="btn btn-small" onClick={() => go(step.screen)}>
            {step.label}の画面へ
          </button>
        </li>
      ))}
    </ol>
  );

  const counts: { label: string; value: string; icon: NavIconName; screen: SettingsScreenId }[] = [
    { label: "表", value: `${listedViews.length}件`, icon: "table", screen: "views" },
    { label: "項目", value: `${items.length}件`, icon: "list", screen: "items" },
    { label: "当番", value: `${duties.length}件`, icon: "sort", screen: "duties" },
    { label: "教職員", value: `${staffCount}名`, icon: "people", screen: "staff" },
  ];

  return (
    <div className="sx-home">
      <ScreenHead
        eyebrow={`${bootstrap.school.name} / 設定`}
        title="はじめに"
        lead="行事予定の表、当番、学校の基本を、ここから用意し、直します。"
      />
      {!allDone && (
        <section className="sx-section" aria-labelledby={`${idBase}-setup`}>
          <SectionHead
            id={`${idBase}-setup`}
            title="最初の用意"
            aside={<span className="sx-note">最初は、この順番で用意すると迷いません。</span>}
          />
          <p className="sx-lead">済んだところは、そのまま使えます。</p>
          {stepsList}
        </section>
      )}
      <div className="settings-home-counts sx-stats" aria-label="登録の状況" role="group">
        {counts.map((count) => (
          <button
            key={count.label}
            type="button"
            className="sx-stat"
            onClick={() => go(count.screen)}
          >
            <IconTile name={count.icon} />
            <span>
              <span className="sx-stat-label">{count.label}</span>
              <strong>{count.value}</strong>
            </span>
          </button>
        ))}
      </div>
      <section className="sx-section" aria-labelledby={`${idBase}-fixes`}>
        <SectionHead id={`${idBase}-fixes`} title="よくある直しかた" />
        <div className="settings-fix-list sx-actions">
          {COMMON_FIXES.map((fix, i) => (
            <button
              key={fix.label}
              type="button"
              className="sx-action"
              aria-labelledby={`${idBase}-fix-${i}`}
              aria-describedby={`${idBase}-fix-${i}-note`}
              onClick={() => go(fix.screen)}
            >
              <IconTile name={fix.icon} />
              <span>
                <strong id={`${idBase}-fix-${i}`}>{fix.label}</strong>
                <span className="sx-action-note" id={`${idBase}-fix-${i}-note`}>
                  {fix.note}
                </span>
              </span>
              <span className="sx-chev" aria-hidden="true">
                <NavIcon name="right" />
              </span>
            </button>
          ))}
        </div>
      </section>
      <section className="sx-section" aria-labelledby={`${idBase}-hints`}>
        <SectionHead
          id={`${idBase}-hints`}
          title="見ておくとよいところ"
          aside={
            hints.length > 0 ? (
              <>
                <Tag tone="warn">{hints.length}件</Tag>
                <span className="sx-note">今すぐ直さなくても使えます</span>
              </>
            ) : undefined
          }
        />
        {hints.length === 0 ? (
          <EmptyState>今のところ、気になるところはありません。</EmptyState>
        ) : (
          <ul className="settings-hint-list sx-panel sx-rows">
            {hints.map((hint) => (
              <li key={hint.text} className="sx-row sx-review">
                <IconTile name={HINT_ICON[hint.screen] ?? "alert"} tone="warn" />
                <span className="sx-row-main">{hint.text}</span>
                <button type="button" className="btn btn-small" onClick={() => go(hint.screen)}>
                  {hint.actionLabel}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {allDone && (
        <section className="sx-section" aria-labelledby={`${idBase}-setup`}>
          <SectionHead
            id={`${idBase}-setup`}
            title="最初の用意"
            aside={
              <button
                type="button"
                className="btn btn-small"
                aria-expanded={stepsOpen}
                onClick={() => setStepsOpen((open) => !open)}
              >
                {stepsOpen ? "一覧をたたむ" : "一覧を見る"}
              </button>
            }
          />
          <p className="sx-lead">最初の用意は、すべて済んでいます。</p>
          {stepsOpen && stepsList}
        </section>
      )}
    </div>
  );
}
