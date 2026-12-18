import { type ReactNode, useEffect, useId, useLayoutEffect, useRef } from "react";
import { NavIcon, type NavIconName } from "../NavIcon";

/**
 * The settings screens' shared parts (Issue #249, point 1):
 * one set of parts, built from the mockups dot made, that
 * every settings screen is put together from — so no screen
 * carries a look of its own. The look itself lives in
 * theme.css under `.settings-page` (the `.sx-` rules); these
 * components only give the parts their markup, their labels'
 * wiring and their roles.
 *
 * What the mockups had and the decisions changed (the table
 * in Issue #249): headings follow the mockups' larger size
 * (point 5: 28px, 24px on a narrow screen), no word
 * is smaller than 13px, the save button is emphasised only
 * while there is a change, the focus ring is the mockups' 3px
 * one, a hint is tied to its field by aria-describedby, and a
 * switch is a real role="switch" button.
 */

/** Leaving a list for its editor and coming back (Issue #249,
 *  point 8): the editor opens at its top, and back on the list
 *  the page stands where it stood when the editor was opened,
 *  with the keyboard on the button that opened it (or the one
 *  named by returnTo, after a delete). The focus does not
 *  scroll the page again.
 *  - leaveList(key) when the list opens the editor: the scroll
 *    is remembered and the key is where focus returns.
 *  - returnTo(key) to change where focus returns.
 *  The button focus returns to can still be disabled when the
 *  list stands again — a delete closes its editor while the
 *  delete itself is still running — and a browser ignores
 *  focus() on a disabled button, so the focus would land
 *  nowhere. While the button cannot be pressed, the return
 *  waits, looking again each frame, and focuses it once it
 *  can be pressed. */
export function useListReturn(editorOpen: boolean) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const focusKey = useRef<string | null>(null);
  const scrollTop = useRef<number | null>(null);
  const focusFrame = useRef<number | null>(null);
  const scroller = () => document.scrollingElement ?? document.documentElement;
  const stopWaitingForFocus = () => {
    if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
    focusFrame.current = null;
  };
  useLayoutEffect(() => {
    stopWaitingForFocus();
    if (editorOpen) {
      if (scrollTop.current !== null) scroller().scrollTop = 0;
      return;
    }
    if (scrollTop.current !== null) scroller().scrollTop = scrollTop.current;
    scrollTop.current = null;
    if (!focusKey.current) return;
    const key = focusKey.current;
    focusKey.current = null;
    let frames = 0;
    const focusWhenPressable = () => {
      focusFrame.current = null;
      const target = listRef.current?.querySelector<HTMLElement>(
        `[data-focus-key="${CSS.escape(key)}"]`,
      );
      if (!target) return;
      if ((target as HTMLButtonElement).disabled) {
        // Still at work (a delete finishing): wait for the
        // button to stand pressable, a generous while, rather
        // than spend the focus where the browser drops it.
        if (frames < 600) {
          frames += 1;
          focusFrame.current = requestAnimationFrame(focusWhenPressable);
        }
        return;
      }
      target.focus({ preventScroll: true });
    };
    focusWhenPressable();
  }, [editorOpen]);
  useEffect(() => stopWaitingForFocus, []);
  return {
    listRef,
    leaveList: (key: string) => {
      focusKey.current = key;
      scrollTop.current = scroller().scrollTop;
    },
    returnTo: (key: string) => {
      focusKey.current = key;
    },
  };
}

/** A screen's head: the eyebrow (where the screen sits), the
 *  28px heading (Issue #249 point 5) and the one-line lead, with the screen's own
 *  buttons on the right. The heading stays an h2 — the page's
 *  h1 is 「設定」 in the top band. */
export function ScreenHead({
  title,
  eyebrow,
  lead,
  actions,
}: {
  title: string;
  eyebrow?: string | undefined;
  lead?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="sx-screenhead">
      <div className="sx-screenhead-text">
        {eyebrow && <p className="sx-eyebrow">{eyebrow}</p>}
        <h2>{title}</h2>
        {lead && <p className="sx-lead">{lead}</p>}
      </div>
      {actions && <div className="sx-screenhead-actions">{actions}</div>}
    </header>
  );
}

/** A section's head inside a screen: its heading, and on the
 *  right a short note or a count. */
export function SectionHead({
  id,
  title,
  aside,
}: {
  id?: string | undefined;
  title: string;
  aside?: ReactNode;
}) {
  return (
    <div className="sx-sectionhead">
      <h3 id={id}>{title}</h3>
      {aside && <div className="sx-sectionhead-aside">{aside}</div>}
    </div>
  );
}

/** A white panel with the rounded frame; with a title, its
 *  head row holds the title, a count and the panel's buttons
 *  (the mockups' .panelhead). */
