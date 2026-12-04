// tests/unit/transaction_update_transfer_counterpart.test.js
// #874: an update that gives a row the transfer payee of ANOTHER account makes upstream add a new
// counterpart row there, even when that account already holds the other side (a bank import). The
// adapter refuses it when an unlinked row of the opposite amount lies within 7 days, unless
// createCounterpart is set. Real adapter, raw API stubbed BEFORE import; runQuery evaluates the
// filter against an in-memory table, so a guard that queries the wrong rows is seen. The 7 day
// window's real AQL behaviour (a single `date: { $gte, $lte }` drops $lte upstream) is covered by
// the E2E rows, not here.
//
// Run: node tests/unit/transaction_update_transfer_counterpart.test.js   (needs `npm run build` first)

process.env.ACTUAL_SERVER_URL     = process.env.ACTUAL_SERVER_URL     ?? 'http://127.0.0.1:5999';
process.env.ACTUAL_BUDGET_SYNC_ID = process.env.ACTUAL_BUDGET_SYNC_ID ?? '00000000-0000-0000-0000-000000000000';
process.env.ACTUAL_PASSWORD       = process.env.ACTUAL_PASSWORD       ?? 'stub-password-for-unit-test';
for (const k of ['MCP_TOOLSETS', 'MCP_TOOLS', 'MCP_READ_ONLY', 'MCP_TOOL_SURFACE']) delete process.env[k];

import { makeCycleWitness } from './helpers/write-cycle.mjs';

let failures = 0;
const check = (cond, label, d = '') => {
  if (cond) console.log(`  ok: ${label}`);
  else { console.error(`  FAIL: ${label}${d ? ' (' + d + ')' : ''}`); failures++; }
};

const ACCT_A = '11111111-1111-4111-8111-111111111111';
const ACCT_B = '22222222-2222-4222-8222-222222222222';
const TP_A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const TP_B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const SHOP = '33333333-3333-4333-8333-333333333333';
const ROW = '44444444-4444-4444-8444-444444444444';
const ROW2 = '45444444-4444-4444-8444-444444444444';
const PARENT = '46444444-4444-4444-8444-444444444444';

// A small AQL filter evaluator: equality (null included), $gte, $lte, $oneof, $and, $or.
const matches = (row, f) => Object.entries(f).every(([k, v]) => {
  if (k === '$and') return v.every((g) => matches(row, g));
  if (k === '$or') return v.some((g) => matches(row, g));
  if (v !== null && typeof v === 'object') {
    return Object.entries(v).every(([op, x]) =>
      op === '$gte' ? row[k] >= x : op === '$lte' ? row[k] <= x : op === '$oneof' ? x.includes(row[k]) : false);
  }
  return (row[k] ?? null) === v;
});

const apiMod = await import('@actual-app/api');
const api = apiMod.default || apiMod;
let table = [];
let updates = [];
let candidateQueries = 0;
let witness;
api.sync = async () => {};
api.getAccounts = async () => [{ id: ACCT_A, name: 'A' }, { id: ACCT_B, name: 'B' }];
api.getCategories = async () => [];
api.getPayees = async () => {
  witness?.noteRead();
  return [{ id: SHOP, name: 'Shop' }, { id: TP_A, name: '', transfer_acct: ACCT_A }, { id: TP_B, name: '', transfer_acct: ACCT_B }];
};
api.runQuery = async (query) => {
  witness?.noteRead();
  const s = typeof query?.serialize === 'function' ? query.serialize() : query;
  if (s?.table !== 'transactions') return { data: [] };
  const filter = Object.assign({}, ...s.filterExpressions);
  if ('transfer_id' in filter) candidateQueries++;
  return { data: table.filter((r) => matches(r, filter)).map((r) => ({ ...r })) };
};
api.updateTransaction = async (id, fields) => {
  witness?.noteWrite();
  updates.push({ id, fields });
  const row = table.find((r) => r.id === id);
  if (row) Object.assign(row, fields);
};

const adapterMod = await import('../../dist/src/lib/actual-adapter.js');
adapterMod._setSkipApiInitForTests(true);
witness = makeCycleWitness(adapterMod);
const adapter = adapterMod.default;
const { isPreflightRefusal, ConflictRefusal } = await import('../../dist/src/lib/errors.js');

