/**
 * Links on an event or an absence (Issue #360). The platform
 * judges every link it stores and the schedule's detail screen
 * judges what is typed before sending it; both ask this one
 * rule, so the two can never disagree on what a link is.
 */

/** The longest URL and display name a link may carry. */
export const MAX_LINK_URL_LENGTH = 2000;
export const MAX_LINK_NAME_LENGTH = 200;

/** How many links one entry may carry, apart from its files. */
export const MAX_LINKS_PER_ENTRY = 10;

type UrlParser = new (text: string) => {
  protocol: string;
  hostname: string;
  pathname: string;
};

/**
 * The URL a link may carry, trimmed, or null when it may not:
 * only http and https, written out in full — a `javascript:` or
 * `data:` URL would run in the reader's session when opened,
 * and a bare `example.jp` would open as a path of this very
 * site. The text is kept as it was typed (a link with no name
 * shows it), never the parser's percent-encoded rewriting.
 */
export function linkUrlOf(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (text === "" || text.length > MAX_LINK_URL_LENGTH) return null;
  if (!/^https?:\/\/[^/\\]/i.test(text)) return null;
  // The parser silently drops tabs and line breaks; a URL that
  // holds any white space or control character is refused here.
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/.test(text)) return null;
  const Parser = (globalThis as unknown as { URL: UrlParser }).URL;
  try {
    const url = new Parser(text);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.hostname === "" ? null : text;
  } catch {
    return null;
  }
}

/** Google's own addresses, by what the path says stands there. */
const GOOGLE_LINK_NAMES: readonly (readonly [host: string, path: RegExp, name: string])[] = [
  ["drive.google.com", /^\/drive\/(.+\/)?folders\/|^\/folderview$/, "Googleドライブのフォルダ"],
  ["drive.google.com", /^\/(.+\/)?file\/|^\/uc$/, "Googleドライブのファイル"],
  // The rest of Drive, /open?id=… among it: the address does not
  // tell a file from a folder there.
  ["drive.google.com", /^/, "Googleドライブ"],
  ["docs.google.com", /^\/(.+\/)?document\//, "Googleドキュメント"],
  ["docs.google.com", /^\/(.+\/)?spreadsheets\//, "Googleスプレッドシート"],
  ["docs.google.com", /^\/(.+\/)?presentation\//, "Googleスライド"],
  ["docs.google.com", /^\/(.+\/)?forms\//, "Googleフォーム"],
  ["docs.google.com", /^\/(.+\/)?drawings\//, "Google図形描画"],
  ["docs.google.com", /^\/(.+\/)?file\//, "Googleドライブのファイル"],
  ["forms.gle", /^/, "Googleフォーム"],
];

/**
 * What a link reads as: the display name it was given, else the
 * kind of Google file its URL names, else the URL itself. The
 * name is worked out when shown, never stored, so a link keeps
 * only what was typed. The host is compared whole — a look-alike
 * (`docs.google.com.example.jp`) shows its URL.
 */
export function linkLabelOf(name: string, url: string): string {
  if (name !== "") return name;
  const Parser = (globalThis as unknown as { URL: UrlParser }).URL;
  try {
    const { hostname, pathname } = new Parser(url);
    const known = GOOGLE_LINK_NAMES.find(
      ([host, path]) => host === hostname && path.test(pathname),
    );
    return known ? known[2] : url;
  } catch {
    return url;
  }
}
