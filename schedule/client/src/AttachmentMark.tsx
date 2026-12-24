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
 */
export function AttachmentMark({ record }: { record: Record<string, unknown> }) {
  return (
    <>
      {countOf(record, "attachmentCount") > 0 && (
        <span
          className="entry-attachment-mark"
          role="img"
          aria-label="添付ファイルがあります"
          title="添付ファイルがあります"
        >
          📄
        </span>
      )}
      {countOf(record, "linkCount") > 0 && (
        <span
          className="entry-attachment-mark"
          role="img"
          aria-label="リンクがあります"
          title="リンクがあります"
        >
          🔗
        </span>
      )}
    </>
  );
}

function countOf(record: Record<string, unknown>, key: "attachmentCount" | "linkCount"): number {
  const count = record[key];
  return typeof count === "number" && count > 0 ? count : 0;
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
 *  counts summed, so the line marks when any of them carries a
 *  file or a link. */
export function attachmentMarkRecord(
  record: Record<string, unknown>,
  members: readonly Record<string, unknown>[] | undefined,
): Record<string, unknown> {
  if (!members || members.length < 2) return record;
  const total = (key: "attachmentCount" | "linkCount") =>
    members.reduce((sum, member) => sum + countOf(member, key), 0);
  return { attachmentCount: total("attachmentCount"), linkCount: total("linkCount") };
}