const plainRow = (extra) => ({ id: ROW, account: ACCT_A, date: '2018-08-10', amount: -4500, payee: SHOP, is_parent: false, is_child: false, parent_id: null, category: null, transfer_id: null, ...extra });
const bRow = (id, date, amount, extra) => ({ id, account: ACCT_B, date, amount, payee: null, is_parent: false, is_child: false, parent_id: null, transfer_id: null, ...extra });
const C1 = 'c1000000-0000-4000-8000-000000000001';
const seed = (...rows) => { table = [plainRow(), ...rows]; updates = []; candidateQueries = 0; witness.reset(); };
const refused = async (fn) => { try { await fn(); } catch (e) { return e; } return null; };
const MSG = (n, amount, date, listed) =>
  `Account "${ACCT_B}" already has ${n} unlinked transaction(s) of ${amount} within 7 days of ${date}: ${listed}. ` +
  'Setting this transfer payee would add a new row there and duplicate it. Nothing was changed. ' +
  'To add the new row anyway, pass create_counterpart: true.';

console.log('\n[#874] NEGATIVE: S1, the other account already holds the opposite row');
seed(bRow(C1, '2018-08-12', 4500));
let e = await refused(() => adapter.updateTransaction(ROW, { payee: TP_B }));
check(e instanceof ConflictRefusal && isPreflightRefusal(e), 'typed ConflictRefusal', e && String(e.message));
check(e?.message === MSG(1, 4500, '2018-08-10', `${C1} on 2018-08-12`), 'exact message', e?.message);
check(updates.length === 0, 'rawUpdateTransaction not called');

console.log('\n[#874] positive: create_counterpart true keeps the upstream behaviour');
seed(bRow(C1, '2018-08-12', 4500));
e = await refused(() => adapter.updateTransaction(ROW, { payee: TP_B }, { createCounterpart: true }));
check(e === null && updates.length === 1 && updates[0].fields.payee === TP_B, 'written', e?.message);
check(candidateQueries === 0, 'no candidate query when opted in', String(candidateQueries));

console.log('\n[#874] window: 7 days either side is inclusive, 8 is out');
seed(bRow(C1, '2018-08-17', 4500));
e = await refused(() => adapter.updateTransaction(ROW, { payee: TP_B }));
check(e instanceof ConflictRefusal, '+7 days refused', e?.message);
seed(bRow(C1, '2018-08-03', 4500));
e = await refused(() => adapter.updateTransaction(ROW, { payee: TP_B }));
check(e instanceof ConflictRefusal, '-7 days refused', e?.message);
seed(bRow(C1, '2018-08-18', 4500), bRow(ROW2, '2018-08-02', 4500));
e = await refused(() => adapter.updateTransaction(ROW, { payee: TP_B }));
check(e === null && updates.length === 1, '+8 and -8 days written', e?.message);

console.log('\n[#874] window crosses a month and a year boundary');
table = [plainRow({ date: '2018-12-29' }), bRow(C1, '2019-01-05', 4500)]; updates = [];
e = await refused(() => adapter.updateTransaction(ROW, { payee: TP_B }));
check(e instanceof ConflictRefusal, '2018-12-29 to 2019-01-05 refused', e?.message);

console.log('\n[#874] positive: no unlinked opposite row means the write goes through');
seed(bRow(C1, '2018-08-12', 4501), bRow(ROW2, '2018-08-12', -4500), bRow('c3000000-0000-4000-8000-000000000003', '2018-08-12', 4500, { transfer_id: 'linked' }));
e = await refused(() => adapter.updateTransaction(ROW, { payee: TP_B }));
check(e === null && updates.length === 1, 'wrong amount, same sign and linked rows are not candidates', e?.message);

