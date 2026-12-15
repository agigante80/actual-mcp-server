// #887: the four limited searches return matchCount and matchTotalAmount over EVERY match, taken
// before the limit slice, on every result shape. count, totalAmount and hasMore keep covering the
// returned page. Each tool is driven with three rows (-1000, -2000, -3000) at limit 2 and at the
// default limit, plus a null amount, a split, an off-budget row, and each non-success branch.
//
// Run: node tests/unit/search_match_totals.test.js

process.env.ACTUAL_SERVER_URL = 'http://test-server';
process.env.ACTUAL_PASSWORD = 'pw';
process.env.ACTUAL_BUDGET_SYNC_ID = 'budget-A';
process.env.MCP_BRIDGE_DATA_DIR = '/tmp/unit887';

let passed = 0, failed = 0;
const log = (s) => process.stderr.write(s + '\n');
const describe = (l) => log(`\n[#887] ${l}`);
const check = (c, m) => { if (c) { log(`  PASS: ${m}`); passed++; } else { log(`  FAIL: ${m}`); failed++; } };

const ACC = 'aaaaaaaa-0000-4000-8000-000000000001';
const OFF = 'aaaaaaaa-0000-4000-8000-000000000009';
const FOOD = 'bbbbbbbb-0000-4000-8000-000000000002';
const PAY = 'cccccccc-0000-4000-8000-000000000003';

const base = () => [[1, -1000], [2, -2000], [3, -3000]].map(([n, amount]) => ({
  id: `t${n}`, account: ACC, date: `2019-03-0${n}`, amount, category: FOOD, payee: PAY, notes: null,
}));
let current = base();

const apiMod = await import('@actual-app/api');
const api = apiMod.default || apiMod;
api.init = async () => {};
api.shutdown = async () => {};
api.sync = async () => {};
api.downloadBudget = async () => {};
api.getBudgetMonths = async () => ['2019-03'];
api.getAccounts = async () => [
  { id: ACC, name: 'Checking', offbudget: false, closed: false },
  { id: OFF, name: 'Mortgage', offbudget: true, closed: false },
];
api.getCategories = async () => [{ id: FOOD, name: 'Food' }];
api.getPayees = async () => [{ id: PAY, name: 'Shop' }];
api.getTransactions = async (acc, start, end) => current
  .filter((t) => (!acc || t.account === acc) && (!start || t.date >= start) && (!end || t.date <= end));
api.runBankSync = async () => {};
api.runQuery = async () => ({ data: [] });

const apiState = await import('../../dist/src/lib/apiState.js');
apiState.setApiInitialized(true);
apiState.setLoadedBudgetSyncId('budget-A');

const load = async (name) => (await import(`../../dist/src/tools/${name}.js`)).default;
const range = { startDate: '2019-03-01', endDate: '2019-03-31' };
const zero = (r) => r.matchCount === 0 && r.matchTotalAmount === 0;

const cases = [
  ['actual_transactions_search_by_amount', 'transactions_search_by_amount', { absoluteAmount: undefined, minAmount: -5000, ...range }],
  ['actual_transactions_search_by_category', 'transactions_search_by_category', { categoryName: 'Food', ...range }],
  ['actual_transactions_search_by_month', 'transactions_search_by_month', { month: '2019-03' }],
  ['actual_transactions_search_by_payee', 'transactions_search_by_payee', { payeeName: 'Shop', ...range }],
];

for (const [label, file, input] of cases) {
  describe(label);
  current = base();
  const tool = await load(file);
  const cut = await tool.call({ ...input, limit: 2 });
  check(cut.count === 2 && cut.hasMore === true, `limit 2: count 2, hasMore true (${cut.count}, ${cut.hasMore})`);
  check(cut.matchCount === 3 && cut.matchTotalAmount === -6000, `limit 2: matchCount 3, matchTotalAmount -6000 (${cut.matchCount}, ${cut.matchTotalAmount})`);
  check(cut.totalAmount !== -6000, `limit 2: totalAmount still covers only the page (${cut.totalAmount})`);
  const all = await tool.call({ ...input });
  check(all.matchCount === 3 && all.matchTotalAmount === -6000 && all.matchTotalAmount === all.totalAmount && all.matchCount === all.count, 'default limit: match fields equal count and totalAmount');
  const zeroLimit = await tool.call({ ...input, limit: 0 });
  check(zeroLimit.matchCount === 3, `limit 0 (read as 100): matchCount 3 (${zeroLimit.matchCount})`);
  const none = await tool.call({ ...input, startDate: '2020-01-01', endDate: '2020-01-31', ...(input.month ? { month: '2020-01' } : {}) });
  check(none.count === 0 && zero(none), `no matches: both fields 0 (${JSON.stringify(none).slice(0, 120)})`);

  current = base();
  current[1].amount = null;
  const nul = await tool.call({ ...input, limit: 10 });
  if (file !== 'transactions_search_by_amount') {
    check(nul.matchCount === 3 && nul.matchTotalAmount === -4000, `null amount counts as 0 and as one match (${nul.matchCount}, ${nul.matchTotalAmount})`);
  }
}

