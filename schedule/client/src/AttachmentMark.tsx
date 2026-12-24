import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { linkLabelOf } from "@school-manage/calendar-types";
import type { ScheduleApi } from "./api";
import type { AttachmentMarkItem } from "./types";

type ContentUrl = NonNullable<ScheduleApi["attachmentContentUrl"]>;

const ContentUrlContext = createContext<ContentUrl | null>(null);

/** Hands the tables' file marks the address files are served
 *  from. Without it a file mark says only that files are there. */
export function AttachmentUrlProvider({
  contentUrl,
  children,
}: {
  contentUrl: ContentUrl | undefined;
  children: ReactNode;
}) {
  return (
    <ContentUrlContext.Provider value={contentUrl ?? null}>{children}</ContentUrlContext.Provider>
  );
}

/**
 * The marks on an entry that carries files (📄, Issue #253 論点6)
 * or links (🔗, Issue #360).
 *
 * The marks are drawn from the record's attachmentCount and
 * linkCount, fields the platform fills in only on reads the
 * reader may open them from: staff reads of events, and absence
 * reads whose texts the reader may see. Where the counts are
 * absent — family and public tables, publications, a hidden
 * leave — the marks simply never appear, so no rendering path
 * has to know the rule. They are React-side marks only: the text
 * the publications and the print paths build from the same
 * records never carries them. One component draws both, so a
 * place that shows the one can never miss the other.
 *
 * A press on a mark opens what it speaks of (Issue #362): the
 * link in a new tab, the file as a download, or — when there are
 * several — a small list to choose from. What to open rides on
 * the same reads as the counts (attachmentItems), so the press
 * itself opens it, with no read in between for a popup blocker
 * to object to; a file's bytes still pass the platform's own
 * check when they are asked for.
 */
export function AttachmentMark({ record }: { record: Record<string, unknown> }) {
  return (
    <>
      {countOf(record, "attachmentCount") > 0 && (
        <Mark kind="file" items={itemsOf(record).filter((item) => item.kind === "file")} />
      )}
      {countOf(record, "linkCount") > 0 && (
        <Mark kind="link" items={itemsOf(record).filter((item) => item.kind === "link")} />
      )}
    </>
  );
}

const WORDS = {
  file: {
    glyph: "📄",
    label: "添付ファイルがあります",
    list: "添付ファイルの一覧",
    choose: "押すと、ダウンロードするファイルを選べます",
    one: (name: string) => `押すとダウンロードします：${name}`,
  },
  link: {
    glyph: "🔗",
    label: "リンクがあります",
    list: "リンクの一覧",
    choose: "押すと、開くリンクを選べます",
    one: (name: string) => `押すと新しいタブで開きます：${name}`,
  },
} as const;

/** What an item reads as, on the list and in the mark's title. */
function itemText(item: AttachmentMarkItem): string {
  return item.kind === "link" ? linkLabelOf(item.name, item.url ?? "") : item.name;
}

/** The anchor attributes that open one item; the list's rows and
 *  a mark's own press share them. */
function anchorOf(item: AttachmentMarkItem, contentUrl: ContentUrl | null) {
  return item.kind === "link"
    ? { href: item.url, target: "_blank", rel: "noopener noreferrer" }
    : { href: contentUrl?.(item.id, { download: true }), download: item.name };
}

/** Opens one item as a press on its anchor would. */
function openItem(item: AttachmentMarkItem, contentUrl: ContentUrl | null): void {
  const anchor = document.createElement("a");
  for (const [name, value] of Object.entries(anchorOf(item, contentUrl))) {
    if (value !== undefined) anchor.setAttribute(name, value);
  }
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}

/**
 * One mark. Most stand inside the button that opens their
 * entry's detail, where a second <button> may not, so the mark is
 * a span that acts as one — and keeps its press to itself: neither
 * the entry's detail, nor its drag, nor the cell's input starts.
 */
