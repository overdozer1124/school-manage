import type { ScheduleApi } from "../api";
import type {
  AbsenceSubdivisionData,
  BootstrapData,
  DefinitionSetData,
  DutyDefinitionData,
  KindTemplateData,
  MastersData,
  ViewDefinitionData,
} from "../types";

/**
 * What the settings sections share (Issue #39, split out of
 * SettingsPanel.tsx): the label tables the sections render
 * with, the client-made row ids new definition rows carry, and
 * the context the panel hands every section — the loaded
 * definition set and masters, the bootstrap's views / duties /
 * templates with their setters, and the panel's run / delete
 * helpers, so a section's saves behave exactly like the
 * panel's (busy state, error line, reload behind the panel).
 */

let fallbackSeq = 0;
/** New definition rows carry a client-made id, as the platform
 *  records do (the input schemas require one). */
export function newRowId(prefix: string): string {
  const cryptoObj = globalThis.crypto as Crypto | undefined;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return `${prefix}-${cryptoObj.randomUUID()}`;
  }
  fallbackSeq += 1;
  return `${prefix}-${Date.now()}-${fallbackSeq}`;
}

export const VALUE_TYPE_LABELS: Record<string, string> = {
  text: "文字",
  event_list: "行事リスト",
  time: "時刻",
  time_range: "時間帯",
  symbol: "記号（選択）",
  code: "記号で書く（コード）",
  person: "人（1人）",
  persons: "人（複数）",
  number: "数値",
  boolean: "○×で書く",
  target_time_map: "対象別の時刻",
};
export const GRANULARITY_LABELS: Record<string, string> = {
  day: "日ごと",
  am_pm: "午前・午後",
  period: "時限ごと",
  week: "週ごと",
  month: "月ごと",
};
export const VISIBILITY_LABELS: Record<string, string> = {
  staff_only: "職員だけ",
  family: "保護者・生徒まで",
  public: "公開",
};
export const LAYOUT_LABELS: Record<string, string> = {
  month_rows: "月表（行）",
  week_rows: "週表（行）",
  year_columns: "年間表（列）",
  calendar_grid: "カレンダー",
  week_timeline: "週タイムライン",
  transposed: "人ごとの表（行と列を入れ替えた表）",
  two_column: "2段組み（生徒用）",
};
export const PERIOD_SCOPE_LABELS: Record<string, string> = {
  week: "週",
  two_weeks: "2週間",
  month: "月",
  year: "年",
};
export const DUTY_PERIOD_LABELS: Record<string, string> = {
  all_year: "通年",
  term: "学期のみ",
  long_vacation_only: "長期休業のみ",
  custom_range: "期間を指定",
  school_days: "授業のある日",
};
export const ABSENCE_KINDS: { code: string; label: string }[] = [
  { code: "business_trip", label: "出張" },
  { code: "training", label: "研修" },
  { code: "leave", label: "休暇" },
  { code: "other", label: "その他" },
];
export const WEEKDAYS: { code: string; label: string }[] = [
  { code: "mon", label: "月" },
  { code: "tue", label: "火" },
  { code: "wed", label: "水" },
  { code: "thu", label: "木" },
  { code: "fri", label: "金" },
  { code: "sat", label: "土" },
  { code: "sun", label: "日" },
];
export const STEP_KIND_LABELS: Record<string, string> = {
  person: "担当者",
  purpose: "件名（用務）",
  location: "場所",
  time: "時間",
  subdivision: "分類",
  item: "追加項目",
};
export const PRESETS: {
  key: "elementary_no_bus" | "elementary_bus" | "junior_high" | "compulsory";
  label: string;
  note: string;
}[] = [
  {
    key: "elementary_no_bus",
    label: "小学校（バスなし）",
    note: "行事・給食・学年別下校・清掃・放課後",
  },
  {
    key: "elementary_bus",
    label: "小学校（バスあり）",
    note: "バスなし＋スクールバス（便別）・職員動静・〆切・日番の項目",
  },
  { key: "junior_high", label: "中学校", note: "行事・給食・部活動・生徒会・最終下校" },
  {
    key: "compulsory",
    label: "義務教育学校",
    note: "行事・給食・学年別下校・バス・清掃・放課後・部活動・職員動静・〆切・課程の軸",
  },
];

