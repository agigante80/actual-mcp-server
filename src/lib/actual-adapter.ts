import type { components } from '../../generated/actual-client/types.js';
import { subtransactionsSum } from './schemas/common.js';
import { DEFAULT_WIDTH, defaultHeight, metaProblem } from './schemas/dashboards.js';

type LayoutEntry = { widget_id: string; x: number; y: number; width: number; height: number };

import { AsyncLocalStorage } from 'async_hooks';
import { randomUUID } from 'node:crypto';
import api from '@actual-app/api';

// @actual-app/api is a CJS package (no "type" field). In NodeNext/ESM context TypeScript
// cannot expose its named exports via static import syntax. At runtime the default import
// IS module.exports, so all methods are accessible as properties.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const {
  addTransactions: rawAddTransactionsUnguarded,
  getAccounts: rawGetAccounts,
  importTransactions: rawImportTransactionsUnguarded,
  getTransactions: rawGetTransactions,
  getCategories: rawGetCategories,
  createCategory: rawCreateCategoryUnguarded,
  getPayees: rawGetPayees,
  getCommonPayees: rawGetCommonPayees,
  createPayee: rawCreatePayeeUnguarded,
  getBudgetMonths: rawGetBudgetMonths,
  getBudgetMonth: rawGetBudgetMonth,
  setBudgetAmount: rawSetBudgetAmountUnguarded,
  createAccount: rawCreateAccountUnguarded,
  updateAccount: rawUpdateAccountUnguarded,
  getAccountBalance: rawGetAccountBalance,
  updateTransaction: rawUpdateTransactionUnguarded,
  deleteTransaction: rawDeleteTransactionUnguarded,
  updateCategory: rawUpdateCategoryUnguarded,
  deleteCategory: rawDeleteCategoryUnguarded,
  updatePayee: rawUpdatePayeeUnguarded,
  deletePayee: rawDeletePayeeUnguarded,
  deleteAccount: rawDeleteAccountUnguarded,
  getRules: rawGetRules,
  createRule: rawCreateRuleUnguarded,
  updateRule: rawUpdateRuleUnguarded,
  deleteRule: rawDeleteRuleUnguarded,
  setBudgetCarryover: rawSetBudgetCarryoverUnguarded,
  closeAccount: rawCloseAccountUnguarded,
  reopenAccount: rawReopenAccountUnguarded,
  getCategoryGroups: rawGetCategoryGroups,
  createCategoryGroup: rawCreateCategoryGroupUnguarded,
  updateCategoryGroup: rawUpdateCategoryGroupUnguarded,
  deleteCategoryGroup: rawDeleteCategoryGroupUnguarded,
  mergePayees: rawMergePayeesUnguarded,
  mergeTransactions: rawMergeTransactionsUnguarded,
  getPayeeRules: rawGetPayeeRules,
  holdBudgetForNextMonth: rawHoldBudgetForNextMonthUnguarded,
  resetBudgetHold: rawResetBudgetHoldUnguarded,
  runQuery: rawRunQuery,
  runBankSync: rawRunBankSyncUnguarded,
  getBudgets: rawGetBudgets,
  getIDByName: rawGetIDByName,
  getServerVersion: rawGetServerVersion,
  getSchedules: rawGetSchedules,
  getScheduleDates: rawGetScheduleDates,
  createSchedule: rawCreateScheduleUnguarded,
  updateSchedule: rawUpdateScheduleUnguarded,
  deleteSchedule: rawDeleteScheduleUnguarded,
  getTags: rawGetTags,
  getDashboardPages: rawGetDashboardPages,
  getDashboardWidgets: rawGetDashboardWidgets,
  createDashboardPage: rawCreateDashboardPageUnguarded,
  renameDashboardPage: rawRenameDashboardPageUnguarded,
  deleteDashboardPage: rawDeleteDashboardPageUnguarded,
  resetDashboard: rawResetDashboardUnguarded,
  addDashboardWidget: rawAddDashboardWidgetUnguarded,
  updateDashboardWidget: rawUpdateDashboardWidgetUnguarded,
  removeDashboardWidget: rawRemoveDashboardWidgetUnguarded,
  copyDashboardWidget: rawCopyDashboardWidgetUnguarded,
  updateDashboard: rawUpdateDashboardUnguarded,
  createTag: rawCreateTagUnguarded,
  updateTag: rawUpdateTagUnguarded,
  deleteTag: rawDeleteTagUnguarded,
  getNote: rawGetNote,
  updateNote: rawUpdateNoteUnguarded,
  exportBudget: rawExportBudget,
  importBudget: rawImportBudgetUnguarded,
  getPreferences: rawGetPreferences,
  getAccountGroups: rawGetAccountGroups,
  createAccountGroup: rawCreateAccountGroupUnguarded,
  updateAccountGroup: rawUpdateAccountGroupUnguarded,
  deleteAccountGroup: rawDeleteAccountGroupUnguarded,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} = api as any;
import { EventEmitter } from 'events';
import { parseEditorAutomations, parseJsonColumn, shapeCategoryAutomations, templateSource, toStoredAutomations, PERCENTAGE_SOURCES, type EditorAutomations, type NoteAutomations } from './schemas/automations.js';
import observability from '../observability.js';
import { retry, isRetryableError, isRateLimitError } from './retry.js';
import { withOpTimeout, runAbandonable, assertOperationLive } from './opTimeout.js';
import { markInitFailure } from './init-failure.js';
import { MAX_BUDGET_AMOUNT_CENTS } from './budget-limits.js';
import { incomeSetAmountRefusal, incomeTransferRefusal, isTrackingBudgetMonth } from './actual-adapter/budget-income.js';
import {
  AUTOMATIONS_UI_DISABLED_MESSAGE, DEFAULT_SETTLE, GOAL_TEMPLATES_DISABLED_MESSAGE, GOAL_TEMPLATES_FLAG, GOAL_TEMPLATES_UI_FLAG, KNOWN_APPLY_REPLIES, NOTE_SWITCH_MESSAGE, PERCENTAGE_SOURCE_MESSAGE, UNNAMED_SCHEDULE_MESSAGE, canonicalJson, readUntilMatches, KNOWN_CLEANUP_REPLIES, TRACKING_BUDGET_MESSAGE,
  assertMonthInRange, diffMonthRows, isFlagOn, matchingCheckEntries, monthCategoryRows, readReply, readUntilSettled, templateCheckMessage,
  type BudgetChange,
} from './actual-adapter/budget-templates.js';
import { ConflictRefusal, FeatureDisabledRefusal, LockedRefusal, NoDefaultBudgetRefusal, NotFoundRefusal, OutOfRangeRefusal, UpstreamReportedError, constraintErrorMsg, errorLogFields, isPreflightRefusal } from './errors.js';

// #800: every raw WRITE binding refuses to run once its operation was abandoned after the write
// timeout (see opTimeout.ts). One chokepoint at the binding, so no tool or adapter call site
// changes and a new write method inherits it. Per-site checks were rejected (#390/#393: they miss
// a site). Reads, runQuery, exportBudget and getServerVersion stay unwrapped on purpose.
const guarded = <A extends unknown[], R>(fn: (...a: A) => R) => (...a: A): R => {
  assertOperationLive();
  return fn(...a);
};
const rawAddTransactions = guarded(rawAddTransactionsUnguarded);
const rawImportTransactions = guarded(rawImportTransactionsUnguarded);
const rawSetBudgetAmount = guarded(rawSetBudgetAmountUnguarded);
const rawCreateAccount = guarded(rawCreateAccountUnguarded);
const rawUpdateAccount = guarded(rawUpdateAccountUnguarded);
const rawUpdateTransaction = guarded(rawUpdateTransactionUnguarded);
const rawDeleteTransaction = guarded(rawDeleteTransactionUnguarded);
const rawCreateCategory = guarded(rawCreateCategoryUnguarded);
const rawUpdateCategory = guarded(rawUpdateCategoryUnguarded);
const rawDeleteCategory = guarded(rawDeleteCategoryUnguarded);
const rawCreatePayee = guarded(rawCreatePayeeUnguarded);
const rawUpdatePayee = guarded(rawUpdatePayeeUnguarded);
const rawDeletePayee = guarded(rawDeletePayeeUnguarded);
const rawDeleteAccount = guarded(rawDeleteAccountUnguarded);
const rawCreateRule = guarded(rawCreateRuleUnguarded);
const rawUpdateRule = guarded(rawUpdateRuleUnguarded);
const rawDeleteRule = guarded(rawDeleteRuleUnguarded);
const rawSetBudgetCarryover = guarded(rawSetBudgetCarryoverUnguarded);
const rawCloseAccount = guarded(rawCloseAccountUnguarded);
const rawReopenAccount = guarded(rawReopenAccountUnguarded);
const rawCreateCategoryGroup = guarded(rawCreateCategoryGroupUnguarded);
const rawUpdateCategoryGroup = guarded(rawUpdateCategoryGroupUnguarded);
const rawDeleteCategoryGroup = guarded(rawDeleteCategoryGroupUnguarded);
const rawMergePayees = guarded(rawMergePayeesUnguarded);
const rawMergeTransactions = guarded(rawMergeTransactionsUnguarded);
const rawHoldBudgetForNextMonth = guarded(rawHoldBudgetForNextMonthUnguarded);
const rawResetBudgetHold = guarded(rawResetBudgetHoldUnguarded);
const rawRunBankSync = guarded(rawRunBankSyncUnguarded);
const rawCreateSchedule = guarded(rawCreateScheduleUnguarded);
const rawUpdateSchedule = guarded(rawUpdateScheduleUnguarded);
const rawDeleteSchedule = guarded(rawDeleteScheduleUnguarded);
const rawCreateTag = guarded(rawCreateTagUnguarded);
const rawUpdateTag = guarded(rawUpdateTagUnguarded);
const rawDeleteTag = guarded(rawDeleteTagUnguarded);
const rawCreateDashboardPage = guarded(rawCreateDashboardPageUnguarded);
const rawRenameDashboardPage = guarded(rawRenameDashboardPageUnguarded);
const rawDeleteDashboardPage = guarded(rawDeleteDashboardPageUnguarded);
const rawResetDashboard = guarded(rawResetDashboardUnguarded);
const rawAddDashboardWidget = guarded(rawAddDashboardWidgetUnguarded);
const rawUpdateDashboardWidget = guarded(rawUpdateDashboardWidgetUnguarded);
const rawRemoveDashboardWidget = guarded(rawRemoveDashboardWidgetUnguarded);
const rawCopyDashboardWidget = guarded(rawCopyDashboardWidgetUnguarded);
const rawUpdateDashboard = guarded(rawUpdateDashboardUnguarded);
const rawUpdateNote = guarded(rawUpdateNoteUnguarded);
const rawImportBudget = guarded(rawImportBudgetUnguarded);
const rawCreateAccountGroup = guarded(rawCreateAccountGroupUnguarded);
const rawUpdateAccountGroup = guarded(rawUpdateAccountGroupUnguarded);
const rawDeleteAccountGroup = guarded(rawDeleteAccountGroupUnguarded);
import { amountOpMismatch } from './schemas/schedule-amount.js';
import { findMatchingRule, type RuleCondition } from './rule-matching.js';
import logger from '../logger.js';
import { checkServerVersionOnce } from './server-version-guard.js';
import config from '../config.js';
import { budgetRegistry, getDefaultBudget } from './actual-adapter/configured-budgets.js';
import { formatBudgetRegistrySummary, logSafeOrigin, summarizeBudgetRegistry, type BudgetConfig, type BudgetRegistrySummary } from './budget-registry.js';
import { getPreferredBudgetSyncId, setPreferredBudgetSyncId, pickAllowedPreferredBudget } from './budget-preference-store.js';
import { requestContext, type RequestStore } from './requestContext.js';
import { connectionPool } from './ActualConnectionPool.js';
import { isApiInitialized, setApiInitialized, getLoadedBudgetSyncId, awaitAbandonedBudgetLoad, hasPendingBudgetLoad, isApiLoggedInTo, setLoginsSpanServers } from './apiState.js';
import { initApiLoggedIn } from './apiLogin.js';
import { listRemoteBudgetFiles } from './remoteBudgetFiles.js';
import { withApiLock } from './apiLock.js';
import { loadBudgetTracked, importBudgetTracked } from './budgetLoader.js';

setLoginsSpanServers(
  new Set([
    JSON.stringify([config.ACTUAL_SERVER_URL, config.ACTUAL_PASSWORD]),
    ...[...budgetRegistry.values()].map(b => JSON.stringify([b.serverUrl, b.password || ''])),
  ]).size > 1,
);

// #621: counts and schemes only; budget names and server hosts stay out of the startup log.
logger.info(`[ADAPTER] ${formatBudgetRegistrySummary(budgetRegistry)}`);

/** #623: the registry's counts and schemes for the startup record. Reads config only, never Actual. */
export function getBudgetRegistrySummary(): BudgetRegistrySummary {
  return summarizeBudgetRegistry(budgetRegistry);
}

/**
 * Per-session active budget. Map from sessionId to a lowercased configured name,
 * or, in discovery mode, a Sync ID plus the configured name when present.
 *
 * Issue #156: previously a single module-level `activeBudgetKey` was shared
 * across all sessions. In multi-user OIDC mode that meant one user's
 * actual_budgets_switch silently flipped the active budget for every other
 * concurrent session, leaking financial data across tenants. The per-session
 * map closes that hole: each MCP sessionId has its own slot.
 *
 * Sessions without an entry (or callers outside any requestContext.run scope:
 * stdio mode, startup health checks) fall back to the env-default budget
 * (first entry in budgetRegistry).
 *
 * Lifecycle (#564): entries are released on EVERY session end. The HTTP
 * transport's teardownSession (idle eviction, the #530 orphan sweep, a client
 * DELETE) calls clearSessionBudgetState, and actual_session_close does too (it
 * also covers stdio). connectionPool.shutdownConnection does NOT release them:
 * switchBudget calls it to drop the stale pool entry and must keep the selection.
 *
 * Every write goes through setSessionBudget, which skips a session the transport
 * layer no longer holds, so a switch or a #189 restore that was in flight across
 * the teardown cannot re-create the entry after it was released.
 */
type SessionBudgetSelection = string | { syncId: string; configuredName?: string };
const sessionBudgetState = new Map<string, SessionBudgetSelection>();

/**
 * #564: is this session still held by its transport? The HTTP server registers
 * `transports.has`; the default (stdio, unit tests, scripts) treats every session
 * as live, which is the behaviour before #564.
 */
let isSessionLive: (sessionId: string) => boolean = () => true;

/** #563: why a queued write whose session ended before it ran was refused. */
const SESSION_ENDED_BEFORE_WRITE =
  'The session ended before this write ran, so it was not applied. Start a new session and retry.';

/**
 * #909: why a queued write was refused at dispatch because the session's resolved budget is no
 * longer the one it was issued against. No tool name, so one text fits the compact and legacy
 * surfaces. Carries no budget name, Sync ID or URL.
 */
const BUDGET_CHANGED_BEFORE_WRITE =
  'The active budget changed after this write was issued and before it ran, so it was not applied. ' +
  'Check which budget is active and re-issue the write if it is still wanted.';

/**
 * #909 (M1): the budget a session's in-flight switchBudget is moving it to. Set by switchBudget
 * before its first await and cleared in its finally, so a failed switch leaves nothing behind.
 * `settled` resolves (never rejects) when that switch is over. A write issued while a switch is in
 * flight waits for it OUTSIDE any lock (queueWriteOperation holds none, and the switch may be
 * waiting for the api lock, so waiting inside the drain would deadlock) and is then pinned to the
 * target: it runs when the switch committed, and is refused at dispatch when the switch failed.
 */
const pendingSwitches = new Map<string, { target: { syncId: string; serverUrl: string }; settled: Promise<void> }>();

export function setSessionLivenessCheck(check: (sessionId: string) => boolean): void {
  isSessionLive = check;
}

function setSessionBudget(sessionId: string, budget: BudgetConfig, discovery: boolean): void {
  if (!isSessionLive(sessionId)) {
    logger.debug(`[ADAPTER] Session ${sessionId} ended before its budget selection was committed; not recording it`);
    return;
  }
  const name = budget.name.toLowerCase();
  const configuredName = isConfiguredBudget(budget) ? budget.name : undefined;
  sessionBudgetState.set(sessionId, discovery ? { syncId: budget.syncId, configuredName } : name);
}

export function pinSessionBudget(sessionId: string, budget: BudgetConfig): void {
  setSessionBudget(sessionId, budget, true);
}

export function isConfiguredBudget(budget: BudgetConfig): boolean {
  return budgetRegistry.get(budget.name.toLowerCase()) === budget;
}

// #689: a discovered file is named by its owner, who may be another user. Since a session can
// now start on one without an explicit switch, log lines name operator-configured budgets only.
function budgetLogName(budget: BudgetConfig): string {
  return isConfiguredBudget(budget) ? budget.name : 'discovered file';
}

function requestBudgets(): BudgetConfig[] {
  const entries = [...budgetRegistry.values()];
  const store = requestContext.getStore();
  if (!config.AUTH_BUDGET_DISCOVERY || !store?.discoveredBudgets) return entries;

  const metadata = new Map(store.discoveredBudgets.map(file => [file.syncId, file]));
  const allowed = new Set(store.allowedBudgets);
  const selectable = entries.filter(entry => allowed.has(entry.syncId) &&
    (!metadata.get(entry.syncId)?.encrypted || Boolean(entry.encryptionPassword)));
  const configuredIds = new Set(entries.map(entry => entry.syncId));
  for (const file of metadata.values()) {
    if (!configuredIds.has(file.syncId) && !file.encrypted && allowed.has(file.syncId)) {
      selectable.push({ syncId: file.syncId, name: file.name, serverUrl: config.ACTUAL_SERVER_URL,
        password: config.ACTUAL_PASSWORD });
    }
  }
  return selectable;
}

export function isSelectableBudget(budget: BudgetConfig): boolean {
  return requestBudgets().some(entry => entry.syncId === budget.syncId && entry.name === budget.name);
}

type BudgetFile = Pick<BudgetConfig, 'syncId' | 'name' | 'serverUrl'>;

/** Listing and refusals use this grant-filtered view. Only requestBudgets() determines what can open. */
function lockedBudgets(): BudgetFile[] {
  const store = requestContext.getStore();
  if (!config.AUTH_BUDGET_DISCOVERY || !store?.discoveredBudgets) return [];
  const allowed = new Set(store.allowedBudgets);
  const entries = [...budgetRegistry.values()];
  const keyed = new Set(entries.filter(entry => entry.encryptionPassword).map(entry => entry.syncId));
  return store.discoveredBudgets
    .filter(file => file.encrypted && allowed.has(file.syncId) && !keyed.has(file.syncId))
    .map(file => {
      const configured = entries.find(entry => entry.syncId === file.syncId);
      return { syncId: file.syncId, name: configured?.name ?? file.name,
        serverUrl: configured?.serverUrl ?? config.ACTUAL_SERVER_URL };
    });
}

function activeBudgetRefusal(): Error {
  const locked = lockedBudgets();
  if (locked.length) {
    const sessionId = requestContext.getStore()?.sessionId;
    const pin = sessionId ? sessionBudgetState.get(sessionId) : undefined;
    const pinnedId = typeof pin === 'string' ? budgetRegistry.get(pin)?.syncId : pin?.syncId;
    if (pinnedId && locked.some(file => file.syncId === pinnedId)) return new LockedRefusal(pinnedId);
    if (requestBudgets().length === 0) return new LockedRefusal(locked[0].syncId, locked.length);
  }
  return new Error("Budget ACL: the active budget is not in this session's allowedBudgets. " +
    'Call actual_budgets_list_available and switch to a permitted budget.');
}

function getActiveBudgetConfig(): BudgetConfig {
  const { budget, restoredForSession } = resolveActiveBudgetInternal();
  // #189 Phase 1: memoize the restored preference into the session slot so subsequent calls take
  // the fast path. This is the ONLY side effect of resolution, and it is a lazy write, not a switch.
  if (restoredForSession) setSessionBudget(restoredForSession, budget, false);
  return budget;
}

/**
 * #909: the budget the current (or the given) request context resolves to, with NO side effect:
 * no api call, no lock, no load, no setSessionBudget, no preference write. The write queue records
 * this at enqueue and compares it at dispatch, so a #189 restore (which resolves to the same budget
 * on both sides) never counts as a change. Throws what getActiveBudgetConfig throws.
 */
function resolveActiveBudget(store?: RequestStore): BudgetConfig {
  if (store && store !== requestContext.getStore()) {
    return requestContext.run(store, () => resolveActiveBudgetInternal().budget);
  }
  return resolveActiveBudgetInternal().budget;
}

function sameBudget(a: { syncId: string; serverUrl: string }, b: { syncId: string; serverUrl: string }): boolean {
  return a.syncId === b.syncId && a.serverUrl === b.serverUrl;
}

function resolveActiveBudgetInternal(): { budget: BudgetConfig; restoredForSession?: string } {
  // _resolveSessionId is declared below; function declarations hoist so this
  // call works at runtime. If we're not in any requestContext.run scope (stdio,
  // startup health checks), sessionId is undefined and we fall back to the
  // explicitly configured default, when one exists.
  const store = requestContext.getStore();
  const sessionId = store?.sessionId;
  const discovered = config.AUTH_BUDGET_DISCOVERY ? store?.discoveredBudgets : undefined;
  if (sessionId) {
    const key = sessionBudgetState.get(sessionId);
    if (key) {
      if (typeof key !== 'string') {
        if (!discovered) throw activeBudgetRefusal();
        const selected = requestBudgets().find(entry => entry.syncId === key.syncId &&
          (key.configuredName === undefined || entry.name === key.configuredName));
        if (!selected) throw activeBudgetRefusal();
        return { budget: selected };
      }
      const found = budgetRegistry.get(key);
      if (found) return { budget: found };
    }
  }

  if (discovered && store) {
    const selectable = requestBudgets();
    const preferred = pickAllowedPreferredBudget(
      getPreferredBudgetSyncId(store.principal), store.allowedBudgets, selectable,
    );
    if (preferred) return { budget: preferred };
    const configured = selectable.find(isConfiguredBudget);
    if (config.ACTUAL_BUDGET_SYNC_ID && configured) return { budget: configured };

    // Count permitted files before removing encrypted or configured rows. Another
    // owner's share must not become the default just because it is the only usable file.
    const allowed = new Set(store.allowedBudgets);
    const permitted = new Set(discovered.filter(file => allowed.has(file.syncId)).map(file => file.syncId));
    const first = selectable[0];
    // Multiple names for one file still describe a single target. Aliases pointing at
    // different servers require an explicit selection even when the Sync ID matches.
    if (permitted.size === 1 && first && permitted.has(first.syncId) &&
        selectable.every(entry => entry.syncId === first.syncId && entry.serverUrl === first.serverUrl)) return { budget: first };
    // The default sentinel preserves connection-free listing. The live ACL refuses its use.
    return { budget: getDefaultBudget() };
  }

  if (sessionId) {
    // #189 Phase 1: no in-session selection yet (e.g. a fresh session after a
    // server restart + client re-initialize). Restore the principal's persisted
    // budget, but ONLY if the live ACL still permits it (pickAllowedPreferredBudget
    // re-checks allowedBudgets, so a stale preference can never widen access).
    // Memoize into the session slot so subsequent calls take the fast path above.
    const restored = pickAllowedPreferredBudget(
      getPreferredBudgetSyncId(store?.principal),
      store?.allowedBudgets,
      [...budgetRegistry.values()],
    );
    if (restored) return { budget: restored, restoredForSession: sessionId };
  }
  // #572: a restricted caller with no selection and no restorable preference starts
  // on its FIRST PERMITTED budget in registry order (the order the operator controls
  // and every listing shows; the allow-list is a set), instead of the default it may
  // not use. Keyed on the list, not the auth mode, so OIDC restricted principals get
  // it too: before #572 one whose list excluded the default got "Budget ACL:" on every
  // call until it switched. With no restricting list, or nothing in the registry
  // permitted, this is the default as before, and _enforceBudgetAcl then refuses.
  // Not memoised: a later switch writes the session slot, and the next call
  // recomputes the same answer from the same list.
  const values = [...budgetRegistry.values()];
  const restricting = restrictingAllowList(store?.allowedBudgets);
  if (config.ACTUAL_BUDGET_SYNC_ID && restricting) {
    const permitted = values.find(b => restricting.includes(b.syncId));
    if (permitted) return { budget: permitted };
  }
  return { budget: getDefaultBudget() };
}

/**
 * #571: the budget a NEW session should open on, resolved before its session id is live.
 *
 * httpServer opens the pool connection from `onsessioninitialized`, which runs inside the
 * initialize request's context: principal and ACL are there, the session id is not yet. Without
 * the id, getActiveBudgetConfig cannot restore the #189 preference, so the connection logged in
 * to the DEFAULT server and downloaded the default budget even when the session's budget lives
 * on another server, and the session's first call then asked the default server for it.
 *
 * Runs getActiveBudgetConfig with the id added to the CURRENT context, so the ACL and principal
 * of the initialize request still decide. Its memoisation goes through setSessionBudget, which
 * the isSessionLive guard keeps from recording a session that already ended.
 *
 * Shape credit: @jospaquim (PR #569).
 */
export function initialBudgetForSession(sessionId: string): BudgetConfig | undefined {
  const store = requestContext.getStore() ?? {};
  try {
    return requestContext.run({ ...store, sessionId }, getActiveBudgetConfig);
  } catch (err) {
    if (err instanceof NoDefaultBudgetRefusal) return undefined;
    throw err;
  }
}

/**
 * Global API session mutex.
 * @actual-app/api is a singleton with a single SQLite connection — concurrent
 * init/shutdown pairs corrupt the session.  All callers (reads via withActualApi,
 * writes via processWriteQueue) must acquire this lock before touching the API.
 */

/**
 * #390: make the loaded budget a CHECKED PRECONDITION of an operation rather than a side
 * effect of whoever opened a session last.
 *
 * MUST be called inside the api lock. Outside it, another session can change the loaded budget
 * between this check and the operation, which is the race this closes rather than narrows.
 *
 * The bug it fixes: `@actual-app/api` is process-global with ONE loaded budget, and both
 * re-entry paths skip the download for good reasons of their own (`getConnection` returns
 * early for an initialised entry; `initActualApiForOperation` returns early when the singleton
 * is live, which is #134's fix for the #127 auth burst). Together they meant a session operated
 * on whatever budget was loaded last, by anyone. Reproduced: session A opened on budget A and
 * wrote to it, session B opened and switched to budget B, and session A's NEXT write landed in
 * budget B.
 *
 * The budget ACL could not see this: `_enforceBudgetAcl` validates the budget the session
 * BELIEVES it is on, while the operation executes against whatever is loaded, so the check and
 * the effect were on different budgets.
 *
 * Cost in the common case is one string comparison. A single-budget deployment always resolves
 * the same syncId, so nothing extra is downloaded and no upstream call is added.
 */

/**
 * #390: make the loaded budget a CHECKED PRECONDITION of an operation rather than a side
 * effect of whoever opened a session last.
 *
 * MUST be called inside the api lock. Outside it, another session can change the loaded budget
 * between this check and the operation.
 *
 * The bug: `@actual-app/api` is process-global with ONE loaded budget, and both re-entry paths
 * skip the download for good reasons of their own (`getConnection` returns early for an
 * initialised entry; `initActualApiForOperation` returns early when the singleton is live,
 * which is #134's fix for the #127 auth burst). Together they meant a session operated on
 * whatever budget was loaded last, by anyone. The budget ACL could not see it: it validates the
 * budget the session BELIEVES it is on while the operation executes against whatever is loaded.
 *
 * Cost in the common case is one string comparison; a single-budget deployment always resolves
 * the same syncId and downloads nothing. The multi-budget cost is real and is tracked as #391.
 */
/**
 * #908: set when the sync of the OUTGOING budget at a re-selection failed. Module state, safe
 * because it is written only inside the api lock; the write drain clears it at its start and
 * takes it after each re-selection, so a value left by withActualApiWrite cannot leak in.
 */
let outgoingSyncFailed = false;

/** Fixed text, no upstream error (it can carry the server URL, #438). */
const WRITE_UNCONFIRMED_WARNING =
  'The change was applied, but the Actual server did not confirm it (sync failed). ' +
  'Read it back before repeating this write; repeating it may apply it twice.';

async function ensureLoadedBudgetMatchesSession(): Promise<void> {
  if (_skipApiInitForTests) return;

  // #393: no wait here any more. Settling an abandoned load is part of acquiring the api lock,
  // and both callers of this function are already inside it. Guarding per call site is what
  // produced the two P0s in #393; see withApiLock for why it moved.

  if (!isApiInitialized()) {
    // "The init path will download correctly" is true for the LEGACY branch and false for the
    // POOLED one, which skips init entirely by design (#134). Returning here let a pooled
    // operation run against a singleton nobody had loaded for it, which is how the abandoned-
    // load test caught this: session B's failed session-open poisoned the singleton, A's
    // precondition returned early on that, and A's raw call then ran while B's abandoned
    // download landed. Initialise explicitly instead. No recursion: initActualApiForOperation
    // only calls back into here when the singleton IS live, and it is not.
    await initActualApiForOperation();
    // #799: a budget load changes what every listing means; a drain can span budgets.
    invalidateDrainListing('accounts', 'categories', 'categoryGroups', 'payees');
    return;
  }

  const wanted = getActiveBudgetConfig();
  const loaded = getLoadedBudgetSyncId();
  // #571: the sync id alone is not a match. The same sync id can exist on two servers (a budget
  // copied between them), and a match against the wrong server would run this session's
  // operation on the other server's copy.
  if (loaded === wanted.syncId && isApiLoggedInTo(loginOf(wanted))) return;

  // Deliberately a WARN: reaching here means two sessions are on different budgets and this
  // one would otherwise have operated on the other's data.
  logger.warn('[ADAPTER] loaded budget does not match this session; re-selecting before the operation', {
    loadedSyncId: loaded ?? null,
    wantedSyncId: wanted.syncId,
    budget: budgetLogName(wanted),
  });

  // Push anything pending for the budget we are about to close. Since #390 made re-selection
  // per operation, a drain can now change budgets MID-BATCH, and the single trailing api.sync()
  // covers only the last one. Without this, an earlier session's write is applied locally and
  // silently waits for the next load of that budget to propagate, which an ephemeral data dir
  // would lose entirely. Runs on a cross-login re-selection too, while the old login is still
  // current: initApiLoggedIn's close deliberately does not sync (see there for the out-of-sync
  // failure a syncing close caused at session open), so this is the only sync the outgoing budget
  // gets. It is still a sync of a copy that may be stale if another process wrote the data dir:
  // #575 tracks that hazard, which every sync here and after writes shares.
  if (loaded) {
    try {
      await withOpTimeout(() => (api as unknown as { sync: () => Promise<unknown> }).sync(), 'sync');
    } catch (syncErr) {
      outgoingSyncFailed = true;   // #908
      logger.warn('[ADAPTER] could not sync the outgoing budget before re-selecting', {
        loadedSyncId: loaded,
        error: syncErr instanceof Error ? syncErr.message : String(syncErr),
      });
    }
  }

  await loadBudgetOnItsServer(wanted);
}

function loginOf(budget: BudgetConfig): { serverUrl: string; password: string } {
  return { serverUrl: budget.serverUrl, password: budget.password || '' };
}

/**
 * #571: load a budget over a login to the server that HOLDS it. MUST be called inside the api lock.
 *
 * Every re-selection over a live singleton goes through here (the #390 precondition, which the
 * kept-alive stdio singleton of #419 reaches too, and switchBudget's same-auth fast path). Both
 * used to download over whatever login the singleton already had, which is right on a single
 * server and wrong as soon as another session has logged the singleton in to a different one:
 * reproduced live as a session on server X failing every call with "Budget not found" for as
 * long as a session on server Y was active.
 *
 * Same server: no new login, so the #127 auth burst #134 removed does not come back.
 *
 * Different or unknown server: log in to the budget's own server with the budget's own password
 * through initApiLoggedIn, which first clears the records and closes the outgoing budget WITHOUT
 * syncing it, then download. The #390 precondition syncs the outgoing budget before calling here;
 * switchBudget's same-auth fast path does not, so a pending change there syncs at that budget's
 * next load.
 *
 * Failure: initApiLoggedIn clears the loaded-budget and login records before anything else, so
 * any failure leaves both unknown, the next operation of ANY session re-selects, and the error
 * reaches the caller as an ordinary tool error. The live flag is deliberately NOT cleared:
 * clearing it would send every session through the legacy per-operation init (the #127 burst)
 * until a new session happened to open, while the cleared records already force the one re-login
 * that recovery needs.
 *
 * Never takes the api lock itself: the lock is not reentrant and every caller already holds it.
 */
async function loadBudgetOnItsServer(budget: BudgetConfig): Promise<void> {
  const login = loginOf(budget);
  try {
    if (!isApiLoggedInTo(login)) {
      logger.info(`[ADAPTER] logging the api in to ${logSafeOrigin(budget.serverUrl)} before loading "${budgetLogName(budget)}"`);
      await withAuthRetry(() => initApiLoggedIn(config.MCP_BRIDGE_DATA_DIR, login, 'init'));
    }
    await loadBudgetTracked(budget.syncId, budget.encryptionPassword);
  } finally {
    // #799: a budget load changes what every listing means; a drain can span budgets. In a
    // finally so a failed or abandoned load (loaded budget unknown) drops the cache too.
    invalidateDrainListing('accounts', 'categories', 'categoryGroups', 'payees');
  }
}



// Per-op timeout (#270) lives in ./opTimeout.ts so ActualConnectionPool can bound
// its own session-open init/download without a circular import back into this
// module (which imports the pool singleton).

// ----------------------------------------------------------------------------
// Per-session pool cooperation — issue #134
// ----------------------------------------------------------------------------
// Pre-#134, every adapter call did api.init() + op + api.shutdown(). With many
// tool calls in quick succession this produced a burst of upstream logins and
// tripped Actual's auth rate-limiter (#127's root cause).
//
// Post-#134, when an MCP session has already initialised a per-session
// connection via ActualConnectionPool (httpServer.ts wires this on session
// open), withActualApi reuses that connection: no init, no shutdown. Writes
// commit via api.sync() (the same pattern processWriteQueue already uses).
// The pool tears down once at session close.
//
// Fallback: when there is no sessionId in AsyncLocalStorage (e.g. startup
// health checks, internal calls outside any MCP session, stdio transport
// callers that don't run inside requestContext.run), or when there is a
// sessionId but the pool has no initialised connection for it, withActualApi
// falls back to the legacy init+shutdown path so non-MCP callers keep working.
let connectionReuseCount = 0;

// The "is the @actual-app/api singleton currently live?" flag lives in
// src/lib/apiState.ts so both this module and ActualConnectionPool can
// update it without a circular import. The pool's hasConnection() returns
// true based on its own per-session record; this flag is the second guard
// — the singleton's actual state. Both must agree before reuse is safe.

/**
 * #391: the budget this acquisition will operate on, as an AFFINITY HINT for the api lock.
 *
 * Never an assertion, and never used for a correctness decision: the loaded-budget PRECONDITION
 * (`ensureLoadedBudgetMatchesSession`) is what makes an operation safe, and it runs inside the
 * lock regardless of how the lock chose to order us. This only lets the lock group a run of
 * same-budget work so the process pays one re-selection instead of one per call.
 *
 * Resolved from the same source the precondition uses, so a hint can never name a budget the
 * operation would not have selected anyway.
 */
function _affinityBudget(): string | undefined {
  try {
    return getActiveBudgetConfig().syncId;
  } catch {
    return undefined;   // no registry, no hint: FIFO is always correct
  }
}

/**
 * #417: the budget every operation in a batch resolves to, or undefined when they differ.
 *
 * Exported so the unanimity rule can be tested without driving the lock. NOTE the side effect,
 * which is bounded and idempotent but worth knowing: `getActiveBudgetConfig()` memoises a restored
 * preference into `sessionBudgetState` and may read the preference file once per un-memoised
 * session. The operation would do exactly that anyway a moment later, so this only moves it.
 */
export function resolveBatchBudget(
  entries: Array<{ requestStore?: RequestStore }>,
): string | undefined {
  const budgets = new Set<string | undefined>(
    entries.map((e) => {
      try {
        return requestContext.run(e.requestStore ?? {}, () => getActiveBudgetConfig().syncId);
      } catch {
        return undefined;
      }
    }),
  );
  return budgets.size === 1 ? [...budgets][0] : undefined;
}

function _resolveSessionId(): string | undefined {
  return requestContext.getStore()?.sessionId;
}

function _hasPooledConnection(sessionId: string | undefined): sessionId is string {
  if (!sessionId) return false;
  if (!isApiInitialized()) return false; // singleton was shut down by some other path
  return connectionPool.hasConnection(sessionId);
}

// #419: is this whole process a stdio server? The --stdio flag sets MCP_STDIO_MODE
// in src/index.ts BEFORE any import, it is the RAW_ENV_ALLOWLIST-registered process
// marker (config-registry.ts), and server_info.ts reads exactly this to report the
// transport. A stdio process is one long-lived single-user session for its whole
// lifetime, so keeping the api singleton alive between ops is a PROCESS fact. It is
// deliberately NOT read from the ambient request context: the write drain calls
// shutdownActualApi OUTSIDE the per-op requestContext.run (see processWriteQueue),
// in a context that belongs to an unrelated enqueuer, which is the #390 trap.
function _isStdioProcess(): boolean {
  return process.env.MCP_STDIO_MODE === 'true';
}

/**
 * #419: decide whether `shutdownActualApi` keeps the api singleton alive (sync-only)
 * or tears it fully down (which resets `isApiInitialized`). Kept alive when another
 * HTTP session still owns the singleton, OR when this is a stdio process and no
 * infrastructure-level error forced a teardown.
 *
 * `forceFullShutdown` defeats ONLY the stdio process keep-alive, never the
 * active-HTTP-session keep-alive: with active sessions other sessions own the
 * singleton, so tearing it down would break them, and a stdio process always has
 * `activeSessions === 0`, so forcing there tears down exactly its own singleton.
 *
 * Exported for unit tests: the branch is observable behaviour, not an internal.
 */
export function _shouldKeepSingletonAlive(activeSessions: number, forceFullShutdown: boolean): boolean {
  if (activeSessions > 0) return true;
  return _isStdioProcess() && !forceFullShutdown;
}

/**
 * Decide whether an error from the wrapped operation suggests the api
 * singleton is in a corrupted state and the pool's session connection should
 * be released so the next call re-inits cleanly.
 *
 * **Drop on**: infrastructure-level errors that imply the api singleton, the
 * upstream connection, or process-level resources are no longer usable.
 *
 * **Keep on**: user-input validation errors, domain errors ("not found",
 * "does not exist"), Zod schema failures — these don't corrupt the api
 * singleton, so dropping the pool would discard a perfectly good connection
 * and force every retry through the legacy init+shutdown path (which is
 * exactly the auth-burst pattern #134 is trying to eliminate).
 *
 * Default: keep. We err on the side of preserving pool reuse — if the api is
 * actually corrupted but the error pattern doesn't match, the next call's op
 * will surface the same root cause and we'll catch it then.
 */
// Whether an error is infrastructure-level (drop the pooled connection / tear
// down the stdio singleton so the next call re-inits cleanly). This DERIVES from
// isRetryableError (#177: one authored pattern source, pool-drop and retry cannot
// drift), with ONE deliberate subtraction (#422): a rate-limit is transient but
// does NOT corrupt the connection, so it must not drop it. Re-logging-in during a
// throttle adds a fresh login to an already-full window, cascading into a relogin
// storm (observed over stdio in #383). Retry still backs a rate-limit off; drop
// does not. A consistency test pins this exact relationship.
function _shouldDropPoolOnError(err: unknown): boolean {
  return isRetryableError(err) && !isRateLimitError(err);
}

/**
 * The ONE rule for batch paths that catch per item (updateTransactionBatch, createRulesBatch,
 * setBudgetBatch). INFRASTRUCTURE ERRORS STOP THE BATCH: when `_shouldDropPoolOnError` matches,
 * this throws and the remaining items are never sent; otherwise it returns and the caller
 * records the per-item failure and continues. Rate limits are not pool-drop errors, so they
 * stay per item.
 *
 * The original error text is kept inside the message so `isRetryableError` (message-only) still
 * classifies the wrapper, and `{ cause }` keeps the original error. The throw surfaces as a
 * whole-call failure out of queueWriteOperation, which on the LEGACY path sets
 * drainForceFullShutdown (full teardown). On the POOLED path the entry is dropped only if the
 * drain's following `api.sync()` also fails with a pool-drop error. The trailing sync still runs
 * on both paths and pushes the applied items, which is why the message tells the caller to read
 * back instead of claiming a committed state.
 *
 * Per item this is realistically reached only by `out of memory` / `ENOMEM`: the raw update
 * calls are LOCAL writes and the upstream sync is debounced, so a network error surfaces at the
 * trailing sync rather than here (#521 premise). Do not re-litigate that; the guard is a
 * defensive consistency rule shared by all three batch paths.
 */
function abortBatchOnInfrastructureError(
  error: unknown,
  ctx: {
    label: string; // 'Transaction' | 'Rules' | 'Budget'
    appliedCount: number;
    total: number; // the caller's whole batch size
    applied: string; // comma-joined ids or indices already applied ('' renders as 'none')
    extra?: string; // appended inside the parentheses after '; '
    message: string; // the original error text
    readBackTool: string;
  },
): void {
  if (!_shouldDropPoolOnError(error)) return;
  throw new Error(
    `${ctx.label} batch aborted after ${ctx.appliedCount} of ${ctx.total} items (applied: ${ctx.applied || 'none'}${ctx.extra ? '; ' + ctx.extra : ''}): ${ctx.message}. ` +
      `Read back with ${ctx.readBackTool} before retrying.`,
    { cause: error },
  );
}

/**
 * Enforce per-request budget ACL before any pool branching or lock acquisition.
 *
 * Issue #156: the documented isolation model (CF-5 OIDC + AUTH_BUDGET_ACL)
 * was never wired through to tool dispatch. canAccessBudget() in
 * src/auth/budget-acl.ts had zero call sites; budgetAclMiddleware only
 * attached req.allowedBudgets and trusted callers to honour it.
 *
 * This function is the single enforcement choke point: every withActualApi /
 * withActualApiWrite call passes through it. If the resolved active budget's
 * syncId is not in the request's allowedBudgets list, we throw with a clear
 * message and log at warn level with structured fields.
 *
 * stdio short-circuit: when there's no sessionId in context AND AUTH_PROVIDER
 * is not 'oidc', we treat the caller as trusted-local. stdio mode runs
 * outside requestContext.run by design (the transport handler is single-user
 * local on a process the user already controls), so requiring allowedBudgets
 * there would break stdio entirely. This short-circuit is load-bearing for
 * Claude Desktop / Claude Code compatibility.
 */
function _enforceBudgetAcl(toolName?: string): void {
  const sessionId = requestContext.getStore()?.sessionId;

  // Trusted-local short-circuit. stdio and startup health checks run with no
  // sessionId AND no allow-list; in non-OIDC modes those are by-construction
  // trusted (single user, local process). #572: a context that CARRIES a list is
  // always checked, session or not (the HTTP initialize context has a static
  // principal's list and no session id yet), so the skip is narrowed to contexts
  // with no list.
  if (!sessionId && config.AUTH_PROVIDER !== 'oidc' && !requestContext.getStore()?.allowedBudgets) {
    return;
  }

  const allowedBudgets = restrictedAllowedBudgets(toolName);
  if (!allowedBudgets) return;

  let target: BudgetConfig;
  try {
    target = getActiveBudgetConfig();
  } catch (err) {
    if (err instanceof NoDefaultBudgetRefusal && lockedBudgets().length && !requestBudgets().length) {
      throw activeBudgetRefusal();
    }
    throw err;
  }
  if (!allowedBudgets.includes(target.syncId) ||
      (config.AUTH_BUDGET_DISCOVERY && requestContext.getStore()?.discoveredBudgets &&
       !requestBudgets().some(entry => entry.syncId === target.syncId))) {
    logger.warn(
      JSON.stringify({
        event: 'acl_denied',
        principal: null,
        attemptedBudget: target.syncId,
        allowedBudgets,
        sessionId: sessionId ?? null,
        tool: toolName ?? null,
      }),
    );
    // #570: the name and syncId stay in the log above, never in the caller-facing
    // text. With no selection the active budget is the registry's first entry, so
    // naming it told a principal allowed only another budget what the default was.
    throw activeBudgetRefusal();
  }
}

/**
 * The request's budget allow-list when the caller is RESTRICTED, else `undefined` (#570).
 *
 * Shared by `_enforceBudgetAcl` (the active budget) and the paths that check nothing
 * about the active budget: the two listings, the import and the switch's not-found
 * list. One decision, so the two kinds of check cannot drift apart.
 *
 *   - `AUTH_PROVIDER=oidc` with no `allowedBudgets` in context: the request slipped
 *     past the middleware, so throw (fail closed), with an `acl_denied` warn.
 *   - a list containing `"*"`, or no list outside OIDC (bearer, no-auth, stdio, CLI,
 *     startup): unrestricted.
 *   - otherwise: the list.
 *
 * Keyed on the request's allow-list, not on AUTH_PROVIDER, so any auth mode that
 * attaches a list is restricted by it.
 */
function restrictedAllowedBudgets(toolName?: string): string[] | undefined {
  const store = requestContext.getStore();
  const allowedBudgets = store?.allowedBudgets;

  if (config.AUTH_PROVIDER === 'oidc' && !allowedBudgets) {
    logger.warn(
      JSON.stringify({
        event: 'acl_denied',
        reason: 'no_allowed_budgets_in_context',
        sessionId: store?.sessionId ?? null,
        tool: toolName ?? null,
      }),
    );
    throw new Error(
      'Budget ACL: no allowedBudgets in request context. ' +
        'This request bypassed the budget-acl middleware. Refusing for safety. See #156.',
    );
  }

  return restrictingAllowList(allowedBudgets);
}

/**
 * #572: THE allow-list predicate: the list when it restricts, else `undefined`.
 * A missing list and a list containing `"*"` do not restrict. An EMPTY list does:
 * it is the deny state (budget-acl.ts gives [] to a principal with no access), so it
 * restricts to nothing. Used by restrictedAllowedBudgets, switchBudget, the
 * _enforceBudgetAcl skip and the getActiveBudgetConfig fallback, so they cannot
 * disagree about who is restricted.
 */
function restrictingAllowList(allowedBudgets: string[] | undefined): string[] | undefined {
  if (!allowedBudgets || allowedBudgets.includes('*')) return undefined;
  return allowedBudgets;
}

/**
 * Helper to run an operation with the Actual API ready, deciding the lifecycle
 * mode automatically:
 *
 *   - **Pooled mode** (preferred): when an MCP session is in the AsyncLocalStorage
 *     context AND the connection pool has an initialised connection for it.
 *     The operation runs against the existing connection. No init, no shutdown.
 *     If the operation throws, the pool's connection for that session is
 *     released so the next call gets a fresh init.
 *
 *   - **Legacy mode** (fallback): the original per-op init → op → shutdown
 *     cycle. Used when there is no sessionId in context, or the pool has no
 *     connection for the sessionId. Preserves the original tombstone /
 *     persistence semantics for non-MCP callers.
 *
 * In either mode `withApiLock` serialises against concurrent callers because
 * `@actual-app/api` is a process-wide singleton.
 */
export async function withActualApi<T>(rawOperation: () => Promise<T>): Promise<T> {
  // ACL enforcement BEFORE pool branching or lock acquisition (#156).
  // Denial here means the lock is never acquired and no upstream resource is
  // touched.
  _enforceBudgetAcl();

  // #276: on the FIRST successful op, warn (once) if the Actual server version is outside the
  // range this build supports, reusing the live connection via rawGetServerVersion (NOT the
  // withActualApi-wrapped getServerVersion, which would re-enter the lock).
  //
  // It runs AFTER withOpTimeout, not inside it. Review caught that bounding the probe was not
  // enough while it still sat inside the operation's own timeout: its 5 seconds came out of the
  // operation's 30, so an op that took more than ~25s and SUCCEEDED was still reported to the
  // caller as "Actual API operation timed out", and on a deliberately lowered
  // ACTUAL_OP_TIMEOUT_MS the probe alone could consume the entire budget. The timeout text is
  // classed transient, so it would also drop the pooled connection. Still inside withApiLock,
  // because it needs the connection the operation established.
  //
  // WHAT THIS DOES AND DOES NOT BUY, stated precisely because the first version of this comment
  // overclaimed. The probe can no longer FAIL an operation that succeeded. It can still SLOW one,
  // by up to SERVER_VERSION_PROBE_TIMEOUT_MS, and that bound is FIXED: it does not scale down
  // with ACTUAL_OP_TIMEOUT_MS, so an operator who sets the 250ms floor for a fast-fail posture
  // still pays up to ~5s of api-mutex hold against a stalled /info, and on the legacy path can
  // pay it twice in one call (the pre-download site, then here). It is bounded and finite (at
  // most MAX_PROBE_ATTEMPTS times per process, then never again), which is the trade being made:
  // a diagnostic that is occasionally slow beats one that is silently disabled by a single
  // transient failure, which is what the previous design did.
  const runOperation = async (): Promise<T> => {
    const result = await withOpTimeout(rawOperation);
    await checkServerVersionOnce(
      () => rawGetServerVersion() as Promise<{ version: string } | { error: string }>,
      logger,
    );
    return result;
  };

  const sessionId = _resolveSessionId();

  if (_hasPooledConnection(sessionId)) {
    // Pooled mode: skip init+shutdown.
    // #391: name the budget this operation will run against, so the lock can group a run of
    // same-budget work and pay ONE re-selection instead of one per call.
    return withApiLock(async () => {
      try {
        connectionReuseCount++;
        logger.debug(`[ADAPTER] Reusing pool connection for session ${sessionId} (reuses=${connectionReuseCount})`);
        // #390: verify the singleton holds THIS session's budget before the operation runs.
        // Inside the lock, so no other session can change it in between.
        await ensureLoadedBudgetMatchesSession();
        return await runOperation();
      } catch (err) {
        // Only drop the pool connection on errors that suggest the api
        // singleton itself is in a bad state. User-input validation /
        // domain errors leave the connection fine and dropping it would
        // re-introduce the auth-burst pattern #134 is fixing.
        if (_shouldDropPoolOnError(err)) {
          logger.warn(`[ADAPTER] Releasing pool connection for session ${sessionId} after infrastructure-level error`);
          // #392: Locked variant. We are INSIDE withApiLock here; the wrapping one would deadlock.
          try { await connectionPool.shutdownConnectionLocked(sessionId); } catch (_e) { /* swallow */ }
        }
        throw err;
      }
    }, { budget: _affinityBudget() });
  }

  // #419: only warn when a real re-init will actually happen. In a stdio process
  // the singleton is kept alive between ops, so after the first login this is warm
  // reuse, not a costly miss; gating on !isApiInitialized() makes the line appear
  // at most once per process rather than per call, and keeps it honest for HTTP.
  if (sessionId && !isApiInitialized()) {
    logger.warn(`[ADAPTER] Pool miss for session ${sessionId}; falling back to per-op init`);
  }

  // Legacy mode: init+shutdown around every operation.
  return withApiLock(async () => {
    let forceFullShutdown = false;
    try {
      await initActualApiForOperation();
      return await runOperation();
    } catch (err) {
      // #419: the stdio keep-alive branch leaves the singleton live; on an
      // infrastructure-level error it may be corrupt, so force a full teardown
      // (which resets isApiInitialized) so the next op re-inits fresh. Mirrors
      // the pool branch's _shouldDropPoolOnError drop above. Domain/validation
      // errors leave the singleton intact (no per-op login reintroduced).
      if (_shouldDropPoolOnError(err)) forceFullShutdown = true;
      throw err;
    } finally {
      await shutdownActualApi({ forceFullShutdown });
    }
  }, { budget: _affinityBudget() });
}

/**
 * Variant of `withActualApi` for write operations. Identical to `withActualApi`
 * except that, in pooled mode, it explicitly calls `api.sync()` after the
 * operation succeeds so writes propagate to the upstream Actual server (and so
 * tombstones for deletes propagate). In legacy mode the existing
 * `shutdownActualApi()` already handles the persistence flush — no extra sync
 * call needed there.
 *
 * Pattern source: `processWriteQueue` already uses `api.sync()` between writes
 * within a batch (without shutdown), so this is the same proven approach
 * generalised to single-write call sites.
 *
 * #619: `bound` replaces the general ACTUAL_OP_TIMEOUT_MS for the OPERATION only, for a write
 * that is long by nature (bank sync is the one caller). `knob` is the env variable the timeout
 * message names. The trailing `api.sync()` keeps the general bound: it is a push to the Actual
 * server, not the long call.
 */
export async function withActualApiWrite<T>(
  operation: () => Promise<T>,
  bound?: { timeoutMs: number; knob: string; label: string },
): Promise<T> {
  const runBounded = () => bound
    ? runAbandonable(operation, bound.label, bound.timeoutMs, bound.knob)
    : runAbandonable(operation);
  // ACL enforcement BEFORE pool branching or lock acquisition (#156).
  _enforceBudgetAcl();

  const sessionId = _resolveSessionId();

  if (_hasPooledConnection(sessionId)) {
    return withApiLock(async () => {
      try {
        connectionReuseCount++;
        logger.debug(`[ADAPTER] Reusing pool connection for write session ${sessionId} (reuses=${connectionReuseCount})`);
        // #390: verify the singleton holds THIS session's budget before the operation runs.
        // Inside the lock, so no other session can change it in between.
        await ensureLoadedBudgetMatchesSession();
        // #800: a write, so a callback that outlives the bound must not write later.
        const result = await runBounded();
        // Propagate the write to the server so other clients (and our next
        // read) see it. Pre-#134 this happened implicitly via api.shutdown().
        try {
          const apiAny = api as unknown as { sync?: () => Promise<unknown> };
          if (typeof apiAny.sync === 'function') {
            await withOpTimeout(() => apiAny.sync!(), 'sync');
          }
        } catch (syncErr) {
          // Sync failure on a write IS infrastructure-level — drop the pool
          // connection so the next call re-inits, then surface the error.
          logger.error(`[ADAPTER] api.sync() failed after write in session ${sessionId}; releasing pool connection`);
          // #392: Locked variant. We are INSIDE withApiLock here; the wrapping one would deadlock.
          try { await connectionPool.shutdownConnectionLocked(sessionId); } catch (_e) { /* swallow */ }
          throw syncErr;
        }
        return result;
      } catch (err) {
        // Same policy as withActualApi: only drop the pool on errors that
        // suggest the api singleton is corrupted. User-input / domain errors
        // leave the connection fine.
        if (_shouldDropPoolOnError(err)) {
          logger.warn(`[ADAPTER] Releasing pool connection for write session ${sessionId} after infrastructure-level error`);
          // #392: Locked variant. We are INSIDE withApiLock here; the wrapping one would deadlock.
          try { await connectionPool.shutdownConnectionLocked(sessionId); } catch (_e) { /* swallow */ }
        }
        throw err;
      }
    }, { budget: _affinityBudget() });
  }

  // #419: see the read-path note above; warn only when a real re-init happens.
  if (sessionId && !isApiInitialized()) {
    logger.warn(`[ADAPTER] Pool miss for session ${sessionId}; falling back to per-op init (write)`);
  }

  return withApiLock(async () => {
    let forceFullShutdown = false;
    try {
      await initActualApiForOperation();
      return await runBounded();
    } catch (err) {
      // #419: force a full teardown on an infrastructure-level error so the next
      // stdio op re-inits fresh (see the read-path catch for the rationale).
      if (_shouldDropPoolOnError(err)) forceFullShutdown = true;
      throw err;
    } finally {
      await shutdownActualApi({ forceFullShutdown });
    }
  }, { budget: _affinityBudget() });
}

/**
 * Test-only: reset the connection-reuse counter. NOT exported via the package
 * public surface — only used by unit tests.
 */
export function _resetConnectionReuseCounterForTests(): void {
  connectionReuseCount = 0;
}

/**
 * Test-only: directly set the api-initialised flag. Lets unit tests exercise
 * the pool-cooperation branch without driving a real api.init() against the
 * upstream. NOT exported via the package public surface.
 */
export function _setApiInitializedForTests(value: boolean): void {
  setApiInitialized(value);
}

/**
 * Test-only: short-circuit `initActualApiForOperation` and `shutdownActualApi`
 * so the legacy fallback path can run without making network calls against a
 * real upstream Actual server. Used by unit tests that want to verify the
 * branch decision in `withActualApi` (pool vs legacy) without hanging on the
 * real api.init network handshake.
 *
 * NOT exported via the package public surface.
 */
let _skipApiInitForTests = false;
export function _setSkipApiInitForTests(value: boolean): void {
  _skipApiInitForTests = value;
}

/**
 * Test-only readback of the active budget for the current requestContext, so a
 * restart-replay test (#189) can assert the per-principal preference is restored
 * on a fresh session. NOT part of the package public surface.
 */
export function _getActiveBudgetConfigForTests(): BudgetConfig {
  return getActiveBudgetConfig();
}

// ----------------------------------------------------------------------------
// Auth-rate-limit retry — issue #127
// ----------------------------------------------------------------------------
// The Actual Budget server returns "Authentication failed: too-many-requests"
// when many MCP sessions log in in quick succession (e.g. a burst of E2E
// tests). Without a retry-with-backoff at the adapter layer, the very first
// burst spike fails through to the test runner and cascades into the bearer
// MCP container's session-init crash (see #132).
//
// We retry only on errors known to be transient at the auth layer
// (too-many-requests, network-failure). invalid-password and other terminal
// errors propagate immediately so callers see the real cause.
//
// The retry budget is bounded so a rate-limited init cannot indefinitely
// hold the API mutex (withApiLock) and starve other operations.
// ----------------------------------------------------------------------------

// Auth-rate-limit retry subsystem extracted to ./actual-adapter/auth-retry.ts
// (#166). Imported for internal use (wrapping api.init, getConcurrencyState)
// and re-exported so the public surface and importers are unchanged.
import {
  isRetryableAuthError,
  withAuthRetry,
  _resetAuthRetryCountersForTests,
  getAuthRetryCounts,
} from './actual-adapter/auth-retry.js';
export { isRetryableAuthError, withAuthRetry, _resetAuthRetryCountersForTests };

/**
 * Initialize Actual API - based on s-stefanov/actual-mcp pattern
 * This calls api.init() and api.downloadBudget() for each operation
 */
async function initActualApiForOperation(): Promise<void> {
  if (_skipApiInitForTests) {
    setApiInitialized(true);
    return;
  }
  // #393: the wait that used to be here moved into withApiLock. "Every path to the api has to
  // settle it" was the right conclusion and the wrong implementation: enumerating paths is what
  // kept missing one.
  // If the api singleton is already live (e.g. the connection pool initialised
  // it at MCP session open), don't redundantly call api.init() again — that
  // would trigger an extra upstream login and reintroduce the auth-burst
  // pattern #134 is fixing. The pool keeps the singleton alive across writes;
  // we just join in.
  if (isApiInitialized()) {
    logger.debug('[ADAPTER] api already initialised; skipping redundant init');
    // #390 round 2: skipping the init is right (that is #134's fix for the #127 auth burst),
    // but it also skips the downloadBudget that would have selected THIS session's budget. The
    // legacy branch therefore leaked in both directions and, unlike the pooled branch, silently:
    // reproduced as session A receiving session B's account list with no warning at all. It is
    // reachable in ordinary HTTP operation because httpServer deliberately keeps an MCP session
    // serving after its pool entry is dropped, and shutdownActualApi's sync-only branch leaves
    // the singleton live whenever any other session still holds an entry.
    //
    // Checking HERE covers every legacy caller in one place: both withActualApi branches,
    // withActualApiWrite, and the drain's legacy branch.
    // #452: branded on the same terms as the full-init path below. This branch skips api.init()
    // but ensureLoadedBudgetMatchesSession can still DOWNLOAD a budget (after a budgets_switch,
    // or when another session moved the singleton), so it raises the same load failures.
    try {
      await ensureLoadedBudgetMatchesSession();
    } catch (err) {
      throw markInitFailure(err);
    }
    return;
  }
  try {
    const budget = getActiveBudgetConfig();
    const DATA_DIR = config.MCP_BRIDGE_DATA_DIR;

    logger.debug(`[ADAPTER] Initializing Actual API for operation (budget: "${budgetLogName(budget)}", server: ${logSafeOrigin(budget.serverUrl)})`);

    // Wrap api.init in auth-rate-limit retry so a transient too-many-requests
    // doesn't surface to the caller (and doesn't trigger #132's crash path).
    // Bound EACH init attempt with the op timeout (#270), inside withAuthRetry:
    // a stalled login rejects per attempt, and a timeout is not an auth error so
    // withAuthRetry does not retry it. Wrapping per-attempt (not the whole retry
    // loop) means legitimate #127 auth-rate-limit backoff (up to ~25s) is not
    // counted against ACTUAL_OP_TIMEOUT_MS.
    await withAuthRetry(() => initApiLoggedIn(DATA_DIR, loginOf(budget), 'init'));

    logger.debug('[ADAPTER] Downloading budget');

    // Bound downloadBudget (#270): the legacy stdio path re-downloads on every
    // op, and a stall here was the production hang. On timeout it rejects and
    // the mutex releases.
    await loadBudgetTracked(budget.syncId, budget.encryptionPassword);

    setApiInitialized(true);
    logger.debug('[ADAPTER] Actual API initialized for operation');
  } catch (err) {
    logger.error('[ADAPTER] Error initializing Actual API:', err);
    // #452: mark it as an INITIALISATION failure before it leaves this function. stdio has one
    // catch for every tool error and cannot otherwise tell "the connection could not be
    // established" from "the tool failed", and guessing from the message misfires: a #270 op
    // timeout reads as `timeout` and a #422 rate-limit reads as `auth_failed`. The mark is
    // additive and non-enumerable, so nothing about the error's own propagation changes.
    throw markInitFailure(err);
  }
}

async function shutdownActualApi(opts?: { forceFullShutdown?: boolean }): Promise<void> {
  const forceFullShutdown = opts?.forceFullShutdown === true;
  if (_skipApiInitForTests) {
    // Honour the SAME keep-alive decision the real path makes, so unit tests can
    // observe the stdio keep-alive and self-heal behaviour without driving a live
    // api.init(). In every non-stdio context _shouldKeepSingletonAlive is false
    // (activeSessions === 0, not stdio), so this stays the pre-#419 always-reset
    // and existing tests are unaffected.
    let activeSessions = 0;
    try { activeSessions = connectionPool.getStats().activeSessions; } catch { /* pool not up */ }
    if (!_shouldKeepSingletonAlive(activeSessions, forceFullShutdown)) {
      setApiInitialized(false);
    }
    return;
  }
  // Keep the api singleton alive (sync only) when another session still owns it
  // OR when this is a stdio process (#419): tearing it down would invalidate an
  // active session's pool entry, or, for stdio, force a fresh upstream LOGIN on
  // the next tool call (the #127 burst, per stdio call). Instead sync (the
  // persistence guarantee shutdown provided implicitly) and leave it alive.
  //
  // #419 self-heal: forceFullShutdown, set by a legacy branch on an
  // infrastructure-level error, defeats ONLY the stdio keep-alive so the next op
  // re-inits fresh against a clean singleton, exactly as the always-full-shutdown
  // legacy path used to give for free.
  let activeSessions = 0;
  try {
    activeSessions = connectionPool.getStats().activeSessions;
  } catch (statsErr) {
    // Pool not available (e.g. early startup): fall through to legacy shutdown.
    logger.debug('[ADAPTER] could not read pool stats; defaulting to full shutdown:', statsErr);
  }
  if (_shouldKeepSingletonAlive(activeSessions, forceFullShutdown)) {
    try {
      const apiAny = api as unknown as { sync?: () => Promise<unknown> };
      if (typeof apiAny.sync === 'function') {
        await withOpTimeout(() => apiAny.sync!(), 'sync');
        logger.debug('[ADAPTER] api.sync() instead of shutdown (singleton kept alive)');
      }
    } catch (syncErr) {
      logger.error('[ADAPTER] sync-without-shutdown failed:', syncErr);
      // Don't propagate: shutdown was best-effort anyway.
    }
    return;
  }

  try {
    const maybeApi = api as unknown as { shutdown?: () => Promise<void> };
    if (typeof maybeApi.shutdown === 'function') {
      // Bound shutdown too (#270): it runs inside withApiLock, so a stalled
      // shutdown would hold the mutex just like a stalled op. Errors here are
      // already best-effort (swallowed below), and a timeout is one of them.
      await withOpTimeout(() => maybeApi.shutdown!(), 'shutdown');
      logger.debug('[ADAPTER] Actual API shutdown complete');
    }
  } catch (err) {
    logger.error('[ADAPTER] Error during Actual API shutdown:', err);
  } finally {
    // Always reset the flag — even if shutdown threw, the api singleton is
    // no longer in a known-good state, so pool reuse must NOT be attempted
    // until something explicitly re-inits.
    setApiInitialized(false);
  }
}

import { SCHEDULE_DATES_CAP, SPLIT_VERIFY_INTERVAL_MS, SPLIT_VERIFY_TIMEOUT_MS, WRITE_SESSION_DELAY_MS } from './constants.js';

// Concurrency limiter extracted to ./actual-adapter/concurrency.ts (#166).
// Imported for internal use (every method wraps its raw call in withConcurrency)
// and setMaxConcurrency is re-exported.
import { withConcurrency, setMaxConcurrency, getConcurrencySnapshot } from './actual-adapter/concurrency.js';
export { setMaxConcurrency };

/**
 * Write operation queue with budget session management
 * This ensures write operations share a single budget session to avoid race conditions
 */
interface WriteOperation<T> {
  operation: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (error: any) => void;
  // sessionId captured at enqueue time so the pool-vs-legacy branch in
  // processWriteQueue has the right context, even though setTimeout strips
  // AsyncLocalStorage. See #158.
  sessionId?: string;
  // #278: bounds how long this entry may sit UNDISPATCHED. Cleared at dispatch.
  residencyTimer?: NodeJS.Timeout;
  // #390 round 2: the FULL request context captured at enqueue. sessionId alone is not enough
  // for the budget precondition, because getActiveBudgetConfig also consults `principal` for
  // the #189 preference restore and `allowedBudgets` for the ACL. The drain re-enters this
  // context per operation so each op resolves ITS OWN budget.
  requestStore?: RequestStore;
  // #909: the budget this write resolved to when it was issued (syncId and serverUrl, never raw
  // selection state). `'unresolved'`: resolution threw at enqueue. `undefined`: no session id (CLI
  // and startup callers have one fixed budget), so no check runs.
  budgetAtEnqueue?: { syncId: string; serverUrl: string } | 'unresolved';
  // #378: entity listings this operation CANNOT change. Anything not named here is dropped
  // from the drain cache once the operation completes. The default (undefined) therefore
  // invalidates everything, which is the fail-safe direction: forgetting to annotate a new
  // write method costs one extra listing, while wrongly claiming preservation causes a false
  // not-found. Never invert this default.
  preservesListings?: readonly DrainListingKind[];
  /**
   * #389: set when the queue-wait bound rejected this entry before it ever started. Such an entry
   * is also settled; the drain loop reads this flag to skip it, and `settled` below covers every
   * other settle site (#908), so the two are checked together wherever a settle is decided.
   */
  settledEarly?: boolean;
  // #908: a queued write is not answered when its operation ends but after the batch's api.sync().
  // `held` means the operation succeeded and `heldResult` is its result; `unconfirmed` means the
  // server may not have it (the trailing sync failed, or an outgoing sync at a budget switch did);
  // `settled` means resolve or reject was already called, tracked explicitly rather than relying
  // on promise idempotence.
  held?: boolean;
  heldResult?: unknown;
  unconfirmed?: boolean;
  settled?: boolean;
  // #407: an optional per-operation timeout override. Only a budget import sets it: an import is
  // legitimately long rather than stalled, and since #394 it is a TRACKED load that every other
  // session waits on, so abandoning it at the general bound stalls the process without making the
  // import finish any sooner. Undefined means the general ACTUAL_OP_TIMEOUT_MS, which is what
  // every other write gets and must keep getting.
  timeoutMs?: number;
}

/**
 * #389: how long an entry may sit DISPATCHED BUT NOT STARTED before it is rejected.
 *
 * Armed only when ACTUAL_OP_TIMEOUT_MS is 0, which is the one configuration where a stalled
 * operation strands the rest of its batch in silence. Deliberately not derived from the op
 * timeout: that is the knob the operator turned off. Fifteen minutes clears the longest
 * legitimate single operation (a budget import at ACTUAL_IMPORT_TIMEOUT_MS, default ten minutes)
 * with room to spare, so a healthy slow batch is never falsely rejected, while an operation that
 * genuinely never runs gets an error instead of silence.
 */
let STRANDED_BATCH_LIMIT_MS = 900000;

/**
 * Test-only: shrink the stranded bound so the arming behaviour is testable in reasonable time.
 *
 * Without a seam the riskiest timer in this file could only be exercised by waiting fifteen
 * minutes, which means in practice it would never be exercised at all.
 */
export function _setStrandedBatchLimitForTests(ms: number): void {
  STRANDED_BATCH_LIMIT_MS = ms;
}

let writeQueue: WriteOperation<any>[] = [];
let isProcessingWrites = false;
let writeSessionTimeout: NodeJS.Timeout | null = null;

// Counter for diagnostic: writes that reused an existing pool connection
// (skipped the per-op init). Surfaces in getConcurrencyState(). See #158.
let writeConnectionReuseCount = 0;

// #278: one batch dispatch per processWriteQueue run. Exposed to tests so the debounce
// COALESCING property (N same-tick writes -> ONE batch, one init/sync cycle) is pinned.
// A fix that drained on every enqueue would close the deadlock and silently turn one
// batch into N; nothing else in the suite would notice.
let writeQueueBatchCount = 0;

/**
 * #378: per-drain memoisation of the entity listings the write guards pre-read.
 *
 * WHY IT EXISTS. Every guarded write added by #356, #359, #360, #361 and #371 opens with a
 * full listing to decide whether its target exists. `db.getPayees()` is a LEFT JOIN over
 * accounts with an ORDER BY and a per-row model map, so a 200-payee bulk rename was paying
 * 200 of them, inside the api mutex. Measured on develop before this change: two guarded
 * updates in ONE drain cost TWO listings.
 *
 * WHY THE SCOPE IS EXACTLY ONE DRAIN, AND NEVER WIDER. A drain holds the api lock for its
 * whole body and is by construction one consistent session, so a listing taken at its start
 * is valid for its duration ONCE writes invalidate it. Anything wider would serve one
 * session's data to another session or another budget, which is a data-disclosure bug, not
 * a staleness bug. The cache therefore lives in an AsyncLocalStorage entered by the drain
 * itself, so it exists only for the duration of that run and there is no assignment for any
 * path, fatal or otherwise, to leave behind. (This sentence used to describe a module-level
 * variable cleared in a `finally`; that is what the store replaced.)
 *
 * WHY INVALIDATION IS NOT OPTIONAL. A cache without it converts an occasional race into a
 * guaranteed false not-found: a create early in the drain would be invisible to every later
 * guard. `invalidateDrainListing` is called by the write helpers below.
 *
 * WHAT THIS DOES NOT FIX, deliberately. Memoisation makes the reads cheap and mutually
 * consistent. It does NOT order them. The sibling-operation race (a delete and an update of
 * the same entity in one batch) is an ORDERING problem and is fixed by dispatching the batch
 * sequentially, further down. Both are needed and neither substitutes for the other.
 */
type DrainListingKind = 'accounts' | 'categories' | 'categoryGroups' | 'payees';

/**
 * #378: the four entity listings, for a write that touches NONE of them.
 *
 * Only for operations that write to their OWN table and cannot mint or remove an account,
 * category, category group or payee: notes, the budget-amount family, tags, rules and
 * schedules. Each was checked against the installed @actual-app/api source map rather than
 * assumed: `api/schedule-create`, `api/rule-create` and `api/tag-create` all delegate to their
 * own handler with no payee path, and the budget writes land in reflect_budgets/zero_budgets.
 *
 * NOT for anything that mutates an entity, even indirectly. The traps that kept methods off
 * this list: `deleteAccount` and `closeAccount` can remove an account's TRANSFER PAYEE;
 * `updateAccount` renaming an account renames its transfer payee, so the payee listing's
 * CONTENT changes even though its id set does not, and guards read fields as well as ids;
 * `deleteCategoryGroup` takes its categories with it; and every transaction write can mint a
 * payee by two routes (see addTransactions). Those all stay on the invalidate-everything
 * default, which costs a listing and cannot be wrong.
 */
const PRESERVES_ALL_ENTITY_LISTINGS = ['accounts', 'categories', 'categoryGroups', 'payees'] as const;
/**
 * The drain's cache lives in an AsyncLocalStorage, NOT in a module-level variable.
 *
 * This is structural on purpose. The first version of this used `let drainListingCache` at
 * module scope, and review could show it was unreachable from outside a drain only by
 * ARGUING it: every call site happens to sit inside a `queueWriteOperation` body, and
 * `isProcessingWrites` happens to admit one drain at a time. Both are true and both are
 * conventions that a future edit can break silently, and the failure they would produce is a
 * cache shared across sessions and budgets, which in a multi-budget deployment means one
 * user's guard reading another user's entity list. That is an isolation bug, not a staleness
 * bug, so it should not rest on a convention.
 *
 * With the store, the cache exists only inside the drain's own `.run()`. Any other caller
 * gets `undefined` and a straight pass-through, and there is nothing to reach even by
 * mistake.
 *
 * BE PRECISE ABOUT WHAT "STRUCTURAL" BUYS, because the trade is real. A module-level binding
 * was context-INDEPENDENT; an ALS is not. Every readDrainListing call site is
 * `withConcurrency(() => retry(() => readDrainListing(...)))`, and `withConcurrency` queues a
 * plain closure on a module-level array when saturated, invoking it from ANOTHER task's
 * `.finally()`, so a queued task runs in the releasing task's async context. The store
 * survives that today by arrangement rather than by construction: the drain holds the api lock
 * for its whole body, so every limiter task inside it is already a drain-context task. If that
 * ever stops being true the failure is SILENT and benign (a pass-through: correct but slow,
 * never a wrong or foreign cache, since readDrainListing has no caller outside a drain op), so
 * case (11) of the drain-cache test squeezes the limiter to 1 and counts the listings. `requestContext` is a separate store carrying the sessionId; this one deliberately
 * does not ride along in it, because their lifetimes differ (a request spans many drains, a
 * drain can span two sessions' operations).
 */
const drainListingStore = new AsyncLocalStorage<Map<DrainListingKind, Promise<unknown>>>();

/**
 * Read one entity listing, memoised for the life of the current drain.
 *
 * Outside a drain the cache is null and this is a straight pass-through, so non-queued
 * callers (CLI scripts, startup health checks, the read path) are unaffected and can never
 * see a cached value.
 *
 * The PROMISE is cached, not the resolved value. Two guards that start concurrently inside
 * one drain therefore share a single in-flight listing rather than racing to start two.
 */
async function readDrainListing<T>(kind: DrainListingKind, fetch: () => Promise<T>): Promise<T> {
  const drainListingCache = drainListingStore.getStore();
  if (!drainListingCache) return await fetch();
  const cached = drainListingCache.get(kind);
  if (cached) return (await cached) as T;

  const inFlight = fetch();
  drainListingCache.set(kind, inFlight as Promise<unknown>);
  try {
    return await inFlight;
  } catch (error) {
    // A failed listing must not be cached: the next guard in this drain would inherit the
    // failure and refuse a write for a reason that has nothing to do with its own target.
    if (drainListingCache.get(kind) === (inFlight as Promise<unknown>)) drainListingCache.delete(kind);
    throw error;
  }
}

/**
 * Drop a cached listing after a write that could have changed it.
 *
 * Call this AFTER the write commits, never before: dropping early reopens the window this
 * exists to close. Over-invalidating is safe and merely costs one listing; under-invalidating
 * is a false not-found, so when in doubt, invalidate.
 */
function invalidateDrainListing(...kinds: DrainListingKind[]): void {
  const drainListingCache = drainListingStore.getStore();
  if (!drainListingCache) return;
  for (const kind of kinds) drainListingCache.delete(kind);
}


/**
 * #278: the ONLY place a write-queue drain is scheduled.
 *
 * The callback nulls `writeSessionTimeout` BEFORE draining. That ordering is the whole
 * fix. Previously a timer that fired while a drain was in flight hit the early return in
 * `processWriteQueue` without clearing its own handle, leaving a dead-but-non-null value
 * behind. The drain's `finally` then skipped its re-drain because it tested
 * `writeSessionTimeout === null`, so an operation enqueued mid-drain was never dispatched
 * and its promise never settled. `withOpTimeout` (#270) could not catch it: that bounds
 * execution, and the operation never started.
 */
function scheduleWriteQueueDrain(): void {
  if (writeSessionTimeout) clearTimeout(writeSessionTimeout);
  writeSessionTimeout = setTimeout(() => {
    writeSessionTimeout = null;
    processWriteQueue();
  }, WRITE_SESSION_DELAY_MS);
}

async function processWriteQueue() {
  // Atomically check and set processing flag to prevent race conditions.
  // Safe to return without touching writeSessionTimeout: a fired timer has already
  // nulled it (scheduleWriteQueueDrain), and the finally below always reschedules
  // whenever the queue is non-empty.
  if (isProcessingWrites || writeQueue.length === 0) return;
  isProcessingWrites = true;

  // Clear the timeout since we're processing now
  if (writeSessionTimeout) {
    clearTimeout(writeSessionTimeout);
    writeSessionTimeout = null;
  }
  
  const batch = writeQueue.splice(0, writeQueue.length); // Take all current items

  // #278: these entries are now DISPATCHED, so their residency bound no longer applies.
  // Clearing here, before any await, means the timer can never fire on an in-flight op.
  for (const entry of batch) {
    if (entry.residencyTimer) {
      clearTimeout(entry.residencyTimer);
      entry.residencyTimer = undefined;
    }
  }

  // #389: "dispatched" stopped meaning "started" when #378 made the batch SEQUENTIAL.
  //
  // Before that, a hanging operation left its siblings running. Now operations k+1..N never
  // start, and because their residency timers were cleared just above (correctly, for the
  // concurrent model) nothing rejects them: every one of those callers waits forever and NO
  // ERROR IS EMITTED ANYWHERE. That is #278's signature exactly, and #278 took a "flaky" E2E
  // test to surface because the only tell was the absence of an error.
  //
  // It needs ACTUAL_OP_TIMEOUT_MS=0 to be reachable, which is a documented escape hatch for
  // debugging against a slow upstream: the one situation where a stall is most likely and an
  // operator is least likely to suspect the write queue.
  //
  // So each entry keeps a bound on the part that is still a QUEUE WAIT. It is cleared the
  // moment the operation actually starts, so it can never fire on an in-flight op, and it does
  // NOT bound the operation itself, which is what the escape hatch exists to disable.
  //
  // The bound cannot be ACTUAL_OP_TIMEOUT_MS, because that is exactly what the operator disabled
  // and what makes this reachable. It is a separate, generous constant armed ONLY in that
  // configuration: setting it to 0 asks for unbounded OPERATIONS, not for unbounded QUEUEING, and
  // those are different promises. It must also exceed the longest LEGITIMATE batch, or it would
  // reject work that was about to run, which the ticket names as the way to get this wrong. The
  // longest legitimate single operation is a budget import at ACTUAL_IMPORT_TIMEOUT_MS (default
  // 600000), so 15 minutes clears it with room and is still finite.
  //
  // RE-ARMED on each start, not pre-armed once (review round 1). Arming all N timers at dispatch
  // with the same delay makes entry k's allowance "900s minus everything before it", so a batch of
  // healthy but slow operations rejects its own tail while nothing has stalled. Four budget
  // re-selections at four minutes each on the slow link that made the operator disable the timeout
  // in the first place is enough. Re-arming makes the bound mean what it should: no SINGLE
  // predecessor has been running for 15 minutes.
  const started = new Set<WriteOperation<any>>();
  const strandedLimitMs = config.ACTUAL_OP_TIMEOUT_MS === 0 ? STRANDED_BATCH_LIMIT_MS : 0;
  const armStrandedBound = (entries: WriteOperation<any>[]) => {
    if (strandedLimitMs <= 0) return;
    for (const entry of entries) {
      if (started.has(entry) || entry.settledEarly) continue;
      if (entry.residencyTimer) clearTimeout(entry.residencyTimer);
      entry.residencyTimer = setTimeout(() => {
      if (started.has(entry)) return;
      logger.error(
        `[WRITE QUEUE] Operation never started: the operation ahead of it in this batch has not ` +
          `returned within ${strandedLimitMs}ms. Rejecting rather than stranding the caller (#389).`,
      );
      entry.reject(new Error(
        'This write never started: an earlier operation in the same batch stalled. ' +
        'The batch runs sequentially (#378), so it was queued behind that operation. Retry it.',
      ));
      entry.settledEarly = true;
      }, strandedLimitMs);
      if (typeof entry.residencyTimer.unref === 'function') entry.residencyTimer.unref();
    }
  };
  const clearStrandedBounds = () => {
    for (const entry of batch) {
      if (entry.residencyTimer) {
        clearTimeout(entry.residencyTimer);
        entry.residencyTimer = undefined;
      }
    }
  };
  armStrandedBound(batch);
  // #619: bound the wait for the api LOCK as well. The residency timers were cleared above, the
  // per-operation bound starts only inside the lock, and the wait between the two had no bound at
  // all. That was harmless while one hold lasted milliseconds. A bank sync may now hold the lock
  // for ACTUAL_BANK_SYNC_TIMEOUT_MS (default 5 minutes): a write queued behind it ran long after
  // its client had given up (MCP clients default to 60 seconds), and the retry then ran too, so
  // the transaction existed twice. A write that waits longer than the general bound for the lock
  // is rejected as never run. Armed only when the general bound is on: with it disabled the
  // stranded bound above already covers the wait, and both use the same timer slot.
  const lockWaitLimitMs = config.ACTUAL_OP_TIMEOUT_MS;
  let lockAcquired = false;
  if (Number.isFinite(lockWaitLimitMs) && lockWaitLimitMs > 0) {
    for (const entry of batch) {
      entry.residencyTimer = setTimeout(() => {
        if (lockAcquired || entry.settledEarly) return;
        entry.settledEarly = true;
        logger.error(
          `[WRITE QUEUE] Operation did not get the api lock within ${lockWaitLimitMs}ms; rejecting it (#619)`,
        );
        // No "timed out" substring, for the reason given at the residency bound: the write never
        // touched upstream, so it must not be classified as an infrastructure failure.
        entry.reject(new Error(
          `Write operation did not start within ${lockWaitLimitMs}ms: a longer operation ` +
          '(a bank sync or a budget import, for example) was holding the Actual API (ACTUAL_OP_TIMEOUT_MS). ' +
          'The operation never ran and no data was modified. Retry it.',
        ));
      }, lockWaitLimitMs);
      entry.residencyTimer.unref?.();
    }
  }
  writeQueueBatchCount++;


  // Pool-cooperation decision (#158): use the first queued op's captured
  // sessionId as the batch's sessionId. In practice all ops batched together
  // came from the same setTimeout window and same request, so they share
  // a session. The heuristic is safe: a stale sessionId just means we take
  // the legacy branch, never that we attribute one session's writes to
  // another's pool entry.
  const batchSessionId = batch[0]?.sessionId;
  // #378: every distinct session represented in this batch, computed once. See the touch call
  // in the dispatch loop for why batchSessionId alone is not enough there.
  const batchSessionIds = [...new Set(batch.map((b) => b.sessionId).filter((x): x is string => !!x))];
  const usePoolBranch = !!batchSessionId && _hasPooledConnection(batchSessionId);

  // #908: replies are held until the batch's api.sync() has settled. See the WriteOperation fields.
  const rejectEntry = (entry: WriteOperation<any>, error: unknown) => {
    if (entry.settled || entry.settledEarly) return;
    entry.settled = true;
    try { entry.reject(error); } catch (e) { logger.error('[WRITE QUEUE] Error rejecting operation:', e); }
  };
  const markHeldUnconfirmed = () => {
    for (const entry of batch) if (entry.held && !entry.settled) entry.unconfirmed = true;
  };
  // Answers every held, unsettled entry with its result (plus the fixed warning when unconfirmed).
  // Never rejects: the operation ran, and a rejection would invite a duplicate retry (option B of
  // ADR 0010). Must not throw, so it can run first in the catch blocks and before pool teardown.
  const releaseHeld = () => {
    for (const entry of batch) {
      if (!entry.held || entry.settled || entry.settledEarly) continue;
      entry.settled = true;
      if (entry.unconfirmed) entry.requestStore?.writeWarnings?.push(WRITE_UNCONFIRMED_WARNING);
      try { entry.resolve(entry.heldResult); } catch (e) { logger.error('[WRITE QUEUE] Error resolving operation:', e); }
    }
  };
  logger.debug(
    `[WRITE QUEUE] Processing batch of ${batch.length} operations ` +
      `(sessionId=${batchSessionId ?? 'none'}, poolBranch=${usePoolBranch})`,
  );

  try {
    // #378: the drain's listing cache exists ONLY for the duration of this run. There is no
    // assignment to clear and therefore no path, fatal or otherwise, that can leak it: when
    // the callback returns the store is gone. This replaced a module-level variable plus a
    // `finally` that nulled it, which worked but rested on that finally being reached.
    // #417: hint the batch's budget, but ONLY when every operation in it resolves to the same one.
    //
    // #391 made an unhinted waiter a BARRIER affinity may not cross, which is what stops a drain
    // being overtaken by reads queued after it. The side effect is that an unhinted drain also
    // blocks affinity for everything behind it: measured at 5 re-selections for an alternating load
    // with a drain in every fourth slot, against 2 with no drains.
    //
    // Deliberately NOT the `batch[0]` heuristic, which CLAUDE.md already names as a hazard for the
    // connection choice: one entry's budget says nothing about the rest, and a wrong hint would
    // reorder a mixed batch. Unanimity or nothing. The hint is only ever an ordering preference;
    // `ensureLoadedBudgetMatchesSession` inside the lock still decides what is safe.
    const batchBudget = resolveBatchBudget(batch);

    await drainListingStore.run(new Map(), async () => {
    await withApiLock(async () => {
      // #619: the lock is held, so the lock-wait bound no longer applies. Set and cleared before
      // any await, so it can never fire on a batch that is running. Entries it already rejected
      // carry settledEarly and are skipped by the loop below.
      lockAcquired = true;
      if (lockWaitLimitMs > 0) clearStrandedBounds();
      outgoingSyncFailed = false;   // #908: a value left by an earlier re-select is not this drain's
      try {
        if (usePoolBranch) {
          // Pool branch: api singleton already live for this session, no need
          // to init or shutdown around the batch. Sync at the end to commit
          // writes upstream. On infrastructure-level errors, release the pool
          // entry so the next call materialises a fresh connection.
          writeConnectionReuseCount++;
          logger.debug(
            `[WRITE QUEUE] Reusing pool connection for session ${batchSessionId} ` +
              `(writeReuses=${writeConnectionReuseCount})`,
          );
        } else {
          // Legacy branch: no pool entry, init+shutdown around the batch as
          // before. initActualApiForOperation() still short-circuits if the
          // api is somehow already live (e.g. another path init'd it).
          await initActualApiForOperation();
        }

        // Process all queued writes in the same session
        // Each operation handles its own success/failure
        // #378: SEQUENTIAL, in enqueue order. This was `Promise.allSettled(batch.map(...))`,
        // which dispatched the whole batch concurrently inside the one api lock.
        //
        // The api lock makes a drain atomic against OTHER DRAINS. It never made an operation
        // atomic against its SIBLINGS in the same batch, and every read-then-write guard
        // moved into this adapter by #371 and #376 assumed it did. Reproduced on develop
        // before this change: an `actual_payees_delete` and an `actual_payees_update` of the
        // SAME payee, issued as parallel tool calls, land in one drain; the update's
        // pre-read sees the payee, the guard passes, and rawUpdatePayee then runs against a
        // payee the sibling already removed. Per #360 the CRDT apply path INSERTs when the
        // row is absent, so that is the phantom partial row the guard exists to prevent. It
        // reproduced at every timing tested, including a zero-delay delete.
        //
        // Caching cannot fix that: it is an ORDERING problem, not a staleness problem. A
        // read that happens before the sibling's write is equally wrong whether it came from
        // a cache or the database. Ordering the batch is what makes read-decide-write hold.
        //
        // The concurrency lost is worth very little. Every op in a batch targets the same
        // in-process SQLite through one api singleton, so they contend rather than overlap,
        // and the memoisation above removes the O(n) listing cost that dominated a bulk
        // batch: 200 guarded payee updates now pay ONE listing instead of 200.
        //
        // Each op keeps its own withOpTimeout (#270) and still settles individually, so one
        // stalled or rejected operation cannot hold the api mutex or fail its siblings.
        let stuckLoadError: Error | null = null;
        // #419: the drain inits once and shuts down once per batch. If any op hits
        // an infrastructure-level error, force the batch-end shutdownActualApi to
        // fully tear the singleton down (self-heal) so the next stdio batch re-inits
        // fresh, instead of the stdio keep-alive leaving a corrupt singleton live.
        let drainForceFullShutdown = false;
        // Counted so the event is logged ONCE with a total. Without this the fail-fast path sits
        // outside the per-operation try, so it never reaches the '[WRITE QUEUE] Operation failed'
        // line and N operations fail with no log entry anywhere. Given this whole ticket family
        // exists because absence-of-error is the failure signature, that would be the wrong silence
        // to introduce while removing another.
        let failedFast = 0;
        for (const entry of batch) {
          const { operation, preservesListings, requestStore, timeoutMs } = entry;
          // #389: this operation is STARTING, so its queue-wait bound no longer applies. Cleared
          // before any await, so the timer can never fire on an in-flight op.
          started.add(entry);
          if (entry.residencyTimer) {
            clearTimeout(entry.residencyTimer);
            entry.residencyTimer = undefined;
          }
          // Restart the bound for everything still waiting, so it measures THIS operation's
          // runtime rather than the batch's cumulative one.
          armStrandedBound(batch);
          if (entry.settledEarly) continue;   // its residency bound already rejected it

          // #414: fail FAST while a budget load is genuinely stuck, rather than paying the
          // abandoned-load bound once per remaining operation. A stuck load makes every one of
          // them fail identically, so N operations would hold the process-global mutex for N
          // times ACTUAL_OP_TIMEOUT_MS. The condition is RE-CHECKED rather than latched, because
          // a load can land just after a bound expires and the whole point of keeping the
          // registration is that a late landing is still waited for.
          if (stuckLoadError !== null && hasPendingBudgetLoad()) {
            // A DISTINCT error, not the one the earlier operation's wait produced (review round 1).
            // Handing this operation that error claims it waited and timed out, which it never did,
            // and its message matches TRANSIENT_ERROR_PATTERNS while describing something that is
            // not this operation's failure. `cause` keeps the real origin attached.
            failedFast++;
            rejectEntry(entry, new Error(
              'This write was queued behind an operation whose budget load is still outstanding, ' +
              'so it was failed immediately rather than waiting for the same bound. Retry it.',
              { cause: stuckLoadError },
            ));
            continue;
          }
          // #563: the session ended (a client DELETE, an eviction) after this write was queued.
          // Teardown released its budget selection (#564), so its store would now resolve to the
          // default budget, one the session never chose and its principal may not be allowed.
          // Refuse instead. Outside the try on purpose, like the fail-fast above: the write never
          // ran, so it must not reach the pool-drop classification. A plain Error, not a typed
          // refusal: those mean the caller's input was wrong, and this one is not (gate round 2,
          // tool-author lens). The check is repeated just before the operation runs, below.
          if (entry.sessionId && !isSessionLive(entry.sessionId)) {
            rejectEntry(entry, new Error(SESSION_ENDED_BEFORE_WRITE));
            continue;
          }
          // #909: FIRST budget check, after the liveness check on purpose (teardown releases the
          // selection, so a budget check first would give an ended session this refusal instead of
          // SESSION_ENDED_BEFORE_WRITE). It covers the debounce window without loading the new
          // budget. A refusal here is outside the try, so it never reaches the pool-drop
          // classification; _shouldDropPoolOnError is false for a typed refusal anyway
          // (retry.ts isRetryableError excludes isPreflightRefusal), so the pool connection is kept
          // and the batch-end api.sync() still runs. budgetChangedSinceEnqueue never throws.
          // ConflictRefusal, not #563's plain Error: here the caller's own pipelined requests
          // conflict, and a typed refusal is excluded from pool drop by type. This is write
          // integrity, NOT the ACL boundary: switchBudget already enforces the allow-list.
          // Known gap: a switch A to B to A inside the window is undetected and the write lands on
          // A as issued. Switch locking: every budget-changing switchBudget branch commits AFTER its
          // api lock is released (the fast path at withApiLock, the slow path through
          // connectionPool.shutdownConnection), so a check inside the drain cannot rely on the lock
          // to hold a switch off. Outside the _skipApiInitForTests fast path (which takes no lock at
          // all), only switchBudget's no-op branch commits lock-free.
          // Out of scope: the single-write path withActualApiWrite resolves the budget under the api
          // lock with no debounce window. It is safe only because its lock acquisition carries an
          // affinity hint while switchBudget's acquisitions are unhinted, which makes them barriers
          // (apiLock.ts). A later hint on the switch would reopen the race there.
          if (budgetChangedSinceEnqueue(entry)) {
            logger.warn('[WRITE QUEUE] Write refused: the session budget changed after it was issued (#909)');
            rejectEntry(entry, new ConflictRefusal(BUDGET_CHANGED_BEFORE_WRITE));
            continue;
          }
          // #908 review: the loaded budget just before this operation runs. An operation that
          // re-points the connection itself (a budget import closes the open file without a sync)
          // displaces every write held so far, which the trailing sync then never covers.
          let loadedBeforeOp: string | null | undefined;
          try {
            // #390 round 2: run each op in the context it was ENQUEUED in.
            //
            // The precondition was originally checked ONCE per drain, against the ambient
            // context. That was wrong twice over. A batch can span sessions, so one check for
            // it is not well defined; and the ambient context here is NOT empty. The
            // long-standing comment on scheduleWriteQueueDrain claims "setTimeout strips the
            // ALS frame", and that is simply false: ALS propagates through timers, so the
            // drain inherits the context of whichever session most recently scheduled it,
            // which is the last enqueuer in the debounce window and is unrelated to this
            // operation. Reproduced: with A and B on different budgets writing in one window,
            // A's write landed in B's budget, and in the other ordering the precondition
            // actively re-pointed the singleton at the wrong session, making a write that had
            // been correct wrong. Re-entering the captured store makes each op resolve its own
            // budget, which is what #158 captured a per-entry sessionId for in the first place.
            const result = await requestContext.run(requestStore ?? {}, async () => {
              // #406: settle any abandoned budget load PER OPERATION, not per lock acquisition.
              //
              // #393 made the wait part of acquiring the api lock, which makes the set of call
              // sites stop mattering: nothing reaches the api without the lock, so nothing reaches
              // it without the wait. That holds for every path where one acquisition serves one
              // operation. It does NOT hold here. This drain acquires the lock ONCE and then runs
              // N operations inside it, so once any op abandons a load, every LATER op in the same
              // batch runs against a singleton that abandoned load will re-point, having never
              // waited for it. Reproduced with a slow import and a following write in one debounce
              // window; it is the #390 class with a new author.
              //
              // Deliberately NOT inside ensureLoadedBudgetMatchesSession: that returns early when
              // the loaded budget already matches, and an op whose budget happens to match still
              // needs the wait, because the abandoned load is about to move the singleton AWAY
              // from it. The wait has to be unconditional, so it sits before the precondition.
              //
              // A rejection here is caught by this loop's own per-op catch, so a stuck load fails
              // ONE operation rather than the whole batch, which is the behaviour #393 round 4
              // established for the drain.
              try {
                await awaitAbandonedBudgetLoad(withOpTimeout);
              } catch (waitErr) {
                // #414: remember it, so the rest of the batch fails fast instead of each paying
                // the same bound. Still rethrown, so THIS operation fails exactly as before.
                stuckLoadError = waitErr instanceof Error ? waitErr : new Error(String(waitErr));
                throw waitErr;
              }
              try {
                await ensureLoadedBudgetMatchesSession();
              } finally {
                // #908: read in a finally so a throwing load cannot skip it. A failed sync of the
                // outgoing budget means every entry held so far may not be on the server: the
                // trailing sync covers only the last budget.
                if (outgoingSyncFailed) {
                  outgoingSyncFailed = false;
                  markHeldUnconfirmed();
                }
              }
              // #563 round 3: the check above ran before the awaits in this block. Holding the
              // api lock does not hold teardown off: with the pool disabled nothing in teardown
              // takes the lock, so the session can end (and its budget selection be released)
              // while this op waits on an abandoned load, and the precondition would then have
              // loaded the default budget. Re-check last, immediately before the write, with nothing
              // awaited in between. Accepted: a session that ended during the wait may cost one
              // wasted default-budget load, which is harmless because the write is still refused.
              // The error matches no pool-drop pattern, so the catch below only logs and rejects it.
              if (entry.sessionId && !isSessionLive(entry.sessionId)) {
                throw new Error(SESSION_ENDED_BEFORE_WRITE);
              }
              // #909: authoritative check, after the load, with nothing awaited before runAbandonable.
              // A switch can commit while this op waits on the load above (the lock-free no-op
              // branch of switchBudget does not queue behind the drain). Accepted: one wasted load.
              if (budgetChangedSinceEnqueue(entry) || loadedFileDiffersFromPin(entry)) {
                throw new ConflictRefusal(BUDGET_CHANGED_BEFORE_WRITE);
              }
              // #407: an operation may carry its OWN bound. Only a budget import does today, and
              // it needs one: the import is legitimately long, and bounding it at the general
              // operation timeout abandons it while every other session is already waiting on it
              // as a tracked load. Without this the raised bound inside the loader is dead letter,
              // because THIS wrapper would abandon the op first.
              //
              // A long op does NOT need a keep-alive heartbeat, and one was written and removed in
              // review. The session cannot be swept out from under it: `cleanupIdleConnections`
              // passes `onlyIfExpired`, so `shutdownConnectionLocked` re-checks expiry AFTER
              // acquiring the mutex (#392), and the `finally` below touches every session in the
              // batch before the lock is released. A sweep that queued behind this drain therefore
              // finds the entry fresh and returns without evicting.
              // #800: runAbandonable, not withOpTimeout: once this entry loses the race its callback
              // may still be awaiting a read, and must not write after the next entry has started.
              loadedBeforeOp = getLoadedBudgetSyncId();
              return await runAbandonable(operation, 'operation', timeoutMs);
            });
            // #908: held, not resolved. releaseHeld answers it after the trailing sync.
            entry.held = true;
            entry.heldResult = result;
          } catch (error) {
            // Class and log-safe text only (#559): a refusal names the id the caller sent
            // (which can be a name, #388), and upstream text can quote the written values.
            logger.error('[WRITE QUEUE] Operation failed', errorLogFields(error));
            // #419: remember an infrastructure-level failure so the batch-end
            // shutdown self-heals (see drainForceFullShutdown above).
            if (_shouldDropPoolOnError(error)) drainForceFullShutdown = true;
            rejectEntry(entry, error);
          } finally {
            // #908 review: the operation moved the loaded budget (resolved or threw), so the writes
            // held before it are on a file the trailing sync will not see. Warn them, never this
            // entry: its own budget is the one the trailing sync covers. A re-select by
            // ensureLoadedBudgetMatchesSession happens before loadedBeforeOp is read, and has its
            // own outgoing-sync check above.
            if (loadedBeforeOp !== undefined && getLoadedBudgetSyncId() !== loadedBeforeOp) {
              for (const other of batch) {
                if (other !== entry && other.held && !other.settled) other.unconfirmed = true;
              }
            }
            // #378: drop everything this operation did not explicitly promise to leave alone,
            // and do it whether the op resolved OR THREW. A failed op may still have written
            // before failing, so a rejection is not evidence that nothing changed.
            //
            // The default is invalidate-all, so a write method added later without an
            // annotation is merely slower, never wrong. Only the reverse mistake, claiming a
            // listing is preserved when it is not, produces a false not-found, and that
            // requires someone to write the claim down.
            const preserved = new Set(preservesListings ?? []);
            invalidateDrainListing(
              ...(['accounts', 'categories', 'categoryGroups', 'payees'] as const).filter(
                (k) => !preserved.has(k),
              ),
            );

            // #378: keep every session in this batch alive for the length of the drain.
            //
            // `connectionPool.touch()` is driven by inbound HTTP requests, not by write ops,
            // so `lastActivity` does not advance while a drain runs. That was harmless while
            // the batch ran concurrently and a drain was bounded by roughly one
            // ACTUAL_OP_TIMEOUT_MS. Sequential dispatch makes a drain's wall clock the SUM of
            // its ops, so a batch of slow ops can now outlive SESSION_IDLE_TIMEOUT_MINUTES
            // (default 5) and be swept mid-drain. The sweep would then evict the session and
            // fire its eviction listeners, closing the transport under a drain that is still
            // running. Since #392 the sweep takes the api mutex and re-checks expiry, so it can
            // no longer tear the singleton down mid-operation, but an unrefreshed entry is still
            // MARKED expired, so the touch below is what keeps an active session out of the
            // sweep's list at all.
            //
            // THIS MUST STAY INSIDE THE LOOP. A single touch at drain start does nothing for
            // a drain whose wall clock is the SUM of its ops, which is the entire reason the
            // hazard exists. Hoisting it out as a tidy-up reopens the bug in full, and case
            // (8) of tests/unit/adapter_drain_listing_cache.test.js samples the pool clock
            // from inside the raw call specifically so that hoist goes red.
            //
            // AND IT MUST COVER EVERY SESSION IN THE BATCH, not just batchSessionId. That is
            // `batch[0]?.sessionId`, a heuristic that is sound for the pool-branch decision
            // above (a wrong guess merely falls back to the legacy path) and NOT sound here.
            // The write queue is process-global, so two HTTP sessions writing inside the same
            // WRITE_SESSION_DELAY_MS window batch together. Sweeping the untouched one calls
            // api.shutdown() on the PROCESS-GLOBAL singleton, which kills the other session's
            // in-flight operation as well. `touch` is a Map lookup that no-ops on an unknown
            // id and cannot throw, so covering the whole set costs nothing.
            for (const sid of batchSessionIds) connectionPool.touch(sid);
          }
        }

        if (failedFast > 0) {
          logger.error(
            `[WRITE QUEUE] ${failedFast} operation(s) failed fast because a budget load is still ` +
              `outstanding. They were never attempted; the stalled load is the cause (#414).`,
          );
        }

        // Explicitly sync changes to server before shutdown (legacy) or just
        // before returning (pool). Persistence guarantee in both branches.
        logger.debug(`[WRITE QUEUE] Syncing ${batch.length} operations to server`);
        try {
          await withOpTimeout(() => (api as any).sync(), 'sync');
          logger.debug(`[WRITE QUEUE] Sync completed`);
        } catch (syncError) {
          logger.error('[WRITE QUEUE] Sync failed:', syncError);
          // #908: the writes were applied locally but the server did not confirm them. Answer them
          // NOW, before any pool teardown below: api.shutdown() is unbounded and would hold every
          // reply of the batch.
          markHeldUnconfirmed();
          releaseHeld();
          // #419: a legacy-branch infrastructure-level sync failure self-heals
          // too, so the next stdio batch re-inits fresh rather than reusing a
          // singleton whose sync just failed.
          if (!usePoolBranch && _shouldDropPoolOnError(syncError)) drainForceFullShutdown = true;
          // Pool branch: drop the connection on infrastructure-level sync
          // failure so the next write re-initialises cleanly. Mirrors
          // withActualApiWrite's policy.
          if (usePoolBranch && _shouldDropPoolOnError(syncError)) {
            logger.warn(
              `[WRITE QUEUE] Releasing pool connection for session ${batchSessionId} after sync failure`,
            );
            try {
              // #392: Locked variant; the drain holds withApiLock across this whole block, and
              // the mutex is not reentrant, so the wrapping variant would deadlock here.
              await connectionPool.shutdownConnectionLocked(batchSessionId!);
            } catch (_e) {
              /* swallow */
            }
          }
          // Don't throw - we still want to shutdown cleanly
          // Individual operation errors were already reported to callers
        }

        // #908: sync succeeded (a failed one already released above): answer the held writes
        // before any teardown, so a shutdown throw can never turn an applied write into an error.
        releaseHeld();

        if (!usePoolBranch) {
          // Legacy branch only: actually shut the singleton down.
          // shutdownActualApi() itself short-circuits to sync-only if another
          // path has active pool sessions, so this is safe under contention.
          // #419: forceFullShutdown defeats the stdio keep-alive when the batch
          // saw an infrastructure-level error, so the next batch re-inits fresh.
          await shutdownActualApi({ forceFullShutdown: drainForceFullShutdown });
        }
        logger.debug(`[WRITE QUEUE] Batch completed successfully`);
      } catch (error) {
        // #908: first statement, so nothing below can strand a held write. An entry whose
        // operation ran is released with its result and the warning (the sync state is unknown),
        // never rejected: a rejection would invite a duplicate retry.
        markHeldUnconfirmed();
        releaseHeld();
        logger.error('[WRITE QUEUE] Fatal error in write queue:', error);
        // Reject any operations that weren't processed
        batch.forEach((entry) => rejectEntry(entry, error));
        // Pool branch: drop the pool entry if the error suggests infrastructure
        // corruption. Legacy branch: full shutdown.
        if (usePoolBranch) {
          if (_shouldDropPoolOnError(error)) {
            try {
              // #392: Locked variant; the drain holds withApiLock across this whole block, and
              // the mutex is not reentrant, so the wrapping variant would deadlock here.
              await connectionPool.shutdownConnectionLocked(batchSessionId!);
            } catch (_e) {
              /* swallow */
            }
          }
        } else {
          // #419: a fatal batch error is infrastructure-level by definition, so
          // force a full teardown (stdio self-heal) regardless of the per-op flag.
          await shutdownActualApi({ forceFullShutdown: true });
        }
      }
    }, { budget: batchBudget });
    });
    clearStrandedBounds();
  } catch (lockError) {
    // #389 review (I2): clear the stranded bounds here too. When the ACQUISITION rejects (which it
    // can, since #393, on an abandoned-load timeout) the loop is never entered, so without this all
    // N timers stay armed and each one logs "the operation ahead of it in this batch has not
    // returned" fifteen minutes later, for a batch that no longer exists and whose failure was a
    // lock acquisition rather than a stalled sibling. The rejects are harmless no-ops on settled
    // promises; the false signal is the problem, and it is the same wrong-subsystem misdirection
    // #416 exists to remove.
    clearStrandedBounds();
    // #393 review: THE LOCK ITSELF CAN NOW REJECT, before `fn()` ever runs.
    //
    // The batch-rejection handler above lives INSIDE the lock callback, which was sound while
    // withApiLock could only reject from the callback. Once acquiring the lock started settling
    // an abandoned budget load, a timeout there bypasses that handler entirely, and there was
    // no outer catch: every queued write then never settled (its residency timer was cleared at
    // dispatch, so nothing could rescue it, which is the #278 signature), and because
    // processWriteQueue is invoked unawaited from scheduleWriteQueueDrain the rejection escaped
    // as an unhandledRejection that the allowlist does not cover, so src/index.ts called
    // process.exit(1). A stalled upstream download would have taken the whole server down and
    // every other tenant with it.
    //
    // Reject the batch here instead. The operations never ran and nothing was written, so this
    // is the same contract queueWriteOperation's residency rejection uses.
    logger.error('[WRITE QUEUE] Could not acquire the api lock for this batch:', lockError);
    // #908: an entry still held here ran; release it with the warning instead of rejecting it.
    markHeldUnconfirmed();
    releaseHeld();
    batch.forEach((entry) => rejectEntry(entry, lockError));
  } finally {
    isProcessingWrites = false;
    // #278: ALWAYS re-drain a non-empty queue. The old `&& writeSessionTimeout === null`
    // guard was the lost wakeup: a timer that fired mid-drain left a dead handle here,
    // so operations queued during the drain were stranded until an unrelated later write
    // happened to schedule a fresh timer. No busy loop: this only fires when work exists,
    // and the drain splices the entire queue.
    if (writeQueue.length > 0) scheduleWriteQueueDrain();
  }
}

/**
 * #909: has the budget this entry resolves to NOW changed since it was issued? Pure (no load, no
 * lock). A throw while resolving counts as a change when the enqueue-time budget was concrete;
 * with 'unresolved' it does not (the drain precondition raises its own refusal from that state),
 * so nothing from the resolver can escape into the batch-level catch.
 */
function budgetChangedSinceEnqueue(entry: WriteOperation<any>): boolean {
  const before = entry.budgetAtEnqueue;
  if (before === undefined) return false;
  let now: BudgetConfig;
  try {
    now = resolveActiveBudget(entry.requestStore ?? {});
  } catch {
    return before !== 'unresolved';
  }
  // 'unresolved' at enqueue and resolvable now: a pipelined switch moved the target.
  return before === 'unresolved' || !sameBudget(before, now);
}

/**
 * #909: the selection can match the pin while the FILE loaded is another one (the loader picked B
 * after a sibling moved the shared preference, then a lock-free switch restored A while B loaded).
 * Refuse when the loaded budget is not the pinned one. Only for a concrete pin, and only when a
 * budget is recorded as loaded (tests that skip api init record none).
 */
function loadedFileDiffersFromPin(entry: WriteOperation<any>): boolean {
  const pin = entry.budgetAtEnqueue;
  if (!pin || pin === 'unresolved' || _skipApiInitForTests) return false;
  const loaded = getLoadedBudgetSyncId();
  return loaded !== null && loaded !== pin.syncId;
}

function queueWriteOperation<T>(
  operation: () => Promise<T>,
  options?: { preservesListings?: readonly DrainListingKind[]; timeoutMs?: number; budgetIndependent?: boolean },
): Promise<T> {
  // #909 (M1): a switch of this session that is still in flight decides which budget this write
  // was issued against. Wait for it here, holding no lock, then enqueue pinned to its target.
  const pending = !options?.budgetIndependent ? pendingSwitches.get(_resolveSessionId() ?? '') : undefined;
  if (!pending) {
    // ACL enforcement at the write-queue entry (#156). Failing here means the
    // op is never enqueued and no upstream resource is touched.
    _enforceBudgetAcl();
    return enqueueWrite(operation, options);
  }
  // The wait is bounded from the write's issue time by the knob that bounds a write that never
  // starts (ACTUAL_OP_TIMEOUT_MS, <= 0 disabled), and on expiry the continuation below can no
  // longer enqueue: a switch stuck behind a bank sync must not leave the write to run long after
  // the client gave up. The expiry error is the residency one (no "timed out" substring, so it
  // never drops a healthy pool connection): the operation never ran.
  const limitMs = config.ACTUAL_OP_TIMEOUT_MS;
  return new Promise<T>((resolve, reject) => {
    let expired = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (Number.isFinite(limitMs) && limitMs > 0) {
      timer = setTimeout(() => {
        expired = true;
        logger.error(`[WRITE QUEUE] Write waited ${limitMs}ms for a pending budget switch; rejecting it (#909)`);
        reject(new Error(
          `Write operation was not dispatched within ${limitMs}ms ` +
          '(write-queue stall, ACTUAL_OP_TIMEOUT_MS). The operation never ran and no data was modified.',
        ));
      }, limitMs);
      timer.unref?.();
    }
    pending.settled.then(() => {
      if (expired) return;
      if (timer) clearTimeout(timer);
      // ACL against the budget the session is on once the switch has settled (its target when it
      // committed). Checking before the switch would resolve the OLD selection, which can refuse
      // a caller whose allow-list holds only the target. Still before queue insertion.
      _enforceBudgetAcl();
      return enqueueWrite(operation, options, pending.target).then(resolve, reject);
    }).catch(reject);
  });
}

function enqueueWrite<T>(
  operation: () => Promise<T>,
  options?: { preservesListings?: readonly DrainListingKind[]; timeoutMs?: number; budgetIndependent?: boolean },
  pendingTarget?: { syncId: string; serverUrl: string },
): Promise<T> {
  // Capture sessionId from AsyncLocalStorage at enqueue time. The setTimeout
  // below does NOT strip the ALS frame (that claim was here for a long time and is false:
  // ALS propagates through timers). What it does is inherit the context of whichever session
  // most recently SCHEDULED the drain, which is the last enqueuer in the debounce window and
  // has nothing to do with the op being run. So capturing per entry is still exactly right,
  // and #390 additionally re-enters the captured store per op. Without capturing, the pool-branch
  // decision in processWriteQueue would always miss. See #158.
  const sessionId = _resolveSessionId();
  // #909: record the RESOLVED budget with the pure resolver, for restricted and unrestricted callers
  // alike (never getActiveBudgetConfig, which memoizes a #189 restore). Comparing the resolved
  // budget, not raw sessionBudgetState, is what makes a restore not count as a switch and what
  // catches a redirect through the principal-wide preference in discovery mode.
  // L1: an operation that does not depend on the active budget (importBudget) is never pinned.
  // M1: a write issued behind an in-flight switch is pinned to that switch's target instead.
  let budgetAtEnqueue: WriteOperation<T>['budgetAtEnqueue'];
  if (sessionId && options?.budgetIndependent) {
    budgetAtEnqueue = undefined;
  } else if (sessionId && pendingTarget) {
    budgetAtEnqueue = pendingTarget;
  } else if (sessionId) {
    try {
      const resolved = resolveActiveBudget();
      budgetAtEnqueue = { syncId: resolved.syncId, serverUrl: resolved.serverUrl };
    } catch {
      budgetAtEnqueue = 'unresolved';
    }
  }
  return new Promise((resolve, reject) => {
    const entry: WriteOperation<T> = {
      operation,
      resolve,
      reject,
      sessionId,
      budgetAtEnqueue,
      requestStore: requestContext.getStore(),
      preservesListings: options?.preservesListings,
      timeoutMs: options?.timeoutMs,
    };

    // #278: bound queue RESIDENCY, not just execution. #270's withOpTimeout bounds an
    // operation that is RUNNING; it cannot bound one that never starts. Reuse the same
    // knob so there is one timeout concept: ACTUAL_OP_TIMEOUT_MS, with <= 0 meaning
    // disabled (matching withOpTimeout). Residency is normally under WRITE_SESSION_DELAY_MS
    // (100ms).
    //
    // #378 CHANGED THIS BOUND and it used to read "worst case for a single call is therefore
    // residency + execution = 2 * ACTUAL_OP_TIMEOUT_MS". That was true while the batch ran
    // concurrently. It now runs sequentially, and residency timers are cleared for EVERY
    // entry at dispatch while withOpTimeout bounds only the op currently running, so the
    // honest worst case for the k-th op in a batch is residency + k * ACTUAL_OP_TIMEOUT_MS.
    // A drain's wall clock went from the MAX of its ops to the SUM. In practice each op is
    // milliseconds against in-process SQLite, but see the touch() call in processWriteQueue
    // for the one consequence that had to be closed rather than merely documented.
    const residencyLimitMs = config.ACTUAL_OP_TIMEOUT_MS;
    if (Number.isFinite(residencyLimitMs) && residencyLimitMs > 0) {
      entry.residencyTimer = setTimeout(() => {
        const index = writeQueue.indexOf(entry);
        if (index === -1) return; // already dispatched; the timer was cleared, this is belt and braces
        writeQueue.splice(index, 1);
        logger.error(
          `[WRITE QUEUE] Operation was not dispatched within ${residencyLimitMs}ms; rejecting it (#278)`,
        );
        // Deliberately does NOT contain the substring "timed out". TRANSIENT_ERROR_PATTERNS
        // in ./retry.ts matches that substring, and _shouldDropPoolOnError delegates to
        // isRetryableError. An operation that was never dispatched never touched upstream,
        // so classifying it as an infrastructure failure would tear down a healthy pooled
        // connection on a false signal. This error is terminal by design.
        reject(new Error(
          `Write operation was not dispatched within ${residencyLimitMs}ms ` +
          '(write-queue stall, ACTUAL_OP_TIMEOUT_MS). The operation never ran and no data was modified.',
        ));
      }, residencyLimitMs);
      // A pending residency timer must never hold the stdio process open at shutdown.
      entry.residencyTimer.unref?.();
    }

    writeQueue.push(entry);
    scheduleWriteQueueDrain();
  });
}

/**
 * #632: resolve once no write is queued or draining. The shutdown path awaits this before it
 * closes sessions, so a write still inside its WRITE_SESSION_DELAY_MS window is sent rather than
 * cut by the exit. Unbounded on purpose: the caller's shutdown deadline is the bound.
 */
export async function awaitWritesIdle(pollMs = 25): Promise<void> {
  while (writeQueue.length > 0 || isProcessingWrites) {
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

/** #278 test hook: batches dispatched by processWriteQueue. Pins the coalescing property. */
export function _getWriteQueueBatchCountForTests(): number {
  return writeQueueBatchCount;
}

/**
 * Run a read+write atomic sequence inside a SINGLE write-queue session.
 *
 * Use this when a tool needs to read state, decide what to write based on
 * that state, and write all within one lock acquisition. Compare with the
 * default pattern of one `withActualApi` (read) followed by one
 * `queueWriteOperation` (write), which holds the api lock TWICE.
 *
 * Inside the callback, use the raw `@actual-app/api` functions imported at
 * the top of `actual-adapter.ts` (e.g. `rawGetRules`, `rawDeleteRule`). Do
 * NOT call public adapter methods (e.g. `adapter.getRules`) inside the
 * callback, since each public adapter method opens its own lock cycle and
 * defeats the purpose of this helper.
 *
 * Inherits the correctness guarantees of `queueWriteOperation`: serialised
 * via `withApiLock`, single `api.sync()` after the callback resolves,
 * pool-aware shutdown semantics. Issue #142.
 */
export async function withWriteSession<T>(fn: () => Promise<T>): Promise<T> {
  return queueWriteOperation(fn);
}

// Expose some helpers for testing concurrency
export function getConcurrencyState() {
  return {
    ...getConcurrencySnapshot(),
    // Auth-retry observability — issue #127. authRetries is monotonic over the
    // process lifetime; authRetryFailures only increments when retry budget
    // exhausted. A jump in authRetries without a matching jump in
    // authRetryFailures means the retry-with-backoff is absorbing rate-limit
    // pressure (healthy). Both jumping = upstream genuinely overloaded.
    ...getAuthRetryCounts(),
    // Pool-cooperation observability — issue #134. connectionReuses increments
    // every time withActualApi reused an existing per-session pool connection
    // instead of running its own init+shutdown cycle. Pre-#134 this was
    // structurally always 0; post-#134 it should grow at least linearly with
    // tool-call volume on healthy MCP sessions.
    connectionReuses: connectionReuseCount,
    // Pool-cooperation observability for WRITES (issue #158). Before #158 the
    // write path (processWriteQueue) never used the pool branch explicitly,
    // so this counter stayed at 0 even when reads were reusing the pool.
    // Post-#158 it grows with write volume on pooled sessions.
    writeConnectionReuses: writeConnectionReuseCount,
  };
}

/**
 * Wrap a raw function with the standard adapter retry + concurrency behavior.
 * Useful for tests that want to exercise retry behavior without calling the real raw methods.
 */
export function callWithRetry<T>(fn: () => Promise<T>, opts?: { retries?: number; backoffMs?: number }): Promise<T> {
  // retry already types the options; forward them directly and let TypeScript
  // validate shapes rather than using `as any`.
  return withConcurrency(() => retry(fn, opts));
}

export const notifications = new EventEmitter();

// --- Normalization helpers -------------------------------------------------
// Extracted to ./actual-adapter/normalize.ts (#166). Imported for internal use
// and re-exported so the public surface and external importers are unchanged.
import { normalizeToTransactionArray, normalizeToId, normalizeImportResult } from './actual-adapter/normalize.js';
import { assertPayeeFields, assertPayeeNamesUnambiguous, payeeNamesToResolve, resolvePayeeName } from './actual-adapter/payee-fields.js';
import type { PayeeListingRow } from './actual-adapter/payee-fields.js';
import { ambiguousNameRefusal, isEntityId, matchesByName, resolvedNameDetail, FILTER_ID_ENTITIES } from './actual-adapter/filter-ids.js';
import type { FilterIdKind, NamedRow } from './actual-adapter/filter-ids.js';
import type {
  FinancialAnalysisSnapshot,
  AnalysisTransaction,
  AnalysisAccount,
  AnalysisCategory,
  AnalysisCategoryGroup,
  AnalysisPayee,
} from './financial-analysis.js';
export { normalizeToTransactionArray, normalizeToId, normalizeImportResult };
// ---------------------------------------------------------------------------

/**
 * #359 / #744: refuse an account id that does not exist. Upstream never validates the account
 * on add, update or import: `addTransactions` (loot-core/src/server/accounts/sync.ts) takes
 * acctId, normalises, runs rules and inserts, `api/transactions-add` returns 'ok'
 * unconditionally, `api/transaction-update` merges `{...existing, ...fields}` and
 * `api/transactions-import` only checks `typeof accountId === 'string'`. Rule evaluation does not
 * rescue us either (prepareTransactionForRules uses `r._account?.name || ''`). So a bogus account
 * id produced rows with a dangling `account` column that NO listing tool can return (they all
 * filter by account), that sync to every other client, and the tool reported success.
 *
 * Same guard `createTransfer` has performed since it was written, using the single accounts read
 * (memoised per drain by readDrainListing, so a batch pays one listing) inside the caller's write
 * cycle. A CLOSED account is deliberately still allowed: importing history into a closed account
 * is legitimate, which is why this diverges from createTransfer. It never writes anything.
 *
 * Scope: only the account. Payee and category ids (#747), transfer_id (#746), split totals
 * (#748), a NAME passed as account (#752) and `account: null` (own ticket) are left to other
 * tickets; a name stays refused as "not found" here. On update the caller must run this BEFORE
 * any payee creation (#743), so a refusal never leaves a new payee behind.
 */
const CREATE_UNKNOWN_ACCOUNT_DETAIL =
  'No transactions were created: Actual would otherwise have written them against an ' +
  'account that does not exist, where no tool could retrieve them.';
const UPDATE_UNKNOWN_ACCOUNT_DETAIL =
  'The transaction was not changed: Actual would otherwise have moved it to an ' +
  'account that does not exist, where no tool could retrieve it.';
const IMPORT_UNKNOWN_ACCOUNT_DETAIL =
  'No transactions were imported: Actual would otherwise have written them against an ' +
  'account that does not exist, where no tool could retrieve them.';
async function assertAccountExists(accountId: string, detail: string): Promise<void> {
  const accounts = await withConcurrency(() =>
    retry(() => readDrainListing('accounts', () => rawGetAccounts() as Promise<Array<{ id?: string }>>), { retries: 2, backoffMs: 200 })
  );
  if (!(accounts as Array<{ id?: string } | null>).some((a) => a?.id === accountId)) {
    throw new NotFoundRefusal('Account', accountId, 'actual_accounts_list', detail);
  }
}
/**
 * #747: refuse a payee or category id that does not exist. Upstream never looks the id up: it is
 * stored in the payee or category column and every read joins it to nothing, so the row reads
 * back with a null payee or category while the tool said success. Same shape and place as
 * assertAccountExists, reading the per-drain payees and categories listings (one read per kind
 * per drain). A null or absent value reads nothing and a call with nothing to check reads no
 * listing. Hidden categories and transfer payees exist; tombstoned payees and category GROUP ids
 * do not. The list tool names are the legacy adapter names so the compact surface rewrites them.
 * On update the caller must run this BEFORE any payee_name resolution, so a refusal never leaves
 * a new payee behind. `payee_name` never reaches it. Order of checks: payee, category, then child
 * categories, so the first miss in that order is the one named.
 */
const CREATE_UNKNOWN_REFERENCE_DETAIL =
  'No transactions were created: Actual would otherwise have stored them with that payee or category empty.';
/**
 * #793: on CREATE a payee that is the transfer payee of an account is refused too (same helper,
 * same payees read, so no extra listing). Upstream's add path defaults runTransfers to false, so
 * such a row would land with no transfer_id and no mirror row in the other account: half a
 * transfer reported as success. Only a payee id can reach a transfer payee (their name is empty
 * and payee_name matches by name). Skipped when the caller asks for runTransfers. A rule can still
 * set a transfer payee after the write; the adapter cannot see that before it happens.
 */
const CREATE_TRANSFER_PAYEE_REFUSAL = (payeeId: string): string =>
  `Payee "${payeeId}" is the transfer payee of an account, so a transaction created with it would write one side of a transfer only. ` +
  'Nothing was written. To move money between accounts use actual_transfers_create; for an ordinary payment pass another payee or payee_name.';
const UPDATE_UNKNOWN_REFERENCE_DETAIL =
  'The transaction was not changed: Actual would otherwise have saved it with that payee or category empty.';
async function assertTransactionReferencesExist(
  input: { payee?: unknown; category?: unknown; subtransactions?: unknown } | null | undefined,
  detail: string,
  refuseTransferPayee = false,
): Promise<PayeeListingRow | undefined> {
  if (!input || typeof input !== 'object') return undefined;
  const payeeId = typeof input.payee === 'string' ? input.payee : undefined;
  const categoryIds: string[] = [];
  if (typeof input.category === 'string') categoryIds.push(input.category);
  if (Array.isArray(input.subtransactions)) {
    for (const child of input.subtransactions as Array<{ category?: unknown } | null>) {
      if (typeof child?.category === 'string') categoryIds.push(child.category);
    }
  }
  let matched: PayeeListingRow | undefined;
  if (payeeId !== undefined) {
    const payees = await withConcurrency(() =>
      retry(() => readDrainListing('payees', () => rawGetPayees() as Promise<PayeeListingRow[]>), { retries: 2, backoffMs: 200 })
    );
    const row = (Array.isArray(payees) ? payees : []).find((p) => !(p as { tombstone?: boolean } | null)?.tombstone && p?.id === payeeId);
    if (!row) throw new NotFoundRefusal('Payee', payeeId, 'actual_payees_get', detail);
    if (refuseTransferPayee && row.transfer_acct) {
      const echo = payeeId.slice(0, 80);
      throw new OutOfRangeRefusal(CREATE_TRANSFER_PAYEE_REFUSAL(echo), echo);
    }
    matched = row;
  }
  if (categoryIds.length > 0) {
    const categories = await withConcurrency(() =>
      retry(() => readDrainListing('categories', () => rawGetCategories() as Promise<Array<{ id?: string }>>), { retries: 2, backoffMs: 200 })
    );
    const known = new Set((Array.isArray(categories) ? categories : []).map((c) => c?.id));
    for (const id of categoryIds) {
      if (!known.has(id)) throw new NotFoundRefusal('Category', id, 'actual_categories_get', detail);
    }
  }
  return matched;
}
/**
 * #752: refuse a `payee_name` that two or more payees share, on create and import. Upstream's
 * `normalizeTransactions` resolves a name through `getPayeeByName`, the first row of an
 * unordered SELECT, so the row would be attached to an arbitrary one of them while the tool said
 * success. Runs inside the caller's queueWriteOperation (never its own session), after the
 * account guard and before the raw write. A call with no row to resolve reads no listing; a
 * batch reads the payees once (readDrainListing). Pure half: payee-fields.ts.
 */
async function assertPayeeNamesUnambiguousInDrain(rows: unknown): Promise<void> {
  const names = payeeNamesToResolve(rows);
  if (names.length === 0) return;
  const listing = await withConcurrency(() =>
    retry(() => readDrainListing('payees', () => rawGetPayees() as Promise<PayeeListingRow[]>), { retries: 2, backoffMs: 200 })
  );
  assertPayeeNamesUnambiguous(names, Array.isArray(listing) ? listing : []);
}
export async function getAccounts(): Promise<components['schemas']['Account'][]> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.accounts.list').catch(() => {});
    return await withConcurrency(() => retry(() => rawGetAccounts() as Promise<components['schemas']['Account'][]>, { retries: 2, backoffMs: 200 }));
  });
}
// addTransactions returns various formats: "ok", array of IDs, or Transaction objects
export async function addTransactions(txs: components['schemas']['TransactionInput'][] | components['schemas']['TransactionInput'], options: { runTransfers?: boolean } = {}) : Promise<string[]> {
  observability.incrementToolCall('actual.transactions.create').catch(() => {});
  // #378: a transaction write cannot change the account, category or category-group
  // listings, so a bulk import pays ONE accounts listing for its guard instead of one per
  // transaction. `payees` is deliberately NOT claimed: upstream's addTransactions runs
  // normalizeTransactions, which returns `payeesToCreate` and creates a payee from a raw
  // payee name (verified in loot-core/src/server/accounts/sync.ts via the source map). There
  // is a SECOND route too, and it is not gated on the payee_name input at all: runRules fires
  // unconditionally, and resolvePayeeNameForRules calls insertPayee when a rule action sets
  // `payee: 'new'`. So a transaction write CAN change the payee listing by two independent
  // paths, and claiming otherwise would produce a false not-found for a payee it just created.
  return queueWriteOperation(async () => {
    // The Actual API expects addTransactions(accountId, transactions, options)
    // Extract accountId from the first transaction and remove it from transaction objects
    const txArray = Array.isArray(txs) ? txs : [txs];
    if (txArray.length === 0) {
      throw new Error('No transactions provided');
    }

    const accountId = (txArray[0] as any).account || (txArray[0] as any).accountId;
    if (!accountId) {
      throw new Error('Transaction must include account or accountId');
    }

    // #359: the account must exist (see assertAccountExists for the rationale).
    await assertAccountExists(accountId, CREATE_UNKNOWN_ACCOUNT_DETAIL);
    // #747: an unknown payee or category id (also on a child) is refused before anything is written.
    for (const t of txArray) await assertTransactionReferencesExist(t as any, CREATE_UNKNOWN_REFERENCE_DETAIL, options.runTransfers !== true);
    // #752: a payee_name shared by two payees is refused (nothing is written).
    await assertPayeeNamesUnambiguousInDrain(txArray);

    // Remove account/accountId from transaction objects as they're passed separately
    const cleanedTxs = txArray.map(tx => {
      const { account, accountId: _, ...rest } = tx as any;
      return rest;
    });

    // API docs say it returns id[], but reality is it can return "ok", array of IDs, or Transaction objects
    const result = await withConcurrency(() => retry(() => rawAddTransactions(accountId, cleanedTxs, options) as Promise<unknown>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError }));
    
    // Handle various return formats
    if (result === 'ok') {
      // Transaction created successfully but no IDs returned
      // We'll need to query the account to get the transaction IDs
      return ['ok'];  // Return success indicator
    } else if (Array.isArray(result)) {
      // Could be array of IDs (strings) or array of Transaction objects
      if (result.length === 0) return [];
      if (typeof result[0] === 'string') return result as string[];
      if (typeof result[0] === 'object' && result[0] !== null && 'id' in result[0]) {
        return result.map((t: any) => t.id);
      }
    } else if (typeof result === 'object' && result !== null && 'id' in (result as any)) {
      // Single Transaction object
      return [(result as any).id];
    }
    
    return [];
  }, { preservesListings: ['accounts', 'categories', 'categoryGroups'] });
}
export async function importTransactions(accountId: string | undefined, txs: components['schemas']['TransactionInput'][] | unknown) : Promise<{ added?: string[]; updated?: string[]; errors?: string[] }>{
  observability.incrementToolCall('actual.transactions.import').catch(() => {});
  return queueWriteOperation(async () => {
    // #744: an unknown account is refused before anything is written. An undefined id is left
    // to upstream's own `accountId must be an id` error.
    if (typeof accountId === 'string') await assertAccountExists(accountId, IMPORT_UNKNOWN_ACCOUNT_DETAIL);
    // #752: a payee_name shared by two payees is refused for the whole batch.
    await assertPayeeNamesUnambiguousInDrain(txs);
    const raw = await withConcurrency(() => retry(() => rawImportTransactions(accountId, txs) as Promise<{ added?: string[]; updated?: string[]; errors?: string[] }>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError }));
    return raw || { added: [], updated: [], errors: [] };
  });
}

export async function createTransfer(params: {
  from_account: string;
  to_account: string;
  amount: number;
  date: string;
  notes?: string;
}): Promise<{ success: true; from_id: string | null; to_id: string | null } | { success: false; error: string }> {
  observability.incrementToolCall('actual.transfers.create').catch(() => {});

  // ── Phase 1: validate + write ─────────────────────────────────────────────
  const writeResult = await queueWriteOperation(async (): Promise<{ success: true } | { success: false; error: string }> => {
    if (params.from_account === params.to_account) {
      return { success: false as const, error: 'from_account and to_account must be different accounts.' };
    }

    const accounts = await withConcurrency(() =>
      retry(() => readDrainListing('accounts', () => rawGetAccounts() as Promise<components['schemas']['Account'][]>), { retries: 2, backoffMs: 200 })
    );
    const fromAcc = accounts.find((a: any) => a.id === params.from_account);
    const toAcc   = accounts.find((a: any) => a.id === params.to_account);

    if (!fromAcc) return { success: false as const, error: `Account '${params.from_account}' not found. Use actual_accounts_list to find valid accounts.` };
    if ((fromAcc as any).closed) return { success: false as const, error: `Source account '${(fromAcc as any).name}' is closed.` };
    if (!toAcc)   return { success: false as const, error: `Account '${params.to_account}' not found. Use actual_accounts_list to find valid accounts.` };
    if ((toAcc as any).closed)   return { success: false as const, error: `Destination account '${(toAcc as any).name}' is closed.` };

    const payees = await withConcurrency(() =>
      retry(() => readDrainListing('payees', () => rawGetPayees() as Promise<Array<{ id: string; transfer_acct?: string; tombstone?: boolean }>>), { retries: 2, backoffMs: 200 })
    );
    const transferPayee = payees.find((p: any) => p.transfer_acct === params.to_account && !p.tombstone);
    if (!transferPayee) {
      return { success: false as const, error: `No transfer payee found for destination account '${(toAcc as any).name}'. The account may not support transfers.` };
    }

    const sourceTx: Record<string, unknown> = {
      date: params.date,
      amount: -Math.abs(params.amount),
      payee: transferPayee.id,
      ...(params.notes !== undefined && { notes: params.notes }),
    };

    await withConcurrency(() =>
      retry(() => rawAddTransactions(params.from_account, [sourceTx], { runTransfers: true }) as Promise<unknown>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError })
    );

    return { success: true as const };
  });

  if (!writeResult.success) return writeResult;

  // ── Phase 2: read-back in a fresh session (after write has synced) ────────
  // A new withActualApi session downloads the budget from the server, which
  // reflects the synced write, guaranteeing transfer_id is fully committed.
  try {
    return await withActualApi(async () => {
      const txns = await withConcurrency(() =>
        retry(() => rawGetTransactions(params.from_account, params.date, params.date) as Promise<any[]>, { retries: 2, backoffMs: 200 })
      );
      // Find the most recently created transfer matching our amount.
      // imported_id is not synced via Actual Budget CRDT, so we sort by
      // sort_order descending and take the newest matching transfer instead.
      const tx = (txns ?? [])
        .filter((t: any) => t.amount === -Math.abs(params.amount) && t.transfer_id != null)
        .sort((a: any, b: any) => (b.sort_order ?? 0) - (a.sort_order ?? 0))[0];
      return { success: true as const, from_id: tx?.id ?? null, to_id: tx?.transfer_id ?? null };
    });
  } catch {
    // Transfer was created; IDs just can't be retrieved right now.
    return { success: true as const, from_id: null, to_id: null };
  }
}

export async function getTransactions(accountId: string | undefined, startDate?: string, endDate?: string): Promise<components['schemas']['Transaction'][]> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.transactions.get').catch(() => {});
    return await withConcurrency(() => retry(() => rawGetTransactions(accountId, startDate, endDate) as Promise<components['schemas']['Transaction'][]>, { retries: 2, backoffMs: 200 }));
  });
}

export async function getCategories(): Promise<components['schemas']['Category'][]> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.categories.get').catch(() => {});
    return await withConcurrency(() => retry(() => rawGetCategories() as Promise<components['schemas']['Category'][]>, { retries: 2, backoffMs: 200 }));
  });
}
/**
 * #763: a category whose group is unknown is written with a null group, which no tool can list,
 * update, delete or annotate afterwards. Refuse it. The listing is the per-drain category group
 * one (hidden groups included, deleted ones excluded), so a group created earlier in the same
 * drain is visible. Call it inside the queued write, before the raw call.
 */
async function assertCategoryGroupExists(groupId: string): Promise<{ id: string; name?: string; is_income?: boolean }> {
  const groups = await withConcurrency(() =>
    retry(() => readDrainListing('categoryGroups', () => rawGetCategoryGroups() as Promise<Array<{ id?: string; name?: string; is_income?: boolean }>>), { retries: 2, backoffMs: 200 })
  );
  const found = Array.isArray(groups) ? groups.find((g) => g?.id === groupId) : undefined;
  if (!found) {
    throw new NotFoundRefusal('Category group', groupId, 'actual_category_groups_get');
  }
  return { ...found, id: groupId };
}
export async function createCategory(category: components['schemas']['Category'] | unknown): Promise<string> {
  observability.incrementToolCall('actual.categories.create').catch(() => {});
  return queueWriteOperation(async () => {
    const groupId = (category as { group_id?: unknown } | null)?.group_id;
    let toCreate: unknown = category;
    if (typeof groupId === 'string') {
      // #764: a category takes its group's is_income; an explicit value that contradicts the group is refused.
      const group = await assertCategoryGroupExists(groupId);
      const groupFlag = Boolean(group.is_income);
      const given = (category as { is_income?: unknown }).is_income;
      if (given === undefined || given === null) {
        toCreate = { ...(category as object), is_income: groupFlag };
      } else if (Boolean(given) !== groupFlag) {
        throw new ConflictRefusal(`Category is_income (${Boolean(given)}) contradicts its group "${group.name ?? groupId}" (is_income ${groupFlag}). Nothing was written.`);
      }
    }
    try {
      const raw = await withConcurrency(() => retry(() => rawCreateCategory(toCreate) as Promise<string | { id?: string }>, { retries: 0, backoffMs: 200, isRetryable: isRetryableError }));
      return normalizeToId(raw);
    } catch (error) {
      // Upstream's message quotes the category name (#559), so the log gets the class only.
      logger.error('[CREATE CATEGORY] Error creating category', errorLogFields(error));
      // Re-throw the error with proper context
      if (error instanceof Error) {
        throw error;
      }
      // Handle Actual APIError plain objects: { type: "APIError", message: "..." }
      const msg = (error as any)?.message ? String((error as any).message) : JSON.stringify(error);
      throw new Error(msg);
    }
  });
}
export async function getPayees(): Promise<components['schemas']['Payee'][]> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.payees.get').catch(() => {});
    return await withConcurrency(() => retry(() => rawGetPayees() as Promise<components['schemas']['Payee'][]>, { retries: 2, backoffMs: 200 }));
  });
}

export interface ContextOptions {
  includeAccounts?: boolean;
  includeCategories?: boolean;
  includePayees?: boolean;
  includeClosed?: boolean;
  payeeLimit?: number;
}

/**
 * A section that was not requested is ABSENT rather than an empty list, so "not asked" cannot be
 * read as "empty budget". `payeesTruncated` and `payeeTotal` are present exactly when payees were
 * requested; `hint` only when the payee list was cut. Upstream entity fields keep upstream spelling.
 */
export interface ContextResult {
  accounts?: Array<{ id: string; name: string; offbudget: boolean; closed: boolean }>;
  categoryGroups?: Array<{
    id: string;
    name: string;
    is_income: boolean;
    hidden: boolean;
    categories: Array<{ id: string; name: string; hidden: boolean }>;
  }>;
  payees?: Array<{ id: string; name: string; transfer_acct: string | null }>;
  payeesTruncated?: boolean;
  payeeTotal?: number;
  hint?: string;
}

/**
 * #484: accounts, category groups and payees in ONE withActualApi session, so one api lock cycle
 * and one consistent snapshot. The reads are raw and sequential: an `adapter.get*` call here would
 * nest a session inside this one and deadlock until ACTUAL_OP_TIMEOUT_MS, and Promise.all would buy
 * nothing because every call serialises on the one api singleton anyway.
 */
export async function getContext(options?: ContextOptions): Promise<ContextResult> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.context.get').catch(() => {});
    const includeAccounts = options?.includeAccounts ?? true;
    const includeCategories = options?.includeCategories ?? true;
    const includePayees = options?.includePayees ?? true;
    const includeClosed = options?.includeClosed ?? false;
    const payeeLimit = options?.payeeLimit ?? 500;
    const result: ContextResult = {};

    // Payees need the account listing even when accounts were not requested: upstream getPayees()
    // drops the transfer payees of DELETED accounts but not of CLOSED ones, so hiding closed
    // accounts means hiding their transfer payees here too.
    const closedIds = new Set<string>();
    if (includeAccounts || (includePayees && !includeClosed)) {
      const rawAccounts = await withConcurrency(() =>
        retry(() => rawGetAccounts() as Promise<Array<Record<string, unknown>>>, { retries: 2, backoffMs: 200 })
      );
      const all = Array.isArray(rawAccounts) ? rawAccounts : [];
      for (const a of all) if (a.closed) closedIds.add(String(a.id));
      if (includeAccounts) {
        result.accounts = all
          .filter((a) => includeClosed || !a.closed)
          .map((a) => ({
            id: String(a.id),
            name: String(a.name ?? ''),
            offbudget: Boolean(a.offbudget),
            closed: Boolean(a.closed),
          }));
      }
    }

    if (includeCategories) {
      // No options: upstream then returns hidden groups and categories too, flagged by `hidden`.
      const rawGroups = await withConcurrency(() =>
        retry(() => rawGetCategoryGroups() as Promise<Array<Record<string, unknown>>>, { retries: 2, backoffMs: 200 })
      );
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      result.categoryGroups = (Array.isArray(rawGroups) ? rawGroups : []).map((g: any) => ({
        id: String(g.id),
        name: String(g.name ?? ''),
        is_income: Boolean(g.is_income),
        hidden: Boolean(g.hidden),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        categories: (Array.isArray(g.categories) ? g.categories : []).map((c: any) => ({
          id: String(c.id),
          name: String(c.name ?? ''),
          hidden: Boolean(c.hidden),
        })),
      }));
    }

    if (includePayees) {
      const rawPayees = await withConcurrency(() =>
        retry(() => rawGetPayees() as Promise<Array<Record<string, unknown>>>, { retries: 2, backoffMs: 200 })
      );
      // Name order, case-insensitive, id as the tie-break, so the cut is deterministic. Transfer
      // payees count toward the cap. Recency is not an option: payees carry no last-used field.
      const list = (Array.isArray(rawPayees) ? rawPayees : [])
        .map((p) => ({
          id: String(p.id),
          name: String(p.name ?? ''),
          transfer_acct: p.transfer_acct != null ? String(p.transfer_acct) : null,
        }))
        .filter((p) => includeClosed || p.transfer_acct === null || !closedIds.has(p.transfer_acct))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      result.payees = list.slice(0, payeeLimit);
      result.payeesTruncated = list.length > payeeLimit;
      result.payeeTotal = list.length;
      if (result.payeesTruncated) {
        result.hint = `Showing ${result.payees.length} of ${list.length} payees. Use actual_entities_search or actual_get_id_by_name to find the rest.`;
      }
    }

    return result;
  });
}
/**
 * #388: turn an optional FILTER id that is actually a NAME into a refusal that names the id.
 *
 * Every Category B field routes through here, so the surface has ONE answer to the single most
 * likely caller mistake instead of the three it had (a helpful resolution in one tool, a bare
 * not-found in another, and a silent empty result set in the other nine).
 *
 * COSTS NOTHING ON THE HAPPY PATH. A well-formed id returns immediately, with no listing read,
 * so a correct call is byte-identical to before. Only a non-id value pays a listing, and only
 * because the alternative is answering it with an empty result the caller will read as "no
 * matches".
 *
 * It lives in the adapter rather than in the ten tool files for the reason #371 and #376 both
 * landed on: a check the tools share belongs where the reads keep `retry` and the observability
 * call site, and where the next caller of the same listing cannot skip it by accident.
 *
 * It THROWS rather than returning a result envelope, per #377's taxonomy: does-not-exist throws,
 * and `{ success: false }` is only for a genuine multi-outcome contract. A filter id that names
 * nothing is not a multi-outcome contract. That is also why the four tools that already had an
 * accommodation stop returning `{ transactions: [], count: 0, error }`: an empty result set with
 * an error tucked inside it is the shape this ticket exists to remove, not a milder version of it.
 *
 * `verifyExists` EXISTS SO THIS CHANGE REMOVES NOTHING, and the asymmetry is deliberate rather
 * than an oversight, so do not "tidy" it into one behaviour without deciding the same question
 * again. Five tools already read the listing unconditionally and already refuse a well-formed id
 * that names nothing; they pass `verifyExists: true` and keep exactly that, with a better message.
 * The rest never paid a listing read, and making them pay one on EVERY call to catch a mistyped
 * UUID would impose a cost on every correct call to fix a mistake nobody makes. The mistake that
 * actually happens, and that this ticket is about, is a NAME passed where an id belongs, which is
 * caught on both paths because a name is never a UUID.
 */
export async function resolveFilterId(
  kind: FilterIdKind,
  value: string,
  opts?: { verifyExists?: boolean; rows?: readonly NamedRow[] },
): Promise<string> {
  // The free path, and the one every correct call takes.
  if (!opts?.verifyExists && isEntityId(value)) return value;

  const { entity, listTool } = FILTER_ID_ENTITIES[kind];
  // `rows` lets a caller that ALREADY holds the listing avoid a second read of it. Without it,
  // `transactions_search_by_category` (which fetches accounts anyway, for off-budget filtering
  // and enrichment) would pay two listing calls on every filtered call, which is a cost this
  // change is supposed to avoid rather than introduce.
  const rows: readonly NamedRow[] = opts?.rows
    ?? (kind === 'account' ? await getAccounts()
      : kind === 'category' ? await getCategories()
      : kind === 'category_group' ? (await getCategoryGroups()) as readonly NamedRow[]
      : await getPayees());

  if (isEntityId(value)) {
    // Only reachable under verifyExists. A well-formed id that names nothing is a not-found,
    // not a name to resolve.
    if (rows.some((r) => r.id === value)) return value;
    throw new NotFoundRefusal(entity, value, listTool);
  }

  const hits = matchesByName(rows, value).filter((r) => typeof r.id === 'string');
  if (hits.length > 1) {
    // #801: Actual lets two rows share a name, so a name is not a key. Taking the first would
    // point the caller at one of them as if it were the only one. OutOfRangeRefusal, not a new
    // class: the candidates are text, not structure (same call as switchBudget and #752). The
    // listing rows carry no detail, so only the ids are named.
    throw ambiguousNameRefusal(entity.toLowerCase(), value.trim(), hits.map((r) => ({ id: String(r.id) })));
  }
  const hit = hits[0];
  if (hit) {
    const resolved = resolvedNameDetail(kind, String(hit.name), String(hit.id));
    throw new NotFoundRefusal(entity, value, listTool, undefined, resolved);
  }
  throw new NotFoundRefusal(entity, value, listTool);
}

export async function getCommonPayees(): Promise<any[]> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.payees.commonList').catch(() => {});
    return await withConcurrency(() => retry(() => rawGetCommonPayees() as Promise<any[]>, { retries: 2, backoffMs: 200 }));
  });
}
export async function createPayee(payee: components['schemas']['Payee'] | unknown): Promise<string> {
  observability.incrementToolCall('actual.payees.create').catch(() => {});
  return queueWriteOperation(async () => {
    const opStartedAt = Date.now();
    // #765: upstream api/payee-create passes only `{ name }` on, so `notes` was dropped while
    // the call reported an id. Strip it here and store it as the payee's note (a row of the
    // notes table keyed by the payee id) after the create, inside this same operation. The
    // adapter's own updateNote opens its own queued operation, so it must NOT be called from
    // here (a nested session deadlocks); the raw binding is used instead.
    const isObj = payee !== null && typeof payee === 'object';
    const { notes, ...rest } = (isObj ? payee : {}) as Record<string, unknown>;
    const toCreate = isObj ? rest : payee;
    const raw = await withConcurrency(() => retry(() => rawCreatePayee(toCreate) as Promise<string | { id?: string }>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError }));
    const id = normalizeToId(raw);
    if (typeof notes === 'string' && notes !== '') {
      await storePayeeNote(id, String(rest.name ?? ''), notes, opStartedAt);
    }
    return id;
  });
}

/**
 * #765: write a payee's note right after the create and read it back. The read sits INSIDE the
 * drain, before its closing api.sync(), so it polls (the #493 measurement; a later tool call
 * needs none). The poll ends before the op timeout does, like the split poll (#494). A failure
 * is a plain Error that says the payee EXISTS, so the caller does not create it again; the
 * payee is not deleted (a rollback is a third write that can fail too). Every message avoids the
 * TRANSIENT_ERROR_PATTERNS substrings ("timed out" included), or the pool drops the session's
 * connection; upstream causes stay in `cause`.
 */
async function storePayeeNote(id: string, name: string, notes: string, opStartedAt: number): Promise<void> {
  const failed = (what: string, err?: unknown) =>
    new Error(`Payee "${name}" was created (id ${id}) but its notes could not be stored (${what}), so it has no note. The payee exists: set the note with actual_notes_update, or delete the payee. Nothing else was changed.`, err === undefined ? undefined : { cause: err });
  const T = config.ACTUAL_OP_TIMEOUT_MS;
  const deadline = T > 0
    ? Math.min(Date.now() + SPLIT_VERIFY_TIMEOUT_MS, opStartedAt + Math.floor(T / 2))
    : Date.now() + SPLIT_VERIFY_TIMEOUT_MS;
  // A raw call that never answers must not hand the caller the generic op-timeout error, which
  // omits the created id: bound each one by the deadline and report the payee instead.
  const STALLED = Symbol('stalled');
  const bounded = async <R>(work: () => Promise<R>): Promise<R> => {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        work(),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(STALLED), Math.max(0, deadline - Date.now())); }),
      ]);
    } finally { clearTimeout(timer); }
  };
  try {
    await bounded(() => withConcurrency(() => retry(() => rawUpdateNote(id, notes) as Promise<void>, { retries: 0, backoffMs: 200, isRetryable: isRetryableError })));
  } catch (err) {
    throw failed(err === STALLED ? 'the note write did not answer in time' : 'the note write failed', err === STALLED ? undefined : err);
  }
  for (;;) {
    let current: { note?: string } | null | undefined;
    try {
      current = await bounded(() => withConcurrency(() => retry(() => rawGetNote(id) as Promise<{ id: string; note: string } | null>, { retries: 2, backoffMs: 200 })));
    } catch (err) {
      throw failed(err === STALLED ? 'the read-back did not answer in time' : 'the note could not be read back', err === STALLED ? undefined : err);
    }
    if (current?.note === notes) return;
    if (Date.now() >= deadline) throw failed('the note was not visible on read-back');
    await new Promise((resolve) => setTimeout(resolve, SPLIT_VERIFY_INTERVAL_MS));
  }
}
export async function getBudgetMonths(): Promise<string[]> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.budgets.getMonths').catch(() => {});
    return await withConcurrency(() => retry(() => rawGetBudgetMonths() as Promise<string[]>, { retries: 2, backoffMs: 200 }));
  });
}
export async function getBudgetMonth(month: string | undefined): Promise<components['schemas']['BudgetMonth']> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.budgets.getMonth').catch(() => {});
    return await withConcurrency(() => retry(() => rawGetBudgetMonth(month) as Promise<components['schemas']['BudgetMonth']>, { retries: 2, backoffMs: 200 }));
  });
}
export async function setBudgetAmount(month: string | undefined, categoryId: string | undefined, amount: number | undefined): Promise<components['schemas']['BudgetSetRequest'] | null | void> {
  observability.incrementToolCall('actual.budgets.setAmount').catch(() => {});
  // #378: a budget amount is written to the zero/reflect budget tables and cannot change any
  // of the four entity listings, so a month of category budgets pays ONE categories listing
  // for its guard rather than one per category.
  return queueWriteOperation(async () => {
    // Pre-flight: verify category exists — nil/unknown UUIDs silently no-op in Actual Budget
    const categories = await withConcurrency(() =>
      retry(() => readDrainListing('categories', () => rawGetCategories() as Promise<Array<{ id: string }>>), { retries: 2, backoffMs: 200 })
    );
    const exists = (categories as any[]).some((c: any) => c.id === categoryId);
    if (!exists) {
      // #377: MUST be a typed refusal. `budgets_set_amount` is one of the two tools whose
      // published contract is the SHAPE (#89: an unknown category returns
      // { success: false, error }, it does not throw), and the tool decides that by type
      // now. Leaving this as a bare Error silently undid #89, and the unit test did not
      // catch it because it stubbed the adapter and threw the refusal itself, reproducing
      // the fixture on both sides. There is a real-adapter case for it now.
      throw new NotFoundRefusal('Category', String(categoryId), 'actual_categories_get');
    }

    // #361: the MONTH is unvalidated, in format AND range. `api/budget-set-amount` is the
    // one budget handler that does not call upstream's `validateMonth`, unlike
    // budget-set-carryover, budget-hold-for-next-month and budget-reset-hold, and the
    // tool's schema is a bare `z.string().min(1)`, so even 'banana' reaches this point.
    // Upstream then runs `dbMonth(month)` and INSERTs a row keyed `<month>-<category>`.
    //
    // A membership test against the budget's own months covers both halves at once:
    // upstream's `validateMonth` and `api/budget-months` share the same
    // `get-budget-bounds()` plus `range()` computation, so this reproduces its range check
    // exactly, and a malformed string cannot be a member either.
    const months = await withConcurrency(() =>
      retry(() => rawGetBudgetMonths() as Promise<string[]>, { retries: 2, backoffMs: 200 })
    );
    assertMonthInRange(months, month);

    // #759: on an envelope budget upstream builds no budget cell for an income category, so the
    // row this write would INSERT is one nothing reads. A tracking budget does read it, so the
    // refusal depends on the budget type, seen from the month (only paid for an income category).
    const target = (categories as any[]).find((c: any) => c.id === categoryId);
    if (target?.is_income) {
      const budgetMonth = await withConcurrency(() =>
        retry(() => rawGetBudgetMonth(month) as Promise<unknown>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError })
      );
      if (!isTrackingBudgetMonth(budgetMonth)) throw incomeSetAmountRefusal(target);
    }

    const result = await withConcurrency(() => retry(() => rawSetBudgetAmount(month, categoryId, amount) as Promise<components['schemas']['BudgetSetRequest'] | null | void>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError }));
    return result;
  }, { preservesListings: ['accounts', 'categories', 'categoryGroups', 'payees'] });
}

export interface TransferBudgetResult {
  transferred: number;
  fromCategory: { id: string; previousAmount: number; newAmount: number };
  toCategory: { id: string; previousAmount: number; newAmount: number };
}

/**
 * Budget transfer between two categories within a single month.
 *
 * Reads the current budget amounts, validates source-side sufficient funds,
 * and writes both adjustments inside ONE `queueWriteOperation` cycle. This
 * is the structural fix for issue #141: the previous tool body did three
 * separate lock cycles (read + write + write) which could hang for the
 * full Playwright timeout when the upstream server's mutator queue stalled
 * between cycles. The month read and the funds check run before either write.
 *
 * NOT atomic and no rollback (#518). The two writes are separate raw calls,
 * each awaited on its own: outside a batch bracket upstream applies each
 * write (`_sendMessages` then `applyMessages`) before the call returns and
 * rethrows an apply failure to us (read from the shipped upstream source, not
 * verified here by a read-back), so an apply failure is returned rather than
 * detached. If the second write fails or is not attempted, the first stays
 * applied and the thrown error says so (see below).
 *
 * COOPERATIVE DEADLINE between the two writes, for the same reason as
 * `setBudgetBatch`: `withOpTimeout` cannot cancel this callback, so without the
 * check an abandoned callback would still make the second write after the
 * caller was told the operation timed out.
 *
 * WHY NO `batchBudgetUpdates` BRACKET (#539). Upstream `api/batch-budget-start`
 * runs `batchMessages` un-awaited and `api/batch-budget-end` returns before the
 * queued messages are applied, so an apply failure under the bracket is a
 * rejection on a promise nobody holds: it reaches the `unhandledRejection`
 * handler and exits the server, after the tool already reported success. The
 * bracket did apply both writes in one sqlite transaction, so dropping it trades
 * that all-or-nothing apply for a partial transfer that is REPORTED; upstream
 * has no awaited bracket that keeps both. Do not reintroduce it (a unit test
 * guards this). The upstream trace is the `actual_budgets_transfer` and
 * `actual_budget_updates_batch` rows of `docs/audit/write-effect-audit.md`.
 */
export async function transferBudgetAmount(
  month: string,
  fromCategoryId: string,
  toCategoryId: string,
  amount: number,
): Promise<TransferBudgetResult> {
  observability.incrementToolCall('actual.budgets.transfer').catch(() => {});
  return queueWriteOperation(async () => {
    // Inside processWriteQueue we already hold the api mutex in apiLock.ts and the api is
    // initialised. Call raw functions only: adapter wrappers would re-enter
    // queueWriteOperation / withActualApi and defeat the single-cycle goal.
    // The deadline clock starts here, before the read, because withOpTimeout times the whole
    // callback: starting it at the first write would let a slow read hide (#539 review round 2).
    const startedAt = Date.now();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const budgetMonth: any = await rawGetBudgetMonth(month);
    if (!budgetMonth?.categoryGroups) {
      throw new Error(`Budget not found for month ${month}`);
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cats = budgetMonth.categoryGroups.flatMap((g: any) => g.categories || []);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const from = cats.find((c: any) => c.id === fromCategoryId);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const to = cats.find((c: any) => c.id === toCategoryId);
    if (!from) throw new Error(`Source category ${fromCategoryId} not found in budget`);
    if (!to) throw new Error(`Target category ${toCategoryId} not found in budget`);
    // #759: a transfer moves budgeted money between expense categories. An income category has
    // no budgeted amount on an envelope budget (it reads as 0, and the target write would create
    // a row nothing reads while "to budget" rises), and no to-budget pool exists on a tracking one.
    if (from.is_income) throw incomeTransferRefusal(from);
    if (to.is_income) throw incomeTransferRefusal(to);
    const prevFrom = from.budgeted || 0;
    const prevTo = to.budgeted || 0;
    // The target is written AFTER the source is lowered, and upstream cannot store above
    // MAX_BUDGET_AMOUNT_CENTS, so refuse here, before the first write, not as a partial transfer.
    if (prevTo + amount > MAX_BUDGET_AMOUNT_CENTS) {
      throw new OutOfRangeRefusal(
        `Transfer of ${amount} would set category "${toCategoryId}" above Actual's limit of ${MAX_BUDGET_AMOUNT_CENTS}. Nothing was written.`,
        String(toCategoryId),
      );
    }
    if (prevFrom < amount) {
      throw new Error(`Insufficient budget in source category. Available: ${prevFrom}, Requested: ${amount}`);
    }

    // No retry on either write: a replayed amount write after a partial apply is not safe to
    // reason about, and the client re-reads instead.
    await withConcurrency(() => rawSetBudgetAmount(month, fromCategoryId, prevFrom - amount) as Promise<void>);
    const sourceDone = `Partial transfer: the source category ${fromCategoryId} was set from ${prevFrom} to ${prevFrom - amount}`;
    const readBack = 'Read back with actual_budgets_get_month before retrying.';
    const deadlineMs = config.ACTUAL_OP_TIMEOUT_MS > 0 ? config.ACTUAL_OP_TIMEOUT_MS * BUDGET_BATCH_DEADLINE_FRACTION : 0;
    if (deadlineMs > 0 && Date.now() - startedAt > deadlineMs) {
      throw new Error(
        `${sourceDone}, but the target category ${toCategoryId} was not attempted (${BUDGET_BATCH_DEADLINE_ERROR}), ` +
          `so it is unchanged at ${prevTo}. ${readBack}`,
      );
    }
    try {
      await withConcurrency(() => rawSetBudgetAmount(month, toCategoryId, prevTo + amount) as Promise<void>);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      // A transient error (infrastructure or a rate limit) says nothing about whether the write
      // landed, so only a deterministic (domain) rejection may claim the target is unchanged.
      // #544: this is isRetryableError, not _shouldDropPoolOnError: a rate limit keeps the pool
      // but its outcome is just as unknown. The pool-drop decision itself is untouched.
      const target = isRetryableError(error)
        ? `its outcome is unknown (it was ${prevTo})`
        : `it is unchanged at ${prevTo}`;
      // The original text stays INSIDE the message: isRetryableError classifies by message only
      // and never reads `cause`, and the write queue's self-heal (_shouldDropPoolOnError) depends
      // on that classification. Same reason as abortBatchOnInfrastructureError.
      throw new Error(
        `${sourceDone}, but setting the target category ${toCategoryId} failed, so ${target}: ${msg}. ${readBack}`,
        { cause: error },
      );
    }

    return {
      transferred: amount,
      fromCategory: { id: fromCategoryId, previousAmount: prevFrom, newAmount: prevFrom - amount },
      toCategory: { id: toCategoryId, previousAmount: prevTo, newAmount: prevTo + amount },
    };
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}

export async function createAccount(account: components['schemas']['Account'] | unknown, initialBalance?: number): Promise<string> {
  observability.incrementToolCall('actual.accounts.create').catch(() => {});
  return queueWriteOperation(async () => {
    const raw = await withConcurrency(() => retry(() => rawCreateAccount(account, initialBalance) as Promise<string | { id?: string }>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError }));
    const id = normalizeToId(raw);
    // NO NEED for syncToServer() - shutdown() will handle persistence
    return id;
  });
}
export async function updateAccount(id: string, fields: Partial<components['schemas']['Account']> | unknown): Promise<void | null> {
  observability.incrementToolCall('actual.accounts.update').catch(() => {});
  return queueWriteOperation(async () => {
    // #378: this guard's pre-read is safe against a SIBLING operation in the same drain only
    // because the batch dispatches sequentially. It reads a listing memoised for this drain,
    // which the previous operation invalidated unless it declared it could not change it.
    // #360: `db.update` does not run a SQL UPDATE. It sends CRDT messages, and the apply
    // path INSERTs when the row was absent, so an unknown id CREATES a partial row rather
    // than matching nothing. Refuse first, the way updateTag and updateRule already do.
    // A CLOSED account is still updatable: getAccounts filters `tombstone = 0`, not
    // `closed = 0`, so this refuses only ids that genuinely do not exist.
    const accounts = await withConcurrency(() =>
      retry(() => readDrainListing('accounts', () => rawGetAccounts() as Promise<Array<{ id?: string }>>), { retries: 2, backoffMs: 200 })
    );
    if (!(Array.isArray(accounts) && accounts.some((a) => a?.id === id))) {
      throw new NotFoundRefusal('Account', id, 'actual_accounts_list');
    }
    // #816: an unknown group id would be written as a dangling reference. The groups are another
    // listing from the accounts, so read them here, in the same cycle; null ungroups and needs no read.
    const groupId = (fields as { account_group_id?: unknown } | null | undefined)?.account_group_id;
    if (typeof groupId === 'string') {
      const groups = await withConcurrency(() => retry(() => rawGetAccountGroups() as Promise<Array<{ id?: string }>>, { retries: 2, backoffMs: 200 }));
      if (!(Array.isArray(groups) && groups.some((g) => g?.id === groupId))) {
        throw new NotFoundRefusal('Account group', groupId, 'actual_account_groups_list');
      }
    }
    await withConcurrency(() => retry(() => rawUpdateAccount(id, fields) as Promise<void | null>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError }));
    return null;
  });
}
export async function getAccountBalance(id: string, cutoff?: string): Promise<number> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.accounts.get.balance').catch(() => {});
    return await withConcurrency(() => retry(() => rawGetAccountBalance(id, cutoff) as Promise<number>, { retries: 2, backoffMs: 200 }));
  });
}

/**
 * Fetch all accounts with their current balances in a single API session.
 * Using a single withActualApi session avoids N separate init/shutdown cycles
 * that would occur if you called getAccountBalance() once per account.
 */
export async function getAccountsWithBalances(): Promise<(components['schemas']['Account'] & { balance_current: number | null })[]> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.accounts.list').catch(() => {});
    const accounts = await withConcurrency(() => retry(() => rawGetAccounts() as Promise<components['schemas']['Account'][]>, { retries: 2, backoffMs: 200 }));
    const result: (components['schemas']['Account'] & { balance_current: number | null })[] = [];
    for (const account of accounts) {
      try {
        const balance = await rawGetAccountBalance(account.id as string);
        result.push({ ...account, balance_current: balance as number });
      } catch {
        result.push({ ...account, balance_current: null });
      }
    }
    return result;
  });
}
/**
 * #768: upstream deletes the account's rows and, for each transfer row, unlinks the counterpart in
 * the other account (payee and transfer_id set to null). The caller is told how many, counted in
 * the same write cycle just before the delete. `splits: 'all'` because a split child can carry a
 * transfer.
 */
export async function deleteAccount(id: string): Promise<{ detachedTransfers: number }> {
  observability.incrementToolCall('actual.accounts.delete').catch(() => {});
  return queueWriteOperation(async () => {
    const { q } = (await import('@actual-app/api')) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    const res = (await withConcurrency(() =>
      retry(() => rawRunQuery(q('transactions').options({ splits: 'all' }).filter({ account: id, transfer_id: { $ne: null } }).select(['id'])) as Promise<{ data?: unknown }>, { retries: 2, backoffMs: 200 })
    ));
    const detachedTransfers = Array.isArray(res?.data) ? res.data.length : 0;
    // Non-idempotent: do not retry (#165).
    try {
      await withConcurrency(() => retry(() => rawDeleteAccount(id) as Promise<void>, { retries: 0, backoffMs: 200 }));
    } catch (err: unknown) {
      // #771: upstream throws the bare `Account with ID <id> not found.` for an id that never
      // existed. No pre-check: the listing hides a tombstoned (closed-then-removed) account that
      // upstream still deletes, so only a FAILED delete is followed by one fresh read. The read
      // decides, never the message text; if the id is present or the read fails, the original
      // error is rethrown unchanged.
      // Accepted: a delete that fails for another reason (timeout, sync error) on an id that is
      // already tombstoned is also absent from the listing and reads as not found. A listing
      // pre-check would instead refuse the close-then-delete teardown, which is worse (#771 review).
      let rows: Array<{ id?: string }> | null = null;
      try {
        rows = (await withConcurrency(() => retry(() => rawGetAccounts() as Promise<Array<{ id?: string }>>, { retries: 2, backoffMs: 200 }))) as Array<{ id?: string }>;
      } catch {
        rows = null;
      }
      if (Array.isArray(rows) && !rows.some((a) => a?.id === id)) throw new NotFoundRefusal('Account', id, 'actual_accounts_list');
      throw err;
    }
    return { detachedTransfers };
  });
}
/**
 * #743: replace `payee_name` in an update payload with the id of the payee it names, creating the
 * payee when none matches. Runs inside the caller's queueWriteOperation (never nested) and must be
 * the LAST step before `rawUpdateTransaction`, so a refusal never leaves a created payee behind.
 * If the update itself then fails, a newly created payee remains (an orphan Actual can offer to
 * remove); accepted. `listing` lets a batch read the payees once and see its own creations.
 */
async function resolvePayeeNameInPayload<P>(payload: P, listing?: PayeeListingRow[]): Promise<P> {
  const f = payload as { payee_name?: unknown } | null;
  if (!f || typeof f !== 'object' || typeof f.payee_name !== 'string') return payload;
  const rows = listing ?? await withConcurrency(() =>
    retry(() => readDrainListing('payees', () => rawGetPayees() as Promise<PayeeListingRow[]>), { retries: 2, backoffMs: 200 })
  );
  const hit = resolvePayeeName(f.payee_name, rows);
  let id: string;
  if ('id' in hit) {
    id = hit.id;
  } else {
    // Non-idempotent: do not retry (#165).
    const raw = await withConcurrency(() => retry(() => rawCreatePayee({ name: hit.create }) as Promise<string | { id?: string }>, { retries: 0, backoffMs: 200, isRetryable: isRetryableError }));
    id = normalizeToId(raw);
    invalidateDrainListing('payees');
    if (listing) listing.push({ id, name: hit.create });
  }
  const { payee_name: _dropped, ...rest } = f as Record<string, unknown>;
  return { ...rest, payee: id } as P;
}
/**
 * #748: upstream recomputes a split instead of refusing, so a write that leaves the children
 * not summing to the parent lands and marks the parent with a SplitTransactionError. These
 * helpers decide, from one family read (the parent plus its children), whether a write keeps
 * the total valid. Sums are compared, not "any amount change refused", so a parent already in
 * error can be repaired. Shared by updateTransaction, updateTransactionBatch and deleteTransaction
 * so the paths cannot drift. Always called inside the caller's queueWriteOperation (no nesting).
 */
type SplitFamily = { parentAmount: number | undefined; children: Array<{ id: string; amount: number }> };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readSplitFamily(q: any, parentId: string, written?: ReadonlyMap<string, number>): Promise<SplitFamily> {
  const data = await withConcurrency(() =>
    retry(async () => {
      const res = (await rawRunQuery(
        q('transactions').options({ splits: 'all' })
          .filter({ $or: [{ id: parentId }, { parent_id: parentId }] })
          .select(['id', 'amount', 'parent_id'])
      )) as { data?: Array<{ id: string; amount?: number; parent_id?: string | null }> };
      return Array.isArray(res?.data) ? res.data : [];
    }, { retries: 2, backoffMs: 200 })
  );
  // `written`: amounts this batch already sent, which a read may not show yet (raw writes land late).
  const amountOf = (r: { id: string; amount?: number }) => written?.get(r.id) ?? r.amount;
  return {
    parentAmount: amountOf({ id: parentId, amount: data.find((r) => r.id === parentId)?.amount }),
    children: data.filter((r) => r.id !== parentId && r.parent_id === parentId).map((r) => ({ id: r.id, amount: amountOf(r) ?? 0 })),
  };
}
type SplitMemberRow = { is_parent?: boolean; is_child?: boolean; amount?: number; parent_id?: string | null };
/** Refusal message when setting `fields.amount` on this row would unbalance its split, else null. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function splitAmountRefusal(q: any, id: string, row: SplitMemberRow, fields: unknown, written?: ReadonlyMap<string, number>): Promise<string | null> {
  const newAmount = (fields as { amount?: unknown } | null)?.amount;
  if (typeof newAmount !== 'number' || newAmount === row.amount) return null;
  if (row.is_parent === true) {
    const { children } = await readSplitFamily(q, id, written);
    const childSum = children.reduce((a, c) => a + c.amount, 0);
    if (childSum === newAmount) return null;
    return `Transaction "${id}" is a split parent: its children sum to ${childSum}, so its amount cannot become ${newAmount} on its own. ${written ? `Use actual_transactions_update with subtransactions that sum to ${newAmount} for this split.` : `Send subtransactions that sum to ${newAmount} in the same update.`}`;
  }
  if (row.is_child === true && typeof row.parent_id === 'string') {
    const { parentAmount, children } = await readSplitFamily(q, row.parent_id, written);
    if (parentAmount === undefined) return null;
    const newSum = children.filter((c) => c.id !== id).reduce((a, c) => a + c.amount, 0) + newAmount;
    if (newSum === parentAmount) return null;
    return `Transaction "${id}" is a split child of "${row.parent_id}": changing its amount to ${newAmount} would make the children sum to ${newSum}, not the parent's ${parentAmount}. Edit the parent with subtransactions that sum to its amount.`;
  }
  return null;
}
/**
 * #874: an update that gives a row the transfer payee of ANOTHER account makes upstream's onUpdate
 * call addTransfer, which inserts a NEW counterpart row there without looking for one that already
 * exists. When that account already holds the other side (typically a bank import), the result is a
 * duplicate reported as success. Refuse it when a matching unlinked row exists, with an opt-in
 * (createCounterpart) that keeps the old behaviour.
 *
 * Matching rule: upstream actualbudget/actual PR #9550 (useLinkExistingTransfer): the other account,
 * transfer_id null, the opposite amount, date within 7 days either side (inclusive). The date window
 * MUST be two separate $and terms: a single `date: { $gte, $lte }` object silently drops $lte in
 * @actual-app/api 26.12.0 (measured 2026-12-04; it returned a row 15 days out). Linked rows,
 * including a mirror an earlier batch item just created, carry a transfer_id and never match.
 *
 * Not covered: a rule that sets a transfer payee after the write, a split child given a transfer
 * payee through subtransactions, payee_name (transfer payees have empty names). A split parent, an
 * amount of 0 and the row's own account's transfer payee are skipped. An update that keeps the row's
 * current transfer payee is skipped too: an unlinked row cannot already hold one through this server
 * (setting it links a counterpart), so a later edit such as a notes change has nothing to guard.
 * In a batch the candidate scan reads the database only: an EARLIER item that moves a row of the
 * other account into or out of the match (amount, date, account) may not be visible yet, since raw
 * writes land late. Kept deliberately (PR #875 review): it needs one batch that both reshapes the
 * other account's row and links to it, and the worst outcome is the pre-#874 duplicate or a refusal
 * that create_counterpart overrides. An overlay like readSplitFamily's would also need transfer_id.
 */
const COUNTERPART_WINDOW_DAYS = 7;
const COUNTERPART_LISTED = 5;
type CounterpartRow = { account?: string | null; date?: string | null; amount?: number | null; payee?: string | null; is_parent?: boolean };
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
function isoDayMs(day: string): number | null {
  const m = ISO_DAY.exec(day);
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}
const DAY_MS = 86_400_000;
const msToIsoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function assertNoExistingTransferCounterpart(q: any, id: string, effective: CounterpartRow, newPayee: PayeeListingRow | undefined): Promise<void> {
  const target = newPayee?.transfer_acct;
  if (!newPayee || typeof target !== 'string' || target.length === 0) return;
  if (newPayee.id === effective.payee) return;
  if (target === effective.account) return;
  if (effective.is_parent === true) return;
  const amount = effective.amount;
  if (typeof amount !== 'number' || amount === 0) return;
  const date = typeof effective.date === 'string' ? effective.date : '';
  const dayMs = isoDayMs(date);
  if (dayMs === null) return;
  const lo = msToIsoDay(dayMs - COUNTERPART_WINDOW_DAYS * DAY_MS);
  const hi = msToIsoDay(dayMs + COUNTERPART_WINDOW_DAYS * DAY_MS);
  const res = await withConcurrency(() =>
    retry(() => rawRunQuery(
      q('transactions')
        .filter({ account: target, transfer_id: null, amount: -amount, $and: [{ date: { $gte: lo } }, { date: { $lte: hi } }] })
        .select(['id', 'date'])
    ) as Promise<{ data?: Array<{ id: string; date: string }> }>, { retries: 2, backoffMs: 200 })
  );
  const candidates = (Array.isArray(res?.data) ? res.data : [])
    .filter((r) => r && r.id !== id && typeof r.date === 'string')
    .map((r) => ({ ...r, distance: Math.abs((isoDayMs(r.date) ?? dayMs) - dayMs) }))
    .sort((x, y) => x.distance - y.distance || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  if (candidates.length === 0) return;
  const listed = candidates.slice(0, COUNTERPART_LISTED).map((c) => `${c.id} on ${c.date}`).join(', ');
  const more = candidates.length > COUNTERPART_LISTED ? ` and ${candidates.length - COUNTERPART_LISTED} more` : '';
  throw new ConflictRefusal(
    `Account "${target}" already has ${candidates.length} unlinked transaction(s) of ${-amount} within ${COUNTERPART_WINDOW_DAYS} days of ${date}: ${listed}${more}. ` +
    'Setting this transfer payee would add a new row there and duplicate it. Nothing was changed. ' +
    'To add the new row anyway, pass create_counterpart: true.'
  );
}
/** The value `fields` sets for a key, else the fallback (a key present with null counts as set). */
function fieldOr<T>(fields: unknown, key: string, fallback: T): T {
  return fields && typeof fields === 'object' && key in fields ? (fields as Record<string, T>)[key] : fallback;
}
export async function updateTransaction(
  id: string,
  fields: Partial<components['schemas']['Transaction']> | unknown,
  opts: { createCounterpart?: boolean } = {}
): Promise<{ split?: { parent: string; children: string[] } }> {
  observability.incrementToolCall('actual.transactions.update').catch(() => {});
  // Use write queue to batch concurrent updates in a single budget session
  return queueWriteOperation(async () => {
    // #494: the drain's op timeout starts when this callback starts, so the split poll's cap
    // below is measured from here, not from the end of the write (same origin as #538's startedAt).
    const opStartedAt = Date.now();
    // Pre-flight existence check (#212): the raw API silently no-ops on a missing id,
    // so an update that changed nothing would otherwise be reported as success. A
    // targeted ActualQL query by id keeps this cheap (indexed lookup). #305 extends
    // the select to is_parent + amount so the split guards below can run off the
    // same read (single source; no second out-of-queue read); #489 adds is_child.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { q } = (await import('@actual-app/api')) as any;
    const rows = await withConcurrency(() =>
      retry(async () => {
        // #305: `.options({ splits: 'all' })` is REQUIRED. The default transactions
        // query excludes split PARENT rows, so a plain filter(id) returns 0 rows for
        // a split parent and this pre-flight would wrongly report it "not found"
        // (which is exactly what broke editing a split). `splits: 'all'` returns
        // regular transactions, split parents, and split children as flat rows, so
        // the existence + is_parent + amount read is correct for every kind.
        const res = (await rawRunQuery(
          q('transactions').options({ splits: 'all' }).filter({ id }).select(['id', 'is_parent', 'is_child', 'amount', 'category', 'parent_id', 'account', 'date', 'payee'])
        )) as { data?: Array<{ id: string; is_parent?: boolean; is_child?: boolean; amount?: number; category?: string | null; parent_id?: string | null; account?: string | null; date?: string | null; payee?: string | null }> };
        return Array.isArray(res?.data) ? res.data : [];
      }, { retries: 2, backoffMs: 200 })
    );
    if (rows.length === 0) {
      // #489: a typed refusal (nothing was written), wording kept byte-identical to what callers saw.
      throw new NotFoundRefusal('Transaction', id, 'actual_transactions_get', undefined,
        `Transaction "${id}" not found. Use actual_transactions_get to list transactions.`);
    }
    // #743: refuse bad payee input before any other work (pure, read-free).
    assertPayeeFields(fields);
    // #744: an unknown account is refused here, BEFORE resolvePayeeNameInPayload can create a payee.
    // `account: null` or absent reads nothing.
    const targetAccount = (fields as { account?: unknown } | null)?.account;
    if (typeof targetAccount === 'string') await assertAccountExists(targetAccount, UPDATE_UNKNOWN_ACCOUNT_DETAIL);
    // #747: an unknown payee or category id is refused here, before the split guards and any payee_name creation.
    const newPayee = await assertTransactionReferencesExist(fields as any, UPDATE_UNKNOWN_REFERENCE_DETAIL);

    // Split guards, BEFORE the raw write:
    //   (a) a CHILD cannot itself be split: upstream nests one level only.
    //   (b) child amounts must sum to the effective parent amount. The API does not
    //       enforce this; the ground truth is the caller's new `amount` if supplied,
    //       else the stored amount read above.
    // #489 lifted #305's third rule, which refused a PLAIN target: "converting a plain
    // transaction into a split via updateTransaction is broken in 26.7.0 (it strands orphan
    // children)". That is no longer true. Upstream #8207 (`shared/transactions.ts`) converts in
    // place through makeChild, and a live probe at 26.9.0 confirmed it persists across a fresh
    // download with the SAME id and `imported_id`, and keeps a transfer balanced by replacing the
    // single counterpart with one per child. Reusing that path is why #489 is not a create plus
    // delete: raw `addTransactions` does not run transfers while `deleteTransaction` does, so the
    // orchestration deleted a transfer's counterpart, and it re-ran rules on the new parent.
    const subs = (fields as { subtransactions?: ReadonlyArray<{ amount: number; category?: string | null }> })?.subtransactions;
    const row = rows[0];
    const converting = Boolean(subs) && row.is_parent !== true;
    if (subs) {
      if (row.is_child === true) {
        throw new OutOfRangeRefusal(
          `Transaction "${id}" is a split child and cannot itself be split. Edit its parent's subtransactions with actual_transactions_update instead.`,
          id
        );
      }
      const providedAmount = (fields as { amount?: number | null }).amount;
      const parentAmount = providedAmount != null ? providedAmount : row.amount;
      const sum = subtransactionsSum(subs);
      if (sum !== parentAmount) {
        throw new OutOfRangeRefusal(
          `Subtransactions must sum to the parent amount. Expected ${parentAmount}, got ${sum}.`,
          String(sum)
        );
      }
    }

    // #748: an amount change on a split member that leaves the children not summing to the parent is
    // refused (upstream would record a SplitTransactionError). After the account, payee and category
    // checks, BEFORE resolvePayeeNameInPayload can create a payee. With `subs` the sum check above rules.
    if (!subs) {
      const splitRefusal = await splitAmountRefusal(q, id, row, fields);
      if (splitRefusal) throw new OutOfRangeRefusal(splitRefusal, id);
    }

    // #874: a transfer payee whose account already holds the other side is refused, before any payee creation.
    if (opts.createCounterpart !== true) {
      await assertNoExistingTransferCounterpart(q, id, {
        account: fieldOr(fields, 'account', row.account),
        date: fieldOr(fields, 'date', row.date),
        amount: fieldOr(fields, 'amount', row.amount),
        payee: row.payee,
        is_parent: row.is_parent,
      }, newPayee);
    }

    // #489: a converted parent keeps its old category upstream (the update path nulls a parent's
    // category only when `account` is in the diff), while the Actual UI shows a split parent with
    // none. Clear it in the SAME write, and hand its category to every child that names none, so
    // the children still inherit it exactly as upstream's makeChild would have done.
    let payload = fields;
    if (converting) {
      const f = fields as { category?: string | null; subtransactions: ReadonlyArray<{ category?: string | null }> };
      const inherited = 'category' in f ? f.category : (row.category ?? null);
      payload = {
        ...f,
        category: null,
        subtransactions: f.subtransactions.map((c) => ('category' in c ? c : { ...c, category: inherited })),
      };
    }
    // #743: resolve payee_name LAST (creating a payee), after every refusal above.
    payload = await resolvePayeeNameInPayload(payload);
    await withConcurrency(() => retry(() => rawUpdateTransaction(id, payload) as Promise<void>, { retries: 0, backoffMs: 200, isRetryable: isRetryableError }));
    if (!converting) return {};

    // #489: verify AFTER the write. Upstream resolves before the conversion lands (see
    // SPLIT_VERIFY_TIMEOUT_MS), so success is only claimed once the parent reads as a split
    // with every requested child. Polling here, inside the drain, also guarantees the change is
    // local before the drain's api.sync(). A retry after a timeout is safe: the row is then a
    // split, so a second call EDITS its children rather than creating anything new.
    // #494: the poll must end before the op timeout does, or the caller sees "timed out" (which
    // invites a retry) while this callback keeps reading in the background. Cap it at HALF the op
    // timeout, counted from op start; 0 disables the op timeout, so the poll keeps its own bound.
    // Do not cap at opStartedAt + boundMs: that term would also shorten the poll at the default.
    const expected = subs!.length;
    const T = config.ACTUAL_OP_TIMEOUT_MS;
    const deadline = T > 0
      ? Math.min(Date.now() + SPLIT_VERIFY_TIMEOUT_MS, opStartedAt + Math.floor(T / 2))
      : Date.now() + SPLIT_VERIFY_TIMEOUT_MS;
    const boundMs = T > 0 ? Math.min(SPLIT_VERIFY_TIMEOUT_MS, Math.floor(T / 2)) : SPLIT_VERIFY_TIMEOUT_MS;
    for (;;) {
      const res = (await rawRunQuery(
        q('transactions').options({ splits: 'all' })
          .filter({ $or: [{ id }, { parent_id: id }] })
          .select(['id', 'is_parent', 'parent_id'])
      )) as { data?: Array<{ id: string; is_parent?: boolean; parent_id?: string | null }> };
      const data = Array.isArray(res?.data) ? res.data : [];
      const parent = data.find((r) => r.id === id);
      const children = data.filter((r) => r.parent_id === id).map((r) => r.id);
      if (parent?.is_parent === true && children.length === expected) {
        return { split: { parent: id, children } };
      }
      if (Date.now() >= deadline) {
        throw new Error(
          `Transaction "${id}" was sent to be split into ${expected} parts, but the split was not visible after ${boundMs}ms (found ${children.length} children), so the outcome is unknown. ` +
          'Read it back with actual_transactions_get before retrying: if it is already a split, a retry edits its children rather than duplicating them.'
        );
      }
      await new Promise((resolve) => setTimeout(resolve, SPLIT_VERIFY_INTERVAL_MS));
    }
  });
}
/**
 * Update many transactions in ONE write cycle, with a verdict per item. NOT atomic.
 *
 * COOPERATIVE DEADLINE (#538): same 0.75 fraction of ACTUAL_OP_TIMEOUT_MS as `createRulesBatch`
 * and `setBudgetBatch`, because `withOpTimeout` cannot cancel this callback: without it a slow
 * batch kept writing after its caller was told the operation timed out. The clock starts before
 * the existence query, so a slow read counts. Items not reached go to `failed` with
 * BUDGET_BATCH_DEADLINE_ERROR and were never sent upstream. A missing id keeps its not-found
 * error even past the deadline: it was never going to be written, and "not attempted" would
 * tell the client a retry could succeed. A raw update already in flight when the deadline
 * passes can still overrun; the check runs between items.
 */
export async function updateTransactionBatch(
  updates: Array<{ id: string; fields: Partial<components['schemas']['Transaction']> | unknown; createCounterpart?: boolean }>
): Promise<{ succeeded: { id: string }[]; failed: { id: string; error: string }[] }> {
  observability.incrementToolCall('actual.transactions.updateBatch').catch(() => {});
  // All updates share one queueWriteOperation → one init/sync/shutdown cycle (issue #79).
  // Sequential loop (not Promise.all) is intentional: concurrent rawUpdateTransaction calls
  // within one session can interleave withMutation CRDT messages unpredictably.
  return queueWriteOperation(async () => {
    const startedAt = Date.now();
    // Nothing to do for an empty batch. The tool enforces min 1, but the adapter is a
    // public export, so guard here and avoid an empty-$oneof existence query.
    if (updates.length === 0) return { succeeded: [], failed: [] };
    // Pre-flight existence check (#212): ONE query for all ids (not one per item),
    // since the raw API silently no-ops on a missing id and would otherwise report
    // a no-op as success. Missing ids are routed to failed[] without an update call.
    const ids = updates.map((u) => u.id);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { q } = (await import('@actual-app/api')) as any;
    const existing = await withConcurrency(() =>
      retry(async () => {
        // `.options({ splits: 'all' })` for the same reason as the single-update and
        // delete pre-flights (#305): the default query omits split PARENT rows, so a
        // batch touching a split parent would route a perfectly valid id to failed[]
        // as "not found". Splits themselves stay unsupported in batch (FieldsSchema
        // strips `subtransactions`); this only ensures a split parent's OTHER fields
        // are updatable here.
        const res = (await rawRunQuery(q('transactions').options({ splits: 'all' }).filter({ id: { $oneof: ids } }).select(['id', 'is_parent', 'is_child', 'amount', 'parent_id', 'account', 'date', 'payee']))) as { data?: Array<{ id: string } & SplitMemberRow & CounterpartRow> };
        return new Map((Array.isArray(res?.data) ? res.data : []).map((r) => [r.id, r] as const));
      }, { retries: 2, backoffMs: 200 })
    );

    const succeeded: { id: string }[] = [];
    const failed: { id: string; error: string }[] = [];
    const deadlineMs = config.ACTUAL_OP_TIMEOUT_MS > 0 ? config.ACTUAL_OP_TIMEOUT_MS * BUDGET_BATCH_DEADLINE_FRACTION : 0;
    // #743: payees read lazily, once per batch; creations are pushed so a repeated new name reuses them.
    let payeeListing: PayeeListingRow[] | undefined;
    // #748: amounts already sent in this batch, so a repeated id is judged against its current value.
    const writtenAmounts = new Map<string, number>();
    // #874: account, date and payee already written for an id, so a repeated id is checked on its current values.
    const writtenRows = new Map<string, CounterpartRow>();
    for (const [position, { id, fields, createCounterpart }] of updates.entries()) {
      if (!existing.has(id)) {
        failed.push({ id, error: `Transaction "${id}" not found. Use actual_transactions_get to list transactions.` });
        continue;
      }
      if (deadlineMs > 0 && Date.now() - startedAt > deadlineMs) {
        failed.push({ id, error: BUDGET_BATCH_DEADLINE_ERROR });
        continue;
      }
      try {
        // #743: a refusal here lands this item in failed[] and the rest proceed.
        assertPayeeFields(fields);
        // #744: same for an unknown account (one listing per drain), before any payee creation.
        const targetAccount = (fields as { account?: unknown } | null)?.account;
        if (typeof targetAccount === 'string') await assertAccountExists(targetAccount, UPDATE_UNKNOWN_ACCOUNT_DETAIL);
        // #747: same for an unknown payee or category id, one listing per kind for the batch.
        const newPayee = await assertTransactionReferencesExist(fields as any, UPDATE_UNKNOWN_REFERENCE_DETAIL);
        // #748: same split-total rule as updateTransaction, per item (a batch cannot carry subtransactions).
        const splitRefusal = await splitAmountRefusal(q, id, { ...existing.get(id)!, amount: writtenAmounts.get(id) ?? existing.get(id)!.amount }, fields, writtenAmounts);
        if (splitRefusal) throw new OutOfRangeRefusal(splitRefusal, id);
        // #874: same transfer counterpart rule as updateTransaction, on this id's current values.
        const stored = { ...existing.get(id)!, ...writtenRows.get(id) };
        const current = { ...stored, amount: writtenAmounts.get(id) ?? stored.amount };
        if (createCounterpart !== true) {
          await assertNoExistingTransferCounterpart(q, id, {
            account: fieldOr(fields, 'account', current.account),
            date: fieldOr(fields, 'date', current.date),
            amount: fieldOr(fields, 'amount', current.amount),
            payee: current.payee,
            is_parent: current.is_parent,
          }, newPayee);
        }
        let payload = fields;
        if ((fields as { payee_name?: unknown } | null)?.payee_name !== undefined) {
          payeeListing ??= [...await withConcurrency(() =>
            retry(() => readDrainListing('payees', () => rawGetPayees() as Promise<PayeeListingRow[]>), { retries: 2, backoffMs: 200 })
          )];
          payload = await resolvePayeeNameInPayload(fields, payeeListing);
        }
        await withConcurrency(() =>
          retry(() => rawUpdateTransaction(id, payload) as Promise<void>, { retries: 0, backoffMs: 200, isRetryable: isRetryableError })
        );
        const sentAmount = (fields as { amount?: unknown } | null)?.amount;
        if (typeof sentAmount === 'number') writtenAmounts.set(id, sentAmount);
        const sent = payload as { account?: string | null; date?: string | null; payee?: string | null } | null;
        writtenRows.set(id, {
          ...writtenRows.get(id),
          ...(sent && 'account' in sent ? { account: sent.account } : {}),
          ...(sent && 'date' in sent ? { date: sent.date } : {}),
          ...(sent && 'payee' in sent ? { payee: sent.payee } : {}),
        });
        succeeded.push({ id });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        // Infrastructure errors stop the batch (see abortBatchOnInfrastructureError). The
        // failing item's state is UNKNOWN (an ENOMEM can land after the local write ran);
        // items after it were never sent.
        abortBatchOnInfrastructureError(err, {
          label: 'Transaction',
          appliedCount: succeeded.length,
          total: updates.length,
          applied: succeeded.map((x) => x.id).join(', '),
          extra: `failed before the abort: ${failed.map((x) => x.id).join(', ') || 'none'}; outcome unknown: ${id}; not attempted: ${updates.length - position - 1}`,
          message,
          readBackTool: 'actual_transactions_get',
        });
        failed.push({ id, error: message });
      }
    }
    return { succeeded, failed };
  });
}
export async function deleteTransaction(id: string): Promise<void> {
  observability.incrementToolCall('actual.transactions.delete').catch(() => {});
  return queueWriteOperation(async () => {
    // Pre-flight existence check: the raw API silently no-ops on a missing id and would
    // otherwise report success for a delete that removed nothing. A targeted ActualQL
    // query by id keeps this cheap (indexed lookup, not a full-table scan).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { q } = (await import('@actual-app/api')) as any;
    const found = await withConcurrency(() =>
      retry(async () => {
        // `.options({ splits: 'all' })` is REQUIRED, same as the update pre-flight
        // above (#305): the default transactions query excludes split PARENT rows,
        // so without it a split parent reads as non-existent and this check throws
        // "not found" before the raw delete is ever reached. The effect was that a
        // split could be created through the tools but never deleted through them.
        // #748: is_child + parent_id ride the same read for the split-total guard below.
        const res = (await rawRunQuery(q('transactions').options({ splits: 'all' }).filter({ id }).select(['id', 'is_child', 'parent_id']))) as { data?: Array<{ is_child?: boolean; parent_id?: string | null }> };
        return Array.isArray(res?.data) && res.data.length > 0 ? res.data[0] : null;
      }, { retries: 2, backoffMs: 200 })
    );
    if (!found) {
      throw new Error(`Transaction "${id}" not found. Use actual_transactions_get to list transactions.`);
    }
    // #748: deleting a split child must leave the children summing to the parent. A sole child is
    // fine (upstream turns the parent back into a plain transaction); deleting a parent is unchanged.
    if (found.is_child === true && typeof found.parent_id === 'string') {
      const { parentAmount, children } = await readSplitFamily(q, found.parent_id);
      const remaining = children.filter((c) => c.id !== id);
      const remainingSum = remaining.reduce((a, c) => a + c.amount, 0);
      if (remaining.length > 0 && parentAmount !== undefined && remainingSum !== parentAmount) {
        throw new OutOfRangeRefusal(
          `Transaction "${id}" is a split child of "${found.parent_id}": deleting it would leave the children summing to ${remainingSum}, not the parent's ${parentAmount}. Update the parent with the remaining subtransactions, or delete the parent.`,
          id
        );
      }
    }
    // Non-idempotent: do not retry (#165). A retry after a lost-response would
    // re-issue the delete against an already-removed record and surface a
    // confusing "not found" even though the first attempt succeeded.
    await withConcurrency(() => retry(() => rawDeleteTransaction(id) as Promise<void>, { retries: 0, backoffMs: 200 }));
  });
}
/**
 * #514: merge two transactions via upstream `mergeTransactions`. The PUBLIC api takes the plain
 * string tuple and returns the id of the KEPT transaction; the `{ id }[]` form belongs to the
 * internal handler and throws "Invalid field type [object Object]" here. Upstream picks which one
 * survives (imported_id, then imported_payee, then earlier date, then the SECOND id) and deletes
 * the other, so the dropped id is derived from the returned kept id.
 *
 * The guards below cover what upstream would refuse with a less useful message, or (a split child)
 * only incidentally. Transfers to different accounts are left to upstream, whose message passes
 * through unchanged. Everything runs in one queueWriteOperation, so a read-then-write guard stays
 * in the adapter (never in the tool).
 */
export async function mergeTransactions(ids: [string, string]): Promise<{ keptId: string; deletedId: string }> {
  observability.incrementToolCall('actual.transactions.merge').catch(() => {});
  return queueWriteOperation(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { q } = (await import('@actual-app/api')) as any;
    type Row = { id: string; account?: string; amount?: number; parent_id?: string | null; is_child?: boolean; transfer_id?: string | null };
    const rows = await withConcurrency(() =>
      retry(async () => {
        // `splits: 'all'` is REQUIRED (#305): the default query excludes split PARENT rows.
        const res = (await rawRunQuery(
          q('transactions').options({ splits: 'all' }).filter({ id: { $oneof: ids } }).select(['id', 'account', 'amount', 'parent_id', 'is_child', 'transfer_id'])
        )) as { data?: Row[] };
        return Array.isArray(res?.data) ? res.data : [];
      }, { retries: 2, backoffMs: 200 })
    );
    const byId = new Map<string, Row>(rows.map((r) => [r.id, r]));
    for (const id of ids) {
      if (!byId.has(id)) throw new NotFoundRefusal('Transaction', id, 'actual_transactions_get');
    }
    const [first, second] = [byId.get(ids[0])!, byId.get(ids[1])!];
    for (const t of [first, second]) {
      if (t.is_child || (t.parent_id !== null && t.parent_id !== undefined)) {
        throw new OutOfRangeRefusal(
          `Cannot merge a split child transaction (${t.id}); merge the parent transactions instead. Use actual_transactions_get to find the parent.`,
          t.id
        );
      }
    }
    if (first.account !== second.account) {
      throw new OutOfRangeRefusal(
        `Cannot merge transactions from different accounts: ${ids[0]} is in account ${first.account}, ${ids[1]} is in account ${second.account}. Nothing was changed.`,
        String(second.account)
      );
    }
    if (first.amount !== second.amount) {
      throw new OutOfRangeRefusal(
        `Cannot merge transactions with different amounts: ${ids[0]} is ${first.amount} cents, ${ids[1]} is ${second.amount} cents. Nothing was changed.`,
        String(second.amount)
      );
    }
    // #794: two rows that name the SAME counterpart make upstream merge that counterpart with
    // itself, which deletes it in the other account and leaves the kept row pointing at nothing.
    // Distinct counterparts are upstream's correct case and stay allowed. A missing, null or empty
    // transfer_id is never "shared" (undefined === undefined must not count).
    if (typeof first.transfer_id === 'string' && first.transfer_id !== '' && first.transfer_id === second.transfer_id) {
      throw new OutOfRangeRefusal(
        `Cannot merge ${ids[0]} and ${ids[1]}: both point at the same transfer counterpart ${first.transfer_id}, so merging them would delete that counterpart in the other account. Nothing was changed. Use actual_transactions_get to inspect both rows.`,
        first.transfer_id
      );
    }
    // Non-idempotent: do not retry (#165, #514). After a lost response the dropped id is gone, so
    // a retry would be refused or act on the wrong pair.
    const keptId = (await withConcurrency(() => retry(() => rawMergeTransactions(ids) as Promise<string>, { retries: 0, backoffMs: 200 }))) as string;
    return { keptId, deletedId: keptId === ids[0] ? ids[1] : ids[0] };
  });
}
export async function updateCategory(id: string, fields: Partial<components['schemas']['Category']> | unknown): Promise<void> {
  observability.incrementToolCall('actual.categories.update').catch(() => {});
  return queueWriteOperation(async () => {
    // #378: this guard's pre-read is safe against a SIBLING operation in the same drain only
    // because the batch dispatches sequentially. It reads a listing memoised for this drain,
    // which the previous operation invalidated unless it declared it could not change it.
    // #360: `db.update` does not run a SQL UPDATE. It sends CRDT messages, and the apply
    // path INSERTs when the row was absent, so an unknown id CREATES a partial row rather
    // than matching nothing. Refuse first, the way updateTag and updateRule already do.
    // Called with no argument, upstream returns every category in every group, hidden
    // included, so a hidden category is not misreported as missing.
    const categories = await withConcurrency(() =>
      retry(() => readDrainListing('categories', () => rawGetCategories() as Promise<Array<{ id?: string; group_id?: string; is_income?: boolean }>>), { retries: 2, backoffMs: 200 })
    );
    const current = Array.isArray(categories) ? categories.find((c) => c?.id === id) : undefined;
    if (!current) {
      throw new NotFoundRefusal('Category', id, 'actual_categories_get');
    }
    const f = (fields ?? {}) as { group_id?: unknown; is_income?: unknown };
    const groupId = f.group_id;
    if (typeof groupId === 'string') await assertCategoryGroupExists(groupId);
    // #764: keep a category's is_income consistent with its group. A rename reads no group.
    const givenFlag = typeof f.is_income === 'boolean' ? f.is_income : undefined;
    if (typeof groupId === 'string' || givenFlag !== undefined) {
      const effectiveId = typeof groupId === 'string' ? groupId : current.group_id;
      if (typeof effectiveId === 'string') {
        const group = await assertCategoryGroupExists(effectiveId);
        const groupFlag = Boolean(group.is_income);
        const label = group.name ?? effectiveId;
        if (givenFlag !== undefined) {
          if (givenFlag !== groupFlag) {
            throw new ConflictRefusal(`Category is_income (${givenFlag}) contradicts its group "${label}" (is_income ${groupFlag}). Nothing was written.`);
          }
        } else if (groupId !== current.group_id && groupFlag !== Boolean(current.is_income)) {
          throw new ConflictRefusal(`Moving the category to group "${label}" (is_income ${groupFlag}) would contradict its is_income (${Boolean(current.is_income)}). Pass is_income ${groupFlag} together with group_id to change both. Nothing was written.`);
        }
      }
    }
    await withConcurrency(() => retry(() => rawUpdateCategory(id, fields) as Promise<void>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError }));
  });
}
export async function deleteCategory(id: string): Promise<void> {
  observability.incrementToolCall('actual.categories.delete').catch(() => {});
  return queueWriteOperation(async () => {
    // Pre-flight: verify category exists to avoid ECONNRESET on missing id (BUG-1)
    const categories = await withConcurrency(() =>
      retry(() => readDrainListing('categories', () => rawGetCategories() as Promise<Array<{ id: string }>>), { retries: 2, backoffMs: 200 })
    );
    const exists = (categories as any[]).some((c: any) => c.id === id);
    if (!exists) {
      throw new NotFoundRefusal('Category', id, 'actual_categories_get');
    }
    await withConcurrency(() =>
      retry(() => rawDeleteCategory(id) as Promise<void>, { retries: 0, backoffMs: 200 })
    );
  });
}
type RuleLike = { id?: string; stage?: unknown; conditions?: unknown[]; actions?: unknown[]; [key: string]: unknown };

/**
 * #651: pick the payee's default-category rule from upstream's getPayeeRules(payeeId) result.
 * A rule qualifies only when its stage is null or absent, it has EXACTLY ONE condition
 * `{ field: 'payee', op: 'is', value: payeeId }` and EXACTLY ONE action
 * `{ op: 'set', field: 'category' }`. That is upstream's own default-category predicate
 * (getIsSetterRules in loot-core transaction-rules.ts) restricted to `is`. Upstream's list also
 * holds rules that EXCLUDE the payee (isNot, notOneOf), SHARE it (oneOf), pair it with another
 * condition, carry a second action or run in the pre/post stage; editing or deleting any of
 * those would change other payees or drop a hand-written action, so they never qualify. The
 * first qualifying rule in the given (upstream) order wins.
 */
export function selectDefaultCategoryRule(rules: unknown, payeeId: string): RuleLike | undefined {
  if (!Array.isArray(rules)) return undefined;
  return (rules as RuleLike[]).find((rule) => {
    if (!rule || typeof rule !== 'object') return false;
    if (rule.stage != null) return false;
    const conditions = rule.conditions;
    const actions = rule.actions;
    if (!Array.isArray(conditions) || conditions.length !== 1) return false;
    if (!Array.isArray(actions) || actions.length !== 1) return false;
    const c = conditions[0] as { field?: unknown; op?: unknown; value?: unknown } | null;
    const a = actions[0] as { field?: unknown; op?: unknown } | null;
    return c?.field === 'payee' && c.op === 'is' && c.value === payeeId &&
      a?.op === 'set' && a.field === 'category';
  });
}
// #760: Actual creates the link between a payee and an account itself (createAccount inserts the
// transfer payee). Setting transfer_acct on an existing payee is never legitimate: an unknown
// account id hides the payee from every read (the v_payees view joins accounts), and a real one
// makes a second transfer payee for that account. The message names no tool and no id so it stays
// valid when the legacy surface goes away.
const PAYEE_TRANSFER_ACCT_REFUSAL =
  'transfer_acct cannot be set: transfer payees are created by Actual with their account. Rename the account instead.';

export async function updatePayee(id: string, fields: Partial<components['schemas']['Payee']> | unknown): Promise<void> {
  observability.incrementToolCall('actual.payees.update').catch(() => {});
  // #760: a pure test on the input, so it needs no read and runs before the queue. Any value is
  // refused (null and "" too), and an unknown payee id gets this refusal rather than not-found.
  if (fields !== null && typeof fields === 'object' && (fields as Record<string, unknown>).transfer_acct !== undefined) {
    throw new ConflictRefusal(PAYEE_TRANSFER_ACCT_REFUSAL);
  }
  return queueWriteOperation(async () => {
    // #378: this guard's pre-read is safe against a SIBLING operation in the same drain only
    // because the batch dispatches sequentially. It reads a listing memoised for this drain,
    // which the previous operation invalidated unless it declared it could not change it.
    // #360: `db.update` does not run a SQL UPDATE. It sends CRDT messages, and the apply
    // path INSERTs when the row was absent, so an unknown id CREATES a partial row rather
    // than matching nothing. Refuse first, the way updateTag and updateRule already do.
    // Known edge, and why it is acceptable: `db.getPayees()` excludes a transfer payee whose
    // linked account has been hard-tombstoned, so such an orphan is refused here as
    // not-found. A caller CAN hold such an id (transaction rows carry `payee`, and
    // actual_entities_search and actual_get_id_by_name surface ids too), so this is not
    // strictly unreachable. It is accepted because updating an orphaned transfer payee,
    // whose account no longer exists, is not a real workflow, and because the alternative
    // is leaving four tools able to create phantom rows.
    const payees = await withConcurrency(() =>
      retry(() => readDrainListing('payees', () => rawGetPayees() as Promise<Array<{ id?: string; name?: string; transfer_acct?: string | null }>>), { retries: 2, backoffMs: 200 })
    );
    const payeeRow = Array.isArray(payees) ? payees.find((p) => p?.id === id) : undefined;
    if (!payeeRow) {
      throw new NotFoundRefusal('Payee', id, 'actual_payees_get');
    }

    const fieldsObj = fields as Record<string, unknown>;

    // #765: a transfer payee's shown name is its account's name (upstream getPayees and the
    // v_payees view return COALESCE(account.name, payee.name)), so a stored rename never shows
    // and the call used to report success for nothing. Refuse the whole call, before any write,
    // so `name` with `category` writes neither. Any `name` value is refused, the current one
    // too; `category` alone stays allowed (the default-category rule is a rule, not the name).
    // The text names no tool, like the #760 refusal above.
    if (payeeRow.transfer_acct && fieldsObj.name !== undefined) {
      throw new ConflictRefusal(`"${payeeRow.name ?? id}" is a transfer payee: its name is its account's name, so it cannot be renamed here. Rename the account instead. Nothing was written.`);
    }

    // Extract `category` — it is NOT a direct column on the payees table in Actual Budget.
    // The "default category" feature is implemented via rules (condition: payee is X → action: set category).
    // Passing `category` to rawUpdatePayee would cause: "Field 'category' does not exist on table payees".
    let categoryValue: string | null | undefined = undefined; // undefined = not provided
    let directFields: Record<string, unknown> = fieldsObj;
    if ('category' in fieldsObj) {
      categoryValue = fieldsObj.category as string | null;
      const { category: _stripped, ...rest } = fieldsObj;
      directFields = rest;
    }

    // #522: an explicitly set category is checked BEFORE the direct-field write, so a refused
    // category writes nothing at all (not even the name). null clears the rule and an absent key
    // skips this. A hidden category passes (the listing includes it); a category GROUP id is
    // refused as a missing Category. Same pipeline as the rule writes.
    if (typeof categoryValue === 'string') {
      const categoryRefs: RuleRef[] = [{ side: 'action', field: 'category', id: categoryValue }];
      assertRuleReferencesExist(categoryRefs, await loadRuleReferenceListings(categoryRefs), RULE_REFUSAL_CHANGED);
    }

    // Update the payee's direct fields (name; transfer_acct is refused above)
    if (Object.keys(directFields).length > 0) {
      await withConcurrency(() => retry(() => rawUpdatePayee(id, directFields) as Promise<void>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError }));
    }

    // Handle category via the rules mechanism (same approach Actual Budget uses internally)
    if (categoryValue !== undefined) {
      const existingRules = await withConcurrency(() =>
        retry(() => rawGetPayeeRules(id) as Promise<unknown[]>, { retries: 2, backoffMs: 200 })
      );

      // #651: only the payee's OWN default-category rule may be edited or deleted. Upstream's
      // getPayeeRules also returns rules that exclude this payee (isNot, notOneOf) or share it
      // with others (oneOf), and narrower or multi-action rules; those are never touched.
      const setCategoryRule = selectDefaultCategoryRule(existingRules, id);

      if (setCategoryRule) {
        if (categoryValue === null) {
          // null = clear the default category: delete the rule
          await withConcurrency(() => retry(() => rawDeleteRule(setCategoryRule.id) as Promise<void>, { retries: 0, backoffMs: 200 }));
          logger.debug(`[UPDATE PAYEE] Cleared default category rule for payee ${id}`);
        } else {
          // Update existing rule's category action value
          const updatedRule = {
            ...setCategoryRule,
            // Drop the action's options: upstream applies options.template or options.formula
            // instead of `value`, so keeping them would report success and change nothing.
            actions: (setCategoryRule.actions as any[]).map((a: any) => {
              if (!(a.op === 'set' && a.field === 'category')) return a;
              const next = { ...a, value: categoryValue };
              delete next.options;
              return next;
            }),
          };
          await withConcurrency(() => retry(() => rawUpdateRule(updatedRule) as Promise<void>, { retries: 0, backoffMs: 200, isRetryable: isRetryableError }));
          logger.debug(`[UPDATE PAYEE] Updated default category rule for payee ${id} to category ${categoryValue}`);
        }
      } else if (categoryValue !== null) {
        // Create a new "set category" rule for this payee
        const newRule = {
          stage: null,
          conditionsOp: 'and',
          conditions: [{ op: 'is', field: 'payee', value: id }],
          actions: [{ op: 'set', field: 'category', value: categoryValue }],
        };
        await withConcurrency(() => retry(() => rawCreateRule(newRule) as Promise<unknown>, { retries: 0, backoffMs: 200, isRetryable: isRetryableError }));
        logger.debug(`[UPDATE PAYEE] Created default category rule for payee ${id} with category ${categoryValue}`);
      }
      // category=null + no existing rule = no-op (already clear)
    }
  });
}
export async function deletePayee(id: string): Promise<void> {
  observability.incrementToolCall('actual.payees.delete').catch(() => {});
  return queueWriteOperation(async () => {
    // Pre-flight: verify payee exists to avoid ECONNRESET on missing id (BUG-2)
    const payees = await withConcurrency(() =>
      retry(() => readDrainListing('payees', () => rawGetPayees() as Promise<Array<{ id: string }>>), { retries: 2, backoffMs: 200 })
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const found = (payees as any[]).find((p: any) => p.id === id) as
      | { id: string; name?: string; transfer_acct?: string | null }
      | undefined;
    const exists = Boolean(found);
    if (!exists) {
      throw new NotFoundRefusal('Payee', id, 'actual_payees_get');
    }
    // #356: the existence check above is not enough. Actual refuses to delete a
    // TRANSFER payee (the payee it auto-creates for each account) and refuses
    // SILENTLY: `db.deletePayee` opens with `if (transfer_acct) { return; }`, so the
    // call returns normally having done nothing and the tool reported success.
    //
    // `getPayees()` deliberately INCLUDES transfer payees, which is why they reach
    // this point at all, and it selects `COALESCE(a.name, p.name) AS name`, so a
    // transfer payee's own `name` is already the owning account's name. No second
    // lookup is needed to write a useful message.
    if (found?.transfer_acct) {
      throw new Error(
        `Payee "${found.name ?? id}" is a TRANSFER payee: it belongs to the account of the ` +
          'same name and Actual will not delete it on its own. Delete the account instead ' +
          'with actual_accounts_delete, which removes its transfer payee too.'
      );
    }
    await withConcurrency(() =>
      retry(() => rawDeletePayee(id) as Promise<void>, { retries: 0, backoffMs: 200 })
    );
  });
}
export async function getRules(): Promise<unknown[]> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.rules.get').catch(() => {});
    const raw = await withConcurrency(() => retry(() => rawGetRules() as Promise<unknown[]>, { retries: 2, backoffMs: 200 }));
    return Array.isArray(raw) ? raw : [];
  });
}
/** The entity kinds whose ids a rule can reference, with the field name and the listing that proves existence. */
const RULE_REFERENCE_FIELDS = {
  category: { entity: 'Category', listTool: 'actual_categories_get' },
  payee: { entity: 'Payee', listTool: 'actual_payees_get' },
  account: { entity: 'Account', listTool: 'actual_accounts_list' },
} as const;
type RuleReferenceField = keyof typeof RULE_REFERENCE_FIELDS;

interface RuleReferenceListings {
  category?: Set<string>;
  payee?: Set<string>;
  account?: Set<string>;
}

/** One id a rule points at, with the side of the rule it sits on (the diff on an update keys on the side). */
interface RuleRef {
  side: 'condition' | 'action';
  field: RuleReferenceField;
  id: string;
}

/**
 * Condition operators whose value is an entity id (or an array of ids). `and` is upstream's
 * INTERNAL op for `category` and `category_group` (shared/rules.ts `internalOps`), parsed like
 * `oneOf`, so leaving it out would narrow what #485 already guarded. The text ops (`contains`,
 * `matches`, `doesNotContain`) compare text and `onBudget` / `offBudget` carry no id: they are
 * skipped and must never be refused.
 */
const RULE_ID_CONDITION_OPS: ReadonlySet<string> = new Set(['is', 'isNot', 'oneOf', 'notOneOf', 'and']);

/** Refusal suffixes, one per write path, so no call site can inherit text that is false for it (#524 item 6). */
const RULE_REFUSAL_CREATED = 'Nothing was created.';
const RULE_REFUSAL_CHANGED = 'Nothing was changed.';
const RULE_REFUSAL_BATCH_ITEM = 'This rule was not created.';

/**
 * Every id a rule points at. Null, undefined and non-string values are skipped (a null
 * `set category` clears it). Conditions count only for an id operator (RULE_ID_CONDITION_OPS).
 * Actions count only for `set`, and not when `options.template` is TRUTHY: upstream compiles a
 * truthy template as Handlebars and does not use the value as an id (server/rules/action.ts,
 * `if (options?.template)`), while an empty or absent template applies the plain value as the
 * id. Do NOT test with `!== undefined` or `'template' in options`.
 * The field filter uses `Object.hasOwn`, not `in`: a field named `toString` is on the prototype.
 */
function ruleReferences(rule: unknown): RuleRef[] {
  const out: RuleRef[] = [];
  const r = (rule ?? {}) as { conditions?: unknown; actions?: unknown };
  const add = (side: RuleRef['side'], field: unknown, value: unknown) => {
    if (typeof field !== 'string' || !Object.hasOwn(RULE_REFERENCE_FIELDS, field)) return;
    const values = Array.isArray(value) ? value : [value];
    for (const v of values) if (typeof v === 'string') out.push({ side, field: field as RuleReferenceField, id: v });
  };
  if (Array.isArray(r.conditions)) {
    for (const c of r.conditions as Array<{ field?: unknown; op?: unknown; value?: unknown }>) {
      if (typeof c?.op === 'string' && RULE_ID_CONDITION_OPS.has(c.op)) add('condition', c?.field, c?.value);
    }
  }
  if (Array.isArray(r.actions)) {
    for (const a of r.actions as Array<{ op?: unknown; field?: unknown; value?: unknown; options?: { template?: unknown } | null }>) {
      if (a?.op === 'set' && !a?.options?.template) add('action', a?.field, a?.value);
    }
  }
  return out;
}

const ruleRefKey = (ref: RuleRef): string => `${ref.side}|${ref.field}|${ref.id}`;

/**
 * Only the references `next` ADDS over `stored`. A dangling id already in the stored rule must
 * not make an unrelated edit fail. The key includes the side: the same id newly added on the
 * other side (condition to action) counts as new.
 */
function newRuleReferences(next: unknown, stored: unknown): RuleRef[] {
  const had = new Set(ruleReferences(stored).map(ruleRefKey));
  return ruleReferences(next).filter((ref) => !had.has(ruleRefKey(ref)));
}

/**
 * #485: read the listings the given references need, once per kind, through the drain cache.
 * Call INSIDE a queued op and BEFORE the first raw write. Only kinds that some reference needs
 * are read, so an edit introducing no new reference reads no listing. The three listings are what upstream shows a user: categories (hidden included,
 * group ids are not in it), payees (transfer payees included, tombstoned ones excluded here
 * even if the listing returns them) and accounts (closed and off-budget accounts included, and
 * both count as existing: a closed account is not a missing reference).
 */
async function loadRuleReferenceListings(refs: RuleRef[]): Promise<RuleReferenceListings> {
  const need = new Set<RuleReferenceField>();
  for (const ref of refs) need.add(ref.field);
  const listings: RuleReferenceListings = {};
  if (need.has('category')) {
    const rows = await withConcurrency(() =>
      retry(() => readDrainListing('categories', () => rawGetCategories() as Promise<Array<{ id?: string }>>), { retries: 2, backoffMs: 200 })
    );
    listings.category = new Set((Array.isArray(rows) ? rows : []).map((c) => String(c?.id)));
  }
  if (need.has('payee')) {
    const rows = await withConcurrency(() =>
      retry(() => readDrainListing('payees', () => rawGetPayees() as Promise<Array<{ id?: string; tombstone?: boolean }>>), { retries: 2, backoffMs: 200 })
    );
    listings.payee = new Set((Array.isArray(rows) ? rows : []).filter((p) => !p?.tombstone).map((p) => String(p?.id)));
  }
  if (need.has('account')) {
    const rows = await withConcurrency(() =>
      retry(() => readDrainListing('accounts', () => rawGetAccounts() as Promise<Array<{ id?: string }>>), { retries: 2, backoffMs: 200 })
    );
    listings.account = new Set((Array.isArray(rows) ? rows : []).map((a) => String(a?.id)));
  }
  return listings;
}

/**
 * #485: refuse a rule that points at a category, payee or account that does not exist.
 * Upstream `createRule` checks field, operator and nullability only, with no existence lookup
 * of id values, so it stores a rule pointing at nothing. NOT exported: tests drive it through
 * the adapter methods, and it lives in the adapter so no call site can skip it. `suffix` is
 * REQUIRED (no default) so a new call site cannot inherit text that is false for it.
 *
 * The guard now covers every rule write: `createRule`, `createRulesBatch`, `updateRule`,
 * `upsertRule` and `updatePayee`'s category. KNOWN GAPS that remain: `link-schedule` action
 * values; `category_group` condition values (upstream `FIELD_INFO` types it `id`, but its value
 * is a group id that appears in none of the three listings, #524 item 5); and, deliberately,
 * text-pattern ops (`contains`, `matches`, `doesNotContain`) and actions with a truthy
 * `options.template`.
 */
function assertRuleReferencesExist(refs: RuleRef[], listings: RuleReferenceListings, suffix: string): void {
  for (const ref of refs) {
    const known = listings[ref.field];
    if (known && !known.has(ref.id)) {
      const meta = RULE_REFERENCE_FIELDS[ref.field];
      throw new NotFoundRefusal(meta.entity, ref.id, meta.listTool, suffix);
    }
  }
}

/** Error text for a failed upstream rule create. `APIError` is a PLAIN OBJECT {type, message, meta}; `ruleModel.validate` throws a real Error. */
function ruleCreateErrorText(error: unknown): string {
  const e = error as { message?: unknown; meta?: { conditionErrors?: unknown; actionErrors?: unknown } } | null;
  const base = e && typeof e === 'object' && e.message ? String(e.message) : typeof error === 'string' ? error : 'Failed creating a new rule';
  const positions: string[] = [];
  const collect = (label: string, list: unknown) => {
    if (!Array.isArray(list)) return;
    list.forEach((entry, i) => {
      if (entry !== null && entry !== undefined) positions.push(`${label} ${i}: ${typeof entry === 'string' ? entry : 'invalid'}`);
    });
  };
  if (e && typeof e === 'object' && e.meta) {
    collect('condition', e.meta.conditionErrors);
    collect('action', e.meta.actionErrors);
  }
  return positions.length > 0 ? `${base} (${positions.join('; ')})` : base;
}

export interface RuleBatchSucceeded { index: number; id: string }
export interface RuleBatchFailed { index: number; error: string }
export interface RuleBatchResult { succeeded: RuleBatchSucceeded[]; failed: RuleBatchFailed[] }

/**
 * #485: create many rules in ONE write cycle with a verdict per item. NOT atomic and no
 * rollback: rules created before a failure stay created.
 *
 * `items` carry the caller's ORIGINAL indices (the tool drops items that fail its own
 * validation before calling), `total` is the size of the caller's whole array and only feeds
 * the abort message.
 *
 * TWO PHASES inside one `queueWriteOperation`:
 *  1. Read the reference listings ONCE (before the first raw create), then decide a
 *     NotFoundRefusal per item.
 *  2. Raw creates for the items that passed, each with retries 0 (a retried create can store
 *     the same rule twice if the first attempt landed), each caught per item. Only raw calls
 *     run here: an `adapter.*` call would nest the api lock and deadlock.
 *
 * INFRASTRUCTURE ERRORS STOP THE BATCH: see `abortBatchOnInfrastructureError`. Rate limits and
 * upstream rejections are per item and the loop continues.
 *
 * COOPERATIVE DEADLINE: same 0.75 fraction of ACTUAL_OP_TIMEOUT_MS as `setBudgetBatch`,
 * because `withOpTimeout` cannot cancel this callback. Items not reached go to `failed` with
 * BUDGET_BATCH_DEADLINE_ERROR and were never sent upstream.
 */
export async function createRulesBatch(items: Array<{ index: number; rule: unknown }>, total: number): Promise<RuleBatchResult> {
  observability.incrementToolCall('actual.rules.createBatch').catch(() => {});
  return queueWriteOperation(async () => {
    const startedAt = Date.now();
    const succeeded: RuleBatchSucceeded[] = [];
    const failed: RuleBatchFailed[] = [];

    const listings = await loadRuleReferenceListings(items.flatMap((i) => ruleReferences(i.rule)));
    const toWrite: Array<{ index: number; rule: unknown }> = [];
    for (const item of items) {
      try {
        // The other items may well be created, so the single-rule suffix would be false here.
        assertRuleReferencesExist(ruleReferences(item.rule), listings, RULE_REFUSAL_BATCH_ITEM);
        toWrite.push(item);
      } catch (error) {
        failed.push({ index: item.index, error: (error as Error).message });
      }
    }

    const deadlineMs = config.ACTUAL_OP_TIMEOUT_MS > 0 ? config.ACTUAL_OP_TIMEOUT_MS * BUDGET_BATCH_DEADLINE_FRACTION : 0;
    for (const { index, rule } of toWrite) {
      if (deadlineMs > 0 && Date.now() - startedAt > deadlineMs) {
        failed.push({ index, error: BUDGET_BATCH_DEADLINE_ERROR });
        continue;
      }
      try {
        const raw = await withConcurrency(() =>
          retry(() => rawCreateRule(rule) as Promise<string | { id?: string }>, { retries: 0, backoffMs: 200, isRetryable: isRetryableError })
        );
        succeeded.push({ index, id: normalizeToId(raw) });
      } catch (error) {
        const msg = ruleCreateErrorText(error);
        abortBatchOnInfrastructureError(error, {
          label: 'Rules',
          appliedCount: succeeded.length,
          total,
          applied: succeeded.map((x) => x.index).join(', '),
          message: msg,
          readBackTool: 'actual_rules_get',
        });
        failed.push({ index, error: msg });
      }
    }

    succeeded.sort((a, b) => a.index - b.index);
    failed.sort((a, b) => a.index - b.index);
    return { succeeded, failed };
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}
export async function createRule(rule: unknown): Promise<string> {
  observability.incrementToolCall('actual.rules.create').catch(() => {});
  return queueWriteOperation(async () => {
    // #485: the reference guard shares this drain's cached listings with the write.
    const refs = ruleReferences(rule);
    assertRuleReferencesExist(refs, await loadRuleReferenceListings(refs), RULE_REFUSAL_CREATED);
    // retries 0: a slow first attempt that lands followed by a retry stores a duplicate rule.
    const raw = await withConcurrency(() => retry(() => rawCreateRule(rule) as Promise<string | { id?: string }>, { retries: 0, backoffMs: 200, isRetryable: isRetryableError }));
    const id = normalizeToId(raw);
    return id;
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}
export async function updateRule(id: string, fields: unknown): Promise<void> {
  observability.incrementToolCall('actual.rules.update').catch(() => {});
  return queueWriteOperation(async () => {
    // The Actual Budget API validation requires conditions and actions arrays to exist
    // We must fetch the existing rule and merge with the update fields
    const rules = await withConcurrency(() => retry(() => rawGetRules() as Promise<unknown[]>, { retries: 2, backoffMs: 200 }));
    const existingRule = (rules as any[]).find((r: any) => r.id === id);
    
    if (!existingRule) {
      throw new NotFoundRefusal('Rule', id, 'actual_rules_get');
    }
    
    const fieldsObj = fields as any;
    const rule: any = {
      id,
      // #342: `??` is WRONG for stage, and only for stage. null is a MEANINGFUL
      // value here (Actual's normal stage), not an absent one, so
      // `fieldsObj.stage ?? existingRule.stage` silently discards an explicit
      // `stage: null` and leaves the rule where it was. That made it impossible
      // to move a rule OUT of 'pre' or 'post' back to the normal stage, and it
      // failed silently: the call still returned success.
      //
      // Decide on PRESENCE of the key instead. The tool clones its input with
      // JSON.parse(JSON.stringify(...)), which preserves an explicit null key, so
      // `in` distinguishes "not supplied" from "supplied as null" correctly.
      //
      // The other three fields keep `??` deliberately: none of them treats null
      // as a distinct legal value, so nullish-coalescing is the right merge there.
      stage: 'stage' in fieldsObj ? fieldsObj.stage : existingRule.stage,
      conditionsOp: fieldsObj.conditionsOp ?? existingRule.conditionsOp,
      conditions: fieldsObj.conditions ?? existingRule.conditions ?? [],
      actions: fieldsObj.actions ?? existingRule.actions ?? [],
    };
    
    // Only references this update ADDS are checked: a dangling id already stored does not make
    // an unrelated edit fail. Diffing the merged rule equals diffing the payload, because an
    // omitted conditions or actions takes the stored value, which contributes no new refs.
    const addedRefs = newRuleReferences(rule, existingRule);
    assertRuleReferencesExist(addedRefs, await loadRuleReferenceListings(addedRefs), RULE_REFUSAL_CHANGED);

    // Rule id only: conditions and actions carry payee ids, notes and amounts (#556).
    logger.debug(`[UPDATE RULE] Updating rule ${id}`);
    
    await withConcurrency(() => retry(() => rawUpdateRule(rule) as Promise<void>, { retries: 0, backoffMs: 200, isRetryable: isRetryableError }));
    logger.debug(`[UPDATE RULE] Update completed for rule ${id}`);
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}
/**
 * #355: RETURNS the upstream verdict instead of discarding it, for the same reason
 * as `holdBudgetForNextMonth` above. Upstream `deleteRule`
 * (loot-core/src/server/transactions/transaction-rules.ts) returns `false` without
 * throwing when a schedule owns the rule, because Actual keeps a schedule and its
 * generated rule in step and will not let the rule be removed on its own.
 *
 * `actual_rules_delete` does not route through here (it calls the raw API inside one
 * `withWriteSession` cycle, per #142), so this method currently has NO caller, and the
 * same is true of `holdBudgetForNextMonth` below since #355 moved that tool to the same
 * pattern. Both are kept, and both carry the verdict, so that the next caller inherits
 * the correct contract instead of rediscovering this the hard way. Neither widening is
 * exercised by a test today, for the same reason: nothing calls them.
 */
/**
 * Idempotent rule upsert (#376): update the rule whose conditions match, or create one.
 *
 * Moved here from `src/tools/rules_create_or_update.ts`, which ran the read and the write
 * inside its own `withWriteSession` using raw api calls. Same single-cycle property, but the
 * read now goes through `retry` and there is one observability call site.
 *
 * The caller has already validated the payload; this owns identity and merge only.
 */
export async function upsertRule(
  input: { stage?: string | null; conditionsOp: string; conditions: RuleCondition[]; actions: unknown[] },
  stageWasSupplied: boolean,
): Promise<{ id: string; created: boolean }> {
  observability.incrementToolCall('actual.rules.create_or_update').catch(() => {});
  return queueWriteOperation(async () => {
    const existingRules = await withConcurrency(() =>
      retry(() => rawGetRules() as Promise<unknown[]>, { retries: 2, backoffMs: 200 })
    );
    const matchedRule = findMatchingRule(existingRules, input.conditions, input.conditionsOp);

    const ruleData = JSON.parse(JSON.stringify(input)); // deep clone for the API call

    if (matchedRule) {
      // The Actual Budget API expects the FULL merged rule object as one argument.
      //
      // #342: `??` is WRONG for stage. null is a MEANINGFUL value here (Actual's default
      // stage), not an absent one, so `ruleData.stage ?? existing` would silently discard
      // an explicit `stage: null` and keep the old stage, making it impossible to move a
      // rule back to the default. Decide on PRESENCE instead. That presence test used to
      // be `'stage' in ruleData`, which worked only because the tool passed its parsed
      // input straight through; it is now an explicit parameter so the meaning survives
      // the extra call boundary.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const merged: any = {
        id: matchedRule.id,
        stage: stageWasSupplied ? ruleData.stage : (matchedRule as Record<string, unknown>).stage,
        conditionsOp: ruleData.conditionsOp ?? (matchedRule as Record<string, unknown>).conditionsOp,
        conditions: ruleData.conditions ?? (matchedRule as Record<string, unknown>).conditions ?? [],
        actions: ruleData.actions ?? (matchedRule as Record<string, unknown>).actions ?? [],
      };
      const addedRefs = newRuleReferences(merged, matchedRule);
      assertRuleReferencesExist(addedRefs, await loadRuleReferenceListings(addedRefs), RULE_REFUSAL_CHANGED);
      // Non-idempotent from upstream's point of view: do not retry the write.
      await withConcurrency(() => retry(() => rawUpdateRule(merged) as Promise<void>, { retries: 0, backoffMs: 200 }));
      return { id: matchedRule.id, created: false };
    }

    // #342: stage has no Zod default on this tool, so an omitted stage arrives as
    // undefined. Actual's validator ALWAYS runs on a create and rejects undefined with
    // `Invalid rule stage: undefined`, so the key must be present. null is the correct
    // value: Actual's default stage.
    if (ruleData.stage === undefined) ruleData.stage = null;
    const createRefs = ruleReferences(ruleData);
    assertRuleReferencesExist(createRefs, await loadRuleReferenceListings(createRefs), RULE_REFUSAL_CREATED);
    const rawId = await withConcurrency(() => retry(() => rawCreateRule(ruleData) as Promise<unknown>, { retries: 0, backoffMs: 200 }));
    return { id: normalizeToId(rawId), created: true };
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}

/**
 * #376: the existence guard and the schedule-owned refusal moved here from
 * `src/tools/rules_delete.ts`, which held them inside its own `withWriteSession`.
 *
 * WHY THE ADAPTER. Doing it in the tool meant reaching past `adapter.*` for the read, so
 * the read had no `retry` at all, and it left THIS method reachable and unguarded: calling
 * it directly silently failed to delete a schedule-owned rule, which is the #355 defect the
 * tool had already fixed. See "Where a read-then-write guard belongs" in CLAUDE.md.
 *
 * Both halves stay inside ONE `queueWriteOperation`, so the read, the decision and the
 * write share a single api lock cycle (#142). That excludes other SESSIONS; it does not
 * serialise against other operations in the same drain (see `reopenAccount` for the long
 * form of that caveat).
 */
export async function deleteRule(id: string): Promise<void> {
  observability.incrementToolCall('actual.rules.delete').catch(() => {});
  return queueWriteOperation(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const allRules = await withConcurrency(() =>
      retry(() => rawGetRules() as Promise<any[]>, { retries: 2, backoffMs: 200 })
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (!Array.isArray(allRules) || !allRules.some((r: any) => r?.id === id)) {
      throw new NotFoundRefusal('Rule', id, 'actual_rules_get');
    }

    // #355: the raw call RETURNS a verdict and it used to be discarded. Upstream
    // `deleteRule` returns `false`, without throwing, when a schedule owns this rule:
    // Actual keeps a schedule and its generated rule in step and refuses to remove the
    // rule on its own. The existence check above cannot catch that case, because the rule
    // genuinely exists. Reporting success there was a lie (CWE-252).
    //
    // Only an EXPLICIT `false` is a refusal. A build that returns `undefined` (the
    // published reference documents this method as `Promise<null>`) is treated as success,
    // so this stays correct against older and future versions.
    //
    // Not a PreflightRefusal: the write WAS attempted and upstream declined it. A
    // PreflightRefusal means nothing was tried. See the taxonomy in
    // .claude/skills/api-design-principles/SKILL.md.
    const deleted = await withConcurrency(() =>
      retry(() => rawDeleteRule(id) as Promise<boolean | void>, { retries: 0, backoffMs: 200 })
    );
    if (deleted === false) {
      throw new Error(
        `Rule "${id}" belongs to a schedule and cannot be deleted on its own. ` +
          'Actual keeps a schedule and its generated rule in step. Delete the schedule ' +
          'instead with actual_schedules_delete (find it with actual_schedules_get), ' +
          'which removes this rule too.',
      );
    }
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}
export async function getSchedules(): Promise<unknown[]> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.schedules.get').catch(() => {});
    const raw = await withConcurrency(() => retry(() => rawGetSchedules() as Promise<unknown[]>, { retries: 2, backoffMs: 200 }));
    return Array.isArray(raw) ? raw : [];
  });
}
/**
 * #479: the dates a schedule falls on, expanded by Actual itself (`api.getScheduleDates`, new in
 * 26.11.0), so month ends, patterns, intervals and the weekend move match the Actual UI.
 *
 * One session: the schedule listing and the expansion run inside the same withActualApi, never
 * through adapter.getSchedules (the api lock is not reentrant). Upstream takes the schedule row's
 * `date` field (`scheduleModel.toExternal` maps it from `_date`), a single date or a RecurConfig.
 * A count is ALWAYS sent, one above what is returned, so an open-ended recurrence returns its next
 * dates instead of upstream's "needs an end or a count" error, and the extra date is how
 * `truncated` knows that more dates exist after the last one returned. With both `end` and
 * `count`, upstream stops at whichever comes first.
 *
 * The two refusals a caller can fix are typed and checked BEFORE the upstream call, never chosen
 * by matching upstream message text: an `end` before `start` (only when both are given; with
 * `start` omitted upstream uses its own today and its error passes through), and a stored
 * `skipWeekend` without `weekendSolveMode`. Any other upstream error passes through unchanged.
 */
export async function getScheduleDates(
  scheduleId: string,
  opts: { start?: string; end?: string; count?: number } = {},
): Promise<{ schedule_id: string; name: string | null; dates: string[]; count: number; truncated: boolean }> {
  if (opts.start !== undefined && opts.end !== undefined && opts.end < opts.start) {
    throw new OutOfRangeRefusal(
      `end (${opts.end}) is before start (${opts.start}); end must be on or after start.`,
      opts.end,
    );
  }
  return withActualApi(async () => {
    observability.incrementToolCall('actual.schedules.dates').catch(() => {});
    const schedules = await withConcurrency(() =>
      retry(() => rawGetSchedules() as Promise<Array<{ id?: string; name?: string | null; date?: unknown }>>, { retries: 2, backoffMs: 200 })
    );
    const schedule = Array.isArray(schedules) ? schedules.find((s) => s?.id === scheduleId) : undefined;
    if (!schedule) {
      throw new NotFoundRefusal('Schedule', scheduleId, 'actual_schedules_get');
    }
    const recur = schedule.date as { skipWeekend?: unknown; weekendSolveMode?: unknown } | null;
    if (recur && typeof recur === 'object' && recur.skipWeekend && !recur.weekendSolveMode) {
      throw new OutOfRangeRefusal(
        `Schedule ${scheduleId} has skipWeekend set without weekendSolveMode, so its dates cannot be ` +
          "computed. Set weekendSolveMode to 'before' or 'after' with actual_schedules_update.",
        'weekendSolveMode',
      );
    }
    const limit = Math.min(opts.count ?? SCHEDULE_DATES_CAP, SCHEDULE_DATES_CAP);
    const raw = await withConcurrency(() =>
      rawGetScheduleDates(schedule.date, {
        ...(opts.start !== undefined ? { start: opts.start } : {}),
        ...(opts.end !== undefined ? { end: opts.end } : {}),
        count: limit + 1,
      }) as Promise<unknown>
    );
    const all = Array.isArray(raw) ? (raw as string[]) : [];
    const dates = all.slice(0, limit);
    return {
      schedule_id: scheduleId,
      name: typeof schedule.name === 'string' ? schedule.name : null,
      dates,
      count: dates.length,
      truncated: all.length > limit,
    };
  });
}
/**
 * #547: upstream builds a schedule's rule with one `is` condition per field and STRINGIFIES the
 * value on create (`scheduleModel.fromExternal` in loot-core/src/server/api-models.ts), so an
 * OMITTED payee or account becomes the literal string "undefined". On update
 * (`api/schedule-update`) an EXISTING condition takes the raw value and only a MISSING one is
 * pushed as String(value); the server read back the literal "null" after a clear all the same,
 * and the layer that stringifies it was not identified, so the strip treats raw null, "null"
 * and "undefined" alike. None of them can ever equal an id, so the rule never links a
 * transaction: the schedule shows in the UI and in actual_schedules_get but is inert. Reproduced through the server on 2026-10-13 with
 * @actual-app/api 26.10.0 on every shape (no payee, no account, neither, payee cleared, account
 * cleared); the control with both fields linked its import.
 *
 * The repair drops the dead condition from the schedule's rule inside the SAME drain as the
 * schedule write, so the rule is right before the drain's api.sync() and no later reader sees
 * the inert shape. Only a condition whose value is nullish or one of those two literals is
 * dropped: if upstream stops emitting it there is nothing to strip and no rule write happens.
 * A schedule without a payee or an account is a legitimate shape (the UI builds it and the tool
 * description promises it), so it is repaired rather than refused.
 *
 * The rule is read back inside the drain, straight after a raw write (the #493 measurement:
 * upstream can resolve before the row lands), so the read is a bounded poll with the #489 shape.
 *
 * A RAW null value is treated as dead too. Upstream's rule engine would match it ("transactions
 * with no payee"), but the only way it reaches a schedule rule is through a field the caller sent
 * as null, and the tool contract says null CLEARS the link. Stripping it enforces that contract;
 * it never deletes a user-authored condition.
 */
const DEAD_SCHEDULE_CONDITION_VALUES: ReadonlySet<string> = new Set(['undefined', 'null']);
type ScheduleLinkField = 'payee' | 'account';
type RawScheduleRule = {
  id?: string;
  stage?: unknown;
  conditionsOp?: unknown;
  conditions?: Array<{ field?: string; value?: unknown }>;
  actions?: Array<{ op?: string; value?: unknown }>;
};

function isDeadScheduleCondition(cond: { field?: string; value?: unknown }, fields: readonly ScheduleLinkField[]): boolean {
  if (!fields.includes(cond?.field as ScheduleLinkField)) return false;
  const v = cond.value;
  return v == null || (typeof v === 'string' && DEAD_SCHEDULE_CONDITION_VALUES.has(v));
}

/** Which of the two linkable fields the caller left unset (create) or set to null (update). */
function unsetScheduleLinkFields(input: Record<string, unknown>, mode: 'create' | 'update'): ScheduleLinkField[] {
  const unset = (field: ScheduleLinkField) => (mode === 'create' ? input[field] == null : input[field] === null);
  return (['payee', 'account'] as const).filter(unset);
}

async function stripDeadScheduleConditions(
  scheduleId: string,
  fields: readonly ScheduleLinkField[],
  opStartedAt: number,
  mode: 'create' | 'update',
): Promise<void> {
  if (fields.length === 0) return;
  const repair = fields.map((f) => `actual_schedules_update { ${f}: null }`).join(' or ');
  // Every message below avoids the TRANSIENT_ERROR_PATTERNS substrings ("timed out" included):
  // _shouldDropPoolOnError would otherwise drop the session's connection. Upstream causes stay
  // in `cause`, never in the text, for the same reason.
  const tail = mode === 'create'
    ? `The schedule EXISTS, so do not create it again: repair it with ${repair}, or delete it with actual_schedules_delete.`
    : `The schedule was updated; retrying ${repair} is safe.`;
  const failed = (what: string, err: unknown) =>
    new Error(`Schedule "${scheduleId}" was saved, but ${what}, so the ${fields.join(' and ')} condition may not be cleared and the schedule may not link any transaction. ${tail}`, { cause: err });
  // #494: same cap as the split poll, measured from the start of the operation.
  const T = config.ACTUAL_OP_TIMEOUT_MS;
  const deadline = T > 0
    ? Math.min(Date.now() + SPLIT_VERIFY_TIMEOUT_MS, opStartedAt + Math.floor(T / 2))
    : Date.now() + SPLIT_VERIFY_TIMEOUT_MS;
  const boundMs = T > 0 ? Math.min(SPLIT_VERIFY_TIMEOUT_MS, Math.floor(T / 2)) : SPLIT_VERIFY_TIMEOUT_MS;
  let rule: RawScheduleRule | undefined;
  for (;;) {
    let rules: RawScheduleRule[];
    try {
      rules = await withConcurrency(() => retry(() => rawGetRules() as Promise<RawScheduleRule[]>, { retries: 2, backoffMs: 200 }));
    } catch (err) {
      throw failed('its rule could not be read back', err);
    }
    rule = (Array.isArray(rules) ? rules : []).find((r) =>
      (Array.isArray(r?.actions) ? r.actions : []).some((a) => a?.op === 'link-schedule' && a?.value === scheduleId)
    );
    if (rule) break;
    if (Date.now() >= deadline) {
      // Thrown from the callback so the caller sees it (the drain's closing api.sync() still
      // saves the schedule).
      throw new Error(
        `Schedule "${scheduleId}" was saved, but its rule was not visible within ${boundMs}ms, so the ${fields.join(' and ')} ` +
          `condition could not be cleared and the schedule will not link any transaction. ${tail}`
      );
    }
    await new Promise((resolve) => setTimeout(resolve, SPLIT_VERIFY_INTERVAL_MS));
  }
  const conditions = Array.isArray(rule.conditions) ? rule.conditions : [];
  // Review round 1: the rule is in hand, so drop EVERY dead link condition, not only the fields
  // this call unset. A schedule created before this fix with a payee and no account carries a
  // dead account condition; the prescribed repair `{ payee: null }` must clear it too, or the
  // call reports success and the schedule still never links. `fields` only decides whether the
  // strip runs at all (a name-only update does not reach here) and words the error.
  const kept = conditions.filter((c) => !isDeadScheduleCondition(c, ['payee', 'account']));
  if (kept.length === conditions.length) return;
  try {
    await withConcurrency(() => retry(() => rawUpdateRule({ ...rule, conditions: kept }) as Promise<void>, { retries: 0, backoffMs: 200, isRetryable: isRetryableError }));
  } catch (err) {
    throw failed('its rule could not be rewritten', err);
  }
}
/**
 * #785: upstream stores any account or payee id on a schedule without a lookup, so an id that
 * names nothing (or a payee id sent as the account) leaves a rule that can never match, and the
 * read side shows the field as null. Refuse it, before the raw write, inside the queued write.
 * `null` is the clear on update and needs no read; undefined is skipped. A closed account and a
 * transfer payee count as existing; a tombstoned payee does not. Each id is checked against its
 * own listing only. The account is checked first, so a call with both unknown names the account.
 * NOT exported: the adapter methods below are the only callers.
 */
async function assertScheduleLinksExist(fields: Record<string, unknown>): Promise<void> {
  if (typeof fields.account === 'string') {
    const id = fields.account;
    const accounts = await withConcurrency(() =>
      retry(() => readDrainListing('accounts', () => rawGetAccounts() as Promise<Array<{ id?: string }>>), { retries: 2, backoffMs: 200 })
    );
    if (!(Array.isArray(accounts) && accounts.some((a) => a?.id === id))) {
      throw new NotFoundRefusal('Account', id, 'actual_accounts_list', 'The schedule was not written: its rule would otherwise point at an account that does not exist and never match.');
    }
  }
  if (typeof fields.payee === 'string') {
    const id = fields.payee;
    const payees = await withConcurrency(() =>
      retry(() => readDrainListing('payees', () => rawGetPayees() as Promise<Array<{ id?: string; tombstone?: boolean }>>), { retries: 2, backoffMs: 200 })
    );
    if (!(Array.isArray(payees) && payees.some((p) => p?.id === id && !p.tombstone))) {
      throw new NotFoundRefusal('Payee', id, 'actual_payees_get', 'The schedule was not written: its rule would otherwise point at a payee that does not exist and never match.');
    }
  }
}
export async function createSchedule(schedule: unknown): Promise<string> {
  observability.incrementToolCall('actual.schedules.create').catch(() => {});
  return queueWriteOperation(async () => {
    const opStartedAt = Date.now();
    const input = (schedule ?? {}) as Record<string, unknown>;
    // Note: rawCreateSchedule(schedule) passes the external schedule object directly.
    // Do NOT wrap in { schedule: ... }: that would double-nest and break date parsing.
    await assertScheduleLinksExist(input);
    const raw = await withConcurrency(() => retry(() => rawCreateSchedule(input) as Promise<string>, { retries: 0, backoffMs: 200, isRetryable: isRetryableError }));
    const id = normalizeToId(raw);
    // #547: an omitted payee or account is stored as a condition that can never match.
    await stripDeadScheduleConditions(id, unsetScheduleLinkFields(input, 'create'), opStartedAt, 'create');
    return id;
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}
export async function updateSchedule(id: string, fields: unknown, resetNextDate?: boolean): Promise<void> {
  observability.incrementToolCall('actual.schedules.update').catch(() => {});
  return queueWriteOperation(async () => {
    const opStartedAt = Date.now();
    // #527: upstream MERGES a partial update, so `amountOp` alone keeps the stored amount and
    // `amount` alone keeps the stored op. Whether the pair fits ('isbetween' takes a
    // { num1, num2 } range, every other op a number) therefore depends on the stored row when
    // only one of the two is supplied. The tool's own refinement covers both-supplied. Decided
    // and thrown BEFORE the non-retried write, so a refusal is never retried or swallowed. A
    // schedule that is not found falls through to upstream's own not-found error, unchanged.
    const patch = (fields ?? {}) as Record<string, unknown>;
    const hasAmount = patch.amount !== undefined;
    const hasOp = patch.amountOp !== undefined;
    if (hasAmount !== hasOp) {
      const schedules = await withConcurrency(() =>
        retry(() => rawGetSchedules() as Promise<Array<{ id?: string; amount?: unknown; amountOp?: unknown }>>, { retries: 2, backoffMs: 200 })
      );
      const stored = Array.isArray(schedules) ? schedules.find((sch) => sch?.id === id) : undefined;
      if (stored) {
        const op = hasOp ? patch.amountOp : stored.amountOp;
        const amount = hasAmount ? patch.amount : stored.amount;
        const message = amountOpMismatch(op, amount);
        if (message) {
          throw new OutOfRangeRefusal(
            `Schedule "${id}" was not updated: ${message} (stored amountOp ${JSON.stringify(stored.amountOp ?? null)}, stored amount ${JSON.stringify(stored.amount ?? null)}).`,
            JSON.stringify({ amountOp: op ?? null, amount: amount ?? null }),
          );
        }
      }
    }
    await assertScheduleLinksExist(patch);
    await withConcurrency(() => retry(() => rawUpdateSchedule(id, patch, resetNextDate) as Promise<void>, { retries: 0, backoffMs: 200, isRetryable: isRetryableError }));
    // #547: a payee or account cleared with null is stored as the literal string "null".
    await stripDeadScheduleConditions(id, unsetScheduleLinkFields(patch, 'update'), opStartedAt, 'update');
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}
/**
 * #376: the existence guard and the constraint-error translation moved here from
 * `src/tools/schedules_delete.ts`. The translation stays wrapped tightly around the delete
 * call so the message cannot regress into the raw SQLite text.
 */
export async function deleteSchedule(id: string): Promise<void> {
  observability.incrementToolCall('actual.schedules.delete').catch(() => {});
  return queueWriteOperation(async () => {
    const schedules = await withConcurrency(() =>
      retry(() => rawGetSchedules() as Promise<Array<{ id?: string }>>, { retries: 2, backoffMs: 200 })
    );
    if (!Array.isArray(schedules) || !schedules.some((sch) => sch?.id === id)) {
      throw new NotFoundRefusal('Schedule', id, 'actual_schedules_get');
    }
    try {
      await withConcurrency(() => retry(() => rawDeleteSchedule(id) as Promise<void>, { retries: 0, backoffMs: 200 }));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('NOT NULL constraint') || msg.includes('messages_crdt')) {
        throw new Error(constraintErrorMsg('Schedule', id, 'actual_schedules_get'));
      }
      throw err;
    }
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}
export async function setBudgetCarryover(month: string, categoryId: string, flag: boolean): Promise<void> {
  observability.incrementToolCall('actual.budgets.setCarryover').catch(() => {});
  return queueWriteOperation(async () => {
    // #771: upstream refuses an income category with its internal handler name
    // (`budget-set-carryover: category "<id>" is not an expense category`). Read first and refuse
    // in the caller's words; a race past this read still reaches upstream's own refusal.
    const categories = await withConcurrency(() =>
      retry(() => readDrainListing('categories', () => rawGetCategories() as Promise<Array<{ id?: string; name?: string; is_income?: boolean }>>), { retries: 2, backoffMs: 200 })
    );
    const category = Array.isArray(categories) ? categories.find((c) => c?.id === categoryId) : undefined;
    if (!category && Array.isArray(categories)) throw new NotFoundRefusal('Category', categoryId, 'actual_categories_get');
    if (category?.is_income) {
      throw new ConflictRefusal(`Category "${category.name ?? categoryId}" (${categoryId}) is an income category, and carryover applies only to expense categories. Nothing was written.`);
    }
    await withConcurrency(() => retry(() => rawSetBudgetCarryover(month, categoryId, flag) as Promise<void>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError }));
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}
/**
 * #357: forwards the two transfer arguments the published API documents.
 *
 * `closeAccount(id, transferAccountId?, transferCategoryId?)` is the documented
 * signature, and upstream throws `balance is non-zero: transferAccountId is required`
 * when an account with a balance is closed without one. This adapter used to pass the
 * id alone, so an account with a non-zero balance could not be closed through this
 * server at all: the caller was told to supply a parameter no tool accepted.
 *
 * Both remain OPTIONAL. A zero-balance account still closes with the id alone.
 */
/** What a close actually did, decided from observed state rather than from the call returning. */
export type CloseAccountOutcome =
  | { outcome: 'closed'; name?: string }
  | { outcome: 'removed'; name?: string }
  | { outcome: 'already-closed'; name?: string };

/**
 * #357, at the adapter layer since #371.
 *
 * Three upstream behaviours have to be handled together, because any one of them rewrites
 * this function:
 *
 *  (a) `closeAccount` opens with `if (!account || account.closed === 1) return;`, so an
 *      unknown id or an already-closed account did nothing and reported success.
 *  (b) `if (numTransactions === 0) await db.deleteAccount({id})`: an account with no
 *      transactions is TOMBSTONED, not closed, and cannot be reopened.
 *  (c) a non-zero balance throws `balance is non-zero: transferAccountId is required`, and
 *      the transfer arguments are documented but were not exposed until #357.
 *
 * Read, write and re-read share ONE `queueWriteOperation` cycle. A read-BEFORE is required
 * (unlike #347's pure verify-after) because (b) makes "absent afterwards" ambiguous: an
 * account deleted by the close and an id that never existed look identical from a single
 * post-read.
 *
 * WHY THIS LIVES HERE AND NOT IN THE TOOL. It was in the tool until #371. Keeping the read
 * and the write in one cycle does NOT require the raw api: this is the shape
 * `mergePayees` already used, and doing it here keeps `retry` on the reads, keeps ONE
 * observability call site, and leaves no unguarded `adapter.closeAccount` for a future
 * caller to reach for. The tool maps the outcome below onto its response wording.
 */
export async function closeAccount(
  id: string,
  transferAccountId?: string,
  transferCategoryId?: string,
): Promise<CloseAccountOutcome> {
  observability.incrementToolCall('actual.accounts.close').catch(() => {});
  return queueWriteOperation(async () => {
    const before = await withConcurrency(() =>
      retry(() => readDrainListing('accounts', () => rawGetAccounts() as Promise<Array<{ id?: string; name?: string; closed?: boolean; offbudget?: boolean }>>), { retries: 2, backoffMs: 200 })
    );
    const list = Array.isArray(before) ? before : [];
    const target = list.find((a) => a?.id === id);

    if (!target) {
      throw new Error(
        `Account "${id}" not found. Use actual_accounts_list to see the accounts that exist. ` +
          'Note that an account closed while it had no transactions was REMOVED by Actual, ' +
          'not closed, so it will not appear there.'
      );
    }

    if (target.closed === true) {
      // Idempotent and truthful: the requested state already holds, and the caller is told
      // that nothing changed rather than being implied a state change happened.
      return { outcome: 'already-closed' as const, name: target.name };
    }

    if (transferAccountId) {
      const destination = list.find((a) => a?.id === transferAccountId);
      if (!destination) {
        throw new Error(
          `Transfer destination account "${transferAccountId}" not found. Use ` +
            'actual_accounts_list to pick an account to move the remaining balance to.'
        );
      }
      if (destination.closed === true) {
        throw new Error(
          `Transfer destination account "${destination.name ?? transferAccountId}" is CLOSED, ` +
            'so the closing balance would be moved somewhere hidden from most views. Pick an ' +
            'open account, or reopen that one with actual_accounts_reopen first.'
        );
      }
    }

    if (transferAccountId) {
      const destination = list.find((a) => a?.id === transferAccountId)!;
      // #768: upstream writes the closing row only when the account's balance (the sum of EVERY
      // non-parent row, any date, so not rawGetAccountBalance, which stops at today) is non-zero.
      // Only then do the pairing rules below matter; a zero-balance close ignores both arguments.
      const { q } = (await import('@actual-app/api')) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
      const sum = (await withConcurrency(() =>
        retry(() => rawRunQuery(q('transactions').filter({ account: id }).calculate({ $sum: '$amount' })) as Promise<{ data?: unknown }>, { retries: 2, backoffMs: 200 })
      ))?.data;
      if (typeof sum === 'number' && sum !== 0) {
        // Actual clears the category of a closing row unless an on-budget account is closed into
        // an off-budget one (clearCategory and onInsert upstream), so only that pairing can keep
        // one, and it is the only pairing that needs one to stay inside the budget.
        const srcOn = target.offbudget !== true;
        const dstOn = destination.offbudget !== true;
        const srcName = target.name ?? id;
        const dstName = destination.name ?? transferAccountId;
        if (srcOn && !dstOn && !transferCategoryId) {
          throw new ConflictRefusal(
            `Closing "${srcName}" into the off-budget account "${dstName}" needs transferCategoryId: the closing transaction would otherwise leave the budget as an uncategorised outflow. Nothing was written.`
          );
        }
        if (transferCategoryId && !(srcOn && !dstOn)) {
          throw new ConflictRefusal(
            `transferCategoryId has no effect when closing "${srcName}" (${srcOn ? 'on-budget' : 'off-budget'}) into "${dstName}" (${dstOn ? 'on-budget' : 'off-budget'}): Actual keeps a category on the closing transaction only when an on-budget account is closed into an off-budget one. Omit it. Nothing was written.`
          );
        }
      }
    }

    if (transferCategoryId) {
      // #359's lesson applied to the only WRITE this path can add. Upstream forwards this id
      // straight into `transaction-add` unchecked, so a bogus value writes a "Closing
      // account" transaction carrying a category that does not exist, and syncs it.
      const categories = await withConcurrency(() =>
        retry(() => readDrainListing('categories', () => rawGetCategories() as Promise<Array<{ id?: string }>>), { retries: 2, backoffMs: 200 })
      );
      const known = Array.isArray(categories) && categories.some((c) => c?.id === transferCategoryId);
      if (!known) {
        throw new Error(
          `Transfer category "${transferCategoryId}" not found. Use actual_categories_get to ` +
            'pick a category for the closing transaction, or omit transferCategoryId to leave ' +
            'it uncategorised.'
        );
      }
    }

    try {
      // Non-idempotent: do not retry (#165).
      await withConcurrency(() => retry(() => rawCloseAccount(id, transferAccountId, transferCategoryId) as Promise<void>, { retries: 0, backoffMs: 200 }));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/balance is non-zero/i.test(msg)) {
        throw new Error(
          `Account "${target.name ?? id}" has a non-zero balance, so closing it requires ` +
            'transferAccountId: the id of the account to move the remaining balance to. ' +
            'Optionally pass transferCategoryId to categorise the balancing transaction. ' +
            'Use actual_accounts_list to pick a destination.'
        );
      }
      throw err;
    }

    const after = await withConcurrency(() =>
      retry(() => rawGetAccounts() as Promise<Array<{ id?: string; name?: string; closed?: boolean }>>, { retries: 2, backoffMs: 200 })
    );
    const survivor = (Array.isArray(after) ? after : []).find((a) => a?.id === id);

    if (!survivor) {
      // (b): upstream tombstoned a zero-transaction account instead of closing it.
      return { outcome: 'removed' as const, name: target.name };
    }
    if (survivor.closed !== true) {
      throw new Error(
        `Account "${survivor.name ?? id}" (${id}) is still open after the close. The call was ` +
          'accepted but had no effect; check the account state in Actual.'
      );
    }
    return { outcome: 'closed' as const, name: survivor.name };
  });
}
/**
 * #358, at the adapter layer since #371.
 *
 * Upstream `reopenAccount` is a bare `db.update('accounts', {id, closed: 0})`. `db.update`
 * does not run a SQL UPDATE: it sends CRDT messages, and the apply path INSERTs when the
 * row was absent. The accounts table has no NOT NULL columns and `tombstone` defaults to 0,
 * while `getAccounts()` filters `tombstone = 0`, so reopening an id that is not an account
 * CREATES a visible nameless account that syncs to every client.
 *
 * A pre-check is right here and was wrong in #347: there, the caller's intent ("make this
 * account not exist") could already be satisfied by an absent row, so refusing on absence
 * would have failed a complete request. Here the intent ("reopen this account") cannot be
 * satisfied by an absent row, and proceeding actively creates one.
 *
 * TWO DELIBERATE LIMITS, carried over from the tool-layer version so they are not
 * rediscovered as oversights.
 *
 * One `queueWriteOperation` keeps this read, write and re-read in a single api lock cycle.
 *
 * #378 CORRECTED WHAT THAT IS WORTH, and this paragraph used to say the opposite. It read:
 * "It does NOT serialise against other operations in the same batch: processWriteQueue
 * dispatches with Promise.allSettled, so operations queued in the same drain window
 * interleave at await points. The cycle excludes other SESSIONS, not batch siblings."
 * That was accurate, and it was a live hazard rather than a footnote: a same-drain delete of
 * the same account would let this guard's pre-read pass and the write proceed against a row
 * that no longer existed. The batch now dispatches SEQUENTIALLY in enqueue order, so the
 * cycle excludes batch siblings too. Restoring the concurrent dispatch reopens it, and
 * tests/unit/adapter_drain_listing_cache.test.js goes red across its create-then-update,
 * delete-then-update and ordering cases if you do. Not quoting a count on purpose: this
 * comment and its CLAUDE.md twin both drifted on one within this ticket.
 *
 * The not-found message covers both reasons an id can be missing (never existed, or removed
 * by a close while it had no transactions) rather than distinguishing them. `q().withDead()`
 * would tell them apart by reading tombstoned rows, at the cost of an extra query on the
 * failure path. Collapsing them was chosen because the message names both cases and the
 * remedy is the same either way.
 */
export type ReopenAccountOutcome = { outcome: 'reopened' | 'already-open'; name?: string };

export async function reopenAccount(id: string): Promise<ReopenAccountOutcome> {
  observability.incrementToolCall('actual.accounts.reopen').catch(() => {});
  return queueWriteOperation(async () => {
    const before = await withConcurrency(() =>
      retry(() => readDrainListing('accounts', () => rawGetAccounts() as Promise<Array<{ id?: string; name?: string; closed?: boolean }>>), { retries: 2, backoffMs: 200 })
    );
    const target = (Array.isArray(before) ? before : []).find((a) => a?.id === id);
    if (!target) {
      throw new Error(
        `Account "${id}" not found, so it cannot be reopened. Use actual_accounts_list to see ` +
          'the accounts that exist. If this account was closed while it had no transactions, ' +
          'Actual removed it rather than closing it, and it cannot be reopened: create a new ' +
          'one with actual_accounts_create.'
      );
    }

    // #369 item 5: an already-open account needs no write. Upstream `reopenAccount` is a
    // db.update, which in Actual means a CRDT MESSAGE that syncs to every other client, so
    // issuing it for a no-op is not free: it is sync traffic and a device-state bump for a
    // change nobody made. Reporting the non-change is also the taxonomy's rule 1 (the
    // requested end state already holds, so this is a SUCCESS naming what did not happen),
    // and it matches what closeAccount already does with `already-closed`.
    if (target.closed !== true) {
      return { outcome: 'already-open' as const, name: target.name };
    }

    await withConcurrency(() => retry(() => rawReopenAccount(id) as Promise<void>, { retries: 2, backoffMs: 200 }));

    const after = await withConcurrency(() =>
      retry(() => rawGetAccounts() as Promise<Array<{ id?: string; name?: string; closed?: boolean }>>, { retries: 2, backoffMs: 200 })
    );
    const survivor = (Array.isArray(after) ? after : []).find((a) => a?.id === id);
    if (!survivor) {
      throw new Error(`Account "${id}" disappeared while being reopened. Check the account state in Actual.`);
    }
    if (survivor.closed === true) {
      throw new Error(
        `Account "${survivor.name ?? id}" (${id}) is still closed after the reopen. The call ` +
          'was accepted but had no effect; check the account state in Actual.'
      );
    }
    return { outcome: 'reopened' as const, name: survivor.name };
  });
}
export async function getCategoryGroups(): Promise<unknown[]> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.category_groups.get').catch(() => {});
    const raw = await withConcurrency(() => retry(() => rawGetCategoryGroups() as Promise<unknown[]>, { retries: 2, backoffMs: 200 }));
    return Array.isArray(raw) ? raw : [];
  });
}
export async function createCategoryGroup(group: unknown): Promise<string> {
  observability.incrementToolCall('actual.category_groups.create').catch(() => {});
  return queueWriteOperation(async () => {
    const opStartedAt = Date.now();
    // #764: Actual counts only the FIRST income group toward the budget and a new group is appended
    // last, so a second income group would hold income the budget never counts. Refuse it first.
    if ((group as { is_income?: unknown } | null)?.is_income === true) {
      const existing = await withConcurrency(() =>
        retry(() => readDrainListing('categoryGroups', () => rawGetCategoryGroups() as Promise<Array<{ id?: string; name?: string; is_income?: boolean }>>), { retries: 2, backoffMs: 200 })
      );
      const income = Array.isArray(existing) ? existing.find((g) => g?.is_income === true) : undefined;
      if (income) {
        throw new ConflictRefusal(`Cannot create an income category group: this budget already has one ("${income.name ?? income.id}", ${income.id}), and Actual counts only the first income group toward the budget. Add income categories to that group instead.`);
      }
    }
    const raw = await withConcurrency(() => retry(() => rawCreateCategoryGroup(group) as Promise<string | { id?: string }>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError }));
    const id = normalizeToId(raw);
    // #764: upstream's api/category-group-create drops is_income, so set it with an update and verify it.
    if ((group as { is_income?: unknown } | null)?.is_income === true) {
      await ensureGroupIsIncome(id, String((group as { name?: unknown }).name ?? id), opStartedAt);
    }
    return id;
  });
}
async function ensureGroupIsIncome(id: string, name: string, opStartedAt: number): Promise<void> {
  // Neither message below contains a TRANSIENT_ERROR_PATTERNS substring ("timed out" included):
  // _shouldDropPoolOnError would drop the session's connection. Upstream causes stay in `cause`.
  const T = config.ACTUAL_OP_TIMEOUT_MS;
  const deadline = T > 0
    ? Math.min(Date.now() + SPLIT_VERIFY_TIMEOUT_MS, opStartedAt + Math.floor(T / 2))
    : Date.now() + SPLIT_VERIFY_TIMEOUT_MS;
  let cause: unknown;
  try {
    await withConcurrency(() => retry(() => rawUpdateCategoryGroup(id, { is_income: true }) as Promise<void>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError }));
    for (;;) {
      const groups = await withConcurrency(() => retry(() => rawGetCategoryGroups() as Promise<Array<{ id?: string; is_income?: boolean }>>, { retries: 2, backoffMs: 200 }));
      const row = (Array.isArray(groups) ? groups : []).find((g) => g?.id === id);
      if (row?.is_income === true) return;
      if (Date.now() >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, SPLIT_VERIFY_INTERVAL_MS));
    }
  } catch (err) {
    cause = err;
  }
  const base = `Category group "${name}" was not created as an income group (is_income could not be set).`;
  try {
    await withConcurrency(() => retry(() => rawDeleteCategoryGroup(id) as Promise<void>, { retries: 0, backoffMs: 200 }));
  } catch (delErr) {
    throw new Error(`${base} The group "${id}" EXISTS: delete it with actual_category_groups_delete.`, { cause: delErr });
  }
  throw new Error(`${base} Nothing was kept.`, { cause });
}
export async function updateCategoryGroup(id: string, fields: unknown): Promise<void> {
  observability.incrementToolCall('actual.category_groups.update').catch(() => {});
  return queueWriteOperation(async () => {
    // #378: this guard's pre-read is safe against a SIBLING operation in the same drain only
    // because the batch dispatches sequentially. It reads a listing memoised for this drain,
    // which the previous operation invalidated unless it declared it could not change it.
    // #360: `db.update` does not run a SQL UPDATE. It sends CRDT messages, and the apply
    // path INSERTs when the row was absent, so an unknown id CREATES a partial row rather
    // than matching nothing. Refuse first, the way updateTag and updateRule already do.
    // Called with no argument, upstream returns all groups including hidden ones, so a
    // hidden group is not misreported as missing (the same reason category_groups_delete
    // can rely on this listing).
    const groups = await withConcurrency(() =>
      retry(() => readDrainListing('categoryGroups', () => rawGetCategoryGroups() as Promise<Array<{ id?: string }>>), { retries: 2, backoffMs: 200 })
    );
    if (!(Array.isArray(groups) && groups.some((g) => g?.id === id))) {
      throw new NotFoundRefusal('Category group', id, 'actual_category_groups_get');
    }
    await withConcurrency(() => retry(() => rawUpdateCategoryGroup(id, fields) as Promise<void>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError }));
  });
}
/**
 * #376: the existence guard moved here from `src/tools/category_groups_delete.ts`. Same
 * reasoning as `deleteRule` above: the tool-layer version forwent `retry` on the read and
 * left this method reachable with no guard at all.
 */
export async function deleteCategoryGroup(id: string): Promise<void> {
  observability.incrementToolCall('actual.category_groups.delete').catch(() => {});
  return queueWriteOperation(async () => {
    const groups = await withConcurrency(() =>
      retry(() => readDrainListing('categoryGroups', () => rawGetCategoryGroups() as Promise<Array<{ id?: string }>>), { retries: 2, backoffMs: 200 })
    );
    if (!Array.isArray(groups) || !groups.some((g) => g?.id === id)) {
      throw new NotFoundRefusal('Category group', id, 'actual_category_groups_get');
    }
    // Non-idempotent: do not retry (#165).
    await withConcurrency(() => retry(() => rawDeleteCategoryGroup(id) as Promise<void>, { retries: 0, backoffMs: 200 }));
  });
}
/**
 * #356: bound what an error message echoes back. The caller supplies these ids, they end
 * up in the tool response AND in `logger.error` via actualToolsManager, and `mergeIds`
 * accepts up to 50 of them at 64 characters each. Naming a handful is enough to act on;
 * naming all of them is an unbounded echo of caller-controlled input.
 */
function summariseIds(ids: string[], limit = 5): string {
  const shown = ids.slice(0, limit).map((id) => (id.length > 64 ? `${id.slice(0, 64)}...` : id));
  const rest = ids.length - shown.length;
  return rest > 0 ? `${shown.join(', ')} (and ${rest} more)` : shown.join(', ');
}

/**
 * #356: merge, with the pre-flight it never had.
 *
 * Upstream `db.mergePayees` fails silently in two ways and throws unhelpfully in a
 * third:
 *
 *   if (payees[target].transfer_acct != null) { return; }          // silent no-op
 *   ids = ids.filter(id => payees[id].transfer_acct == null);      // sources dropped
 *
 * A transfer-payee target makes the whole call a no-op; transfer-payee sources are
 * dropped from the list without a word, while the tool still reported "merged N
 * payee(s)" using the length of its own INPUT. And an id that does not exist at all
 * is indexed straight off the map, so it surfaces as
 * `TypeError: Cannot read properties of undefined (reading 'transfer_acct')`.
 *
 * One `getPayees()` read inside this same write cycle answers all three. It returns the
 * de-duplicated ids it ACCEPTED for merge, which after those three refusals is the set
 * upstream will act on. Note what it is not: there is no post-write read here, unlike
 * close, reopen and hold, so a drop reason nobody has enumerated would still go unnoticed.
 */
export async function mergePayees(targetId: string, mergeIds: string[]): Promise<string[]> {
  observability.incrementToolCall('actual.payees.merge').catch(() => {});
  return queueWriteOperation(async () => {
    const payees = await withConcurrency(() =>
      retry(() => readDrainListing('payees', () => rawGetPayees() as Promise<Array<{ id: string; name?: string; transfer_acct?: string | null }>>), { retries: 2, backoffMs: 200 })
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const byId = new Map((payees as any[]).map((p: any) => [p.id, p]));

    const target = byId.get(targetId);
    if (!target) {
      throw new Error(
        `Payee "${targetId}" not found. Use actual_payees_get to list available payees.`
      );
    }
    if (target.transfer_acct) {
      throw new Error(
        `Target payee "${target.name ?? targetId}" is a TRANSFER payee and cannot be merged ` +
          'into. Actual silently ignores such a merge. Pick a normal payee as the target.'
      );
    }

    const missing = mergeIds.filter((id) => !byId.has(id));
    if (missing.length > 0) {
      throw new Error(
        `Payee(s) not found: ${summariseIds(missing)}. Use actual_payees_get to list available payees.`
      );
    }
    const transfers = mergeIds.filter((id) => byId.get(id)?.transfer_acct);
    if (transfers.length > 0) {
      const names = transfers.map((id) => String(byId.get(id)?.name ?? id));
      throw new Error(
        `Cannot merge TRANSFER payee(s): ${summariseIds(names)}. They belong to accounts of the ` +
          'same name, and Actual silently drops them from a merge rather than merging them. ' +
          'Remove them from mergeIds, or delete the account with actual_accounts_delete.'
      );
    }
    if (mergeIds.includes(targetId)) {
      throw new Error(
        `Payee "${targetId}" appears as both the merge target and a merge source.`
      );
    }

    // De-duplicate before reporting, or `['p','p']` claims two merges for one. The whole
    // point of returning ids is that the count describes what happened.
    const unique = [...new Set(mergeIds)];

    // Non-idempotent: do not retry (#165). A second merge against an
    // already-removed source payee can corrupt merge state or mislead.
    await withConcurrency(() => retry(() => rawMergePayees(targetId, unique) as Promise<void>, { retries: 0, backoffMs: 200 }));
    return unique;
  });
}
/**
 * Does a serialized Actual rule reference this payee? The payee id lives INSIDE a
 * condition or action whose `field` is 'payee': as `value` (op 'is'/'isNot') or as
 * a member of `value` (op 'oneOf', an array). A serialized rule has NO top-level
 * `payee_id` column, so the original BUG-3 post-filter (`r.payee_id === payeeId`)
 * matched nothing and made actual_payee_rules_get always return empty. This mirrors
 * `@actual-app/api`'s own getRulesForPayee, which scans payee-typed ids in the rule.
 */
export function ruleReferencesPayee(rule: unknown, payeeId: string): boolean {
  const r = rule as { conditions?: unknown; actions?: unknown };
  const clauses = [
    ...(Array.isArray(r?.conditions) ? r.conditions : []),
    ...(Array.isArray(r?.actions) ? r.actions : []),
  ] as Array<{ field?: unknown; value?: unknown }>;
  return clauses.some((c) => {
    if (c?.field !== 'payee') return false;
    return Array.isArray(c.value) ? c.value.includes(payeeId) : c?.value === payeeId;
  });
}
export async function getPayeeRules(payeeId: string): Promise<unknown[]> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.payees.getPayeeRules').catch(() => {});
    const allRules = await withConcurrency(() => retry(() => rawGetPayeeRules(payeeId) as Promise<unknown[]>, { retries: 2, backoffMs: 200 }));
    if (!Array.isArray(allRules)) return [];
    // Defensive narrowing to the requested payee. @actual-app/api already scopes
    // payee-rules-get to the id; the filter must use the real rule shape (payee
    // referenced in a condition/action), NOT a nonexistent `payee_id` column.
    const filtered = allRules.filter((r) => ruleReferencesPayee(r, payeeId));
    // Upstream already scopes to the payee, so this filter should be a no-op. If it
    // ever drops rows, the serialized rule shape has drifted and the predicate is now
    // silently under-matching: exactly the failure class that made #284 return empty
    // for months. Surface it instead of hiding it.
    if (filtered.length !== allRules.length) {
      logger.debug('[ADAPTER] getPayeeRules post-filter dropped rows; rule shape may have drifted', {
        payeeId, upstream: allRules.length, kept: filtered.length,
      });
    }
    return filtered;
  });
}
/** One item of `setBudgetBatch`. At least one of `amount` / `carryover` is set (the tool's schema enforces it). */
export interface BudgetBatchItem {
  month: string;
  categoryId: string;
  amount?: number;
  carryover?: boolean;
}
export interface BudgetBatchSucceeded { index: number; month: string; categoryId: string }
export interface BudgetBatchFailed extends BudgetBatchSucceeded { error: string }
export interface BudgetBatchResult { succeeded: BudgetBatchSucceeded[]; failed: BudgetBatchFailed[] }

/** Error recorded for every item the cooperative deadline stopped before it was written. */
export const BUDGET_BATCH_DEADLINE_ERROR = 'not attempted: batch time budget exhausted';
/** Fraction of ACTUAL_OP_TIMEOUT_MS the item loop may consume; the rest is left for the trailing sync. */
const BUDGET_BATCH_DEADLINE_FRACTION = 0.75;

/**
 * #516: set budget amounts and/or carryover flags for many (month, category) pairs in ONE
 * write cycle, with a verdict per item. NOT atomic and no rollback: items applied before a
 * failure stay applied.
 *
 * NO `batchBudgetUpdates` BRACKET (#539). Each raw write is awaited on its own. Outside a
 * bracket upstream applies the write (`_sendMessages` then `applyMessages`) before the call
 * returns and rethrows an apply failure (read from the shipped upstream source, not verified by
 * a read-back), so `succeeded` means the write call returned without error and a failed
 * apply lands on that item's verdict. Under the bracket (#516 to #539) upstream applied the
 * queued writes AFTER `batch-budget-end` returned, on a promise it never awaits, so an apply
 * failure was an unhandled rejection that exited the server after we had reported success. The
 * cost is one apply per write instead of one per batch; the server sync is a debounced timer
 * (`scheduleFullSync`), so it still runs once, except under NODE_ENV=test where upstream syncs on
 * every write. Do not reintroduce the bracket (a unit test guards this).
 *
 * TWO PHASES inside one `queueWriteOperation`:
 *  1. Before any write: read the categories listing and the budget months ONCE each, then
 *     decide a typed refusal per item. The guards apply to EVERY item, a carryover-only item
 *     included, because upstream `api/budget-set-amount` validates neither category nor month
 *     (it INSERTs an orphan `<month>-<category>` row) and the two fields should refuse alike.
 *  2. Raw writes for the items that passed, each caught per item so one failure does not lose
 *     the other verdicts. Only `raw*` calls run here: an `adapter.*` call would nest the api
 *     lock and deadlock.
 *
 * INCOME CATEGORIES (maintainer decision): a carryover item whose category is an income
 * category is refused in phase 1. Upstream `api/budget-set-carryover` rejects income
 * categories too, but only AFTER an amount written for the same item has landed, so without
 * this check an item setting both would half-apply. Upstream's own rejection stays as a
 * backstop and is reported per item.
 *
 * RETRY: none. A refusal must never replay, an apply failure is deterministic, a retry would
 * spend the deadline, and infrastructure errors abort the batch instead; the client re-reads
 * (`actual_budgets_get_month`) and retries.
 *
 * COOPERATIVE DEADLINE. The whole operation runs under one `withOpTimeout`, a `Promise.race`
 * that cannot cancel the callback, so an abandoned loop would keep writing after the caller was
 * told it timed out (as in `createRulesBatch`). So the loop checks, before each item write, the
 * time since this operation started against 75% of ACTUAL_OP_TIMEOUT_MS (skipped when it is 0,
 * the documented "no bound" setting) and stops writing once it is exceeded; the remaining items
 * go to `failed`. The 25% left over covers the drain's trailing sync.
 * WHY NOT `queueWriteOperation`'s `timeoutMs` option: it would LENGTHEN the hold on the
 * process-global api lock, and it still would not stop an abandoned loop from writing.
 *
 * `preservesListings` claim is safe: only raw budget amount and carryover writes run here.
 */
export async function setBudgetBatch(items: BudgetBatchItem[]): Promise<BudgetBatchResult> {
  observability.incrementToolCall('actual.budgets.setBatch').catch(() => {});
  return queueWriteOperation(async () => {
    const startedAt = Date.now();
    const succeeded: BudgetBatchSucceeded[] = [];
    const failed: BudgetBatchFailed[] = [];

    // Phase 1: reads, then refusal decisions. Both reads happen BEFORE the first write.
    const categories = await withConcurrency(() =>
      retry(() => readDrainListing('categories', () => rawGetCategories() as Promise<Array<{ id: string; name?: string; is_income?: boolean }>>), { retries: 2, backoffMs: 200 })
    );
    const categoryById = new Map<string, { id: string; name?: string; is_income?: boolean }>();
    for (const c of categories as Array<{ id: string; name?: string; is_income?: boolean }>) categoryById.set(c.id, c);
    const months = await withConcurrency(() =>
      retry(() => rawGetBudgetMonths() as Promise<string[]>, { retries: 2, backoffMs: 200 })
    );
    const monthKnown = Array.isArray(months) && months.length > 0;
    // #759: whether the budget is a tracking budget, read lazily and once per call, only when an
    // income item carries an amount (an envelope budget has no cell for it, a tracking one does).
    let trackingBudget: boolean | undefined;
    const isTracking = async (): Promise<boolean> => {
      if (trackingBudget === undefined) {
        const budgetMonth = await withConcurrency(() =>
          retry(() => rawGetBudgetMonth(months[0]) as Promise<unknown>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError })
        );
        trackingBudget = isTrackingBudgetMonth(budgetMonth);
      }
      return trackingBudget;
    };

    const toWrite: Array<{ index: number; item: BudgetBatchItem }> = [];
    for (const [index, item] of items.entries()) {
      let refusal: Error | null = null;
      const category = categoryById.get(item.categoryId);
      if (!category) {
        refusal = new NotFoundRefusal('Category', String(item.categoryId), 'actual_categories_get');
      } else if (monthKnown && !months.includes(String(item.month))) {
        refusal = new OutOfRangeRefusal(
          `Month "${item.month}" is outside this budget's range, which runs from ${months[0]} to ` +
            `${months[months.length - 1]}. Use actual_budgets_get_months to see the months you can budget to.`,
          String(item.month),
        );
      } else if (item.carryover !== undefined && category.is_income) {
        refusal = new OutOfRangeRefusal(
          `Category "${item.categoryId}" is an income category, which cannot carry over. ` +
            'Nothing was written for this item.',
          String(item.categoryId),
        );
      } else if (monthKnown && item.amount !== undefined && category.is_income && !(await isTracking())) {
        refusal = incomeSetAmountRefusal(category);
      }
      if (refusal) failed.push({ index, month: item.month, categoryId: item.categoryId, error: refusal.message });
      else toWrite.push({ index, item });
    }

    // Phase 2: raw writes only, each awaited on its own (no bracket, see #539 above).
    const deadlineMs = config.ACTUAL_OP_TIMEOUT_MS > 0 ? config.ACTUAL_OP_TIMEOUT_MS * BUDGET_BATCH_DEADLINE_FRACTION : 0;
    for (const { index, item } of toWrite) {
      const ref = { index, month: item.month, categoryId: item.categoryId };
      if (deadlineMs > 0 && Date.now() - startedAt > deadlineMs) {
        failed.push({ ...ref, error: BUDGET_BATCH_DEADLINE_ERROR });
        continue;
      }
      let amountWritten = false;
      try {
        if (item.amount !== undefined) {
          await withConcurrency(() => rawSetBudgetAmount(item.month, item.categoryId, item.amount) as Promise<void>);
          amountWritten = true;
        }
        if (item.carryover !== undefined) {
          await withConcurrency(() => rawSetBudgetCarryover(item.month, item.categoryId, item.carryover) as Promise<void>);
        }
        succeeded.push(ref);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        // Infrastructure errors stop the batch (see abortBatchOnInfrastructureError).
        abortBatchOnInfrastructureError(error, {
          label: 'Budget',
          appliedCount: succeeded.length,
          total: items.length,
          applied: succeeded.map((x) => x.index).join(', '),
          message: msg,
          readBackTool: 'actual_budgets_get_month',
        });
        failed.push({ ...ref, error: amountWritten ? `amount was applied, then the carryover failed: ${msg}` : msg });
      }
    }

    succeeded.sort((a, b) => a.index - b.index);
    failed.sort((a, b) => a.index - b.index);
    return { succeeded, failed };
  }, { preservesListings: ['accounts', 'categories', 'categoryGroups', 'payees'] });
}
/**
 * #355: RETURNS the upstream verdict instead of discarding it.
 *
 * Upstream `holdForNextMonth` (loot-core/src/server/budget/actions.ts) returns a
 * BOOLEAN: `true` when it buffered the amount, `false` when the month's To Budget
 * is not positive and it held nothing. It does not throw in the second case. The
 * published reference documents the method as `Promise<null>`, which is why the
 * value was being thrown away here and the tool reported success for a hold that
 * never happened (CWE-252, unchecked return value).
 *
 * `undefined` is deliberately NOT treated as a refusal: an older or future build
 * that returns nothing must keep working. Only an explicit `false` is a verdict.
 */
/**
 * #355, at the adapter layer since #371.
 *
 * Upstream has TWO ways of doing less than asked, and only one of them is a boolean:
 *
 *   holdForNextMonth:    if (toBudget > 0) { ...; return true; } return false;
 *   calcBufferedAmount:  amount = Math.min(Math.max(amount, -buffered), Math.max(toBudget, 0));
 *
 * So `false` means nothing was held, and `true` can still mean a PARTIAL hold: ask for
 * 100.00 with 30.00 left to budget and 30.00 is held, silently. Reading `forNextMonth`
 * before and after settles both from observed state, which is the #347 principle and is
 * strictly better than trusting either return value.
 *
 * Returns the amount ACTUALLY held. The caller compares it with what it requested.
 */
export async function holdBudgetForNextMonth(month: string, amount: number): Promise<number> {
  observability.incrementToolCall('actual.budgets.holdForNextMonth').catch(() => {});
  return queueWriteOperation(async () => {
    // `isRetryable` matters here, unlike most read sites: upstream's `api/budget-month` opens
    // with `validateMonth` and throws for an out-of-range month. Without a classifier,
    // retry() retries EVERY rejection (see retry.ts), so a deterministic domain error would
    // cost three upstream calls and 600ms of sleeping inside the api mutex, against the one
    // withOpTimeout budget this whole callback shares. #177 doctrine: domain errors are
    // terminal.
    const before = await withConcurrency(() =>
      retry(() => rawGetBudgetMonth(month) as Promise<{ forNextMonth?: number } | null>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError })
    );
    const heldBefore = Number(before?.forNextMonth ?? 0);

    // Non-idempotent: do not retry (#165). `calcBufferedAmount` is ADDITIVE
    // (`return buffered + amount`), so a second attempt after a committed first does not
    // re-set the buffer, it adds to it.
    await withConcurrency(() => retry(() => rawHoldBudgetForNextMonth(month, amount) as Promise<boolean | void>, { retries: 0, backoffMs: 200 }));

    const after = await withConcurrency(() =>
      retry(() => rawGetBudgetMonth(month) as Promise<{ forNextMonth?: number } | null>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError })
    );
    return Number(after?.forNextMonth ?? 0) - heldBefore;
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}
export async function resetBudgetHold(month: string): Promise<void> {
  observability.incrementToolCall('actual.budgets.resetHold').catch(() => {});
  return queueWriteOperation(async () => {
    await withConcurrency(() => retry(() => rawResetBudgetHold(month) as Promise<void>, { retries: 2, backoffMs: 200 }));
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}
/**
 * #561: an empty result whose category.name, payee.name or account.name condition names no
 * existing entity gains a sibling `hint` naming the value and the query that lists the exact
 * names. Runs INSIDE runQuery's withActualApi session: raw reads only, never `adapter.*` (the api
 * lock is not reentrant). Each lookup is a `q()` filter object carrying the main query's own
 * operator and value, so the value never reaches a query string. A non-empty result, or one with
 * no name condition, is returned untouched with no lookup; a failed lookup drops the hint rather
 * than failing a query that succeeded.
 */
async function withEmptyResultHint(result: unknown, query: any, q: any): Promise<unknown> {
  // Upstream answers `{ data }`; a bare array is tolerated the way getFinancialAnalysisSnapshot does.
  const rows = (r: unknown): unknown[] | undefined =>
    Array.isArray(r) ? r : Array.isArray((r as { data?: unknown } | null)?.data) ? (r as { data: unknown[] }).data : undefined;
  const data = rows(result);
  if (!data || data.length > 0) return result;
  const lookups = nameConditionLookups(query.serialize?.().filterExpressions ?? []);
  if (lookups.length === 0) return result;
  try {
    const lines: string[] = [];
    for (const lookup of lookups) {
      const found = await withConcurrency(() =>
        rawRunQuery(lookup.inValues
          ? q(lookup.table).filter({ name: lookup.nameFilter }).select(['name'])
          : q(lookup.table).filter({ name: lookup.nameFilter }).select(['name']).limit(1)) as Promise<unknown>,
      );
      const names = (rows(found) ?? []).map((row) => String((row as { name?: unknown } | null)?.name ?? ''));
      lines.push(...nameConditionHintLines(lookup, names));
    }
    if (lines.length === 0) return result;
    const hint = lines.join('\n');
    return Array.isArray(result) ? { data: result, hint } : { ...(result as object), hint };
  } catch (err) {
    logger.warn('[ADAPTER] Empty-result name lookup failed; returning the result without a hint', errorLogFields(err));
    return result;
  }
}

export async function runQuery(queryString: string | any): Promise<unknown> {
  try {
    return await withActualApi(async () => {
      observability.incrementToolCall('actual.query.run').catch(() => {});
      
      try {
        // Import validation utilities
        const { validateQuery, formatValidationErrors } = await import('./query-validator.js');
        
        // The Actual Budget runQuery expects an ActualQL query object with serialize() method
        // Import the q builder dynamically
        const api = await import('@actual-app/api');
        const q = (api as any).q;
      
      if (!q) {
        throw new Error('ActualQL query builder not available. Ensure @actual-app/api is properly installed and the budget is loaded.');
      }
      
      // If already a serialized query object, use it directly
      if (typeof queryString === 'object' && queryString !== null) {
        try {
          return await withConcurrency(async () => {
            try {
              return await rawRunQuery(queryString) as Promise<unknown>;
            } catch (err: any) {
              // Catch errors from the query execution to prevent unhandled rejections
              const msg = err?.message || String(err);
              logger.error('[ADAPTER] Query execution error', errorLogFields(err)); // #559: msg can quote the query
              if (msg.includes('does not exist in table') || msg.includes('Field') || msg.includes('does not exist')) {
                throw new Error(`Invalid field in query: ${msg}`);
              }
              throw err;
            }
          });
        } catch (error: any) {
          // #452 review: `cause` preserves the ORIGINAL error, so an init-failure BRAND survives
          // the rewrap. Without it, actual_query_run reported a failed connection as
          // "Query execution failed: <raw upstream text>" and stdio could not recognise it,
          // silently exempting this tool from the fix.
          throw new Error(`Query execution failed: ${error.message}`, { cause: error });
        }
      }
    
    const trimmed = queryString.trim();
    let query;
    let hasWhereClause = false;   // #561: only a parsed SQL WHERE can carry a name condition
    
    // Check for GraphQL-like query syntax: query Name { table(...) { fields } }
    const graphqlMatch = trimmed.match(/^query\s+\w+\s*\{\s*(\w+)\s*\(([^)]*)\)\s*\{([^}]+)\}\s*\}$/is);
    
    if (graphqlMatch) {
      const [, tableName, argsStr, fieldsStr] = graphqlMatch;
      query = q(tableName);
      
      // Parse arguments (e.g., startDate: "2025-06-01", endDate: "2025-11-30")
      if (argsStr.trim()) {
        const args = argsStr.split(',').map((a: string) => a.trim());
        for (const arg of args) {
          const argMatch = arg.match(/^(\w+):\s*"([^"]+)"$/);
          if (argMatch) {
            const [, key, value] = argMatch;
            // Map GraphQL args to ActualQL filters
            if (key === 'startDate') {
              query = query.filter({ date: { $gte: value } });
            } else if (key === 'endDate') {
              query = query.filter({ date: { $lte: value } });
            } else {
              // Generic filter for other args
              query = query.filter({ [key]: value });
            }
          }
        }
      }
      
      // Parse fields (including nested objects like account { id name })
      const fieldNames = [];
      const nestedFieldPattern = /(\w+)\s*\{[^}]+\}/g;
      const simpleFields = fieldsStr.replace(nestedFieldPattern, '').split(/\s+/).filter((f: string) => f.trim());
      fieldNames.push(...simpleFields.map((f: string) => f.trim()));
      
      // Extract nested field names (e.g., account, payee, category)
      let nestedMatch;
      while ((nestedMatch = nestedFieldPattern.exec(fieldsStr)) !== null) {
        fieldNames.push(nestedMatch[1]);
      }
      
      if (fieldNames.length > 0) {
        query = query.select(fieldNames);
      }
    } else {
      // Enhanced SQL-like parsing supporting WHERE, ORDER BY, and LIMIT
      // Pattern: SELECT [fields] FROM table [WHERE conditions] [ORDER BY field ASC|DESC] [LIMIT n]
      const sqlMatch = trimmed.match(/^SELECT\s+(.+?)\s+FROM\s+(\w+)(?:\s+WHERE\s+(.+?))?(?:\s+ORDER\s+BY\s+(\w+)(?:\s+(ASC|DESC))?)?(?:\s+LIMIT\s+(\d+))?$/is);
      
      if (sqlMatch) {
        const [, fields, tableName, whereClause, orderField, orderDir, limitStr] = sqlMatch;
        
        // ✅ VALIDATE QUERY BEFORE EXECUTION
        const validation = validateQuery(trimmed);
        if (!validation.valid) {
          const errorMsg = formatValidationErrors(validation);
          throw new Error(`Invalid SQL query:\n${errorMsg}\n\nQuery: "${trimmed}"`);
        }
        
        query = q(tableName);
        
        // Apply SELECT fields (if not *)
        if (fields.trim() !== '*') {
          // Strip SQL aliases (AS alias_name) since ActualQL doesn't support them
          const fieldList = fields.split(',').map((f: string) => {
            const field = f.trim();
            // Remove "AS alias" part if present (case-insensitive)
            return field.replace(/\s+AS\s+\w+$/i, '').trim();
          });
          query = query.select(fieldList);
        }
        
        // Apply WHERE conditions. tableName is passed so parseWhereClause can resolve column
        // types and coerce boolean literals to real booleans (#420).
        if (whereClause) {
          query = parseWhereClause(query, whereClause, tableName);
          hasWhereClause = true;
        }
        
        // Apply ORDER BY
        if (orderField) {
          query = query.orderBy({ [orderField]: orderDir?.toUpperCase() === 'DESC' ? 'desc' : 'asc' });
        }
        
        // Apply LIMIT
        if (limitStr) {
          query = query.limit(parseInt(limitStr));
        }
      } else {
        // Assume it's just a table name
        query = q(trimmed);
      }
    }
    
    try {
      const result = await withConcurrency(async () => {
        try {
          return await rawRunQuery(query) as Promise<unknown>;
        } catch (err: any) {
          // Catch errors from the query execution to prevent unhandled rejections
          const msg = err?.message || String(err);
          logger.error('[ADAPTER] Query execution error', errorLogFields(err)); // #559: msg can quote the query
          if (msg.includes('does not exist in table') || msg.includes('Field') || msg.includes('does not exist')) {
            throw new Error(`Invalid field in query: ${msg}`);
          }
          throw err;
        }
      });
      return hasWhereClause ? await withEmptyResultHint(result, query, q) : result;
    } catch (error: any) {
      // Enhance error messages with helpful context
      const errorMsg = error?.message || String(error);
      
      // If the error already contains formatted validation errors (with suggestions), preserve them
      if (errorMsg.includes('Invalid SQL query:') && (errorMsg.includes('Available fields:') || errorMsg.includes('Available tables:'))) {
        throw error; // Re-throw the well-formatted validation error as-is
      }
      
      if (errorMsg.includes('does not exist in the schema') || errorMsg.includes('Invalid field in query') || errorMsg.includes('does not exist in table')) {
        throw new Error(`Table or field does not exist. Query: "${trimmed}". Available tables: transactions, accounts, categories, payees, category_groups, schedules, rules. Use dot notation for joins (e.g., payee.name, category.name). Original error: ${errorMsg}`);
      }
      
      // Re-throw with original error if no specific handling
      throw error;
    }
    } catch (error: any) {
      // Outer catch for query parsing errors
      const errorMsg = error?.message || String(error);
      
      if (errorMsg.includes('tableName') || errorMsg.includes('expandStar') || errorMsg.includes('Cannot read properties of undefined')) {
        throw new Error(`SQL query could not be translated for the query engine. Supported shape: SELECT fields FROM table [WHERE ...] [ORDER BY one column] [LIMIT n]. Error: ${errorMsg}`);
      }
      
      throw error;
    }
  });
  } catch (error: any) {
    // Top-level catch to ensure no unhandled rejections escape
    const errorMsg = error?.message || String(error);
    // The message can embed the whole query (#559); the client still receives it below.
    logger.error('[ADAPTER] Query execution failed', errorLogFields(error));
    
    // If the error already contains formatted validation errors with suggestions, preserve them
    if (errorMsg.includes('Invalid SQL query:') && (errorMsg.includes('Available fields:') || errorMsg.includes('Available tables:'))) {
      throw error; // Re-throw the well-formatted validation error without wrapping
    }
    
    throw new Error(`Query execution failed: ${errorMsg}`, { cause: error });   // #452: keep the brand
  }
}

/**
 * #424: one read snapshot for the deterministic financial-analysis tools. Runs a fixed set of
 * ActualQL reads inside ONE withActualApi session (not N+1): the in-range transactions with splits
 * GROUPED (so a split reduces to its children exactly once), plus the account/category/group/payee
 * listings the tool needs to resolve filters and label groups. Transfer counterparts are always
 * fetched: account-flow (#425) names the funding account from them, and the grouped aggregate (#884,
 * classifyForAggregate) needs them to see that a categorized leg's other side is off budget. The
 * account-flow tool also asks for opening/closing balances.
 *
 * Original query shapes by @maxvanweenen (PR #399).
 */
export async function getFinancialAnalysisSnapshot(params: {
  startDate: string;
  endDate: string;
  balanceAccountIds?: string[];
}): Promise<FinancialAnalysisSnapshot> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.financialAnalysis.snapshot').catch(() => {});
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { q } = (await import('@actual-app/api')) as any;
    const queryData = async <T>(query: unknown): Promise<T[]> => {
      const response = await withConcurrency(() =>
        retry(() => rawRunQuery(query) as Promise<{ data?: T[] } | T[]>, { retries: 2, backoffMs: 200 }),
      );
      if (Array.isArray(response)) return response;
      return Array.isArray(response?.data) ? response.data : [];
    };

    const transactions = await queryData<AnalysisTransaction>(
      q('transactions')
        .options({ splits: 'grouped' })
        .filter({ $and: [{ date: { $gte: params.startDate } }, { date: { $lte: params.endDate } }] })
        .select('*'),
    );
    const accounts = await queryData<AnalysisAccount>(
      q('accounts').select(['id', 'name', 'offbudget', 'closed']),
    );
    const categories = await queryData<AnalysisCategory>(
      q('categories').select(['id', 'name', 'is_income', 'group']),
    );
    const categoryGroups = await queryData<AnalysisCategoryGroup>(
      q('category_groups').options({ categories: 'none' }).select(['id', 'name', 'is_income']),
    );
    const payees = await queryData<AnalysisPayee>(
      q('payees').select(['id', 'name', 'transfer_acct']),
    );

    // #425: the transfer counterparts (the OTHER leg of each transfer), so account-flow can name the
    // funding account. splits:'all' here (not inline/grouped) so a split transfer leg is still seen.
    const transferIds = [...new Set(
      transactions.flatMap(t => [t, ...(t.subtransactions ?? [])])
        .map(t => t.transfer_id)
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    )];
    const transferCounterparts = transferIds.length > 0
      ? await queryData<AnalysisTransaction>(
          q('transactions').options({ splits: 'all' }).filter({ id: { $oneof: transferIds } }).select('*'),
        )
      : [];

    // #425: opening (strictly before startDate) and closing (through endDate) balances for the
    // selected accounts. splits:'inline' expands a split to its children so each posting is summed
    // ONCE; splits:'all' would double-count a split parent plus its children and break reconciliation.
    const openingBalances: Record<string, number> = {};
    const closingBalances: Record<string, number> = {};
    const balanceAccountIds = params.balanceAccountIds ?? [];
    if (balanceAccountIds.length > 0) {
      const openingRows = await queryData<{ account: string; balance: number }>(
        q('transactions').options({ splits: 'inline' })
          .filter({ $and: [{ account: { $oneof: balanceAccountIds } }, { date: { $lt: params.startDate } }] })
          .groupBy('account').select(['account', { balance: { $sum: '$amount' } }]),
      );
      const closingRows = await queryData<{ account: string; balance: number }>(
        q('transactions').options({ splits: 'inline' })
          .filter({ $and: [{ account: { $oneof: balanceAccountIds } }, { date: { $lte: params.endDate } }] })
          .groupBy('account').select(['account', { balance: { $sum: '$amount' } }]),
      );
      for (const id of balanceAccountIds) { openingBalances[id] = 0; closingBalances[id] = 0; }
      for (const row of openingRows) openingBalances[row.account] = row.balance ?? 0;
      for (const row of closingRows) closingBalances[row.account] = row.balance ?? 0;
    }

    return { transactions, transferCounterparts, accounts, categories, categoryGroups, payees, openingBalances, closingBalances };
  });
}

// WHERE-clause translation extracted to ./actual-adapter/query.ts (#166).
// Imported for internal use by runQuery and re-exported (unit-tested directly).
import { parseWhereClause, nameConditionLookups, nameConditionHintLines } from './actual-adapter/query.js';
export { parseWhereClause };
/**
 * What `api.runBankSync` resolves with since @actual-app/api 26.11.0 (#548): transaction ids,
 * transaction ids and account ids. Declared here because the upstream type lives in
 * `@actual-app/core`, which tsconfig redirects to the do-not-modify stub in `types/`.
 * `updatedAccounts` lists only accounts that received NEW transactions; `matchedTransactions`
 * are existing transactions the sync reconciled, not new ones.
 */
export interface BankSyncReport {
  newTransactions: string[];
  matchedTransactions: string[];
  updatedAccounts: string[];
}

function normaliseBankSyncReport(raw: unknown): BankSyncReport {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
  return {
    newTransactions: list(r.newTransactions),
    matchedTransactions: list(r.matchedTransactions),
    updatedAccounts: list(r.updatedAccounts),
  };
}

const BANK_SYNC_SETUP_HINT =
  'To use bank sync, link your account(s) with a supported provider (GoCardless or SimpleFIN) in the Actual Budget UI. ' +
  'See https://actualbudget.org/docs/advanced/bank-sync for setup instructions.';

export async function runBankSync(accountId?: string): Promise<BankSyncReport> {
  try {
    // #548: a write, so the import and the bank_sync_status row reach the server. In pooled
    // mode withActualApiWrite pushes once after a RESOLVED sync and never in a rejection path;
    // on the fallback (init/op/shutdown) path, shutdown still syncs whatever a partial
    // all-accounts run imported before it failed. Not queueWriteOperation: bank sync is one
    // upstream call that can run for minutes, and must not share a drain with other writes.
    // #619: bounded by its own ACTUAL_BANK_SYNC_TIMEOUT_MS (passed at the end of this call),
    // because the provider is legitimately slower than the general operation bound.
    return await withActualApiWrite(async () => {
      observability.incrementToolCall('actual.bank.sync').catch(() => {});
      // Bank sync must NOT be retried: retrying could import duplicate transactions.
      // Pass { accountId } for a specific account, or {} to sync all linked accounts.
      const args = accountId != null ? { accountId } : {};

      // Pre-check: upstream resolves silently for a local account and skips a closed one,
      // which would read as an empty but successful sync. Refusals are typed (#377).
      if (accountId != null) {
        const { data: acctRows } = await rawRunQuery(
          (api as any).q('accounts')
            .select(['account_sync_source', 'account_id', 'name', 'closed'])
            .filter({ id: accountId, tombstone: false })
        ) as { data: Array<{ account_sync_source: string | null; account_id: string | null; name: string; closed: boolean | number }> };

        const acct = acctRows?.[0];
        if (!acct) {
          // Only reachable on a race: the tool resolves the id with verifyExists first (#388).
          throw new NotFoundRefusal('Account', accountId, 'actual_accounts_list');
        }
        if (!acct.account_sync_source) {
          throw new OutOfRangeRefusal(
            `Bank sync failed: Account "${acct.name}" is a local account, not configured for bank sync. ${BANK_SYNC_SETUP_HINT}`,
            accountId,
          );
        }
        if (acct.closed) {
          throw new OutOfRangeRefusal(
            `Bank sync failed: Account "${acct.name}" is closed; Actual skips closed accounts in bank sync. Reopen it in Actual to sync it.`,
            accountId,
          );
        }
        // Upstream also skips an account without a provider account id (and one without a bank
        // row, which AQL does not expose, so that rarer half-link still reads as an empty sync).
        if (!acct.account_id) {
          throw new OutOfRangeRefusal(
            `Bank sync failed: Account "${acct.name}" has a ${acct.account_sync_source} link with no provider account; Actual skips it in bank sync. Re-link it in the Actual Budget UI.`,
            accountId,
          );
        }
      } else {
        const { data: allAccounts } = await rawRunQuery(
          (api as any).q('accounts')
            .select(['account_sync_source', 'account_id', 'closed'])
            .filter({ tombstone: false })
        ) as { data: Array<{ account_sync_source: string | null; account_id: string | null; closed: boolean | number }> };

        const linked = (allAccounts ?? []).filter(a => a.account_sync_source && a.account_id);
        if (!linked.some(a => !a.closed)) {
          throw new OutOfRangeRefusal(
            linked.length > 0
              ? 'Bank sync failed: Every bank-linked account is closed; Actual skips closed accounts in bank sync. Reopen one in Actual to sync it.'
              : `Bank sync failed: No accounts are configured for bank sync. ${BANK_SYNC_SETUP_HINT}`,
            'all',
          );
        }
      }

      // Since 26.11 upstream awaits the provider and rejects this call itself, so the old
      // settle sleep and the process-wide unhandledRejection listener are gone (#548).
      return normaliseBankSyncReport(await rawRunBankSync(args as any));
    }, { timeoutMs: config.ACTUAL_BANK_SYNC_TIMEOUT_MS, knob: 'ACTUAL_BANK_SYNC_TIMEOUT_MS', label: 'bank sync' });
  } catch (error: any) {
    // A typed refusal is already the caller-facing answer; the text mapping below would
    // rewrite "not configured" into a generic message and lose the brand.
    if (isPreflightRefusal(error)) throw error;
    const errorMsg = error?.message || String(error);

    // Network / connectivity errors (includes "fetch failed" from Node.js native fetch)
    if (
      errorMsg.includes('fetch failed') ||
      errorMsg.includes('network-failure') ||
      errorMsg.includes('ECONNREFUSED') ||
      errorMsg.includes('ENOTFOUND') ||
      errorMsg.includes('Authentication failed')
    ) {
      throw new Error(
        `Bank sync failed: Cannot connect to Actual Budget server. ` +
        `Check that ACTUAL_SERVER_URL is reachable from the MCP server container. (${errorMsg})`
      );
    }

    // Account not configured for bank sync
    if (
      errorMsg.includes('No bank account') ||
      errorMsg.includes('not configured') ||
      errorMsg.includes('not linked') ||
      !errorMsg ||
      errorMsg === '{}'
    ) {
      throw new Error(
        `Bank sync failed: The ${accountId ? 'specified account is' : 'accounts are'} not configured for bank sync. ` +
        `To use bank sync, you must first link your account(s) with a supported provider (GoCardless or SimpleFIN) in the Actual Budget UI. ` +
        `See https://actualbudget.org/docs/advanced/bank-sync for setup instructions.`
      );
    }

    // Provider errors. Since 26.11 the rejection is a plain Error with `.code` only (no
    // category, type or details), so the upstream message is the one rate-limit signal.
    if (errorMsg.includes('Rate limit exceeded')) {
      throw new Error(
        `Bank sync failed: GoCardless rate limit exceeded for this account. ` +
        `(NORDIGEN RATE_LIMIT_EXCEEDED: account success quota exhausted)`
      );
    }
    if (errorMsg.includes('Failed syncing account')) {
      // The message names only the account; `.code` is the one hint at why (re-link or retry).
      const code = typeof error?.code === 'string' && error.code ? ` (code ${error.code})` : '';
      throw new Error(`Bank sync failed: Provider error: ${errorMsg}${code}`, { cause: error });
    }

    throw new Error(`Bank sync failed: ${errorMsg}`, { cause: error });   // #452: keep the brand
  }
}
export async function getBudgets(): Promise<unknown[]> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.budgets.getAll').catch(() => {});
    const raw = await withConcurrency(() => retry(() => rawGetBudgets() as Promise<unknown>, { retries: 2, backoffMs: 200 }));
    const files = Array.isArray(raw) ? raw : [];
    // #570: a restricted caller sees only files whose groupId (the sync id) it may
    // use. A file with no groupId was never uploaded and belongs to no list.
    const allowed = restrictedAllowedBudgets('actual_budgets_get_all');
    if (!allowed) return files;
    const permitted = files.filter(f => {
      const groupId = (f as { groupId?: unknown } | null)?.groupId;
      return typeof groupId === 'string' && allowed.includes(groupId);
    });
    if (!config.AUTH_BUDGET_DISCOVERY || !requestContext.getStore()?.discoveredBudgets) return permitted;
    // The SDK server inventory also carries the raw key ID. Discovery exposes only the flag.
    return permitted.map(file => {
      if (!('encryptKeyId' in file)) return file;
      const { encryptKeyId, ...rest } = file;
      return { ...rest, hasEncryption: Boolean(encryptKeyId) };
    });
  });
}

/**
 * Switch the active budget by name (case-insensitive, EXACT match only).
 * Discovery also accepts a permitted Sync ID or discovered name.
 *
 * Issue #156:
 *   * Per-session: writes to the per-session map keyed by current sessionId.
 *     Since #348 stdio HAS a session (a synthetic per-process id minted in
 *     stdioServer.ts), so it can switch. Genuinely session-less callers (CLI
 *     scripts, startup health checks) still fall back to the env-default budget
 *     and cannot switch (returns an error).
 *   * ACL: refuses when the target budget's syncId is not in this session's
 *     allowedBudgets.
 *   * Exact match only (substring matching removed: it was a sharp edge that
 *     allowed an LLM prompt-injection to walk the registry).
 *   * Pool release: BEFORE mutating the session map, releases the existing
 *     pool entry bound to the previous syncId. The next withActualApi call
 *     materialises a fresh pool entry against the new budget. Without this,
 *     the stale pool entry would serve the new request against the old
 *     upstream.
 */
async function switchBudgetInner(
  name: string,
  markPending: (target: BudgetConfig) => void,
): Promise<{ name: string; syncId: string; serverUrl: string }> {
  const store = requestContext.getStore();
  const sessionId = store?.sessionId;
  const allowedBudgets = store?.allowedBudgets;

  // Stdio / no-session callers: per-session map has no slot for them, so the
  // switch would have no effect. Refuse explicitly rather than silently no-op.
  if (!sessionId) {
    throw new Error(
      'Budget switch requires an MCP session. This caller has none, which means a CLI script or an ' +
        'internal startup path rather than a client: both HTTP and stdio clients get a session (#348). ' +
        'Such callers operate on the env-default budget; configure ACTUAL_BUDGET_SYNC_ID (or the ' +
        'BUDGET_n_* variants) to select a different default.',
    );
  }

  const discovery = config.AUTH_BUDGET_DISCOVERY && store?.discoveredBudgets !== undefined;
  const entries = requestBudgets();
  const nameKey = name.toLowerCase();
  let found = budgetRegistry.get(nameKey);
  if (discovery) {
    // A usable configured budget wins by name, including when a shared file carries
    // that name, or carries it as its Sync ID: otherwise anyone who can share a file could
    // redirect or block a configured name, and a configured budget whose Sync ID is shared (one
    // file copied to a second server) has no other selector. The file stays reachable by its
    // own Sync ID, or by its name when the Sync ID is the configured name.
    found = found && entries.includes(found) ? found : undefined;
    if (!found) {
      const byId = entries.filter(b => b.syncId === name);
      if (byId.length > 1) throw new OutOfRangeRefusal(
        `Ambiguous Sync ID. Switch by budget name: ${byId.map(b => b.name).join(', ')}.`, name);
      found = byId[0];
    }
    if (!found) {
      const matches = entries.filter(b => b.name.toLowerCase() === nameKey);
      if (matches.length > 1) throw new OutOfRangeRefusal(
        `Ambiguous budget name. Switch by Sync ID: ${matches.map(b => b.syncId).join(', ')}.`, name);
      // #690: a locked file with this name makes the name ambiguous as well. Opening the usable
      // one silently (what PR #716 and the first spec did) would let anyone who can share a file
      // redirect the name of a locked configured budget to their own file. Only a grantee has
      // locked rows, so this tells nobody about a file they could not already list.
      const lockedIds = matches.length ? lockedBudgets().filter(b => b.name.toLowerCase() === nameKey).map(b => b.syncId) : [];
      if (lockedIds.length) throw new OutOfRangeRefusal(
        `Ambiguous budget name. Switch by Sync ID: ${[matches[0].syncId, ...lockedIds].join(', ')}.`, name);
      found = matches[0];
    }
  }
  // #570: a restricted caller is told only about budgets it may use.
  const notFound = (): Error => {
    const permitted = restrictedAllowedBudgets('actual_budgets_switch');
    const available = entries
      .filter(b => !permitted || permitted.includes(b.syncId))
      .map(b => `"${b.name}"`).join(', ') || 'none permitted for this session';
    if (discovery) return new NotFoundRefusal('Budget', name, 'actual_budgets_list_available', undefined,
      `Budget not found. Available budgets: ${available}.`);
    return new Error(
      `Budget "${name}" not found in configuration. ` +
      `Available budgets: ${available}. ` +
      `Add BUDGET_n_NAME/SYNC_ID/SERVER_URL vars to configure additional budgets.`,
    );
  };
  if (!found) {
    const locked = lockedBudgets();
    const byId = locked.find(file => file.syncId === name);
    if (byId) throw new LockedRefusal(byId.syncId);
    const byName = locked.filter(file => file.name.toLowerCase() === nameKey);
    if (byName.length === 1) throw new LockedRefusal(byName[0].syncId);
    // Two locked files with one name: both are in this caller's listing, so "not found" (what the
    // #690 spec said) would contradict it. Same refusal as every other ambiguous name; each
    // Sync ID then gives the locked refusal. Only a grantee has locked rows.
    if (byName.length > 1) throw new OutOfRangeRefusal(
      `Ambiguous budget name. Switch by Sync ID: ${byName.map(file => file.syncId).join(', ')}.`, name);
    throw notFound();
  }
  // #628: tool results show the server origin only, never a userinfo credential, path or query.
  // `found` keeps the raw URL, which the login below still needs.
  const shownServerUrl = logSafeOrigin(found.serverUrl);

  // ACL enforcement: the target budget must be in this session's allowedBudgets.
  // OIDC mode: explicit ACL required. #572: any mode whose request carries a
  // restricting list (MCP_STATIC_TOKENS) is checked against it too; with no list
  // outside OIDC the caller is unrestricted (legacy bearer, no-auth).
  const restricting = restrictingAllowList(allowedBudgets);
  if (config.AUTH_PROVIDER === 'oidc' || restricting) {
    if (!allowedBudgets) {
      logger.warn(
        JSON.stringify({
          event: 'acl_denied',
          reason: 'no_allowed_budgets_in_context',
          attemptedBudget: found.syncId,
          sessionId,
          tool: 'actual_budgets_switch',
        }),
      );
      throw new Error(
        `Budget ACL: cannot switch to "${found.name}". No allowedBudgets in request context.`,
      );
    }
    if (restricting && !restricting.includes(found.syncId)) {
      logger.warn(
        JSON.stringify({
          event: 'acl_denied',
          attemptedBudget: found.syncId,
          allowedBudgets,
          sessionId,
          tool: 'actual_budgets_switch',
        }),
      );
      // #570: a denied budget gets the SAME error as an unknown name, so guessing
      // names cannot confirm that a budget outside the list exists. The round 1
      // review accepted a distinct "Budget ACL:" refusal here; that was reversed
      // because hiding other budgets is the point of this ticket. The log above
      // keeps the syncId for the operator.
      throw notFound();
    }
  }

  // #909 (M1): from here the switch is under way. Mark it before the first await below.
  markPending(found);

  // #189 Phase 1: the principal's chosen budget is persisted at each commit
  // point below (paired with the sessionBudgetState write), NOT here, so a
  // switch that throws before committing never leaves a stale preference. The
  // helper is keyed by a hash of the principal and never throws.

  // Fast path (#172): if the current pool entry's auth descriptor matches the
  // target budget's (same serverUrl + password + encryptionPassword), skip
  // release + re-auth. Just download the new budget file on the already-
  // authenticated api singleton. Eliminates the upstream login burst when
  // switching between budgets hosted on the same Actual server.
  const currentEntry = connectionPool.getConnectionInfo(sessionId);
  const sameAuth =
    !!currentEntry &&
    currentEntry.serverUrl === found.serverUrl &&
    currentEntry.password === (found.password || '') &&
    (currentEntry.encryptionPassword ?? '') === (found.encryptionPassword ?? '');

  if (sameAuth && currentEntry!.syncId === found.syncId) {
    // No-op: already on this exact budget. Keep session map consistent and return.
    setSessionBudget(sessionId, found, discovery);
    setPreferredBudgetSyncId(store?.principal, found.syncId); // #189: persist at commit

    logger.info(
      `[ADAPTER] switchBudget no-op for session ${sessionId}: already on "${budgetLogName(found)}" (${found.syncId})`,
    );
    return { name: found.name, syncId: found.syncId, serverUrl: shownServerUrl };
  }

  if (sameAuth) {
    // Same server + creds, different syncId. Reload budget file in place.
    logger.info(
      `[ADAPTER] switchBudget fast path for session ${sessionId}: ` +
        `same server, reloading budget "${budgetLogName(found)}" (${found.syncId})`,
    );
    if (_skipApiInitForTests) {
      // Skip the real downloadBudget call in tests; tests verify the fast
      // path was taken by spying on connectionPool.shutdownConnection.
    } else {
      await withApiLock(async () => {
        // Bound the in-place budget reload too (#270). #571: "same auth" compares against THIS
        // session's pool entry, but the singleton may be logged in to another session's server by
        // now, so the load still has to make sure it is talking to this budget's server.
        await loadBudgetOnItsServer(found);
      });
    }
    connectionPool.updateLoadedSyncId(sessionId, found.syncId);
    setSessionBudget(sessionId, found, discovery);
    setPreferredBudgetSyncId(store?.principal, found.syncId); // #189: persist at commit

    logger.info(
      `[ADAPTER] Active budget switched for session ${sessionId} to: "${budgetLogName(found)}" (${found.syncId}) on ${logSafeOrigin(found.serverUrl)}`,
    );
    return { name: found.name, syncId: found.syncId, serverUrl: shownServerUrl };
  }

  // #581: hold this session's slot across the window between releasing the old entry and
  // creating the new one, so a concurrent initialize cannot take it and leave this session over
  // the cap. A session that holds a slot always re-reserves; one whose entry was already dropped
  // may be refused when the pool is full, and getConnection below then fails the same way it
  // always has (the legacy fallback). stdio never has a pool entry, so it reserves nothing.
  const holdsSlot = store?.transport !== 'stdio' && connectionPool.reserveSession(sessionId);
  if (store?.transport !== 'stdio' && !holdsSlot) {
    logger.warn(
      `[ADAPTER] switchBudget: session ${sessionId} holds no pool slot and the pool is full; ` +
        'the switch proceeds on the legacy init+shutdown fallback.',
    );
  }
  try {
    // Slow path: different server or credentials. Release the existing pool
    // entry (bound to the previous syncId / server) BEFORE mutating the session
    // map. Swallow shutdown errors: a stale or missing pool entry is benign.
    try {
      await connectionPool.shutdownConnection(sessionId);
    } catch (e) {
      logger.debug(`[ADAPTER] switchBudget: shutdownConnection raised (likely no prior entry): ${e}`);
    }

    // Update the per-session active-budget slot. Subsequent getActiveBudgetConfig
    // calls for this session now return the new budget.
    setSessionBudget(sessionId, found, discovery);
    setPreferredBudgetSyncId(store?.principal, found.syncId); // #189: persist at commit

    // Materialise a fresh pool entry bound to the new budget. Without this, the
    // next withActualApi call would find no pool entry and fall back to the
    // legacy init+shutdown path. Failure here is logged but not fatal: the
    // legacy fallback still works, just less efficiently.
    //
    // #348 EXCEPTION: never for a stdio session. stdio gained a synthetic session
    // id so it could switch budgets at all, but it must stay on the legacy
    // init/shutdown cycle. A pooled entry for stdio would be created here and then
    // NEVER refreshed, because connectionPool.touch() is called only from
    // httpServer.ts; it would expire after SESSION_IDLE_TIMEOUT_MINUTES and
    // cleanupIdleConnections would tear it down. Since #392 that teardown takes the api mutex and
    // re-checks expiry, so it is no longer a mid-operation hazard, but an entry that is never
    // refreshed still expires, and that is the reason that matters here. The
    // legacy path re-reads getActiveBudgetConfig() on every call, so the switch
    // still takes effect; it just costs an init per operation, which is what stdio
    // already did before this ticket.
    if (store?.transport === 'stdio') {
      logger.debug(
        `[ADAPTER] switchBudget: session ${sessionId} is stdio; skipping pool materialisation ` +
          '(stdio stays on the legacy init/shutdown path by design, #348).',
      );
    } else if (_skipApiInitForTests) {
      setApiInitialized(true);
    } else {
      try {
        await connectionPool.getConnection(sessionId, {
          serverUrl: found.serverUrl,
          password: found.password || '',
          syncId: found.syncId,
          encryptionPassword: found.encryptionPassword,
        });
      } catch (poolErr) {
        logger.warn(
          `[ADAPTER] switchBudget: failed to materialise new pool entry for session ${sessionId}: ${poolErr}. ` +
            'Subsequent calls will use the legacy init+shutdown fallback.',
        );
      }
    }
  } finally {
    // A no-op once getConnection handed the reservation over to the new entry.
    // getConnection also drops the reservation when it fails, for every session alike: the
    // global cap counts pool connections, and a session left on the legacy fallback holds
    // none. Its per-principal admission is kept until the session ends (forgetSession).
    if (holdsSlot) connectionPool.releaseReservation(sessionId);
  }

  logger.info(
    `[ADAPTER] Active budget switched for session ${sessionId} to: "${budgetLogName(found)}" (${found.syncId}) on ${logSafeOrigin(found.serverUrl)}`,
  );
  return { name: found.name, syncId: found.syncId, serverUrl: shownServerUrl };
}

/** See switchBudgetInner. #909 (M1): publishes the in-flight target for the write queue. */
export async function switchBudget(name: string): Promise<{ name: string; syncId: string; serverUrl: string }> {
  const sessionId = requestContext.getStore()?.sessionId;
  let settle!: () => void;
  const mine = {
    target: undefined as unknown as { syncId: string; serverUrl: string },
    settled: new Promise<void>((resolve) => { settle = resolve; }),
  };
  try {
    return await switchBudgetInner(name, (found) => {
      if (!sessionId) return;
      mine.target = { syncId: found.syncId, serverUrl: found.serverUrl };
      pendingSwitches.set(sessionId, mine);
    });
  } finally {
    if (sessionId && pendingSwitches.get(sessionId) === mine) pendingSwitches.delete(sessionId);
    settle();
  }
}

/**
 * Clear the per-session budget state for a session, so the map does not
 * accumulate entries for ended sessions (#156). Called from the HTTP
 * transport's teardownSession on every session end (#564) and from
 * session_close, which also covers stdio.
 */
export function clearSessionBudgetState(sessionId: string): void {
  sessionBudgetState.delete(sessionId);
}

// #628: share the origin only. Connection paths keep the full URL and credentials.
function displayedBudget(file: BudgetFile): BudgetFile {
  return { name: file.name, syncId: file.syncId, serverUrl: logSafeOrigin(file.serverUrl) };
}

/**
 * The budget this caller's session is on, or undefined when it cannot be told (#787). Never throws.
 * Side effect: getActiveBudgetConfig memoises a restored preference into the session slot, so a
 * listing in a fresh session pins it to the restored budget, the same answer its next budget call
 * would compute.
 */
function activeBudgetForListing(): BudgetConfig | undefined {
  if (!requestContext.getStore()?.sessionId) return undefined;
  try { return getActiveBudgetConfig(); } catch { return undefined; }
}

/** List usable budgets first, then granted encrypted files that need a server key. */
export function getBudgetRegistry() {
  const allowed = restrictedAllowedBudgets('actual_budgets_list_available');
  const active = activeBudgetForListing();
  let marked = false;
  const usable = requestBudgets().filter(b => !allowed || allowed.includes(b.syncId)).map(b => {
    // Match on syncId AND name, never object identity (discovery builds new objects per call), and
    // mark the FIRST match only. A row outside the filtered list is never marked (#787).
    const isActive = !marked && !!active && b.syncId === active.syncId && b.name === active.name;
    if (isActive) marked = true;
    return { ...displayedBudget(b), hasEncryption: !!b.encryptionPassword, ...(isActive ? { active: true as const } : {}) };
  });
  return [...usable, ...lockedBudgets().map(file => ({
    ...displayedBudget(file), hasEncryption: true, locked: true as const, hint: LockedRefusal.hint,
  }))];
}

/**
 * Get the UUID for any Account, Payee, Category or Schedule by name.
 * Allowed types: 'accounts', 'schedules', 'categories', 'payees'
 */
export async function getIDByName(type: string, name: string): Promise<string> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.getIDByName').catch(() => {});
    // #801: upstream takes `data[0].id` of this same query, so two rows of one name came back as
    // one arbitrary id. Run the query here to see them all. Exactly one row returns its id with no
    // second upstream call; none falls through to upstream so its "Not found" text is unchanged.
    const { q } = (await import('@actual-app/api')) as any;
    const res = await withConcurrency(() => retry(
      () => rawRunQuery(q(type).filter({ name }).select('*')) as Promise<{ data?: unknown }>,
      { retries: 2, backoffMs: 200 },
    ));
    const rows = (Array.isArray(res?.data) ? res.data : []) as Array<Record<string, unknown>>;
    if (rows.length === 1 && typeof rows[0].id === 'string') return rows[0].id;
    if (rows.length > 1) {
      const groupNames = type === 'categories' ? await categoryGroupNamesById() : undefined;
      throw ambiguousNameRefusal(
        nameLookupNoun(type),
        name,
        rows.filter((r) => typeof r.id === 'string').map((r) => ({ id: String(r.id), detail: nameCandidateDetail(type, r, groupNames) })),
      );
    }
    return await withConcurrency(() => retry(() => rawGetIDByName(type, name) as Promise<string>, { retries: 2, backoffMs: 200 }));
  });
}

/** `accounts` to `account`, `categories` to `category`: the noun the #801 refusal counts. */
function nameLookupNoun(type: string): string {
  return type === 'categories' ? 'category' : type.replace(/s$/, '');
}

/** Group names for the category candidates, read once and only on the refusal path (#801). */
async function categoryGroupNamesById(): Promise<Map<string, string>> {
  const groups = await withConcurrency(() => retry(
    () => rawGetCategoryGroups() as Promise<Array<{ id?: string; name?: string }>>,
    { retries: 2, backoffMs: 200 },
  ));
  const out = new Map<string, string>();
  for (const g of Array.isArray(groups) ? groups : []) {
    if (typeof g.id === 'string' && typeof g.name === 'string') out.set(g.id, g.name);
  }
  return out;
}

/**
 * What tells two same-named rows apart, from the `select('*')` row (#801). A missing field
 * degrades to an empty detail and never throws.
 */
function nameCandidateDetail(type: string, row: Record<string, unknown>, groupNames?: Map<string, string>): string {
  const parts: string[] = [];
  if (type === 'accounts') {
    if (row.closed !== undefined) parts.push(row.closed ? 'closed' : 'open');
    if (row.offbudget !== undefined) parts.push(row.offbudget ? 'off budget' : 'on budget');
  } else if (type === 'categories') {
    const gid = row.group ?? row.cat_group;
    const gname = typeof gid === 'string' ? groupNames?.get(gid) : undefined;
    if (gname) parts.push(`group "${gname}"`);
    if (row.hidden) parts.push('hidden');
  } else if (type === 'payees') {
    if (row.transfer_acct) parts.push('transfer payee');
  } else if (type === 'schedules') {
    if (row.completed) parts.push('completed');
    else if (typeof row.next_date === 'string') parts.push(`next ${row.next_date}`);
  }
  return parts.join(', ');
}

/**
 * Get the current Actual Budget server version.
 * Returns { version: string } on success, { error: string } on failure.
 */
export async function getServerVersion(): Promise<{ version: string } | { error: string }> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.getServerVersion').catch(() => {});
    return await withConcurrency(() => retry(() => rawGetServerVersion() as Promise<{ version: string } | { error: string }>, { retries: 2, backoffMs: 200 }));
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
/**
 * Account groups (#429). Upstream added these in 26.9.0; the schema arrives through a
 * migration SHIPPED IN `@actual-app/api` and applied to the LOCAL budget file, so these
 * work against an older sync server too: the server relays messages and does not execute
 * the queries.
 *
 * One semantic worth carrying into the tool descriptions, taken from upstream's own
 * comment on the delete path: clearing member refs is best effort under CRDT sync, so a
 * concurrent assignment on another device can win against those nulls. Consumers must
 * treat an account whose `account_group_id` points at a missing or tombstoned group as
 * UNGROUPED rather than as an error.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getAccountGroups(): Promise<any[]> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.account_groups.list').catch(() => {});
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return await withConcurrency(() => retry(() => rawGetAccountGroups() as Promise<any[]>, { retries: 2, backoffMs: 200 }));
  });
}

export async function createAccountGroup(group: { name: string }): Promise<string> {
  observability.incrementToolCall('actual.account_groups.create').catch(() => {});
  return queueWriteOperation(async () => {
    const raw = await withConcurrency(() => retry(() => rawCreateAccountGroup(group) as Promise<string | { id?: string }>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError }));
    return normalizeToId(raw);
    // Lands in account_groups only, so the four entity listings are untouched.
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}

export async function updateAccountGroup(id: string, fields: { name: string }): Promise<void> {
  observability.incrementToolCall('actual.account_groups.update').catch(() => {});
  return queueWriteOperation(async () => {
    // Read, decide and write inside ONE queued operation, so the existence check and the
    // write are a single api-lock cycle and cannot be interleaved by a sibling (#371/#378).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const groups = await withConcurrency(() => retry(() => rawGetAccountGroups() as Promise<any[]>, { retries: 2, backoffMs: 200 }));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (!(groups as any[]).some((g: any) => g.id === id)) {
      throw new NotFoundRefusal('Account group', id, 'actual_account_groups_list');
    }
    await withConcurrency(() => retry(() => rawUpdateAccountGroup(id, fields) as Promise<void>, { retries: 0, backoffMs: 200, isRetryable: isRetryableError }));
    // Renames the group row itself; no account row changes, so listings are preserved.
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}

export async function deleteAccountGroup(id: string): Promise<void> {
  observability.incrementToolCall('actual.account_groups.delete').catch(() => {});
  return queueWriteOperation(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const groups = await withConcurrency(() => retry(() => rawGetAccountGroups() as Promise<any[]>, { retries: 2, backoffMs: 200 }));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (!(groups as any[]).some((g: any) => g.id === id)) {
      throw new NotFoundRefusal('Account group', id, 'actual_account_groups_list');
    }
    await withConcurrency(() => retry(() => rawDeleteAccountGroup(id) as Promise<void>, { retries: 0, backoffMs: 200, isRetryable: isRetryableError }));
    // NO preservesListings claim, deliberately: upstream's delete UPDATES every member
    // account to null its account_group_id before removing the group, so the accounts
    // listing CONTENT changes even though its id set does not. Claiming preservation here
    // would serve a stale accounts listing to the next guard in the same drain.
  });
}

export async function getTags(): Promise<any[]> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.tags.get').catch(() => {});
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return await withConcurrency(() => retry(() => rawGetTags() as Promise<any[]>, { retries: 2, backoffMs: 200 }));
  });
}

/** #706: `tombstone` is always false in a listing, so it is dropped; every other field is kept. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function shapeDashboardRow(row: any): any {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { tombstone: _tombstone, ...rest } = row;
  return rest;
}

/** #706: the pages of the dashboard in display order (sort_order, then id). */
export async function getDashboardPages(): Promise<any[]> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.dashboard_pages.get').catch(() => {});
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pages = await withConcurrency(() => retry(() => rawGetDashboardPages() as Promise<any[]>, { retries: 2, backoffMs: 200 }));
    return pages
      .map(shapeDashboardRow)
      .sort((a, b) => (a.sort_order - b.sort_order) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  });
}

/**
 * #706: widgets of every page, or of one page. Upstream answers an unknown page id with [], which
 * a model would read as "an empty page", so with a page id the pages are read first, in the SAME
 * session with the raw call (never through getDashboardPages: that would nest sessions), and an
 * unlisted id is refused.
 */
export async function getDashboardWidgets(pageId?: string): Promise<any[]> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.dashboard_widgets.get').catch(() => {});
    if (pageId !== undefined) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const pages = await withConcurrency(() => retry(() => rawGetDashboardPages() as Promise<any[]>, { retries: 2, backoffMs: 200 }));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (!pages.some((p: any) => p.id === pageId)) {
        throw new NotFoundRefusal('Dashboard page', pageId, 'actual_dashboard_pages_list');
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const widgets = await withConcurrency(() => retry(() => rawGetDashboardWidgets(pageId) as Promise<any[]>, { retries: 2, backoffMs: 200 }));
    return widgets.map(shapeDashboardRow);
  });
}

/**
 * #707: create a dashboard page and return its id. Upstream appends an empty page and accepts any
 * name, a duplicate included. Not idempotent: a retry after a lost response would add a second page,
 * so the raw call runs once (retries: 0), as the category create does.
 */
export async function createDashboardPage(name: string): Promise<string> {
  observability.incrementToolCall('actual.dashboard_pages.create').catch(() => {});
  return queueWriteOperation(async () => {
    const raw = await withConcurrency(() => retry(() => rawCreateDashboardPage(name) as Promise<string | { id?: string }>, { retries: 0, backoffMs: 200, isRetryable: isRetryableError }));
    return normalizeToId(raw);
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}

/**
 * #707: the shared guard of rename, delete and reset. Upstream accepts an unknown id without an
 * error (a rename of one even creates a ghost page), so the id must be one of the listed pages.
 * Reads with the raw call inside the caller's write cycle: going through getDashboardPages would
 * nest a session. Returns the listed pages so delete can also count them.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function requireDashboardPage(pageId: string): Promise<any[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pages = await withConcurrency(() => retry(() => rawGetDashboardPages() as Promise<any[]>, { retries: 2, backoffMs: 200 }));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (!pages.some((p: any) => p.id === pageId)) {
    throw new NotFoundRefusal('Dashboard page', pageId, 'actual_dashboard_pages_list');
  }
  return pages;
}

export async function renameDashboardPage(pageId: string, name: string): Promise<void> {
  observability.incrementToolCall('actual.dashboard_pages.rename').catch(() => {});
  return queueWriteOperation(async () => {
    await requireDashboardPage(pageId);
    await withConcurrency(() => retry(() => rawRenameDashboardPage(pageId, name) as Promise<void>, { retries: 0, backoffMs: 200 }));
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}

/** #707: upstream refuses the last page itself; the typed refusal comes first and says what to do instead. */
export async function deleteDashboardPage(pageId: string): Promise<void> {
  observability.incrementToolCall('actual.dashboard_pages.delete').catch(() => {});
  return queueWriteOperation(async () => {
    const pages = await requireDashboardPage(pageId);
    if (pages.length === 1) {
      throw new ConflictRefusal(`Dashboard page "${pageId}" is the only page and cannot be deleted. Create another page first, or use actual_dashboard_pages_reset to restore its default widgets.`);
    }
    await withConcurrency(() => retry(() => rawDeleteDashboardPage(pageId) as Promise<void>, { retries: 0, backoffMs: 200 }));
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}

/** #707: replaces the page's widgets with the app's default ones. There is no undo. */
export async function resetDashboardPage(pageId: string): Promise<void> {
  observability.incrementToolCall('actual.dashboard_pages.reset').catch(() => {});
  return queueWriteOperation(async () => {
    await requireDashboardPage(pageId);
    await withConcurrency(() => retry(() => rawResetDashboard(pageId) as Promise<void>, { retries: 0, backoffMs: 200 }));
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}

/**
 * #708: the shared guard of the widget writers. Upstream accepts an unknown widget id without an
 * error: an update or a layout update then creates a ghost row, a remove does nothing. Reads the
 * widgets of every page with the raw call inside the caller's write cycle (never through
 * getDashboardWidgets: that opens a session of its own and a nested one stalls for 30 seconds).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function requireDashboardWidget(widgetId: string): Promise<any> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const widgets = await withConcurrency(() => retry(() => rawGetDashboardWidgets() as Promise<any[]>, { retries: 2, backoffMs: 200 }));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const found = widgets.find((w: any) => w.id === widgetId);
  if (!found) throw new NotFoundRefusal('Dashboard widget', widgetId, 'actual_dashboard_widgets_list');
  return found;
}

/**
 * #708: a custom-report widget names a saved report by id, and upstream stores any id. No tool lists
 * saved reports, so the refusal says where an id can be copied from. A raw query inside the caller's
 * write cycle; the id is a UUID by now and is passed as a filter value.
 */
async function requireCustomReport(reportId: string): Promise<void> {
  const { q } = (await import('@actual-app/api')) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const res = (await withConcurrency(() => retry(() => rawRunQuery(q('custom_reports').filter({ id: reportId }).select(['id'])) as Promise<{ data?: unknown[] }>, { retries: 2, backoffMs: 200 }))) as { data?: unknown[] };
  if (!Array.isArray(res?.data) || res.data.length === 0) {
    throw new NotFoundRefusal('Custom report', reportId, '', undefined, `Custom report "${reportId}" not found. Copy the id from an existing custom-report widget, or save the report in the app first.`);
  }
}

/**
 * #708: add a widget and return the id this call generated (upstream returns nothing and silently
 * overwrites a widget whose id already exists, so a caller never supplies one). x and y are sent only
 * as a pair: with both keys absent upstream places the widget at the end of the page, and a key set to
 * undefined fails. Not idempotent, so the raw call runs once.
 */
export async function addDashboardWidget(input: { page_id: string; widget_type: string; meta?: Record<string, unknown> | null; x?: number; y?: number; width?: number; height?: number }): Promise<string> {
  observability.incrementToolCall('actual.dashboard_widgets.add').catch(() => {});
  const id = randomUUID();
  return queueWriteOperation(async () => {
    await requireDashboardPage(input.page_id);
    const meta = input.meta ?? undefined;
    if (input.widget_type === 'custom-report') await requireCustomReport((meta as { id: string }).id);
    const widget: Record<string, unknown> = {
      id,
      dashboard_page_id: input.page_id,
      type: input.widget_type,
      width: input.width ?? DEFAULT_WIDTH,
      height: input.height ?? defaultHeight(input.widget_type),
    };
    if (input.x !== undefined && input.y !== undefined) {
      widget.x = input.x;
      widget.y = input.y;
    }
    if (meta !== undefined) widget.meta = meta;
    await withConcurrency(() => retry(() => rawAddDashboardWidget(widget) as Promise<void>, { retries: 0, backoffMs: 200 }));
    return id;
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}

/**
 * #708: replace a widget's meta whole (null clears it). Upstream keeps every column it is not given,
 * creates a ghost row for an unknown id and would let `type` and the page change, so the widget must
 * exist and ONLY id and meta are sent. The meta rules are those of the widget's STORED type, from the
 * same function add_widget's schema uses, so the two refuse the same input in the same words.
 */
export async function updateDashboardWidget(widgetId: string, meta: Record<string, unknown> | null): Promise<void> {
  observability.incrementToolCall('actual.dashboard_widgets.update').catch(() => {});
  return queueWriteOperation(async () => {
    const widget = await requireDashboardWidget(widgetId);
    const problem = metaProblem(widget.type, meta);
    if (problem) throw new ConflictRefusal(problem);
    if (widget.type === 'custom-report' && meta) await requireCustomReport(meta.id as string);
    await withConcurrency(() => retry(() => rawUpdateDashboardWidget({ id: widgetId, meta }) as Promise<void>, { retries: 0, backoffMs: 200 }));
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}

/** #708: upstream does nothing for an unknown id, so the widget must be listed. */
export async function removeDashboardWidget(widgetId: string): Promise<void> {
  observability.incrementToolCall('actual.dashboard_widgets.remove').catch(() => {});
  return queueWriteOperation(async () => {
    await requireDashboardWidget(widgetId);
    await withConcurrency(() => retry(() => rawRemoveDashboardWidget(widgetId) as Promise<void>, { retries: 0, backoffMs: 200 }));
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}

/**
 * #708: copy a widget onto a page (its own allowed). Upstream throws for an unknown widget but does not
 * look at the target page, so an unknown page leaves an orphan widget. It returns nothing and a retry
 * could make a second copy, so the raw call runs once.
 */
export async function copyDashboardWidget(widgetId: string, targetPageId: string): Promise<void> {
  observability.incrementToolCall('actual.dashboard_widgets.copy').catch(() => {});
  return queueWriteOperation(async () => {
    await requireDashboardWidget(widgetId);
    await requireDashboardPage(targetPageId);
    await withConcurrency(() => retry(() => rawCopyDashboardWidget(widgetId, targetPageId) as Promise<void>, { retries: 0, backoffMs: 200 }));
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}

/**
 * #708: move and resize widgets of one page. Every id must be a widget OF THAT PAGE (upstream would
 * create a ghost row for an unknown id and move a widget of another page), checked before anything is
 * written. Only id, x, y, width and height are sent, so type and meta cannot change.
 */
export async function updateDashboardLayout(pageId: string, layout: Array<LayoutEntry>): Promise<void> {
  observability.incrementToolCall('actual.dashboard_layout.update').catch(() => {});
  return queueWriteOperation(async () => {
    await requireDashboardPage(pageId);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onPage = await withConcurrency(() => retry(() => rawGetDashboardWidgets(pageId) as Promise<any[]>, { retries: 2, backoffMs: 200 }));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ids = new Set(onPage.map((w: any) => w.id));
    for (const entry of layout) {
      if (!ids.has(entry.widget_id)) throw new NotFoundRefusal('Dashboard widget', entry.widget_id, 'actual_dashboard_widgets_list', `It is not on page ${pageId}. Nothing was written.`);
    }
    const rows = layout.map(({ widget_id, x, y, width, height }) => ({ id: widget_id, x, y, width, height }));
    await withConcurrency(() => retry(() => rawUpdateDashboard(rows) as Promise<void>, { retries: 0, backoffMs: 200 }));
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}

export async function createTag(tag: { tag: string; color?: string; description?: string }): Promise<string> {
  observability.incrementToolCall('actual.tags.create').catch(() => {});
  return queueWriteOperation(async () => {
    // #700: upstream createTag is an upsert by name that writes colour and description as
    // null when they are not supplied, so a bare repeat create wiped both. Fill each OMITTED
    // field (=== undefined; an explicit '' replaces) from the live row with exactly this name
    // (no trim, no case folding: the tags table is case sensitive). A deleted name is not
    // listed, so it is revived with only the supplied fields. The listing sits OUTSIDE the
    // retry around the raw create: a retried create must not list again.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tags = await withConcurrency(() => retry(() => rawGetTags() as Promise<any[]>, { retries: 2, backoffMs: 200 }));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const existing = (tags as any[]).find((t: any) => t.tag === tag.tag);
    const payload = { ...tag };
    if (existing) {
      if (payload.color === undefined && typeof existing.color === 'string') payload.color = existing.color;
      if (payload.description === undefined && typeof existing.description === 'string') payload.description = existing.description;
    }
    const raw = await withConcurrency(() => retry(() => rawCreateTag(payload) as Promise<string | { id?: string }>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError }));
    return normalizeToId(raw);
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}

export async function updateTag(id: string, fields: { tag?: string; color?: string; description?: string }): Promise<void> {
  observability.incrementToolCall('actual.tags.update').catch(() => {});
  return queueWriteOperation(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tags = await withConcurrency(() => retry(() => rawGetTags() as Promise<any[]>, { retries: 2, backoffMs: 200 }));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const exists = (tags as any[]).some((t: any) => t.id === id);
    if (!exists) {
      throw new NotFoundRefusal('Tag', id, 'actual_tags_list');
    }
    // #701: `tags.tag` is UNIQUE (case sensitive) and upstream's updateTag is a bare db update, so a
    // rename onto a name another tag has used to surface the raw `SyncError: invalid-schema`.
    // A LIVE holder of the name is in the listing above: refuse before the write. The tag's own
    // current name is not a conflict.
    const newName = fields.tag;
    if (newName !== undefined) {
      const holder = (tags as any[]).find((t: any) => t.id !== id && t.tag === newName);
      if (holder) {
        throw new ConflictRefusal(`A tag named "${newName}" already exists (id ${holder.id}). Choose another name. Nothing was written.`);
      }
    }
    try {
      await withConcurrency(() => retry(() => rawUpdateTag(id, fields) as Promise<void>, { retries: 0, backoffMs: 200, isRetryable: isRetryableError }));
    } catch (err: any) {
      // A DELETED tag keeps its name in the UNIQUE column and getTags never lists it, so that
      // collision can only be recognised from the failed write. Upstream throws `invalid-schema`
      // for EVERY failed local write; the SQLite constraint text in meta.error.message is the only
      // discriminator it gives (probed on @actual-app/api 26.11.0), and `meta` may carry no `error`.
      // A name another client created between the listing and this write would land here too and
      // be reported as a deleted tag; the advice (choose another name) still holds.
      const detail = err?.meta?.error?.message;
      if (newName !== undefined && err?.reason === 'invalid-schema' && typeof detail === 'string' && detail.includes('UNIQUE')) {
        throw new ConflictRefusal(`The tag name "${newName}" belongs to a deleted tag. Create a tag with that name to revive it, or choose another name. Nothing was written.`);
      }
      throw err;
    }
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}

export async function deleteTag(id: string): Promise<void> {
  observability.incrementToolCall('actual.tags.delete').catch(() => {});
  return queueWriteOperation(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tags = await withConcurrency(() => retry(() => rawGetTags() as Promise<any[]>, { retries: 2, backoffMs: 200 }));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const exists = (tags as any[]).some((t: any) => t.id === id);
    if (!exists) {
      throw new NotFoundRefusal('Tag', id, 'actual_tags_list');
    }
    await withConcurrency(() => retry(() => rawDeleteTag(id) as Promise<void>, { retries: 0, backoffMs: 200 }));
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}

export async function getNote(id: string): Promise<{ id: string; note: string } | null> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.notes.get').catch(() => {});
    return await withConcurrency(() => retry(() => rawGetNote(id) as Promise<{ id: string; note: string } | null>, { retries: 2, backoffMs: 200 }));
  });
}

/** A note id of this shape is a budget MONTH note and resolves to no entity row. */
const BUDGET_MONTH_NOTE_RE = /^budget-\d{4}-\d{2}$/;

/**
 * #376: the orphan-id guard moved here from `src/tools/notes_update.ts`.
 *
 * WHY THIS ONE MATTERS MOST OF THE FIVE. The tool version issued FOUR `adapter.get*` calls
 * through `Promise.all`, each opening its own `withActualApi` cycle, and then a fifth cycle
 * for the write: five api lock acquisitions for one logical operation. `Promise.all` made it
 * look concurrent, but the api mutex is process-global, so they serialised anyway. Reading
 * inside one `queueWriteOperation` makes it ONE cycle, and the guard now sees the same
 * snapshot the write lands on.
 *
 * The refusal is a NotFoundRefusal so the tool can recognise it by type (#377). The tool
 * lets it propagate.
 */
export async function updateNote(id: string, note: string): Promise<void> {
  observability.incrementToolCall('actual.notes.update').catch(() => {});
  return queueWriteOperation(async () => {
    // A budget-YYYY-MM id is synthetic: it names a month, not a row, so there is nothing
    // to look up and the four reads below would all miss.
    if (!BUDGET_MONTH_NOTE_RE.test(id)) {
      const has = (rows: unknown): boolean =>
        Array.isArray(rows) && rows.some((e) => (e as { id?: string })?.id === id);

      const [accounts, categories, categoryGroups, payees] = await Promise.all([
        withConcurrency(() => retry(() => readDrainListing('accounts', () => rawGetAccounts() as Promise<unknown[]>), { retries: 2, backoffMs: 200 })),
        withConcurrency(() => retry(() => readDrainListing('categories', () => rawGetCategories() as Promise<unknown[]>), { retries: 2, backoffMs: 200 })),
        withConcurrency(() => retry(() => readDrainListing('categoryGroups', () => rawGetCategoryGroups() as Promise<unknown[]>), { retries: 2, backoffMs: 200 })),
        withConcurrency(() => retry(() => readDrainListing('payees', () => rawGetPayees() as Promise<unknown[]>), { retries: 2, backoffMs: 200 })),
      ]);

      if (!has(accounts) && !has(categories) && !has(categoryGroups) && !has(payees)) {
        // Guarding matters here for the same reason as #360: upstream's note write is a
        // CRDT message, and the apply path INSERTs when the row is absent, so an unknown
        // id creates an orphan note that no tool can ever read back.
        throw new NotFoundRefusal(
          'Entity',
          id,
          'actual_accounts_list, actual_categories_get, actual_category_groups_get or actual_payees_get',
          'A budget month note uses an id like "budget-2026-01".',
        );
      }
    }

    await withConcurrency(() => retry(() => rawUpdateNote(id, note) as Promise<void>, { retries: 0, backoffMs: 200, isRetryable: isRetryableError }));
  }, { preservesListings: PRESERVES_ALL_ENTITY_LISTINGS });
}

/**
 * Export the currently-loaded budget as a zip (#332).
 *
 * READ path (`withActualApi`), not the write queue: the upstream call produces a
 * snapshot and mutates nothing, so it is safe to retry and must not serialise
 * behind pending writes.
 *
 * Returns the raw bytes. Deliberately NOT base64 here: the encoding decision, the
 * size cap, and the write-to-disk policy belong to the tool layer, so a future
 * caller that wants to stream the buffer is not forced through a string.
 */
export async function exportBudget(): Promise<Uint8Array> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.budgets.export').catch(() => {});
    return await withConcurrency(() =>
      retry(() => rawExportBudget() as Promise<Uint8Array>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError }),
    );
  });
}

/**
 * Import a budget from an Actual `.zip` export or a YNAB4/YNAB5 export (#334).
 *
 * WRITE path, and NON-IDEMPOTENT: it creates a budget file and returns its new id,
 * so `retries: 0` is mandatory. A retry after a lost response would create a SECOND
 * budget rather than returning the first one's id. Guarded by
 * `tests/unit/adapter_nonidempotent_no_retry.test.js`.
 *
 * What a call does (#687, verified live): upstream `importBudget` closes the open
 * budget and loads the imported one, but only for the duration. `importBudgetTracked`
 * records an `imported:` sentinel, so the next operation of every session reloads
 * that session's own configured budget: the session's active budget does NOT change.
 * The imported budget is outside the `BUDGET_N_*` registry and un-ACL'd, because it
 * did not exist when the ACL was built, so a RESTRICTED caller is refused outright
 * (#570), before any lock or upstream call. Wildcard and unrestricted callers can
 * still import; the write queue also enforces the ACL on their active budget.
 *
 * Nothing is overwritten. Upstream passes no local id, so the archive lands in a NEW
 * local directory beside the existing copies, and it creates a NEW cloud file
 * (best-effort upload), so it never replaces another budget locally or on the server.
 */
export async function importBudget(
  input: string | Uint8Array,
  opts: { type?: string; filename?: string } = {},
): Promise<{ id: string }> {
  const restricted = restrictedAllowedBudgets('actual_budgets_import');
  if (restricted) {
    logger.warn(
      JSON.stringify({
        event: 'acl_denied',
        reason: 'import_by_restricted_principal',
        allowedBudgets: restricted,
        sessionId: requestContext.getStore()?.sessionId ?? null,
        tool: 'actual_budgets_import',
      }),
    );
    throw new Error(
      'Budget ACL: actual_budgets_import is not available to a session with a restricted ' +
        'allowedBudgets list: the imported budget would belong to no permitted list.',
    );
  }
  observability.incrementToolCall('actual.budgets.import').catch(() => {});
  const result = await queueWriteOperation(async () => {
    // #394: an import re-points the process-global singleton exactly as a download does, so it
    // gets the SAME tracking discipline, through the same helper, rather than a hand-written
    // approximation of it.
    //
    // What was wrong before: nothing cleared the record before the import started, nothing
    // registered the promise, and the sentinel was written AFTER the await, so a timeout skipped
    // it entirely. A large YNAB or zip import exceeding ACTUAL_OP_TIMEOUT_MS is the expected case,
    // not a rare one. The record therefore went on naming the PRE-IMPORT budget while the
    // singleton moved to an out-of-registry, un-ACL'd imported file, and a victim session passed
    // the #390 precondition legitimately and had its reads served from the importer's file.
    //
    // #390 still holds at this call site: `importBudgetTracked` records the `imported:` sentinel
    // when the promise settles, whichever way, and the clear below states the same fact at the
    // call site where the guard in tests/unit/budget_selection_precondition.test.js can see it.
    // #408: invalidate BEFORE the import starts, not after it resolves.
    //
    // The invalidation below used to run only after `queueWriteOperation` resolved, so on the
    // TIMEOUT path it never ran at all, and a large import exceeding ACTUAL_OP_TIMEOUT_MS is the
    // expected case rather than a rare one. Every pool entry then kept naming the pre-import
    // syncId while the singleton moved to the imported file, and switchBudget's #172 fast path
    // no-opped on a switch back: the reported-success-with-no-effect class #349 exists to prevent.
    //
    // Moving it here follows the same clear-before-you-start discipline #394 established for the
    // record itself: a mutation that may be abandoned must leave state INDETERMINATE, never
    // confidently wrong. It is idempotent and costs nothing on the success path, where the call
    // after the write simply re-applies the same sentinel.
    const preInvalidated = connectionPool.invalidateAllLoadedSyncIds('imported:pending');
    if (preInvalidated > 0) {
      logger.debug(
        `[ADAPTER] importBudget: invalidated the pooled syncId on ${preInvalidated} session(s) before starting`,
      );
    }

    const imported = await importBudgetTracked(() => {
      const started = withConcurrency(() =>
        retry(() => rawImportBudget(input, opts) as Promise<{ id: string }>, {
          retries: 0,
          backoffMs: 200,
          isRetryable: isRetryableError,
        }),
      );
      return started;
    });
    return imported;
  }, { timeoutMs: config.ACTUAL_IMPORT_TIMEOUT_MS, budgetIndependent: true });

  // #349: an import CHANGES WHICH BUDGET IS LOADED, so the pool's record of it
  // must stop naming the old one.
  //
  // switchBudget's #172 fast path skips the re-download when
  // `currentEntry.syncId === found.syncId`, trusting that field as the record of
  // what is loaded. Every other path that changes the loaded budget keeps it in
  // sync; this one did not. The result was a switch BACK to the configured budget
  // returning `{success: true}` while the session stayed on the imported copy, so
  // subsequent writes and deletes landed in the wrong budget. That is the
  // reported-success-with-no-effect class of #347, with financial data at the
  // other end of it.
  //
  // The sentinel is deliberate rather than the imported id alone: configured sync
  // ids are UUIDs, so an `imported:` prefix can never compare equal to one, which
  // makes the fast path structurally unable to match after an import. An imported
  // budget frequently has no cloud sync id at all, so there is no true value to
  // record here; what matters is that the stale one is gone.
  // EVERY entry, not just this session's. The api singleton is process-global with
  // one loaded budget, so an import by session A changes what B..N are looking at
  // too. Invalidating only A would leave the others matching the fast path against
  // a record that is no longer true.
  const invalidated = connectionPool.invalidateAllLoadedSyncIds(`imported:${result.id}`);

  if (invalidated > 0) {
    logger.debug(
      `[ADAPTER] importBudget: invalidated the pooled syncId on ${invalidated} session(s) ` +
        `(now "imported:${result.id}"), so a switch back re-downloads instead of no-opping (#349).`,
    );
  }

  return result;
}

/**
 * Read the budget's synced preferences: number format, date format, currency,
 * first day of week, and similar display settings (#333).
 *
 * READ path. The shape is upstream's `SyncedPrefs`, which our tsconfig resolves to
 * the `@actual-app/core` stub (`any`), so there is no compile-time contract here.
 * The tool layer normalises it rather than trusting the shape.
 */
export async function getPreferences(): Promise<Record<string, unknown>> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.preferences.get').catch(() => {});
    return await withConcurrency(() =>
      retry(() => rawGetPreferences() as Promise<Record<string, unknown>>, {
        retries: 2,
        backoffMs: 200,
        isRetryable: isRetryableError,
      }),
    );
  });
}

/**
 * Experimental feature `budget_automations` (ADR 0003, 0004): read one category's automations
 * and cleanup. A PURE READ in ONE api cycle: AQL reads of `categories` and `cleanup_groups`, the
 * `defaultCurrencyCode` preference and, for a note-managed category, the category note. Inside
 * the cycle it calls the RAW bindings, never the exported getNote or getPreferences, which
 * open a cycle of their own: nesting them stalls 30 s on the non-reentrant api lock. It
 * performs no internal send and no write, so it does not touch the write queue.
 * The unknown-id refusal is a NotFoundRefusal; the shaping rules live in schemas/automations.ts.
 */
export async function getCategoryAutomations(categoryId: string): Promise<EditorAutomations | NoteAutomations> {
  return withActualApi(async () => {
    observability.incrementToolCall('actual.categories.get_automations').catch(() => {});
    return (await loadCategoryAutomations(categoryId, { markSchedules: true })).result;
  });
}

/** True when the stored editor list holds a `schedule` entry (#847). Malformed JSON holds none. */
function hasScheduleEntry(goalDef: unknown): boolean {
  if (typeof goalDef !== 'string') return false;
  try {
    const list: unknown = JSON.parse(goalDef);
    return Array.isArray(list) && list.some((e) => (e as { type?: unknown } | null)?.type === 'schedule');
  } catch {
    return false;
  }
}

/**
 * The read body of getCategoryAutomations, WITHOUT a session of its own, so the save (#842) can run
 * it inside its write operation: nesting `getCategoryAutomations` there would stall on the api
 * lock. Returns the shaped result and the raw stored columns the save compares against.
 * `markSchedules` (#847, the read tool only) also reads the schedules, and only when a stored
 * entry is a `schedule`, so a broken entry carries `scheduleMissing: true`. The save leaves it
 * off: it resolves every schedule itself, and its read-back polls must not add a read each.
 */
async function loadCategoryAutomations(categoryId: string, options: { markSchedules?: boolean } = {}): Promise<{ result: EditorAutomations | NoteAutomations; goalDef: unknown; templateSettings: unknown; currencyCode: unknown }> {
  const { q } = (await import('@actual-app/api')) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const read = (query: unknown): Promise<Array<Record<string, unknown>>> =>
    withConcurrency(() => retry(async () => {
      const res = (await rawRunQuery(query)) as { data?: Array<Record<string, unknown>> } | undefined;
      return res?.data ?? [];
    }, { retries: 2, backoffMs: 200 }));

  const [category] = await read(q('categories').filter({ id: categoryId }).select(['id', 'template_settings', 'goal_def', 'cleanup_def']));
  if (!category) throw new NotFoundRefusal('Category', categoryId, 'actual_categories_get');

  const groups = await read(q('cleanup_groups').select(['id', 'name']));
  const prefs = await withConcurrency(() => retry(() => rawGetPreferences() as Promise<Record<string, unknown> | null>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError }));
  // A percentage entry names an income category, so the names are read only when one could resolve.
  const needsNames = typeof category.goal_def === 'string' && category.goal_def.includes('"percentage"');
  const categories = needsNames ? await read(q('categories').select(['id', 'name'])) : [];
  const noteManaged = templateSource(category.template_settings) === 'notes';
  // Parsed, not a substring test: a description reading "schedule" must not trigger the read (PR 853).
  const needsSchedules = options.markSchedules === true && !noteManaged && hasScheduleEntry(category.goal_def);
  const schedules = needsSchedules
    ? await withConcurrency(() => retry(() => rawGetSchedules() as Promise<unknown>, { retries: 2, backoffMs: 200, isRetryable: isRetryableError }))
    : undefined;
  const noteRow = noteManaged
    ? await withConcurrency(() => retry(() => rawGetNote(categoryId) as Promise<{ id: string; note: string } | null>, { retries: 2, backoffMs: 200 }))
    : null;

  const names = (rows: Array<Record<string, unknown>>): Map<string, string> =>
    new Map(rows.filter((r) => typeof r.id === 'string' && typeof r.name === 'string').map((r) => [r.id as string, r.name as string]));
  const result = shapeCategoryAutomations({
    categoryId,
    templateSettings: category.template_settings,
    goalDef: category.goal_def,
    cleanupDef: category.cleanup_def,
    note: noteRow?.note ?? null,
    currencyCode: prefs?.defaultCurrencyCode,
    cleanupGroupNames: names(groups),
    categoryNames: names(categories),
    ...(needsSchedules ? { schedules: Array.isArray(schedules) ? (schedules as Array<Record<string, unknown>>) : [] } : {}),
  });
  return { result, goalDef: category.goal_def, templateSettings: category.template_settings, currencyCode: prefs?.defaultCurrencyCode };
}

/**
 * The internal-send seam (#841, ADR 0003). A few experimental tools can only be done through
 * upstream's internal handler bus (`api.internal.send`), which the public api does not wrap. This is
 * the ONE place that touches it, and it is closed: a name outside INTERNAL_SEND_ALLOWED is refused
 * before anything is sent, whatever the caller (or a later ticket) passes. #842 adds its handlers
 * here, one reviewed line each (#842 added budget/set-category-automations). The allow-list check sits OUTSIDE the replaceable function so a test
 * double cannot bypass it. The send is a write path: it goes through assertOperationLive like every
 * guarded raw write, so an abandoned operation cannot send.
 */
const INTERNAL_SEND_ALLOWED: ReadonlySet<string> = new Set([
  'budget/check-templates',
  'budget/apply-goal-template',
  'budget/overwrite-goal-template',
  'budget/apply-single-template',
  'budget/cleanup-goal-template',
  'budget/set-category-automations',
]);

type InternalSendImpl = (name: string, args?: unknown) => Promise<unknown>;

const defaultInternalSend: InternalSendImpl = async (name, args) => {
  // Read at call time: `internal` is a getter that is null until a session is open.
  const internal = (api as any).internal as { send?: InternalSendImpl } | null | undefined; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!internal || typeof internal.send !== 'function') {
    throw new Error("Actual's internal handler bus is unavailable: no budget session is open.");
  }
  return internal.send(name, args);
};
let internalSendImpl: InternalSendImpl = defaultInternalSend;

/** Test seam: replace the function that performs the send. The allow-list stays in force. Pass nothing to restore. */
export function _setInternalSendForTests(fn?: InternalSendImpl): void {
  internalSendImpl = fn ?? defaultInternalSend;
}

export async function internalSend(name: string, args?: unknown): Promise<unknown> {
  if (!INTERNAL_SEND_ALLOWED.has(name)) {
    throw new Error(`Internal handler "${name}" is not on this server's allow-list.`);
  }
  assertOperationLive();
  return internalSendImpl(name, args);
}

/**
 * Whether a synced budget flag (a row of the `preferences` AQL table, stored as text) is on. A new
 * experimental feature that depends on a flag reads it through here (#842 does). Inside one api
 * cycle: it uses the raw binding, never an exported adapter method.
 */
async function isBudgetFlagOn(flagId: string): Promise<boolean> {
  const { q } = (await import('@actual-app/api')) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const res = await withConcurrency(() => retry(
    async () => (await rawRunQuery(q('preferences').filter({ id: flagId }).select(['id', 'value']))) as { data?: Array<{ value?: unknown }> } | undefined,
    { retries: 2, backoffMs: 200 },
  ));
  return isFlagOn(res?.data?.[0]?.value);
}

export interface BudgetTemplateResult {
  month: string;
  /** False when the settle bound was reached: the month may still be changing, re-read it. */
  verified: boolean;
  changes: BudgetChange[];
  /** A warning upstream attached to a cleanup that moved money only partly or not at all. */
  notice?: string;
}

/**
 * Shared body of the two template writes: every guard runs BEFORE the first send, the send is made
 * once and never retried, and the result is what a re-read of the month shows (upstream's reply
 * does not say what changed).
 */
async function runTemplateWrite(
  kind: 'apply' | 'cleanup',
  month: string,
  opts: { categoryId?: string; overwrite?: boolean },
): Promise<BudgetTemplateResult> {
  const opStartedAt = Date.now();
  const read = <R>(fn: () => Promise<R>): Promise<R> =>
    withConcurrency(() => retry(fn, { retries: 2, backoffMs: 200, isRetryable: isRetryableError }));

  // 1. The flag: upstream does not enforce it, so the adapter does.
  if (!(await isBudgetFlagOn(GOAL_TEMPLATES_FLAG))) throw new FeatureDisabledRefusal(GOAL_TEMPLATES_DISABLED_MESSAGE);

  // 2. The month range (shared with setBudgetAmount).
  assertMonthInRange(await read(() => rawGetBudgetMonths() as Promise<string[]>), month);

  // 3. An envelope budget: a tracking budget has no envelopes to fill or sweep.
  const beforeMonth = await read(() => rawGetBudgetMonth(month) as Promise<unknown>);
  if (isTrackingBudgetMonth(beforeMonth)) throw new ConflictRefusal(TRACKING_BUDGET_MESSAGE);
  const before = monthCategoryRows(beforeMonth);

  // 4. The category, for a single-category apply.
  let categoryName: string | undefined;
  let otherCategoryNames: string[] = [];
  if (opts.categoryId !== undefined) {
    const categories = await read(() => readDrainListing('categories', () => rawGetCategories() as Promise<Array<{ id: string; name?: string }>>));
    const found = (categories as Array<{ id: string; name?: string }>).find((c) => c.id === opts.categoryId);
    if (!found) throw new NotFoundRefusal('Category', opts.categoryId, 'actual_categories_get');
    categoryName = found.name ?? opts.categoryId;
    otherCategoryNames = (categories as Array<{ id: string; name?: string }>).filter((c) => c.id !== opts.categoryId && typeof c.name === 'string').map((c) => c.name as string);
  }

  // 5. The template check, for an apply: bad notes make a half-applied month.
  if (kind === 'apply') {
    const check = readReply(await internalSend('budget/check-templates'));
    if (check.message === 'template-errors') {
      // The category's own note settles an entry a sibling name also claims (see matchingCheckEntries).
      // Read only when such a sibling exists; a failed read propagates, and nothing was written yet.
      const hasSibling = categoryName !== undefined && otherCategoryNames.some((n) => n.startsWith(`${categoryName}: `));
      const ownNote = hasSibling
        ? ((await read(() => rawGetNote(opts.categoryId as string) as Promise<{ id: string; note: string } | null>))?.note ?? null)
        : undefined;
      const entries = matchingCheckEntries(check.pre, categoryName, otherCategoryNames, ownNote);
      if (entries.length > 0) throw new OutOfRangeRefusal(templateCheckMessage(entries), month);
    }
  }

  // The write. Never retried: a repeat would apply the templates twice.
  let notice: string | undefined;
  if (kind === 'apply') {
    const reply = readReply(
      opts.categoryId !== undefined
        ? await internalSend('budget/apply-single-template', { month, category: opts.categoryId })
        : await internalSend(opts.overwrite ? 'budget/overwrite-goal-template' : 'budget/apply-goal-template', { month }),
    );
    if (reply.message === 'template-errors') {
      throw new UpstreamReportedError(`Actual reported template errors after the apply started; stored templates may already have been rewritten. Upstream said: ${reply.pre ?? '(no detail)'}`);
    }
    if (!reply.message || !KNOWN_APPLY_REPLIES.has(reply.message)) {
      logger.warn('[ADAPTER] unrecognised reply to a template apply; reporting what a re-read shows', { reply: reply.message ?? null });
    }
  } else {
    const reply = readReply(await internalSend('budget/cleanup-goal-template', { month }));
    if (reply.message === 'template-errors') {
      throw new UpstreamReportedError(`Actual reported template errors during the cleanup; some money may already have moved. Upstream said: ${reply.pre ?? '(no detail)'}`);
    }
    if (reply.message === 'cleanup-applied-with-errors' || reply.message === 'cleanup-no-funds') {
      notice = reply.pre ?? reply.message;
      logger.warn('[ADAPTER] cleanup finished with a warning', { reply: reply.message });
    } else if (!reply.message || !KNOWN_CLEANUP_REPLIES.has(reply.message)) {
      logger.warn('[ADAPTER] unrecognised reply to a cleanup; reporting what a re-read shows', { reply: reply.message ?? null });
    }
  }

  // The result: re-read until two reads agree (a raw write lands late, #493), within the op deadline.
  const T = config.ACTUAL_OP_TIMEOUT_MS;
  const deadline = T > 0 ? opStartedAt + Math.floor(T / 2) : 0;
  const { rows, settled } = await readUntilSettled(
    async () => monthCategoryRows(await read(() => rawGetBudgetMonth(month) as Promise<unknown>)),
    DEFAULT_SETTLE,
    deadline,
  );
  return { month, verified: settled, changes: diffMonthRows(before, rows), ...(notice !== undefined ? { notice } : {}) };
}

/**
 * Experimental feature `budget_automations`: apply the Goal templates of one month (or of one
 * category with overwrite). ONE write operation; see runTemplateWrite for the guard order.
 */
export async function applyBudgetTemplates(month: string, opts: { categoryId?: string; overwrite?: boolean } = {}): Promise<BudgetTemplateResult> {
  observability.incrementToolCall('actual.budgets.applyTemplates').catch(() => {});
  if (opts.categoryId !== undefined && opts.overwrite !== true) {
    throw new OutOfRangeRefusal("categoryId always replaces that category's budgeted amount: pass overwrite: true to confirm.", opts.categoryId);
  }
  return queueWriteOperation(() => runTemplateWrite('apply', month, opts), { preservesListings: ['accounts', 'categories', 'categoryGroups', 'payees'] });
}

/** Experimental feature `budget_automations`: run end of month cleanup for one month. ONE write operation. */
export async function runBudgetCleanup(month: string): Promise<BudgetTemplateResult> {
  observability.incrementToolCall('actual.budgets.runCleanup').catch(() => {});
  return queueWriteOperation(() => runTemplateWrite('cleanup', month, {}), { preservesListings: ['accounts', 'categories', 'categoryGroups', 'payees'] });
}

export interface SetCategoryAutomationsInput {
  categoryId: string;
  /** The editor-form list; validated here whatever the caller did, and never mutated. */
  automations: unknown;
  confirmNoteSwitch?: boolean;
}

/** The read side's shape after the save, plus whether the stored value was seen to match. */
export type SavedCategoryAutomations = (EditorAutomations | NoteAutomations) & { verified: boolean };

/**
 * Experimental feature `budget_automations` (#842): save one category's automations in the
 * editor form. The list is validated BEFORE anything is queued; every guard then runs inside the
 * one write operation, ahead of the single send. Cleanup and `source` are never sent: the adapter
 * fixes `source` to `ui` and omits `cleanup` (an empty one would clear the stored cleanup).
 */
export async function setCategoryAutomations(input: SetCategoryAutomationsInput): Promise<SavedCategoryAutomations> {
  observability.incrementToolCall('actual.categories.setAutomations').catch(() => {});
  const parsed = parseEditorAutomations(input.automations);
  return queueWriteOperation(
    () => runSetCategoryAutomations(input.categoryId, parsed, input.confirmNoteSwitch === true),
    { preservesListings: ['accounts', 'categories', 'categoryGroups', 'payees'] },
  );
}

/** Guard order: goal templates flag, UI flag, category, note switch, schedules, percentage sources; then one send and a read-back. */
async function runSetCategoryAutomations(
  categoryId: string,
  parsed: ReturnType<typeof parseEditorAutomations>,
  confirmNoteSwitch: boolean,
): Promise<SavedCategoryAutomations> {
  const opStartedAt = Date.now();
  const read = <R>(fn: () => Promise<R>): Promise<R> =>
    withConcurrency(() => retry(fn, { retries: 2, backoffMs: 200, isRetryable: isRetryableError }));

  // 1 and 2. Upstream enforces neither flag on this handler, so the adapter does.
  if (!(await isBudgetFlagOn(GOAL_TEMPLATES_FLAG))) throw new FeatureDisabledRefusal(GOAL_TEMPLATES_DISABLED_MESSAGE);
  if (!(await isBudgetFlagOn(GOAL_TEMPLATES_UI_FLAG))) throw new FeatureDisabledRefusal(AUTOMATIONS_UI_DISABLED_MESSAGE);

  // 3. The category (upstream saves for an id that does not exist, and the next apply skips it).
  const existing = await loadCategoryAutomations(categoryId);

  // 4. The one-way switch: only when a note line would really be read.
  if (existing.result.source === 'notes' && existing.result.noteDirectives.length > 0 && !confirmNoteSwitch) {
    throw new OutOfRangeRefusal(NOTE_SWITCH_MESSAGE, categoryId);
  }

  // 5. Schedules: each must be live and named. Upstream looks a stored entry up by `scheduleId`
  // first and by TRIM(name) only without one, and prints the name, so both are stored (#847).
  // An entry carrying both (a read result saved back) is resolved by its id.
  const scheduleRefs = new Map<number, { id: string; name: string }>();
  if (parsed.some((e) => e.type === 'schedule')) {
    const schedules = (await read(() => rawGetSchedules() as Promise<unknown[]>)) as Array<{ id?: string; name?: string | null; tombstone?: unknown }>;
    const live = (Array.isArray(schedules) ? schedules : []).filter((s) => !s?.tombstone);
    parsed.forEach((entry, index) => {
      if (entry.type !== 'schedule') return;
      if (entry.scheduleId !== undefined) {
        const row = live.find((s) => s.id === entry.scheduleId);
        if (!row) throw new NotFoundRefusal('Schedule', entry.scheduleId, 'actual_schedules_get');
        if (typeof row.name !== 'string' || row.name.trim() === '') throw new OutOfRangeRefusal(UNNAMED_SCHEDULE_MESSAGE(entry.scheduleId), entry.scheduleId);
        scheduleRefs.set(index, { id: entry.scheduleId, name: row.name.trim() });
      } else {
        const wanted = String(entry.name).trim();
        const row = live.find((s) => typeof s.id === 'string' && typeof s.name === 'string' && s.name.trim() !== '' && s.name.trim() === wanted);
        if (!row) throw new NotFoundRefusal('Schedule', String(entry.name), 'actual_schedules_get');
        scheduleRefs.set(index, { id: row.id as string, name: (row.name as string).trim() });
      }
    });
  }

  // 6. Percentage sources: an income category id, or one of the two literals.
  const sources = [...new Set(parsed.flatMap((e) => (e.type === 'percentage' && !PERCENTAGE_SOURCES.includes(e.category) ? [e.category] : [])))];
  if (sources.length > 0) {
    const categories = await read(() => readDrainListing('categories', () => rawGetCategories() as Promise<Array<{ id?: string; is_income?: boolean }>>));
    for (const id of sources) {
      const row = (categories as Array<{ id?: string; is_income?: boolean }>).find((c) => c.id === id);
      if (!row) throw new NotFoundRefusal('Category', id, 'actual_categories_get');
      if (!row.is_income) throw new OutOfRangeRefusal(PERCENTAGE_SOURCE_MESSAGE(id), id);
    }
  }

  // The write: once, never retried, `source` fixed and no `cleanup` key.
  const templates = toStoredAutomations(parsed, existing.currencyCode, scheduleRefs);
  await internalSend('budget/set-category-automations', { categoriesWithTemplates: [{ id: categoryId, templates }], source: 'ui' });

  // The result: the read side's shape, once the stored column shows what was sent (a raw write lands late, #493).
  const T = config.ACTUAL_OP_TIMEOUT_MS;
  const deadline = T > 0 ? opStartedAt + Math.floor(T / 2) : 0;
  // Upstream stores an empty list as a NULL column, which parses to nothing: compare both as [].
  const sent = canonicalJson(templates);
  const { value, matched } = await readUntilMatches(
    () => loadCategoryAutomations(categoryId),
    (v) => templateSource(v.templateSettings) === 'ui' && canonicalJson(parseJsonColumn(v.goalDef).parsed ?? []) === sent,
    DEFAULT_SETTLE,
    deadline,
  );
  return { ...value.result, verified: matched };
}

export default {
  getAccounts,
  resolveFilterId,
  getFinancialAnalysisSnapshot,
  getAccountsWithBalances,
  addTransactions,
  importTransactions,
  createTransfer,
  getTransactions,
  getCategories,
  createCategory,
  getPayees,
  getCommonPayees,
  createPayee,
  getAccountGroups,
  createAccountGroup,
  updateAccountGroup,
  deleteAccountGroup,
  getTags,
  getDashboardPages,
  getDashboardWidgets,
  createDashboardPage,
  renameDashboardPage,
  deleteDashboardPage,
  resetDashboardPage,
  addDashboardWidget,
  updateDashboardWidget,
  removeDashboardWidget,
  copyDashboardWidget,
  updateDashboardLayout,
  createTag,
  updateTag,
  deleteTag,
  getNote,
  getCategoryAutomations,
  applyBudgetTemplates,
  runBudgetCleanup,
  setCategoryAutomations,
  updateNote,
  getBudgetMonths,
  getBudgetMonth,
  setBudgetAmount,
  createAccount,
  updateAccount,
  getAccountBalance,
  deleteAccount,
  updateTransaction,
  deleteTransaction,
  mergeTransactions,
  updateCategory,
  deleteCategory,
  updatePayee,
  deletePayee,
  getRules,
  createRule,
  createRulesBatch,
  updateRule,
  deleteRule,
  upsertRule,
  setBudgetCarryover,
  closeAccount,
  reopenAccount,
  getCategoryGroups,
  createCategoryGroup,
  updateCategoryGroup,
  deleteCategoryGroup,
  mergePayees,
  getPayeeRules,
  setBudgetBatch,
  transferBudgetAmount,
  holdBudgetForNextMonth,
  resetBudgetHold,
  runQuery,
  runBankSync,
  getBudgets,
  listRemoteBudgetFiles,
  switchBudget,
  getBudgetRegistry,
  getIDByName,
  getServerVersion,
  getSchedules,
  getScheduleDates,
  createSchedule,
  updateSchedule,
  deleteSchedule,
  updateTransactionBatch,
  withWriteSession,
  exportBudget,
  importBudget,
  getPreferences,
  getContext,
  notifications,
};
