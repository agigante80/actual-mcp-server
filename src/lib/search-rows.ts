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

// #888 (ADR 0008): `raw_synced_data` is the bank's raw record, kept as text on every synced row.
// No listing returns it: it is internal to the import, large, and can hold more bank detail than
// the fields Actual shows. `run_query` / `actual_query_run` still return it when named. Copies the
// rows (and a split's children), never the adapter's objects; anything but an array passes through.
export function withoutRawSyncedData<T>(rows: T): T {
  if (!Array.isArray(rows)) return rows;
  return rows.map((row) => {
    if (!row || typeof row !== 'object') return row;
    const { raw_synced_data: _raw, ...rest } = row;
    if (Array.isArray(rest.subtransactions)) rest.subtransactions = withoutRawSyncedData(rest.subtransactions);
    return rest;
  }) as T;
}
