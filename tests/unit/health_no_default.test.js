import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = await mkdtemp(join(tmpdir(), 'no-default-health-'));
Object.assign(process.env, {
  AUTH_PROVIDER: 'oidc', AUTH_BUDGET_ACL_SOURCE: 'actual', AUTH_BUDGET_DISCOVERY: 'true',
  OIDC_ISSUER: 'https://idp.test', OIDC_JWKS_URI: 'https://idp.test/jwks', OIDC_RESOURCE: 'https://mcp.test/http',
  ACTUAL_SERVER_URL: 'https://actual.test', ACTUAL_PASSWORD: 'fixture', MCP_BRIDGE_DATA_DIR: dir,
});
delete process.env.ACTUAL_BUDGET_SYNC_ID;
const realFetch = globalThis.fetch;
const realNow = Date.now;
let now = realNow(), logins = 0, lists = 0, error = 'invalid-password';
let loginBarrier;
Date.now = () => now;
globalThis.fetch = async (input, options) => {
  const url = String(input);
  if (url === 'https://actual.test/account/login') {
    logins++;
    if (loginBarrier) await loginBarrier.promise;
    return Response.json(error ? { status: 'error', reason: error } : { status: 'ok', data: { token: 'fixture' } });
  }
  if (url === 'https://actual.test/sync/list-user-files') {
    lists++;
    return Response.json({ status: 'ok', data: [] });
  }
  assert.ok(url.startsWith('http://127.0.0.1:'), url);
  return realFetch(input, options);
};
const { default: config } = await import('../../dist/src/config.js');
const { startHttpServer } = await import('../../dist/src/server/httpServer.js');
const { listRemoteBudgetFiles, probeActualLogin } = await import('../../dist/src/lib/remoteBudgetFiles.js');
const server = await startHttpServer({}, 0, '/http', {}, [], 'fixture', '', {}, 'test', '127.0.0.1');
try {
  if (!server.listener.listening) await once(server.listener, 'listening');
  const url = 'http://127.0.0.1:' + server.listener.address().port + '/health';
  async function health() {
    const response = await realFetch(url);
    const body = await response.json();
    assert.equal(body.initializationError, null);
    assert.doesNotMatch(JSON.stringify(body), /untrusted upstream detail|actual\.test|fixture/);
    return [response.status, body.status, body.initialized, body.reason];
  }
  for (const expectedReason of ['invalid-password', 'unknown', undefined]) {
    now += 60_001;
    error = expectedReason === 'unknown' ? 'untrusted upstream detail' : expectedReason;
    const before = logins;
    const expected = error ? [503, 'not-initialized', false, expectedReason] : [200, 'ok', true, undefined];
    const samples = await Promise.all(Array.from({ length: 20 }, health));
    for (const sample of samples) assert.deepEqual(sample, expected);
    for (let i = 0; i < 20; i++) assert.deepEqual(await health(), expected);
    assert.equal(logins - before, 1);
    assert.equal(lists, 0);
  }
  now += 60_001;
  error = 'invalid-password';
  assert.equal((await health())[0], 503);
  error = undefined;
  const before = logins;
  assert.deepEqual(await listRemoteBudgetFiles(), []);
  assert.equal(logins, before + 1, 'the health-only negative cache cannot deny an ACL lookup');
  assert.equal(lists, 1);
  now += 60_001;
  const cold = [logins, lists];
  loginBarrier = Promise.withResolvers();
  const probe = probeActualLogin();
  const listing = listRemoteBudgetFiles();
  await new Promise(resolve => setImmediate(resolve));
  loginBarrier.resolve();
  assert.deepEqual(await Promise.all([probe, listing]), [undefined, []]);
  assert.deepEqual([logins, lists], [cold[0] + 1, cold[1] + 1], 'cold health and ACL requests share one login');
  now += 60_001;
  // An ACL caller can exhaust its own deadline while a health login is still in flight.
  const beforeTimeout = [logins, lists];
  loginBarrier = Promise.withResolvers();
  const pendingProbe = probeActualLogin();
  const usualTimeout = config.ACTUAL_OP_TIMEOUT_MS;
  config.ACTUAL_OP_TIMEOUT_MS = 20;
  try {
    await assert.rejects(listRemoteBudgetFiles(), err => err.code === 'timeout');
  } finally {
    config.ACTUAL_OP_TIMEOUT_MS = usualTimeout;
    loginBarrier.resolve();
  }
  assert.equal(await pendingProbe, undefined);
  assert.deepEqual([logins, lists], [beforeTimeout[0] + 1, beforeTimeout[1]]);
  assert.deepEqual(await listRemoteBudgetFiles(), []);
  assert.deepEqual([logins, lists], [beforeTimeout[0] + 1, beforeTimeout[1] + 1]);
  now += 60_001;
  config.ACTUAL_PASSWORD = '';
  const counts = [logins, lists];
  assert.deepEqual(await health(), [503, 'not-initialized', false, 'invalid-password']);
  assert.deepEqual([logins, lists], counts, 'an empty password makes zero upstream requests');
} finally {
  Date.now = realNow;
  globalThis.fetch = realFetch;
  await server.cleanup();
  server.listener.close();
  await rm(dir, { recursive: true, force: true });
}
