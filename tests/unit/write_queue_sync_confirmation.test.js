// #908: a queued write is answered AFTER the batch's api.sync(), and a failed sync is reported to
// the caller as a fixed warning on the per-call store instead of being swallowed in the log.
//
// Real adapter, stubbed api (the style of budget_selection_precondition.test.js, deliberately NOT
// the skip-init flag: case 6 needs the real budget re-selection and case 4 the real teardown).
//
// Run: node tests/unit/write_queue_sync_confirmation.test.js

process.env.ACTUAL_SERVER_URL = 'http://test-server';
process.env.ACTUAL_PASSWORD = 'pw';
process.env.ACTUAL_BUDGET_SYNC_ID = 'budget-A';
process.env.MCP_BRIDGE_DATA_DIR = '/tmp/unit908';
process.env.BUDGET_1_NAME = 'alpha'; process.env.BUDGET_1_SYNC_ID = 'budget-A';
process.env.BUDGET_2_NAME = 'beta';  process.env.BUDGET_2_SYNC_ID = 'budget-B';

let passed = 0, failed = 0;
const log = (s) => process.stderr.write(s + '\n');
const describe = (l) => log(`\n[#908] ${l}`);
const check = (c, m) => { if (c) { log(`  PASS: ${m}`); passed++; } else { log(`  FAIL: ${m}`); failed++; } };

const WARNING =
  'The change was applied, but the Actual server did not confirm it (sync failed). ' +
  'Read it back before repeating this write; repeating it may apply it twice.';

const unhandled = [];
process.on('unhandledRejection', (e) => unhandled.push(e));

const apiMod = await import('@actual-app/api');
const api = apiMod.default || apiMod;

let loaded = null;
const events = [];
let syncImpl = async () => {};
api.init = async () => {};
api.shutdown = async () => {};
api.sync = async () => { events.push('sync-start'); try { await syncImpl(); } finally { events.push('sync-end'); } };
api.downloadBudget = async (id) => { loaded = id; };
api.getBudgetMonths = async () => { if (!loaded) throw { type: 'APIError', message: 'No budget file is open' }; return ['2026-01']; };

