// #882: the by_category and by_payee summaries leave off-budget accounts out unless accountId
// names one, the rule #881 set for grouped, and report what was left out as excludedOffBudget.
// The stubbed runQuery answers by which off-budget filter the query carries, so the test sees both
// the main query (must filter `account.offbudget` != true) and the exclusion query.
import assert from 'node:assert/strict';

const adapter = (await import('../../dist/src/lib/actual-adapter.js')).default;
const byCategory = (await import('../../dist/src/tools/transactions_summary_by_category.js')).default;
const byPayee = (await import('../../dist/src/tools/transactions_summary_by_payee.js')).default;

let passed = 0;
let failed = 0;
const check = (name, fn) => {
  try { fn(); passed++; console.log(`  ok: ${name}`); }
  catch (e) { failed++; console.log(`  FAIL: ${name} -> ${e.message}`); }
};

const ACCOUNT = '11111111-2222-4333-8444-555555555555';
const DATES = { startDate: '2026-01-01', endDate: '2026-01-31' };
let queries = [];
let mainRows = [];
let offRows = [];
const filtersOf = (state) => JSON.stringify(state.filterExpressions ?? []);
const isExclusion = (state) => filtersOf(state).includes('"account.offbudget":true');
adapter.runQuery = async (query) => {
  const state = JSON.parse(JSON.stringify(query.state ?? query));
  queries.push(state);
  return { data: isExclusion(state) ? offRows : mainRows };
};
adapter.resolveFilterId = async (_kind, id) => id;

const RANGE = { $and: [{ date: { $gte: '2026-01-01' } }, { date: { $lte: '2026-01-31' } }] };
const NOT_INCOME = { 'category.is_income': { $ne: true } };
const ON_BUDGET = { 'account.offbudget': { $ne: true } };
const OFF_BUDGET = { 'account.offbudget': true };

for (const [label, tool, baseFilters, mainRow] of [
  ['by_category', byCategory, [RANGE, NOT_INCOME], { 'category.name': 'Food', 'category.group.name': 'Daily', totalAmount: -1000, transactionCount: 1 }],
  ['by_payee', byPayee, [RANGE], { 'payee.name': 'Shop', totalAmount: -1000, transactionCount: 1 }],
]) {
  mainRows = [mainRow];

  // Positive: something off-budget in range
  queries = [];
  offRows = [
    { account: 'b-id', 'account.name': 'Brokerage', transactionCount: 2 },
    { account: 'a2-id', 'account.name': 'Assets', transactionCount: 1 },
    { account: 'a1-id', 'account.name': 'Assets', transactionCount: 1 },
  ];
  const res = await tool.call({ ...DATES });
  const main = queries.find((q) => !isExclusion(q));
  const excl = queries.find(isExclusion);
  check(`${label}: the main query adds exactly the on-budget filter`, () =>
    assert.deepEqual(main.filterExpressions, [...baseFilters, ON_BUDGET]));
  check(`${label}: the exclusion query has the same filters, off-budget instead, grouped by account`, () => {
    assert.deepEqual(excl.filterExpressions, [...baseFilters, OFF_BUDGET]);
    assert.deepEqual(excl.groupExpressions, ['account', 'account.name']);
  });
  check(`${label}: excludedOffBudget counts the rows and lists the accounts by name, then id`, () =>
    assert.deepEqual(res.excludedOffBudget, {
      transactionCount: 4,
      accounts: [{ id: 'a1-id', name: 'Assets' }, { id: 'a2-id', name: 'Assets' }, { id: 'b-id', name: 'Brokerage' }],
    }));
  check(`${label}: the summary totals are the main query's only`, () => assert.equal(res.totalAmount, -1000));

  // Negative: nothing off-budget, the field is absent
  queries = [];
  offRows = [];
  const clean = await tool.call({ ...DATES });
  check(`NEGATIVE ${label}: no excludedOffBudget when nothing was left out`, () =>
    assert.equal(Object.hasOwn(clean, 'excludedOffBudget'), false));

  // Negative: accountId names an account, no off-budget filter and no exclusion query
  queries = [];
  offRows = [{ account: 'b-id', 'account.name': 'Brokerage', transactionCount: 2 }];
  const named = await tool.call({ ...DATES, accountId: ACCOUNT });
  check(`NEGATIVE ${label}: with accountId no off-budget filter is applied`, () => {
    assert.equal(queries.length, 1, `queries run: ${queries.length}`);
    assert.equal(filtersOf(queries[0]).includes('account.offbudget'), false, filtersOf(queries[0]));
    assert.equal(Object.hasOwn(named, 'excludedOffBudget'), false);
  });
}

// by_payee: the limit is applied after the sort (#686), so neither query carries it, and the
// exclusion report stays complete when the rows are cut.
queries = [];
mainRows = [
  { 'payee.name': 'Small', totalAmount: -100, transactionCount: 1 },
  { 'payee.name': 'Big', totalAmount: -9000, transactionCount: 1 },
];
offRows = [{ account: 'b-id', 'account.name': 'Brokerage', transactionCount: 2 }];
const limited = await byPayee.call({ ...DATES, limit: 1 });
check('by_payee: limit reaches neither query and does not cut excludedOffBudget', () => {
  assert.deepEqual(queries.map((q) => q.limit), [null, null]);
  assert.deepEqual(limited.summary.map((x) => x.payeeName), ['Big']);
  assert.equal(limited.excludedOffBudget.transactionCount, 2);
});

// by_category: the exclusion query carries the income filter, so an off-budget income row the
// summary would have dropped anyway is not reported as left out.
queries = [];
offRows = [];
await byCategory.call({ ...DATES });
check('by_category: the exclusion query carries the income filter', () =>
  assert.ok(filtersOf(queries.find(isExclusion)).includes('category.is_income')));
queries = [];
await byCategory.call({ ...DATES, includeIncome: true });
check('NEGATIVE by_category: with includeIncome the exclusion query has no income filter', () =>
  assert.equal(filtersOf(queries.find(isExclusion)).includes('category.is_income'), false));

check('both legacy descriptions name the rule', () => {
  for (const t of [byCategory, byPayee]) assert.match(t.description, /Off-budget accounts are left out unless accountId names one/);
});

console.log(`[summary-offbudget-exclusion] Results: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
