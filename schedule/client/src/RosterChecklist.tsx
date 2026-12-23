import { isCommitEnter } from "./cells";
import { normalizeName } from "./lib";
import type { MasterEntry } from "./types";

/** The people the list shows for the typed text. The cell's popup
 *  asks too, to draw no frame around an empty list (Issue #349). */
export function rosterMatches(staff: MasterEntry[], query: string): MasterEntry[] {
  const wanted = normalizeName(query);
  return staff.filter((s) => {
    const name = typeof s.name === "string" ? normalizeName(s.name) : "";
    return name !== "" && name.includes(wanted);
  });
}

/**
 * The staff roster as a checklist (Issue #335), shared by the
 * quick-entry popover's person step and the cell's own input
 * (Issue #341): everyone with a name, narrowed by the typed text.
 * Who is chosen, and what a press means, is the caller's: this
 * only lists the people and reports the presses.
 */
export function RosterChecklist({
  staff,
  query,
  isChosen,
  disabled,
  onToggle,
  onCommit,
}: {
  staff: MasterEntry[];
  /** The text typed beside the list; empty lists everyone. */
  query: string;
  isChosen(staffId: string): boolean;
  disabled: boolean;
  onToggle(staffId: string): void;
  /** Enter on a checkbox: the same act as Enter in the input
   *  (6.5); Space is the checkbox's own key. */
  onCommit(): void;
}) {
  const roster = rosterMatches(staff, query);
  if (roster.length === 0) return null;
  return (
    <ul
      className="quick-roster"
      aria-label="名簿から選ぶ"
      onKeyDown={(e) => {
        if (!isCommitEnter(e)) return;
        e.preventDefault();
        onCommit();
      }}
    >
      {roster.map((s) => (
        <li key={s.id}>
          <label>
            <input
              type="checkbox"
              checked={isChosen(s.id)}
              disabled={disabled}
              onChange={() => onToggle(s.id)}
            />
            <span>{s.name}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}
