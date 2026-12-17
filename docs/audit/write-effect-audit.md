# Write-effect audit

<!-- audited-api-version: 26.12.0 -->

Which write tools can report success for an upstream call that completed without doing
anything? This file is the answer, per tool, with the evidence and the date it was taken.

It exists because two instances of that shape (#347, #349) were found by accident, months
apart, and neither by a test. The point of a table is that the next one is found by
looking.

**Read the disposition column as a claim about a specific version.** Everything here was
established against `@actual-app/api` 26.12.0. Upstream can turn a throwing path into a
silent one in any release. The staleness reminder in `.github/workflows/api-surface-drift.yml`
reports when the installed version has moved past the audited one. That lane is
deliberately non-blocking: see "Why the reminder cannot be a gate" below.

### How this version was verified

The table was first built against 26.8.0 and then re-verified mechanically against 26.8.1
by matching each load-bearing upstream construct in the CONFIRMED rows against the newer
source map: both `closeAccount` early returns, the zero-transaction `db.deleteAccount`, the
`balance is non-zero` throw, the bare `db.update` in `reopenAccount`, the `deleteRule` and
`holdForNextMonth` boolean returns, both silent payee returns, and the `calcBufferedAmount`
clamp. All nine still held.

**2026-12-17, 26.12.0 (#704).** The source was extracted again from the installed build (1,195
files) and every construct below was re-read. All of them hold. Locations are under
`loot-core/src/server/`.

| Construct | Location at 26.12.0 |
|---|---|
| `closeAccount` returns silently on a missing or already closed account | `accounts/app.ts:620` |
| `closeAccount` deletes an account with zero transactions | `accounts/app.ts:627` |
| `closeAccount` throws `balance is non-zero` | `accounts/app.ts:671` |
| `reopenAccount` is a bare `db.update` | `accounts/app.ts:708` |
| `deleteRule` returns `false` when a schedule owns the rule | `transactions/transaction-rules.ts:236` |
| `holdForNextMonth` returns `false` when to-budget is not positive | `budget/actions.ts:543` |
| `calcBufferedAmount` clamps | `budget/actions.ts:38` |
| `deletePayee` returns silently on a transfer payee | `db/index.ts:602` |
| `mergePayees` returns silently on a transfer target and filters transfer sources | `db/index.ts:636` |
| `deleteCategory` throws `Category with id <id> not found.` | `budget/app.ts:410` |
| `api/transaction-update` and `api/transaction-delete` return `[]` for an unknown id | `api.ts:740`, `:756` |
| `api/transactions-add` returns `'ok'` unconditionally | `api.ts:704` |
| `api/account-create` ignores a caller supplied id | `api.ts:774` |
| `api/budget-set-amount` does not validate the month | `api.ts:562` |
| `api/budget-set-carryover` validates month and category | `api.ts:581`, `:582` |
| `api/schedule-update` throws `Schedule <id> not found` | `api.ts:1129` |

Three things moved since 26.8.1, none of which needs a new guard:

- `getBudgetRange` (`budget/base.ts:27`) takes the latest month with a budgeted amount as a third
  argument. The range still ends at least 12 months ahead, and now also 3 months after that month,
  up to 60 months ahead. `getBudgetMonths()` leaves the end month out, so the last usable month is at
  least 11 and at most 59 months ahead (probed 2026-12-17: `2027-11` with no future budget, `2028-08`
  with an amount in `2028-06`). Our month guard tests membership in that list, so it follows by itself.
- `api/transaction-update` and `api/transaction-delete` now AWAIT the batch write (`api.ts:745`,
  `:760`). Notes in the code and changelog that call the update un-awaited describe 26.10.0 and
  earlier; the read-back after a split conversion (#489) stays, as a check rather than a wait.
- `updateCategory` (`budget/app.ts:332`) throws on a missing or unknown group and on an update with
  no writable field. An unknown CATEGORY id is still not checked, so our pre-check (#360) stays.

Anyone moving the marker again should do the same and say so
here, because a marker that moves without a re-check is worse than a stale one: it looks
verified.

## How to re-run this audit

`@actual-app/api` ships its full upstream TypeScript source inside its bundle source map,
so the audit runs offline against the exact build installed, with no live server and no
guessing which upstream tag matches the package.

```js
// from the repo root, one off
const fs = require('fs'), path = require('path');
const m = JSON.parse(fs.readFileSync('node_modules/@actual-app/api/dist/index.js.map', 'utf8'));
m.sources.forEach((s, i) => {
  const c = m.sourcesContent[i];
  if (c == null) return;
  const p = path.join('/tmp/upstream', s.replace(/^(\.\.\/)+/, ''));
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, c);
});
```

That yields roughly 1,200 files including all of `loot-core/src/server`. Trace a tool as:
`methods.ts` (the published signature) to `loot-core/src/server/api.ts` (the `api/*`
handler) to the domain app (`accounts/app.ts`, `payees/app.ts`, `budget/app.ts`, ...) to
`db/index.ts`. The base table schema is in `dist/default-db.sqlite`; later columns are in
`dist/migrations/*.sql`.

## What the published documentation is and is not good for

The [API reference](https://actualbudget.org/docs/api/reference/) is authoritative for
SIGNATURES and is how the missing `transferAccountId` parameter on `actual_accounts_close`
was found. It is NOT usable for return values or failure behaviour:

| Method | Documented | Actually returns at 26.12.0 |
|---|---|---|
| `deleteRule` | `Promise<null>` | `boolean`, `false` when a schedule owns the rule |
| `holdBudgetForNextMonth` | `Promise<null>` | `boolean`, `false` when to-budget is not positive |
| `updateTransaction` | `Promise<null>` | array holding only transactions changed through a transfer or by an update to a split parent. `[]` is what an unknown id returns AND what most successful updates return, so it proves nothing |
| `deleteTransaction` | `Promise<null>` | array of the deleted transaction objects, `[]` when nothing matched |
| `addTransactions` | `Promise<id[]>` | the string `'ok'` |
| `updatePayee` | `Promise<id>` | not an id |

The reference documents no error behaviour for a non-existent id anywhere, which is why a
reader who checks the docs concludes there is nothing to check.

## The four shapes

A tool that ends in `return { success: true }` is not wrong by default. When the adapter
throws on failure, the literal is accurate. It becomes a lie in four distinct ways:

- **A, the API already told us.** The call returns `false` or `[]` and the tool discards
  it. This is [CWE-252](https://cwe.mitre.org/data/definitions/252.html). Free to fix.
- **B, guarded early-return.** Upstream checks state and returns without acting
  (`if (!account || account.closed === 1) return;`). Costs one read.
- **C, CRDT phantom insert.** `db.update` does not run a SQL UPDATE. It sends CRDT
  messages, and the apply path INSERTs when the row was absent, so an update against an
  unknown id CREATES a partial row rather than matching nothing.
- **D, unvalidated foreign key.** The write succeeds against a target that does not exist
  and leaves orphans.

## Why the reminder cannot be a gate

The scheduled release train bumps `@actual-app/api` automatically. A blocking staleness
check would fail that train on a routine upstream bump, which is the exact failure #321
was written to remove: a test whose result changed with no commit killed the train for two
nights and blocked a security PR behind a red that nobody had caused. The reminder reports;
a human re-runs the extraction and re-reads the handlers whose disposition depends on
upstream throwing.

## The table

Disposition values:

- **CONFIRMED**: upstream can complete without effect AND no guard in this server catches
  it. Every one has a ticket.
- **SAFE**: either upstream throws, or `src/lib/actual-adapter.ts` or the tool guards it.
  The guard is named so a future reader can check it still exists.
- **UNKNOWN**: not traced. Not a claim of safety.

A finding is only real when BOTH halves fail: upstream no-ops and we do not catch it. Two
of the original ten findings failed that second test and were downgraded (see the
correction on #350), which is why the guard column exists at all.

Where a row says a ticket LANDED, the fix is on the branch that carried this file, not
merely proposed. Where it says OPEN, the ticket exists and the behaviour is still present.

### CONFIRMED

| Tool | Upstream call | Shape | Evidence (line numbers as of 26.8.1; 26.12.0 locations are in the table above where listed) | Ticket |
|---|---|---|---|---|
| `actual_accounts_close` | `closeAccount` | B | `accounts/app.ts:613` early return on missing or already-closed; `:620` deletes a zero-transaction account; `transferAccountId` documented but not exposed by our schema | #357 LANDED |
| `actual_accounts_reopen` | `reopenAccount` | C | `accounts/app.ts:702` bare `db.update`; phantom row is visible in `getAccounts()` | #358 LANDED |
| `actual_accounts_update` | `updateAccount` | C | `db/index.ts` `updateAccount` to `update()` | #360 LANDED |
| `actual_categories_update` | `updateCategory` | C | `budget/app.ts` `updateCategory` to `db.updateCategory`; phantom is INVISIBLE (orphan `cat_group`) | #360 LANDED |
| `actual_category_groups_update` | `updateCategoryGroup` | C | same shape | #360 LANDED |
| `actual_payees_update` | `updatePayee` | C | `payees/app.ts` `batchChangePayees` to `db.updatePayee` | #360 LANDED |
| `actual_payees_delete` (transfer payee) | `deletePayee` | B | `db/index.ts` `deletePayee`: `if (transfer_acct) return;`. Our adapter checked existence only, and `getPayees()` includes transfer payees | #356 LANDED |
| `actual_payees_merge` | `mergePayees` | B | `db/index.ts` `mergePayees`: silent return on a transfer target, silent filter of transfer sources, raw TypeError on an unknown id | #356 LANDED |
| `actual_rules_delete` (schedule-owned) | `deleteRule` | A | `transactions/transaction-rules.ts:236` returns `false`; the tool discarded it | #355 LANDED |
| `actual_budgets_hold_for_next_month` | `holdBudgetForNextMonth` | A | `budget/actions.ts` returns `false` when to-budget is not positive | #355 LANDED |
| `actual_transactions_create` | `addTransactions` | D | `accounts/sync.ts:961` never validates `acctId`; `api.ts:552` returns `'ok'` unconditionally | #359 LANDED |
| `actual_accounts_create` | `api/account-create` | D | `loot-core/src/server/api.ts` destructures ONLY `account.name`, `account.offbudget`, `account.closed` and `initialBalance`, then calls `account-create`, which mints its own id via `insertWithUUID`. Our schema published an optional `id` that upstream discards, so a caller supplying one got `{success:true}` plus an account under a DIFFERENT id, and a not-found from the very next `actual_accounts_get_balance`. Fixed by REMOVING the field: there is no id to honour, so typing it would only have made an unusable field look deliberate | #380 LANDED |
| `actual_budgets_set_amount` (month) | `setBudgetAmount` | D | `api.ts:466` omits the `validateMonth` its three siblings call, and the tool's schema did not check the format either. The guard now refuses any month outside the budget's own bounds, which upstream `getBudgetRange` computes as earliest-transaction-month minus 3 to current-month plus 12, or, since 26.12.0, 3 months past the latest budgeted month when that is later (at most 60 months ahead). The end month itself is excluded from the month list our guard reads, so the last usable month is 11 months ahead, or 2 months past the latest budgeted month, up to 59 months ahead. A budget with no transactions yet therefore cannot be back-filled further than 3 months, which is upstream's rule, not ours | #361 LANDED |

### SAFE

| Tool | What makes it safe |
|---|---|
| `actual_accounts_delete` | verify-after in the tool (#347) |
| `actual_budgets_apply_templates` | #841: the adapter checks the flag, month, budget type, category and the template notes before one non-retried internal send, then re-reads the month and returns the diff with `verified`; a handler that does nothing shows as an empty `changes`, not as success |
| `actual_budgets_run_cleanup` | #841: same guards and the same re-read diff after one non-retried internal send; `cleanup-no-funds` and `cleanup-applied-with-errors` come back as a `notice` |
| `actual_categories_set_automations` | #842: the adapter checks both editor flags, the category, the note switch, schedules and percentage sources before one non-retried internal send, then re-reads the stored automations and returns `verified` |
| `actual_budgets_import` | fixed in #349 |
| `actual_transactions_delete` | adapter pre-flight by id with `splits: 'all'` (#212/#305); upstream also returns `[]` |
| `actual_transactions_merge` | adapter pre-flight of both ids with `splits: 'all'` (#514): not found, split child, different accounts and different amounts are typed refusals before the write; upstream `mergeTransactions` also throws before any write on the same cases |
| `actual_transactions_update` | same pre-flight (#212/#305); a plain-to-split conversion is also read back after the write (#489), because up to 26.10.0 upstream `api/transaction-update` did not await the batch update it starts (it does at 26.12.0; the read-back stays as a check) |
| `actual_categories_delete` | adapter pre-check, AND upstream throws `Category with id X not found.` |
| `actual_category_groups_delete` | tool pre-check against `getCategoryGroups()`, which includes hidden groups when called with no argument |
| `actual_schedules_delete` | tool pre-check against `getSchedules()`, plus constraint-error translation |
| `actual_schedules_update` | upstream throws `Schedule X not found` (`api.ts:1129`) |
| `actual_tags_delete` | adapter pre-check against `getTags()` |
| `actual_account_groups_update` | adapter pre-check against `getAccountGroups()`, throwing `NotFoundRefusal`, in the SAME queued operation as the write (#429) |
| `actual_account_groups_delete` | same adapter pre-check (#429). Note the delete is not purely its own table: upstream nulls `account_group_id` on every member account first, which is why it claims no listing preservation |
| `actual_tags_update` | adapter throws `notFoundMsg('Tag', ...)` |
| `actual_dashboard_pages_create` | #707: upstream appends an empty page and returns its id, which the tool returns; one raw call, never retried |
| `actual_dashboard_pages_rename` | #707: upstream creates a ghost page for an unknown id, so the adapter lists the pages first and throws `NotFoundRefusal` in the SAME queued operation as the write |
| `actual_dashboard_pages_delete` | #707: upstream does nothing for an unknown id, so the same adapter pre-check applies; the only page is refused with a `ConflictRefusal` before the write (upstream also throws `Cannot delete the last dashboard page`) |
| `actual_dashboard_pages_reset` | #707: upstream does nothing for an unknown id, so the same adapter pre-check applies; a reset replaces the widgets with the 12 defaults and has no undo |
| `actual_dashboard_widgets_add` | #708: upstream silently overwrites an existing widget id, so the adapter generates the id itself and a caller never supplies one; an unknown page is refused (`NotFoundRefusal`) and a custom report id is checked, in the SAME queued operation as the write; one raw call, never retried |
| `actual_dashboard_widgets_update` | #708: upstream creates a ghost row for an unknown id and replaces `meta` whole, so the adapter reads the widget first (`NotFoundRefusal`), checks `meta` against the stored type (`ConflictRefusal`) and sends only `id` and `meta` |
| `actual_dashboard_widgets_remove` | #708: upstream is silent on an unknown id, so the same adapter pre-check applies; removal has no undo |
| `actual_dashboard_widgets_copy` | #708: upstream throws for an unknown widget but does not check the target page (an orphan), so the adapter checks both; not idempotent, never retried |
| `actual_dashboard_layout_update` | #708: upstream creates a ghost row for an unknown id, so the adapter checks the page and that every id is on it before any write, and sends only `id`, `x`, `y`, `width` and `height` |
| `actual_rules_update` | adapter throws `Rule with id <id> not found` |
| `actual_payees_delete` (unknown id) | adapter pre-check against `getPayees()` |
| `actual_budgets_set_amount` (unknown category) | adapter pre-check since #89 |
| `actual_budgets_set_carryover` | upstream validates BOTH month and category |
| `actual_budgets_reset_hold` | `setBuffer(month, 0)`, no conditional path |
| `actual_transfers_create` | adapter validates both accounts, refuses closed ones, and requires the destination transfer payee |
| `actual_notes_update` | the tool validates the entity id against four listings to prevent orphan notes |
| `actual_session_close` | pool only, not an Actual write |

### Scope: which tools belong in this table at all

Every tool that WRITES. Read-only tools (`*_get`, `*_list`, `*_search_by_*`, `*_summary_*`,
`actual_entities_search`, `actual_server_info`, `actual_preferences_get`,
`actual_session_list`, `actual_get_id_by_name`) cannot report success for a write that did
not happen, so they are out of scope by construction and are deliberately absent.

`actual_query_run` is the one judgement call: it is read-oriented and its SQL is checked by
`src/lib/query-validator.ts`, but it is the only tool that could in principle reach a write
path through raw SQL. Listed as UNKNOWN rather than assumed read-only.

**RESOLVED by #379: it is read-only, and that is now a claim this server PUBLISHES.** The
tool is annotated `readOnlyHint: true`, which means it no longer requires a row here, so the
determination has to be recorded somewhere or the two documents silently disagree. Two
independent gates, either sufficient alone. `validateQueryShape`
(`src/lib/query-validator.ts`) blanks string literals first, rejects stacked statements,
applies a keyword denylist, and then a terminal ALLOWLIST (`^SELECT\s+` or a bare
identifier) which makes the denylist non-load-bearing. And the string never becomes SQL at
all: `adapter.runQuery` parses it into an ActualQL `q()` object, and `parseWhereClause`
throws on anything it does not recognise rather than dropping it.

### UNKNOWN

Not traced in the 2026-08-25 pass. Absence from the CONFIRMED table is not evidence of
safety.

These are ROWS rather than a prose comma-list, and that is the point of #386 rather than a
formatting preference. The membership gate matched a backticked name ANYWHERE in this file, so a
new write tool satisfied it by being appended to a sentence, with no verdict and no evidence, and
was then invisible forever because nothing counted a prose list or aged it out. The gate now
requires a table row, which makes the cheapest way to satisfy it also the way that records
something.

| Tool | Why it is here | Next step |
|---|---|---|
| `actual_schedules_create` | traced 2026-10-13 for #547: an OMITTED payee or account was stored as a rule condition that can never match, so the schedule never linked; the adapter now strips it in the same drain (`tests/unit/schedules_dead_conditions.test.js`, E2E link proof). An unvalidated (non-existent) account or payee id is still not traced | trace `createSchedule` for an unvalidated account or payee id |
| `actual_budgets_switch` | not traced; changes session state rather than budget data | confirm the preference write cannot silently no-op |
| `actual_budgets_export` | not traced; writes a zip rather than calling a write API | confirm a failed write surfaces rather than returning a path |
| `actual_budgets_transfer` | partial application answered by #518 and #539: the two budget-set-amount writes are separate raw calls, each awaited on its own (no `batchBudgetUpdates` bracket since #539), so each write is applied locally before the next starts and an apply failure is returned. A failed second write LEAVES the first applied (no rollback); the adapter reports it as `Partial transfer: ...` with the old and new source amount, says the target is unchanged only for a deterministic rejection (an infrastructure error reports its outcome as unknown), and keeps the original error text so infrastructure classification still drops the pool. A cooperative deadline (0.75 of `ACTUAL_OP_TIMEOUT_MS`) between the writes stops an abandoned operation from making the second write. Under the former bracket both writes were applied in one sqlite transaction, but an apply failure was a detached rejection that exited the server (#539). Silent success of each write is not traced. | trace the two budget-set-amount writes for a silent no-op (compare the actual_budgets_set_amount month finding in CONFIRMED) |
| `actual_budget_updates_batch` | traced in #516, changed in #539: `adapter.setBudgetBatch` (the tool no longer calls the raw api). NOT atomic, no rollback: a mid-batch failure LEAVES earlier writes applied. Each item gets its own verdict, with category and month guards applied before any write. Since #539 there is no `batchBudgetUpdates` bracket: each raw write is awaited on its own, upstream applies it (`_sendMessages`, then `applyMessages`) before the call returns and rethrows an apply failure, so `succeeded` means applied locally and a failed apply is that item's `failed` entry. Before #539 upstream `api/batch-budget-start` ran `batchMessages` un-awaited and `api/batch-budget-end` returned before the queued messages were applied, so an apply failure was a detached rejection that reached the `unhandledRejection` handler in `src/index.ts` and exited the server after `succeeded` was reported. Cost: one apply per write; the server sync is the debounced `scheduleFullSync`, so it runs once, except under `NODE_ENV=test`, where upstream awaits `fullSync()` per write. Verified against the shipped `dist/index.js` of `@actual-app/api` 26.10.0. | none; the non-atomic contract is stated in the tool description |
| `actual_categories_create` | not traced | trace for an unvalidated `group_id` (shape D) |
| `actual_category_groups_create` | not traced | trace for a silent duplicate-name outcome |
| `actual_rules_create` | traced in #485: upstream `createRule` checks field, operator and nullability only and stores a rule whose category, payee or account id does not exist. `adapter.createRule` now refuses a missing reference with a `NotFoundRefusal` (`assertRuleReferencesExist`, listings read inside the write cycle) | `link-schedule` values are not checked; `upsertRule`, `updateRule` and `updatePayee`'s default-category rule write stay unguarded (#522) |
| `actual_rules_create_batch` | traced in #485: `adapter.createRulesBatch`, one write cycle, the same reference guard per item, no retry on a create, each upstream rejection reported per item. NOT atomic: a mid-batch failure leaves earlier rules created | none; the non-atomic contract is stated in the tool description |
| `actual_rules_create_or_update` | not traced | same as `actual_rules_create`, plus the update branch |
| `actual_payees_create` | not traced | trace for a silent merge into an existing payee |
| `actual_tags_create` | not traced | trace for a silent no-op on a duplicate tag |
| `actual_account_groups_create` | not traced | trace for a silent duplicate-name outcome, the same shape as `actual_category_groups_create`. Upstream sends `api/account-group-create` and returns an id; whether a duplicate name mints a second group or returns the existing one is unverified (#429) |
| `actual_transactions_import` | not traced; **do this one next** | `importTransactions` routes to `reconcileTransactions`, which takes `acctId` without looking it up, so it may share `actual_transactions_create`'s shape D exactly |
| `actual_transactions_update_batch` | not traced | trace whether a failed entry can leave a partial field write |
| `actual_bank_sync` | not traced; reaches a THIRD PARTY, so the effect is not ours alone | trace what a provider-side failure returns |
| `actual_query_run` | not traced; read-only in practice but not by construction | confirm no statement shape reaches a write path |

`actual_accounts_create` and `actual_schedules_create` were missing from this file entirely
until the architectural review of PR #367 noticed. That is the failure mode this document
warns about in its own opening: a table that silently omits a case reads as coverage. A
membership test that fails CI when an `IMPLEMENTED_TOOLS` entry appears in no row would make
it structural rather than a matter of care, and is tracked in #370.

`actual_accounts_create` has since been traced (#380) and moved to CONFIRMED, which is what
an UNKNOWN entry is for: the list shrinks as tools are worked, and an entry leaving it is the
normal outcome rather than a correction.

The "do this one next" marker above is deliberate: an UNKNOWN list with no ordering is a list
nobody starts.

## Two findings that were WRONG, and why the guard column exists

The first pass of this audit traced `methods.ts` to `api.ts` to the domain handler to
`db/index.ts`, and it traced the tool files. It did not check `src/lib/actual-adapter.ts`
method by method. Two findings were overstated as a result:

- **`budgets_set_amount` was reported as accepting an unknown category.** It has not since
  #89: `adapter.setBudgetAmount` reads `getCategories()` and throws. Only the month-range
  half survived.
- **The update family was reported as six tools.** `adapter.updateTag` and
  `adapter.updateRule` already throw a not-found. Four remain.

So a finding is only real when BOTH halves fail: upstream can complete without effect AND
no guard in this server catches it. Trace upstream, then trace the adapter method, then
trace the tool. Skipping the middle step produced a 20 percent false-positive rate on the
first pass.

## Where a guard belongs (#371, #376)

EVERY read-then-write guard now lives in `src/lib/actual-adapter.ts`, not in the tool. The
list is closed, and it took two passes to close it, which is why this section exists: an
earlier version of this paragraph stated the rule as universal while five guards still sat
in the tool layer, including `rules_delete`, which is a CONFIRMED row in the table above. The
audit's own headline example was on the wrong side of the rule the audit stated.

- #371 moved `accounts_close`, `accounts_reopen` and `budgets_hold_for_next_month` (from
  #355/#357/#358).
- #376 moved the remaining five: `rules_delete`, `category_groups_delete`,
  `schedules_delete`, `rules_create_or_update` and `notes_update`.

Along the way #376 dropped the direct `@actual-app/api` imports in `src/tools/` from five
files to one (`budget_updates_batch.ts`, a batch of pure writes, which is a different
pattern), and cut `notes_update` from FIVE api lock cycles to one: it issued four
`adapter.get*` calls through `Promise.all` plus a write, and `Promise.all` only made that
look concurrent, because the api mutex is process-global.

`actual_accounts_delete` is deliberately not in that list: its guard is a verify-AFTER (#347),
not a read-then-write, and the SAFE table already records it as living in the tool.

The single-cycle read-decide-write property never required the raw api. `queueWriteOperation`
holds the api lock for its whole body, so a read, a decision and a write inside ONE call to
it are one cycle. Putting it in the adapter keeps `retry` on the reads, keeps one
observability call site per operation, and leaves no unguarded `adapter.*` method for a
future caller to reach for. That last one is not hypothetical: `adapter.deleteRule` sat
callerless and unguarded, and calling it directly silently failed to delete a schedule-owned
rule, which is precisely the #355 defect the TOOL had already fixed.

The tool owns the schema and the response wording; the adapter owns whether the write is
allowed to happen.

## The tests this class needs

Two habits, learned from the tickets above:

- **Assert the EFFECT, not the call.** Several E2E tests called a write tool and logged a
  checkmark. They passed whether or not anything happened, which is the same failure the
  tools had.
- **Check the stub is telling the truth.** `tests/unit/rules_delete.test.js` stubbed
  `deleteRule` as returning `undefined`, encoding the same wrong assumption the tool made.
  A stub that mirrors the bug cannot catch the bug.
- **A test that accepts BOTH outcomes cannot fail.** The `holdForNextMonth` integration
  proof passed on success OR on a "nothing was held" refusal, because the fixture's To
  Budget was unknown, so a regression to always-refusing stayed green in both the E2E and
  the manual suite. #369 made the fixture deterministic instead: an on-budget account
  created with a positive starting balance books that balance as INCOME for the month, and
  To Budget is computed from income minus what is already allocated, so seeding one
  guarantees the success branch. Verified both ways: the rewritten test passes on a clean
  build and FAILS against a build whose `holdBudgetForNextMonth` always returns 0.
- **Stub BELOW the thing under test, not at it.** When #376 moved these guards into the
  adapter, five unit tests kept passing while testing nothing, because they stubbed
  `adapter.withWriteSession` as a pass-through: once the guard lives in the adapter, that
  stub removes it. The working seam is `_setSkipApiInitForTests(true)` plus RAW api stubs
  installed BEFORE the adapter import, since `actual-adapter.ts` destructures the api
  functions at module load and a stub applied afterwards is captured by nobody.

A cheap way to prove a new test is not vacuous: remove the guard from `dist/`, confirm the
test fails, restore it, confirm the test passes. Every fix in this audit was checked that
way.
