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
  | "targets"
  | "subdivisions"
  | "leave-slots"
  | "roles"
  | "input"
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
      actionLabel: "学校の情報で見る",
    });
  }

  return hints;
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

  return (
    <div>
      <h2>はじめに</h2>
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
    </div>
  );
}
