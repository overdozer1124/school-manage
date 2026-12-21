/**
 * The per-entry text style fields (Issue #250), shared by the
 * event form, the absence form, the provisional form and the
 * daily value editor: a colour chosen from the fixed palette
 * (or 色なし, the plain colour) and a bold flag — the only two
 * things an entry's style can change. The colour buttons read
 * in their own colour, so the choice shows what it does; the
 * note under them carries the standing advice of the Issue —
 * colour alone does not reach everyone, so an entry that must
 * stand out takes bold with it.
 */
export const ENTRY_TEXT_COLOR_OPTIONS: { value: string; label: string }[] = [
  { value: "red", label: "赤" },
  { value: "blue", label: "青" },
  { value: "green", label: "緑" },
  { value: "orange", label: "橙" },
  { value: "purple", label: "紫" },
  { value: "pink", label: "ピンク" },
];

/** The choosing part alone — the colour swatches and the bold
 *  checkbox in one row — for the daily value editor, where the
 *  detail form's label and note would crowd the cell. */
export function EntryStyleSwatches({
  textColor,
  bold,
  onTextColorChange,
  onBoldChange,
}: {
  textColor: string | null;
  bold: boolean;
  onTextColorChange(value: string | null): void;
  onBoldChange(value: boolean): void;
}) {
  return (
    <div className="style-fields">
      <div className="style-swatches" role="group" aria-label="文字の色">
        <button
          type="button"
          className="style-swatch"
          title="色なし"
          aria-pressed={textColor === null}
          onClick={() => onTextColorChange(null)}
        >
          色なし
        </button>
        {ENTRY_TEXT_COLOR_OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            className={`style-swatch entry-color-${option.value}`}
            title={option.label}
            aria-pressed={textColor === option.value}
            onClick={() => onTextColorChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
      <label className="style-bold">
        <input
          type="checkbox"
          aria-label="太字"
          checked={bold}
          onChange={(e) => onBoldChange(e.target.checked)}
        />{" "}
        太字
      </label>
    </div>
  );
}

export function EntryStyleFields({
  textColor,
  bold,
  onTextColorChange,
  onBoldChange,
}: {
  textColor: string | null;
  bold: boolean;
  onTextColorChange(value: string | null): void;
  onBoldChange(value: boolean): void;
}) {
  return (
    <div>
      <span className="detail-label">文字の見た目</span>
      <EntryStyleSwatches
        textColor={textColor}
        bold={bold}
        onTextColorChange={onTextColorChange}
        onBoldChange={onBoldChange}
      />
      <p className="detail-note">
        色だけでは伝わりにくいことがあります。目立たせたい予定には、太字も合わせて使ってください。
      </p>
    </div>
  );
}

/**
 * The badge choice (Issue #251), shared by the detail forms and
 * the daily value editor: one of the school's registered badge
 * words, or バッジなし. The words and their colours are the
 * school's own (registered in the settings screen); the choice
 * is a plain select, so the word itself is what the reader
 * picks. A school with no words registered shows no field at
 * all — there is nothing to choose.
 */
export function BadgeSelect({
  badges,
  value,
  onChange,
}: {
  badges: { id: string; label: string }[];
  value: string | null;
  onChange(value: string | null): void;
}) {
  return (
    <select
      aria-label="バッジ"
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value === "" ? null : e.target.value)}
    >
      <option value="">バッジなし</option>
      {badges.map((badge) => (
        <option key={badge.id} value={badge.id}>
          {badge.label}
        </option>
      ))}
    </select>
  );
}

/** The badge field in the detail form's shape: the label the
 *  form's other fields carry, over the shared select. */
export function BadgeField({
  badges,
  value,
  onChange,
}: {
  badges: { id: string; label: string }[];
  value: string | null;
  onChange(value: string | null): void;
}) {
  if (badges.length === 0) return null;
  return (
    <div>
      <span className="detail-label">バッジ</span>
      <BadgeSelect badges={badges} value={value} onChange={onChange} />
    </div>
  );
}