/** What a run does, so the panel's error line can head itself
 *  after the operation that failed (Issue #99): a delete's
 *  refusal is not a failed save. The panel's first load does
 *  not go through run; the panel heads that one itself. */
export type RunKind = "save" | "delete";

/** What a run's caller may ask of the panel besides the run
 *  itself (Issue #108). */
export interface RunOptions {
  /** The action can have saved part of its work before it
   *  failed — the subdivisions' reorder saves row by row, so
   *  the rows before the failure are already stored — and the
   *  panel then asks for the reload behind it even on failure,
   *  so what the table behind the panel offers (the absence
   *  modal's choices among it) matches what is stored. The
   *  error line still shows the failure. Other saves and
   *  deletes leave the reload to the next success, as before:
   *  nothing of theirs is stored when they fail. */
  reloadOnFailure?: boolean;
}

export type RunFn = (
  action: () => Promise<unknown>,
  done?: () => void,
  kind?: RunKind,
  options?: RunOptions,
) => Promise<void>;

export interface SectionCtx {
  api: ScheduleApi;
  bootstrap: BootstrapData;
  busy: boolean;
  run: RunFn;
  deleteButton: (
    key: string,
    label: string,
    action: () => Promise<unknown>,
    /** Shown next to the armed 「本当に削除」 button: what the
     *  delete takes with it, for rows whose children cascade. */
    confirmNote?: string,
  ) => React.ReactNode;
  defs: DefinitionSetData | null;
  setDefs: React.Dispatch<React.SetStateAction<DefinitionSetData | null>>;
  masters: MastersData | null;
  setMasters: React.Dispatch<React.SetStateAction<MastersData | null>>;
  views: ViewDefinitionData[];
  setViews: React.Dispatch<React.SetStateAction<ViewDefinitionData[]>>;
  duties: DutyDefinitionData[];
  setDuties: React.Dispatch<React.SetStateAction<DutyDefinitionData[]>>;
  templates: KindTemplateData[];
  setTemplates: React.Dispatch<React.SetStateAction<KindTemplateData[]>>;
  /** The school's absence subdivisions (Issue #84), loaded with
   *  the definitions and masters and kept by the panel, as they
   *  are the platform's records read through the relay. */
  subdivisions: AbsenceSubdivisionData[] | null;
  setSubdivisions: React.Dispatch<React.SetStateAction<AbsenceSubdivisionData[] | null>>;
  reloadDefinitions: () => Promise<void>;
  setNotice: (text: string | null) => void;
  /** Opens the table screen's 発行・印刷 (Issue #237): the
   *  print settings live there, and the 表 screen — in the
   *  表と印刷 group now — offers the way over. Absent when
   *  there is no table on the screen behind the settings to
   *  print (every view archived, or none yet). */
  openPublish?: (() => void) | undefined;
}

/** The switch that puts a settings list into its reorder
 *  shape (Issue #239, point 2): a list's rows carry only
 *  ［編集］ until the reader asks to reorder — then the
 *  並び column (the drag and the up / down buttons) stands
 *  in the list, and this switch, pressed, ends the shape.
 *  One switch per list, standing in the bar over the table. */
export function ReorderToggle({
  active,
  onToggle,
  disabled,
}: {
  active: boolean;
  onToggle: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="btn btn-small"
      aria-pressed={active}
      disabled={disabled}
      onClick={onToggle}
    >
      {active ? "並べ替えを終わる" : "並べ替える"}
    </button>
  );
}

/** The up / down pair every reorderable list carries (Issue
 *  #166: order is changed by dragging or by these buttons,
 *  never by typing a number; Issue #239: the pair stands
 *  only in the list's reorder shape). The buttons name
 *  their row, so a keyboard and a screen reader meet the
 *  same move a drag makes. */
