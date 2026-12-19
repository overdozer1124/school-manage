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

/**
 * Judges every column heading under `root` by the width its
 * column stands at. Each is measured at the small size first, so
 * the large size widening a column in the automatic layout never
 * feeds back into the judgement: a column wide at 14px takes the
 * 18px heading, unless its words then overflow the column.
 */
export function fitHeadings(root: HTMLElement | null): void {
  if (!root) return;
  const heads = [...root.querySelectorAll<HTMLElement>(`thead th.${COL_HEAD_CLASS}`)];
  if (heads.length === 0) return;
  for (const head of heads) head.classList.add(COL_HEAD_NARROW_CLASS);
  const widths = heads.map((head) => head.getBoundingClientRect().width);
  heads.forEach((head, i) => {
    if ((widths[i] ?? 0) >= HEAD_NARROW_WIDTH) head.classList.remove(COL_HEAD_NARROW_CLASS);
  });
  for (const head of heads) {
    if (head.classList.contains(COL_HEAD_NARROW_CLASS)) continue;
    const label = head.querySelector<HTMLElement>(`.${COL_HEAD_LABEL_CLASS}`);
    if (!label) continue;
    const style = getComputedStyle(head);
    const room =
      head.clientWidth -
      (parseFloat(style.paddingLeft) || 0) -
      (parseFloat(style.paddingRight) || 0);
    if (label.getBoundingClientRect().width > room + 0.5) {
      head.classList.add(COL_HEAD_NARROW_CLASS);
    }
  }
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