function Mark({ kind, items }: { kind: "file" | "link"; items: AttachmentMarkItem[] }) {
  const contentUrl = useContext(ContentUrlContext);
  const markRef = useRef<HTMLSpanElement | null>(null);
  const [open, setOpen] = useState(false);
  const words = WORDS[kind];
  const only = items.length === 1 ? items[0] : undefined;

  if (items.length === 0 || (kind === "file" && !contentUrl)) {
    return (
      <span
        className="entry-attachment-mark"
        role="img"
        aria-label={words.label}
        title={words.label}
      >
        {words.glyph}
      </span>
    );
  }
  const press = () => {
    if (only) openItem(only, contentUrl);
    else setOpen((standing) => !standing);
  };
  return (
    <>
      <span
        ref={markRef}
        className="entry-attachment-mark entry-attachment-open"
        role="button"
        tabIndex={0}
        aria-label={words.label}
        title={only ? words.one(itemText(only)) : words.choose}
        {...(only ? {} : { "aria-haspopup": "dialog" as const, "aria-expanded": open })}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          press();
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          // Prevented too: the button around the mark would
          // otherwise take the key as a press of its own.
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) press();
        }}
        onKeyUp={(e) => {
          if (e.key === " ") e.preventDefault();
        }}
      >
        {words.glyph}
      </span>
      {open && !only && (
        <MarkListPopup
          anchorRef={markRef}
          label={words.list}
          items={items}
          contentUrl={contentUrl}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

const WIDTH = 280;
/** One row (a single line, cut short when long) and the frame. */
const ROW_HEIGHT = 30;
const FRAME_HEIGHT = 10;
/** The popup at its tallest; a longer list scrolls inside. */
const MAX_HEIGHT = 310;
const GAP = 4;
const EDGE = 8;

interface Placement {
  x: number;
  y: number;
  up: boolean;
  width: number;
  maxHeight: number;
}

/**
 * The list a mark of several files or links opens. It floats as
 * the clock dial (Issue #333), the cell's roster (Issue #349) and
 * the duty change (Issue #358) do — portaled to the page, fixed
 * beside the mark, flipped and clamped at the window's edges, and
 * closed by a press outside, Esc or a scroll that moves the mark —
 * so the row keeps its height. Its rows are real links, so the
 * browser's own ways of opening one all work.
 */
function MarkListPopup({
  anchorRef,
  label,
  items,
  contentUrl,
  onClose,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  label: string;
  items: AttachmentMarkItem[];
  contentUrl: ContentUrl | null;
  onClose(): void;
}) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);
  /** Where the mark stood when the popup was last placed. */
  const anchorAt = useRef<{ left: number; top: number } | null>(null);
  const place = () => {
    const rect = anchorRef.current?.getBoundingClientRect();
    if (!rect) return;
    anchorAt.current = { left: rect.left, top: rect.top };
    const height = Math.min(MAX_HEIGHT, items.length * ROW_HEIGHT + FRAME_HEIGHT);
    const width = Math.min(WIDTH, window.innerWidth - EDGE * 2);
    const x = Math.max(EDGE, Math.min(rect.left, window.innerWidth - width - EDGE));
    const below = rect.bottom + GAP;
    const above = rect.top - GAP;
    const up = below + height + EDGE > window.innerHeight && above > window.innerHeight - below;
    const y = up ? Math.min(above, window.innerHeight - EDGE) : Math.max(below, EDGE);
    const maxHeight = Math.min(MAX_HEIGHT, (up ? y : window.innerHeight - y) - EDGE);
    setPlacement((prev) =>
      prev &&
      prev.x === x &&
      prev.y === y &&
      prev.up === up &&
      prev.width === width &&
      prev.maxHeight === maxHeight
        ? prev
        : { x, y, up, width, maxHeight },
    );
  };
  useLayoutEffect(place);
  const placeRef = useRef(place);
  placeRef.current = place;

  const placed = placement !== null;
  useLayoutEffect(() => {
    if (placed) overlayRef.current?.querySelector("a")?.focus({ preventScroll: true });
  }, [placed]);

  const close = () => {
    if (overlayRef.current?.contains(document.activeElement)) {
      anchorRef.current?.focus({ preventScroll: true });
    }
    onClose();
  };
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    // Only a scroll that moved the mark closes: the capturing
    // listener also hears the list's own scrolling.
    const onScroll = () => {
      const rect = anchorRef.current?.getBoundingClientRect();
      const at = anchorAt.current;
      if (!rect || !at) return;
      if (Math.abs(rect.top - at.top) < 1 && Math.abs(rect.left - at.left) < 1) return;
      closeRef.current();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const target = e.target as Node | null;
      if (!target || overlayRef.current?.contains(target)) return;
      // The mark's own click closes it; closed here first, that
      // click would open it again.
      if (anchorRef.current?.contains(target)) return;
      closeRef.current();
    };
    // Caught ahead of a dialog's own Esc, which would close the
    // whole dialog behind the popup.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      e.stopPropagation();
      closeRef.current();
    };
    const onResize = () => placeRef.current();
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [anchorRef]);

  /** Tab cycles within the list. */
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    // React hands a portal's events to the entry it was rendered
    // from; a key here is not one for the mark or the table.
    e.stopPropagation();
    if (e.key !== "Tab") return;
    // The dialog behind keeps a Tab loop of its own on the
    // document, past React's reach.
    e.nativeEvent.stopImmediatePropagation();
    e.preventDefault();
    const rows = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("a"));
    const index = rows.indexOf(document.activeElement as HTMLElement);
    const next =
      index === -1
        ? rows[e.shiftKey ? rows.length - 1 : 0]
        : rows[(index + (e.shiftKey ? -1 : 1) + rows.length) % rows.length];
    next?.focus();
  };

  if (!placement) return null;
  return createPortal(
    <div
      ref={overlayRef}
      className={placement.up ? "mark-list-overlay up" : "mark-list-overlay"}
      style={{
        left: placement.x,
        top: placement.y,
        width: placement.width,
        maxHeight: placement.maxHeight,
      }}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <a
              {...anchorOf(item, contentUrl)}
              title={
                item.kind === "link" && item.name !== "" ? `${item.name}\n${item.url}` : undefined
              }
              // Closed once the press has done its work, not in
              // the middle of it.
              onClick={() => setTimeout(() => closeRef.current(), 0)}
            >
              {itemText(item)}
            </a>
          </li>
        ))}
      </ul>
    </div>,
    document.body,
  );
}

