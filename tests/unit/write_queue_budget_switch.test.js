// #909: a queued write is pinned to the budget it was issued against.
//
// THE BUG. queueWriteOperation captured the session id and request store at enqueue, but the
// budget was resolved later, inside the drain, from the session's selection AS IT IS THEN. A client
// that sent a write and then budgets_switch before the write's reply arrived got the write applied
// to the budget it switched to. The fix records the RESOLVED budget at enqueue and refuses the
// write at dispatch (ConflictRefusal) when the resolved budget differs.
//
// The real precondition runs (`_setSkipApiInitForTests` stays OFF) because the two sibling cases
// depend on `ensureLoadedBudgetMatchesSession` loading the budget.
//
// Run: node tests/unit/write_queue_budget_switch.test.js

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'unit909-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, {
  ACTUAL_SERVER_URL: 'http://127.0.0.1:5999', ACTUAL_PASSWORD: 'dummy',
  ACTUAL_BUDGET_SYNC_ID: 'budget-D', BUDGET_DEFAULT_NAME: 'Default',
  BUDGET_1_NAME: 'alpha', BUDGET_1_SYNC_ID: 'budget-A',
  BUDGET_2_NAME: 'beta', BUDGET_2_SYNC_ID: 'budget-B',
  MCP_BRIDGE_DATA_DIR: dir, MAX_CONCURRENT_SESSIONS: '100',
  AUTH_PROVIDER: 'oidc', AUTH_BUDGET_ACL_SOURCE: 'actual', AUTH_BUDGET_DISCOVERY: 'true',
});

let passed = 0, failed = 0;
const log = (s) => process.stderr.write(s + '\n');
const describe = (l) => log(`\n[#909] ${l}`);
const check = (c, m) => { if (c) { log(`  PASS: ${m}`); passed++; } else { log(`  FAIL: ${m}`); failed++; } };

const FIXED =
  'The active budget changed after this write was issued and before it ran, so it was not applied. ' +
  'Check which budget is active and re-issue the write if it is still wanted.';
const ENDED = 'The session ended before this write ran, so it was not applied. Start a new session and retry.';
const ACC = 'aaaaaaaa-0000-4000-8000-00000000000a';

const apiMod = await import('@actual-app/api');
const api = apiMod.default || apiMod;

let loaded = null;
let writes = [];
let downloads = [];
let shutdowns = 0;
let syncs = 0;
let gate = null; // { budget, started, release } holds downloadBudget(budget)
api.init = async () => {};
api.shutdown = async () => { shutdowns++; };
api.sync = async () => { syncs++; };
api.downloadBudget = async (id) => {
  downloads.push(id);
  if (gate && gate.budget === id) {
    gate.started();
    await gate.released;
    if (gate.fail) throw new Error('download failed');
  }
  loaded = id;
};
api.getBudgetMonths = async () => { if (!loaded) throw { type: 'APIError', message: 'No budget file is open' }; return ['2026-01']; };
api.getAccounts = async () => [{ id: ACC, name: 'x' }];
let imports = 0;
api.importBudget = async () => { imports++; return { id: 'imported-id' }; };
api.addTransactions = async () => { writes.push(loaded); return 'ok'; };

const adapter = (await import('../../dist/src/lib/actual-adapter.js')).default;
const adapterMod = await import('../../dist/src/lib/actual-adapter.js');
const { connectionPool } = await import('../../dist/src/lib/ActualConnectionPool.js');
const { requestContext } = await import('../../dist/src/lib/requestContext.js');
const { isPreflightRefusal } = await import('../../dist/src/lib/errors.js');
const { setPreferredBudgetSyncId } = await import('../../dist/src/lib/budget-preference-store.js');

