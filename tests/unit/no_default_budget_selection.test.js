// Each case imports the real adapter after the child environment is in place.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const message = 'No budget is selected and no default budget is configured. Select a budget before reading or writing.';
const files = ['a', 'b'].map(syncId => ({ syncId, name: syncId, encrypted: false }));
const store = { principal: 'alice', sessionId: 'test', discoveredBudgets: files, allowedBudgets: ['a', 'b'] };

async function httpCase() {
  const { SignJWT, generateKeyPair, exportJWK } = await import('jose');
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(publicKey), alg: 'RS256', kid: 'fixture' };
  const { OIDC_ISSUER: issuer, OIDC_RESOURCE: resource } = process.env;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, options) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === issuer + '/jwks') return Response.json({ keys: [jwk] });
    if (url === 'https://actual.test/account/login') return Response.json({ status: 'ok', data: { token: 'fixture' } });
    if (url === 'https://actual.test/sync/list-user-files') return Response.json({ status: 'ok', data:
      files.map(f => ({ groupId: f.syncId, name: f.name, usersWithAccess: [{ userName: 'alice' }] })) });
    assert.ok(url.startsWith('http://127.0.0.1:'), url);
    return realFetch(input, options);
  };
  const api = (await import('@actual-app/api')).default;
  let opened, downloads = 0, closes = 0;
  api.init = async () => ({ send: async operation => { if (operation === 'close-budget') closes++; } });
  api.downloadBudget = async id => { opened = id; downloads++; };
  api.getAccounts = async () => [{ id: opened, name: 'fixture account' }];
  api.getBudgetMonths = async () => [];
  api.shutdown = async () => {};
  const { startHttpServer } = await import('../../dist/src/server/httpServer.js');
  const { ActualMCPConnection } = await import('../../dist/src/lib/ActualMCPConnection.js');
  const { default: manager } = await import('../../dist/src/actualToolsManager.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
  await manager.initialize();
  const server = await startHttpServer(new ActualMCPConnection(), 0, '/http', {}, manager.getPublishedToolNames(),
    'fixture', '', {}, 'test', '127.0.0.1');
  const client = new Client({ name: 'unit', version: '1' });
  try {
    if (!server.listener.listening) await once(server.listener, 'listening');
    const origin = 'http://127.0.0.1:' + server.listener.address().port;
    const token = await new SignJWT({ preferred_username: 'alice', scope: 'openid' })
      .setProtectedHeader({ alg: 'RS256', kid: 'fixture' }).setIssuer(issuer).setAudience(resource)
      .setSubject('alice').setExpirationTime('3m').sign(privateKey);
    const transport = new StreamableHTTPClientTransport(new URL(origin + '/http'), {
      requestInit: { headers: { Authorization: 'Bearer ' + token } },
    });
    await client.connect(transport);
    const health = async () => (await realFetch(origin + '/health')).json();
    const initial = await health();
    assert.equal(initial.activeSessions, 1);
    if (process.env.USE_CONNECTION_POOL === 'true') assert.equal(initial.connectionPool.totalSessions, 0);
    assert.equal(downloads, 0);
    const list = type => client.callTool({ name: 'list_entities', arguments: { type } });
    const rows = JSON.parse((await list('budget_file')).content[0].text).budgets;
    assert.deepEqual(rows.map(r => r.syncId).sort(), ['a', 'b']);
    assert.ok(rows.every(r => !('active' in r)));
    const refused = await list('account');
    assert.equal(refused.isError, true);
    assert.equal(refused.content[0].text, message);
    assert.equal(downloads, 0);
    const switched = await client.callTool({ name: 'manage_budget_files', arguments: { action: 'switch', budget_name: 'b' } });
    assert.ok(!switched.isError);
    assert.equal(JSON.parse((await list('account')).content[0].text).result[0].id, 'b');
    const before = [downloads, closes];
    assert.equal((await health()).status, 'ok');
    assert.deepEqual([downloads, closes], before);
    assert.equal(JSON.parse((await list('account')).content[0].text).result[0].id, 'b');
    await transport.terminateSession();
  } finally {
    await client.close();
    await server.cleanup();
    server.listener.close();
  }
}

