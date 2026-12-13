// The four limited searches (by amount, category, month and payee) report totals over every match.
//
// count and totalAmount cover only the returned rows (#755), so a client that adds up a truncated
// answer reports a partial total. matchCount and matchTotalAmount cover every row that matched,
// whatever the limit. The rows also leave out raw_synced_data, the bank's raw JSON for an imported
// transaction, which multiplied the size of an answer without helping a client read it.
// Each tool is driven with three matching rows of different amounts and limit 1, with the default
// limit, with an unknown name and with an empty range.
//
// Run: node tests/unit/search_match_totals.test.js

process.env.ACTUAL_SERVER_URL = 'http://test-server';
process.env.ACTUAL_PASSWORD = 'pw';
process.env.ACTUAL_BUDGET_SYNC_ID = 'budget-A';
process.env.MCP_BRIDGE_DATA_DIR = '/tmp/unit-match-totals';

let passed = 0, failed = 0;
const log = (s) => process.stderr.write(s + '\n');
const describe = (l) => log(`\n[match-totals] ${l}`);
const check = (c, m) => { if (c) { log(`  PASS: ${m}`); passed++; } else { log(`  FAIL: ${m}`); failed++; } };

const ACC = 'aaaaaaaa-0000-4000-8000-000000000001';
const FOOD = 'bbbbbbbb-0000-4000-8000-000000000002';
const PAY = 'cccccccc-0000-4000-8000-000000000003';

// Three Food rows for one payee in March 2019, each carrying the bank's raw JSON.
const rows = () => [1, 2, 3].map((n) => ({
  id: `t${n}`, account: ACC, date: `2019-03-0${n}`, amount: -1000 * n, category: FOOD, payee: PAY, notes: null,
  raw_synced_data: JSON.stringify({ transactionId: `bank-${n}`, remittanceInformation: 'x'.repeat(1000) }),
}));

const apiMod = await import('@actual-app/api');
const api = apiMod.default || apiMod;
api.init = async () => {};
api.shutdown = async () => {};
api.sync = async () => {};
api.downloadBudget = async () => {};
api.getBudgetMonths = async () => ['2019-03'];
api.getAccounts = async () => [{ id: ACC, name: 'Checking', offbudget: false, closed: false }];
api.getCategories = async () => [{ id: FOOD, name: 'Food' }];
api.getPayees = async () => [{ id: PAY, name: 'Shop' }];
api.getTransactions = async (_acc, start, end) => rows().filter((t) => (!start || t.date >= start) && (!end || t.date <= end));
api.runBankSync = async () => {};
api.runQuery = async () => ({ data: [] });

const apiState = await import('../../dist/src/lib/apiState.js');
apiState.setApiInitialized(true);
apiState.setLoadedBudgetSyncId('budget-A');

const load = async (name) => (await import(`../../dist/src/tools/${name}.js`)).default;
const range = { startDate: '2019-03-01', endDate: '2019-03-31' };

const cases = [
  ['actual_transactions_search_by_amount', 'transactions_search_by_amount', { minAmount: -5000, maxAmount: 0, ...range }, { minAmount: -5000, maxAmount: 0, ...range, categoryName: 'Nope' }],
  ['actual_transactions_search_by_category', 'transactions_search_by_category', { categoryName: 'Food', ...range }, { categoryName: 'Nope', ...range }],
  ['actual_transactions_search_by_month', 'transactions_search_by_month', { month: '2019-03' }, { month: '2019-03', payeeName: 'Nope' }],
  ['actual_transactions_search_by_payee', 'transactions_search_by_payee', { payeeName: 'Shop', ...range }, { payeeName: 'Nope', ...range }],
];

for (const [label, file, input, unknownInput] of cases) {
  describe(label);
  const tool = await load(file);
  const cut = await tool.call({ ...input, limit: 1 });
  check(cut.count === 1 && cut.hasMore === true, `limit 1 of 3 returns one row and hasMore true (${cut.count}, ${cut.hasMore})`);
  check(cut.totalAmount === cut.transactions[0].amount && cut.totalAmount !== -6000, `totalAmount still covers only the returned row (${cut.totalAmount})`);
  check(cut.matchCount === 3, `matchCount covers every match, not the limit (${cut.matchCount})`);
  check(cut.matchTotalAmount === -6000, `matchTotalAmount sums every match (${cut.matchTotalAmount})`);
  const dflt = await tool.call({ ...input });
  check(dflt.matchCount === dflt.count && dflt.matchTotalAmount === dflt.totalAmount, `an untruncated answer has matching totals (${dflt.matchTotalAmount}, ${dflt.totalAmount})`);
  check(dflt.transactions.length === 3 && dflt.transactions.every((t) => !('raw_synced_data' in t)), 'rows leave out raw_synced_data');
  check(dflt.transactions.every((t) => t.accountName === 'Checking' && typeof t.amount === 'number'), 'rows keep their other fields and accountName');
  const unknown = await tool.call({ ...unknownInput });
  check(unknown.count === 0 && unknown.matchCount === 0 && unknown.matchTotalAmount === 0 && typeof unknown.error === 'string', `NEGATIVE: an unknown name keeps its error and reports zero matches (${JSON.stringify({ m: unknown.matchCount, t: unknown.matchTotalAmount })})`);
}

describe('NEGATIVE: empty results report zero matches');
{
  const empty = { startDate: '2020-01-01', endDate: '2020-01-31' };
  for (const [label, file, input] of cases) {
    const tool = await load(file);
    const r = await tool.call({ ...input, ...empty, ...(input.month ? { month: '2020-01' } : {}) });
    check(r.count === 0 && r.matchCount === 0 && r.matchTotalAmount === 0, `${label}: no rows gives matchCount 0 and matchTotalAmount 0 (${JSON.stringify(r).slice(0, 160)})`);
  }
}

log(`\n[match-totals] ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