const tx = () => [{ account: ACC, date: '2026-01-01', amount: -100 }];
const store = (sessionId, extra = {}) => ({ sessionId, principal: `p-${sessionId}`, allowedBudgets: ['*'], ...extra });
const inCtx = (st, fn) => requestContext.run(st, fn);
const write = (st) => inCtx(st, () => adapter.addTransactions(tx()));
const settle = (p) => p.then((v) => ({ ok: true, v }), (e) => ({ ok: false, e }));
const refused = (r) => !r.ok && r.e && r.e.message === FIXED && isPreflightRefusal(r.e);
const reset = () => { writes = []; downloads = []; shutdowns = 0; syncs = 0; gate = null; };
const withDeadline = (p, ms, what) => Promise.race([
  p, new Promise((_, rej) => setTimeout(() => rej(new Error(`deadline: ${what}`)), ms).unref()),
]);
const bareBudget = (syncId, name) => ({ syncId, name, serverUrl: process.env.ACTUAL_SERVER_URL, password: 'dummy' });
const poolEntry = (sid, syncId) => connectionPool.getConnection(sid, {
  serverUrl: process.env.ACTUAL_SERVER_URL, password: 'dummy', syncId,
});

describe('(1) switch between enqueue and dispatch is refused, nothing written');
{
  reset();
  const s1 = store('s1');
  await inCtx(s1, () => adapter.switchBudget('alpha'));
  reset();
  const w = settle(write(s1));
  const sw = settle(inCtx(s1, () => adapter.switchBudget('beta')));
  const [wr, swr] = await Promise.all([w, sw]);
  check(swr.ok, 'the switch itself resolved');
  check(refused(wr), `the write is refused with the fixed text and is a typed refusal (got ${wr.ok ? 'resolved' : wr.e && wr.e.message})`);
  check(writes.length === 0, `the stub recorded no addTransactions (got ${JSON.stringify(writes)})`);
  check(connectionPool.hasConnection('s1'), 'the session pool connection is kept (case 4, first half)');
  check(shutdowns === 0, `the stub shutdown count did not rise (got ${shutdowns})`);
}

describe('(2) no switch: the write runs on the budget it was issued against');
{
  const s2 = store('s2');
  await inCtx(s2, () => adapter.switchBudget('alpha'));
  reset();
  const r = await settle(write(s2));
  check(r.ok, `the write resolves (got ${r.ok ? 'ok' : r.e && r.e.message})`);
  check(JSON.stringify(writes) === JSON.stringify(['budget-A']), `it landed on budget-A (got ${JSON.stringify(writes)})`);
}

describe('(3) another session is unaffected, and the batch continues past the refusal');
{
  const a = store('s3a'), b = store('s3b');
  await inCtx(a, () => adapter.switchBudget('alpha'));
  await inCtx(b, () => adapter.switchBudget('alpha'));
  reset();
  const wa = settle(write(a));
  const wb = settle(write(b));
  const sw = settle(inCtx(a, () => adapter.switchBudget('beta')));
  const [ra, rb] = await Promise.all([wa, wb, sw]);
  check(refused(ra), 's3a write is refused with the fixed text');
  check(rb.ok, `s3b write resolves (got ${rb.ok ? 'ok' : rb.e && rb.e.message})`);
  check(JSON.stringify(writes) === JSON.stringify(['budget-A']), `only s3b wrote, on budget-A (got ${JSON.stringify(writes)})`);
  check(shutdowns === 0, `the stub shutdown count did not rise (got ${shutdowns})`);
  check(connectionPool.hasConnection('s3a'), 'the refused session keeps its pool connection');
}

describe('(5) a #189 preference restore is not a switch');
{
  const s5 = store('s5', { principal: 'p5' });
  setPreferredBudgetSyncId('p5', 'budget-A');
  reset();
  const r = await settle(write(s5));
  check(r.ok, `the write resolves (got ${r.ok ? 'ok' : r.e && r.e.message})`);
  check(JSON.stringify(writes) === JSON.stringify(['budget-A']), `it landed on the restored budget-A (got ${JSON.stringify(writes)})`);
}

// Discovery fixtures: the principal sees both files; s1 has no selection and prefers alpha.
const files = [
  { syncId: 'budget-A', name: 'alpha', encrypted: false },
  { syncId: 'budget-B', name: 'beta', encrypted: false },
];
const discStore = (sid, principal) => ({
  sessionId: sid, principal, allowedBudgets: ['budget-A', 'budget-B'], discoveredBudgets: files,
});

