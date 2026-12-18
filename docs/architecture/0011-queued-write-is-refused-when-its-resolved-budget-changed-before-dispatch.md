# 0011. A queued write records its resolved budget at enqueue and is refused at dispatch if that budget changed

- Status: accepted
- Date: 2026-12-18

## Context

`queueWriteOperation` in `src/lib/actual-adapter.ts` captures the session id and request store when a write is issued, but the budget the write runs against is resolved later, inside the drain, from the session's selection as it is at that moment. `switchBudget` commits a new selection and does not wait for the session's queued writes. The drain starts up to `WRITE_SESSION_DELAY_MS` (100 ms) after the enqueue, so a client that sends a write and then `budgets_switch` before the write's reply arrives gets the write applied to the budget it switched to. The ACL check at enqueue also ran against the old budget. Reproduced at 6c73dce2 with a stubbed api: the write ran with `loaded === 'budget-B'`. Needs a client that pipelines requests on one session; a client that waits for each reply never hits it.

## Options considered

### A. Document that requests on one session must not be pipelined across a switch

- Pros: no code.
- Cons: the write still lands in the wrong budget, silently.

### B. Record the resolved budget at enqueue and refuse the write at dispatch if it changed (chosen)

- Pros: never writes to a budget the caller did not have selected; small, local change; the caller is told and can re-issue.
- Cons: the write is refused rather than applied.

### C. Make the drain load the enqueue-time budget for that entry

- Pros: the write is applied as issued.
- Cons: loads a budget the session no longer has selected, against the per-session invariant every other path keeps (#390 class), and moves the singleton under concurrent sessions.

## Decision

Option B. The maintainer accepted it on 2026-12-18 ("Follow suggestions").

- The comparison is on the RESOLVED budget (`syncId` and `serverUrl`), never on raw `sessionBudgetState`. The raw map would refuse a write after the #189 preference restore (a lazy memoization, not a switch) and would miss a redirect through the principal-wide discovery preference that `switchBudget` writes.
- `getActiveBudgetConfig` is split: a side-effect-free `resolveActiveBudget()` (no api call, no lock, no load, no `setSessionBudget`, no preference write, optional explicit request store) and `getActiveBudgetConfig`, which calls it and only adds the #189 memoization.
- `queueWriteOperation` records `budgetAtEnqueue` from the pure resolver when a session id is set (`'unresolved'` if resolution throws, `undefined` with no session id, in which case no check runs).
- `processWriteQueue` checks twice, both after the #563 liveness check so an ended session still reports `SESSION_ENDED_BEFORE_WRITE`: once directly after it (covers the debounce window without loading the new budget) and once after `ensureLoadedBudgetMatchesSession()` with nothing awaited before the operation (a switch can commit while the op waits). A mismatch rejects only that entry with `ConflictRefusal` and the fixed text `The active budget changed after this write was issued and before it ran, so it was not applied. Check which budget is active and re-issue the write if it is still wanted.` The first check's resolution is wrapped, so nothing from the resolver reaches the batch-level catch. An `'unresolved'` entry is a mismatch when the target now resolves, and otherwise is left to the drain precondition's own refusal.
- The refusal is a typed refusal, so `isRetryableError` excludes it and the pool connection is kept; the batch-end `api.sync()` still runs.

## Consequences

- A pipelined write followed by a switch is refused instead of landing in the new budget. The caller can check which budget is active and re-issue.
- This is write integrity, not the ACL boundary: `switchBudget` already enforces the allow-list and the check only refuses, never widens.
- A switch A to B to A inside the window is undetected, and the write lands on A as issued.
- A batch whose first entry has no pool entry runs its init-time budget load (for the last enqueuer's context) before any per-entry check, so the first check avoids a load only on the pooled branch. The authoritative check still refuses the write.
- Every budget-changing `switchBudget` branch commits after its api lock is released, and the `_skipApiInitForTests` fast path takes no lock at all; outside that path only the no-op branch (already on the target budget) commits lock-free. The checks therefore cannot rely on the drain's lock to hold a switch off.
- The single-write path `withActualApiWrite` is out of scope: it resolves the budget under the api lock with no debounce window, and stays safe only because its lock acquisition carries an affinity hint while `switchBudget`'s acquisitions are unhinted barriers. A later hint on the switch would reopen the race there.
- A write issued AFTER a `switchBudget` on the same session whose load is still in flight is pinned to that switch's target (a per-session pending-switch record, set before the switch's first await and cleared in its finally). `queueWriteOperation` waits for the switch to settle outside every lock (the switch may itself be waiting for the api lock, so waiting inside the drain would deadlock), then records the target. If the switch committed, the write runs on the new budget the client chose. If the switch failed, the session still resolves to the old budget, which differs from the recorded target, so the write is refused; it is never applied to the target and never silently to the old budget.
- `importBudget` does not depend on the active budget, so it passes `budgetIndependent: true` and is never pinned or refused by a switch.
- An enqueue-time budget of `'unresolved'` (no default budget configured and no selection) is covered by a test in its own process, `write_queue_budget_switch_no_default.test.js`, because config loads at import.
- A session whose budget comes from the saved per-caller preference is also refused when a sibling session of the same caller switches before the write runs (the preference is principal-wide, ADR step 2).
- The wait for a pending switch is bounded from the write's issue time by `ACTUAL_OP_TIMEOUT_MS` (disabled at 0 or less) and fails with the same "not dispatched" error as a queue stall; once it expired the continuation cannot enqueue the write, so it never runs after a late settle. The ACL for such a write is enforced after the switch settles, against the budget the session is then on, still before queue insertion.
- The authoritative check also refuses when the budget file actually loaded is not the pinned one (a drain's loader can select B after a sibling moved the shared preference while another sibling restores A through the lock-free switch branch; the selection then matches the pin but the loaded file does not). It applies to a concrete pin only.
- A write behind a switch to B that failed still runs on B if a separate, successful switch to B commits before dispatch: the write follows the session's resolved budget at dispatch, not the specific switch it waited for. Accepted.
- The rule is "refused when its resolved budget differs at a check": A to B and back to A before dispatch runs on A, and switching to the already selected budget refuses nothing. `actual_budgets_import` is excluded (it creates a new budget; it neither waits for a pending switch nor is refused).

## Sources

- `src/lib/actual-adapter.ts` (`queueWriteOperation`, `processWriteQueue`, `getActiveBudgetConfig`, `switchBudget`, at 6c73dce2)
- `src/lib/retry.ts` (`isRetryableError`), `src/lib/apiLock.ts`
- https://github.com/agigante80/actual-mcp-server/issues/909
- https://github.com/agigante80/actual-mcp-server/issues/563
- https://github.com/agigante80/actual-mcp-server/issues/189

All checked 2026-12-18.

## Revisit when

- A client needs the write applied as issued rather than refused: then weigh option C again, with a per-entry budget load that keeps the per-session invariant.
- `switchBudget` gains an affinity hint on its lock acquisition: then `withActualApiWrite` needs the same check.
