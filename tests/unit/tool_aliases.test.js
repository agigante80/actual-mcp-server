// tests/unit/tool_aliases.test.js
//
// #652: the six camelCase budget tools were renamed to snake_case. Their old names stay
// callable as deprecated aliases until the first minor release after 2027-02-01. The alias
// resolves at the top of callToolChecked, so the result is the new tool's result, the first
// use per process warns once, a typo stays "Tool not found", and an alias is never listed.
//
// Run: node tests/unit/tool_aliases.test.js   (needs `npm run build` first)

import assert from 'assert';

process.env.ACTUAL_SERVER_URL ??= 'http://localhost:5006';
process.env.ACTUAL_PASSWORD ??= 'dummy';
process.env.ACTUAL_BUDGET_SYNC_ID ??= '00000000-0000-0000-0000-000000000000';
for (const k of ['MCP_TOOLSETS', 'MCP_TOOLS', 'MCP_READ_ONLY']) delete process.env[k];

let passed = 0;
let failed = 0;
async function check(label, fn) {
  try { await fn(); console.log(`  ok: ${label}`); passed++; }
  catch (err) { console.error(`  FAIL: ${label} -> ${err.message}`); failed++; }
}

console.log('\n[#652] deprecated tool aliases');

const { DEPRECATED_TOOL_ALIASES, COMPACT_ALIAS_DETAILS, resolveToolAlias } = await import('../../dist/src/lib/tool-aliases.js');
const { COMPACT_TOOLS } = await import('../../dist/src/compact/registry.js');
const { ToolUnavailableError } = await import('../../dist/src/lib/errors.js');
const manager = (await import('../../dist/src/actualToolsManager.js')).default;
const adapter = (await import('../../dist/src/lib/actual-adapter.js')).default;
const logger = (await import('../../dist/src/logger.js')).default;

await manager.initialize({ toolsets: 'all', tools: '', readOnly: false });
const published = manager.getPublishedToolNames();

async function withStubs(stubs, fn) {
  const originals = {};
  for (const [k, v] of Object.entries(stubs)) { originals[k] = adapter[k]; adapter[k] = v; }
  try { return await fn(); } finally { for (const [k, v] of Object.entries(originals)) adapter[k] = v; }
}
async function captureWarns(fn) {
  const records = [];
  const o = logger.warn;
  logger.warn = (msg, meta) => { records.push({ msg: String(msg), meta }); };
  try { await fn(); } finally { logger.warn = o; }
  return records.filter((r) => r.meta?.alias);
}

const EXPECTED = {
  actual_budgets_getMonth: 'actual_budgets_get_month',
  actual_budgets_getMonths: 'actual_budgets_get_months',
  actual_budgets_setAmount: 'actual_budgets_set_amount',
  actual_budgets_setCarryover: 'actual_budgets_set_carryover',
  actual_budgets_holdForNextMonth: 'actual_budgets_hold_for_next_month',
  actual_budgets_resetHold: 'actual_budgets_reset_hold',
  manage_tags: 'manage_categories', // #705: a compact tool merged into another
};

await check('the alias map is exactly the six renamed tools plus manage_tags (#705)', () => {
  assert.deepStrictEqual(Object.fromEntries(DEPRECATED_TOOL_ALIASES), EXPECTED);
});

await check('every alias target is registered and published under the default config', () => {
  const missing = [...DEPRECATED_TOOL_ALIASES].filter(([a]) => !COMPACT_ALIAS_DETAILS.has(a)).map(([, t]) => t).filter((t) => !manager.getTool(t) || !published.includes(t));
  assert.deepStrictEqual(missing, []);
});

await check('no alias is registered or listed (aliases never appear in tools/list)', () => {
  const leaked = [...DEPRECATED_TOOL_ALIASES.keys()].filter((a) => manager.getTool(a) || published.includes(a) || manager.getToolNames().includes(a));
  assert.deepStrictEqual(leaked, []);
});

const MONTHS = ['2026-01', '2026-02'];
await check('an old name returns the same result as the new name', async () => {
  await withStubs({ getBudgetMonths: async () => MONTHS }, async () => {
    const viaNew = await manager.callTool('actual_budgets_get_months', {});
    const viaOld = await manager.callTool('actual_budgets_getMonths', {});
    assert.deepStrictEqual(viaOld, viaNew);
  });
});

await check('the first use of an alias warns once with tool, alias and removal date; the new name never warns', async () => {
  const warns = await captureWarns(() => withStubs({ getBudgetMonth: async () => ({ month: '2026-01' }) }, async () => {
    await manager.callTool('actual_budgets_get_month', { month: '2026-01' });
    await manager.callTool('actual_budgets_getMonth', { month: '2026-01' });
    await manager.callTool('actual_budgets_getMonth', { month: '2026-01' });
  }));
  assert.strictEqual(warns.length, 1, JSON.stringify(warns));
  assert.deepStrictEqual(warns[0].meta, { module: 'TOOL_ALIAS', tool: 'actual_budgets_get_month', alias: 'actual_budgets_getMonth', removal: '2027-02-01' });
});

