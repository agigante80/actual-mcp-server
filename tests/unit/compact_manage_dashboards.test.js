// tests/unit/compact_manage_dashboards.test.js
//
// #707: the compact manage_dashboards tool (page actions). A stubbed callOperation records the
// exact legacy tool name and arguments every action produces, and each refusal is proven to call
// nothing. The last-page and unknown-page refusals live in the adapter (dashboard_pages.test.js);
// here the compact wording of the legacy message is checked.
//
// Run: node tests/unit/compact_manage_dashboards.test.js   (needs `npm run build` first)

import assert from 'assert';

process.env.ACTUAL_SERVER_URL ??= 'http://127.0.0.1:5999';
process.env.ACTUAL_PASSWORD ??= 'dummy';
process.env.ACTUAL_BUDGET_SYNC_ID ??= '00000000-0000-0000-0000-000000000000';
for (const k of ['MCP_TOOLSETS', 'MCP_TOOLS', 'MCP_READ_ONLY', 'MCP_TOOL_SURFACE']) delete process.env[k];

let passed = 0;
let failed = 0;
async function check(label, fn) {
  try { await fn(); console.log(`  ok: ${label}`); passed++; }
  catch (err) { console.error(`  FAIL: ${label} -> ${err.message}`); failed++; }
}
console.log('\n[compact-manage-dashboards]');

const { z } = await import('zod');
const { COMPACT_TOOLS } = await import('../../dist/src/compact/registry.js');
const { buildCompactTool, legacyPhrases, compactLegacyNames } = await import('../../dist/src/compact/dispatch.js');
const { WRITE_CAPABLE } = await import('../../dist/src/lib/toolsets.js');
const { annotationsFor } = await import('../../dist/src/lib/tool-annotations.js');
const { ToolUnavailableError, ConflictRefusal } = await import('../../dist/src/lib/errors.js');
const manager = (await import('../../dist/src/actualToolsManager.js')).default;

const spec = COMPACT_TOOLS.find((t) => t.name === 'manage_dashboards');
assert.ok(spec, 'manage_dashboards is registered');

const P1 = '123e4567-e89b-42d3-a456-426614174000';
const seen = [];
let reply = (n) => ({ from: n });
const ops = { callOperation: async (n, a) => { seen.push({ n, a }); return reply(n); } };
const phrases = legacyPhrases(COMPACT_TOOLS);
const tool = buildCompactTool(spec, ops, phrases);
const run = async (input) => { seen.length = 0; return tool.call(input); };
const refused = async (input, re) => {
  seen.length = 0;
  let e;
  try { await tool.call(input); } catch (x) { e = x; }
  assert.ok(e, `expected a refusal for ${JSON.stringify(input)}`);
  const text = [e.message, ...(e.issues ?? []).map((i) => `${i.path.join('.')}: ${i.message}`)].join(' | ');
  if (re) assert.ok(re.test(text), `${re} vs ${text}`);
  assert.strictEqual(seen.length, 0, 'a refusal must not call anything');
};
const expectCall = async (input, n, a) => {
  await run(input);
  assert.deepStrictEqual(seen, [{ n, a }], JSON.stringify(input));
};

await check('each action maps to its legacy tool with flat arguments', async () => {
  await expectCall({ action: 'create_page', name: 'Yearly' }, 'actual_dashboard_pages_create', { name: 'Yearly' });
  await expectCall({ action: 'rename_page', page_id: P1, name: 'New' }, 'actual_dashboard_pages_rename', { page_id: P1, name: 'New' });
  await expectCall({ action: 'delete_page', page_id: P1 }, 'actual_dashboard_pages_delete', { page_id: P1 });
  await expectCall({ action: 'reset_page', page_id: P1 }, 'actual_dashboard_pages_reset', { page_id: P1 });
});
await check('the legacy return value comes back unchanged', async () => {
  reply = () => ({ result: { id: P1, success: true } });
  assert.deepStrictEqual(await run({ action: 'create_page', name: 'x' }), { result: { id: P1, success: true } });
  reply = (n) => ({ from: n });
});

await check('the text names list_entities only when the surface publishes it', async () => {
  const open = (toolsets) => manager.initialize({ toolsets, tools: '', readOnly: false, surface: 'compact' });
  await open('structure');
  const narrowed = manager.getTool('manage_dashboards').description;
  assert.ok(!manager.getPublishedToolNames().includes('list_entities') && !narrowed.includes('list_entities'), narrowed);
  await open('all');
  const full = manager.getTool('manage_dashboards').description;
  assert.strictEqual(full.replace('To read pages and widgets use list_entities with type dashboard_page or dashboard_widget. ', ''), narrowed);
  assert.notStrictEqual(full, narrowed);
});