console.log('\n[#874] positive: rows the trigger skips run no candidate query');
seed(bRow(C1, '2018-08-12', 4500));
table[0].payee = TP_B;
e = await refused(() => adapter.updateTransaction(ROW, { payee: TP_B, notes: 'n' }));
check(e === null && candidateQueries === 0, 'payee unchanged', e?.message);
seed(bRow(C1, '2018-08-12', 4500));
e = await refused(() => adapter.updateTransaction(ROW, { notes: 'n' }));
check(e === null && candidateQueries === 0, 'no payee in fields', e?.message);
seed(bRow(C1, '2018-08-12', 4500));
e = await refused(() => adapter.updateTransaction(ROW, { payee: SHOP }));
check(e === null && candidateQueries === 0, 'ordinary payee', e?.message);
seed(bRow(C1, '2018-08-12', 4500));
e = await refused(() => adapter.updateTransaction(ROW, { payee: TP_A }));
check(e === null && candidateQueries === 0, 'the row account\'s own transfer payee', e?.message);
seed(bRow(C1, '2018-08-12', 0));
table[0].amount = 0;
e = await refused(() => adapter.updateTransaction(ROW, { payee: TP_B }));
check(e === null && candidateQueries === 0, 'amount 0', e?.message);

console.log('\n[#874] effective values: fields win over the stored row');
seed(bRow(C1, '2018-08-12', 100), bRow(ROW2, '2018-08-12', 4500));
e = await refused(() => adapter.updateTransaction(ROW, { payee: TP_B, amount: -100 }));
check(e?.message === MSG(1, 100, '2018-08-10', `${C1} on 2018-08-12`), 'new amount used', e?.message);
seed(bRow(C1, '2018-08-12', 4500));
e = await refused(() => adapter.updateTransaction(ROW, { payee: TP_B, date: '2018-09-30' }));
check(e === null && updates.length === 1, 'new date moves the window away', e?.message);
seed(bRow(C1, '2018-08-12', 4500));
e = await refused(() => adapter.updateTransaction(ROW, { payee: TP_B, account: ACCT_B }));
check(e === null && candidateQueries === 0, 'moved into the payee\'s own account: skipped', e?.message);

console.log('\n[#874] the listing names the 5 closest, nearest first, then a count');
seed(...['2018-08-17', '2018-08-11', '2018-08-04', '2018-08-10', '2018-08-13', '2018-08-09', '2018-08-15']
  .map((d, i) => bRow(`d${i}000000-0000-4000-8000-00000000000${i}`, d, 4500)));
e = await refused(() => adapter.updateTransaction(ROW, { payee: TP_B }));
const order = (e?.message ?? '').match(/2018-08-\d\d(?=[,.]| and)/g) ?? [];
check(e?.message.includes('already has 7 unlinked') && e?.message.includes(' and 2 more.'), 'count and remainder', e?.message);
check(JSON.stringify(order) === JSON.stringify(['2018-08-10', '2018-08-11', '2018-08-09', '2018-08-13', '2018-08-15']), 'closest first, ties by id', JSON.stringify(order));

console.log('\n[#874] a split parent is skipped');
seed(bRow(C1, '2018-08-12', 4500));
table[0].is_parent = true;
e = await refused(() => adapter.updateTransaction(ROW, { payee: TP_B }));
check(candidateQueries === 0, 'no candidate query for a split parent', e?.message);

console.log('\n[#874] the guard\'s reads share the write drain');
seed(bRow(C1, '2018-08-12', 4501));
await adapter.updateTransaction(ROW, { payee: TP_B });
check(witness.sharedOneCycle(), 'reads and write in ONE drain', witness.describe());

console.log('\n[#874] batch: refused item goes to failed, the rest continue, per-item opt-in');
seed(bRow(C1, '2018-08-12', 4500), { ...plainRow({ id: ROW2 }) });
let r = await adapter.updateTransactionBatch([{ id: ROW, fields: { payee: TP_B } }, { id: ROW2, fields: { notes: 'ok' } }]);
check(r.failed.length === 1 && r.failed[0].id === ROW && r.failed[0].error === MSG(1, 4500, '2018-08-10', `${C1} on 2018-08-12`), 'item refused with the exact message', JSON.stringify(r.failed));
check(r.succeeded.length === 1 && r.succeeded[0].id === ROW2 && updates.length === 1, 'other item written');
seed(bRow(C1, '2018-08-12', 4500));
r = await adapter.updateTransactionBatch([{ id: ROW, fields: { payee: TP_B }, createCounterpart: true }]);
check(r.succeeded.length === 1 && updates.length === 1, 'createCounterpart on the item writes it', JSON.stringify(r.failed));

