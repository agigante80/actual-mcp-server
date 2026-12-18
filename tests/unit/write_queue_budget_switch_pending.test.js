// #909 review round: three properties of the write queue around a budget switch.
//   (17) the wait for a pending switch is bounded by ACTUAL_OP_TIMEOUT_MS, and a write that gave
//        up there never runs, even when the switch settles later
//   (18) with a finite allow-list and no default or saved selection, a write issued behind a switch
//        is checked against the budget the switch moved to, not the old (unresolvable) selection
//   (19) the final check also refuses when the FILE loaded is not the pinned budget, although the
//        selection matches the pin again
// Own process: needs a short ACTUAL_OP_TIMEOUT_MS and no default budget (config loads at import).
//
// Run: node tests/unit/write_queue_budget_switch_pending.test.js

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'unit909p-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, {
  ACTUAL_SERVER_URL: 'http://127.0.0.1:5999', ACTUAL_PASSWORD: 'dummy',
  BUDGET_1_NAME: 'alpha', BUDGET_1_SYNC_ID: 'budget-A',
  BUDGET_2_NAME: 'beta', BUDGET_2_SYNC_ID: 'budget-B', BUDGET_2_ENCRYPTION_PASSWORD: 'other-key',
  MCP_BRIDGE_DATA_DIR: dir, MAX_CONCURRENT_SESSIONS: '100', ACTUAL_OP_TIMEOUT_MS: '700', ALLOW_INSECURE_UPSTREAM: 'true',
  AUTH_PROVIDER: 'oidc', AUTH_BUDGET_ACL_SOURCE: 'actual', AUTH_BUDGET_DISCOVERY: 'true',
  OIDC_ISSUER: 'https://idp.test', OIDC_JWKS_URI: 'https://idp.test/jwks', OIDC_RESOURCE: 'https://mcp.test/http',
});
delete process.env.ACTUAL_BUDGET_SYNC_ID;

let passed = 0, failed = 0;
const log = (s) => process.stderr.write(s + '\n');
const describe = (l) => log(`\n[#909] ${l}`);
const check = (c, m) => { if (c) { log(`  PASS: ${m}`); passed++; } else { log(`  FAIL: ${m}`); failed++; } };
const FIXED =
  'The active budget changed after this write was issued and before it ran, so it was not applied. ' +
  'Check which budget is active and re-issue the write if it is still wanted.';
const ACC = 'aaaaaaaa-0000-4000-8000-00000000000a';

const apiMod = await import('@actual-app/api');
const api = apiMod.default || apiMod;
let loaded = null;
let writes = [];
let shutdownGate = null; // { started, released }
let dlGate = null;       // { budget, started, released }
api.init = async () => {};
api.shutdown = async () => {
  if (shutdownGate) { shutdownGate.started(); await shutdownGate.released; }
};
api.sync = async () => {};
api.downloadBudget = async (id) => {
  if (dlGate && dlGate.budget === id) { dlGate.started(); await dlGate.released; }
  loaded = id;
};
api.getBudgetMonths = async () => { if (!loaded) throw { type: 'APIError', message: 'No budget file is open' }; return ['2026-01']; };
api.getAccounts = async () => [{ id: ACC, name: 'x' }];
api.addTransactions = async () => { writes.push(loaded); return 'ok'; };

const adapter = (await import('../../dist/src/lib/actual-adapter.js')).default;
const { connectionPool } = await import('../../dist/src/lib/ActualConnectionPool.js');
const { requestContext } = await import('../../dist/src/lib/requestContext.js');
const { isPreflightRefusal } = await import('../../dist/src/lib/errors.js');
const { setPreferredBudgetSyncId } = await import('../../dist/src/lib/budget-preference-store.js');

const files = [
  { syncId: 'budget-A', name: 'alpha', encrypted: false },
  { syncId: 'budget-B', name: 'beta', encrypted: false },
];
const tx = () => [{ account: ACC, date: '2026-01-01', amount: -100 }];
const mk = (sid, principal, allowed = ['budget-A', 'budget-B']) =>
  ({ sessionId: sid, principal, allowedBudgets: allowed, discoveredBudgets: files });
const inCtx = (st, fn) => requestContext.run(st, fn);
const write = (st) => inCtx(st, () => adapter.addTransactions(tx()));
const settle = (p) => p.then((v) => ({ ok: true, v }), (e) => ({ ok: false, e }));
const gate = () => { let started, release; const s = new Promise((r) => { started = r; }); const released = new Promise((r) => { release = r; }); return { started, startedP: s, released, release }; };
setInterval(() => {}, 1000); // the queue's timers are unref'd: keep the loop alive
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withDeadline = (p, ms, what) => Promise.race([
  p, new Promise((_, rej) => setTimeout(() => rej(new Error(`deadline: ${what}`)), ms).unref()),
]);