await check('NEGATIVE: unknown action lists the four values', () => refused({ action: 'frobnicate' }, /action.*create_page.*rename_page.*delete_page.*reset_page/));
await check('NEGATIVE: a missing selector is refused naming action', () => refused({}, /action/));
await check('NEGATIVE: missing keys are refused per action', async () => {
  await refused({ action: 'create_page' }, /name.*required for action: create_page/);
  await refused({ action: 'rename_page', name: 'x' }, /page_id.*required for action: rename_page/);
  await refused({ action: 'rename_page', page_id: P1 }, /name.*required for action: rename_page/);
  await refused({ action: 'delete_page' }, /page_id.*required for action: delete_page/);
  await refused({ action: 'reset_page' }, /page_id.*required for action: reset_page/);
});
await check('NEGATIVE: a key from another action is refused and names where it is valid', async () => {
  await refused({ action: 'create_page', name: 'x', page_id: P1 }, /page_id.*not valid for action: create_page/);
  await refused({ action: 'delete_page', page_id: P1, name: 'x' }, /name.*not valid for action: delete_page; valid only for action: create_page, rename_page/);
  await refused({ action: 'reset_page', page_id: P1, name: 'x' }, /name.*not valid for action: reset_page/);
});
await check('NEGATIVE: a plain id is not a key of this tool', () => refused({ action: 'delete_page', id: P1 }, /id/));
await check('NEGATIVE: empty and 256 character names and a malformed page_id are refused', async () => {
  await refused({ action: 'create_page', name: '' }, /name/);
  await refused({ action: 'create_page', name: 'x'.repeat(256) }, /name/);
  await refused({ action: 'rename_page', page_id: P1, name: '' }, /name/);
  await refused({ action: 'rename_page', page_id: 'nope', name: 'x' }, /Invalid dashboard page ID format/);
  await refused({ action: 'delete_page', page_id: 'nope' }, /Invalid dashboard page ID format/);
  await refused({ action: 'reset_page', page_id: 'nope' }, /Invalid dashboard page ID format/);
  await expectCall({ action: 'create_page', name: 'x'.repeat(255) }, 'actual_dashboard_pages_create', { name: 'x'.repeat(255) });
});
await check('NEGATIVE: null is refused for every field', async () => {
  await refused({ action: 'create_page', name: null }, /name/);
  await refused({ action: 'delete_page', page_id: null }, /page_id/);
});

await check('the last-page refusal reads in compact words, not legacy tool names', async () => {
  const msg = 'Dashboard page "x" is the only page and cannot be deleted. Create another page first, or use actual_dashboard_pages_reset to restore its default widgets.';
  const failing = buildCompactTool(spec, { callOperation: async () => { throw new ConflictRefusal(msg); } }, phrases);
  let e;
  try { await failing.call({ action: 'delete_page', page_id: P1 }); } catch (x) { e = x; }
  assert.ok(e instanceof ConflictRefusal, String(e));
  assert.ok(e.message.includes('manage_dashboards with action reset_page'), e.message);
  assert.ok(!/actual_dashboard_pages/.test(e.message), e.message);
});

await check('read-only: manage_dashboards is not listed, and a valid call is refused with MCP_READ_ONLY and runs nothing', async () => {
  await manager.initialize({ toolsets: 'all', tools: '', readOnly: true, surface: 'compact' }, COMPACT_TOOLS);
  assert.ok(!manager.getPublishedToolNames().includes('manage_dashboards'));
  const legacy = manager.getTool('actual_dashboard_pages_delete');
  const original = legacy.call;
  let ran = 0;
  legacy.call = async () => { ran++; return { result: { success: true } }; };
  try {
    let e;
    try { await manager.callTool('manage_dashboards', { action: 'delete_page', page_id: P1 }); } catch (x) { e = x; }
    assert.ok(e instanceof ToolUnavailableError && e.setting === 'MCP_READ_ONLY', String(e));
    assert.strictEqual(ran, 0);
  } finally { legacy.call = original; }
});

await check('published schema: flat, action required, no oneOf or anyOf, every property typed and described', () => {
  const js = z.toJSONSchema(tool.inputSchema);
  assert.strictEqual(js.type, 'object');
  assert.strictEqual(js.oneOf, undefined);
  assert.strictEqual(js.anyOf, undefined);
  assert.ok(!/oneOf|anyOf/.test(JSON.stringify(js.properties)), 'no oneOf or anyOf in any property');
  assert.deepStrictEqual(js.required, ['action']);
  assert.deepStrictEqual(js.properties.action.enum, ['create_page', 'rename_page', 'delete_page', 'reset_page']);
  assert.deepStrictEqual(Object.keys(js.properties).sort(), ['action', 'name', 'page_id']);
  for (const [k, v] of Object.entries(js.properties)) {
    if (k === 'action') continue;
    assert.ok(v.description, `${k} has no description`);
    assert.ok(v.type, `${k} is untyped`);
  }
});
await check('description: Returns, every action, DESTRUCTIVE, no legacy name', () => {
  for (const w of ['Returns', 'list_entities', 'create_page:', 'rename_page:', 'delete_page:', 'reset_page:', 'DESTRUCTIVE']) assert.ok(spec.description.includes(w), w);
  assert.ok(!/actual_/.test(spec.description));
});
await check('page part of the description stays about a third of the per-tool ceiling, leaving room for #708', () => {
  const size = Buffer.byteLength(JSON.stringify({ name: tool.name, description: tool.description, inputSchema: z.toJSONSchema(tool.inputSchema) }));
  assert.ok(size < 1500, String(size));
});
await check('annotations: destructive write tool, not open-world, hints only', () => {
  assert.deepStrictEqual(annotationsFor('manage_dashboards'), { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false });
  assert.strictEqual(annotationsFor('actual_dashboard_pages_delete').destructiveHint, true);
  assert.strictEqual(annotationsFor('actual_dashboard_pages_reset').destructiveHint, true);
  assert.strictEqual(annotationsFor('actual_dashboard_pages_create').destructiveHint, false);
  assert.strictEqual(annotationsFor('actual_dashboard_pages_rename').destructiveHint, false);
});
await check('compactLegacyNames covers the four targets, all write-capable', () => {
  assert.deepStrictEqual([...compactLegacyNames(spec)].sort(), ['actual_dashboard_pages_create', 'actual_dashboard_pages_delete', 'actual_dashboard_pages_rename', 'actual_dashboard_pages_reset']);
  for (const n of compactLegacyNames(spec)) assert.ok(WRITE_CAPABLE.has(n), n);
});

console.log(`\n[compact-manage-dashboards] Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
