// tests/unit/dashboard_pages.test.js
// #707: the four dashboard page writers. Drives the REAL adapter (createDashboardPage,
// renameDashboardPage, deleteDashboardPage, resetDashboardPage) with RAW api stubs installed
// before the adapter import and the session disarmed, so the unknown-page refusal and the
// last-page refusal are the adapter's own work, and the four legacy tools on top of it.
//
// Run via: npm run test:unit-js
// Or: node tests/unit/dashboard_pages.test.js

process.env.ACTUAL_SERVER_URL     = process.env.ACTUAL_SERVER_URL     ?? 'http://localhost:5006';
process.env.ACTUAL_BUDGET_SYNC_ID = process.env.ACTUAL_BUDGET_SYNC_ID ?? '00000000-0000-0000-0000-000000000000';
process.env.ACTUAL_PASSWORD       = process.env.ACTUAL_PASSWORD       ?? 'stub-password-for-unit-test';

let failures = 0;
const pass = (label) => console.log(`  ok: ${label}`);
const fail = (label, d = '') => { console.error(`  FAIL: ${label}${d ? ' (' + d + ')' : ''}`); failures++; };
const check = (cond, label, d = '') => cond ? pass(label) : fail(label, d);

const P_ONE = '60000000-0000-4000-8000-000000000001';
const P_TWO = '60000000-0000-4000-8000-000000000002';
const UNKNOWN = '60000000-0000-4000-8000-0000000000ff';
const NEW_ID = '60000000-0000-4000-8000-0000000000aa';

let pages = [];
let calls = [];
let failCreateOnce = false;
const apiMod = await import('@actual-app/api');
const apiDefault = (apiMod.default || apiMod);
apiDefault.sync = async () => {};
apiDefault.getDashboardPages = async () => pages.map((p) => ({ ...p }));
apiDefault.createDashboardPage = async (name) => {
  calls.push(['create', name]);
  if (failCreateOnce) { failCreateOnce = false; throw new Error('network down'); }
  return NEW_ID;
};
apiDefault.renameDashboardPage = async (id, name) => { calls.push(['rename', id, name]); };
apiDefault.deleteDashboardPage = async (id) => { calls.push(['delete', id]); };
apiDefault.resetDashboard = async (id) => { calls.push(['reset', id]); };

const adapterMod = await import('../../dist/src/lib/actual-adapter.js');
adapterMod._setSkipApiInitForTests(true);
const adapter = adapterMod.default;
const { NotFoundRefusal, ConflictRefusal, isPreflightRefusal } = await import('../../dist/src/lib/errors.js');
const tools = {};
for (const n of ['create', 'rename', 'delete', 'reset']) tools[n] = (await import(`../../dist/src/tools/dashboard_pages_${n}.js`)).default;

const setup = (list) => { pages = list.map((id, i) => ({ id, name: `Page ${i}`, sort_order: i, tombstone: false })); calls = []; };
const attempt = async (fn) => { try { return { value: await fn(), err: null }; } catch (err) { return { value: null, err }; } };

console.log('\n[#707] create');
{
  setup([P_ONE]);
  const id = await adapter.createDashboardPage('Yearly');
  check(id === NEW_ID, 'returns the id the api returned', String(id));
  check(calls.length === 1 && calls[0][0] === 'create' && calls[0][1] === 'Yearly', 'the raw create got the name', JSON.stringify(calls));
  const res = await tools.create.call({ name: 'Yearly' });
  check(res?.result?.id === NEW_ID && res.result.success === true, 'tool: { result: { id, success } }', JSON.stringify(res));
  setup([P_ONE]);
  failCreateOnce = true;
  const r = await attempt(() => adapter.createDashboardPage('Once'));
  check(r.err && calls.length === 1, 'a failed create is NOT retried (one raw call)', String(calls.length));
}

console.log('\n[#707] rename');
{
  setup([P_ONE, P_TWO]);
  await adapter.renameDashboardPage(P_TWO, 'New name');
  check(calls.length === 1 && calls[0].join('|') === ['rename', P_TWO, 'New name'].join('|'), 'the raw rename got the id and name', JSON.stringify(calls));
  const res = await tools.rename.call({ page_id: P_TWO, name: 'Again' });
  check(res?.result?.success === true, 'tool: { result: { success } }');
}

console.log('\n[#707] delete');
{
  setup([P_ONE, P_TWO]);
  await adapter.deleteDashboardPage(P_TWO);
  check(calls.length === 1 && calls[0].join('|') === ['delete', P_TWO].join('|'), 'the raw delete got the id', JSON.stringify(calls));
  const res = await tools.delete.call({ page_id: P_ONE });
  check(res?.result?.success === true, 'tool: { result: { success } }');
}

console.log('\n[#707] reset');
{
  setup([P_ONE]);
  await adapter.resetDashboardPage(P_ONE);
  check(calls.length === 1 && calls[0].join('|') === ['reset', P_ONE].join('|'), 'the raw reset got the id (a single page may be reset)', JSON.stringify(calls));
  const res = await tools.reset.call({ page_id: P_ONE });
  check(res?.result?.success === true, 'tool: { result: { success } }');
}

console.log('\n[#707] NEGATIVE: an unknown page is refused before any write');
for (const [op, run] of [
  ['rename', () => adapter.renameDashboardPage(UNKNOWN, 'Ghost')],
  ['delete', () => adapter.deleteDashboardPage(UNKNOWN)],
  ['reset', () => adapter.resetDashboardPage(UNKNOWN)],
]) {
  setup([P_ONE, P_TWO]);
  const r = await attempt(run);
  check(r.err instanceof NotFoundRefusal && isPreflightRefusal(r.err), `${op}: typed NotFoundRefusal`, String(r.err));
  check(r.err?.message.includes(`Dashboard page "${UNKNOWN}" not found`), `${op}: the message names the page`, r.err?.message);
  check(calls.length === 0, `${op}: the raw write is never made`, JSON.stringify(calls));
}

console.log('\n[#707] NEGATIVE: the only page cannot be deleted');
{
  setup([P_ONE]);
  const r = await attempt(() => adapter.deleteDashboardPage(P_ONE));
  check(r.err instanceof ConflictRefusal && isPreflightRefusal(r.err), 'typed ConflictRefusal', String(r.err));
  check(r.err?.message.includes('is the only page and cannot be deleted'), 'the message says why', r.err?.message);
  check(r.err?.message.includes('actual_dashboard_pages_reset'), 'the message names the way out', r.err?.message);
  check(calls.length === 0, 'the raw delete is never made', JSON.stringify(calls));
}

console.log('\n[#707] NEGATIVE: schemas');
{
  check(!tools.create.inputSchema.safeParse({}).success, 'create: name is required');
  check(!tools.create.inputSchema.safeParse({ name: '' }).success, 'create: an empty name is refused');
  check(!tools.create.inputSchema.safeParse({ name: 'x'.repeat(256) }).success, 'create: a 256 character name is refused');
  check(tools.create.inputSchema.safeParse({ name: 'x'.repeat(255) }).success, 'create: 255 characters are accepted');
  check(!tools.rename.inputSchema.safeParse({ page_id: P_ONE }).success, 'rename: name is required');
  check(!tools.rename.inputSchema.safeParse({ page_id: 'nope', name: 'a' }).success, 'rename: a malformed page_id is refused');
  check(!tools.delete.inputSchema.safeParse({}).success, 'delete: page_id is required');
  check(!tools.reset.inputSchema.safeParse({ page_id: 'nope' }).success, 'reset: a malformed page_id is refused');
}

if (failures > 0) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nAll dashboard page tests passed');
