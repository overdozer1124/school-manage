import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/**
 * The column headings' size (Issue #271): a heading speaks at
 * 18px, centred, where its column stands wide enough to carry
 * it; a column that stands narrow — under this width as the
 * screen draws it, or too narrow for its words at 18px — keeps
 * the 14px heading (ODN's decision 2026-12-19: 「実際に表示幅が
 * 狭い列はすべて14pxのまま」).
 */
export const HEAD_NARROW_WIDTH = 100;

/** The class that marks a column heading the rule judges. */
export const COL_HEAD_CLASS = "col-head";
/** The class a narrow column's heading is given (14px). */
export const COL_HEAD_NARROW_CLASS = "col-head-narrow";
/** The heading's words, measured against the column's room. */
export const COL_HEAD_LABEL_CLASS = "col-head-label";

/** The small and the large heading size, in px. */
const SMALL = 14;
const LARGE = 18;

/**
 * Judges every column heading under `root` by the width its
 * column stands at (Issue #271). Each is measured at the small
 * size first: a column narrower than HEAD_NARROW_WIDTH keeps it.
 * A wider one takes the large size only when its words fit the
 * room the column has at the small size — measured on a hidden
 * copy of the words pinned to that room, inside the heading so
 * the table's own styles reach it, and never on the table, so a
 * heading the large size would widen in the automatic layout
 * cannot pass by widening its own column (Issue #271 review,
 * MUST 1). The copy keeps the heading's own wrapping: a heading
 * that stands on one line (the rows tables) must not overflow,
 * one that wraps (the transposed table's day: its date, weekday
 * and the day's names) must not need more lines than at the
 * small size (MUST 2). Reads and writes are batched, so the
 * layout is worked out a few times, not once per heading.
 */
export function fitHeadings(root: HTMLElement | null): void {
  if (!root) return;
  const heads = [...root.querySelectorAll<HTMLElement>(`thead th.${COL_HEAD_CLASS}`)];
  if (heads.length === 0) return;
  // Write: every heading at the small size.
  for (const head of heads) head.classList.add(COL_HEAD_NARROW_CLASS);
  const theme = getComputedStyle(root);
  const small = parseFloat(theme.getPropertyValue("--table-heading-small")) || SMALL;
  const large = parseFloat(theme.getPropertyValue("--table-heading")) || LARGE;
  // Read: each column's width and room at the small size.
  const candidates: { head: HTMLElement; room: number; wrap: boolean; spacing: number }[] = [];
  for (const head of heads) {
    if (head.getBoundingClientRect().width < HEAD_NARROW_WIDTH) continue;
    // An upright heading (Issue #241) is judged by its width alone.
    if (head.querySelector(".v-head")) {
      candidates.push({ head, room: -1, wrap: false, spacing: 0 });
      continue;
    }
    const style = getComputedStyle(head);
    const room =
      head.clientWidth -
      (parseFloat(style.paddingLeft) || 0) -
      (parseFloat(style.paddingRight) || 0);
    // The heading's letter spacing is set in em (0.04em): read
    // at the small size, it is carried to each copy's own size,
    // so the large copy spaces its letters as the large heading
    // will (Issue #271 re-review, MUST 1).
    const fontSize = parseFloat(style.fontSize) || SMALL;
    const spacing = (parseFloat(style.letterSpacing) || 0) / fontSize;
    candidates.push({ head, room, wrap: style.whiteSpace !== "nowrap", spacing });
  }
  // Write: the hidden copies, at both sizes.
  const probes = candidates.map((c) =>
    c.room < 0
      ? null
      : {
          small: probe(c.head, c.room, small, c.spacing),
          large: probe(c.head, c.room, large, c.spacing),
        },
  );
  // Read: whether the words fit at the large size.
  const fits = candidates.map((c, i) => {
    const p = probes[i];
    if (!p) return true;
    if (p.large.scrollWidth > p.large.clientWidth + 0.5) return false;
    if (!c.wrap) return true;
    // As many lines as at the small size: the height grows by
    // the sizes' ratio alone (a little slack for rounding).
    return p.large.scrollHeight <= (p.small.scrollHeight * large) / small + 1;
  });
  // Write: the copies away, the large size where it fits.
  for (const p of probes) {
    p?.small.remove();
    p?.large.remove();
  }
  candidates.forEach((c, i) => {
    if (fits[i]) c.head.classList.remove(COL_HEAD_NARROW_CLASS);
  });
}

/** The class of a heading's hidden copy (kept out of the copy itself). */
const PROBE_CLASS = "col-head-probe";

/**
 * A hidden copy of a heading's words, `room` px wide at `size`
 * px, standing inside the heading — out of the table's flow —
 * with the heading's own wrapping and its letter spacing
 * (`spacing`, in em).
 */
function probe(head: HTMLElement, room: number, size: number, spacing: number): HTMLElement {
  const box = document.createElement("div");
  box.className = PROBE_CLASS;
  box.setAttribute("aria-hidden", "true");
  box.dataset["size"] = String(size);
  Object.assign(box.style, {
    position: "absolute",
    visibility: "hidden",
    pointerEvents: "none",
    left: "0",
    top: "0",
    boxSizing: "content-box",
    padding: "0",
    border: "0",
    width: `${Math.max(0, room)}px`,
    fontSize: `${size}px`,
    // In em of the copy's own size, as on the heading.
    letterSpacing: `${spacing}em`,
    whiteSpace: "inherit",
    overflow: "hidden",
  } satisfies Partial<CSSStyleDeclaration>);
  const label = head.querySelector(`.${COL_HEAD_LABEL_CLASS}`);
  const words = label
    ? [label]
    : [...head.childNodes].filter(
        (n) =>
          !(n instanceof Element) ||
          !(n.classList.contains("col-resize-handle") || n.classList.contains(PROBE_CLASS)),
      );
  for (const node of words) box.append(node.cloneNode(true));
  head.append(box);
  return box;
}

/**
 * Keeps the headings under `ref` judged: after every render (a
 * column's width changed, a column came or went — React may have
 * rewritten the class list), when the table's box changes size
 * (the window, the sidebar), and once the web fonts have loaded.
 * The element may come and go (the settings preview stands only
 * while a table is open): the watch follows whichever is there.
 */
export function useHeadingFit(ref: RefObject<HTMLElement | null>): void {
  const watch = useRef<{ root: HTMLElement | null; stop: () => void }>({
    root: null,
    stop: () => undefined,
  });
  useLayoutEffect(() => {
    const root = ref.current;
    fitHeadings(root);
    if (root === watch.current.root) return;
    watch.current.stop();
    watch.current = { root, stop: root ? watchHeadings(root) : () => undefined };
  });
  useEffect(() => {
    // A remount (React's strict mode runs the effects twice)
    // takes the watch back up on the element still there.
    const root = ref.current;
    if (root && watch.current.root !== root) {
      watch.current.stop();
      watch.current = { root, stop: watchHeadings(root) };
    }
    return () => {
      watch.current.stop();
      watch.current = { root: null, stop: () => undefined };
    };
  }, [ref]);
}

function watchHeadings(root: HTMLElement): () => void {
  let frame = 0;
  const refit = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => fitHeadings(root));
  };
  let observer: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(refit);
    observer.observe(root);
    const table = root.querySelector("table");
    if (table) observer.observe(table);
  }
  let alive = true;
  void document.fonts?.ready.then(() => {
    if (alive) refit();
  });
  return () => {
    alive = false;
    cancelAnimationFrame(frame);
    observer?.disconnect();
  };
}