console.log('\n[#874] batch: a repeated id is checked on the values its earlier item wrote');
seed(bRow(C1, '2018-08-12', 100));
r = await adapter.updateTransactionBatch([{ id: ROW, fields: { amount: -100 } }, { id: ROW, fields: { payee: TP_B } }]);
check(r.failed.length === 1 && r.failed[0].error === MSG(1, 100, '2018-08-10', `${C1} on 2018-08-12`), 'written amount used', JSON.stringify(r));
seed(bRow(C1, '2018-08-12', 100), bRow(ROW2, '2018-08-12', 4500));
r = await adapter.updateTransactionBatch([{ id: ROW, fields: { amount: -100, payee: TP_B } }, { id: ROW, fields: { payee: TP_B } }]);
check(r.failed.length === 2 && r.failed[1].error === MSG(1, 4500, '2018-08-10', `${ROW2} on 2018-08-12`), 'a refused item records nothing: the next is judged on stored values', JSON.stringify(r.failed));
seed(bRow(C1, '2018-08-12', 4500));
r = await adapter.updateTransactionBatch([{ id: ROW, fields: { date: '2018-09-30' } }, { id: ROW, fields: { payee: TP_B } }]);
check(r.failed.length === 0 && r.succeeded.length === 2, 'written date used', JSON.stringify(r.failed));
seed(bRow(C1, '2018-08-12', 4500));
r = await adapter.updateTransactionBatch([{ id: ROW, fields: { payee: TP_B }, createCounterpart: true }, { id: ROW, fields: { payee: TP_B, notes: 'again' } }]);
check(r.failed.length === 0 && r.succeeded.length === 2, 'payee written earlier counts as unchanged', JSON.stringify(r.failed));

console.log('\n[#874] legacy tools forward create_counterpart to the adapter');
const legacyUpdate = (await import('../../dist/src/tools/transactions_update.js')).default;
const legacyBatch = (await import('../../dist/src/tools/transactions_update_batch.js')).default;
seed(bRow(C1, '2018-08-12', 4500));
e = await refused(() => legacyUpdate.call({ id: ROW, fields: { payee: TP_B } }));
check(e instanceof ConflictRefusal && updates.length === 0, 'legacy update refused without the flag', e?.message);
e = await refused(() => legacyUpdate.call({ id: ROW, fields: { payee: TP_B }, create_counterpart: true }));
check(e === null && updates.length === 1, 'legacy update written with create_counterpart', e?.message);
seed(bRow(C1, '2018-08-12', 4500));
r = await legacyBatch.call({ updates: [{ id: ROW, fields: { payee: TP_B } }] });
check(r.failureCount === 1 && updates.length === 0, 'legacy batch item refused without the flag', JSON.stringify(r));
r = await legacyBatch.call({ updates: [{ id: ROW, fields: { payee: TP_B }, create_counterpart: true }] });
check(r.successCount === 1 && updates.length === 1, 'legacy batch item written with create_counterpart', JSON.stringify(r));

console.log('\n[#874] compact manage_transactions maps create_counterpart to the legacy top level');
const { COMPACT_TOOLS } = await import('../../dist/src/compact/registry.js');
const { buildCompactTool, legacyPhrases } = await import('../../dist/src/compact/dispatch.js');
const seen = [];
const compact = buildCompactTool(COMPACT_TOOLS.find((t) => t.name === 'manage_transactions'),
  { callOperation: async (n, a) => { seen.push({ n, a }); return { success: true }; } }, legacyPhrases(COMPACT_TOOLS));
await compact.call({ action: 'update', id: ROW, payee: TP_B, create_counterpart: true });
check(JSON.stringify(seen[0]) === JSON.stringify({ n: 'actual_transactions_update', a: { id: ROW, create_counterpart: true, fields: { payee: TP_B } } }), 'update', JSON.stringify(seen[0]));
seen.length = 0;
e = await refused(() => compact.call({ action: 'update', id: ROW, create_counterpart: true }));
check(e !== null && seen.length === 0, 'create_counterpart alone is not a field to change', e?.message);
seen.length = 0;
await compact.call({ action: 'update_batch', updates: [{ id: ROW, fields: { payee: TP_B }, create_counterpart: true }] });
check(seen[0]?.a?.updates?.[0]?.create_counterpart === true, 'update_batch item keeps the flag', JSON.stringify(seen[0]));

if (failures > 0) { console.error(`\n${failures} check(s) FAILED`); process.exit(1); }
console.log('\ntransaction_update_transfer_counterpart: all checks passed');
