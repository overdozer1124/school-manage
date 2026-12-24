import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { zoomOf } from "./zoom";

/**
 * The column headings' size (Issue #271, #356): a heading that
 * stands across speaks at 18px whatever its column's width, and
 * a column too narrow for its words is widened to hold them
 * (ODN's decision 2026-12-24: 「横書きは全部18pxに揃え、狭い列は
 * 少し広げる」). An upright heading (Issue #241) keeps the size
 * it had: 14px in a column under this width, 18px in a wider one.
 */
export const HEAD_NARROW_WIDTH = 100;

/** The class that marks a column heading the rule judges. */
export const COL_HEAD_CLASS = "col-head";
/** The class an upright heading in a narrow column is given (14px). */
export const COL_HEAD_NARROW_CLASS = "col-head-narrow";
/** The words of a heading that stands across, on one line. */
export const COL_HEAD_LABEL_CLASS = "col-head-label";

/** The least width each column needs for its heading to stand on
 *  one line, by column id. An upright heading asks for none. */
export type HeadNeeds = Readonly<Record<string, number>>;

const NO_NEEDS: HeadNeeds = {};

/** An element's width as a <col> speaks it, whatever the reader's
 *  display zoom (Issue #364). */
const widthOf = (el: Element) => el.getBoundingClientRect().width / zoomOf(el);

const headsOf = (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLElement>(`thead th.${COL_HEAD_CLASS}`),
];

/** Sizes the upright headings under `root` by the width their
 *  column stands at, each measured at the small size first. The
 *  headings that stand across are never made smaller. */
export function fitHeadings(root: HTMLElement | null): void {
  if (!root) return;
  const upright: HTMLElement[] = [];
  for (const head of headsOf(root)) {
    const stands = head.querySelector(".v-head") !== null;
    head.classList.toggle(COL_HEAD_NARROW_CLASS, stands);
    if (stands) upright.push(head);
  }
  const wide = upright.filter((h) => widthOf(h) >= HEAD_NARROW_WIDTH);
  for (const head of wide) head.classList.remove(COL_HEAD_NARROW_CLASS);
}

/**
 * The width each column's heading needs, as a <col>'s width
 * speaks: the words on one line at the size they are drawn at
 * (the reader's own heading size of Issue #276 included), the
 * cell's side padding, and the half of each collapsed border
 * that lies inside the cell. The words never wrap, so their
 * width does not depend on the column's — widening the column
 * cannot change what was measured. The headings name their
 * column in data-column-id; the year table's twelve blocks
 * repeat them, and the widest counts.
 */
export function measureHeadNeeds(root: HTMLElement | null): HeadNeeds {
  if (!root) return NO_NEEDS;
  const needs: Record<string, number> = {};
  for (const head of headsOf(root)) {
    const id = head.dataset["columnId"];
    const label = head.querySelector(`.${COL_HEAD_LABEL_CLASS}`);
    const words = label ? widthOf(label) : 0;
    if (!id || !words) continue;
    const style = getComputedStyle(head);
    const px = (value: string) => parseFloat(value) || 0;
    const need = Math.ceil(
      words +
        px(style.paddingLeft) +
        px(style.paddingRight) +
        (px(style.borderLeftWidth) + px(style.borderRightWidth)) / 2,
    );
    needs[id] = Math.max(needs[id] ?? 0, need);
  }
  return needs;
}

function sameNeeds(a: HeadNeeds, b: HeadNeeds): boolean {
  const ids = Object.keys(a);
  return ids.length === Object.keys(b).length && ids.every((id) => a[id] === b[id]);
}

/**
 * Keeps the headings under `ref` judged: after every render (a
 * column's width changed, a column came or went — React may have
 * rewritten the class list), when the table's box changes size
 * (the window, the sidebar), and once the web fonts have loaded.
 * The element may come and go (the settings preview stands only
 * while a table is open): the watch follows whichever is there.
 * Returns the widths the headings need (measureHeadNeeds), for a
 * fixed-layout table to widen its columns by; measured before the
 * screen paints, so a widened column never shows narrow first.
 */
export function useHeadingFit(ref: RefObject<HTMLElement | null>): HeadNeeds {
  const [needs, setNeeds] = useState<HeadNeeds>(NO_NEEDS);
  const watch = useRef<{ root: HTMLElement | null; stop: () => void }>({
    root: null,
    stop: () => undefined,
  });
  // Settles in one step: what is measured does not depend on
  // the widths named from it.
  const fit = useRef((root: HTMLElement | null) => {
    fitHeadings(root);
    const next = measureHeadNeeds(root);
    setNeeds((prev) => (sameNeeds(prev, next) ? prev : next));
  }).current;
  useLayoutEffect(() => {
    const root = ref.current;
    fit(root);
    if (root === watch.current.root) return;
    watch.current.stop();
    watch.current = { root, stop: root ? watchHeadings(root, fit) : () => undefined };
  });
  useEffect(() => {
    // A remount (React's strict mode runs the effects twice)
    // takes the watch back up on the element still there.
    const root = ref.current;
    if (root && watch.current.root !== root) {
      watch.current.stop();
      watch.current = { root, stop: watchHeadings(root, fit) };
    }
    return () => {
      watch.current.stop();
      watch.current = { root: null, stop: () => undefined };
    };
  }, [ref, fit]);
  return needs;
}

function watchHeadings(root: HTMLElement, fit: (root: HTMLElement) => void): () => void {
  let frame = 0;
  const refit = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => fit(root));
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
