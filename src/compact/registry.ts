import type { CompactToolSpec } from './types.js';
import { getContext } from './tools/get_context.js';
import { listBudgetMonths } from './tools/list_budget_months.js';
import { listEntities } from './tools/list_entities.js';
import { manageAccounts } from './tools/manage_accounts.js';
import { manageDashboards } from './tools/manage_dashboards.js';
import { manageCategories } from './tools/manage_categories.js';
import { managePayees } from './tools/manage_payees.js';
import { manageRules } from './tools/manage_rules.js';
import { manageBudgetFiles } from './tools/manage_budget_files.js';
import { manageBudgetMonths } from './tools/manage_budget_months.js';
import { manageSchedules } from './tools/manage_schedules.js';
import { manageTransactions } from './tools/manage_transactions.js';
import { runQuery } from './tools/run_query.js';
import { searchTransactions } from './tools/search_transactions.js';
import { summarizeTransactions } from './tools/summarize_transactions.js';

/**
 * Every compact tool this server can publish (#671). Each compact tool lands in its own
 * ticket (#672 onward) by appending one spec here. A compact tool is NOT in IMPLEMENTED_TOOLS
 * or src/tools/index.ts: the legacy registry stays 85 tools.
 */
export const COMPACT_TOOLS: readonly CompactToolSpec[] = [getContext, listEntities, searchTransactions, summarizeTransactions, listBudgetMonths, runQuery, manageTransactions, manageAccounts, manageCategories, managePayees, manageRules, manageSchedules, manageBudgetMonths, manageBudgetFiles, manageDashboards];

/**
 * Legacy tools no compact tool wraps, on purpose (#669): the session tools administer the
 * connection pool, not budget data. The one list the parity test, the new-tool completeness test
 * and the migration table generator (scripts/docs/migration.mjs) all import, so there is no second copy.
 */
export const OUT_OF_SCOPE: readonly string[] = ['actual_session_list', 'actual_session_close'];
