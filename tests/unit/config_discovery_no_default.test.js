import assert from 'node:assert/strict';

const base = {
  ACTUAL_SERVER_URL: 'https://actual.test', AUTH_PROVIDER: 'oidc',
  AUTH_BUDGET_ACL_SOURCE: 'actual', AUTH_BUDGET_DISCOVERY: 'true',
};
// The module validates its process environment at import. Exercise the schema
// itself with explicit inputs so a developer's default cannot fill a missing ID.
Object.assign(process.env, base, { ACTUAL_BUDGET_SYNC_ID: 'configured' });
const { configSchema } = await import('../../dist/src/config.js');

for (const syncId of [undefined, '', 'configured']) {
  for (const discovery of ['true', 'false']) {
    const parsed = configSchema.safeParse({ ...base, AUTH_BUDGET_DISCOVERY: discovery, ACTUAL_BUDGET_SYNC_ID: syncId });
    assert.equal(parsed.success, discovery === 'true' || Boolean(syncId));
    if (!parsed.success) {
      assert.deepEqual(parsed.error.issues.map(i => i.path), [['ACTUAL_BUDGET_SYNC_ID']]);
      assert.equal(parsed.error.issues[0].message, syncId === undefined
        ? 'Invalid input: expected string, received undefined' : 'Too small: expected string to have >=1 characters');
    }
  }
}
for (const invalid of [{ AUTH_PROVIDER: 'none' }, { AUTH_BUDGET_ACL_SOURCE: 'static' }]) {
  const parsed = configSchema.safeParse({ ...base, ...invalid });
  assert.equal(parsed.success, false);
  assert.ok(parsed.error.issues.some(i => i.path[0] === 'AUTH_BUDGET_DISCOVERY'));
}