describe('(17) a write behind a stuck switch is rejected at the bound, and never runs after the switch settles');
{
  const s = mk('s17', 'p17');
  await inCtx(s, () => adapter.switchBudget('alpha'));
  await connectionPool.getConnection('s17', { serverUrl: process.env.ACTUAL_SERVER_URL, password: 'dummy', syncId: 'budget-A' });
  writes = [];
  const g = gate();
  shutdownGate = { started: g.started, released: g.released };
  const sw = settle(inCtx(s, () => adapter.switchBudget('beta')));
  await withDeadline(g.startedP, 5000, 'the switch reached its held shutdown');
  const t0 = Date.now();
  const w = await withDeadline(settle(write(s)), 5000, 'write settled');
  const waited = Date.now() - t0;
  check(!w.ok && /was not dispatched within 700ms/.test(w.e.message) && /never ran/.test(w.e.message),
    `the write is rejected with the did-not-start error (got ${w.ok ? 'resolved' : w.e && w.e.message})`);
  check(waited >= 600 && waited < 2500, `it waited about the bound, not forever (${waited} ms)`);
  g.release();
  shutdownGate = null;
  const swr = await withDeadline(sw, 5000, 'switch settled');
  await sleep(500);
  check(swr.ok, `the switch itself resolved (got ${swr.ok ? 'ok' : swr.e && swr.e.message})`);
  check(writes.length === 0, `the operation never ran after the switch settled (got ${JSON.stringify(writes)})`);
}

describe('(18) finite allow-list, no default or saved selection: the ACL is checked against the switch target');
{
  const s = mk('s18', 'p18', ['budget-A', 'budget-B']);
  // The caller may use alpha and beta (a finite list). Its own selection is empty and nothing resolves a default, so
  // the pre-switch ACL check would throw NoDefaultBudgetRefusal. Pipeline the switch and a write.
  writes = [];
  const sw = settle(inCtx(s, () => adapter.switchBudget('beta')));
  const w = settle(write(s));
  const [swr, wr] = await withDeadline(Promise.all([sw, w]), 5000, 'switch and write settled');
  check(swr.ok, `the switch resolved (got ${swr.ok ? 'ok' : swr.e && swr.e.message})`);
  check(wr.ok, `the write resolves (got ${wr.ok ? 'ok' : wr.e && wr.e.message})`);
  check(JSON.stringify(writes) === JSON.stringify(['budget-B']), `it landed on budget-B (got ${JSON.stringify(writes)})`);
}

describe('(19) the loaded file differs from the pin although the selection matches it again');
{
  // The session follows the shared preference. A sibling principal id is swapped per phase through
  // a getter on the store, so the same session resolves A at enqueue and at the first check, B while
  // the drain's loader picks its budget, and A again at the final check (a sibling restored it with
  // the lock-free switch branch while B was still loading).
  setPreferredBudgetSyncId('p19a', 'budget-A');
  setPreferredBudgetSyncId('p19b', 'budget-B');
  const state = { n: 0, restored: false };
  // Principal reads up to and including the drain's first check: ACL, enqueue, and two in the drain.
  const FIRST_CHECK_ACCESSES = 4;
  const s = { sessionId: 's19', allowedBudgets: ['budget-A', 'budget-B'], discoveredBudgets: files };
  Object.defineProperty(s, 'principal', {
    enumerable: true,
    get() {
      state.n++;
      if (state.restored || state.n <= state.firstCheckEnd) return 'p19a';
      return 'p19b';
    },
  });
  state.firstCheckEnd = FIRST_CHECK_ACCESSES;
  // Singleton on budget-A so the loader must re-select to reach B.
  await inCtx(mk('warm19', 'pw19'), () => adapter.switchBudget('alpha'));
  await inCtx(mk('warm19', 'pw19'), () => adapter.addTransactions(tx()));
  await sleep(250);
  await connectionPool.getConnection('s19', { serverUrl: process.env.ACTUAL_SERVER_URL, password: 'dummy', syncId: 'budget-A' });
  writes = [];
  const g = gate();
  dlGate = { budget: 'budget-B', started: g.started, released: g.released };
  const w = settle(write(s));
  await withDeadline(g.startedP, 5000, `the loader reached the held load of budget-B (accesses so far ${state.n})`);
  state.restored = true;
  g.release();
  dlGate = null;
  const wr = await withDeadline(w, 5000, 'write settled');
  log(`  (principal reads: ${state.n})`);
  check(!wr.ok && wr.e.message === FIXED && isPreflightRefusal(wr.e), `the write is refused with the fixed text (got ${wr.ok ? 'resolved' : wr.e && wr.e.message})`);
  check(writes.length === 0, `nothing was written on budget-B (got ${JSON.stringify(writes)})`);
}

log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
