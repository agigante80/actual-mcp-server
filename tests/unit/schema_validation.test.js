/**
 * Negative-path schema validation tests for the 5 tools with the most
 * complex Zod schemas / runtime guards. Each test asserts that invalid
 * inputs are rejected (Zod parse error OR runtime Error), and that valid
 * minimal inputs are accepted.
 *
 * Run via: npm run test:unit-js   (included in the chain)
 */

// Stub required env vars so the adapter module can be imported without a .env
process.env.ACTUAL_SERVER_URL     = process.env.ACTUAL_SERVER_URL     ?? 'http://localhost:5006';
process.env.ACTUAL_BUDGET_SYNC_ID = process.env.ACTUAL_BUDGET_SYNC_ID ?? '00000000-0000-0000-0000-000000000000';
process.env.ACTUAL_PASSWORD       = process.env.ACTUAL_PASSWORD       ?? 'stub-password-for-unit-test';

console.log('Running schema validation (negative-path) tests');

// ─── helpers ───────────────────────────────────────────────────────────────

// `messagePattern` (optional): the refusal must also say the right thing, so a rejection for an
// unrelated reason cannot pass for the one under test.
function expectParseError(tool, input, label, messagePattern) {
  try {
    tool.inputSchema.parse(input);
    console.error(`  FAIL (expected Zod error) [${label}]`);
    return false;
  } catch (e) {
    if (messagePattern && !messagePattern.test(String(e?.message))) {
      console.error(`  FAIL (rejected for the wrong reason) [${label}]: ${e?.message}`);
      return false;
    }
    console.log(`  ✓ correctly rejected [${label}]`);
    return true;
  }
}

function expectParseOk(tool, input, label) {
  try {
    tool.inputSchema.parse(input);
    console.log(`  ✓ correctly accepted [${label}]`);
    return true;
  } catch (e) {
    console.error(`  FAIL (unexpected Zod error) [${label}]: ${e.message}`);
    return false;
  }
}

async function expectCallError(tool, input, label) {
  try {
    await tool.call(input);
    console.error(`  FAIL (expected runtime error) [${label}]`);
    return false;
  } catch (_e) {
    console.log(`  ✓ correctly rejected at runtime [${label}]`);
    return true;
  }
}

// ─── main ──────────────────────────────────────────────────────────────────

