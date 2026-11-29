import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../../dist/src/index.js', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'actual-no-default-cli-'));
const requests = [];
const server = createServer(async (req, res) => {
  requests.push(req.url);
  let text = '';
  for await (const chunk of req) text += chunk;
  const good = req.url === '/account/login' && JSON.parse(text).password === 'good';
  res.writeHead(good ? 200 : 400, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(good ? { status: 'ok', data: { token: 'test' } } : { reason: 'invalid-password' }));
});
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  async function run(flag, password) {
    requests.length = 0;
    const child = spawn(process.execPath, [entry, flag], { cwd: dir, timeout: 10000, env: {
      ACTUAL_SERVER_URL: 'http://127.0.0.1:' + server.address().port, ACTUAL_PASSWORD: password,
      AUTH_PROVIDER: 'oidc', AUTH_BUDGET_ACL_SOURCE: 'actual', AUTH_BUDGET_DISCOVERY: 'true',
      MCP_BRIDGE_DATA_DIR: dir,
    } });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const [code, signal] = await once(child, 'close');
    assert.equal(signal, null);
    return { code, stdout, stderr };
  }
  assert.deepEqual(await run('--stdio', 'good'), {
    code: 1, stdout: '', stderr: 'ACTUAL_BUDGET_SYNC_ID is required for stdio.\n',
  });
  assert.deepEqual(requests, []);
  for (const password of ['good', 'wrong', '']) {
    const result = await run('--test-actual-connection', password);
    assert.equal(result.code, password === 'good' ? 0 : 1, result.stderr);
    if (result.code) assert.match(result.stderr, /Actual login failed: invalid-password/);
    else assert.match(result.stdout, /Actual login succeeded/);
    assert.deepEqual(requests, password ? ['/account/login'] : []);
  }
} finally {
  server.close();
  await rm(dir, { recursive: true, force: true });
}
