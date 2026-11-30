/** Whether the page should use the development adapter: a build
 *  made with the env flag, or — in a development build only — an
 *  explicit `?dev=1` in the URL. A production build never switches
 *  to the fake data from the URL alone (PR #73 review): the flag is
 *  a build-time choice, the query is not.
 *
 *  The switch lives in its own module, apart from the adapter's
 *  fixture data, so the entry point can ask the question without
 *  pulling the fixtures into its bundle: the adapter itself is
 *  loaded dynamically, only when this switch is on (Issue #131). */
export function devAdapterEnabled(
  search: string,
  envFlag: string | undefined,
  isDevBuild: boolean,
): boolean {
  if (envFlag === "1") return true;
  if (!isDevBuild) return false;
  return new URLSearchParams(search).get("dev") === "1";
}
