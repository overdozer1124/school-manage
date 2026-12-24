import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { RosterChecklist, rosterMatches } from "./RosterChecklist";
import type { MasterEntry } from "./types";
import { zoomOf } from "./zoom";

/** The checklist at its tallest: .quick-roster's 140px cap with
 *  its padding and border. */
const LIST_HEIGHT = 146;
/** A narrow column's input leaves no room for a name beside its
 *  checkbox; floating, the list need not be as narrow. */
const MIN_WIDTH = 160;
const GAP = 4;
const EDGE = 8;

interface Placement {
  x: number;
  y: number;
  up: boolean;
  width: number;
  fontSize: string;
}

/**
 * The roster checklist of a cell's name input (Issue #341),
 * floated over the table (Issue #349) the way ClockPicker floats
 * its dial (Issue #333): portaled to the page and fixed beside
 * the input, so the row being edited keeps its height. The list
 * itself is RosterChecklist, unchanged.
 *
 * Whether it is open is the cell's: this reports when a scroll, a
 * press outside or Esc closes it. It must be rendered after the
 * editor and the notice, whose boxes it measures as it mounts.
 */
export function CellRosterPopup({
  editorRef,
  noticeRef,
  inputRef,
  overlayRef,
  onClose,
  staff,
  query,
  isChosen,
  disabled,
  onToggle,
  onCommit,
}: {
  /** The cell's edit box: the kind chips and the name input. */
  editorRef: RefObject<HTMLElement | null>;
  /** The cell's notice, when one stands: the list goes under it,
   *  never over it. */
  noticeRef: RefObject<HTMLElement | null>;
  inputRef: RefObject<HTMLInputElement | null>;
  overlayRef: RefObject<HTMLDivElement | null>;
  onClose(): void;
  staff: MasterEntry[];
  query: string;
  isChosen(staffId: string): boolean;
  disabled: boolean;
  onToggle(staffId: string): void;
  onCommit(): void;
}) {
  const [placement, setPlacement] = useState<Placement | null>(null);
  /** Where the edit box stood when the list was last placed. */
  const anchorRef = useRef<{ left: number; top: number } | null>(null);

  const place = () => {
    const editor = editorRef.current;
    if (!editor) return;
    const rect = editor.getBoundingClientRect();
    anchorRef.current = { left: rect.left, top: rect.top };
    const width = Math.min(Math.max(rect.width, MIN_WIDTH), window.innerWidth - EDGE * 2);
    const x = Math.max(EDGE, Math.min(rect.left, window.innerWidth - width - EDGE));
    const below = (noticeRef.current?.getBoundingClientRect().bottom ?? rect.bottom) + GAP;
    const above = rect.top - GAP;
    const up = below + LIST_HEIGHT > window.innerHeight && above > window.innerHeight - below;
    const y = up ? above : below;
    // Outside the table the school's text size (--table-body) no
    // longer reaches the list, so it is carried over.
    // The list is not zoomed with the table (Issue #364) either.
    const fontSize = parseFloat(getComputedStyle(editor).fontSize) * zoomOf(editor) + "px";
    setPlacement((prev) =>
      prev &&
      prev.x === x &&
      prev.y === y &&
      prev.up === up &&
      prev.width === width &&
      prev.fontSize === fontSize
        ? prev
        : { x, y, up, width, fontSize },
    );
  };
  // Measured after every render, not only the first: a notice
  // appearing, or a re-read of the range changing the rows above,
  // moves the input without any scroll.
  useLayoutEffect(place);

  /** Closes the list, handing the focus back to the input when it
   *  was in the list; elsewhere in the cell it stays put. */
  const closeRef = useRef(() => {});
  const close = () => {
    // Focus first: the input's own focus handler opens the list,
    // and the close must be what stands.
    if (overlayRef.current?.contains(document.activeElement)) {
      inputRef.current?.focus({ preventScroll: true });
    }
    onClose();
  };
  closeRef.current = close;
  const placeRef = useRef(place);
  placeRef.current = place;

  useEffect(() => {
    // Only a scroll that moved the input closes the list. The
    // capturing listener also hears the list's own scrolling, a
    // long text scrolling inside the input, and the scroll by
    // which the input came into view as it took the focus —
    // reported only after the list was placed.
    const onScroll = () => {
      const rect = editorRef.current?.getBoundingClientRect();
      const anchor = anchorRef.current;
      if (!rect || !anchor) return;
      if (Math.abs(rect.top - anchor.top) < 1 && Math.abs(rect.left - anchor.left) < 1) return;
      closeRef.current();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const target = e.target as Node | null;
      if (!target) return;
      if (overlayRef.current?.contains(target)) return;
      if (editorRef.current?.contains(target)) return;
      closeRef.current();
    };
    const onResize = () => placeRef.current();
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, []);

  /** Keys inside the list, as in the floating dial (Issue #333):
   *  Esc closes the list alone, never the cell's editor, and Tab
   *  cycles within it. */
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key !== "Tab") return;
    const boxes = Array.from(
      e.currentTarget.querySelectorAll<HTMLInputElement>("input:not([disabled])"),
    );
    if (boxes.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    const index = boxes.indexOf(document.activeElement as HTMLInputElement);
    const next =
      index === -1
        ? boxes[e.shiftKey ? boxes.length - 1 : 0]
        : boxes[(index + (e.shiftKey ? -1 : 1) + boxes.length) % boxes.length];
    next?.focus();
  };

  // Nobody left to list: no empty frame either.
  if (!placement || rosterMatches(staff, query).length === 0) return null;
  return createPortal(
    // Focusable by a press alone: a press between the names or on
    // the scrollbar would otherwise drop the focus to the page
    // body, where Esc reaches neither the list nor the editor.
    <div
      ref={overlayRef}
      className={placement.up ? "cell-roster-overlay up" : "cell-roster-overlay"}
      style={{
        left: placement.x,
        top: placement.y,
        width: placement.width,
        fontSize: placement.fontSize,
      }}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <RosterChecklist
        staff={staff}
        query={query}
        isChosen={isChosen}
        disabled={disabled}
        onToggle={onToggle}
        onCommit={onCommit}
      />
    </div>,
    document.body,
  );
}