export function Panel({
  title,
  count,
  actions,
  children,
  labelledBy,
}: {
  title?: string | undefined;
  count?: string | undefined;
  actions?: ReactNode;
  children: ReactNode;
  labelledBy?: string | undefined;
}) {
  const headingId = useId();
  return (
    <section className="sx-panel" aria-labelledby={title ? headingId : labelledBy}>
      {title && (
        <div className="sx-panelhead">
          <h3 id={headingId}>{title}</h3>
          {count && <span className="sx-count">{count}</span>}
          {actions && <div className="sx-panelhead-actions">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** The small square that holds an icon, in the accent tint
 *  (or the amber one, for a thing worth a look). */
export function IconTile({ name, tone }: { name: NavIconName; tone?: "warn" | undefined }) {
  return (
    <span className={tone === "warn" ? "sx-icontile is-warn" : "sx-icontile"}>
      <NavIcon name={name} />
    </span>
  );
}

/** A state mark: on / off, worth a look, or shared with the
 *  school's other apps (the 共有 mark, Issue #236). */
export function Tag({
  tone = "neutral",
  children,
}: {
  tone?: "on" | "off" | "warn" | "neutral" | undefined;
  children: ReactNode;
}) {
  return <span className={`sx-tag is-${tone}`}>{children}</span>;
}

/** A field: the label over the control, the hint under it
 *  tied to the control by aria-describedby. The control is
 *  rendered by the caller with the ids handed to it, so any
 *  input, select or text area takes the same wiring. */
export function Field({
  label,
  hint,
  required,
  children,
}: {
  label: string;
  hint?: ReactNode;
  required?: boolean | undefined;
  children: (ids: { id: string; describedBy: string | undefined }) => ReactNode;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className="sx-field">
      <label htmlFor={id}>
        {label}
        {required && <span className="sx-required">必須</span>}
      </label>
      {children({ id, describedBy: hint ? hintId : undefined })}
      {hint && (
        <p className="sx-hint" id={hintId}>
          {hint}
        </p>
      )}
    </div>
  );
}

/** Fields side by side: up to three columns on a wide screen,
 *  one on a narrow one. */
export function Fields({ children }: { children: ReactNode }) {
  return <div className="sx-fields">{children}</div>;
}

/** An on / off switch: a button with role="switch", its word
 *  beside it and its explanation tied by aria-describedby. */
export function Switch({
  label,
  checked,
  onChange,
  hint,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  hint?: ReactNode;
  disabled?: boolean | undefined;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className="sx-switchrow">
      <button
        type="button"
        role="switch"
        id={id}
        className="sx-switch"
        aria-checked={checked}
        aria-describedby={hint ? hintId : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <span className="sx-switch-knob" aria-hidden="true" />
      </button>
      <label htmlFor={id} className="sx-switch-label">
        {label}
      </label>
      {hint && (
        <p className="sx-hint" id={hintId}>
          {hint}
        </p>
      )}
    </div>
  );
}

/** The save bar at an editing screen's foot: what state the
 *  form is in, 「変更をやめる」 and the save button. The save
 *  button takes the primary colour only while there is a
 *  change (Issue #239, point 4); with none, both buttons
 *  stand quiet and saving is not offered. */
export function SaveBar({
  dirty,
  busy,
  onCancel,
  onSave,
  saveLabel = "保存",
  status,
  alwaysSave = false,
}: {
  dirty: boolean;
  busy: boolean;
  onCancel: () => void;
  onSave: () => void;
  saveLabel?: string | undefined;
  status?: string | undefined;
  /** Some forms keep the save pressable even with no
   *  change standing — the duty editor's decided shape
   *  (Issue #239, point 4): pressing it writes the form
   *  back exactly as it stands. The button still takes
   *  the primary colour only while a change stands. */
  alwaysSave?: boolean;
}) {
  return (
    <div className="sx-savebar">
      <p className="sx-savebar-status" role="status">
        {status ?? (dirty ? "保存していない変更があります" : "変更はありません")}
      </p>
      <button type="button" className="btn" disabled={busy || !dirty} onClick={onCancel}>
        変更をやめる
      </button>
      <button
        type="button"
        className={dirty ? "btn btn-primary" : "btn"}
        disabled={busy || (!dirty && !alwaysSave)}
        onClick={onSave}
      >
        {saveLabel}
      </button>
    </div>
  );
}

/** What a list shows when it holds nothing yet: a sentence,
 *  and the button that adds the first one. */
export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="sx-empty">
      <p>{children}</p>
      {action}
    </div>
  );
}

/** A notice line: 「保存しました」 is read out politely; an
 *  error interrupts. */
export function Notice({ tone, children }: { tone: "ok" | "error"; children: ReactNode }) {
  return tone === "error" ? (
    <p className="sx-notice is-error" role="alert">
      {children}
    </p>
  ) : (
    <p className="sx-notice is-ok" role="status">
      {children}
    </p>
  );
}