await check('NEGATIVE: a typo of an old name is "Tool not found", not resolved', async () => {
  await assert.rejects(() => manager.callTool('actual_budgets_getMonthz', {}), /^Error: Tool not found: actual_budgets_getMonthz$|Tool not found: actual_budgets_getMonthz$/);
});

await check('NEGATIVE: an inherited property name is not an alias', async () => {
  assert.strictEqual(resolveToolAlias('constructor'), 'constructor');
  await assert.rejects(() => manager.callTool('constructor', {}), (e) => e.message === 'Tool not found: constructor');
});

await check('NEGATIVE: getTool does not resolve aliases', () => {
  assert.strictEqual(manager.getTool('actual_budgets_getMonths'), undefined);
});

// ---- #705: manage_tags is an alias of manage_categories with entity tag ----

const compactInit = (over = {}) => manager.initialize({ toolsets: 'all', tools: '', readOnly: false, surface: 'compact', ...over }, COMPACT_TOOLS);
async function viaAlias(args) {
  const calls = [];
  const legacy = manager.getTool('actual_tags_create');
  const original = legacy.call;
  legacy.call = async (a) => { calls.push(a); return { result: 'new-id' }; };
  try { return { calls, out: await manager.callTool('manage_tags', args) }; } finally { legacy.call = original; }
}

await check('manage_tags carries the entity rule: entity tag is injected when absent and accepted when given', async () => {
  await compactInit();
  const a = await viaAlias({ action: 'create', tag: 'trip' });
  assert.deepStrictEqual(a.calls, [{ tag: 'trip' }]);
  const b = await viaAlias({ action: 'create', entity: 'tag', tag: 'trip' });
  assert.deepStrictEqual(b.calls, [{ tag: 'trip' }]);
});

await check('NEGATIVE: manage_tags with entity category or category_group is refused naming manage_categories, and runs nothing', async () => {
  await compactInit();
  for (const entity of ['category', 'category_group']) {
    const legacy = manager.getTool('actual_categories_create');
    const original = legacy.call;
    let ran = 0;
    legacy.call = async () => { ran++; return {}; };
    try {
      await assert.rejects(
        () => manager.callTool('manage_tags', { action: 'create', entity, name: 'X' }),
        (e) => /entity: manage_tags only takes entity tag; call manage_categories for /.test(e.message) && e.message.includes(entity),
      );
    } finally { legacy.call = original; }
    assert.strictEqual(ran, 0);
  }
});

await check('NEGATIVE: manage_tags with an entity outside the enum is refused by the schema, not the alias rule', async () => {
  await compactInit();
  await assert.rejects(() => manager.callTool('manage_tags', { action: 'create', entity: 'bogus', tag: 'x' }), (e) => !/only takes entity tag/.test(e.message));
});

await check('read-only: the alias is refused with MCP_READ_ONLY like the tool it resolves to, and runs nothing', async () => {
  await compactInit({ readOnly: true });
  const legacy = manager.getTool('actual_tags_create');
  const original = legacy.call;
  let ran = 0;
  legacy.call = async () => { ran++; return {}; };
  try {
    await assert.rejects(() => manager.callTool('manage_tags', { action: 'create', tag: 'x' }), (e) => e instanceof ToolUnavailableError && e.setting === 'MCP_READ_ONLY');
  } finally { legacy.call = original; }
  assert.strictEqual(ran, 0);
});

await check('the alias is never listed, and manage_categories is', async () => {
  await compactInit();
  const names = manager.getPublishedToolNames();
  assert.ok(names.includes('manage_categories') && !names.includes('manage_tags'));
});

await check('MCP_TOOLS=manage_tags under compact publishes manage_categories with only the tag operations enabled, and warns once at startup', async () => {
  const warns = [];
  const o = logger.warn;
  logger.warn = (msg, meta) => { warns.push(meta); };
  try { await compactInit({ toolsets: 'query', tools: 'manage_tags' }); } finally { logger.warn = o; }
  assert.ok(manager.getPublishedToolNames().includes('manage_categories'));
  assert.ok(!manager.getPublishedToolNames().includes('manage_tags'));
  assert.strictEqual(warns.filter((m) => m?.alias === 'manage_tags').length, 1, JSON.stringify(warns));
  const tag = await viaAlias({ action: 'create', tag: 'trip' });
  assert.deepStrictEqual(tag.calls, [{ tag: 'trip' }]);
  // The target's other operations were NOT selected by naming the alias.
  const legacy = manager.getTool('actual_categories_create');
  const original = legacy.call;
  let ran = 0;
  legacy.call = async () => { ran++; return {}; };
  try {
    await assert.rejects(
      () => manager.callTool('manage_categories', { action: 'create', entity: 'category', name: 'N', group_id: '123e4567-e89b-42d3-a456-426614174000', is_income: false }),
      (e) => /Only the create call that sets entity tag is enabled/.test(e.message),
    );
  } finally { legacy.call = original; }
  assert.strictEqual(ran, 0);
});

await check('NEGATIVE: MCP_TOOLS=manage_tags under legacy fails naming manage_tags, not manage_categories', async () => {
  await assert.rejects(() => manager.initialize({ toolsets: '', tools: 'manage_tags', readOnly: false, surface: 'legacy' }, COMPACT_TOOLS), (e) => /manage_tags/.test(e.message) && !/manage_categories/.test(e.message));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