describe('(6) the switch commits while the drain loads the budget');
{
  // Singleton on budget-B, s1 prefers alpha, so the drain must load budget-A.
  await inCtx(store('warmB'), () => adapter.switchBudget('beta'));
  await inCtx(store('warmB'), () => adapter.addTransactions(tx()));
  await new Promise((r) => setTimeout(r, 250));
  setPreferredBudgetSyncId('pD6', 'budget-A');
  const s1 = discStore('s6a', 'pD6');
  const s2 = discStore('s6b', 'pD6');
  await poolEntry('s6b', 'budget-B');
  reset();
  let started; const startedP = new Promise((r) => { started = r; });
  let release; const released = new Promise((r) => { release = r; });
  gate = { budget: 'budget-A', started, released };
  // The batch's own init loads for the LAST enqueuer's context (the ambient one). A trailing write
  // that already matches the loaded budget-B keeps that init load-free, so s1's load is the
  // per-operation one inside the drain, which is the window this case needs.
  const tail = store('s6c');
  await inCtx(tail, () => adapter.switchBudget('beta'));
  reset();
  gate = { budget: 'budget-A', started, released };
  const w = settle(write(s1));
  const wTail = settle(write(tail));
  await withDeadline(startedP, 5000, 'drain reached the held load of budget-A');
  const swr = await settle(inCtx(s2, () => adapter.switchBudget('beta')));
  release();
  const wr = await withDeadline(w, 5000, 'write settled');
  await withDeadline(wTail, 5000, 'tail write settled');
  check(swr.ok, 'the lock-free no-op switch resolved');
  check(refused(wr), `the write is refused with the fixed text (got ${wr.ok ? 'resolved' : wr.e && wr.e.message})`);
  check(JSON.stringify(writes) === JSON.stringify(['budget-B']), `only the tail write ran, on budget-B; s1's write recorded nothing (got ${JSON.stringify(writes)})`);
}

describe('(7) a sibling lock-free switch before the drain is refused without a load');
{
  setPreferredBudgetSyncId('pD7', 'budget-A');
  const s1 = discStore('s7a', 'pD7');
  const s2 = discStore('s7b', 'pD7');
  // Opening s7b's pool entry loads budget-B, so load budget-A AFTER it: the singleton must sit on A
  // for the drain, otherwise s1's re-selected budget-B would already be loaded and "no load" is vacuous.
  // s7a holds a pool entry too: a pool-less batch runs its init-time load (for the ambient context)
  // before any per-entry check, which would make "refused without a load" untestable.
  await poolEntry('s7a', 'budget-A');
  await poolEntry('s7b', 'budget-B');
  await inCtx(store('warmA'), () => adapter.switchBudget('alpha'));
  await inCtx(store('warmA'), () => adapter.addTransactions(tx()));
  await new Promise((r) => setTimeout(r, 250));
  reset();
  const w = settle(write(s1));
  const swr = await settle(inCtx(s2, () => adapter.switchBudget('beta')));
  const wr = await w;
  check(swr.ok, 'the sibling switch resolved');
  check(refused(wr), `the write is refused with the fixed text (got ${wr.ok ? 'resolved' : wr.e && wr.e.message})`);
  check(downloads.length === 0, `no downloadBudget during the drain (got ${JSON.stringify(downloads)})`);
  check(writes.length === 0, 'no addTransactions');
}

describe('(8) a resolver throw at dispatch fails only its own write');
{
  await inCtx(store('warmA2'), () => adapter.switchBudget('alpha'));
  await inCtx(store('warmA2'), () => adapter.addTransactions(tx()));
  await new Promise((r) => setTimeout(r, 250));
  const Y = 'secret-sync-Y';
  const s1 = discStore('s8a', 'pD8');
  adapterMod.pinSessionBudget('s8a', bareBudget('budget-A', 'alpha'));
  const other = store('s8b', { principal: 'other8' });
  await inCtx(other, () => adapter.switchBudget('alpha'));
  // Baseline: the sync count of a drain of the same shape (a pool-less first entry, so the legacy
  // branch) in which nothing is refused. The legacy branch syncs at the batch's end and once more
  // instead of the shutdown, so "ran as usual" is measured against this, not against a literal.
  adapterMod.pinSessionBudget('s8c', bareBudget('budget-A', 'alpha'));
  reset();
  await Promise.all([settle(write(discStore('s8c', 'pD8c'))), settle(write(other))]);
  const baselineSyncs = syncs;
  reset();
  const w1 = settle(write(s1));
  const w2 = settle(write(other));
  // The selection moves to a file the enqueue-time store does not list: the resolver throws.
  adapterMod.pinSessionBudget('s8a', bareBudget(Y, 'whatever'));
  const [r1, r2] = await Promise.all([w1, w2]);
  check(refused(r1), `s8a is refused with the fixed text (got ${r1.ok ? 'resolved' : r1.e && r1.e.message})`);
  check(r2.ok, `the other principal's write resolves (got ${r2.ok ? 'ok' : r2.e && r2.e.message})`);
  check(baselineSyncs > 0 && syncs === baselineSyncs, `the batch sync ran as for a batch without the refused write (got ${syncs}, baseline ${baselineSyncs})`);
  check(!r1.ok && !r1.e.message.includes(Y) && !r1.e.message.includes('budget-'), 'the rejection names no Sync ID');
}

