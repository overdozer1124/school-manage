import type { PrintSettingsData } from "./types";

/**
 * 「1枚に収める」 (Issue #378): shrinks an issued document, open in
 * its own print window, so the whole of it stands on one sheet of
 * the paper it was issued for. Only the window's copy is touched;
 * the stored document never changes, so every version already
 * issued can be printed this way.
 *
 * The body is laid out at the printable width divided by the
 * scale, then drawn at the scale: the table keeps the sheet's
 * full width, and the wider layout wraps less, so it shrinks
 * less. The drawing is a transform, not CSS zoom: zoom lays the
 * text out again at the small size, where line heights round to
 * whole pixels, and the lines crowd each other. A transform
 * does not move page breaks, so the body is also given size
 * containment and the sheet's height — a box with size containment
 * is never split across pages.
 */

const PX_PER_MM = 96 / 25.4;

/** The papers' sizes, as the renderer names them
 *  (schedule/src/publications/render.ts PAPER_MM). */
const PAPER_MM: Record<PrintSettingsData["paper"], { short: number; long: number }> = {
  A4: { short: 210, long: 297 },
  A3: { short: 297, long: 420 },
};

/** The part of the sheet's height the content may take: the rest
 *  absorbs small differences between the screen's layout, which is
 *  measured, and the printer's. */
const HEIGHT_USE = 0.98;

const MIN_SCALE = 0.05;
const SEARCH_STEPS = 12;

/** The paper less its margins, in CSS pixels, a pixel short of the
 *  exact size: browsers round the sheet itself down. */
export function printableAreaPx(settings: PrintSettingsData): { width: number; height: number } {
  const paper = PAPER_MM[settings.paper];
  const landscape = settings.orientation === "landscape";
  const px = (mm: number) => Math.floor((mm - 2 * settings.marginMm) * PX_PER_MM) - 1;
  return {
    width: px(landscape ? paper.long : paper.short),
    height: px(landscape ? paper.short : paper.long),
  };
}

/**
 * Fits the document to one sheet and returns the scale it is drawn
 * at: 1 when it already fits, and the document is then left as it
 * is — it is never enlarged. Null when no scale fits.
 */
export function fitDocumentToPage(doc: Document, settings: PrintSettingsData): number | null {
  const area = printableAreaPx(settings);
  const height = Math.floor(area.height * HEIGHT_USE);
  const root = doc.documentElement;

  // The root stands as wide as the layout asks, or wider when a
  // column cannot be narrowed to it, so its box shows both the
  // height and any overflow to the side.
  const fits = (scale: number): boolean => {
    root.style.width = "min-content";
    root.style.minWidth = `${area.width / scale}px`;
    const box = root.getBoundingClientRect();
    return box.width * scale <= area.width + 0.5 && box.height * scale <= height;
  };

  let best: number | null = null;
  if (fits(1)) {
    best = 1;
  } else {
    let low = MIN_SCALE;
    let high = 1;
    for (let step = 0; step < SEARCH_STEPS; step++) {
      const middle = (low + high) / 2;
      if (fits(middle)) {
        best = middle;
        low = middle;
      } else {
        high = middle;
      }
    }
  }
  root.style.width = "";
  root.style.minWidth = "";
  if (best === null || best === 1) return best;

  root.style.width = `${area.width}px`;
  const body = doc.body.style;
  body.width = `${area.width / best}px`;
  body.height = `${height}px`;
  body.setProperty("contain", "size");
  body.transformOrigin = "0 0";
  body.transform = `scale(${best})`;
  return best;
}
