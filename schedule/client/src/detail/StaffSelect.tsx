import type { BootstrapData } from "../types";

/**
 * The roster picker of the detail modal: one person chosen from
 * the staff master, 「選んでください」 while nobody is. Shared by
 * the absence form and the title-only provisional form (Issue
 * #340), so naming the person is the same act in both.
 */
export function StaffSelect({
  id,
  label,
  bootstrap,
  value,
  onChange,
  autoFocus = false,
}: {
  id: string;
  label: string;
  bootstrap: BootstrapData;
  value: string;
  onChange(value: string): void;
  autoFocus?: boolean;
}) {
  return (
    <div>
      <label className="detail-label" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        aria-label={label}
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">選んでください</option>
        {bootstrap.masters.staff
          .filter((s) => typeof s.name === "string")
          .map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
      </select>
    </div>
  );
}