describe('(9) a non-discovery sibling switch: restricted and unrestricted callers alike');
for (const [label, allowed] of [['restricted', ['budget-A', 'budget-B']], ['unrestricted', ['*']]]) {
  const sid = `s9a-${label}`, sib = `s9b-${label}`, principal = `p9-${label}`;
  const s1 = { sessionId: sid, principal, allowedBudgets: allowed };
  const s2 = { sessionId: sib, principal, allowedBudgets: allowed };
  await inCtx(s1, () => adapter.switchBudget('alpha'));
  reset();
  const w = settle(write(s1));
  await inCtx(s2, () => adapter.switchBudget('beta'));
  const r = await w;
  check(r.ok, `${label}: the write resolves (got ${r.ok ? 'ok' : r.e && r.e.message})`);
  check(JSON.stringify(writes) === JSON.stringify(['budget-A']), `${label}: it landed on budget-A (got ${JSON.stringify(writes)})`);
}

describe('(10) explicit switch from a session on the default budget (resolves to budget-D, a concrete budget)');
{
  const s10 = store('s10');
  reset();
  const w = settle(write(s10));
  const sw = settle(inCtx(s10, () => adapter.switchBudget('beta')));
  const [wr] = await Promise.all([w, sw]);
  check(refused(wr), `the write is refused with the fixed text (got ${wr.ok ? 'resolved' : wr.e && wr.e.message})`);
  check(writes.length === 0, 'the stub recorded no write');
}

describe('(13) a write issued AFTER a switch whose load is still in flight lands on the new budget (fast path)');
{
  const s13 = store('s13');
  await poolEntry('s13', 'budget-A');
  await inCtx(s13, () => adapter.switchBudget('alpha'));
  reset();
  let started; const startedP = new Promise((r) => { started = r; });
  let release; const released = new Promise((r) => { release = r; });
  gate = { budget: 'budget-B', started, released };
  const sw = settle(inCtx(s13, () => adapter.switchBudget('beta')));
  await withDeadline(startedP, 5000, 'the switch reached its held download');
  const w = settle(write(s13));
  // Hold the download past the 100 ms drain debounce, so the drain would reach this write while
  // the switch is still in flight if the write did not wait for it.
  setTimeout(release, 400);
  const [swr, wr] = await withDeadline(Promise.all([sw, w]), 5000, 'switch and write settled');
  check(swr.ok, 'the switch resolved');
  check(wr.ok, `the write resolves (got ${wr.ok ? 'ok' : wr.e && wr.e.message})`);
  check(JSON.stringify(writes) === JSON.stringify(['budget-B']), `it landed on budget-B, the budget the client chose (got ${JSON.stringify(writes)})`);
}

describe('(13b) the same on the slow path (no pool entry yet, so the switch releases and re-opens)');
{
  const s13b = store('s13b');
  await inCtx(s13b, () => adapter.switchBudget('alpha'));
  await connectionPool.shutdownConnection('s13b');
  reset();
  const sw = settle(inCtx(s13b, () => adapter.switchBudget('beta')));
  const w = settle(write(s13b));
  const [swr, wr] = await withDeadline(Promise.all([sw, w]), 5000, 'switch and write settled');
  check(swr.ok, `the switch resolved (got ${swr.ok ? 'ok' : swr.e && swr.e.message})`);
  check(wr.ok, `the write resolves (got ${wr.ok ? 'ok' : wr.e && wr.e.message})`);
  check(JSON.stringify(writes) === JSON.stringify(['budget-B']), `it landed on budget-B (got ${JSON.stringify(writes)})`);
}

