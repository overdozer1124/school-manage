import { useState } from "react";
import type { ItemDefinitionData, MastersData, ViewDefinitionData } from "../types";
import type { SectionCtx } from "./shared";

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

const COMMON_FIXES: { label: string; screen: SettingsScreenId }[] = [
  { label: "表に列を追加", screen: "views" },
  { label: "見せる相手を変える", screen: "items" },
  { label: "当番の順番を直す", screen: "duties" },
  { label: "教職員の異動", screen: "staff" },
  { label: "日課の時刻を直す", screen: "patterns" },
  { label: "公開URLを出す", screen: "views" },
];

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
    <ol className="settings-setup-list">
      {steps.map((step, i) => (
        <li key={step.screen} className={i === nextIndex ? "is-next" : undefined}>
          <span className="settings-setup-state">
            {step.done ? "✓ 済み" : i === nextIndex ? "次にすること" : "まだ"}
          </span>
          <span>
            {i + 1}. {step.label}
          </span>
          <button type="button" className="btn btn-small" onClick={() => go(step.screen)}>
            {step.label}の画面へ
          </button>
        </li>
      ))}
    </ol>
  );

  return (
    <div>
      <h2>はじめに</h2>
      {!allDone && (
        <>
          <h3>最初の用意</h3>
          <p className="dim">
            最初は、この順番で用意すると迷いません。済んだところは、そのまま使えます。
          </p>
          {stepsList}
        </>
      )}
      <dl className="settings-home-counts">
        <div>
          <dt>表</dt>
          <dd>{listedViews.length}件</dd>
        </div>
        <div>
          <dt>項目</dt>
          <dd>{items.length}件</dd>
        </div>
        <div>
          <dt>当番</dt>
          <dd>{duties.length}件</dd>
        </div>
        <div>
          <dt>教職員</dt>
          <dd>{staffCount}件</dd>
        </div>
      </dl>
      <h3>見ておくとよいところ</h3>
      {hints.length === 0 ? (
        <p className="dim">今のところ、気になるところはありません。</p>
      ) : (
        <ul className="settings-hint-list">
          {hints.map((hint) => (
            <li key={hint.text}>
              <span>{hint.text}</span>
              <button type="button" className="btn btn-small" onClick={() => go(hint.screen)}>
                {hint.actionLabel}
              </button>
            </li>
          ))}
        </ul>
      )}
      <h3>よくある直しかた</h3>
      <div className="settings-fix-list">
        {COMMON_FIXES.map((fix) => (
          <button key={fix.label} type="button" className="btn" onClick={() => go(fix.screen)}>
            {fix.label}
          </button>
        ))}
      </div>
      {allDone && (
        <>
          <h3>最初の用意</h3>
          <p className="dim">最初の用意は、すべて済んでいます。</p>
          <button
            type="button"
            className="btn btn-small"
            aria-expanded={stepsOpen}
            onClick={() => setStepsOpen((open) => !open)}
          >
            {stepsOpen ? "一覧をたたむ" : "一覧を見る"}
          </button>
          {stepsOpen && stepsList}
        </>
      )}
    </div>
  );
}
