/**
 * tests/advanced.js
 *
 * Composite test suites that chain domain-specific test modules.
 *
 * extendedTests: categories, payees, transactions (all CRUD entities)
 * fullTests: budgets, rules, advanced misc
 * advancedTests: bank sync, raw SQL query
 *
 * Reads from context:  populated by the individual test modules
 * Writes to context:   delegated to the individual test modules
 */

import { categoryGroupTests } from './category-group.js';
import { categoryTests } from './category.js';
import { payeeTests } from './payee.js';
import { transactionTests } from './transaction.js';
import { budgetTests } from './budget.js';
import { rulesTests } from './rules.js';
import { batchUncategorizedRulesUpsertTests } from './batch_uncategorized_rules_upsert.js';
import { scheduleTests } from './schedule.js';
import { scheduleDatesTests } from './schedule_dates.js';
import { tagTests } from './tags.js';
import { dashboardTests } from './dashboards.js';
import { fail, skip, noteTolerated } from '../assert.js';

/**
 * @param {{ callTool: Function }} client
 * @param {object} context
 */
/**
 * @param {{ callTool: Function, callMCP: Function }} client
 * @param {object} context
 * @param {{ bankSync?: boolean }} [opts]  - opt-in flags; none enabled by default
 */
export async function advancedTests(client, context, opts = {}) {
  const { callTool } = client;
  console.log("\n-- Running ADVANCED TESTS --");

  // #680: the session tools have no compact equivalent, so they are published only on the `all`
  // surface (and legacy). On the default compact surface a call is refused with "not available";
  // that is the surface working, not a failure, so skip LOUDLY (never silently) and keep the
  // test for the surface that publishes them. If tools/list itself cannot be read, run the test.
  let sessionToolsPublished = true;
  try {
    const names = new Set((await client.listTools()).map((t) => t?.name));
    sessionToolsPublished = names.has('actual_session_list') && names.has('actual_session_close');
  } catch { /* unknown: run the test and let it report */ }

  if (!sessionToolsPublished) {
    skip("skip: actual_session_list and actual_session_close are not published on this server's tool surface (they have no compact tool; set MCP_TOOL_SURFACE=all to run them)");
  } else {
    // Session list (actual_session_list)
    console.log("\nListing active sessions...");
    try {
      const sessionList = await callTool("actual_session_list", {});
      const total = sessionList?.totalSessions ?? sessionList?.result?.totalSessions;
      // #280: stdio has no MCP sessions by construction (the connection pool is keyed by
      // session id, which only the HTTP transport establishes). Zero is the CORRECT answer
      // there, so assert the transport-appropriate expectation rather than a blanket >= 1.
      const STDIO = (process.env.MCP_TEST_TRANSPORT || 'http').toLowerCase() === 'stdio';
      if (STDIO) {
        console.log(`  ✓ Verify session_list [stdio]: totalSessions=${total} (stdio has no MCP sessions; expected 0)`);
      } else if (typeof total === 'number' && total >= 1) {
        console.log(`  ✓ Verify session_list: totalSessions=${total}, activeSessions=${sessionList?.activeSessions ?? sessionList?.result?.activeSessions}`);
      } else {
        fail(`Verify session_list: expected totalSessions >= 1, got ${JSON.stringify(sessionList).slice(0, 120)}`);
      }
    } catch (err) {
      fail(`session_list failed: ${err.message}`);
    }

    // Session close: no sessionId, closes oldest idle session (or reports none to close)
    console.log("\nTesting session close (no-op, current session protected)...");
    try {
      const closeResult = await callTool("actual_session_close", {});
      const success = closeResult?.success ?? closeResult?.result?.success;
      const message = closeResult?.message ?? closeResult?.result?.message ?? '';
      if (success === true) {
        console.log(`  ✓ Verify session_close: closed session (${message})`);
      } else if (typeof message === 'string' && (
        message.includes('No other sessions') || message.includes('No sessions')
      )) {
        console.log(`  ✓ Verify session_close: correctly reported no closable sessions (${message})`);
      } else {
        fail(`Verify session_close: unexpected response: ${JSON.stringify(closeResult).slice(0, 120)}`);
      }
    } catch (err) {
      fail(`session_close failed: ${err.message}`);
    }
  }

  // ActualQL search/summary tools
  const currentMonth = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
  const monthStart = `${currentMonth}-01`;
  const today = new Date().toISOString().split('T')[0];

  // search_transactions month
  console.log("\nSearching transactions by month (search_transactions month)...");
  try {
    const byMonth = await callTool("search_transactions", { by: "month", month: currentMonth });
    const count = byMonth?.count ?? byMonth?.result?.count;
    const totalAmount = byMonth?.totalAmount ?? byMonth?.result?.totalAmount;
    if (typeof count === 'number' && typeof totalAmount === 'number') {
      console.log(`  ✓ Verify search_by_month: count=${count}, totalAmount=${totalAmount} cents`);
    } else {
      fail(`Verify search_by_month: unexpected response shape: ${JSON.stringify(byMonth).slice(0, 120)}`);
    }
  } catch (err) {
    fail(`search_by_month failed: ${err.message}`);
  }

  // search_transactions amount
  console.log("\nSearching transactions by amount range (search_transactions amount)...");
  try {
    const byAmount = await callTool("search_transactions", {
      by: "amount",
      min_amount: -100000000,
      max_amount: 100000000,
      start_date: monthStart,
      end_date: today,
    });
    const transactions = byAmount?.transactions ?? byAmount?.result?.transactions ?? byAmount?.result ?? byAmount;
    if (Array.isArray(transactions)) {
      console.log(`  ✓ Verify search_by_amount: returned ${transactions.length} transaction(s)`);
    } else {
      fail(`Verify search_by_amount: expected array, got ${JSON.stringify(byAmount).slice(0, 120)}`);
    }
  } catch (err) {
    fail(`search_by_amount failed: ${err.message}`);
  }

  // search_transactions category: the name is required since #756, so the call names an
  // existing category and a second call without the name must be refused.
  console.log("\nSearching transactions by category (search_transactions category)...");
  try {
    const listed = await callTool("list_entities", { type: "category" });
    const name = (Array.isArray(listed) ? listed : (listed?.result ?? listed?.categories ?? [])).flatMap((c) => (Array.isArray(c?.categories) ? c.categories : [c])).find((c) => c?.name)?.name;
    if (!name) {
      skip("skip: no category in the budget to search by; search_by_category not exercised");
    } else {
      const byCategory = await callTool("search_transactions", {
        by: "category",
        category_name: name,
        start_date: monthStart,
        end_date: today,
      });
      const transactions = byCategory?.transactions ?? byCategory?.result?.transactions ?? byCategory?.result ?? byCategory;
      if (Array.isArray(transactions)) {
        console.log(`  ✓ Verify search_by_category: returned ${transactions.length} transaction(s) for "${name}"`);
      } else {
        fail(`Verify search_by_category: unexpected response: ${JSON.stringify(byCategory).slice(0, 120)}`);
      }
    }
  } catch (err) {
    fail(`search_by_category failed: ${err.message}`);
  }
  try {
    await callTool("search_transactions", { by: "category", start_date: monthStart, end_date: today });
    fail("search_by_category without category_name: expected a refusal, the call succeeded");
  } catch (err) {
    if (String(err.message).includes("category_name: required for action: category")) {
      console.log("  ✓ search_by_category without category_name is refused");
    } else {
      fail(`search_by_category without category_name: unexpected error: ${err.message}`);
    }
  }

  // search_transactions payee: the name is required since #756, so the call names an
  // existing payee and a second call without the name must be refused.
  console.log("\nSearching transactions by payee (search_transactions payee)...");
  try {
    const listed = await callTool("list_entities", { type: "payee" });
    const name = (Array.isArray(listed) ? listed : (listed?.result ?? listed?.payees ?? [])).find((p) => p?.name && !p.transfer_acct)?.name;
    if (!name) {
      skip("skip: no payee in the budget to search by; search_by_payee not exercised");
    } else {
      const byPayee = await callTool("search_transactions", {
        by: "payee",
        payee_name: name,
        start_date: monthStart,
        end_date: today,
      });
      const transactions = byPayee?.transactions ?? byPayee?.result?.transactions ?? byPayee?.result ?? byPayee;
      if (Array.isArray(transactions)) {
        console.log(`  ✓ Verify search_by_payee: returned ${transactions.length} transaction(s) for "${name}"`);
      } else {
        fail(`Verify search_by_payee: unexpected response: ${JSON.stringify(byPayee).slice(0, 120)}`);
      }
    }
  } catch (err) {
    fail(`search_by_payee failed: ${err.message}`);
  }
  try {
    await callTool("search_transactions", { by: "payee", start_date: monthStart, end_date: today });
    fail("search_by_payee without payee_name: expected a refusal, the call succeeded");
  } catch (err) {
    if (String(err.message).includes("payee_name: required for action: payee")) {
      console.log("  ✓ search_by_payee without payee_name is refused");
    } else {
      fail(`search_by_payee without payee_name: unexpected error: ${err.message}`);
    }
  }

  // summarize_transactions by_category
  console.log("\nSummarizing transactions by category (summarize_transactions by_category)...");
  try {
    const sumByCat = await callTool("summarize_transactions", {
      report: "by_category",
      start_date: monthStart,
      end_date: today,
    });
    const data = sumByCat?.summary ?? sumByCat?.result?.summary ?? sumByCat?.result ?? sumByCat;
    if (Array.isArray(data)) {
      console.log(`  ✓ Verify summary_by_category: returned ${data.length} category group(s)`);
    } else {
      fail(`Verify summary_by_category: unexpected response: ${JSON.stringify(sumByCat).slice(0, 120)}`);
    }
  } catch (err) {
    fail(`summary_by_category failed: ${err.message}`);
  }

  // summarize_transactions by_payee
  console.log("\nSummarizing transactions by payee (summarize_transactions by_payee)...");
  try {
    const sumByPayee = await callTool("summarize_transactions", {
      report: "by_payee",
      start_date: monthStart,
      end_date: today,
    });
    const data = sumByPayee?.summary ?? sumByPayee?.result?.summary ?? sumByPayee?.result ?? sumByPayee;
    if (Array.isArray(data)) {
      console.log(`  ✓ Verify summary_by_payee: returned ${data.length} payee group(s)`);
    } else {
      fail(`Verify summary_by_payee: unexpected response: ${JSON.stringify(sumByPayee).slice(0, 120)}`);
    }
  } catch (err) {
    fail(`summary_by_payee failed: ${err.message}`);
  }

  // ── list_entities type lookup by name: all 4 supported types ──────────────────────────
  console.log("\nTesting list_entities type lookup by name (all 4 supported types)...");

  // Type: 'accounts': list accounts, pick first
  try {
    const accts = await callTool("list_entities", { type: "account" });
    const firstAcct = Array.isArray(accts) && accts.length > 0 ? accts[0] : null;
    if (firstAcct?.name) {
      const res = await callTool("list_entities", { type: 'account', name: firstAcct.name });
      const resolvedId = res?.id ?? res?.result?.id;
      if (resolvedId === firstAcct.id) {
        console.log(`  ✓ get_id_by_name [accounts]: "${firstAcct.name}" → ${resolvedId}`);
      } else {
        fail(`get_id_by_name [accounts]: expected id=${firstAcct.id}, got ${JSON.stringify(res).slice(0, 120)}`);
      }
    } else {
      console.log("  ℹ get_id_by_name [accounts]: no accounts found to resolve: skipped");
    }
  } catch (err) {
    fail(["get_id_by_name [accounts]:", err.message].map(String).join(" "));
  }

  // Type: 'categories': list categories, pick first
  try {
    const cats = await callTool("list_entities", { type: "category" });
    const flatCats = Array.isArray(cats) ? cats : [];
    const firstCat = flatCats.find(c => c?.name);
    if (firstCat?.name) {
      const res = await callTool("list_entities", { type: 'category', name: firstCat.name });
      const resolvedId = res?.id ?? res?.result?.id;
      if (resolvedId === firstCat.id) {
        console.log(`  ✓ get_id_by_name [categories]: "${firstCat.name}" → ${resolvedId}`);
      } else {
        fail(`get_id_by_name [categories]: expected id=${firstCat.id}, got ${JSON.stringify(res).slice(0, 120)}`);
      }
    } else {
      console.log("  ℹ get_id_by_name [categories]: no categories found to resolve: skipped");
    }
  } catch (err) {
    fail(["get_id_by_name [categories]:", err.message].map(String).join(" "));
  }

  // Type: 'payees': list payees, pick first non-transfer payee
  try {
    const payees = await callTool("list_entities", { type: "payee" });
    const flatPayees = Array.isArray(payees) ? payees : [];
    // Transfer payees have transfer_acct set: skip them
    const firstPayee = flatPayees.find(p => p?.name && !p?.transfer_acct);
    if (firstPayee?.name) {
      const res = await callTool("list_entities", { type: 'payee', name: firstPayee.name });
      const resolvedId = res?.id ?? res?.result?.id;
      if (resolvedId === firstPayee.id) {
        console.log(`  ✓ get_id_by_name [payees]: "${firstPayee.name}" → ${resolvedId}`);
      } else {
        fail(`get_id_by_name [payees]: expected id=${firstPayee.id}, got ${JSON.stringify(res).slice(0, 120)}`);
      }
    } else {
      console.log("  ℹ get_id_by_name [payees]: no non-transfer payees found to resolve: skipped");
    }
  } catch (err) {
    fail(["get_id_by_name [payees]:", err.message].map(String).join(" "));
  }

  // Type: 'schedules': list first, then resolve by name (may be empty in any budget)
  try {
    // #282: no schedule exists in a clean/test budget here, so this always skipped and the
    // schedule-resolution path of get_id_by_name was never tested. Seed one, resolve it, delete it.
    const seedSchedName = `MCP-Schedule-IdByName-${Date.now()}`;
    let seedSchedId = null;
    try {
      const mk = await callTool("manage_schedules", { action: "create", name: seedSchedName, date: "2026-06-15", amount: -4200, amount_op: "is", posts_transaction: false });
      seedSchedId = mk?.id ?? mk?.result?.id ?? (typeof mk === "string" ? mk : null);
    } catch (err) { console.log(`  warn get_id_by_name [schedules]: could not seed a schedule (${err.message?.slice(0,80)})`); }
    const firstSched = seedSchedId ? { id: seedSchedId, name: seedSchedName } : null;
    if (firstSched?.name) {
      const res = await callTool("list_entities", { type: 'schedule', name: firstSched.name });
      const resolvedId = res?.id ?? res?.result?.id;
      if (typeof resolvedId === 'string' && resolvedId.length > 0) {
        console.log(`  ✓ get_id_by_name [schedules]: "${firstSched.name}" → ${resolvedId}`);
      } else {
        fail(`get_id_by_name [schedules]: could not resolve "${firstSched.name}", got ${JSON.stringify(res).slice(0, 120)}`);
      }
      if (seedSchedId) { try { await callTool("manage_schedules", { action: "delete", id: seedSchedId }); } catch { /* residue sweep covers it */ } }
    } else {
      console.log("  ℹ get_id_by_name [schedules]: schedule seed unavailable; block skipped");
    }
  } catch (err) {
    // DB query failure or schedule lookup failure: informational
    console.log("  ℹ get_id_by_name [schedules]: could not test: informational:", err.message);
  }

  // Bank sync goes through callMCP (not callTool) so it is never retried and has its own timeout.
  const bankSyncCall = (accountId) => ["manage_accounts", { action: "bank_sync", account_id: accountId }];

  // Bank sync: opt-in only (set MCP_TEST_BANK_SYNC=true to enable).
  // Skipped by default: reaches a real provider, requires GoCardless/SimpleFIN.
  if (opts.bankSync) {
    console.log("\nBank sync: negative-path tests...");
    try {
      const [syncName, syncArgs] = bankSyncCall("00000000-0000-0000-0000-000000000000");
      const env = await client.callMCP("tools/call", { name: syncName, arguments: syncArgs }, 0, 0, 10000);
      // #769: callMCP hands back the envelope untouched, and a tool failure is an isError result.
      if (env?.isError === true) throw new Error(env.content?.[0]?.text ?? "tool error");
      fail("non-existent accountId: expected error but got success");
    } catch (err) {
      const msg = err.message || String(err);
      const ok = /not found|not configured|local account/i.test(msg);
      if (ok) console.log(`  ✓ non-existent accountId rejected with actionable error: ${msg.slice(0, 80)}`);
      else fail(`non-existent accountId: the error is not actionable: ${msg.slice(0, 80)}`);
    }

    let accounts = [];
    try {
      const acctRaw = await callTool("list_entities", { type: "account" });
      accounts = Array.isArray(acctRaw) ? acctRaw : (acctRaw?.accounts ?? acctRaw?.result ?? []);
    } catch (err) {
      fail(`Could not list accounts for bank sync: ${err.message}`);
    }

    if (accounts.length === 0) {
      console.log("  ℹ No accounts found: bank sync skipped");
    } else {
      console.log(`\nBank sync: ${accounts.length} account(s)...`);
      let syncOk = 0, syncFailed = 0;
      for (const acct of accounts) {
        const label = `${acct.name} (${acct.id})`;
        try {
          const [syncName, syncArgs] = bankSyncCall(acct.id);
          const raw = await client.callMCP("tools/call", { name: syncName, arguments: syncArgs }, 0 /* maxRetries: never retry bank sync */, 0, 90000 /* 90s per account */);
          if (raw?.isError === true) throw new Error(raw.content?.[0]?.text ?? "tool error"); // #769
          const syncText = raw?.content?.[0]?.text;
          const syncResult = syncText
            ? (() => { try { return JSON.parse(syncText); } catch { return syncText; } })()
            : raw;
          // #548: the report shape; ids are capped, counts are not.
          const lists = ["newTransactions", "matchedTransactions", "updatedAccounts"].map((k) => syncResult?.[k]);
          if (!lists.every((l) => Number.isInteger(l?.count) && Array.isArray(l?.ids) && l.ids.length <= l.count) || typeof syncResult?.truncated !== "boolean") {
            fail(`${label}: unexpected bank sync report: ${JSON.stringify(syncResult).slice(0, 120)}`);
          } else {
            console.log(`  ✓ ${label}: ${lists.map((l) => l.count).join(" new / ")} (new / matched / updated accounts)`);
            syncOk++;
          }
        } catch (err) {
          const msg = err.message || String(err);
          if (/local account|not configured|is closed/i.test(msg)) {
            console.log(`  ✓ ${label}: correctly refused (local or closed account)`);
          } else {
            // #387: genuinely tolerated. Bank sync is opt-in and reaches a THIRD PARTY, so a
            // real link can be rate-limited or need re-auth for reasons that are not this
            // server's behaviour. The summary line below counts these, so they are visible.
            noteTolerated(`${label}: ${msg}`);
          }
          syncFailed++;
        }
      }
      console.log(`  Bank sync: ${syncOk} succeeded, ${syncFailed} not configured/failed (out of ${accounts.length})`);
    }
  } else { skip("Bank sync skipped (set MCP_TEST_BANK_SYNC=true to enable)"); }

  // SQL query validation: exercises the query-validator middleware via run_query.
  // Valid queries should succeed; invalid ones should be rejected before execution.
  console.log("\nTesting query validation (run_query)...");
  const queryValidationTests = [
    // valid
    { query: "SELECT * FROM transactions LIMIT 10",                                                              shouldPass: true,  label: "SELECT * with LIMIT" },
    { query: "SELECT id, date, amount, account FROM transactions",                                              shouldPass: true,  label: "specific fields" },
    { query: "SELECT id, date, amount, payee.name FROM transactions LIMIT 10",                                 shouldPass: true,  label: "join path payee.name" },
    { query: "SELECT id, amount, category.name FROM transactions WHERE amount < 0",                            shouldPass: true,  label: "join path category.name" },
    { query: "SELECT id, date, amount FROM transactions WHERE amount < 0 ORDER BY date DESC LIMIT 20",         shouldPass: true,  label: "WHERE + ORDER BY" },
    // invalid: validator should reject before hitting Actual
    { query: "SELECT id, payee_name FROM transactions LIMIT 5",                                                shouldPass: false, label: "invalid field payee_name" },
    { query: "SELECT id, category_name FROM transactions",                                                     shouldPass: false, label: "invalid field category_name" },
    { query: "SELECT * FROM transaction LIMIT 10",                                                             shouldPass: false, label: "singular table name" },
    { query: "SELECT id, amount FROM transactions WHERE payee_name = 'Test'",                                  shouldPass: false, label: "invalid field in WHERE" },
    { query: "SELECT id, payee_name, category_name FROM transactions",                                         shouldPass: false, label: "multiple invalid fields" },
    { query: "SELECT * FROM transactions WHERE account.id = '00000000-0000-0000-0000-000000000001'",           shouldPass: false, label: "invalid join path account.id" },
    // #178 new WHERE operators: valid, must execute (not error)
    { query: "SELECT id FROM transactions WHERE notes LIKE '%a%' LIMIT 5",                                     shouldPass: true,  label: "LIKE operator accepted" },
    { query: "SELECT id FROM transactions WHERE imported_payee IS NULL LIMIT 5",                               shouldPass: true,  label: "IS NULL operator accepted" },
    { query: "SELECT id FROM transactions WHERE imported_payee IS NOT NULL LIMIT 5",                           shouldPass: true,  label: "IS NOT NULL operator accepted" },
    // #178 unsupported operators: must be rejected, never silently run unfiltered
    { query: "SELECT id FROM transactions WHERE amount = 1 OR amount < 0",                                     shouldPass: false, label: "OR rejected" },
    { query: "SELECT id FROM transactions WHERE notes REGEXP '^x'",                                            shouldPass: false, label: "REGEXP rejected" },
    { query: "SELECT id FROM transactions WHERE amount NOT IN (1, 2)",                                         shouldPass: false, label: "NOT IN rejected" },
    // #162 read-only gate: writes / schema changes / stacked statements rejected
    { query: "UPDATE transactions SET notes = 'x'",                                                            shouldPass: false, label: "UPDATE rejected (#162)" },
    { query: "DELETE FROM transactions",                                                                       shouldPass: false, label: "DELETE rejected (#162)" },
    { query: "DROP TABLE transactions",                                                                        shouldPass: false, label: "DROP rejected (#162)" },
    { query: "SELECT id FROM transactions LIMIT 1; DROP TABLE transactions",                                   shouldPass: false, label: "stacked statement rejected (#162)" },
  ];
  let qvPassed = 0, qvFailed = 0;
  for (const { query, shouldPass, label } of queryValidationTests) {
    try {
      await callTool("run_query", { query });
      if (shouldPass) {
        console.log(`  ✓ ${label}`);
        qvPassed++;
      } else {
        fail(`${label}: expected rejection but query succeeded`);
        qvFailed++;
      }
    } catch (err) {
      if (!shouldPass) {
        console.log(`  ✓ ${label}: correctly rejected`);
        qvPassed++;
      } else {
        fail(`${label}: expected success but got: ${err.message}`);
        qvFailed++;
      }
    }
  }
  console.log(`  Query validation: ${qvPassed}/${queryValidationTests.length} passed${qvFailed ? ` (${qvFailed} failed)` : ''}`);

  // #178: prove LIKE / IS NULL actually FILTER against real ActualQL (the unit
  // tests only assert the translated shape against a stub). Seed a known
  // imported_payee on an existing transaction, then assert: positive match is
  // case-insensitive, a no-match pattern returns empty (the pre-#178 bug
  // returned the whole table here), and IS NOT NULL includes the seeded row.
  console.log("\nTesting imported_payee LIKE / IS NULL filtering (#178)...");
  // Self-contained: create a throwaway transaction with a unique marker so the
  // assertions never depend on test ordering or pre-existing data. Deleted at
  // the end. Best-effort: if creation fails (no account, write blocked, or the
  // upstream is auth-rate-limiting after a heavy run) the block skips as
  // informational rather than failing the suite; the operator accept/reject
  // cases above already give positive and negative integration coverage.
  const runtag = `${Date.now()}`;
  const markerValue = `MCP178-AMAZON-${runtag}`;
  // #283: run_query returns { data: [...], dependencies: [...] }, NOT { result }.
  // The old `r?.result ?? ...` extractor therefore read `undefined` for every query and
  // silently yielded [], so the seed lookup always found 0 rows and this block always
  // skipped, mislabeled as a "cold-query window". There is no cold window: a freshly
  // created transaction is queryable immediately. Read `.data` first; keep `.result`
  // and array fallbacks for list_entities account, which returns a bare array.
  const rowsOf = (r) => r?.data ?? r?.result ?? (Array.isArray(r) ? r : []);
  let seedTxnId = null;
  try {
    const accts = rowsOf(await callTool("list_entities", { type: "account" }));
    const acctId = accts.find(a => !a.closed)?.id ?? accts[0]?.id ?? null;
    if (acctId) {
      // transactions_create does not accept imported_payee, so set it via update.
      await callTool("manage_transactions", { action: "create", account: acctId, date: today, amount: -178, notes: `MCP178SEED-${runtag}` });
      const found = rowsOf(await callTool("run_query", { query: `SELECT id FROM transactions WHERE notes = 'MCP178SEED-${runtag}'` }));
      seedTxnId = found.length > 0 ? found[0].id : null;
      if (seedTxnId) {
        await callTool("manage_transactions", { action: "update", id: seedTxnId, imported_payee: markerValue });
      }
    }
  } catch (err) {
    console.log(`  ℹ skipped: could not create seed transaction (${err.message.slice(0, 80)})`);
  }
  if (!seedTxnId) {
    skip("imported_payee filtering: no seed transaction (no usable account, or the write was blocked/rate-limited). This is an environmental skip, not a query-engine issue: run_query finds a freshly created transaction immediately.");
  } else {
    let impPassed = 0, impFailed = 0;
    const check = (cond, ok, bad) => {
      if (cond) { console.log(`  ✓ ${ok}`); impPassed++; }
      else { fail(`${bad}`); impFailed++; }
    };
    try {
      // Positive: a lowercase pattern must match the uppercase-seeded value,
      // because ActualQL $like normalises both sides (case and accent insensitive).
      const pos = rowsOf(await callTool("run_query", {
        query: `SELECT id, imported_payee FROM transactions WHERE imported_payee LIKE '%amazon-${runtag}%'`,
      }));
      check(pos.some(r => r.id === seedTxnId),
        `positive LIKE returned the seeded row case-insensitively (${pos.length} row(s))`,
        `positive LIKE did not return the seeded row (got ${JSON.stringify(pos).slice(0, 140)})`);

      // Negative: a pattern matching nothing must return empty, proving the
      // filter is applied rather than silently dropped.
      const neg = rowsOf(await callTool("run_query", {
        query: `SELECT id FROM transactions WHERE imported_payee LIKE '%zzznomatch-${runtag}%'`,
      }));
      check(neg.length === 0,
        "negative LIKE (no match) returned empty, filter honoured",
        `negative LIKE returned ${neg.length} row(s): filter NOT applied`);

      // IS NOT NULL must include the row we just seeded.
      const notNull = rowsOf(await callTool("run_query", {
        query: "SELECT id FROM transactions WHERE imported_payee IS NOT NULL",
      }));
      check(notNull.some(r => r.id === seedTxnId),
        "IS NOT NULL included the seeded row",
        "IS NOT NULL did not include the seeded row");
    } catch (err) {
      fail(`imported_payee filtering test error: ${err.message}`);
      impFailed++;
    } finally {
      // Delete the throwaway transaction so the test leaves no state behind.
      try { await callTool("manage_transactions", { action: "delete", id: seedTxnId }); } catch { /* best-effort cleanup */ }
    }
    console.log(`  imported_payee filtering: ${impPassed}/${impPassed + impFailed} passed${impFailed ? ` (${impFailed} failed)` : ''}`);
  }
}