(async () => {
  // Import tools from compiled dist (requires `npm run build` first)
  const [
    rules_create,
    rules_create_batch,
    batch,
    transfer,
    setAmount,
    schedules_create_tool,
    schedules_update_tool,
    schedules_delete_tool,
    budgets_switch_tool,
    payees_update_tool,
    // Tasks A2, A3, B3(skipped), C2, CG2, P2, P3, Q1, R2, T1
    accounts_create_tool,
    accounts_get_balance_tool,
    categories_create_tool,
    category_groups_create_tool,
    payees_create_tool,
    payees_merge_tool,
    get_id_by_name_tool,
    rules_update_tool,
    transactions_create_tool,
    entities_search_tool,
    transactions_merge_tool,
  ] = await Promise.all([
    import('../../dist/src/tools/rules_create.js').then(m => m.default),
    import('../../dist/src/tools/rules_create_batch.js').then(m => m.default),
    import('../../dist/src/tools/budget_updates_batch.js').then(m => m.default),
    import('../../dist/src/tools/budgets_transfer.js').then(m => m.default),
    import('../../dist/src/tools/budgets_set_amount.js').then(m => m.default),
    import('../../dist/src/tools/schedules_create.js').then(m => m.default),
    import('../../dist/src/tools/schedules_update.js').then(m => m.default),
    import('../../dist/src/tools/schedules_delete.js').then(m => m.default),
    import('../../dist/src/tools/budgets_switch.js').then(m => m.default),
    import('../../dist/src/tools/payees_update.js').then(m => m.default),
    // New additions
    import('../../dist/src/tools/accounts_create.js').then(m => m.default),
    import('../../dist/src/tools/accounts_get_balance.js').then(m => m.default),
    import('../../dist/src/tools/categories_create.js').then(m => m.default),
    import('../../dist/src/tools/category_groups_create.js').then(m => m.default),
    import('../../dist/src/tools/payees_create.js').then(m => m.default),
    import('../../dist/src/tools/payees_merge.js').then(m => m.default),
    import('../../dist/src/tools/get_id_by_name.js').then(m => m.default),
    import('../../dist/src/tools/rules_update.js').then(m => m.default),
    import('../../dist/src/tools/transactions_create.js').then(m => m.default),
    import('../../dist/src/tools/entities_search.js').then(m => m.default),
    import('../../dist/src/tools/transactions_merge.js').then(m => m.default),
  ]);

  let failures = 0;
  const fail = () => failures++;

  // ── actual_rules_create ─────────────────────────────────────────────────
  console.log('\n[actual_rules_create]');

  if (!expectParseError(rules_create, {}, 'empty input — missing conditions & actions')) fail();
  if (!expectParseError(rules_create, { conditions: 'not-array', actions: [] },
    'conditions must be an array')) fail();
  if (!expectParseError(rules_create, { conditions: [], actions: 'not-array' },
    'actions must be an array')) fail();
  if (!expectParseError(rules_create, { conditions: [{ field: 'notes', op: 'contains' }], actions: [] },
    'condition missing required value')) fail();
  // Valid minimal input
  if (!expectParseOk(rules_create, {
    conditions: [{ field: 'notes', op: 'contains', value: 'test' }],
    actions:    [{ op: 'set', field: 'category', value: '00000000-0000-0000-0000-000000000001' }],
  }, 'valid minimal rule')) fail();

  // ── actual_rules_create_batch (#485) ────────────────────────────────────
  console.log('\n[actual_rules_create_batch]');

  const batchRule = { conditions: [{ field: 'notes', op: 'contains', value: 'test' }], actions: [{ op: 'set', field: 'notes', value: 'n' }] };
  if (!expectParseError(rules_create_batch, {}, 'empty input, missing rules')) fail();
  if (!expectParseError(rules_create_batch, { rules: [] }, 'rules must have at least 1 item')) fail();
  if (!expectParseError(rules_create_batch, { rules: Array.from({ length: 51 }, () => batchRule) }, '51 rules exceeds the cap')) fail();
  if (!expectParseError(rules_create_batch, { rules: [{ ...batchRule, stage: 'default' }] }, 'stage "default" is rejected')) fail();
  if (!expectParseError(rules_create_batch, { rules: [{ ...batchRule, conditionsOp: 'xor' }] }, 'conditionsOp must be and|or')) fail();
  if (!expectParseError(rules_create_batch, { rules: [{ conditions: batchRule.conditions }] }, 'rule missing actions')) fail();
  if (!expectParseOk(rules_create_batch, { rules: Array.from({ length: 50 }, () => batchRule) }, '50 rules is accepted')) fail();

  // ── actual_budget_updates_batch ─────────────────────────────────────────
  console.log('\n[actual_budget_updates_batch]');

  if (!expectParseError(batch, {}, 'empty input — missing operations')) fail();
  if (!expectParseError(batch, { operations: 'not-array' }, 'operations must be an array')) fail();
  if (!expectParseError(batch, { operations: [{ categoryId: '10000000-0000-4000-8000-000000000001', amount: 100 }] },
    'operation missing required month')) fail();
  // #516: integer cents, at-least-one-of, and the 1..100 bounds, with the exact messages
  const CAT = '10000000-0000-4000-8000-000000000001';
  const expectMessage = (input, fragment, label) => {
    try { batch.inputSchema.parse(input); console.error(`  FAIL (expected Zod error) [${label}]`); return false; }
    catch (e) {
      const text = (e.issues ?? []).map((i) => i.message).join(' | ');
      if (text.includes(fragment)) { console.log(`  ✓ rejected with "${fragment}" [${label}]`); return true; }
      console.error(`  FAIL [${label}]: message "${text}" lacks "${fragment}"`); return false;
    }
  };
  // amount: 1 so the at-least-one-of refine passes and only the month regex can reject
  if (!expectMessage({ operations: [{ month: '2025-13', categoryId: CAT, amount: 1 }] },
    'month must be in YYYY-MM format', 'invalid month format (month 13)')) fail();
  if (!expectMessage({ operations: [{ month: '25-01', categoryId: CAT, amount: 1 }] },
    'month must be in YYYY-MM format', 'invalid month format (2-digit year)')) fail();
  if (!expectMessage({ operations: [{ month: '2026-03', categoryId: CAT, amount: 12.5 }] },
    'Amount must be an integer (cents)', 'amount 12.5 is not integer cents')) fail();
  if (!expectMessage({ operations: [{ month: '2026-03', categoryId: CAT }] },
    'each operation needs at least one of amount or carryover', 'neither amount nor carryover')) fail();
  if (!expectParseError(batch, { operations: [] }, 'empty operations array')) fail();
  if (!expectParseError(batch, { operations: Array.from({ length: 101 }, () => ({ month: '2026-03', categoryId: CAT, amount: 1 })) },
    '101 operations exceed the cap')) fail();
  if (!expectParseOk(batch, { operations: Array.from({ length: 100 }, () => ({ month: '2026-03', categoryId: CAT, amount: 1 })) },
    '100 operations is the cap and is accepted')) fail();
  if (!expectParseOk(batch, { operations: [{ month: '2026-03', categoryId: CAT, carryover: false }] },
    'carryover alone (false is a value)')) fail();
  // Valid minimal input
  if (!expectParseOk(batch, {
    operations: [{ month: '2026-03', categoryId: '10000000-0000-4000-8000-000000000001', amount: 10000 }],
  }, 'valid batch operation')) fail();

  // ── actual_budgets_transfer ─────────────────────────────────────────────
  console.log('\n[actual_budgets_transfer]');

  if (!expectParseError(transfer, {}, 'empty input — all fields required')) fail();
  if (!expectParseError(transfer,
    { month: '2026-03', fromCategoryId: '10000000-0000-4000-8000-000000000001', toCategoryId: '10000000-0000-4000-8000-000000000002' },
    'missing amount')) fail();
  if (!expectParseError(transfer,
    { month: '2026-03', fromCategoryId: '10000000-0000-4000-8000-000000000001', toCategoryId: '10000000-0000-4000-8000-000000000002', amount: 'fifty' },
    'amount must be number')) fail();
  // Runtime guard: amount must be positive
  if (!await expectCallError(transfer,
    { month: '2026-03', fromCategoryId: '10000000-0000-4000-8000-000000000001', toCategoryId: '10000000-0000-4000-8000-000000000002', amount: 0 },
    'amount=0 must be rejected at runtime')) fail();
  if (!await expectCallError(transfer,
    { month: '2026-03', fromCategoryId: '10000000-0000-4000-8000-000000000001', toCategoryId: '10000000-0000-4000-8000-000000000002', amount: -100 },
    'negative amount must be rejected at runtime')) fail();
  // Runtime guard: fromCategoryId !== toCategoryId
  if (!await expectCallError(transfer,
    // #380: a VALID uuid on both sides. With a non-UUID this case began failing at the
    // schema, so the runtime same-category guard it exists to exercise was never reached.
    { month: '2026-03', fromCategoryId: '10000000-0000-4000-8000-000000000001', toCategoryId: '10000000-0000-4000-8000-000000000001', amount: 100 },
    'same from/to category must be rejected at runtime')) fail();

  // ── actual_budgets_set_amount ────────────────────────────────────────────
  console.log('\n[actual_budgets_set_amount]');

  if (!expectParseError(setAmount, {}, 'empty input — all fields required')) fail();
  if (!expectParseError(setAmount,
    { month: '', categoryId: '10000000-0000-4000-8000-000000000001', amount: 100 },
    'empty month string rejected (min length 1)')) fail();
  if (!expectParseError(setAmount,
    { month: '2026-03', categoryId: '', amount: 100 },
    'empty categoryId rejected (#380: now by UUID format, not min length)')) fail();
  if (!expectParseError(setAmount,
    { month: '2026-03', categoryId: '10000000-0000-4000-8000-000000000001', amount: 'not-a-number' },
    'string amount rejected (must be number)')) fail();
  // Valid minimal input
  if (!expectParseOk(setAmount,
    { month: '2026-03', categoryId: '10000000-0000-4000-8000-000000000001', amount: 50000 },
    'valid setAmount')) fail();

  // ── actual_schedules_create ─────────────────────────────────────────────
  console.log('\n[actual_schedules_create]');

  if (!expectParseError(schedules_create_tool, {}, 'empty input — date is required')) fail();
  if (!expectParseError(schedules_create_tool,
    { date: '2026-1-1' },
    'invalid date format (single-digit month/day)')) fail();
  if (!expectParseError(schedules_create_tool,
    { date: { frequency: 'hourly', start: '2026-01-01', endMode: 'never' } },
    'invalid RecurConfig frequency (hourly not in enum)')) fail();
  if (!expectParseError(schedules_create_tool,
    { date: { frequency: 'monthly', start: '2026-01-01', endMode: 'every_time' } },
    'invalid RecurConfig endMode (every_time not in enum)')) fail();
  if (!expectParseError(schedules_create_tool,
    { date: { start: '2026-01-01', endMode: 'never' } },
    'RecurConfig missing required frequency')) fail();
  if (!expectParseError(schedules_create_tool,
    { date: '2026-04-01', amountOp: 'invalid' },
    'invalid amountOp value')) fail();
  // Valid one-off
  if (!expectParseOk(schedules_create_tool,
    { date: '2026-04-01' },
    'valid one-off schedule (date string only)')) fail();
  // Valid recurring
  if (!expectParseOk(schedules_create_tool,
    { date: { frequency: 'monthly', start: '2026-01-01', endMode: 'never' } },
    'valid recurring schedule (monthly, never ends)')) fail();
  // Valid recurring with endDate
  if (!expectParseOk(schedules_create_tool,
    { date: { frequency: 'weekly', start: '2026-01-01', endMode: 'on_date', endDate: '2026-12-31' }, amount: -5000, amountOp: 'is' },
    'valid recurring with endDate')) fail();

  // ── actual_schedules_update ─────────────────────────────────────────────
  console.log('\n[actual_schedules_update]');

  if (!expectParseError(schedules_update_tool, {}, 'empty input — id is required')) fail();
  if (!expectParseError(schedules_update_tool,
    { id: 'not-a-uuid' },
    'invalid UUID for id')) fail();
  if (!expectParseError(schedules_update_tool,
    { id: '00000000-0000-0000-0000-000000000001', amountOp: 'wrong' },
    'invalid amountOp on update')) fail();
  // Valid — id only (no other fields required on update)
  if (!expectParseOk(schedules_update_tool,
    { id: '00000000-0000-0000-0000-000000000001' },
    'valid update with id only')) fail();
  if (!expectParseOk(schedules_update_tool,
    { id: '00000000-0000-0000-0000-000000000001', name: 'Rent', resetNextDate: true },
    'valid update with name + resetNextDate')) fail();
  // #627: upstream refuses completed and next_date as system-managed, so the strict schema
  // refuses them (and any unknown key) before the write queue, naming the reason.
  const { formatZodError } = await import('../../dist/src/lib/zod-error-format.js');
  for (const key of ['completed', 'next_date']) {
    const r = schedules_update_tool.inputSchema.safeParse({ id: '00000000-0000-0000-0000-000000000001', [key]: key === 'completed' ? true : '2026-01-01' });
    const msg = r.success ? '' : formatZodError(r.error, schedules_update_tool.inputSchema);
    if (r.success || !msg.includes(`unexpected field(s): ${key}`)) {
      console.error(`  ✗ ${key} on update must be refused naming the reason, got: ${r.success ? 'success' : msg}`);
      fail();
    } else {
      console.log(`  ✓ ${key} on update refused: ${msg}`);
    }
  }
  if (!expectParseError(schedules_update_tool,
    { id: '00000000-0000-0000-0000-000000000001', nmae: 'typo' },
    'an unknown key is refused, not silently stripped (#627)')) fail();
  if (!/managed by Actual/.test(schedules_update_tool.description)) {
    console.error('  ✗ the actual_schedules_update description must say completion is managed by Actual (#627)');
    fail();
  }
  if ('completed' in schedules_update_tool.inputSchema.shape) {
    console.error('  ✗ completed must not be advertised on actual_schedules_update (#627)');
    fail();
  }
  // #225: date now accepts a one-off date string OR a typed RecurConfig (shared schema).
  if (!expectParseOk(schedules_update_tool,
    { id: '00000000-0000-0000-0000-000000000001', date: '2026-06-15', resetNextDate: true },
    'valid update with a one-off date string')) fail();
  if (!expectParseOk(schedules_update_tool,
    { id: '00000000-0000-0000-0000-000000000001', date: { frequency: 'monthly', start: '2026-01-01', endMode: 'never', interval: 1 }, resetNextDate: true },
    'valid update with a typed RecurConfig')) fail();
  if (!expectParseError(schedules_update_tool,
    { id: '00000000-0000-0000-0000-000000000001', date: { frequency: 'monthly' } },
    'malformed RecurConfig (missing start) is rejected, not forwarded unshaped (endMode is optional since #478)')) fail();
  if (!expectParseError(schedules_update_tool,
    { id: '00000000-0000-0000-0000-000000000001', date: { frequency: 'fortnightly', start: '2026-01-01', endMode: 'never' } },
    'invalid RecurConfig frequency is rejected')) fail();

  // ── actual_schedules_delete ─────────────────────────────────────────────
  console.log('\n[actual_schedules_delete]');

  if (!expectParseError(schedules_delete_tool, {}, 'empty input — id is required')) fail();
  if (!expectParseError(schedules_delete_tool,
    { id: 'not-a-uuid' },
    'invalid UUID for id')) fail();
  if (!expectParseOk(schedules_delete_tool,
    { id: '00000000-0000-0000-0000-000000000001' },
    'valid delete with correct UUID')) fail();

  // ── actual_budgets_switch ───────────────────────────────────────────────
  console.log('\n[actual_budgets_switch]');

  if (!expectParseError(budgets_switch_tool, {}, 'empty input — budgetName is required')) fail();
  if (!expectParseError(budgets_switch_tool,
    { budgetName: '' },
    'empty string rejected for budgetName')) fail();
  // Non-empty strings are now valid (name-based, not UUID-based)
  if (!expectParseOk(budgets_switch_tool,
    { budgetName: 'Shared Family Account' },
    'plain name string accepted')) fail();
  if (!expectParseOk(budgets_switch_tool,
    { budgetName: 'office' },
    'lowercase partial name accepted')) fail();
  // #293: the character policy moved from .regex() to .refine() so the published
  // JSON Schema carries no \p{...} pattern. These assert the parse-layer policy
  // is unchanged: Unicode names still accepted, #156 bounds still enforced.
  if (!expectParseOk(budgets_switch_tool,
    { budgetName: 'Ménage 2026' },
    'unicode letters/digits accepted (no ASCII-only regression)')) fail();
  if (!expectParseError(budgets_switch_tool,
    { budgetName: 'a'.repeat(121) },
    'over-120-char budgetName rejected (max bound intact)')) fail();
  if (!expectParseError(budgets_switch_tool,
    { budgetName: 'bad\nname' },
    'newline in budgetName rejected (char policy intact)')) fail();
  if (!expectParseError(budgets_switch_tool,
    { budgetName: '../etc/passwd' },
    'path-traversal chars in budgetName rejected')) fail();

  // ── actual_payees_update — category field (regression: must not be rejected by schema) ──
  console.log('\n[actual_payees_update — category field]');

  const VALID_PAYEE_ID = '00000000-0000-0000-0000-000000000001';
  const VALID_CAT_ID   = '00000000-0000-0000-0000-000000000002';

  if (!expectParseOk(payees_update_tool,
    { id: VALID_PAYEE_ID, fields: { category: VALID_CAT_ID } },
    'category UUID accepted')) fail();

  if (!expectParseOk(payees_update_tool,
    { id: VALID_PAYEE_ID, fields: { category: null } },
    'category null accepted (clearing default category)')) fail();

  if (!expectParseOk(payees_update_tool,
    { id: VALID_PAYEE_ID, fields: { name: 'Groceries', category: VALID_CAT_ID } },
    'name + category accepted together')) fail();

  if (!expectParseError(payees_update_tool,
    { id: VALID_PAYEE_ID, fields: { unknownField: 'bad' } },
    'unknown field rejected by strict schema')) fail();

  if (!expectParseError(payees_update_tool,
    { id: VALID_PAYEE_ID, fields: { category: 'not-a-uuid' } },
    'non-UUID category rejected')) fail();

  // ── actual_accounts_create (A2) ───────────────────────────────────────────
  console.log('\n[actual_accounts_create — required name, optional balance must be integer]');
  if (!expectParseError(accounts_create_tool,
    {},
    'missing name rejected')) fail();
  if (!expectParseError(accounts_create_tool,
    { name: '' },
    'empty name rejected (min 1)')) fail();
  if (!expectParseError(accounts_create_tool,
    { name: 'Checking', balance: 50.5 },
    'non-integer balance rejected')) fail();
  if (!expectParseOk(accounts_create_tool,
    { name: 'Checking' },
    'valid name-only accepted')) fail();
  if (!expectParseOk(accounts_create_tool,
    { name: 'Savings', balance: 10000 },
    'valid name + integer balance accepted')) fail();
  // #767: offbudget is accepted AND kept (it used to be stripped silently, creating an on-budget account).
  if (accounts_create_tool.inputSchema.parse({ name: 'Mortgage', offbudget: true }).offbudget !== true) {
    console.log('  \u2717 accounts_create keeps offbudget: true in the parsed input (#767)');
    fail();
  } else {
    console.log('  \u2713 accounts_create keeps offbudget: true in the parsed input (#767)');
  }
  if (!expectParseError(accounts_create_tool,
    { name: 'Mortgage', offbudget: 'yes' },
    'non-boolean offbudget rejected (#767)', /offbudget[\s\S]*boolean/i)) fail();
  // #380: `id` was REMOVED, not tightened, because upstream's api/account-create drops it
  // and mints its own UUID. Pinned so a future "add an optional id back" reintroduces the
  // success-lie (caller's id accepted, different id created) and this goes red first.
  if (!('id' in accounts_create_tool.inputSchema.shape)) {
    console.log('  \u2713 accounts_create publishes no `id` field (#380)');
  } else {
    console.log('  \u2717 accounts_create publishes an `id` upstream ignores (#380)');
    fail();
  }

  // ── actual_accounts_get_balance (A3) ──────────────────────────────────────
  // #380: id is CommonSchemas.accountId (the UUID pattern) now, plus .strict().
  console.log('\n[actual_accounts_get_balance — required non-empty id, strict schema]');
  if (!expectParseError(accounts_get_balance_tool,
    {},
    'missing id rejected')) fail();
  if (!expectParseError(accounts_get_balance_tool,
    { id: '' },
    'empty id rejected (#380: now by UUID format, not min length)')) fail();
  if (!expectParseError(accounts_get_balance_tool,
    { id: '60000000-0000-4000-8000-000000000001', unknownField: 'bad' },
    'unknown field rejected by strict schema')) fail();
  if (!expectParseOk(accounts_get_balance_tool,
    { id: '60000000-0000-4000-8000-000000000001' },
    'valid account UUID accepted (#380: was any non-empty string)')) fail();

  // ── actual_categories_create (C2) ─────────────────────────────────────────
  console.log('\n[actual_categories_create — required name + UUID group_id]');
  const VALID_GROUP_ID = '00000000-0000-0000-0000-000000000001';
  if (!expectParseError(categories_create_tool,
    { group_id: VALID_GROUP_ID },
    'missing name rejected')) fail();
  if (!expectParseError(categories_create_tool,
    { name: 'Food' },
    'missing group_id rejected')) fail();
  if (!expectParseError(categories_create_tool,
    { name: 'Food', group_id: 'not-a-uuid' },
    'non-UUID group_id rejected')) fail();
  if (!expectParseOk(categories_create_tool,
    { name: 'Food', group_id: VALID_GROUP_ID },
    'valid name + UUID group_id accepted')) fail();

  // ── actual_category_groups_create (CG2) ───────────────────────────────────
  console.log('\n[actual_category_groups_create — required non-empty name]');
  if (!expectParseError(category_groups_create_tool,
    {},
    'missing name rejected')) fail();
  if (!expectParseError(category_groups_create_tool,
    { name: '' },
    'empty name rejected (min 1)')) fail();
  if (!expectParseOk(category_groups_create_tool,
    { name: 'Expenses' },
    'valid name accepted')) fail();

  // ── actual_payees_create (P2) ─────────────────────────────────────────────
  console.log('\n[actual_payees_create — required non-empty name]');
  if (!expectParseError(payees_create_tool,
    {},
    'missing name rejected')) fail();
  if (!expectParseError(payees_create_tool,
    { name: '' },
    'empty name rejected (min 1)')) fail();
  if (!expectParseOk(payees_create_tool,
    { name: 'Amazon' },
    'valid name accepted')) fail();

  // ── actual_payees_merge (P3) ──────────────────────────────────────────────
  // #365: targetId and every mergeIds element are CommonSchemas.payeeId (the UUID
  // pattern), so these fixtures must be real UUIDs or a case fails for the wrong reason.
  console.log('\n[actual_payees_merge — required targetId + mergeIds array]');
  if (!expectParseError(payees_merge_tool,
    {},
    'missing both fields rejected')) fail();
  if (!expectParseError(payees_merge_tool,
    { mergeIds: ['22222222-2222-4222-8222-222222222222'] },
    'missing targetId rejected')) fail();
  if (!expectParseError(payees_merge_tool,
    { targetId: '11111111-1111-4111-8111-111111111111' },
    'missing mergeIds rejected')) fail();
  if (!expectParseError(payees_merge_tool,
    { targetId: '11111111-1111-4111-8111-111111111111', mergeIds: 'not-an-array' },
    'string instead of array for mergeIds rejected')) fail();
  if (!expectParseOk(payees_merge_tool,
    { targetId: '11111111-1111-4111-8111-111111111111', mergeIds: ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'] },
    'valid targetId + mergeIds array accepted')) fail();
  // #365: payee ids are the shared UUID schema on both axes now. A non-UUID is rejected
  // at the boundary rather than travelling to the adapter to come back as "not found",
  // and the ARRAY element type is checked too, which a bare string type never did.
  if (!expectParseError(payees_merge_tool,
    { targetId: 'p1', mergeIds: ['22222222-2222-4222-8222-222222222222'] },
    'non-UUID targetId rejected')) fail();
  if (!expectParseError(payees_merge_tool,
    { targetId: '11111111-1111-4111-8111-111111111111', mergeIds: ['22222222-2222-4222-8222-222222222222', 'p3'] },
    'a non-UUID inside mergeIds is rejected')) fail();

  // ── actual_transactions_merge (#514) ──────────────────────────────────────
  console.log('\n[actual_transactions_merge: exactly two DIFFERENT UUID ids]');
  const MA = '11111111-1111-4111-8111-111111111111';
  const MB = '22222222-2222-4222-8222-222222222222';
  const MC = '33333333-3333-4333-8333-333333333333';
  const mergeMsg = (input) => {
    try { transactions_merge_tool.inputSchema.parse(input); return null; } catch (e) { return String(e.message); }
  };
  if (!expectParseError(transactions_merge_tool, {}, 'missing ids rejected')) fail();
  if (!expectParseError(transactions_merge_tool, { ids: [MA] }, 'one id rejected')) fail();
  if (!expectParseError(transactions_merge_tool, { ids: [MA, MB, MC] }, 'three ids rejected')) fail();
  if (!expectParseError(transactions_merge_tool, { ids: [MA, 'not-a-uuid'] }, 'non-UUID id rejected')) fail();
  if (!expectParseError(transactions_merge_tool, { ids: [MA, MA] }, 'the same id twice rejected')) fail();
  if (!(mergeMsg({ ids: [MA, MA] }) || '').includes('ids must be two DIFFERENT transaction ids')) {
    console.error('  FAIL: same-id message is not actionable'); fail();
  } else console.log('  ✓ same-id message says ids must be two DIFFERENT transaction ids');
  if (!(mergeMsg({ ids: [MA, 'not-a-uuid'] }) || '').includes('Invalid transaction ID format')) {
    console.error('  FAIL: non-UUID message does not name the format'); fail();
  } else console.log('  ✓ non-UUID message names the expected format');
  if (!expectParseOk(transactions_merge_tool, { ids: [MA, MB] }, 'two distinct UUIDs accepted')) fail();

  // ── actual_get_id_by_name (Q1) ────────────────────────────────────────────
  console.log('\n[actual_get_id_by_name — required type enum + non-empty name]');
  if (!expectParseError(get_id_by_name_tool,
    {},
    'missing both fields rejected')) fail();
  if (!expectParseError(get_id_by_name_tool,
    { type: 'invoices', name: 'Cash' },
    'invalid type enum rejected')) fail();
  if (!expectParseError(get_id_by_name_tool,
    { name: 'Cash' },
    'missing type rejected')) fail();
  if (!expectParseError(get_id_by_name_tool,
    { type: 'accounts' },
    'missing name rejected')) fail();
  if (!expectParseError(get_id_by_name_tool,
    { type: 'accounts', name: '' },
    'empty name rejected (min 1)')) fail();
  if (!expectParseOk(get_id_by_name_tool,
    { type: 'accounts', name: 'Cash' },
    'valid accounts + name accepted')) fail();
  if (!expectParseOk(get_id_by_name_tool,
    { type: 'payees', name: 'Amazon' },
    'valid payees + name accepted')) fail();

  // ── actual_rules_update (R2) ──────────────────────────────────────────────
  // Schema: id: z.string() (required, no UUID check), fields: z.object({...}) (required)
  console.log('\n[actual_rules_update — required id string + fields object]');
  if (!expectParseError(rules_update_tool,
    {},
    'missing both id and fields rejected')) fail();
  if (!expectParseError(rules_update_tool,
    { id: '30000000-0000-4000-8000-000000000001' },
    'missing fields rejected')) fail();
  if (!expectParseError(rules_update_tool,
    { fields: {} },
    'missing id rejected')) fail();
  if (!expectParseError(rules_update_tool,
    { id: '30000000-0000-4000-8000-000000000001', fields: { stage: 'invalid-stage' } },
    'invalid stage enum in fields rejected')) fail();
  if (!expectParseOk(rules_update_tool,
    { id: '30000000-0000-4000-8000-000000000001', fields: {} },
    'valid id + empty fields object accepted')) fail();
  if (!expectParseOk(rules_update_tool,
    { id: '30000000-0000-4000-8000-000000000001', fields: { stage: 'pre' } },
    'valid id + stage=pre accepted')) fail();

  // ── actual_transactions_create (T1) ───────────────────────────────────────
  console.log('\n[actual_transactions_create — required UUID account + YYYY-MM-DD date + integer amount]');
  const VALID_ACCT_ID = '00000000-0000-0000-0000-000000000001';
  if (!expectParseError(transactions_create_tool,
    {},
    'missing all required fields rejected')) fail();
  if (!expectParseError(transactions_create_tool,
    { date: '2026-01-01', amount: -1000 },
    'missing account rejected')) fail();
  if (!expectParseError(transactions_create_tool,
    { account: VALID_ACCT_ID, amount: -1000 },
    'missing date rejected')) fail();
  if (!expectParseError(transactions_create_tool,
    { account: VALID_ACCT_ID, date: '2026-01-01' },
    'missing amount rejected')) fail();
  if (!expectParseError(transactions_create_tool,
    { account: VALID_ACCT_ID, date: '2026/01/01', amount: -1000 },
    'wrong date format (slash-separated) rejected')) fail();
  if (!expectParseError(transactions_create_tool,
    { account: 'not-a-uuid', date: '2026-01-01', amount: -1000 },
    'non-UUID account rejected')) fail();
  if (!expectParseError(transactions_create_tool,
    { account: VALID_ACCT_ID, date: '2026-01-01', amount: 50.5 },
    'non-integer (decimal) amount rejected')) fail();
  if (!expectParseOk(transactions_create_tool,
    { account: VALID_ACCT_ID, date: '2026-01-01', amount: -1000 },
    'valid expense transaction accepted')) fail();
  if (!expectParseOk(transactions_create_tool,
    { account: VALID_ACCT_ID, date: '2026-01-01', amount: 5000 },
    'valid income transaction accepted')) fail();

  // ── actual_transactions_uncategorized (cases 7–16) ───────────────────────
  console.log('\n[actual_transactions_uncategorized — schema validation]');
  // actual_transactions_update: the id is REQUIRED (#380).
  //
  // This is the regression test for a live success-lie. The id was `.optional()` with the
  // describe "optional for smoke tests, required for actual usage", and the handler did
  // `if (!input.id) return { success: true }`, so a call with no id reported SUCCESS and
  // wrote nothing. A model that omitted the id was told its edit had landed. Reproduced
  // before the fix: zero raw writes, `{"success":true}`.
  console.log('\n[actual_transactions_update: #380 required id]');
  {
    const txn_update_tool = await import('../../dist/src/tools/transactions_update.js').then(m => m.default);
    if (!expectParseError(txn_update_tool,
      { fields: { notes: 'x' } },
      '#380: missing id rejected (was: reported success and wrote nothing)')) fail();
    if (!expectParseError(txn_update_tool,
      { id: 'not-a-uuid', fields: { notes: 'x' } },
      '#380: non-UUID id rejected at the schema')) fail();
    if (!expectParseOk(txn_update_tool,
      { id: '50000000-0000-4000-8000-000000000001', fields: { notes: 'x' } },
      'valid id + fields accepted')) fail();
  }

  // #746: transfer_id is not an update field. `transfer_id: null` on a transfer side wrote a second
  // mirror row upstream (duplicated money, reported as success). The legacy `fields` object is
  // strict, so the key is refused with the text a client sees, and so is any other unknown key
  // (it used to be stripped silently, which would have turned the refusal into a no-op success).
  console.log('\n[actual_transactions_update: #746 transfer_id and unknown keys refused]');
  {
    const { formatZodError } = await import('../../dist/src/lib/zod-error-format.js');
    const txn_update_tool = await import('../../dist/src/tools/transactions_update.js').then(m => m.default);
    const id = '50000000-0000-4000-8000-000000000001';
    const shown = (input) => {
      try { txn_update_tool.inputSchema.parse(input); return null; } catch (e) { return formatZodError(e, txn_update_tool.inputSchema); }
    };
    for (const [label, input, key] of [
      ['transfer_id null', { id, fields: { transfer_id: null } }, 'transfer_id'],
      ['transfer_id string', { id, fields: { transfer_id: id, notes: 'x' } }, 'transfer_id'],
      ['an unknown key', { id, fields: { bogus: 1, notes: 'x' } }, 'bogus'],
    ]) {
      const text = shown(input);
      if (!text || !text.includes(`unexpected field(s): ${key}`)) { console.error(`  FAIL [#746 ${label}]: ${text}`); fail(); }
      else console.log(`  ✓ [#746 ${label}] refused: ${text}`);
    }
    if (!expectParseOk(txn_update_tool,
      { id, fields: { account: id, date: '2026-01-01', amount: 1, payee: null, payee_name: 'x', imported_payee: 'x', category: null, notes: 'x', imported_id: 'x', cleared: true, reconciled: false, subtransactions: [{ amount: 1 }] } },
      '#746: the twelve remaining keys are still accepted (account, date and amount cannot be null since #814)')) fail();
  }

  const uncategorized_tool = await import('../../dist/src/tools/transactions_uncategorized.js').then(m => m.default);

  // Case 7: invalid startDate format
  if (!expectParseError(uncategorized_tool,
    { startDate: '2024/01/01' },
    'invalid startDate format (slash-separated) rejected')) fail();

  // Case 8, INVERTED by #388: a non-UUID accountId is now ACCEPTED BY THE SCHEMA on purpose.
  //
  // This field is an OPTIONAL FILTER, and #380's sweep gave it `CommonSchemas.accountId` along
  // with the required lookup ids. Under that schema a caller passing an account NAME got
  // "Invalid uuid" and no way to learn the id, while the other eleven optional filters resolved
  // the name and answered with it. Rejecting at the schema is what makes the better answer
  // impossible: the handler never runs. So the schema is permissive HERE and the refusal happens
  // in the handler, via adapter.resolveFilterId.
  //
  // The refusal itself is pinned by tests/unit/filter_id_tool_wiring.test.js, which calls this
  // tool with a name and requires a typed refusal naming the id. Do not "restore" the strict
  // schema without deleting that, or the tool will reject before it can help.
  if (!expectParseOk(uncategorized_tool,
    { accountId: 'not-a-uuid' },
    '#388: non-UUID accountId accepted by the schema so the handler can resolve it')) fail();

  // Case 9: invalid limit type (string instead of number)
  if (!expectParseError(uncategorized_tool,
    { limit: 'ten' },
    'string limit rejected (must be number)')) fail();

  // Case 10: limit below min (0)
  if (!expectParseError(uncategorized_tool,
    { limit: 0 },
    'limit:0 rejected (min is 1)')) fail();

  // Case 11: limit above max (1001)
  if (!expectParseError(uncategorized_tool,
    { limit: 1001 },
    'limit:1001 rejected (max is 1000)')) fail();

  // Case 12: limit non-integer (float)
  if (!expectParseError(uncategorized_tool,
    { limit: 1.5 },
    'limit:1.5 rejected (must be integer)')) fail();

  // Case 13: offset negative
  if (!expectParseError(uncategorized_tool,
    { offset: -1 },
    'offset:-1 rejected (min is 0)')) fail();

  // Case 14: includeTransactions wrong type
  if (!expectParseError(uncategorized_tool,
    { includeTransactions: 'yes' },
    'includeTransactions:"yes" rejected (must be boolean)')) fail();

  // Case 15: startDate invalid format (MM/DD/YYYY)
  if (!expectParseError(uncategorized_tool,
    { startDate: '01/31/2024' },
    'startDate in MM/DD/YYYY format rejected')) fail();

  // Case 16, INVERTED by #388 for the reason at case 8. This shape is the exact one that
  // motivated it: a caller passing the account's NAME.
  if (!expectParseOk(uncategorized_tool,
    { accountId: 'my-account-name' },
    '#388: an account NAME reaches the handler, which refuses it with the id it resolves to')) fail();

  // Valid: all fields omitted (uses defaults)
  if (!expectParseOk(uncategorized_tool,
    {},
    'empty input accepted (all fields optional)')) fail();

  // Valid: with a proper UUID accountId
  if (!expectParseOk(uncategorized_tool,
    { accountId: '00000000-0000-0000-0000-000000000001' },
    'valid UUID accountId accepted')) fail();

  // Valid: includeTransactions with limit and offset
  if (!expectParseOk(uncategorized_tool,
    { includeTransactions: true, limit: 50, offset: 100 },
    'includeTransactions:true with valid limit/offset accepted')) fail();

  // ── actual_tags_create ──────────────────────────────────────────────────
  console.log('\n[actual_tags_create -- schema validation]');
  const tags_create_tool = await import('../../dist/src/tools/tags_create.js').then(m => m.default);

  if (!expectParseError(tags_create_tool, {}, 'empty input -- missing tag field')) fail();
  if (!expectParseError(tags_create_tool, { tag: '' }, 'empty tag string rejected')) fail();
  if (!expectParseOk(tags_create_tool, { tag: 'groceries' }, 'minimal valid input accepted')) fail();
  if (!expectParseOk(tags_create_tool,
    { tag: 'groceries', color: '#33aa33', description: 'food' },
    'full input accepted')) fail();

  // ── actual_dashboard_widgets_list (#706) ───────────────────────────────
  console.log('\n[actual_dashboard_widgets_list -- schema validation]');
  const dashboard_widgets_tool = await import('../../dist/src/tools/dashboard_widgets_list.js').then(m => m.default);
  if (!expectParseOk(dashboard_widgets_tool, {}, 'no page_id accepted')) fail();
  if (!expectParseOk(dashboard_widgets_tool, { page_id: '60000000-0000-4000-8000-000000000001' }, 'a UUID page_id accepted')) fail();
  if (!expectParseError(dashboard_widgets_tool, { page_id: 'not-an-id' }, 'malformed page_id rejected', /Invalid dashboard page ID format \(expected UUID\)/)) fail();
  if (!expectParseError(dashboard_widgets_tool, { page_id: '' }, 'empty page_id rejected', /Invalid dashboard page ID format/)) fail();

  // ── dashboard page writers (#707) ──────────────────────────────────────
  console.log('\n[dashboard pages -- schema validation]');
  const dp_create = await import('../../dist/src/tools/dashboard_pages_create.js').then(m => m.default);
  const dp_rename = await import('../../dist/src/tools/dashboard_pages_rename.js').then(m => m.default);
  const dp_delete = await import('../../dist/src/tools/dashboard_pages_delete.js').then(m => m.default);
  const dp_reset = await import('../../dist/src/tools/dashboard_pages_reset.js').then(m => m.default);
  const DP_ID = '60000000-0000-4000-8000-000000000001';
  if (!expectParseOk(dp_create, { name: 'Yearly' }, 'create: a name accepted')) fail();
  if (!expectParseError(dp_create, {}, 'create: name required', /"name"[\s\S]*received undefined/)) fail();
  if (!expectParseError(dp_create, { name: '' }, 'create: empty name rejected', /Name cannot be empty/)) fail();
  if (!expectParseOk(dp_rename, { page_id: DP_ID, name: 'New' }, 'rename: page_id and name accepted')) fail();
  if (!expectParseError(dp_rename, { page_id: DP_ID }, 'rename: name required', /"name"[\s\S]*received undefined/)) fail();
  if (!expectParseError(dp_rename, { page_id: 'not-an-id', name: 'x' }, 'rename: malformed page_id rejected', /Invalid dashboard page ID format/)) fail();
  if (!expectParseOk(dp_delete, { page_id: DP_ID }, 'delete: page_id accepted')) fail();
  if (!expectParseError(dp_delete, {}, 'delete: page_id required', /"page_id"[\s\S]*received undefined/)) fail();
  if (!expectParseOk(dp_reset, { page_id: DP_ID }, 'reset: page_id accepted')) fail();
  if (!expectParseError(dp_reset, { page_id: 'x' }, 'reset: malformed page_id rejected', /Invalid dashboard page ID format/)) fail();

  // ── dashboard widget and layout writers (#708) ─────────────────────────
  console.log('\n[dashboard widgets and layout -- schema validation]');
  const dw_add = await import('../../dist/src/tools/dashboard_widgets_add.js').then(m => m.default);
  const dw_update = await import('../../dist/src/tools/dashboard_widgets_update.js').then(m => m.default);
  const dw_remove = await import('../../dist/src/tools/dashboard_widgets_remove.js').then(m => m.default);
  const dw_copy = await import('../../dist/src/tools/dashboard_widgets_copy.js').then(m => m.default);
  const dl_update = await import('../../dist/src/tools/dashboard_layout_update.js').then(m => m.default);
  const DW_ID = '60000000-0000-4000-8000-000000000002';
  if (!expectParseOk(dw_add, { page_id: DP_ID, widget_type: 'net-worth-card' }, 'add: page_id and widget_type accepted')) fail();
  if (!expectParseError(dw_add, { page_id: DP_ID, widget_type: 'bogus-card' }, 'add: unknown widget_type rejected', /Invalid option: expected one of/)) fail();
  if (!expectParseError(dw_add, { page_id: DP_ID, widget_type: 'net-worth-card', widget_id: DW_ID }, 'add: a caller widget_id rejected', /Unrecognized key[\s\S]*widget_id/)) fail();
  if (!expectParseError(dw_add, { page_id: DP_ID, widget_type: 'net-worth-card', x: 2 }, 'add: x without y rejected', /x and y/)) fail();
  if (!expectParseError(dw_add, { page_id: DP_ID, widget_type: 'net-worth-card', x: 10 }, 'add: x without y and width omitted rejected', /x and y: give both, or neither/)) fail();
  if (!expectParseError(dw_add, { page_id: DP_ID, widget_type: 'net-worth-card', x: 10, y: 0 }, 'add: x + default width over 12 rejected', /x \+ width must be at most 12/)) fail();
  if (!expectParseError(dw_add, { page_id: DP_ID, widget_type: 'markdown-card', meta: {} }, 'add: markdown-card needs meta.content', /meta\.content is required for markdown-card/)) fail();
  if (!expectParseOk(dw_update, { widget_id: DW_ID, meta: { a: 1 } }, 'update: widget_id and meta accepted')) fail();
  if (!expectParseOk(dw_update, { widget_id: DW_ID, meta: null }, 'update: null meta accepted')) fail();
  if (!expectParseError(dw_update, { widget_id: 'x', meta: {} }, 'update: malformed widget_id rejected', /Invalid dashboard widget ID format/)) fail();
  if (!expectParseError(dw_update, { widget_id: DW_ID, meta: { a: 1 }, type: 'x' }, 'update: type cannot change', /Unrecognized key[\s\S]*type/)) fail();
  if (!expectParseOk(dw_remove, { widget_id: DW_ID }, 'remove: widget_id accepted')) fail();
  if (!expectParseError(dw_remove, {}, 'remove: widget_id required', /"widget_id"[\s\S]*received undefined/)) fail();
  if (!expectParseOk(dw_copy, { widget_id: DW_ID, page_id: DP_ID }, 'copy: widget_id and page_id accepted')) fail();
  if (!expectParseError(dw_copy, { widget_id: DW_ID }, 'copy: page_id required', /"page_id"[\s\S]*received undefined/)) fail();
  const DL_ENTRY = { widget_id: DW_ID, x: 0, y: 0, width: 4, height: 2 };
  if (!expectParseOk(dl_update, { page_id: DP_ID, layout: [DL_ENTRY] }, 'layout: one entry accepted')) fail();
  if (!expectParseError(dl_update, { page_id: DP_ID, layout: [] }, 'layout: empty list rejected', /layout needs at least one entry/)) fail();
  if (!expectParseError(dl_update, { page_id: DP_ID, layout: [DL_ENTRY, DL_ENTRY] }, 'layout: a repeated widget_id rejected', /listed twice/)) fail();
  if (!expectParseError(dl_update, { page_id: DP_ID, layout: [{ widget_id: DW_ID, x: 0, y: 0, width: 4 }] }, 'layout: a missing height rejected', /"height"[\s\S]*received undefined/)) fail();
  if (!expectParseError(dl_update, { page_id: DP_ID, layout: [{ ...DL_ENTRY, type: 'x' }] }, 'layout: an extra key rejected', /Unrecognized key[\s\S]*type/)) fail();

  // ── actual_tags_update ──────────────────────────────────────────────────
  console.log('\n[actual_tags_update -- schema validation]');
  const tags_update_tool = await import('../../dist/src/tools/tags_update.js').then(m => m.default);

  const VALID_TAG_UUID = '00000000-0000-0000-0000-0000000000aa';
  if (!expectParseError(tags_update_tool, {}, 'empty input -- missing id')) fail();
  if (!expectParseError(tags_update_tool,
    { id: 'not-a-uuid', tag: 'food' },
    'non-UUID id rejected')) fail();
  if (!expectParseError(tags_update_tool,
    { id: VALID_TAG_UUID },
    'no mutable fields -- refine rejects')) fail();
  if (!expectParseError(tags_update_tool,
    { id: VALID_TAG_UUID, tag: '' },
    'empty tag string rejected even when id present')) fail();
  if (!expectParseOk(tags_update_tool,
    { id: VALID_TAG_UUID, tag: 'food' },
    'valid update with tag accepted')) fail();
  if (!expectParseOk(tags_update_tool,
    { id: VALID_TAG_UUID, color: '#112233' },
    'valid update with only color accepted')) fail();
  if (!expectParseOk(tags_update_tool,
    { id: VALID_TAG_UUID, description: 'new desc' },
    'valid update with only description accepted')) fail();

  // ── actual_tags_delete ──────────────────────────────────────────────────
  console.log('\n[actual_tags_delete -- schema validation]');
  const tags_delete_tool = await import('../../dist/src/tools/tags_delete.js').then(m => m.default);

  if (!expectParseError(tags_delete_tool, {}, 'empty input -- missing id')) fail();
  if (!expectParseError(tags_delete_tool, { id: 'not-a-uuid' }, 'non-UUID id rejected')) fail();
  if (!expectParseError(tags_delete_tool, { id: '' }, 'empty string id rejected')) fail();
  if (!expectParseOk(tags_delete_tool, { id: VALID_TAG_UUID }, 'valid UUID id accepted')) fail();

  // ── actual_notes_get ────────────────────────────────────────────────────
  console.log('\n[actual_notes_get -- schema validation]');
  const notes_get_tool = await import('../../dist/src/tools/notes_get.js').then(m => m.default);

  if (!expectParseError(notes_get_tool, {}, 'empty input -- missing id')) fail();
  if (!expectParseError(notes_get_tool, { id: '' }, 'empty string id rejected')) fail();
  if (!expectParseOk(notes_get_tool, { id: '00000000-0000-0000-0000-000000000001' }, 'UUID id accepted')) fail();
  if (!expectParseOk(notes_get_tool, { id: 'budget-2026-01' }, 'budget-YYYY-MM id accepted')) fail();

  // ── actual_notes_update ─────────────────────────────────────────────────
  console.log('\n[actual_notes_update -- schema validation]');
  const notes_update_tool = await import('../../dist/src/tools/notes_update.js').then(m => m.default);

  if (!expectParseError(notes_update_tool, {}, 'empty input -- missing id and note')) fail();
  if (!expectParseError(notes_update_tool, { id: '00000000-0000-0000-0000-000000000001' }, 'missing note rejected')) fail();
  if (!expectParseError(notes_update_tool, { id: '', note: 'x' }, 'empty id rejected')) fail();
  if (!expectParseOk(notes_update_tool,
    { id: '00000000-0000-0000-0000-000000000001', note: 'hello' },
    'valid UUID id with note accepted')) fail();
  if (!expectParseOk(notes_update_tool,
    { id: '00000000-0000-0000-0000-000000000001', note: '' },
    'empty string note (clear) accepted')) fail();
  if (!expectParseOk(notes_update_tool,
    { id: 'budget-2026-01', note: '#template 250' },
    'budget-YYYY-MM id with note accepted')) fail();

  // ── actual_entities_search (#204) ───────────────────────────────────────
  console.log('\n[actual_entities_search]');

  if (!expectParseError(entities_search_tool, { type: 'payees' }, 'missing query')) fail();
  if (!expectParseError(entities_search_tool, { type: 'payees', query: '' }, 'empty query string')) fail();
  if (!expectParseError(entities_search_tool, { type: 'payees', query: [] }, 'empty query array')) fail();
  if (!expectParseError(entities_search_tool, { type: 'foo', query: 'x' }, 'unknown entity type')) fail();
  if (!expectParseError(entities_search_tool, { type: 'payees', query: 'x', matchType: 'regex' },
    'regex matchType rejected (out of scope)')) fail();
  if (!expectParseError(entities_search_tool, { type: 'payees', query: 'x', limit: 0 }, 'limit below 1')) fail();
  if (!expectParseError(entities_search_tool, { type: 'payees', query: 'x', limit: 101 }, 'limit above 100')) fail();
  if (!expectParseOk(entities_search_tool, { type: 'payees', query: 'amazon' }, 'valid: defaults applied')) fail();
  if (!expectParseOk(entities_search_tool, { type: 'categories', query: ['gro', 'rent'], matchType: 'fuzzy', limit: 5 },
    'valid: multi-pattern fuzzy with limit')) fail();

  // ─── summary ─────────────────────────────────────────────────────────────
  console.log('');
  if (failures > 0) {
    console.error(`${failures} schema validation test(s) FAILED`);
    process.exit(2);
  }
  console.log('All schema validation tests passed');
  process.exit(0);
})();
