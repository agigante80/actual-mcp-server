// #887: totals over EVERY row a search matched, taken before the limit slice. `count` and
// `totalAmount` of the limited searches describe only the returned page; these describe the whole
// filtered set, so a client asked for a total does not have to add up a page. Amounts are integer
// cents; a missing or null amount counts as 0, as everywhere else in the searches.
export function matchTotals(rows: ReadonlyArray<{ amount?: number | null }>): {
  matchCount: number;
  matchTotalAmount: number;
} {
  let matchTotalAmount = 0;
  for (const row of rows) matchTotalAmount += row?.amount || 0;
  return { matchCount: rows.length, matchTotalAmount };
}