function countOf(record: Record<string, unknown>, key: "attachmentCount" | "linkCount"): number {
  const count = record[key];
  return typeof count === "number" && count > 0 ? count : 0;
}

/** The attachments a record's marks open; none from a read that
 *  carries only counts, whose marks then only tell. */
function itemsOf(record: Record<string, unknown>): AttachmentMarkItem[] {
  const items = record["attachmentItems"];
  return Array.isArray(items) ? (items as AttachmentMarkItem[]) : [];
}

/** How many marks a record draws, for the drawings that reserve
 *  room for them. */
export function attachmentMarkCount(record: Record<string, unknown>): number {
  return (
    (countOf(record, "attachmentCount") > 0 ? 1 : 0) + (countOf(record, "linkCount") > 0 ? 1 : 0)
  );
}

/** The record a line's marks are drawn from: its own, or — for a
 *  line that gathers several members (Issue #204) — the members'
 *  taken together, so the line marks when any of them carries a
 *  file or a link, and a press offers them all. */
export function attachmentMarkRecord(
  record: Record<string, unknown>,
  members: readonly Record<string, unknown>[] | undefined,
): Record<string, unknown> {
  if (!members || members.length < 2) return record;
  const total = (key: "attachmentCount" | "linkCount") =>
    members.reduce((sum, member) => sum + countOf(member, key), 0);
  return {
    attachmentCount: total("attachmentCount"),
    linkCount: total("linkCount"),
    attachmentItems: members.flatMap(itemsOf),
  };
}
