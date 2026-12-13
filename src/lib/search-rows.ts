/**
 * Shared output helpers for the four limited transaction searches (by amount, category, month and
 * payee).
 *
 * matchTotals: `count` and `totalAmount` cover only the rows a search returns (#755), so a client
 * that adds up a truncated answer reports a partial total. matchCount and matchTotalAmount cover
 * every row that matched, whatever the limit, so a total never depends on the page size.
 *
 * withoutRawSyncedData: raw_synced_data is the bank's raw JSON for an imported transaction, about
 * 1.3k characters per row. It multiplied the size of a search answer (100 rows came to about 130k
 * characters) without helping a client read it, so these searches leave it out of their rows.
 */

export function matchTotals(matched: ReadonlyArray<{ amount?: unknown }>): { matchCount: number; matchTotalAmount: number } {
  let matchTotalAmount = 0;
  for (const row of matched) {
    if (typeof row.amount === 'number') matchTotalAmount += row.amount;
  }
  return { matchCount: matched.length, matchTotalAmount };
}

export function withoutRawSyncedData<T extends object>(row: T): Omit<T, 'raw_synced_data'> {
  const copy = { ...row } as T & { raw_synced_data?: unknown };
  delete copy.raw_synced_data;
  return copy;
}