describe('non-success branches carry both fields as 0 with their messages unchanged');
{
  current = base();
  const cat = await load('transactions_search_by_category');
  const r1 = await cat.call({ categoryName: 'Nope', ...range });
  check(zero(r1) && r1.error === 'Category "Nope" not found', 'by_category unknown category');
  const pay = await load('transactions_search_by_payee');
  const r2 = await pay.call({ payeeName: 'Nobody', ...range });
  check(zero(r2) && r2.error === 'Payee "Nobody" not found', 'by_payee unknown payee');
  const r3 = await pay.call({ payeeName: 'Shop', categoryName: 'Nope', ...range });
  check(zero(r3) && r3.error === 'Category "Nope" not found', 'by_payee unknown category');
  const mon = await load('transactions_search_by_month');
  const r4 = await mon.call({ month: '2019-03', categoryName: 'Nope' });
  check(zero(r4) && r4.error === 'Category "Nope" not found', 'by_month unknown category');
  const r5 = await mon.call({ month: '2019-03', payeeName: 'Nobody' });
  check(zero(r5) && r5.error === 'Payee "Nobody" not found', 'by_month unknown payee');
  const amt = await load('transactions_search_by_amount');
  const r6 = await amt.call({ absoluteAmount: 1000, categoryName: 'Nope', ...range });
  check(zero(r6) && r6.error === 'Category "Nope" not found', 'by_amount unknown category');
  const r7 = await amt.call({ minAmount: -5000 });
  check(zero(r7) && /^search_by_amount failed: /.test(r7.error), `by_amount caught-error result (${r7.error})`);
}

describe('non-array result (by_amount, by_month, by_payee with accountId; by_category is unreachable: its listing is always coerced to an array)');
{
  // The adapter's own listing is patched: it is what every tool reads, and a non-array is the
  // defensive branch these returns guard.
  const adapter = (await import('../../dist/src/lib/actual-adapter.js')).default;
  const saved = adapter.getTransactions;
  adapter.getTransactions = async () => null;
  for (const [label, file, input] of cases.filter(([, f]) => /amount|month/.test(f))) {
    const tool = await load(file);
    const r = await tool.call({ ...input });
    check(r.count === 0 && zero(r), `${label}: non-array listing gives zeros (${JSON.stringify(r).slice(0, 100)})`);
  }
  const payee = await load('transactions_search_by_payee');
  const r = await payee.call({ payeeName: 'Shop', accountId: ACC, ...range });
  check(r.count === 0 && zero(r), `by_payee with accountId: non-array listing gives zeros (${JSON.stringify(r).slice(0, 100)})`);
  adapter.getTransactions = saved;
}

describe('NEGATIVE: one account that cannot be read fails the search, never a short total');
{
  const adapter = (await import('../../dist/src/lib/actual-adapter.js')).default;
  const savedTx = adapter.getTransactions;
  const savedAccounts = adapter.getAccounts;
  const SECOND = 'aaaaaaaa-0000-4000-8000-000000000002';
  adapter.getAccounts = async () => [
    { id: ACC, name: 'Checking', offbudget: false, closed: false },
    { id: SECOND, name: 'Savings', offbudget: false, closed: false },
  ];
  adapter.getTransactions = async (acc) => {
    if (acc === SECOND) throw new Error('Actual API operation timed out');
    return base();
  };
  for (const [label, file, input] of [
    ['by_payee', 'transactions_search_by_payee', { payeeName: 'Shop' }],
    ['by_category', 'transactions_search_by_category', { categoryName: 'Food' }],
  ]) {
    const tool = await load(file);
    let error; let r;
    try { r = await tool.call({ ...input, ...range }); } catch (e) { error = e; }
    check(/Actual API operation timed out/.test(error?.message ?? ''), `${label}: the read error reaches the caller (got ${error ? error.message : JSON.stringify(r).slice(0, 120)})`);
  }
  adapter.getTransactions = savedTx;
  adapter.getAccounts = savedAccounts;
}

describe('by_category counts split children');
{
  current = [{
    id: 'p1', account: ACC, date: '2019-03-05', amount: -3000, category: null, payee: PAY, notes: null, is_parent: true,
    subtransactions: [
      { id: 'c1', account: ACC, date: '2019-03-05', amount: -1000, category: FOOD, payee: PAY, parent_id: 'p1' },
      { id: 'c2', account: ACC, date: '2019-03-05', amount: -2000, category: FOOD, payee: PAY, parent_id: 'p1' },
    ],
  }];
  const tool = await load('transactions_search_by_category');
  const r = await tool.call({ categoryName: 'Food', ...range, limit: 1 });
  check(r.count === 1 && r.hasMore === true && r.matchCount === 2 && r.matchTotalAmount === -3000, `split children: ${JSON.stringify([r.count, r.hasMore, r.matchCount, r.matchTotalAmount])}`);
}

describe('by_month leaves an off-budget row out of matchCount');
{
  current = base();
  current.push({ id: 'o1', account: OFF, date: '2019-03-09', amount: -9000, category: null, payee: PAY, notes: null });
  const tool = await load('transactions_search_by_month');
  const r = await tool.call({ month: '2019-03' });
  check(r.count === 3 && r.matchCount === 3 && r.matchTotalAmount === -6000, `off-budget excluded (${r.count}, ${r.matchCount}, ${r.matchTotalAmount})`);
}

log(`\n[#887] ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