describe('(14) the switch fails after the write was issued: the write is refused, never run on the target');
{
  const s14 = store('s14');
  await poolEntry('s14', 'budget-A');
  await inCtx(s14, () => adapter.switchBudget('alpha'));
  reset();
  let started; const startedP = new Promise((r) => { started = r; });
  let release; const released = new Promise((r) => { release = r; });
  gate = { budget: 'budget-B', started, released, fail: true };
  const sw = settle(inCtx(s14, () => adapter.switchBudget('beta')));
  await withDeadline(startedP, 5000, 'the switch reached its held download');
  const w = settle(write(s14));
  release();
  const [swr, wr] = await withDeadline(Promise.all([sw, w]), 5000, 'switch and write settled');
  check(!swr.ok, 'the switch failed');
  check(refused(wr), `the write is refused with the fixed text (got ${wr.ok ? 'resolved' : wr.e && wr.e.message})`);
  check(writes.length === 0, `nothing was written (got ${JSON.stringify(writes)})`);
  // The failed target must not stick: a later write on the same session runs on the old budget.
  reset();
  const later = await settle(write(s14));
  check(later.ok && JSON.stringify(writes) === JSON.stringify(['budget-A']), `a later write runs on budget-A (got ${JSON.stringify(writes)})`);
}

describe('(15) importBudget does not depend on the active budget: a pipelined switch does not refuse it');
{
  const s15 = store('s15');
  await inCtx(s15, () => adapter.switchBudget('alpha'));
  reset();
  imports = 0;
  const imp = settle(inCtx(s15, () => adapter.importBudget(new Uint8Array([1]))));
  const sw = settle(inCtx(s15, () => adapter.switchBudget('beta')));
  const [ir, swr] = await withDeadline(Promise.all([imp, sw]), 5000, 'import and switch settled');
  check(swr.ok, 'the switch resolved');
  check(ir.ok, `the import resolves (got ${ir.ok ? 'ok' : ir.e && ir.e.message})`);
  check(imports === 1, `upstream importBudget ran once (got ${imports})`);
}

describe('(10b) a stdio-shaped session with no pool entry');
{
  const st = { sessionId: 'stdio-1', transport: 'stdio', allowedBudgets: ['*'], principal: 'pstdio' };
  await inCtx(st, () => adapter.switchBudget('alpha'));
  check(!connectionPool.hasConnection('stdio-1'), 'precondition: no pool entry for the stdio session');
  reset();
  const w = settle(write(st));
  const sw = settle(inCtx(st, () => adapter.switchBudget('beta')));
  const [wr] = await Promise.all([w, sw]);
  check(refused(wr), `the write is refused with the fixed text (got ${wr.ok ? 'resolved' : wr.e && wr.e.message})`);
  check(writes.length === 0, 'the stub recorded no write');
}

describe('(11) a session that ended still reports session-ended');
{
  const ended = new Set();
  adapterMod.setSessionLivenessCheck((id) => !ended.has(id));
  const s11 = store('s11');
  await inCtx(s11, () => adapter.switchBudget('alpha'));
  reset();
  const w = settle(write(s11));
  ended.add('s11');
  adapterMod.clearSessionBudgetState('s11');
  // Teardown released the selection, so the store now resolves elsewhere (here the principal's
  // preference moved): a budget check placed before the liveness check would refuse with the
  // budget text and this case would go red.
  setPreferredBudgetSyncId('p-s11', 'budget-B');
  const r = await w;
  check(!r.ok && r.e.message === ENDED, `the message is SESSION_ENDED_BEFORE_WRITE (got ${r.ok ? 'resolved' : r.e && r.e.message})`);
  check(!r.ok && !isPreflightRefusal(r.e), 'it is not a typed refusal');
  adapterMod.setSessionLivenessCheck(() => true);
}

describe('(12) no session id: no selection check runs');
{
  reset();
  const r = await settle(requestContext.run({ allowedBudgets: ['*'] }, () => adapter.addTransactions(tx())));
  check(r.ok, `the write resolves (got ${r.ok ? 'ok' : r.e && r.e.message})`);
  check(writes.length === 1, `the stub recorded the write (got ${JSON.stringify(writes)})`);
}

log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
