import type { ReactNode } from "react";
import type { KindTemplateData } from "../types";
import { BadgeField, EntryStyleFields } from "./EntryStyleFields";
import { VISIBILITY_OPTIONS } from "./shared";
import { TimeEditor, type PeriodChoice, type TimeState } from "./TimeEditor";

/**
 * The detail modal's form for a provisional entry (Issue #37): an
 * event standing in for an absence kind — a placeholder name or a
 * title-only trip (cells.tsx). The form keeps the absence
 * template's framing and the record's shape: rewriting it here
 * never turns it into an absence — that conversion stays with the
 * cell's inline re-edit, where the roster match is the whole act
 * (PR #75). A named entry of a kind whose template asks for a
 * purpose also shows its 件名 and 場所 fields (Issue #200),
 * which the conversion carries into the absence; a purpose-less
 * kind (leave) shows neither. The field state lives in the
 * modal; this is its rendering.
 */
export function ProvisionalForm({
  template,
  note,
  textLabel,
  text,
  onTextChange,
  purpose,
  onPurposeChange,
  location,
  onLocationChange,
  date,
  onDateChange,
  time,
  periods,
  onTimeChange,
  itemFields,
  description,
  onDescriptionChange,
  textColor,
  onTextColorChange,
  bold,
  onBoldChange,
  canEditStyle,
  badgeId,
  onBadgeChange,
  canEditBadge,
  badges,
  visibility,
  onVisibilityChange,
  certaintyField,
}: {
  template: KindTemplateData;
  /** The opening note, when the entry's shape needs its own
   *  words (an undecided role entry, Issue #204). Absent, the
   *  provisional note below stands. */
  note?: string | undefined;
  /** 「〜の名前」 when the entry carries a placeholder name,
   *  「件名」 when it is a title-only entry. */
  textLabel: string;
  text: string;
  onTextChange(value: string): void;
  /** The entry's 件名 and 場所 (Issue #200): given only for a
   *  named entry of a purpose-carrying kind, whose purpose and
   *  place live in the event's own fields. A title-only entry's
   *  form is unchanged — its title is its 件名 — and a
   *  purpose-less kind (leave) shows neither, so both stay
   *  undefined in those cases. */
  purpose: string | undefined;
  onPurposeChange(value: string): void;
  location: string | undefined;
  onLocationChange(value: string): void;
  date: string;
  onDateChange(value: string): void;
  time: TimeState;
  periods: PeriodChoice[];
  onTimeChange(state: TimeState): void;
  itemFields: ReactNode;
  description: string;
  onDescriptionChange(value: string): void;
  /** The entry's text style (Issue #250): the provisional entry
   *  is an event, and its style is the event's own — a later
   *  conversion into an absence carries it over. Whether the
   *  fields are offered follows the same rule as every form:
   *  an Editor's or an Admin's work alone (ODN's decision,
   *  2026-12-18). */
  textColor: string | null;
  onTextColorChange(value: string | null): void;
  bold: boolean;
  onBoldChange(value: boolean): void;
  canEditStyle: boolean;
  /** The entry's badge (Issue #251), under the style's own
   *  gate: a Viewer is never offered it, and an absence whose
   *  badge the reader may not see keeps the field away. */
  badgeId: string | null;
  onBadgeChange(value: string | null): void;
  canEditBadge: boolean;
  /** The school's badge words (Issue #251): this form takes no
   *  bootstrap, so the modal hands the list down. */
  badges: { id: string; label: string }[];
  visibility: string;
  onVisibilityChange(value: string): void;
  certaintyField: ReactNode;
}) {
  return (
    <>
      <p className="detail-note">
        {note ??
          `仮の予定です。${template.personLabel}が決まったら、ここで名簿の名前に書き換えて保存すると不在として登録されます。`}
      </p>
      <div>
        <label className="detail-label" htmlFor="detail-provisional-text">
          {textLabel}
        </label>
        <input
          id="detail-provisional-text"
          aria-label={textLabel}
          value={text}
          autoFocus
          onChange={(e) => onTextChange(e.target.value)}
        />
      </div>
      {purpose !== undefined && (
        <div>
          <label className="detail-label" htmlFor="detail-provisional-purpose">
            件名
          </label>
          <input
            id="detail-provisional-purpose"
            aria-label="件名"
            value={purpose}
            onChange={(e) => onPurposeChange(e.target.value)}
          />
        </div>
      )}
      {location !== undefined && (
        <div>
          <label className="detail-label" htmlFor="detail-provisional-location">
            場所
          </label>
          <input
            id="detail-provisional-location"
            aria-label="場所"
            value={location}
            onChange={(e) => onLocationChange(e.target.value)}
          />
        </div>
      )}
      <div>
        <label className="detail-label" htmlFor="detail-provisional-date">
          日付
        </label>
        <input
          id="detail-provisional-date"
          type="date"
          aria-label="日付"
          value={date}
          onChange={(e) => onDateChange(e.target.value)}
        />
      </div>
      <TimeEditor label="時間" state={time} periods={periods} onChange={onTimeChange} />
      {itemFields}
      {canEditStyle && (
        <EntryStyleFields
          textColor={textColor}
          bold={bold}
          onTextColorChange={onTextColorChange}
          onBoldChange={onBoldChange}
        />
      )}
      {canEditBadge && <BadgeField badges={badges} value={badgeId} onChange={onBadgeChange} />}
      <div>
        <label className="detail-label" htmlFor="detail-description">
          メモ
        </label>
        <textarea
          id="detail-description"
          aria-label="メモ"
          rows={2}
          value={description}
          onChange={(e) => onDescriptionChange(e.target.value)}
        />
      </div>
      <div className="detail-grid">
        <div>
          <span className="detail-label">見せる相手</span>
          <select
            aria-label="見せる相手"
            value={visibility}
            onChange={(e) => onVisibilityChange(e.target.value)}
          >
            {VISIBILITY_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        {certaintyField}
      </div>
    </>
  );
}
