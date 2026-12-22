import { z } from "zod";

/**
 * The 【名前】 at the head of an entry's title, drawn in the
 * school's chosen frame (Issue #317).
 *
 * A title such as 「【山田】出張」 names the person it concerns in
 * the brackets. When — and only when — the bracketed word is a
 * name on the school's staff roster, the tables, the calendar
 * and the issued documents draw that part in the frame the
 * school picked (a rounded box by default) instead of the
 * 【】 characters. It is a drawing only: the stored title, the
 * search, the duplicate check and the edit screens all keep the
 * text as written. A mark that is not a roster name — 【中】,
 * 【重要！】 and the like — is left exactly as it is, and so is a
 * 【名前】 that does not stand at the very head of the title.
 */
export const nameMarkStyleSchema = z.enum([
  "corner",
  "paren",
  "bracket",
  "box",
  "rounded",
  "ellipse",
]);
export type NameMarkStyle = z.infer<typeof nameMarkStyleSchema>;

/** The choices in the settings screen's order. */
export const NAME_MARK_STYLES: readonly NameMarkStyle[] = [
  "corner",
  "paren",
  "bracket",
  "box",
  "rounded",
  "ellipse",
];

/** The default frame: the rounded box (Issue #317, 決定4). */
export const DEFAULT_NAME_MARK_STYLE: NameMarkStyle = "rounded";

/** A stored frame read back: one of the choices, or the default
 *  for anything else (no settings row, an unknown word — including
 *  retired values such as "none" / "dot", which fall back to
 *  "rounded" without migration since this feature is unreleased). */
export function parseNameMarkStyle(value: unknown): NameMarkStyle {
  const parsed = nameMarkStyleSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_NAME_MARK_STYLE;
}

/** The settings screen's words for each frame. */
export const NAME_MARK_STYLE_LABELS: Record<NameMarkStyle, string> = {
  corner: "【】",
  paren: "（）",
  bracket: "［］",
  box: "四角",
  rounded: "角丸の四角",
  ellipse: "だ円",
};

/** The frames drawn as a line around the name (the badge's
 *  frame put to this use); the others write characters. */
export function isFramedNameMark(style: NameMarkStyle): boolean {
  return style === "box" || style === "rounded" || style === "ellipse";
}

/**
 * The characters a character style writes around the name: an
 * opening and a closing string. `corner` writes the original 【】
 * brackets, `paren` writes （）, and `bracket` writes ［］. The
 * framed styles write no characters — the frame is the
 * stylesheet's.
 */
export function nameMarkChars(style: NameMarkStyle): { open: string; close: string } {
  switch (style) {
    case "corner":
      return { open: "【", close: "】" };
    case "paren":
      return { open: "（", close: "）" };
    case "bracket":
      return { open: "［", close: "］" };
    default:
      return { open: "", close: "" };
  }
}

/**
 * A name made comparable the way the roster is matched
 * everywhere else (the input screens' matchStaffByName): blanks
 * — half-width and full-width spaces — are stripped, so
 * 「山田 太郎」 typed with or without the space is the same name.
 */
export function normalizeName(name: string): string {
  return name.replace(/[\s\u3000]/g, "");
}

/** The roster's names, made comparable once for the lookups. */
export function staffNameKeys(staff: readonly { name?: unknown }[]): Set<string> {
  const keys = new Set<string>();
  for (const s of staff) {
    if (typeof s.name !== "string") continue;
    const key = normalizeName(s.name);
    if (key !== "") keys.add(key);
  }
  return keys;
}

/** A title's leading 【名前】 taken apart: the name as written
 *  between the brackets, and the rest of the title after 】. */
export interface LeadingName {
  name: string;
  rest: string;
}

const LEADING_MARK = /^【([^【】]+)】/;

/**
 * The title's leading 【…】 when its contents are a roster name
 * (compared after normalizeName), or null: no mark at the very
 * head, an empty mark, or a mark that names no one on the
 * roster (【中】, 【重要！】) all leave the title as it is.
 */
export function splitLeadingName(title: string, names: ReadonlySet<string>): LeadingName | null {
  if (names.size === 0) return null;
  const match = LEADING_MARK.exec(title);
  if (!match) return null;
  const name = match[1] as string;
  const key = normalizeName(name);
  if (key === "" || !names.has(key)) return null;
  return { name, rest: title.slice(match[0].length) };
}