const adapterMod = await import('../../dist/src/lib/actual-adapter.js');
const adapter = adapterMod.default;
const { connectionPool } = await import('../../dist/src/lib/ActualConnectionPool.js');
const { requestContext } = await import('../../dist/src/lib/requestContext.js');
const apiState = await import('../../dist/src/lib/apiState.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Queue a write inside its own per-call store, as executeToolCall does. Tracks how the promise ended.
function queue(store, op, extraCtx = {}) {
  const rec = { state: 'pending', value: undefined, error: undefined, at: null };
  rec.promise = requestContext.run({ ...extraCtx, ...store }, () => adapter.withWriteSession(op)).then(
    (v) => { rec.state = 'resolved'; rec.value = v; events.push('reply'); },
    (e) => { rec.state = 'rejected'; rec.error = e; events.push('reply'); },
  );
  return rec;
}
const store = () => ({ writeWarnings: [] });
const reset = () => { events.length = 0; syncImpl = async () => {}; };

// ---------------------------------------------------------------------------
describe('(1) sync succeeds: the reply comes after sync settled, with no warning');
{
  reset();
  syncImpl = async () => { await sleep(60); };
  const s = store();
  const w = queue(s, async () => ({ id: 'x' }));
  await w.promise;
  check(w.state === 'resolved' && w.value.id === 'x', 'resolved with the operation result');
  check(events.join(',') === 'sync-start,sync-end,reply', `reply recorded after sync-end (got ${events.join(',')})`);
  check(s.writeWarnings.length === 0, 'no warning');
}

// ---------------------------------------------------------------------------
describe('(2) sync fails: both writes resolve and each store carries the fixed warning');
{
  reset();
  syncImpl = async () => { throw new Error('network failure'); };
  const s1 = store(), s2 = store();
  const w1 = queue(s1, async () => ({ id: 1 }));
  const w2 = queue(s2, async () => ({ id: 2 }));
  await Promise.all([w1.promise, w2.promise]);
  check(w1.state === 'resolved' && w1.value.id === 1 && w2.state === 'resolved' && w2.value.id === 2, 'both resolved with their results');
  check(JSON.stringify(s1.writeWarnings) === JSON.stringify([WARNING]), 'store 1 has exactly the fixed warning');
  check(JSON.stringify(s2.writeWarnings) === JSON.stringify([WARNING]), 'store 2 has exactly the fixed warning');
  check(!JSON.stringify(s1.writeWarnings).includes('network failure'), 'no upstream error text in the warning');
}

// ---------------------------------------------------------------------------
describe('(3) operation fails and sync fails: the failure keeps its own error, no warning');
{
  reset();
  syncImpl = async () => { throw new Error('network failure'); };
  const s1 = store(), s2 = store();
  const w1 = queue(s1, async () => { throw new Error('boom'); });
  const w2 = queue(s2, async () => 'ok');
  await Promise.all([w1.promise, w2.promise]);
  check(w1.state === 'rejected' && w1.error.message === 'boom', 'first rejects with boom');
  check(s1.writeWarnings.length === 0, 'first has no warning');
  check(w2.state === 'resolved' && JSON.stringify(s2.writeWarnings) === JSON.stringify([WARNING]), 'second resolves and carries the warning');
}

// ---------------------------------------------------------------------------
describe('(4) legacy teardown throws after a successful sync: replies were released first, nothing rejects');
{
  reset();
  const origShutdown = api.shutdown;
  let w1, w2, resolvedWhileTeardownPending = null;
  api.shutdown = async () => {
    // Teardown is still pending after a macrotask: a reply held until teardown ended would not
    // have been delivered yet.
    await sleep(20);
    resolvedWhileTeardownPending = w1.state === 'resolved' && w2.state === 'resolved';
    throw new Error('teardown failed');
  };
  const s1 = store(), s2 = store();
  w1 = queue(s1, async () => 'r1');
  w2 = queue(s2, async () => 'r2');
  await Promise.all([w1.promise, w2.promise]);
  await sleep(50);
  api.shutdown = origShutdown;
  check(w1.state === 'resolved' && w1.value === 'r1' && w2.state === 'resolved' && w2.value === 'r2', 'both resolved, neither rejected');
  check(s1.writeWarnings.length === 0 && s2.writeWarnings.length === 0, 'no warning: the sync succeeded');
  check(resolvedWhileTeardownPending === true, 'both replies were delivered while teardown was still pending');
}

// ---------------------------------------------------------------------------
describe('(5) a write queued outside any request store still resolves when sync fails');
{
  reset();
  syncImpl = async () => { throw new Error('network failure'); };
  const rec = { state: 'pending' };
  await adapter.withWriteSession(async () => 'bare').then((v) => { rec.state = 'resolved'; rec.value = v; }, (e) => { rec.state = 'rejected'; rec.error = e; });
  check(rec.state === 'resolved' && rec.value === 'bare', 'resolved without throwing');
}

// ---------------------------------------------------------------------------
describe('(5b) sync fails AND teardown throws: held writes resolve once with the warning, never reject');
{
  reset();
  syncImpl = async () => { throw new Error('network failure'); };
  const origShutdown = api.shutdown;
  api.shutdown = async () => { throw new Error('teardown failed'); };
  const s1 = store(), s2 = store();
  const w1 = queue(s1, async () => 'a');
  const w2 = queue(s2, async () => 'b');
  await Promise.all([w1.promise, w2.promise]);
  await sleep(50);
  api.shutdown = origShutdown;
  check(w1.state === 'resolved' && w2.state === 'resolved', 'both resolved');
  check(JSON.stringify(s1.writeWarnings) === JSON.stringify([WARNING]) && JSON.stringify(s2.writeWarnings) === JSON.stringify([WARNING]), 'each store has the warning exactly once');
  check(unhandled.length === 0, `no unhandled rejection escaped (got ${unhandled.length})`);
}

// ---------------------------------------------------------------------------
describe('(5c) warnings reach only the calls whose writes were in the failed batch');
{
  reset();
  syncImpl = async () => { throw new Error('network failure'); };
  const a = store(), b = store(), c = store();
  const wa = queue(a, async () => 1), wb = queue(b, async () => 2);
  await Promise.all([wa.promise, wb.promise]);
  syncImpl = async () => {};
  const wc = queue(c, async () => 3);
  await wc.promise;
  check(JSON.stringify(a.writeWarnings) === JSON.stringify([WARNING]) && JSON.stringify(b.writeWarnings) === JSON.stringify([WARNING]), 'A and B carry the warning');
  check(c.writeWarnings.length === 0, 'C, in a later successful drain, carries none');
}

// ---------------------------------------------------------------------------
describe('(5d) two writes of one call: the store holds the warning twice, one per held write');
{
  reset();
  syncImpl = async () => { throw new Error('network failure'); };
  const s = store();
  const w1 = queue(s, async () => 1), w2 = queue(s, async () => 2);
  await Promise.all([w1.promise, w2.promise]);
  check(s.writeWarnings.length === 2 && s.writeWarnings.every((w) => w === WARNING), 'two pushes, deduplicated later by executeToolCall');
}

// ---------------------------------------------------------------------------
describe('(6) mixed-budget drain: a failed outgoing sync flags only the entry held at the switch');
{
  reset();
  // Sessions on different budgets, the singleton left on budget-A.
  await connectionPool.getConnection('sess-A');
  await connectionPool.getConnection('sess-B');
  await requestContext.run({ sessionId: 'sess-B' }, () => adapter.switchBudget('beta'));
  await requestContext.run({ sessionId: 'sess-A' }, () => adapter.withWriteSession(async () => 'prime-A'));
  await sleep(150);
  check(apiState.getLoadedBudgetSyncId() === 'budget-A', `singleton is on budget-A (got ${apiState.getLoadedBudgetSyncId()})`);
  reset();
  // Fails only while budget-A is loaded: that is the outgoing sync at the switch to B.
  syncImpl = async () => { if (loaded === 'budget-A') throw new Error('network failure'); };
  const s1 = store(), s2 = store();
  const w1 = queue(s1, async () => 'w1', { sessionId: 'sess-A' });
  const w2 = queue(s2, async () => 'w2', { sessionId: 'sess-B' });
  await Promise.all([w1.promise, w2.promise]);
  check(w1.state === 'resolved' && w1.value === 'w1' && w2.state === 'resolved' && w2.value === 'w2', 'both resolved with their results');
  check(JSON.stringify(s1.writeWarnings) === JSON.stringify([WARNING]), 'W1 (held at the switch) carries the warning');
  check(s2.writeWarnings.length === 0, 'W2 (written after the switch, trailing sync ok) carries none');
}

// ---------------------------------------------------------------------------
describe('(8) pool branch: replies are released BEFORE the pool teardown, which has no bound');
{
  reset();
  syncImpl = async () => { throw new Error('ECONNRESET'); };   // infrastructure class: pool is dropped
  const orig = connectionPool.shutdownConnectionLocked;
  let unblock;
  let teardownCalled = false;
  connectionPool.shutdownConnectionLocked = () => { teardownCalled = true; return new Promise((r) => { unblock = r; }); };
  const s = store();
  const w = queue(s, async () => 'pooled', { sessionId: 'sess-A' });
  await Promise.race([w.promise, sleep(400)]);
  const answeredWhileTeardownHangs = w.state === 'resolved';
  unblock?.();
  connectionPool.shutdownConnectionLocked = orig;
  await w.promise;
  check(teardownCalled, 'the pool teardown ran (the test reaches the hanging branch)');
  check(answeredWhileTeardownHangs, 'the reply arrived while the teardown was still pending');
  check(JSON.stringify(s.writeWarnings) === JSON.stringify([WARNING]), 'and it carries the warning');
}

// ---------------------------------------------------------------------------
describe('(9) fatal path: a throw inside the loop releases the held write with the warning and rejects the rest');
{
  reset();
  await connectionPool.getConnection('sess-A');
  const origTouch = connectionPool.touch;
  connectionPool.touch = () => { throw new Error('touch exploded'); };
  const s1 = store(), s2 = store();
  const w1 = queue(s1, async () => 'ran', { sessionId: 'sess-A' });
  const w2 = queue(s2, async () => 'never', { sessionId: 'sess-A' });
  await Promise.all([w1.promise, w2.promise]);
  connectionPool.touch = origTouch;
  check(w1.state === 'resolved' && w1.value === 'ran', 'the write that ran is resolved, not rejected');
  check(JSON.stringify(s1.writeWarnings) === JSON.stringify([WARNING]), 'and carries the warning (sync state unknown)');
  check(w2.state === 'rejected' && w2.error.message === 'touch exploded', 'the write that never ran is rejected with the fatal error');
  check(s2.writeWarnings.length === 0, 'and gets no warning');
}

// ---------------------------------------------------------------------------
describe('(10) an operation that re-points the loaded budget (an import) warns the writes held before it');
{
  reset();
  const s1 = store(), s2 = store();
  const w1 = queue(s1, async () => 'first');
  // Stands in for actual_budgets_import: it closes the open file without a sync and opens another.
  const w2 = queue(s2, async () => { apiState.setLoadedBudgetSyncId('budget-imported'); loaded = 'budget-imported'; return 'imported'; });
  await Promise.all([w1.promise, w2.promise]);
  check(w1.state === 'resolved' && w1.value === 'first', 'the earlier write still resolves');
  check(JSON.stringify(s1.writeWarnings) === JSON.stringify([WARNING]), 'and carries the warning: the trailing sync covered only the imported file');
  check(w2.state === 'resolved' && s2.writeWarnings.length === 0, 'the re-pointing operation itself gets no warning');
  apiState.setLoadedBudgetSyncId(null); loaded = null;
}

console.log(`\n[#908] ${passed} passed, ${failed} failed`);
await sleep(0);
process.exit(failed > 0 ? 1 : 0);
