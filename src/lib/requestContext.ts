import { AsyncLocalStorage } from 'async_hooks';

/**
 * Per-request AsyncLocalStorage. Carries the active MCP sessionId and the
 * allow-listed budget sync IDs across async boundaries so adapter / tool
 * code can identify the request without threading arguments through every
 * layer.
 *
 * Producer: src/server/httpServer.ts wraps each `transport.handleRequest()`
 * call in `requestContext.run({ sessionId, allowedBudgets }, …)`.
 *
 * Consumers:
 *   * src/lib/actual-adapter.ts: pool-vs-legacy branch decision via
 *     `requestContext.getStore()?.sessionId` (see #134).
 *   * src/lib/actual-adapter.ts: ACL enforcement at the top of withActualApi
 *     via `requestContext.getStore()?.allowedBudgets` (see #156).
 *
 * Lives in src/lib/ rather than src/server/ to avoid the circular import that
 * would otherwise exist between httpServer.ts and actual-adapter.ts.
 *
 * Note: `allowedBudgets` semantics mirror the budget-acl middleware output.
 * `['*']` means unrestricted; `[]` means no access. When `allowedBudgets` is
 * undefined (e.g. stdio mode or no requestContext.run wrapper), the adapter
 * falls back to its trusted-local short-circuit when AUTH_PROVIDER is not
 * 'oidc'.
 */
export interface DiscoveredBudget {
  syncId: string;
  name: string;
  encrypted: boolean;
}

export interface BudgetAccess {
  allowed: string[];
  discoveredBudgets?: DiscoveredBudget[];
}

export interface RequestStore {
  discoveredBudgets?: DiscoveredBudget[];
  sessionId?: string;
  // Correlation id stamped on every log line (#221). Taken from an inbound
  // `X-Correlation-ID` header when present, otherwise generated per request.
  requestId?: string;
  allowedBudgets?: string[];
  // Authenticated principal (OIDC subject, or a stable constant for static-bearer
  // mode). Used by the per-principal budget preference (#189) to restore a user's
  // last active budget after a restart. Undefined when there is no authenticated
  // identity (stdio / auth-disabled), in which case the preference simply no-ops.
  principal?: string;
  // #348: which transport opened this scope. Only stdio sets it.
  //
  // It exists for ONE decision: switchBudget must not materialise a
  // connection-pool entry for a stdio session. The pool's idle clock is
  // refreshed by connectionPool.touch(), which is called only from
  // httpServer.ts, so a stdio entry would never be touched, would expire after
  // SESSION_IDLE_TIMEOUT_MINUTES, and cleanupIdleConnections would tear it down. Since #392 that
  // teardown takes the api mutex and re-checks expiry, so it is no longer a mid-operation hazard,
  // but an entry that is never refreshed still expires, and that is the reason stdio stays off
  // the pool.
  // Keeping stdio off the pooled branch entirely is simpler and safer than
  // teaching the pool a second liveness model.
  transport?: 'http' | 'stdio';
  // #908: warnings the write queue raises for ONE tool call (today: a queued write whose server
  // sync failed). executeToolCall opens a fresh array per call, so a JSON-RPC batch on one HTTP
  // request cannot share it, and the framing appends each distinct text once after a successful
  // result. Content-only: scripts and startup callers have no array and keep only the log line.
  writeWarnings?: string[];
}

export const requestContext = new AsyncLocalStorage<RequestStore>();
