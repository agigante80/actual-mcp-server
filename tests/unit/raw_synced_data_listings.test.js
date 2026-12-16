// #888 (ADR 0008): a transaction listing never returns raw_synced_data (the bank's raw record,
// kept as text by Actual). Seven tools return adapter rows; each is driven here with a row that
// holds a value, a hand-typed row that holds null, and a split whose parent and children hold it.
// The field stays readable on request: the query tool accepts it by name and passes it through.
//
// Run: node tests/unit/raw_synced_data_listings.test.js

process.env.ACTUAL_SERVER_URL = 'http://test-server';
process.env.ACTUAL_PASSWORD = 'pw';
process.env.ACTUAL_BUDGET_SYNC_ID = 'budget-A';
process.env.MCP_BRIDGE_DATA_DIR = '/tmp/unit888';

let passed = 0, failed = 0;
const log = (s) => process.stderr.write(s + '\n');
const check = (c, m) => { if (c) { log(`  PASS: ${m}`); passed++; } else { log(`  FAIL: ${m}`); failed++; } };

const ACC = 'aaaaaaaa-0000-4000-8000-000000000001';
const FOOD = 'bbbbbbbb-0000-4000-8000-000000000002';
const PAY = 'cccccccc-0000-4000-8000-000000000003';
const RAW = '{"internal":"bank-record-888"}';

const row = (id, amount, extra = {}) => ({
  id, account: ACC, date: '2019-03-01', amount, category: FOOD, payee: PAY, notes: `note ${id}`,
  imported_id: `imp-${id}`, cleared: true, raw_synced_data: RAW, ...extra,
});
const rows = [
  row('synced', -1000),
  row('typed', -2000, { raw_synced_data: null }),
  row('split', -3000, {
    category: null, is_parent: true,
    subtransactions: [
      row('child1', -1200, { is_child: true, parent_id: 'split' }),
      row('child2', -1800, { is_child: true, parent_id: 'split' }),
    ],
  }),
  row('nocat', -4000, { category: null }),
];
const before = JSON.stringify(rows);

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
api.getTransactions = async () => rows;
api.runBankSync = async () => {};
let sent;
api.runQuery = async (q) => { sent = q; return { data: [{ id: 'synced', raw_synced_data: RAW }] }; };

const apiState = await import('../../dist/src/lib/apiState.js');
apiState.setApiInitialized(true);
apiState.setLoadedBudgetSyncId('budget-A');
const load = async (name) => (await import(`../../dist/src/tools/${name}.js`)).default;

const range = { startDate: '2019-03-01', endDate: '2019-03-31' };
const listOf = (r) => (Array.isArray(r) ? r : Array.isArray(r?.result) ? r.result : r?.transactions ?? r?.result?.transactions);
const byId = new Map(rows.flatMap((r) => [r, ...(r.subtransactions ?? [])]).map((r) => [r.id, r]));

const cases = [
  ['transactions_get', { accountId: ACC, ...range }, 4],
  ['transactions_filter', { accountId: ACC, ...range }, 4],
  ['transactions_uncategorized', { includeTransactions: true, ...range }, 1],
  ['transactions_search_by_amount', { minAmount: -5000, ...range }, 4],
  ['transactions_search_by_category', { categoryName: 'Food', ...range }, 3],
  ['transactions_search_by_month', { month: '2019-03' }, 4],
  ['transactions_search_by_payee', { payeeName: 'Shop', ...range }, 4],
];
for (const [name, args, atLeast] of cases) {
  log(`\n[#888] ${name}`);
  const out = await (await load(name)).call(args);
  const list = listOf(out);
  check(Array.isArray(list) && list.length >= atLeast, `returns at least ${atLeast} row(s) (got ${list?.length})`);
  check(!JSON.stringify(out).includes('raw_synced_data'), 'no row and no split child carries raw_synced_data');
  const all = (list ?? []).flatMap((r) => [r, ...(r.subtransactions ?? [])]);
  const lost = all.flatMap((r) => Object.entries(byId.get(r.id) ?? { unknown: 1 })
    .filter(([k, v]) => k !== 'raw_synced_data' && k !== 'subtransactions' && JSON.stringify(r[k]) !== JSON.stringify(v))
    .map(([k]) => `${r.id}.${k}`));
  check(lost.length === 0, `every other field is unchanged (${lost.join(', ') || 'none lost'})`);
  const split = (list ?? []).find((r) => r.id === 'split');
  if (split) check(split.subtransactions?.length === 2, 'the split keeps both children');
}
check(JSON.stringify(rows) === before, 'the rows the adapter returned are not changed in place');

log('\n[#888] actual_query_run returns the field when it is named');
const answer = await (await load('query_run')).call({ query: 'SELECT id, raw_synced_data FROM transactions LIMIT 5' });
const selected = JSON.stringify(sent?.serialize?.() ?? sent?.state ?? sent ?? null);
check(selected.includes('raw_synced_data'), `the query sent selects the field (${selected.slice(0, 160)})`);
check(JSON.stringify(answer).includes('bank-record-888'), 'the stored value comes back unchanged');
let refused = '';
try { await (await load('query_run')).call({ query: 'SELECT id, raw_synced_dat FROM transactions LIMIT 5' }); }
catch (e) { refused = e.message; }
check(refused.includes('Field "raw_synced_dat" does not exist in table "transactions"'), `a misspelled field is refused by name (${refused.slice(0, 120)})`);

log('\n[#895] both query descriptions say the field is large and only for troubleshooting');
const HINT = "Select raw_synced_data (the bank's raw record, large) only to troubleshoot bank sync.";
const manager = (await import('../../dist/src/actualToolsManager.js')).default;
for (const toolsets of ['all', 'chat']) {
  await manager.initialize({ toolsets, tools: '', readOnly: false, surface: 'all' });
  const published = manager.getPublishedToolNames();
  for (const name of ['actual_query_run', 'run_query']) {
    const text = published.includes(name) ? manager.getTool(name).description : 'not published';
    check(text.includes(HINT), `${name} carries the hint with toolsets=${toolsets}`);
  }
}

log(`\n[#888, #895] ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
