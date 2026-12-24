/**
 * The reader's display zoom (Issue #364) is CSS zoom on the staff
 * app's content column. The screen's own numbers — a pointer's
 * clientX, getBoundingClientRect, window.innerWidth — are in screen
 * px, while a style's px and clientWidth inside the column are in
 * the column's own, zoomed px. One of the column's px is this many
 * screen px at `el` (1 outside the column).
 */
export function zoomOf(el: Element): number {
  return el.currentCSSZoom || 1;
}

/** Whether the browser measures zoomed elements in screen px (the
 *  standard CSS zoom: Chrome and Edge 128, Firefox 126). A browser
 *  without it reports a zoomed cell's place in other terms, and the
 *  popups placed by it would stand off, so no zoom is offered. */
export function zoomSupported(): boolean {
  return "currentCSSZoom" in Element.prototype;
}
