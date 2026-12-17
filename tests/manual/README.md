# Integration Test Suite

Manual integration tests for the Actual Budget MCP server. Tests connect to a
**running** MCP server over HTTP and exercise the full JSON-RPC protocol — no
mocking. Results are printed to stdout.

---

## Directory Layout

```
tests/manual/
├── README.md                  ← this file
├── index.js                   ← entry point (7 lines)
├── runner.js                  ← orchestrator: CLI parsing, level dispatch,
│                                 end-of-test cleanup prompt, process.exit()
├── mcp-client.js              ← MCP transport: createClient(), session lifecycle,
│                                 AbortController timeout, auto-reconnect/retry
├── cleanup.js                 ← standalone cleanup: finds and removes all
│                                 MCP-Test-* / MCP-Cat-* / MCP-Group-* / MCP-Payee-*
│                                 / MCP-Rule-* data left by test runs
├── compact-calls.js           ← the compact tool calls the support code makes (listings,
│                                 deletes, closes), one place, shapes read from src/compact/
└── tests/
    ├── sanity.js              ← read-only protocol checks (tool count, server version, SQL, etc.)
    ├── smoke.js               ← sanity + account balances, categories, recent txns
    ├── account.js             ← account lifecycle: create → update → close → reopen
    ├── category-group.js      ← category group: create, update, delete (+ nil-UUID negative test)
    ├── category.js            ← category: create, update, delete, verify absence (requires categoryGroupId)
    ├── payee.js               ← payee: create, update, merge (read-back target present), payee rules, delete
    ├── transaction.js         ← transaction: create, get, update, filter, import (T6 read-back), delete
    ├── budget.js              ← budget: list/switch budgets, amounts, carryover, hold, transfer, batch
    ├── rules.js               ← rules: create (with/without op), update, delete, verify absence
    ├── schedule.js            ← schedules: get, create (one-off + recurring), update, delete, negative UUID test
    ├── schedule_dates.js      ← schedule dates (#479): next dates, weekend move, completed, one-off, refusals
    ├── notes.js               ← notes: round-trip set/get, clear, budget-month template, orphan id guard
    ├── category_automations.js ← experimental list_entities category_automations (#840) and manage_categories set_automations (#842, negatives only); skipped when not published
    ├── budget_templates.js    ← experimental apply_templates / run_cleanup (#841); negatives only, skipped when not published
    ├── batch_uncategorized_rules_upsert.js
    │                          ← uncategorized txns · update_batch · rules_create_or_update (idempotency)
    └── advanced.js            ← composite functions: extendedTests, fullTests,
                                  advancedTests (bank sync, raw SQL)
```

---

## Test Levels

| Level | Writes? | What runs |
|---|---|---|
| `sanity` | No | Protocol checks: tool count, server info, Actual Budget server version, SQL validation, GraphQL rejection |
| `smoke` | No | Sanity + account balances, category/group listing, last 3 transactions |
| `normal` | Yes | Smoke + full account lifecycle (create → update → close → reopen) + notes round-trip |
| `extended` | Yes | Normal + category groups, categories, payees, transactions |
| `full` | Yes | Extended + budgets, rules, schedules, batch/uncategorized txns, advanced queries |
| `cleanup` | Yes | Standalone: finds and deletes all MCP-Test-* / MCP-Cat-* / MCP-Group-* / MCP-Payee-* / MCP-Rule-* data |

Tests cascade upward — `extended` always includes `normal` which includes `smoke`.

---

## Usage

### npm scripts (recommended)

```bash
npm run test:integration              # sanity (default)
npm run test:integration:sanity
npm run test:integration:smoke
npm run test:integration:normal
npm run test:integration:extended
npm run test:integration:full
npm run test:integration:cleanup
```

