/**
 * The narrow-cell switch for timed entry lines (Issue #212).
 *
 * A timed line's title hangs beside its time; when the line's
 * box is narrower than the switch point, the time column
 * stacks its end under its start and narrows, under the
 * entry-narrow class the theme carries. The box's own width
 * decides — never the screen's — so the same table can hold
 * the two forms in different columns.
 *
 * The first form of this switch was a CSS container query on
 * the box. Review removed it: container-type's size
 * containment makes the box's content count as zero in the
 * auto table layout, so a column of timed lines lost the
 * width its content would have given it and was crushed
 * (measured: 73px where the same column was 233px without
 * it). So a shared ResizeObserver measures the boxes instead
 * and toggles the class; the strings a line carries never
 * change.
 */

export const ENTRY_NARROW_CLASS = "entry-narrow";

/** The switch point, in px of the box's content width. */
export const ENTRY_NARROW_SWITCH_PX = 153;

export function entryIsNarrow(contentWidth: number): boolean {
  return contentWidth < ENTRY_NARROW_SWITCH_PX;
}

export function applyEntryNarrow(el: HTMLElement): void {
  el.classList.toggle(ENTRY_NARROW_CLASS, entryIsNarrow(el.clientWidth));
}

let sharedObserver: ResizeObserver | null = null;

function observer(): ResizeObserver {
  if (!sharedObserver) {
    sharedObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        // A box React has taken out of the document is let go,
        // so removed lines do not pile up in the observer.
        if (!el.isConnected) {
          sharedObserver?.unobserve(el);
          continue;
        }
        applyEntryNarrow(el);
      }
    });
  }
  return sharedObserver;
}

/**
 * The ref for a timed line's box (React calls it with the
 * element, and with null when the box goes away — nothing to
 * undo then; the observer lets go on its next report). The
 * class is applied at once, then kept as the box resizes.
 * An environment with no ResizeObserver (the jsdom tests)
 * keeps the once-applied class.
 */
export function entryNarrowRef(el: HTMLElement | null): void {
  if (!el) return;
  applyEntryNarrow(el);
  if (typeof ResizeObserver !== "undefined") observer().observe(el);
}