export function OrderButtons({
  name,
  index,
  count,
  onStep,
  disabled,
}: {
  name: string;
  index: number;
  count: number;
  onStep: (dir: -1 | 1) => void;
  disabled?: boolean;
}) {
  return (
    <>
      <button
        type="button"
        className="btn btn-small"
        aria-label={`${name}を上へ`}
        disabled={disabled || index === 0}
        onClick={(e) => {
          e.stopPropagation();
          onStep(-1);
        }}
      >
        上へ
      </button>{" "}
      <button
        type="button"
        className="btn btn-small"
        aria-label={`${name}を下へ`}
        disabled={disabled || index === count - 1}
        onClick={(e) => {
          e.stopPropagation();
          onStep(1);
        }}
      >
        下へ
      </button>
    </>
  );
}

/** The mark the school-information screens carry at their
 *  head (Issue #168's note, shortened in Issue #236): those
 *  masters belong to the platform, so what is changed here
 *  is shared with the school's other apps. The everyday face
 *  is only the small 共有 mark; the whole sentence stands
 *  behind くわしく. */
export function SharedMasterNote() {
  return (
    <div className="settings-shared-note">
      <span className="shared-badge">共有</span>
      <details className="settings-more">
        <summary>くわしく</summary>
        <p className="dim">
          この画面の内容は学校の情報で、ほかのアプリと共有しています。ここでの変更は、ほかのアプリにも届きます。
        </p>
      </details>
    </div>
  );
}

/** A screen's explanation in the shape Issue #236 settled:
 *  a summary of at most two lines stands open, and the rest
 *  waits behind くわしく, so a screen's head stays short and
 *  every screen explains itself the same way. */
export function DetailsNote({ summary, children }: { summary: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="dim">{summary}</p>
      <details className="settings-more">
        <summary>くわしく</summary>
        <p className="dim">{children}</p>
      </details>
    </div>
  );
}

/** A key made from a name, for the making forms that no
 *  longer ask for one (Issue #236 論点1): the name's ASCII
 *  letters and digits, lowercased and joined with _, or the
 *  fallback when the name carries none (the usual Japanese
 *  name), made unique against the keys already taken by
 *  appending _2, _3, … The key itself never shows outside
 *  詳しい設定； this only has to be stable and unique. */
export function autoKey(name: string, taken: Iterable<string>, fallback: string): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || fallback;
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base}_${n}`;
    if (!used.has(candidate)) return candidate;
  }
}

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="settings-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/** 「見せる相手」as three buttons (Issue #166): the item's
 *  visibility and the view's audience are the same three-way
 *  choice, so the items and views screens offer it in the same
 *  shape and the same words — 職員だけ / 保護者・生徒まで / 公開
 *  on both. The pressed button carries aria-pressed, so the
 *  choice reads the same to a keyboard and a screen reader as
 *  it does on the screen. */
export function AudienceButtons({
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  /** The group's name, for assistive technology. */
  label: string;
  options: { code: string; label: string }[];
  value: string;
  onChange: (code: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="settings-row" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.code}
          type="button"
          className="btn btn-small"
          aria-pressed={value === option.code}
          disabled={disabled}
          onClick={() => onChange(option.code)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** The item's reach （見せる相手）: the visibility codes in
 *  button form. */
export function VisibilityButtons({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (code: string) => void;
  disabled?: boolean;
}) {
  return (
    <AudienceButtons
      label="見せる相手"
      options={Object.entries(VISIBILITY_LABELS).map(([code, label]) => ({ code, label }))}
      value={value}
      onChange={onChange}
      disabled={disabled ?? false}
    />
  );
}

/** The view's audience （見せる相手）: the audience codes in
 *  button form, in exactly the item's words (Issue #166: the
 *  three buttons are 職員だけ / 保護者・生徒まで / 公開 on both
 *  screens). */
export function ViewAudienceButtons({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (code: string) => void;
  disabled?: boolean;
}) {
  return (
    <AudienceButtons
      label="見せる相手"
      options={[
        { code: "staff", label: "職員だけ" },
        { code: "family", label: "保護者・生徒まで" },
        { code: "public", label: "公開" },
      ]}
      value={value}
      onChange={onChange}
      disabled={disabled ?? false}
    />
  );
}
