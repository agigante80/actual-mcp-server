// #909: the 'unresolved' enqueue path. With no default budget configured, a session that has not
// selected one resolves to NoDefaultBudgetRefusal at enqueue, so the write is recorded as
// 'unresolved'. A pipelined switch then gives it a concrete target, which must refuse the write.
// A separate process from write_queue_budget_switch.test.js because config loads at import.
//
// Run: node tests/unit/write_queue_budget_switch_no_default.test.js

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'unit909nd-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, {
  ACTUAL_SERVER_URL: 'http://127.0.0.1:5999', ACTUAL_PASSWORD: 'dummy',
  BUDGET_1_NAME: 'alpha', BUDGET_1_SYNC_ID: 'budget-A',
  MCP_BRIDGE_DATA_DIR: dir, MAX_CONCURRENT_SESSIONS: '100',
  // Discovery mode is the one config that starts without ACTUAL_BUDGET_SYNC_ID.
  AUTH_PROVIDER: 'oidc', AUTH_BUDGET_ACL_SOURCE: 'actual', AUTH_BUDGET_DISCOVERY: 'true',
  OIDC_ISSUER: 'https://idp.test', OIDC_JWKS_URI: 'https://idp.test/jwks', OIDC_RESOURCE: 'https://mcp.test/http',
});
delete process.env.ACTUAL_BUDGET_SYNC_ID;

let passed = 0, failed = 0;
const log = (s) => process.stderr.write(s + '\n');
const check = (c, m) => { if (c) { log(`  PASS: ${m}`); passed++; } else { log(`  FAIL: ${m}`); failed++; } };
const FIXED =
  'The active budget changed after this write was issued and before it ran, so it was not applied. ' +
  'Check which budget is active and re-issue the write if it is still wanted.';
const ACC = 'aaaaaaaa-0000-4000-8000-00000000000a';

const apiMod = await import('@actual-app/api');
const api = apiMod.default || apiMod;
let loaded = null;
let writes = [];
api.init = async () => {};
api.shutdown = async () => {};
api.sync = async () => {};
api.downloadBudget = async (id) => { loaded = id; };
api.getBudgetMonths = async () => { if (!loaded) throw { type: 'APIError', message: 'No budget file is open' }; return ['2026-01']; };
api.getAccounts = async () => [{ id: ACC, name: 'x' }];
api.addTransactions = async () => { writes.push(loaded); return 'ok'; };

const adapter = (await import('../../dist/src/lib/actual-adapter.js')).default;
const { requestContext } = await import('../../dist/src/lib/requestContext.js');
const { isPreflightRefusal } = await import('../../dist/src/lib/errors.js');

const st = { sessionId: 'nd1', principal: 'pnd', allowedBudgets: ['*'] };
const inCtx = (fn) => requestContext.run(st, fn);
const settle = (p) => p.then((v) => ({ ok: true, v }), (e) => ({ ok: false, e }));

log('\n[#909] (16) enqueue with no resolvable budget, then a pipelined switch: the write is refused');
{
  const w = settle(inCtx(() => adapter.addTransactions([{ account: ACC, date: '2026-01-01', amount: -100 }])));
  const sw = settle(inCtx(() => adapter.switchBudget('alpha')));
  const [wr, swr] = await Promise.all([w, sw]);
  check(swr.ok, `the switch resolved (got ${swr.ok ? 'ok' : swr.e && swr.e.message})`);
  check(!wr.ok && wr.e.message === FIXED && isPreflightRefusal(wr.e), `the write is refused with the fixed text (got ${wr.ok ? 'resolved' : wr.e && wr.e.message})`);
  check(writes.length === 0, `nothing was written (got ${JSON.stringify(writes)})`);
}

log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
