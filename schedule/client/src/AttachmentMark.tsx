/**
 * The clip mark on an entry that carries files (Issue #253 論点6).
 *
 * The mark is drawn from the record's attachmentCount, a field
 * the platform fills in only on reads the reader may open the
 * files from: staff reads of events, and absence reads whose
 * texts the reader may see. Where the count is absent — family
 * and public tables, publications, a hidden leave — the mark
 * simply never appears, so no rendering path has to know the
 * rule. It is a React-side mark only: the text the publications
 * and the print paths build from the same records never carries
 * it.
 */
export function AttachmentMark({ record }: { record: Record<string, unknown> }) {
  const count = record["attachmentCount"];
  if (typeof count !== "number" || count <= 0) return null;
  return (
    <span
      className="entry-attachment-mark"
      role="img"
      aria-label="添付ファイルがあります"
      title="添付ファイルがあります"
    >
      📎
    </span>
  );
}

/** The summed count over a grouped line's member records. */
export function attachmentCountOf(records: readonly Record<string, unknown>[]): number {
  let total = 0;
  for (const record of records) {
    const count = record["attachmentCount"];
    if (typeof count === "number" && count > 0) total += count;
  }
  return total;
}
