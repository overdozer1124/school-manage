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
 *
 * A roster name written at the head without the brackets is drawn
 * the same way (Issue #334): 「小野 GIGA校内研修」 frames 小野 when
 * 小野 is on the roster. The bare name must be a whole roster name
 * (blanks not counting) — the family name alone of 小野 太郎 is not
 * — and must be followed by a blank (half- or full-width) or end
 * the title, so 「小野寺 会議」 does not frame 小野. Where several
 * roster names fit, the longest is taken. The 【名前】 form is tried
 * first and is unchanged.
 *
 * Several roster names joined by 「・」 at the head are drawn in one
 * frame around them all (Issue #344): 「荒木・稲垣 会議」 frames
 * 荒木・稲垣. Every name in the row must be on the roster; with one
 * that is not, nothing is framed — not even the names that are.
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

/** A title's leading name taken apart: the name as written (between
 *  the brackets of a 【名前】, or the bare name itself — or the whole
 *  row of bare names, its 「・」 included, Issue #344), and the
 *  rest of the title after it (after 】, or from the blank that
 *  ends a bare name). */
export interface LeadingName {
  name: string;
  rest: string;
}

const LEADING_MARK = /^【([^【】]+)】/;

/** A blank as normalizeName strips it: half-width or full-width. */
const BLANK = /[\s\u3000]/;

/** What joins the names of a row: 「荒木・稲垣」 (Issue #344). */
const NAME_JOINER = "・";

/**
 * The title's leading name when it is a roster name, or null.
 *
 * First the 【…】 form (Issue #317): the mark at the very head
 * whose contents, compared after normalizeName, are a roster
 * name. An empty mark or one naming no one (【中】, 【重要！】)
 * does not count.
 *
 * Failing that, the bare form (Issue #334): the title begins with
 * a roster name written without brackets, followed by a blank or
 * by the end of the title — or a row of them joined by 「・」, taken
 * whole (Issue #344). See splitBareLeadingName.
 */
export function splitLeadingName(title: string, names: ReadonlySet<string>): LeadingName | null {
  if (names.size === 0) return null;
  const match = LEADING_MARK.exec(title);
  if (match) {
    const name = match[1] as string;
    const key = normalizeName(name);
    if (key !== "" && names.has(key)) return { name, rest: title.slice(match[0].length) };
  }
  return splitBareLeadingName(title, names);
}

/**
 * A roster name at the very head of the title, written without
 * 【】 (Issue #334), or several joined by 「・」 (Issue #344).
 *
 * - The comparison is normalizeName's: blanks inside the name do
 *   not count, so 「小野 太郎 会議」 and 「小野太郎 会議」 both
 *   name 小野 太郎.
 * - Only a whole roster name counts — never a part of one, such
 *   as the family name alone (「小野 会議」 when the roster has
 *   小野 太郎). This is the input screens' rule too: their
 *   matchStaffByName accepts only an exact blank-stripped full
 *   name.
 * - The name must end at a blank (half- or full-width) or at the
 *   end of the title. A name run straight into the next word is
 *   not a name: 「小野寺 会議」 does not name 小野, nor does
 *   「小野太郎会議」 name 小野太郎.
 * - When several roster names fit the head, each is checked
 *   against the blank-or-end rule on its own, and the longest of
 *   those that pass is taken: 「小野太郎 会議」 names 小野太郎
 *   (小野 runs into 太), while 「小野 太郎会議」 names 小野
 *   (小野太郎 runs into 会, but 小野 ends at the blank — the
 *   writer's blank marks where the name ends).
 * - The title must start with the name itself, not a blank.
 * - Names joined by 「・」 are one row, taken whole (Issue #344):
 *   「荒木・稲垣 会議」 gives 荒木・稲垣. The blank-or-end rule
 *   applies to the end of the row, and blanks around a 「・」 do not
 *   count, as they do not inside a name.
 * - A row that goes on, after a 「・」, to anything but a roster name
 *   ending the row properly is no name at all: 「荒木・来客 会議」
 *   and 「荒木 ・ 来客 会議」 give null, never 荒木 alone.
 * - A roster name that itself has a 「・」 in it (ジョン・スミス) still
 *   matches as the one name it is, alone or within a row.
 *
 * The name returned is the text as written (its own blanks kept);
 * the rest begins with the blank that ends it, just as the rest of
 * the 【】 form keeps whatever follows 】.
 */
function splitBareLeadingName(title: string, names: ReadonlySet<string>): LeadingName | null {
  if (title === "" || BLANK.test(title.charAt(0))) return null;
  // The title with its blanks stripped, and where each kept
  // character stands in the title as written.
  let stripped = "";
  const at: number[] = [];
  for (let i = 0; i < title.length; i++) {
    const ch = title.charAt(i);
    if (BLANK.test(ch)) continue;
    stripped += ch;
    at.push(i);
  }
  // Every place a name of the row can start (a Set visits what is
  // added while it is walked), the longest row that ends properly,
  // and the furthest name a 「・」 follows. All count stripped
  // characters.
  const starts = new Set([0]);
  let bestLength = 0;
  let lastJoined = 0;
  for (const start of starts) {
    for (const key of names) {
      if (key === "" || !stripped.startsWith(key, start)) continue;
      const length = start + key.length;
      if (stripped.startsWith(NAME_JOINER, length)) {
        starts.add(length + NAME_JOINER.length);
        lastJoined = Math.max(lastJoined, length);
      }
      const end = (at[length - 1] as number) + 1;
      if (end < title.length && !BLANK.test(title.charAt(end))) continue;
      bestLength = Math.max(bestLength, length);
    }
  }
  // Nothing fits, or the row goes on past the best end to something
  // that is not a roster name (Issue #344).
  if (bestLength <= lastJoined) return null;
  const bestEnd = (at[bestLength - 1] as number) + 1;
  return { name: title.slice(0, bestEnd), rest: title.slice(bestEnd) };
}
