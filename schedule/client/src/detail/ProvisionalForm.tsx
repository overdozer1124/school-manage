import type { ReactNode } from "react";
import type { BootstrapData, KindTemplateData } from "../types";
import { StaffSelect } from "./StaffSelect";
import { TimeEditor, type PeriodChoice, type TimeState } from "./TimeEditor";

/**
 * The detail modal's form for a provisional entry (Issue #37): an
 * event standing in for an absence kind — a placeholder name or a
 * title-only trip (cells.tsx). The form keeps the absence
 * template's framing. Settling the person here and saving turns
 * the entry into that person's absence (Issue #174): a named
 * entry by rewriting its name to one on the roster, a title-only
 * entry by choosing the person in the roster picker beside its
 * 件名 (Issue #340). A named entry of a kind whose template asks for a
 * purpose also shows its 件名 and 場所 fields (Issue #200),
 * which the conversion carries into the absence; a purpose-less
 * kind (leave) shows neither. The field state lives in the
 * modal; this is its rendering.
 */
export function ProvisionalForm({
  template,
  bootstrap,
  note,
  textLabel,
  text,
  onTextChange,
  staffId,
  onStaffIdChange,
  titleCarried,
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
}: {
  template: KindTemplateData;
  bootstrap: BootstrapData;
  /** The opening note, when the entry's shape needs its own
   *  words (an undecided role entry, Issue #204). Absent, the
   *  provisional note below stands. */
  note?: string | undefined;
  /** 「〜の名前」 when the entry carries a placeholder name,
   *  「件名」 when it is a title-only entry. */
  textLabel: string;
  text: string;
  onTextChange(value: string): void;
  /** The person chosen for a title-only entry (Issue #340), ""
   *  while undecided. Undefined for the other shapes, which show
   *  no picker: a named entry's name field is its person field,
   *  and a role entry has its own participants below the form. */
  staffId: string | undefined;
  onStaffIdChange(value: string): void;
  /** Whether the absence takes a title-only entry's 件名 as its
   *  用務: a kind without one (leave) does not, and the note must
   *  not promise it. */
  titleCarried: boolean;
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
}) {
  return (
    <>
      <p className="detail-note">
        {note ??
          (staffId !== undefined
            ? `仮の予定です。${template.personLabel}が決まったら、下の「${template.personLabel}」で名簿から人を選んで保存すると、その人の不在として登録されます。${
                titleCarried ? "件名は用務として引き継がれます。" : "件名は引き継がれません。"
              }`
            : `仮の予定です。${template.personLabel}が決まったら、下の「${textLabel}」を名簿の名前に書き換えて保存すると、その人の不在として登録されます。`)}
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
      {staffId !== undefined && (
        <StaffSelect
          id="detail-provisional-staff"
          label={template.personLabel}
          bootstrap={bootstrap}
          value={staffId}
          onChange={onStaffIdChange}
        />
      )}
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
      <h3>いつ・何を</h3>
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
    </>
  );
}
