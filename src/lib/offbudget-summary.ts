/**
 * #882: the by_category and by_payee summaries leave rows on off-budget accounts out unless the
 * caller names an account, the rule #881 set for `grouped`. Off-budget accounts (investments,
 * loans, assets) carry no categories, so their rows used to land in Uncategorized as spending,
 * while Actual's own reports leave them out by default.
 *
 * These summaries group in ActualQL, so the rule is a query filter on the joined account flag, and
 * what it left out is read by a second grouped query and reported as `excludedOffBudget`. Here
 * `transactionCount` counts every left-out row, transfer legs included, because these two reports
 * count transfers in their own totals and per-row counts (one name, one meaning per response, the
 * #881 review rule). `grouped` splits them into `transactionCount` and `transferCount` because its
 * totals leave transfers out.
 */

/** Filter for the main query: keeps rows whose account is not off-budget. `$ne` keeps a row whose
 * account join is null, as the summaries did before, rather than silently dropping it. */
export const ON_BUDGET_FILTER = { 'account.offbudget': { $ne: true } } as const;

export interface ExcludedOffBudget {
  transactionCount: number;
  accounts: Array<{ id: string; name: string }>;
}

/**
 * Count the rows the off-budget filter left out of a summary. `baseQuery` must carry every other
 * filter of the summary (date range, income), so a row another filter drops is not reported as an
 * off-budget exclusion. Returns undefined when nothing was left out, so the field is present only
 * when it has something to say.
 */
export async function readExcludedOffBudget(
  baseQuery: any,
  runQuery: (query: unknown) => Promise<unknown>,
): Promise<ExcludedOffBudget | undefined> {
  const query = baseQuery
    .filter({ 'account.offbudget': true })
    .groupBy(['account', 'account.name'])
    .select(['account', 'account.name', { transactionCount: { $count: '*' } }]);
  const raw = await runQuery(query);
  const rows = Array.isArray(raw) ? raw : (raw as { data?: unknown })?.data;
  if (!Array.isArray(rows) || rows.length === 0) return undefined;
  let transactionCount = 0;
  const accounts: Array<{ id: string; name: string }> = [];
  for (const row of rows as Array<Record<string, unknown>>) {
    const count = Number(row.transactionCount) || 0;
    if (count === 0) continue;
    transactionCount += count;
    const id = String(row.account);
    accounts.push({ id, name: typeof row['account.name'] === 'string' ? row['account.name'] : id });
  }
  if (transactionCount === 0) return undefined;
  accounts.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return { transactionCount, accounts };
}