async function check(mode) {
  if (mode.startsWith('http-')) return httpCase();
  const adapter = await import('../../dist/src/lib/actual-adapter.js');
  const { requestContext } = await import('../../dist/src/lib/requestContext.js');
  const { NoDefaultBudgetRefusal } = await import('../../dist/src/lib/errors.js');
  const { setPreferredBudgetSyncId } = await import('../../dist/src/lib/budget-preference-store.js');
  const active = ctx => requestContext.run(ctx, adapter._getActiveBudgetConfigForTests);
  const refused = err => err instanceof NoDefaultBudgetRefusal && err.message === message;
  if (mode === 'multi' || mode === 'numbered') {
    assert.throws(() => active(store), refused);
    const rows = requestContext.run(store, adapter.getBudgetRegistry);
    assert.equal(rows.length, 2);
    assert.ok(rows.every(r => !('active' in r)));
    if (mode === 'numbered') {
      assert.ok(rows.some(r => r.name === 'Alias' && r.syncId === 'a'));
      assert.throws(() => active({ allowedBudgets: ['a'] }), refused);
    }
  } else if (mode === 'sole') {
    assert.equal(active({ ...store, discoveredBudgets: files.slice(1), allowedBudgets: ['b'] }).syncId, 'b');
  } else if (mode.startsWith('aliases')) {
    const onlyA = { ...store, allowedBudgets: ['a'] };
    if (mode === 'aliases') assert.equal(active(onlyA).syncId, 'a');
    else assert.throws(() => active(onlyA), refused);
    const names = requestContext.run(onlyA, adapter.getBudgetRegistry).map(row => row.name);
    assert.deepEqual(names.sort(), ['First', 'Second']);
    // A second grant still needs a choice even when the first file has two aliases.
    assert.throws(() => active(store), refused);
    adapter._setSkipApiInitForTests(true);
    for (const name of names) {
      await requestContext.run(onlyA, () => adapter.switchBudget(name));
      assert.equal(active(onlyA).name, name);
    }
  } else if (mode === 'preference') {
    setPreferredBudgetSyncId('alice', 'b');
    assert.equal(active(store).syncId, 'b');
  } else if (mode === 'missing-acl') {
    await assert.rejects(requestContext.run({}, adapter.getAccounts), /Budget ACL: no allowedBudgets in request context/);
  } else {
    const selected = active(mode === 'static-default' ? {} : store);
    assert.equal(selected.syncId, 'a');
    assert.equal(adapter.isConfiguredBudget(selected), true);
  }
}

if (process.argv[2]) {
  await check(process.argv[2]);
} else {
  for (const mode of ['multi', 'numbered', 'sole', 'aliases', 'aliases-cross-server', 'preference', 'missing-acl', 'static-default', 'discovery-default', 'http-pool', 'http-shared']) {
    const dir = await mkdtemp(join(tmpdir(), 'no-default-select-'));
    try {
      const env = {
        PATH: process.env.PATH, MCP_BRIDGE_DATA_DIR: dir, ACTUAL_SERVER_URL: 'https://actual.test', ACTUAL_PASSWORD: 'fixture',
        AUTH_PROVIDER: 'oidc', AUTH_BUDGET_ACL_SOURCE: 'actual', AUTH_BUDGET_DISCOVERY: 'true',
        OIDC_ISSUER: 'https://idp.test', OIDC_JWKS_URI: 'https://idp.test/jwks', OIDC_RESOURCE: 'https://mcp.test/http',
        USE_CONNECTION_POOL: String(mode !== 'http-shared'), MCP_TOOL_SURFACE: 'compact',
      };
      if (mode.endsWith('-default')) env.ACTUAL_BUDGET_SYNC_ID = 'a';
      if (mode === 'static-default') {
        Object.assign(env, { AUTH_PROVIDER: 'none', AUTH_BUDGET_DISCOVERY: 'false', AUTH_BUDGET_ACL_SOURCE: 'static' });
        delete env.OIDC_JWKS_URI;
      }
      if (mode === 'aliases-cross-server') env.BUDGET_2_SERVER_URL = 'https://other.test';
      if (mode.startsWith('aliases')) Object.assign(env, {
        BUDGET_1_NAME: 'First', BUDGET_1_SYNC_ID: 'a', BUDGET_2_NAME: 'Second', BUDGET_2_SYNC_ID: 'a',
      });
      if (mode === 'numbered') Object.assign(env, { BUDGET_1_NAME: 'Alias', BUDGET_1_SYNC_ID: 'a' });
      const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), mode], { cwd: dir, env, encoding: 'utf8', timeout: 20000 });
      assert.equal(child.status, 0, mode + '\n' + child.stderr + '\n' + child.stdout.slice(-2500));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