The modules call the compact tools, so a direct `npm run test:integration:*` run against a server on the default surface (compact since #680: 15 tools) must set `EXPECTED_TOOL_COUNT`. For `legacy` and `all`, take the number from the `[TOOLSETS] Publishing N of M` line the server logs at startup.

### Direct invocation

```bash
node tests/manual/index.js [MCP_URL] [TOKEN] [LEVEL] [CLEANUP]
```

| Argument | Default | Description |
|---|---|---|
| `MCP_URL` | `http://localhost:3601/http` | MCP server URL — bearer instance (port 3601) |
| `TOKEN` | `MCP-BEARER-LOCAL-a9f3k2p8q7x1m4n6` | Bearer token (without the `Bearer ` prefix) |
| `LEVEL` | *(prompt)* | `sanity` \| `smoke` \| `normal` \| `extended` \| `full` \| `cleanup` |
| `CLEANUP` | *(10s prompt)* | `yes`/`y` auto-delete · `no`/`n` preserve · omit for interactive |

> **Two MCP instances are running:**
> - Port **3600** `actual-mcp-server-backend` — OIDC/Casdoor auth (for LibreChat/LobeChat human users)
> - Port **3601** `actual-mcp-bearer-backend` — static bearer auth ← **default for automated tests**

### Environment variables

| Variable | Description |
|---|---|
| `MCP_SERVER_URL` | MCP server URL |
| `MCP_AUTH_TOKEN` | Bearer token |
| `MCP_TEST_LEVEL` | Test level |
| `ACTUAL_SERVER_URL` | Shown in cleanup prompt (default `http://localhost:5006`) |
| `EXPECTED_TOOL_COUNT` | Expected registered tool count (default `100`) |
| `MCP_TEST_BANK_SYNC` | Enable bank sync tests (default `false`, set to `true` to enable) |

Variables are loaded from the project root `.env` automatically.

### Bank Sync Testing (Optional)

The `actual_bank_sync` tool tests are **skipped by default** because they:
- Make real provider API calls (a GoCardless account has a small daily quota)
- Require real GoCardless or SimpleFIN credentials configured
- Will fail immediately for budgets with only local accounts

**To enable bank sync tests:**

```bash
# Set environment variable before running tests
export MCP_TEST_BANK_SYNC=true
node tests/manual/index.js http://localhost:3601/http "$BEARER" full

# Or inline
MCP_TEST_BANK_SYNC=true node tests/manual/index.js http://localhost:3601/http "$BEARER" full
```

**What gets tested when enabled:**
1. **Negative path** — non-existent account UUID returns actionable error
2. **Per-account validation** — iterates all accounts:
   - Local accounts: validates immediate error with "local account" message
   - Bank-linked accounts: attempts sync and checks the report (`newTransactions`, `matchedTransactions`, `updatedAccounts` as `{ count, ids }`, plus `truncated`)
   - Closed accounts: validates the immediate "is closed" refusal
   - Rate limit/auth failures: logged but don't fail the test run

**Pre-checks (always tested, even when MCP_TEST_BANK_SYNC=false):**
- Global sync (no accountId) immediately rejects when no bank-linked accounts exist
- Per-account sync immediately rejects local accounts before attempting provider call
- Both validated in E2E tests ([tests/e2e/docker-all-tools.e2e.spec.ts](../e2e/docker-all-tools.e2e.spec.ts#L1578-L1620))

**Tip:** Use `scripts/direct-sync/bank-sync-direct.mjs` to test bank connectivity outside the MCP layer (see [scripts/README.md](../../scripts/README.md)).

### Examples

```bash
# Quickest — sanity only, no writes (bearer instance, default)
BEARER="MCP-BEARER-LOCAL-a9f3k2p8q7x1m4n6"
node tests/manual/index.js http://localhost:3601/http "$BEARER" sanity

# Extended CRUD, preserve data for inspection afterwards
node tests/manual/index.js http://localhost:3601/http "$BEARER" extended no

# Full test run, auto-delete on completion
node tests/manual/index.js http://localhost:3601/http "$BEARER" full yes

# Clean up leftover test data from interrupted runs
node tests/manual/index.js http://localhost:3601/http "$BEARER" cleanup

# Or rely on runner.js defaults (no args needed when running locally)
node tests/manual/index.js
```

---

## Test Data Naming

All entities created by tests use timestamped names so they can be identified and
cleaned up safely even after a partial or failed run.

| Entity | Name pattern |
|---|---|
| Account | `MCP-Test-{ISO-timestamp}` |
| Category group | `MCP-Group-{ISO-timestamp}` |
| Category | `MCP-Cat-{ISO-timestamp}` |
| Payee | `MCP-Payee-{ISO-timestamp}` |
| Rule condition value | `MCP-Rule-{description}` |
| Transaction notes | `MCP-Transaction-{ISO-timestamp}` |

The `cleanup` level matches on these prefixes and is safe to run repeatedly.

---

## Architecture

### Client object

`mcp-client.js` exports `createClient({ url, rl })`. It returns a plain object:

```js
const client = createClient({ url: MCP_URL, rl });
client.setToken('Bearer abc123');
await client.initialize();
const accounts = await client.callTool('list_entities', { type: 'account' });
```

The client owns all transport state (`sessionId`, `requestId`) as closure variables.
It handles:
- 30-second `AbortController` timeout on every request
- Auto-reconnect on session expiry, socket hang up, or timeout

### Context object

Test functions pass a shared mutable `context` object to accumulate IDs created
during a run. Each module documents which keys it reads and writes.

```
context shape:
  accountId        ← written by account.js
  accountName      ← written by account.js
  categoryGroupId  ← written by category-group.js
  categoryId       ← written by category.js
  payeeId          ← written by payee.js
  payeeId2         ← written by payee.js (null'd after merge)
  transactionId    ← written by transaction.js
  ruleId           ← written by rules.js
  ruleWithoutOpId  ← written by rules.js
  rulesUpsertId    ← written by batch_uncategorized_rules_upsert.js
  scheduleOneOffId ← written by schedule.js
  scheduleRecurId  ← written by schedule.js
```

Each test module gracefully skips if a required context key is missing, so test
levels compose without errors even when earlier modules were skipped.

---

## Technical Guidelines

These rules apply to everyone adding or modifying tests in this directory.

### File size
- **Hard limit: 400 lines per file.** Files approaching 300 lines should be
  evaluated for a split before they reach 400.
- **Max 8 exported functions per file.** One clear responsibility per module.

### Module structure
- Each test file exports exactly one primary function: `fooTests(client, context)`.
- Composite functions (`extendedTests`, `fullTests`) live in `advanced.js`.
- Cleanup logic lives exclusively in `cleanup.js` — never inline it inside test modules.
- `index.js` must remain a thin entry point (imports + one `run()` call).
- Only `runner.js` may call `process.exit()`.

### Client usage
- Always use `client.callTool(name, args)` — never call `fetch()` directly.
- Use `client.callMCP(method, params, maxRetries)` when you need to control retry
  behaviour (e.g. bank sync, which passes `maxRetries=1` to avoid an infinite
  reconnect loop on `ECONNRESET`).
- Never import `mcp-client.js` from inside `tests/*.js` — the client is injected
  by the caller. Test modules are pure functions of `(client, context)`.

### Naming conventions
- New test entities must follow the `MCP-{Type}-{timestamp}` prefix pattern so
  the cleanup level can find and delete them.
- Timestamps are generated **inside** the function that creates the entity —
  never passed in from outside.
- Call the 15 compact tools (`list_entities`, `manage_*`, `search_transactions`, ...), never a
  legacy `actual_*` name: the default surface refuses them. The one exception is the two session
  tools (`actual_session_list`, `actual_session_close`), which have no compact tool;
  `tests/advanced.js` checks `tools/list` first and prints one `skip:` line (not a failure) when
  they are not published. The support code (`runner.js`, `residue.js`, `cleanup.js`) builds its
  calls through `compact-calls.js`, and `tests/unit/manual_support_compact.test.js` fails when a
  legacy name appears there or a call stops reaching its legacy tool.
- Listings are unpaginated: a bare `list_entities type X` returns every entity, and the sweep and
  the zero-residue assertion rely on that. Never pass `query` or `limit` to a listing they read.
- `repro-212.mjs` and `repro-delete-guards.mjs` are hand-run reproductions of the legacy tools
  and need a server on the `all` or `legacy` surface.

### Error handling
- Use `try/catch` around regression tests and known-failing checks; log `✓`, `❌`,
  or `⚠` but don't rethrow unless the failure is fatal.
- Fatal errors (unexpected throws outside regression blocks) should propagate to
  `runner.js` where they are caught and printed before `process.exit(1)`.
- Never swallow errors silently — always log them.

### Read-back verification
- After every create or update operation, re-fetch the entity and assert the
  expected field value. Log `✓ Verify {action}: field=value` or `❌ Verify {action}: ...`.

### Adding a new test module
1. Create `tests/manual/tests/my-domain.js` following the pattern of existing modules.
2. Export `async function myDomainTests(client, context)`.
3. Add it to the appropriate composite (`extendedTests` or `fullTests`) in `advanced.js`.
4. If it creates named entities, add the prefix to `cleanup.js`.
5. Document context keys read/written at the top of the file.
6. Keep the file under 400 lines.

### Do not
- Add a test framework (Jest, Mocha, etc.) — the printf-style output is intentional
  and maps cleanly to CI logs.
- Add shared mutable state between modules outside of the `context` object.
- Use `console.log` at module scope — only inside exported functions.
- Check in test data or credentials.
