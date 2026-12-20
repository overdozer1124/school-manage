/** Only lunch accepts a school-wide default alongside grade overrides. */
export function isGradeLunch(item: {
  key: string;
  valueType: string;
  targetPlatformAxis: string | null;
}) {
  return item.key === "lunch" && item.valueType === "symbol" && item.targetPlatformAxis === "grade";
}

/** Resolve display rows without materialising inherited values in storage.
 * Keep explicit formatting on a split day, and never label a partial
 * set of grades as a school-wide value. */
export function lunchDisplayRows<
  T extends {
    targetRef: { axis: string; id: string } | null;
    targetId: string | null;
    valueOptionId: string | null;
    textColor?: string | null;
    bold?: boolean;
    badgeId?: string | null;
  },
>(rows: T[], grades: readonly { id: string }[]): T[] {
  const base = rows.find((row) => !row.targetRef && !row.targetId);
  if (!grades.length || (base && rows.length === 1)) return rows;
  const overrides = new Map(rows.map((row) => [row.targetRef?.id, row]));
  const effective = grades.flatMap(({ id }) => {
    const row = overrides.get(id);
    if (row) return [row];
    return base ? [{ ...base, targetRef: { axis: "grade", id } }] : [];
  });
  const first = effective[0];
  if (
    first &&
    effective.length === grades.length &&
    effective.every((row) => row.valueOptionId === first.valueOptionId)
  ) {
    if (base) return [{ ...base, valueOptionId: first.valueOptionId }];
    return [
      {
        ...first,
        targetRef: null,
        targetId: null,
        textColor: null,
        bold: false,
        badgeId: null,
      },
    ];
  }
  return effective;
}
