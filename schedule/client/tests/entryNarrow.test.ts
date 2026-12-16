import { describe, expect, it } from "vitest";

// The narrow-cell switch (Issue #212, review fix): a timed
// line's box carries the entry-narrow class while its content
// box is narrower than the switch point, and the theme stacks
// the time inside such a line. A CSS container query on the
// box was tried first and removed in review — container-type's
// size containment made the box's content count as zero in
// the auto table layout and crushed the column — so a shared
// ResizeObserver measures the boxes instead. jsdom has no
// ResizeObserver and computes no layout, so the observer is a
// fake and the widths are stubbed; the browser check measures
// the real columns.

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  observed = new Set<Element>();
  constructor(private callback: (entries: { target: Element }[]) => void) {
    FakeResizeObserver.instances.push(this);
  }
  observe(el: Element): void {
    this.observed.add(el);
  }
  unobserve(el: Element): void {
    this.observed.delete(el);
  }
  disconnect(): void {
    this.observed.clear();
  }
  fire(target: Element): void {
    this.callback([{ target }]);
  }
}

(globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;

const { applyEntryNarrow, entryIsNarrow, entryNarrowRef, ENTRY_NARROW_CLASS } =
  await import("../src/entryNarrow");

function boxWithWidth(initial: number): { el: HTMLElement; setWidth: (w: number) => void } {
  let width = initial;
  const el = document.createElement("div");
  Object.defineProperty(el, "clientWidth", { configurable: true, get: () => width });
  return {
    el,
    setWidth: (w: number) => {
      width = w;
    },
  };
}

describe("entryIsNarrow (Issue #212)", () => {
  it("switches below 153px of content width", () => {
    expect(entryIsNarrow(152)).toBe(true);
    expect(entryIsNarrow(100)).toBe(true);
    expect(entryIsNarrow(0)).toBe(true);
    expect(entryIsNarrow(153)).toBe(false);
    expect(entryIsNarrow(300)).toBe(false);
  });
});

describe("applyEntryNarrow (Issue #212)", () => {
  it("puts the class on a narrow box and takes it off a wide one", () => {
    const { el, setWidth } = boxWithWidth(120);
    applyEntryNarrow(el);
    expect(el.classList.contains(ENTRY_NARROW_CLASS)).toBe(true);
    setWidth(240);
    applyEntryNarrow(el);
    expect(el.classList.contains(ENTRY_NARROW_CLASS)).toBe(false);
  });
});

describe("entryNarrowRef (Issue #212)", () => {
  it("applies at once, follows resizes, and lets go of removed boxes", () => {
    const { el, setWidth } = boxWithWidth(240);
    document.body.append(el);
    entryNarrowRef(el);
    expect(el.classList.contains(ENTRY_NARROW_CLASS)).toBe(false);
    const observer = FakeResizeObserver.instances[FakeResizeObserver.instances.length - 1];
    expect(observer?.observed.has(el)).toBe(true);

    setWidth(120);
    observer?.fire(el);
    expect(el.classList.contains(ENTRY_NARROW_CLASS)).toBe(true);
    setWidth(240);
    observer?.fire(el);
    expect(el.classList.contains(ENTRY_NARROW_CLASS)).toBe(false);

    // A box React has taken out of the document is released
    // the next time the observer reports.
    el.remove();
    observer?.fire(el);
    expect(observer?.observed.has(el)).toBe(false);
  });

  it("takes no element quietly", () => {
    expect(() => entryNarrowRef(null)).not.toThrow();
  });
});