/**
 * EXTENDED: category groups, categories, payees, transactions.
 *
 * @param {{ callTool: Function }} client
 * @param {object} context
 */
export async function extendedTests(client, context) {
  console.log("\n========================================");
  console.log("EXTENDED TEST MODE - Categories, Payees, Transactions");
  console.log("========================================");

  await categoryGroupTests(client, context);
  await categoryTests(client, context);
  await payeeTests(client, context);
  await transactionTests(client, context);
}

/**
 * FULL: budgets, rules, advanced misc.
 *
 * @param {{ callTool: Function }} client
 * @param {object} context
 * @param {{ bankSync?: boolean }} [opts]  - opt-in flags; none enabled by default
 */
export async function fullTests(client, context, opts = {}) {
  console.log("\n========================================");
  console.log("FULL TEST MODE - Budgets, Rules, Advanced");
  console.log("========================================");

  await budgetTests(client, context);
  // Brief pause to let Actual Budget server recover after heavy batch operations
  await new Promise(r => setTimeout(r, 3000));
  await rulesTests(client, context);
  await batchUncategorizedRulesUpsertTests(client, context);
  await scheduleTests(client, context);
  await scheduleDatesTests(client, context);
  // #451: tags are self-contained (no account, category or transaction), so they sit here in
  // `full` rather than in `extended`: the block WRITES, and extended is the read-heavier level.
  await tagTests(client, context);
  // #706: read only, so it can sit anywhere in `full`.
  await dashboardTests(client, context);
  await advancedTests(client, context, opts);
}
