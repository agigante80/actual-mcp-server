// Stub required env vars so the test runs offline (adapter is monkeypatched below;
// real connection is never attempted). Real vars take precedence if already set.
process.env.ACTUAL_SERVER_URL = process.env.ACTUAL_SERVER_URL ?? 'http://localhost:5006';
process.env.ACTUAL_BUDGET_SYNC_ID = process.env.ACTUAL_BUDGET_SYNC_ID ?? '00000000-0000-0000-0000-000000000000';
process.env.ACTUAL_PASSWORD = process.env.ACTUAL_PASSWORD ?? 'stub-password-for-unit-test';
// #332: actual_budgets_export writes a real file. Point it at a throwaway temp
// directory so the smoke run never creates ./actual-data/exports in the repo.
process.env.ACTUAL_EXPORT_DIR =
  process.env.ACTUAL_EXPORT_DIR ?? (await import('node:path')).join((await import('node:os')).tmpdir(), 'amcp-smoke-exports');

console.log('Running generated tools smoke tests');

(async () => {
  // Tools that bypass the adapter facade (#142 migrations and #141's
  // budgets_transfer pattern) destructure raw `@actual-app/api` functions at
  // module init. Stub the api singleton BEFORE importing tools so those
  // captured references resolve to predictable values.
  const apiMod = await import('@actual-app/api');
  const apiDefault = (apiMod.default || apiMod);
  apiDefault.sync = async () => {};
  // #371: accounts_close, accounts_reopen and budgets_hold_for_next_month used to reach the raw
  // api directly and needed faithful raw fakes here. Their guards now live in the adapter,
  // which this harness stubs wholesale, so the raw fakes are gone and the adapter stubs
  // below carry the contract instead. See stubResponses for the shapes they must return.
  apiDefault.getRules = async () => [{ id: '30000000-0000-4000-8000-000000000001', conditions: [] }];
  apiDefault.createRule = async () => 'rule-new';
  apiDefault.updateRule = async () => {};
  apiDefault.deleteRule = async () => {};
  apiDefault.getCategoryGroups = async () => [{ id: '20000000-0000-4000-8000-000000000001', name: 'Expenses' }];
  apiDefault.deleteCategoryGroup = async () => {};
  apiDefault.getSchedules = async () => [{ id: '00000000-0000-0000-0000-000000000099' }];
  apiDefault.deleteSchedule = async () => {};
  apiDefault.deletePayee = async () => {};
  apiDefault.getTags = async () => [{ id: '00000000-0000-0000-0000-0000000000aa', tag: 'groceries' }];
  apiDefault.getDashboardPages = async () => [{ id: '00000000-0000-4000-8000-0000000000d1', name: 'Main', sort_order: 16384, tombstone: false }, { id: '00000000-0000-4000-8000-0000000000d3', name: 'Second', sort_order: 32768, tombstone: false }];
  apiDefault.getDashboardWidgets = async () => [{ id: '00000000-0000-4000-8000-0000000000d5', type: 'net-worth-card', dashboard_page_id: '00000000-0000-4000-8000-0000000000d1', x: 0, y: 0, width: 4, height: 2, meta: {}, tombstone: false }];
  apiDefault.addDashboardWidget = async () => {};
  apiDefault.updateDashboardWidget = async () => {};
  apiDefault.removeDashboardWidget = async () => {};
  apiDefault.copyDashboardWidget = async () => {};
  apiDefault.updateDashboard = async () => {};
  apiDefault.createDashboardPage = async () => '00000000-0000-4000-8000-0000000000d2';
  apiDefault.renameDashboardPage = async () => {};
  apiDefault.deleteDashboardPage = async () => {};
  apiDefault.resetDashboard = async () => {};
  // #429 account groups
  apiDefault.getAccountGroups = async () => [{ id: '00000000-0000-0000-0000-0000000000bb', name: 'Savings', sort_order: 0 }];
  apiDefault.createAccountGroup = async () => '00000000-0000-0000-0000-0000000000bb';
  apiDefault.updateAccountGroup = async () => undefined;
  apiDefault.deleteAccountGroup = async () => undefined;
  apiDefault.createTag = async () => 'tag-new';
  apiDefault.updateTag = async () => {};
  apiDefault.deleteTag = async () => {};
  apiDefault.getNote = async () => ({ id: '00000000-0000-0000-0000-0000000000ab', note: 'hi' });
  apiDefault.updateNote = async () => {};

  const toolsIndex = await import('../../dist/src/tools/index.js');
  const adapterMod = await import('../../dist/src/lib/actual-adapter.js');
  // #483: server_info reports the publication policy, which fails closed until initialize()
  // has resolved it. Production resolves it at startup; this harness calls tools directly.
  await (await import('../../dist/src/actualToolsManager.js')).default.initialize();

  // Simple monkeypatch map: for any adapter function we'll return a predictable value
  const stubResponses = {
    getAccounts: [{ id: 'a1', name: 'Cash' }],
    getAccountsWithBalances: [{ id: 'a1', name: 'Cash', balance_current: 12345 }],
    addTransactions: ['t1'],
    importTransactions: { added: ['t2'], updated: [], errors: [] },
    getTransactions: [{ id: 't1', amount: 100 }],
    // #424/#425: the financial-analysis tools read one snapshot. Minimal valid shape, with the
    // #425 balance/counterpart fields so actual_account_flow_summary reconciles (0 - 0 = 0).
    getFinancialAnalysisSnapshot: {
      transactions: [{ id: 't1', date: '2025-01-10', amount: -100, account: 'a1', category: 'c1' }],
      transferCounterparts: [],
      accounts: [{ id: 'a1', name: 'Cash' }],
      categories: [{ id: 'c1', name: 'Food', group: 'g1' }],
      categoryGroups: [{ id: 'g1', name: 'Expenses' }],
      payees: [{ id: 'p1', name: 'Kroger' }],
      openingBalances: { a1: 0 },
      closingBalances: { a1: -100 },
    },
    getCategories: [{ id: 'c1', name: 'Food' }],
    getCategoryGroups: [{ id: '20000000-0000-4000-8000-000000000001', name: 'Expenses' }],
    createCategory: 'c-new',
    deleteCategory: null,
    updateCategory: null,
    createCategoryGroup: 'grp-new',
    deleteCategoryGroup: null,
    updateCategoryGroup: null,
    getPayees: [{ id: 'p1', name: 'Kroger' }, { id: '40000000-0000-4000-8000-000000000001', name: 'Rules Payee' }], // #818: the payee_rules_get fixture id must exist, an unknown payee is refused
    getCommonPayees: [{ id: 'p1', name: 'Kroger' }],
    getPayeeRules: [{ id: '30000000-0000-4000-8000-000000000001', conditions: [] }],
    createPayee: 'p-new',
    deletePayee: null,
    updatePayee: null,
    // #356: the adapter reports which ids it merged, so the stub must model that
    // contract. Returning null here would only prove the tool tolerates a stub that
    // does not match the code it stands in for.
    mergePayees: ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'],
    getRules: [{ id: '30000000-0000-4000-8000-000000000001', conditions: [] }],
    createRule: 'rule-new',
    // #485: createRulesBatch returns the per-item verdicts (original indices); the tool adds the counts.
    createRulesBatch: {
      succeeded: [{ index: 0, id: 'rule-new' }],
      failed: [],
    },
    deleteRule: null,
    updateRule: null,
    // #376: rules_create_or_update calls adapter.upsertRule now (the read-match-write
    // cycle moved out of the tool). Its contract is { id, created }, and the tool returns
    // that object verbatim, so a bare null here would not stand in for the real code.
    upsertRule: { id: 'rule-upserted', created: true },
    getBudgetMonths: ['2025-12'],
    getBudgetMonth: { 
      month: '2025-12', 
      categoryGroups: [
        { 
          id: '20000000-0000-4000-8000-000000000001', 
          name: 'Test Group',
          categories: [
            { id: '10000000-0000-4000-8000-000000000001', name: 'Category 1', budgeted: 1000 },
            { id: '10000000-0000-4000-8000-000000000002', name: 'Category 2', budgeted: 500 }
          ]
        }
      ]
    },
    setBudgetAmount: null,
    setBudgetCarryover: null,
    // #371: holdBudgetForNextMonth returns the amount ACTUALLY held. The smoke example asks
    // for 10000, so returning that models a hold that was granted in full.
    holdBudgetForNextMonth: 10000,
    resetBudgetHold: null,
    // #516: setBudgetBatch returns the per-item verdicts; the tool adds the counts.
    setBudgetBatch: {
      succeeded: [{ index: 0, month: '2025-12', categoryId: '10000000-0000-4000-8000-000000000001' }],
      failed: [],
    },
    createAccount: 'acct-new',
    updateAccount: null,
    deleteAccount: { detachedTransfers: 0 },
    // #371: closeAccount reports WHICH outcome happened; a bare null would make the tool
    // dereference `.name` on nothing.
    closeAccount: { outcome: 'closed', name: 'Cash' },
    // #369 item 5: reopenAccount reports WHICH outcome happened too, now that an
    // already-open account is a reported non-change rather than a redundant CRDT write.
    // A bare null would make the tool dereference `.outcome` on nothing.
    reopenAccount: { outcome: 'reopened', name: 'Cash' },
    getAccountBalance: 12345,
    deleteTransaction: null,
    mergeTransactions: { keptId: '22222222-2222-4222-8222-222222222222', deletedId: '11111111-1111-4111-8111-111111111111' },
    updateTransaction: null,
    updateTransactionBatch: { succeeded: [{ id: '00000000-0000-0000-0000-000000000001' }], failed: [] },
    // #305: is_parent + amount let the transactions_update split example pass the
    // adapter pre-flight (an existing split of -300). Extra fields are harmless to
    // actual_query_run and the #212 existence checks (they only read row count).
    runQuery: [{ id: 'result1', value: 100, is_parent: true, amount: -300 }],
    // #548: runBankSync reports what it imported; the tool caps and counts each list.
    runBankSync: { newTransactions: ['t1'], matchedTransactions: [], updatedAccounts: ['acct_1'] },
    getBudgets: [{ name: 'My Budget', cloudFileId: '00000000-0000-0000-0000-000000000001', hasKey: false, state: 'remote' }],
    switchBudget: { name: 'My Budget', syncId: '00000000-0000-0000-0000-000000000001', serverUrl: 'http://localhost:5006' },
    getBudgetRegistry: [{ name: 'My Budget', syncId: '00000000-0000-0000-0000-000000000001', serverUrl: 'http://localhost:5006', hasEncryption: false }],
    getIDByName: '00000000-0000-0000-0000-000000000001',
    getServerVersion: { version: '26.2.1' },
    getSchedules: [{ id: '00000000-0000-0000-0000-000000000099', name: 'Rent', next_date: '2026-04-01' }],
    createSchedule: '00000000-0000-0000-0000-000000000099',
    updateSchedule: null,
    deleteSchedule: null,
    getScheduleDates: { schedule_id: '00000000-0000-0000-0000-000000000099', name: 'Rent', dates: ['2026-04-01'], count: 1, truncated: false },
    createTransfer: { success: true, from_id: '00000000-0000-0000-0000-000000000003', to_id: null },
    getTags: [{ id: '00000000-0000-0000-0000-0000000000aa', tag: 'groceries' }],
    getDashboardPages: [{ id: '00000000-0000-4000-8000-0000000000d1', name: 'Main', sort_order: 16384 }],
    getDashboardWidgets: [{ id: '00000000-0000-4000-8000-0000000000d5', type: 'net-worth-card', dashboard_page_id: '00000000-0000-4000-8000-0000000000d1', x: 0, y: 0, width: 4, height: 2, meta: {} }],
    addDashboardWidget: '00000000-0000-4000-8000-0000000000d6',
    updateDashboardWidget: undefined,
    removeDashboardWidget: undefined,
    copyDashboardWidget: undefined,
    updateDashboardLayout: undefined,
    createDashboardPage: '00000000-0000-4000-8000-0000000000d2',
    renameDashboardPage: undefined,
    deleteDashboardPage: undefined,
    resetDashboardPage: undefined,
    getAccountGroups: [{ id: '00000000-0000-0000-0000-0000000000bb', name: 'Savings', sort_order: 0 }],
    createAccountGroup: '00000000-0000-0000-0000-0000000000bb',
    updateAccountGroup: undefined,
    deleteAccountGroup: undefined,
    createTag: 'tag-new',
    updateTag: null,
    deleteTag: null,
    getNote: { id: '00000000-0000-0000-0000-0000000000ab', note: 'hi' },
    // experimental budget_automations read (#840): a note-managed category with one directive line
    getCategoryAutomations: { categoryId: '00000000-0000-4000-8000-000000000001', source: 'notes', noteDirectives: ['#template 50'], cleanup: [] },
    // experimental budget_automations writes (#841)
    applyBudgetTemplates: { month: '2026-01', verified: true, changes: [] },
    runBudgetCleanup: { month: '2026-01', verified: true, changes: [] },
    setCategoryAutomations: { categoryId: '00000000-0000-4000-8000-000000000001', source: 'ui', automations: [], errors: [], cleanup: [], verified: true },
    updateNote: null,
    // #332/#333/#334: export returns a non-empty zip buffer (the tool rejects an
    // empty one), import returns the new budget id, preferences a synced-prefs map.
    exportBudget: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]),
    importBudget: { id: '00000000-0000-0000-0000-0000000000ee' },
    getPreferences: { dateFormat: 'yyyy-MM-dd', numberFormat: 'dot-comma', firstDayOfWeekIdx: '1' },
    getContext: {
      accounts: [{ id: 'a1', name: 'Cash', offbudget: false, closed: false }],
      categoryGroups: [{ id: 'g1', name: 'Expenses', is_income: false, categories: [{ id: 'c1', name: 'Food', hidden: false }] }],
      payees: [{ id: 'p1', name: 'Kroger', transfer_acct: null }],
      payeesTruncated: false,
      payeeTotal: 1,
    },
    // #141: transferBudgetAmount is the new atomic adapter method.
    transferBudgetAmount: {
      transferred: 5000,
      fromCategory: { id: '10000000-0000-4000-8000-000000000001', previousAmount: 10000, newAmount: 5000 },
      toCategory: { id: '10000000-0000-4000-8000-000000000002', previousAmount: 0, newAmount: 5000 },
    },
  };

  // Patch adapter default export functions
  const originalAdapter = Object.assign({}, adapterMod.default);
  for (const [k, v] of Object.entries(stubResponses)) {
    if (typeof adapterMod.default[k] === 'function') {
      adapterMod.default[k] = async (..._args) => v;
    }
  }
  // #142: withWriteSession is a generic helper; it must run its callback so that
  // the migrated tools' read-then-write logic actually executes (against the api
  // stubs we set up before the tools imported).
  adapterMod.default.withWriteSession = async (fn) => fn();

  // #388: `resolveFilterId` is a PRE-FLIGHT, not a value-returning read, so the flat
  // stubResponses map above cannot express it: the value it must return depends on its
  // argument, and returning a fixed one would make the eleven Category B tools validate
  // against something the caller never sent. It also reaches the api by calling the module's
  // own `getAccounts`, not the patched `adapter.getAccounts`, so without this it attempts a
  // real connection and the smoke run fails on an auth error rather than on the tool.
  // Here it accepts whatever it is given; the refusal behaviour is pinned by
  // tests/unit/filter_id_tool_wiring.test.js, which calls the real thing.
  adapterMod.default.resolveFilterId = async (_kind, value) => value;

  const toolNames = Object.keys(toolsIndex).filter(n => n !== 'default');
  let failures = 0;

  for (const name of toolNames) {
    try {
  let mod = toolsIndex[name];
  // some bundlers/export patterns export the tool object directly, others as default
  if (mod && mod.default) mod = mod.default;
      const inputExample = {};
      // Provide minimal examples for known tools (use UUIDs where schemas require them)
  if (name.includes('transactions_create')) inputExample.account = '00000000-0000-0000-0000-000000000001', inputExample.date = '2025-11-24', inputExample.amount = -1234, inputExample.subtransactions = [{ amount: -1000 }, { amount: -234 }]; // #305: split, children sum to amount

  if (name.includes('transactions_import')) inputExample.accountId = '00000000-0000-0000-0000-000000000001', inputExample.txs = [{ date: '2024-01-15', amount: 100 }];
  if (name.includes('transactions_aggregate')) inputExample.startDate = '2025-01-01', inputExample.endDate = '2025-01-31', inputExample.groupBy = 'month';
  if (name.includes('account_flow_summary')) inputExample.startDate = '2025-01-01', inputExample.endDate = '2025-01-31', inputExample.accountIds = ['a1'];
  if (name.includes('recurring_expenses_summary')) inputExample.months = 12; // #426: months alone satisfies the startDate-XOR-months rule; minOccurrences/includeInactive default
  if (name.includes('transactions_get')) inputExample.accountId = 'a1'; // matches getAccounts stub { id: 'a1' } — nil-UUID would hit not-found path and return { error } without result
  if (name.includes('transactions_merge')) inputExample.ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
  if (name.includes('transactions_delete')) inputExample.id = '00000000-0000-0000-0000-000000000001';
  if (name.includes('transactions_update') && !name.includes('batch')) inputExample.id = '00000000-0000-0000-0000-000000000001', inputExample.fields = { notes: 'test', subtransactions: [{ amount: -200 }, { amount: -100 }] }; // #305: edit an existing split (-300 per runQuery stub)
  if (name.includes('transactions_update_batch')) inputExample.updates = [{ id: '00000000-0000-0000-0000-000000000001', fields: { notes: 'batch-test' } }];
  if (name.includes('entities_search')) inputExample.type = 'payees', inputExample.query = 'kroger'; // matches getPayees stub { name: 'Kroger' }
  if (name.includes('accounts_get_balance')) inputExample.id = '00000000-0000-0000-0000-000000000001';
  if (name.includes('account_groups_create')) inputExample.name = 'MCP-Group';
  if (name.includes('account_groups_update')) inputExample.id = '00000000-0000-0000-0000-0000000000bb', inputExample.name = 'Renamed'; // must match the getAccountGroups stub, or the adapter's existence guard refuses
  if (name.includes('account_groups_delete')) inputExample.id = '00000000-0000-0000-0000-0000000000bb';
  if (name.includes('accounts_create')) inputExample.name = 'New';
  if (name.includes('accounts_update')) inputExample.id = '00000000-0000-0000-0000-000000000001', inputExample.fields = { name: 'Updated Name' };
  if (name.includes('accounts_delete')) inputExample.id = '00000000-0000-0000-0000-000000000001';
  if (name.includes('accounts_close')) inputExample.id = '00000000-0000-0000-0000-000000000001';
  if (name.includes('accounts_reopen')) inputExample.id = '00000000-0000-0000-0000-000000000001';
  if (name.includes('categories_create')) inputExample.name = 'Food', inputExample.group_id = '00000000-0000-0000-0000-000000000001';
  if (name.includes('categories_delete')) inputExample.id = '00000000-0000-0000-0000-000000000001';
  if (name.includes('categories_update')) inputExample.id = '10000000-0000-4000-8000-000000000001', inputExample.fields = { name: 'Updated' };
  if (name.includes('category_groups_create')) inputExample.name = 'Expenses';
  if (name.includes('category_groups_delete')) inputExample.id = '20000000-0000-4000-8000-000000000001';
  if (name.includes('category_groups_update')) inputExample.id = '20000000-0000-4000-8000-000000000001', inputExample.fields = { name: 'Updated' };
  if (name.includes('payees_create')) inputExample.name = 'Kroger';
  // #365: payee ids are the shared UUID schema now, so these fixtures are real UUIDs.
  if (name.includes('payees_delete')) inputExample.id = '11111111-1111-4111-8111-111111111111';
  if (name.includes('payees_update')) inputExample.id = '00000000-0000-0000-0000-000000000001', inputExample.fields = { name: 'Updated' };
  if (name.includes('payees_merge')) inputExample.targetId = '11111111-1111-4111-8111-111111111111', inputExample.mergeIds = ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
  if (name.includes('payee_rules_get')) inputExample.payeeId = '40000000-0000-4000-8000-000000000001';
  if (name.includes('rules_create') && !name.includes('or_update') && !name.includes('batch')) inputExample.conditions = [{ field: 'notes', op: 'contains', value: 'test' }], inputExample.actions = [{ op: 'set', field: 'category', value: '00000000-0000-0000-0000-000000000001' }];
  // #485: rules_create_batch takes an array of rules (the plain rules_create example above must not match it).
  if (name.includes('rules_create_batch')) inputExample.rules = [{ conditions: [{ field: 'notes', op: 'contains', value: 'test' }], actions: [{ op: 'set', field: 'category', value: '00000000-0000-0000-0000-000000000001' }] }];
  if (name.includes('rules_create_or_update')) inputExample.conditions = [{ field: 'notes', op: 'contains', value: 'test' }], inputExample.actions = [{ op: 'set', field: 'category', value: '00000000-0000-0000-0000-000000000001' }];
  if (name.includes('rules_delete')) inputExample.id = '30000000-0000-4000-8000-000000000001'; // matches getRules stub: { id: '30000000-0000-4000-8000-000000000001' }
  if (name.includes('rules_update')) inputExample.id = '30000000-0000-4000-8000-000000000001', inputExample.fields = { conditions: [{ field: 'notes', op: 'contains', value: 'test' }] };
  if (name.includes('budgets_set_amount')) inputExample.month = '2025-12', inputExample.categoryId = '10000000-0000-4000-8000-000000000001', inputExample.amount = 100;
  if (name.includes('budgets_get_month')) inputExample.month = '2025-12';
  if (name.includes('budget_updates_batch')) inputExample.operations = [{ month: '2025-12', categoryId: '10000000-0000-4000-8000-000000000001', amount: 100 }];
  if (name.includes('budgets_hold_for_next_month')) inputExample.month = '2025-12', inputExample.amount = 10000;
  if (name.includes('budgets_reset_hold')) inputExample.month = '2025-12'; // no categoryId — tool operates on whole month
  if (name.includes('budgets_set_carryover')) inputExample.month = '2025-12', inputExample.categoryId = '10000000-0000-4000-8000-000000000001', inputExample.flag = true;
  // #332: a fixed name keeps the smoke run from accumulating timestamped files.
  if (name.includes('budgets_export')) inputExample.filename = 'smoke-export.zip';
  // #334: the schema requires exactly one of path/base64; base64 avoids needing a real file.
  if (name.includes('budgets_import')) inputExample.base64 = 'UEsDBAoAAAAAAA==', inputExample.type = 'actual';
  if (name.includes('budgets_transfer')) inputExample.month = '2025-12', inputExample.fromCategoryId = '10000000-0000-4000-8000-000000000001', inputExample.toCategoryId = '10000000-0000-4000-8000-000000000002', inputExample.amount = 100;
  if (name.includes('query_run')) inputExample.query = 'SELECT * FROM transactions LIMIT 10';
  if (name.includes('bank_sync')) inputExample.accountId = 'acct_1';
  if (name.includes('budgets_switch')) inputExample.budgetName = 'My Budget';
  if (name.includes('get_id_by_name')) inputExample.type = 'accounts', inputExample.name = 'Cash';
  if (name.includes('schedules_create')) inputExample.date = '2026-06-01';
  if (name.includes('schedules_update')) inputExample.id = '00000000-0000-0000-0000-000000000099';
  if (name.includes('schedules_delete')) inputExample.id = '00000000-0000-0000-0000-000000000099';
  if (name.includes('schedules_dates')) inputExample.schedule_id = '00000000-0000-0000-0000-000000000099';
  if (name.includes('transfers_create')) inputExample.from_account = '11111111-1111-1111-1111-111111111111', inputExample.to_account = '22222222-2222-2222-2222-222222222222', inputExample.amount = 5000, inputExample.date = '2025-01-15';
  if (name.includes('dashboard_widgets_list')) inputExample.page_id = '00000000-0000-4000-8000-0000000000d1';
  if (name.includes('dashboard_pages_create')) inputExample.name = 'Yearly';
  if (name.includes('dashboard_pages_rename')) inputExample.page_id = '00000000-0000-4000-8000-0000000000d1', inputExample.name = 'Renamed';
  if (name.includes('dashboard_pages_delete') || name.includes('dashboard_pages_reset')) inputExample.page_id = '00000000-0000-4000-8000-0000000000d3';
  // #708: the widget id is the one getDashboardWidgets returns, the page the first one
  if (name.includes('dashboard_widgets_add')) inputExample.page_id = '00000000-0000-4000-8000-0000000000d1', inputExample.widget_type = 'net-worth-card';
  if (name.includes('dashboard_widgets_update')) inputExample.widget_id = '00000000-0000-4000-8000-0000000000d5', inputExample.meta = { name: 'Net worth' };
  if (name.includes('dashboard_widgets_remove')) inputExample.widget_id = '00000000-0000-4000-8000-0000000000d5';
  if (name.includes('dashboard_widgets_copy')) inputExample.widget_id = '00000000-0000-4000-8000-0000000000d5', inputExample.page_id = '00000000-0000-4000-8000-0000000000d3';
  if (name.includes('dashboard_layout_update')) inputExample.page_id = '00000000-0000-4000-8000-0000000000d1', inputExample.layout = [{ widget_id: '00000000-0000-4000-8000-0000000000d5', x: 4, y: 0, width: 4, height: 2 }];
  if (name.includes('tags_create')) inputExample.tag = 'groceries';
  if (name.includes('tags_update')) inputExample.id = '00000000-0000-0000-0000-0000000000aa', inputExample.tag = 'food';
  if (name.includes('tags_delete')) inputExample.id = '00000000-0000-0000-0000-0000000000aa';
  if (name.includes('notes_get')) inputExample.id = '00000000-0000-0000-0000-0000000000ab';
  if (name.includes('categories_get_automations')) inputExample.categoryId = '00000000-0000-4000-8000-000000000001';
  if (name.includes('categories_set_automations')) inputExample.categoryId = '00000000-0000-4000-8000-000000000001', inputExample.automations = [{ type: 'refill' }, { type: 'limit', amount: 20000, period: 'monthly' }];
  if (name.includes('budgets_apply_templates') || name.includes('budgets_run_cleanup')) inputExample.month = '2026-01';
  // notes_update: use a budget-YYYY-MM id to bypass the entity-lookup guard
  // (the smoke test stubs return empty entity lists, so a UUID would fail the guard)
  if (name.includes('notes_update')) inputExample.id = 'budget-2026-01', inputExample.note = '#template 250';
  // server_get_version takes no parameters

      // Validate input parsing — only silently skip when no example was provided (tool may have required fields);
      // if an example IS provided it must parse correctly, otherwise the test stub is wrong.
  try {
    mod.inputSchema.parse(inputExample);
  } catch (e) {
    if (Object.keys(inputExample).length > 0) {
      throw new Error(`Schema parse failed for ${name} with provided example: ${e && e.message}`);
    }
    // empty example + schema requires fields: acceptable (no example provided for this tool)
  }

  const res = await mod.call(inputExample);
      // ensure result serializable
      JSON.stringify(res);

      // ── Correctness assertions ──────────────────────────────────────────
      const n = name;
      const shapeErr = (msg) => { throw new Error(`${n}: ${msg} (got: ${JSON.stringify(res).slice(0, 120)})`); };

      // List/get tools that return a { result } wrapper
      // accounts_create / payees_create use createTool which wraps the returned id in { result }
      const resultWrappers = ['accounts_list', 'categories_get',
        'payees_get', 'budgets_get_month', 'budgets_get_months', 'budgets_get_all',
        'query_run', 'transactions_filter', 'transactions_get', 'transactions_import',
        'bank_sync', 'budgets_set_amount', 'budgets_transfer',
        'accounts_create', 'payees_create', 'get_context'];
      if (resultWrappers.includes(n)) {
        if (!res || !('result' in res)) shapeErr(`expected { result } wrapper`);
      }

      if (n === 'get_context') {
        const r = res?.result;
        if (!Array.isArray(r?.accounts)) shapeErr('expected accounts array');
        if (!Array.isArray(r?.categoryGroups)) shapeErr('expected categoryGroups array');
        if (!Array.isArray(r?.payees)) shapeErr('expected payees array');
        if (typeof r?.payeesTruncated !== 'boolean') shapeErr('expected payeesTruncated boolean');
        if (typeof r?.payeeTotal !== 'number') shapeErr('expected payeeTotal number');
      }

      if (n === 'bank_sync') {
        for (const k of ['newTransactions', 'matchedTransactions', 'updatedAccounts']) {
          if (typeof res?.[k]?.count !== 'number' || !Array.isArray(res?.[k]?.ids)) shapeErr(`expected ${k} as { count, ids }`);
        }
        if (res.newTransactions.count !== 1 || res.newTransactions.ids[0] !== 't1') shapeErr('expected the stubbed new transaction');
        if (typeof res?.truncated !== 'boolean') shapeErr('expected truncated boolean');
      }

      // Mutate / delete tools that return { success: true }
      const successTools = ['accounts_close', 'accounts_delete', 'accounts_reopen', 'accounts_update',
        'categories_delete', 'categories_update', 'category_groups_delete', 'category_groups_update',
        'payees_delete', 'payees_merge', 'payees_update',
        'rules_delete', 'rules_update',
        'schedules_delete', 'schedules_update',
        'transactions_delete', 'transactions_update',
        'budgets_reset_hold', 'budgets_hold_for_next_month',
        'budgets_set_carryover'];
      if (successTools.includes(n)) {
        if (!res || res.success !== true) shapeErr(`expected success=true`);
      }

      // #514: actual_transactions_merge reports which transaction survived
      if (n === 'transactions_merge') {
        const m = res?.result; // createTool wraps its return value in { result }
        if (m?.success !== true) shapeErr('expected result.success=true');
        if (typeof m?.keptId !== 'string') shapeErr('expected result.keptId string');
        if (typeof m?.deletedId !== 'string') shapeErr('expected result.deletedId string');
      }

      // #516: actual_budget_updates_batch reports per-item verdicts, not { success }
      if (n === 'budget_updates_batch') {
        if (!Array.isArray(res?.succeeded)) shapeErr('expected succeeded array');
        if (!Array.isArray(res?.failed)) shapeErr('expected failed array');
        if (res?.total !== 1 || res?.successCount !== 1 || res?.failureCount !== 0) shapeErr('expected total/successCount/failureCount counts');
      }

      // Tools with custom named keys (not { result })
      if (n === 'category_groups_get') {
        if (!Array.isArray(res?.groups)) shapeErr(`expected groups array`);
      }
      if (n === 'rules_get') {
        if (!Array.isArray(res?.rules)) shapeErr(`expected rules array`);
      }
      if (n === 'schedules_get') {
        if (!Array.isArray(res?.schedules)) shapeErr(`expected schedules array`);
        if (typeof res?.count !== 'number') shapeErr(`expected count number`);
      }
      if (n === 'schedules_dates') {
        const d = res?.result; // createTool wraps its return value in { result }
        if (!Array.isArray(d?.dates)) shapeErr('expected result.dates array');
        if (typeof d?.truncated !== 'boolean') shapeErr('expected result.truncated boolean');
      }
      if (n === 'schedules_create') {
        if (typeof res?.id !== 'string') shapeErr(`expected id string`);
      }
      if (n === 'payee_rules_get') {
        if (!Array.isArray(res?.rules)) shapeErr(`expected rules array`);
        if (typeof res?.count !== 'number') shapeErr(`expected count number`);
      }

      // Shape-specific assertions
      if (n === 'accounts_get_balance') {
        // balance is a number on success, null on error (account not found path)
        if (typeof res?.balance !== 'number' && res?.balance !== null) shapeErr(`expected numeric balance or null`);
      }
      if (n === 'accounts_list') {
        // balance_current must be populated for every account — single-session getAccountsWithBalances()
        if (!Array.isArray(res?.result)) shapeErr(`expected result to be an array`);
        const unbalanced = res.result.filter(a => typeof a.balance_current !== 'number');
        if (unbalanced.length > 0) shapeErr(`expected balance_current to be a number for all accounts, but ${unbalanced.length} account(s) had balance_current=${JSON.stringify(unbalanced[0]?.balance_current)}`);
        // Verify the value matches the getAccountsWithBalances stub — not just the type
        const STUB_BALANCE = stubResponses.getAccountsWithBalances[0].balance_current; // 12345
        const wrongValue = res.result.filter(a => a.balance_current !== STUB_BALANCE);
        if (wrongValue.length > 0) shapeErr(`expected balance_current=${STUB_BALANCE} (from getAccountsWithBalances stub) but got ${wrongValue[0]?.balance_current} for account "${wrongValue[0]?.name}"`);
      }
      if (n === 'server_info') {
        if (!res?.server?.name) shapeErr(`expected server.name`);
        if (typeof res?.server?.transport !== 'string') shapeErr(`expected server.transport to be a string`);
        if (res?.dependencies?.mcpSdk === '^1.18.2') shapeErr(`dependencies.mcpSdk is still the stale hardcoded value`);
        if (res?.dependencies?.actualApi === '^25.11.0') shapeErr(`dependencies.actualApi is still the stale hardcoded value`);
      }
      if (n === 'get_id_by_name') {
        if (typeof res?.id !== 'string') shapeErr(`expected id string`);
        if (!res?.type) shapeErr(`expected type field`);
        if (!res?.name) shapeErr(`expected name field`);
      }
      if (n === 'server_get_version') {
        if (!('version' in res) && !('error' in res)) shapeErr(`expected version or error field`);
      }
      if (n === 'budgets_switch') {
        if (res?.success !== true) shapeErr(`expected success=true`);
        if (typeof res?.budgetName !== 'string') shapeErr(`expected budgetName string`);
        if (typeof res?.budgetId !== 'string') shapeErr(`expected budgetId string`);
        if (typeof res?.serverUrl !== 'string') shapeErr(`expected serverUrl string`);
      }
      if (n === 'budgets_list_available') {
        if (!Array.isArray(res?.budgets)) shapeErr(`expected budgets array`);
        if (typeof res?.count !== 'number') shapeErr(`expected count number`);
      }
      if (n === 'session_list') {
        if (typeof res?.totalSessions !== 'number') shapeErr(`expected totalSessions number`);
      }
      if (n.startsWith('transactions_search_by_')) {
        if (!Array.isArray(res?.transactions)) shapeErr(`expected transactions array`);
        if (typeof res?.count !== 'number') shapeErr(`expected count number`);
      }
      if (n.startsWith('transactions_summary_by_')) {
        if (!Array.isArray(res?.summary)) shapeErr(`expected summary array`);
        if (typeof res?.totalAmount !== 'number') shapeErr(`expected totalAmount number`);
      }
      if (n === 'rules_create_or_update') {
        if (typeof res?.id !== 'string') shapeErr(`expected id string`);
        if (typeof res?.created !== 'boolean') shapeErr(`expected created boolean`);
      }
      if (n === 'transactions_update_batch') {
        if (!Array.isArray(res?.succeeded)) shapeErr(`expected succeeded array`);
        if (!Array.isArray(res?.failed)) shapeErr(`expected failed array`);
        if (typeof res?.total !== 'number') shapeErr(`expected total number`);
        if (typeof res?.successCount !== 'number') shapeErr(`expected successCount number`);
        if (typeof res?.failureCount !== 'number') shapeErr(`expected failureCount number`);
      }
      if (n === 'transactions_uncategorized') {
        if (typeof res?.totalCount !== 'number') shapeErr(`expected totalCount number`);
        if (typeof res?.totalAmount !== 'number') shapeErr(`expected totalAmount number`);
        if (!Array.isArray(res?.byAccount)) shapeErr(`expected byAccount array`);
        if (res?.transactions !== undefined) shapeErr(`expected no transactions by default (summary-only mode)`);
      }
      // categories_create: old ToolDefinition pattern, returns { success, categoryId, message }
      if (n === 'categories_create') {
        if (typeof res?.categoryId !== 'string') shapeErr(`expected categoryId string`);
        if (res?.success !== true) shapeErr(`expected success=true`);
      }
      // category_groups_create: old ToolDefinition pattern, returns { id, success }
      if (n === 'category_groups_create') {
        if (typeof res?.id !== 'string') shapeErr(`expected id string`);
        if (res?.success !== true) shapeErr(`expected success=true`);
      }
      // rules_create_batch: createTool wraps the batch verdicts in { result }
      if (n === 'rules_create_batch') {
        const r = res?.result;
        if (!Array.isArray(r?.succeeded)) shapeErr(`expected result.succeeded array`);
        if (!Array.isArray(r?.failed)) shapeErr(`expected result.failed array`);
        if (r?.total !== 1 || r?.successCount !== 1 || r?.failureCount !== 0) shapeErr(`expected total 1, successCount 1, failureCount 0`);
        if (r?.succeeded?.[0]?.id !== 'rule-new') shapeErr(`expected succeeded[0].id rule-new`);
      }
      // rules_create: old ToolDefinition pattern, returns { id, success }
      if (n === 'rules_create') {
        if (typeof res?.id !== 'string') shapeErr(`expected id string`);
        if (res?.success !== true) shapeErr(`expected success=true`);
      }
      // session_close: old ToolDefinition pattern, returns { success, message, ... }
      // In stub environment: connectionPool has 0 sessions → success=false is still a boolean
      if (n === 'session_close') {
        if (typeof res?.success !== 'boolean') shapeErr(`expected success boolean`);
        if (typeof res?.message !== 'string') shapeErr(`expected message string`);
      }
      // tags_list / payees_common_list: createTool wraps array in { result }
      if (n === 'tags_list' || n === 'payees_common_list' || n === 'dashboard_pages_list' || n === 'dashboard_widgets_list') {
        if (!Array.isArray(res?.result)) shapeErr(`expected { result: array }`);
      }
      // #707: create returns { result: { id, success } }, the other page writers { result: { success } }
      if (n === 'dashboard_pages_create' && (typeof res?.result?.id !== 'string' || res.result.success !== true)) shapeErr(`expected { result: { id, success: true } }`);
      if (n === 'dashboard_pages_rename' || n === 'dashboard_pages_delete' || n === 'dashboard_pages_reset') {
        if (res?.result?.success !== true) shapeErr(`expected { result: { success: true } }`);
      }
      if (n === 'dashboard_widgets_add' && (typeof res?.result?.id !== 'string' || res.result.success !== true)) shapeErr(`expected { result: { id, success: true } }`);
      if (n === 'dashboard_widgets_update' || n === 'dashboard_widgets_remove' || n === 'dashboard_widgets_copy' || n === 'dashboard_layout_update') {
        if (res?.result?.success !== true) shapeErr(`expected { result: { success: true } }`);
      }
      // tags_create: createTool wraps returned id in { result }
      if (n === 'tags_create') {
        if (typeof res?.result !== 'string') shapeErr(`expected { result: string id }`);
      }
      // tags_update / tags_delete: createTool wraps { success: true } in { result }
      if (n === 'tags_update' || n === 'tags_delete') {
        if (res?.result?.success !== true) shapeErr(`expected { result: { success: true } }`);
      }
      // notes_get: createTool wraps the note result in { result }
      if (n === 'notes_get') {
        if (!res || !('result' in res)) shapeErr(`expected { result } wrapper`);
        const r = res.result;
        if (typeof r?.found !== 'boolean') shapeErr(`expected result.found to be boolean`);
        if (typeof r?.id !== 'string') shapeErr(`expected result.id to be a string`);
      }
      // categories_get_automations (#840): createTool wraps the read in { result }
      if (n === 'categories_get_automations') {
        if (!res || !('result' in res)) shapeErr(`expected { result } wrapper`);
        const r = res.result;
        if (r?.source !== 'notes' && r?.source !== 'ui') shapeErr(`expected result.source to be notes or ui`);
        if (typeof r?.categoryId !== 'string') shapeErr(`expected result.categoryId to be a string`);
        if (!Array.isArray(r?.cleanup)) shapeErr(`expected result.cleanup to be a list`);
      }
      // categories_set_automations (#842): createTool wraps the save in { result }
      if (n === 'categories_set_automations') {
        if (!res || !('result' in res)) shapeErr('expected { result } wrapper');
        const r = res.result;
        if (r?.source !== 'ui') shapeErr('expected result.source to be ui');
        if (typeof r?.verified !== 'boolean') shapeErr('expected result.verified to be a boolean');
      }
      // apply_templates and run_cleanup (#841): createTool wraps the result in { result }
      if (n === 'budgets_apply_templates' || n === 'budgets_run_cleanup') {
        if (!res || !('result' in res)) shapeErr('expected { result } wrapper');
        const r = res.result;
        if (r?.month !== '2026-01') shapeErr('expected result.month to echo the month');
        if (typeof r?.verified !== 'boolean') shapeErr('expected result.verified to be a boolean');
        if (!Array.isArray(r?.changes)) shapeErr('expected result.changes to be a list');
      }
      // notes_update: createTool wraps the result in { result }
      if (n === 'notes_update') {
        if (!res || !('result' in res)) shapeErr(`expected { result } wrapper`);
        const r = res.result;
        if (r?.success !== true) shapeErr(`expected result.success=true`);
        if (typeof r?.id !== 'string') shapeErr(`expected result.id to be a string`);
        if (typeof r?.cleared !== 'boolean') shapeErr(`expected result.cleared to be boolean`);
      }
      // ────────────────────────────────────────────────────────────────────

      console.log('OK', name);
    } catch (e) {
      console.error('Tool failed:', name, e && e.message);
      failures++;
    }
  }

  // ── Off-budget filtering regression test (issue #80) ─────────────────────
  // transactions_uncategorized must NOT include transactions from off-budget accounts.
  {
    console.log('\n[regression #80] transactions_uncategorized: off-budget filtering');

    // Patch getAccounts + getTransactions: one on-budget account, one off-budget.
    // The fix resolves offbudget status via the account UUID on each transaction.
    // getTransactions(undefined, ...) is the no-accountId code path (full table scan).
    adapterMod.default.getAccounts = async () => [
      { id: 'acct-on',  name: 'Checking',   offbudget: false },
      { id: 'acct-off', name: 'Investment', offbudget: true  },
    ];
    adapterMod.default.getTransactions = async () => [
      { id: 'on1',  amount: -500,  category: null, account: 'acct-on'  },
      { id: 'off1', amount: -1500, category: null, account: 'acct-off' },
    ];

    try {
      const uncatMod = toolsIndex['transactions_uncategorized'];
      const uncatTool = uncatMod?.default ?? uncatMod;
      const res = await uncatTool.call({});
      // New API: check via totalCount and byAccount (transactions absent by default)
      const offBudgetInByAccount = (res?.byAccount ?? []).some(a => a?.accountId === 'acct-off');
      const onBudgetInByAccount  = (res?.byAccount ?? []).some(a => a?.accountId === 'acct-on');

      if (offBudgetInByAccount) {
        console.error('[regression #80] off-budget account appears in byAccount — exclusion broken');
        failures++;
      } else {
        console.log('OK [regression #80] off-budget account correctly excluded from byAccount');
      }

      if (!onBudgetInByAccount) {
        console.error('[regression #80] on-budget account missing from byAccount — filter is too broad');
        failures++;
      } else {
        console.log('OK [regression #80] on-budget account correctly present in byAccount');
      }
    } catch (e) {
      console.error('[regression #80] unexpected error:', e && e.message);
      failures++;
    } finally {
      // Restore stubs for all patched methods
      adapterMod.default.getAccounts = async (..._args) => stubResponses.getAccounts;
      adapterMod.default.getTransactions = async (..._args) => stubResponses.getTransactions;
    }
  }
  // ── End regression #80 ────────────────────────────────────────────────────

  // ── Off-budget filtering regression test (issue #81) ─────────────────────
  // transactions_filter, transactions_search_by_category, and
  // transactions_search_by_month must NOT include off-budget account transactions.
  {
    console.log('\n[regression #81] off-budget filtering for filter/search_by_category/search_by_month');

    const onBudgetAcct  = { id: 'acct-on',  name: 'Checking',   offbudget: false };
    const offBudgetAcct = { id: 'acct-off', name: 'Investment', offbudget: true  };
    const onTxn  = { id: 'on1',  amount: -500,  category: '10000000-0000-4000-8000-000000000001', account: 'acct-on',  date: '2025-01-15' };
    const offTxn = { id: 'off1', amount: -1500, category: null,    account: 'acct-off', date: '2025-01-15' };

    adapterMod.default.getAccounts     = async () => [onBudgetAcct, offBudgetAcct];
    adapterMod.default.getTransactions = async () => [onTxn, offTxn];
    adapterMod.default.getCategories   = async () => [{ id: '10000000-0000-4000-8000-000000000001', name: 'Food' }];
    adapterMod.default.getPayees       = async () => [];

    const toolsToCheck = [
      { name: 'transactions_filter',             args: {},                        extract: r => r?.result ?? r?.transactions ?? [] },
      { name: 'transactions_search_by_category', args: { categoryName: 'Food' }, extract: r => r?.transactions ?? [] },
      { name: 'transactions_search_by_month',    args: { month: '2025-01' },     extract: r => r?.transactions ?? [] },
    ];

    for (const { name, args, extract } of toolsToCheck) {
      try {
        const mod  = toolsIndex[name];
        const tool = mod?.default ?? mod;
        const res  = await tool.call(args);
        const txns = extract(res);

        if (txns.some(t => t?.id === 'off1')) {
          console.error(`[regression #81] ${name}: off-budget transaction still included`);
          failures++;
        } else {
          console.log(`OK [regression #81] ${name}: off-budget transaction correctly excluded`);
        }

        if (!txns.some(t => t?.id === 'on1')) {
          console.error(`[regression #81] ${name}: on-budget transaction incorrectly excluded`);
          failures++;
        } else {
          console.log(`OK [regression #81] ${name}: on-budget transaction correctly included`);
        }
      } catch (e) {
        console.error(`[regression #81] ${name} unexpected error:`, e && e.message);
        failures++;
      }
    }

    // Restore stubs
    adapterMod.default.getAccounts     = async (..._args) => stubResponses.getAccounts;
    adapterMod.default.getTransactions = async (..._args) => stubResponses.getTransactions;
    adapterMod.default.getCategories   = async (..._args) => stubResponses.getCategories;
    adapterMod.default.getPayees       = async (..._args) => stubResponses.getPayees;
  }
  // ── End regression #81 ────────────────────────────────────────────────────

  // ── Batching regression test (issue #79) ─────────────────────────────────
  // actual_transactions_update_batch must dispatch a SINGLE adapter call for N
  // updates — not N separate calls. N separate calls each trigger a full
  // init/downloadBudget/sync/shutdown cycle, causing compounding timeouts.
  {
    console.log('\n[regression #79] transactions_update_batch: single adapter call for N updates');

    let batchCalls = 0;
    let singleCalls = 0;

    adapterMod.default.updateTransactionBatch = async (updates) => {
      batchCalls++;
      return { succeeded: updates.map(u => ({ id: u.id })), failed: [] };
    };
    adapterMod.default.updateTransaction = async () => {
      singleCalls++;
      return null;
    };

    try {
      const mod  = toolsIndex['transactions_update_batch'];
      const tool = mod?.default ?? mod;
      const res  = await tool.call({
        updates: [
          { id: '50000000-0000-4000-8000-000000000001', fields: { notes: 'a' } },
          { id: '50000000-0000-4000-8000-000000000002', fields: { notes: 'b' } },
          { id: '50000000-0000-4000-8000-000000000003', fields: { notes: 'c' } },
        ],
      });

      if (batchCalls !== 1) {
        console.error(`[regression #79] adapter.updateTransactionBatch called ${batchCalls}x — expected exactly 1`);
        failures++;
      } else {
        console.log('OK [regression #79] adapter.updateTransactionBatch called exactly once for 3 updates');
      }

      if (singleCalls !== 0) {
        console.error(`[regression #79] adapter.updateTransaction called ${singleCalls}x — batch tool must not use the single-update path`);
        failures++;
      } else {
        console.log('OK [regression #79] adapter.updateTransaction not invoked (batch path used correctly)');
      }

      if (res?.successCount !== 3) {
        console.error(`[regression #79] expected successCount=3, got ${res?.successCount}`);
        failures++;
      } else {
        console.log('OK [regression #79] successCount=3 correct for 3-item batch');
      }
    } catch (e) {
      console.error('[regression #79] unexpected error:', e && e.message);
      failures++;
    } finally {
      adapterMod.default.updateTransactionBatch = async (..._args) => stubResponses.updateTransactionBatch;
      adapterMod.default.updateTransaction      = async (..._args) => stubResponses.updateTransaction;
    }
  }
  // ── End regression #79 ───────────────────────────────────────────────────

  // ── #478: a patterned recur config, and one without endMode, reach the adapter intact ──
  // The recur object used to be a stripping z.object: patterns vanished on the way to
  // createSchedule while the tool reported success.
  {
    console.log('\n[#478] schedules_create forwards patterns and does not inject endMode');
    const seen = [];
    adapterMod.default.createSchedule = async (schedule) => { seen.push(schedule); return stubResponses.createSchedule; };
    try {
      const mod  = toolsIndex['schedules_create'];
      const tool = mod?.default ?? mod;
      const patterned = { frequency: 'monthly', start: '2026-06-01', endMode: 'never', patterns: [{ type: 'day', value: -1 }] };
      const r1 = await tool.call({ name: 'Rent', date: patterned });
      const r2 = await tool.call({ name: 'Gym', date: { frequency: 'monthly', start: '2026-06-01' } });
      if (r1?.id !== stubResponses.createSchedule || r2?.id !== stubResponses.createSchedule) {
        console.error('[#478] expected { id } from both creates'); failures++;
      } else if (JSON.stringify(seen[0]?.date?.patterns) !== JSON.stringify(patterned.patterns)) {
        console.error(`[#478] patterns did not reach the adapter: ${JSON.stringify(seen[0]?.date)}`); failures++;
      } else if (seen[1]?.date && 'endMode' in seen[1].date) {
        console.error(`[#478] an endMode was injected: ${JSON.stringify(seen[1].date)}`); failures++;
      } else {
        console.log('OK [#478] patterns forwarded unchanged; a config without endMode forwarded without one');
      }
    } catch (e) {
      console.error('[#478] unexpected error:', e && e.message);
      failures++;
    } finally {
      adapterMod.default.createSchedule = async (..._args) => stubResponses.createSchedule;
    }
  }
  // ── End #478 ─────────────────────────────────────────────────────────────

  // restore adapter
  Object.assign(adapterMod.default, originalAdapter);

  if (failures > 0) {
    console.error(`${failures} tool(s) failed smoke tests`);
    process.exit(2);
  }

  console.log('All generated tool smoke tests passed');
  process.exit(0);
})();
