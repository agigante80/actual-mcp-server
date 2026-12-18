# Testing & Reliability

**Project:** Actual MCP Server  
**Purpose:** Define testing philosophy, frameworks, and enforcement policies  
**Last Updated:** 2026-06-07

---

## 🎯 Testing Philosophy

### Core Principles

1. **Test Before Commit**: No code is committed without passing tests
2. **Test Pyramid**: Unit tests (most) → Integration tests → E2E tests (least)
3. **Fail Fast**: Tests catch issues early in development
4. **Continuous Testing**: CI/CD runs full test suite on every push
5. **Real-World Scenarios**: Tests reflect actual usage patterns

### Testing Goals

- **Prevent Regressions**: Catch breaking changes before they reach production
- **Document Behavior**: Tests serve as living documentation
- **Enable Refactoring**: High coverage enables confident code changes
- **Ensure Reliability**: Production code works as expected

---

## 🧪 Testing Frameworks & Tools

### Testing Stack

| Tool | Version | Purpose |
|------|---------|---------|
| **Node.js Built-in** | Native | Unit test runner |
| **TypeScript** | ^6.0.3 | Type checking (compile-time testing) |
| **Playwright** | ^1.66.0 | End-to-end testing |
| **Custom Adapter Tests** | N/A | Smoke tests for Actual API |
| **npm audit** | Native | Security vulnerability scanning |

### Test Categories

```
tests/
├── unit/                    # Unit tests (fast, isolated, offline)
│   ├── transactions_create.test.js        # Zod schema validation (transactions_create)
│   ├── generated_tools.smoke.test.js      # All 100 tools: stub adapter + correctness assertions
│   ├── schema_validation.test.js          # Negative-path schema tests (11+ tool schemas)
│   ├── schema_json_openai_compat.test.js  # Published input and output schemas OpenAI/ECMA-262 regex-compatible (#293, #642)
│   ├── schema_published_parity.test.js    # Zod and the SDK Ajv validator accept the same inputs; no regex flags (#588)
│   └── schema_date_calendar.test.js       # Dates are real calendar days in every date key (#745)
├── e2e/                     # End-to-end tests
│   ├── mcp-client.playwright.spec.ts      # Protocol tests (fast, no Docker)
│   ├── docker.e2e.spec.ts                 # Docker smoke integration (full stack)
│   ├── docker-all-tools.e2e.spec.ts       # All-tools Docker E2E (100 tools)
│   ├── compact-surface.e2e.spec.ts        # Compact-surface E2E (15 tools, project docker-e2e-compact-stdio, #681)
│   └── run-docker-e2e.sh                  # Docker test orchestrator
└── manual/                  # Live integration tests (real Actual Budget)
    ├── index.js              # Entry point, level-gated execution
    ├── cleanup.js            # Standalone MCP-* data cleanup
    └── tests/               # Per-domain test modules (14 files)
```

**Docker-based E2E Tests**: Full stack integration testing with real Actual Budget server in Docker.

---

## 🏃 Running Tests

### Quick Start

```bash
# Run all tests (recommended)
npm run test:all

# Run protocol tests (fast, ~10s)
npm run test:e2e

# Run Docker integration tests (thorough, ~60s)
npm run test:e2e:docker
```

### Test Types

| Command | Type | Speed | Scope | When to Use |
|---------|------|-------|-------|-------------|
| `npm run test:adapter` | Smoke | ⚡ 30s | Adapter layer | Pre-commit |
| `npm run test:unit-js` | Unit | ⚡ 5s | Single unit | Development |
| `npm run test:e2e` | Protocol | ⚡ 10s | MCP protocol | Pre-commit |
| `npm run test:e2e:docker` | Integration | 🐢 60s | Full stack | Pre-merge |
| `npm run test:all` | All | 🐢 90s | Everything | Before release |

### Pre-Commit Tests (Essential)

```bash
# Essential tests before commit
npm run build                    # TypeScript compilation & type checking
npm run test:adapter             # Adapter smoke tests (30s)
npm run test:unit-js             # Unit + schema tests (3s)
npm audit --audit-level=moderate # Security check
```

### Full Test Suite

```bash
# Complete test suite
npm run test:all             # Runs: adapter + unit + Docker E2E (smoke)

# Or run individually:
npm run build                # Build TypeScript
npm run test:adapter         # Adapter tests
npm run test:unit-js         # Unit tests: schema, smoke, negative-path
npm run test:e2e             # Protocol tests (fast, no Docker)
npm run test:e2e:docker      # Docker integration smoke (thorough)
npm audit                    # Security audit
```

### Docker E2E Tests

**Full stack integration testing with real Actual Budget server:**

```bash
# Run Docker-based E2E tests (quick smoke tests)
npm run test:e2e:docker

# Run comprehensive ALL TOOLS test (50+ tests)
npx playwright test tests/e2e/docker-all-tools.e2e.spec.ts

# Advanced options
./tests/e2e/run-docker-e2e.sh --no-cleanup   # Leave containers for debugging
./tests/e2e/run-docker-e2e.sh --verbose      # Detailed output
./tests/e2e/run-docker-e2e.sh --build-only   # Just build, don't test
```

**What Docker E2E tests verify:**
- ✅ Docker build works correctly
- ✅ Container networking (MCP ↔ Actual Budget)
- ✅ Real tool execution (**all 100 tools at 100% coverage**)
- ✅ Session management and persistence
- ✅ Production-like deployment
- ✅ Error handling and validation (15+ error scenarios)
- ✅ Regression tests (strict validation, batch operations)

**Test Suites:**
- **docker.e2e.spec.ts**: Basic smoke tests (11 tests)
- **docker-all-tools.e2e.spec.ts**: Comprehensive all-tools test (100 tools, 80+ test cases)
- **compact-surface.e2e.spec.ts** (#681): the compact leg. Playwright project `docker-e2e-compact-stdio`, run as Step 6c of `run-docker-e2e.sh` over stdio with `MCP_E2E_TOOL_SURFACE=compact` (the stdio client passes it to the server as `MCP_TOOL_SURFACE`). It checks the published 15-tool list, the `get_context` version, a `manage_accounts` create with its `list_entities` read-back and delete, and the refusal of a direct legacy call. Per-action coverage of the compact tools is in `docker-all-tools.e2e.spec.ts`

### Multi-user ACL E2E (`scripts/acl-e2e.sh`)

Not part of `test:e2e:docker`. It stands up its own stack (an Actual server in
multi-user OpenID mode plus `navikt/mock-oauth2-server`) because the budget ACL is
the one behaviour whose correctness depends on an identifier produced by ANOTHER
system.

```bash
bash scripts/acl-e2e.sh          # build the environment + fixture, then verify
bash scripts/acl-e2e.sh --keep   # leave the containers up for debugging
node scripts/acl-e2e-verify.mjs  # re-run the scenarios against a kept environment
```

The discovery phase runs `scripts/acl-e2e-discovery.mjs` in separate processes with and without a default Sync ID. Each run shares a disposable Household
file between two MCP sessions. It also encrypts a separate file, checks the
upload and grant against Actual, and counts SDK downloads while the grantee lists
the locked file and the other user attempts to select it.

In the no-default run, a signed OIDC user with two grants lists both files through the compact and legacy tools. Neither listing marks a file active, and both account reads return the same refusal until the user selects a file. The Docker all-tools suite uses a configured static budget.

**Why it cannot be a Playwright suite.** It needs a password bootstrap FIRST and
OpenID enabled second (`@actual-app/api` authenticates with a password, and an
OpenID-only server rejects it), an IdP that is up before Actual reads discovery at
startup, and an IdP reconfiguration after the users exist. Compose cannot express
that ordering.

**The property it exists to protect (#344).** Alice and bob are created by driving
a REAL authorization-code login, so Actual runs its own precedence over the UserInfo
response and stores the result. The harness then READS BACK the `user_name` Actual
derived and writes it to `.release/acl-e2e-fixture.json` as `actualUserNames`; every
assertion uses that value. It never asserts what the name should be. The login
supplies `preferred_username` and `email` as deliberately different strings, so the
stored value also reveals which claim the precedence chose.

This matters because the harness previously created users with `POST /admin/users`
passing `userName: "alice"` and then configured the IdP to mint
`preferred_username: "alice"`: both sides of a cross-system join chosen twelve lines
apart in one file, which is internally consistent by construction and cannot fail
for the reason that matters. That shape hid #343 for two releases.

**What it covers for #346.** The mock IdP serves a genuine `/userinfo`, and it is the
same endpoint Actual itself calls to derive `user_name`, so the UserInfo identity
source is exercised end to end against a live IdP: a real token, a real discovery
document, a real response. That block deliberately passes NO token claims, so an
implementation that quietly read the access token instead would resolve to null and
fail. What it does NOT cover is the divergence case (a claim present in UserInfo but
absent from the access token), because mock-oauth2-server derives the UserInfo body
from the token's own claims and the two cannot disagree. That case needs the shim
described in #346, so this proves the mechanism rather than the motivating bug.

**Proving it is still not vacuous.** After a green run, rename the user inside
Actual so its `user_name` no longer matches the token identity, and re-run the
verifier. It must go red (3 assertions, verified 2026-08-10). The exact commands are
in the header of `scripts/acl-e2e.sh`. `tests/unit/acl_e2e_fixture_contract.test.js`
guards the same properties statically in CI, since a vacuous harness passes and so
running it proves nothing on its own.

### Individual Test Commands

```bash
# TypeScript compilation (includes type checking)
npm run build

# Adapter smoke tests
npm run test:adapter

# Unit tests
npm run test:unit-js

# Protocol E2E tests (no Docker required)
npm run test:e2e

# Docker integration tests (requires Docker)
npm run test:e2e:docker

# Test Actual connection
npm run dev -- --test-actual-connection

# Test MCP client interaction (needs a live Actual server past initialize, and a free MCP_BRIDGE_PORT)
npm run test:mcp-client
```

---

## ✅ Testing Policy

### Mandatory Testing Policy

> ⚠️ **CRITICAL**: No code may be committed or pushed until **all** local tests pass.

### Pre-Commit Checklist

Before running `git commit`:

- [ ] `npm run build`: ✅ No TypeScript errors
- [ ] `npm run test:adapter`: ✅ All adapter tests pass
- [ ] `npm run test:unit-js`: ✅ All unit + schema tests pass (~52 files)
- [ ] `npm audit --audit-level=moderate`: ✅ No moderate/high/critical vulnerabilities

### CI/CD Enforcement

GitHub Actions automatically runs:
- TypeScript compilation
- All test suites
- Security audit
- Docker build test
- Tool coverage verification
- Documentation checks (`Docs check` job, #602): `npm run docs:check` with lychee v0.24.2 installed, then the negative link fixture with `DOCS_CHECK_REQUIRE_LYCHEE=1`
- MCP Registry (#610): `MCP Registry Validate` stamps `server.json` and runs `mcp-publisher validate` on every push (the binary is cosign and sha256 verified). On a `v*` tag, `MCP Registry Publish` runs after `Verify Published Artifacts`, logs in with GitHub OIDC and publishes. Both are `continue-on-error` (the registry is a preview service, and both talk to it), so an outage ends in a warning annotation and a `failure` row in the Pipeline Summary rather than a red run; the release job does not wait on publish, the release skill checks the registry listing after each tag, and a failed publish is re-run from the Actions tab

**If CI/CD fails:**
1. ❌ Pull request cannot be merged
2. ❌ No Docker images published
3. ❌ No GitHub releases created

### Release gate: dual-transport evidence (#280)

**A promotion to `main` REQUIRES a passing full integration run over BOTH transports (`MCP_TEST_TRANSPORT=http` and `MCP_TEST_TRANSPORT=stdio`) with a green zero-residue assertion.** Run `bash scripts/deploy-and-test.sh full`; it writes `.release/dual-transport-report.json`, and the release procedure verifies that dual-transport evidence against the `develop` HEAD sha before anything is fast-forwarded. HTTP-only evidence is not sufficient: stdio is the transport half our Claude Desktop users run on, and it had no write-path coverage until #280.

This paragraph is load bearing: `tests/unit/dual_transport_gate.test.js` anchors on its first sentence and on the phrase "dual-transport evidence" plus the artifact path, and fails the build if either is weakened or removed. It lives here, in a tracked document, because the assistant instruction files that used to carry it (`CLAUDE.md`, `.claude/skills/release/SKILL.md`) are kept out of the repository by the leak guard and so are absent on a fresh checkout; the test still checks those copies wherever they are present locally.

**Step 9 cleans up after itself (#576).** `scripts/regression-270-stall.mjs` (and the `scripts/diag-270-http.mjs` diagnostic) run AFTER the runner's zero-residue assertion, so whatever they create was invisible to it. Each run names its objects `MCP-REG270-<label>-<run id>` (or `MCP-DIAG270-...`, the run id being a 13-digit `Date.now()`), a shape `TEST_OBJECT_RE` in `tests/manual/residue.js` already matches, and deletes exactly that run's categories and groups before exiting, also when the stalled op hung or SIGINT or SIGTERM was sent to the script's own pid. A terminal Ctrl-C signals the whole process group, which kills the stall script's `docker exec` stdio child too, so that run's objects are left to the next run's pre-run sweep. Every cleanup call is bounded and the first timeout ends the cleanup rather than queueing behind the stalled op; a crashed run's leftovers are removed by the next run's pre-run sweep. Then `scripts/assert-no-residue.mjs` re-asserts zero residue after step 9 (one settled re-check, exit 3 on a real leak), and only after that does the script write `.release/dual-transport-report.json`. The report is removed at the start of every run, so a run that fails at any step leaves no evidence behind.

**The stdio leg starts from a fresh test budget snapshot (#595).** Every stdio op downloads the test budget into an empty data dir and replays every sync message newer than the server's stored file, and nothing else refreshes that file, so the replay grew by about 800 messages per `full` run until a load crossed the 30 s op timeout (62,899 messages on 2026-10-26). Inside step 8 at `normal`, `extended` and `full`, right before the stdio runner, the script pipes `scripts/refresh-test-budget-snapshot.mjs` into the bearer container as `app`, under a 300 s `timeout`. It downloads the budget into a throwaway dir, checks the open budget is the designated one, idles 6 s (`REFRESH_SETTLE_MS`) so the upload does not go out on a connection the server closed during the export, re-uploads it with upstream `upload-budget` (same groupId, so `BEARER_BUDGET_SYNC_ID` and `MCP_TEST_BUDGET_SYNC_ID` stay valid; `sync-reset` would assign a new one and is never used), checks the server still lists the same file for that groupId, then downloads it cold once more and fails if that replay exceeds `REFRESH_MAX_REPLAY` (200). It writes to the server, so it refuses unless `MCP_TEST_BUDGET_SYNC_ID` is set and equals the loaded budget (exit 2), when the designation is a budget the OIDC instance serves (exit 3, the script passes those ids as `MCP_REFRESH_FORBIDDEN_SYNC_IDS`), or when its data dir would be inside `/app/data` (exit 4); it times out with exit 5. Any non-zero exit ends the run before the stdio leg. Run it by hand the same way: `docker exec -i -u app -w /app -e MCP_TEST_BUDGET_SYNC_ID=<id> actual-mcp-bearer-backend node --input-type=module - < scripts/refresh-test-budget-snapshot.mjs`.

**An unreadable listing is never "zero residue" (#583).** A listing is readable only when its tool returns the array under its own key (decided by shape, never by message text). Anything else (error text, `null`, another object, a thrown call) makes `findResidue` name that tool in `unreadable`, and `assertNoResidue` throws `ResidueUnreadableError` before counting, so a partly read budget is neither certified clean nor reported as a residue count. The runner exits 1 for it, after printing the failed-assertion ledger when there is one, and `scripts/assert-no-residue.mjs` exits 1 ("could not check"); exit 3 stays reserved for residue that was actually seen. The pre-run sweep stays best effort: it removes what it could read and names what it could not, without printing "budget already clean".

### CodeRabbit config applied on the pull request (#851)

`tests/unit/coderabbit_config.test.js` pins what `.coderabbit.yaml` says. It cannot see whether the CodeRabbit app used it: a file the app rejects is dropped whole and vendor defaults apply, finishing touches that push included. Each review run carries a "Run configuration" block (in the bot's Walkthrough issue comment, sometimes in a review body) naming the file, the commit it was read at and the layers in force.

**A pull request that changes `.coderabbit.yaml` is not merged until `node scripts/check-coderabbit-applied.mjs <pr>` exits 0.** It passes only when the bot's latest block names `.coderabbit.yaml` at the pull request head commit with `Layers` exactly `Repository YAML`, and no parsing error or `Enforced overrides` appears. Exit 1 means a problem was found or the bot has not commented yet, 2 a bad argument, 3 a failed `gh` call. The step is manual on purpose: the block exists only after the app reviewed. It applies to maintainer `t/` branches, where the app reads the file from the head; on a fork pull request the app reads the base commit's file, so the check fails there by design (the fork's edit is not what ran). Quote the command's output in the pull request description.

---

## 🔬 Test Types

### 1. Unit Tests

**Purpose**: Test individual functions in isolation

**Location**: `tests/unit/*.js`

**Files**:
| File | What it tests |
|---|---|
| `transactions_create.test.js` | Zod schema: valid input accepted, empty input rejected |
| `generated_tools.smoke.test.js` | All 100 tools: stub adapter, call succeeds, response shape correct |
| `schema_validation.test.js` | Negative-path schemas: `rules_create`, `budget_updates_batch`, `budgets_transfer`, `budgets_set_amount` |
| `budget_updates_batch.test.js` | `actual_budget_updates_batch` through the real tool and adapter with raw api stubs: per-item `succeeded`/`failed`, all-items-failing is a normal result, exact Zod messages, whole-call failure propagates, no raw import or `console.*` in the tool (#516) |
| `rules_create.test.js` | `actual_rules_create` characterisation (#485): the imperative rejections and their exact messages, what is deliberately not rejected, stubbing `adapter.createRule` at the tool boundary so it is unchanged by the schema extraction and the adapter guard. #710: array values for `oneOf` and `notOneOf`, booleans for `cleared`, `reconciled`, `transfer`, `parent`, and the exact refusal for each wrong shape. #711: the shared operator map (field order, `payee_name`, `category_group`), the newly accepted operators reaching the adapter as written, and the exact refusal for an unknown field, a wrong operator (with the id-field hint), and a wrong `isbetween` value. #867: a `date` `isbetween` range reaches the adapter as written; numbers, months, a day that does not exist, a plain day and dates on `amount` are refused with the exact message, and a range without `num2` names both bounds |
| `adapter_rule_reference_guard.test.js` | The adapter guard that refuses a rule naming a missing category, payee or account (#485), driven through the real `adapter.createRule`: tombstoned payee, category group id, closed account, list values, one listing per kind, one drain; #522: the same guard on `updateRule`, `upsertRule` (both branches) and `updatePayee` category, new-references-only diff on update, op-aware extraction (`and`, text ops, template), `createRule` not retried, prototype-named fields |
| `adapter_tag_create_preserve.test.js` | A create on an existing tag name keeps the colour and description the call does not supply (#700), driven through the real `adapter.createTag` with raw api stubs: stored values filled in, a supplied value wins, an explicit empty description replaces, an unlisted or differently cased name passes through untouched (a deleted name is never listed; the E2E revive test covers it), the listing and the write share one write cycle, and a retried create does not list again |
| `dashboard_pages.test.js` | #707: the four dashboard page write tools through the real adapter with raw api stubs: create returns the id and is not retried, rename, delete and reset refuse an unknown page as a typed `NotFoundRefusal` with no raw write (upstream would create a ghost page or do nothing), deleting the only page is a `ConflictRefusal` naming `actual_dashboard_pages_reset`, and the schema refusals |
| `compact_manage_dashboards.test.js` | #707: `manage_dashboards` rows and legacy mapping, missing and foreign keys, name length bounds, a malformed `page_id`, the compact wording of the last-page refusal, read-only hiding, the published schema, annotations and the size of the tool entry |
| `dashboard_widgets.test.js` | #708: the five dashboard widget and layout write tools through the real adapter with raw api stubs: add generates the id, leaves the `x` and `y` keys out when not given (upstream then places the widget at the end), fills the default size and is not retried; every unknown page, widget or custom report and a widget of another page are typed `NotFoundRefusal` with no raw write; update sends only `id` and `meta` and applies the rules of the stored type in the same words as add; the layout update sends only the four numbers; the meta size and depth bounds at the limit and one over; and the schema refusals (caller id, x without y, `x + width` over 12 with the width omitted, duplicate and missing layout keys) |
| `dashboard_reads.test.js` | #706: `adapter.getDashboardPages` and `getDashboardWidgets` through the real adapter with raw api stubs: pages in `sort_order` then id order, `tombstone` dropped from pages and widgets, `meta` kept as null or an object, widgets with and without `page_id`, an unknown page is a typed `NotFoundRefusal` naming `actual_dashboard_pages_list` with no widget read, the two legacy tools, and the `page_id` schema refusals |
| `adapter_tags_update_guard.test.js` | A rename onto a name another tag has is a typed `ConflictRefusal` (#701), driven through the real `adapter.updateTag` with raw api stubs: a live name is refused before the write, the upstream UNIQUE failure for a deleted name is converted, the tag's own name and a different case pass, and every other rejection propagates untouched |
| `rules_create_batch.test.js` | `actual_rules_create_batch` through the real tool and adapter (#485): one drain, per-item verdicts and original indices, no rollback, plain-object APIError text, rate limit per item, infrastructure abort, cooperative deadline, pre-write refusals; #522: batch refusal suffix, forced shutdown after an infrastructure abort on stdio. #710: array and boolean value checks apply per item. #711: the shared operator map applies per item (an `isbetween` item is created, an unknown field fails with its exact message). #867: a date range is checked per item |
| `adapter_set_budget_batch.test.js` | `adapter.setBudgetBatch`: one drain (write-cycle witness), guard reads before the first write, refused items never reach a raw write (category, month, income carryover), per-item catch, last write wins, cooperative deadline (#516); no `batchBudgetUpdates` bracket in `setBudgetBatch` or `transferBudgetAmount`, a detached-rejection tripwire stub plus a comment-stripped source guard, a rejected apply is a failed item, and the transfer's first-write and partial-transfer failures with infrastructure classification kept (#539) |
| `adapter_transaction_split_guard.test.js` | Split totals (#748): a parent amount alone, a child amount and a child delete are refused when the children would stop summing to the parent (also per item in the batch); repair, sole-child delete and `subtransactions` edits pass; no extra read for non-split or non-amount updates; a refusal creates no payee |
| `adapter_transaction_batch_abort.test.js` | `adapter.updateTransactionBatch` infrastructure abort (#521): legacy stdio forced shutdown, pooled keep or drop depending on the trailing sync, per-item rate limit and non-infrastructure rejection, applied/unknown/not-attempted counts, `cause` |
| `adapter_transaction_payee_name_guard.test.js` | #752: `adapter.addTransactions` and `importTransactions` refuse a `payee_name` shared by two or more non-transfer payees (typed `out-of-range`, exact text listing every id, raw write never called, a batch writes none); matching is trimmed and case-insensitive, a transfer payee never counts and a stored trailing space is not matched; one match, none, a `payee` id and a blank, null or numeric name run the raw write once; no row to resolve reads no payee listing and a batch reads it once; the pure helpers `matchingPayees`, `payeeNamesToResolve`, `assertPayeeNamesUnambiguous` |
| `get_id_by_name_ambiguity.test.js` | #801: `adapter.getIDByName` refuses a name shared by two or more accounts, payees, categories or schedules (typed `out-of-range`, exact text listing every id with its detail, at most 10 then a count, the upstream lookup never called); one row returns its id with no second call, zero rows pass the upstream not-found through; the pure helpers `matchesByName` and `ambiguousNameRefusal` |
| `adapter_transaction_update_payee.test.js` | #743: `adapter.updateTransaction` and `updateTransactionBatch` resolve `payee_name` (existing non-transfer payee case-insensitively, else created once with the trimmed name) and take only an id in `payee`; typed refusals with exact messages for a name in `payee`, both fields, a null or blank name and an ambiguous name; `payee: null` clears; a refused split update creates no payee; a batch refusal lands in `failed[]` and a repeated new name makes one payee |
| `transactions_merge_adapter.test.js` | `adapter.mergeTransactions` (#514): typed pre-flight refusals (not found, split child, different accounts, different amounts, and #794 two rows sharing one transfer counterpart) never reach the raw call; the happy path sends the plain string tuple once and derives `deletedId` for either kept order |
| `adapter_transaction_account_guard.test.js` | #744: `adapter.updateTransaction`, `updateTransactionBatch` and `importTransactions` refuse an account id that does not exist with a typed not-found refusal before any write (batch: that item lands in `failed[]`, accounts read once), a closed account is accepted, an update without `account` or with `account: null` reads nothing, and a refused update creates no payee |
| `adapter_transaction_reference_guard.test.js` | #747: `adapter.addTransactions`, `updateTransaction` and `updateTransactionBatch` refuse a payee or category id (or a split child's) that does not exist with a typed not-found refusal before any write (batch: that item lands in `failed[]`, each listing read once), a hidden category and a transfer payee are accepted, a tombstoned payee and a category group id are refused, `null` and absent fields read nothing, and a refused update creates no payee |
| `adapter_transaction_create_transfer_payee.test.js` | #793: `adapter.addTransactions` refuses a transfer payee id (typed refusal, exact text, whole call, account check first, `runTransfers: true` steps aside, one drain with the write) |
| `transaction_update_transfer_counterpart.test.js` | #874: an update that sets another account's transfer payee is refused when that account has an unlinked opposite row within 7 days (exact text, the 5 closest listed, window edges and the year boundary, skip cases, effective fields, `create_counterpart` opt-in, batch per item and repeated ids, legacy and compact forwarding, one drain) |
| `schema_json_openai_compat.test.js` | Every published tool schema is OpenAI/ECMA-262 regex-compatible: no `\p{...}` escape, each `pattern` compiles without the `u` flag (#293) |
| `schema_published_parity.test.js` | The published JSON Schema accepts exactly what the Zod schema accepts: every published UUID pattern takes the uppercase Income group id, no regex check in any tool schema carries a flag (`z.toJSONSchema()` drops them), and Zod and the MCP SDK's own Ajv validator agree on a shared fixture set for every regex leaf (#588) |
| `schema_date_calendar.test.js` | `CommonSchemas.date` refuses an impossible calendar day with one issue and keeps the shape message for a malformed string; the ten legacy transaction tools, the legacy schedule tools and the compact `manage_transactions`, `summarize_transactions` and `manage_schedules` refuse it at the right path (#745) |
| `contributor_docs.test.js` | `AGENTS.md`, `CONTRIBUTING.md`, the PR template, `SUPPORT.md` and `CODE_OF_CONDUCT.md` name only real `npm run` scripts and link only TRACKED paths; the PR template stays at or under 40 lines (#609); `AGENTS.md` exists, is not ignored and stays at or under 150 lines and has the "Docs to update with a change" section with a linked document in every row (#697); every `.github/instructions/*.instructions.md` defers to `AGENTS.md` and never cites the local-only `CLAUDE.md` (#496) |
| `budget_discovery_encrypted.test.js` | Granted locked files, typed refusals before download, keyed file switching, and isolation between OIDC users (#690) |
| `config_discovery_no_default.test.js` | Optional Sync ID configuration and static-mode regressions |
| `no_default_budget_selection.test.js` | OIDC session admission, permitted selection and reads with pooling on and off |
| `health_no_default.test.js` | Live HTTP health, login cache expiry and independent ACL file listing |
| `no_default_entrypoint.test.js` | Packaged stdio and connection-test diagnostics against a counting login fixture |
| `budget_discovery_selection.test.js` | OIDC discovery starting budgets, saved choices, encrypted files, duplicate Sync IDs across servers and the SDK download target with pooling off (#689) |
| `oidc_bearer_middleware.test.js` | `src/auth/bearer.ts`, which replaced the `mcp-auth` package (#634), answers exactly as mcp-auth 0.2.0 did: every response captured from that version (`tests/unit/fixtures/mcp-auth-0.2.0-golden.json`, 30 middleware and 35 metadata cases) is replayed and compared on status, auth and CORS headers and body; plus the two deliberate departures (no console write, a pre-set `req.auth` replaced) |
| `toolsets.test.js` | #483: toolset partition, preset, `MCP_TOOLS`, strict `MCP_READ_ONLY`, the hard-coded `WRITE_CAPABLE` set guarded by the adapter call graph, the import-allowlist side-effect scan (#533), the single-dispatch check widened to `.call(`, `.apply(`, `.bind(`, bracket and `Reflect.apply` spellings plus a reviewed `getTool(` reader list (#533), the chat preset reference guard, hide-and-refuse dispatch, fail-closed before `initialize()` |
| `tool_error_shape.test.js` | #769: both transports over a real wire (stdio through an in-memory SDK client, HTTP through `startHttpServer`): every failure class becomes an `isError` result carrying `error.message` and nothing else (no stack, cause or data), an unknown tool and a malformed envelope are `-32602` with fixed texts and no echoed value, omitted arguments dispatch `{}`, an executor fault stays `-32603`, the #438 sentence is byte identical, and the two SDK assumptions behind `registerToolCallHandler` are pinned |
| `manual_mcp_client_iserror.test.js` | #769: the manual HTTP client's `callTool` throws on an `isError` result with the tool's text, `callMCP` returns the envelope untouched, and a success or a valid `{ error }` result does not throw |
| `toolsets_entrypoint.test.js` | #483: the built entrypoint over stdio and the HTTP no-session list path: filtered `tools/list`, a hidden tool refused naming its setting, and exit 1 on a bad toolset, tool, `MCP_READ_ONLY` or a zero-tool configuration |
| `compact_default_surface.test.js` | #680: the default surface is compact, spawned against dist with `MCP_TOOL_SURFACE` unset: published names, the typed refusal for a legacy name naming the opt-out, compact `MCP_TOOLS` and toolsets, and a legacy `MCP_TOOLS` refusing startup |
| `config_tool_surface.test.js` | #671, #680: `MCP_TOOL_SURFACE` parsing (default `compact`, trim, case, rejected values) and the `compact` exclusion of `MCP_TOOLSETS` and `MCP_TOOLS`, through `configSchema.safeParse` |
| `compact_dispatch.test.js` | #671: the resolver per surface and the read-only rule for compact tools, the dispatcher (strict per-action schema, rename, wrap, default action, prototype-named actions), `callOperation`'s narrow bypass (only the hide `MCP_TOOL_SURFACE=compact` causes), re-initialize, the `src/compact/` import guard, and the metadata floor for compact tools |
| `compact_mapping_parity.test.js` | #671, #672, #673, #676, #677: every legacy tool is mapped (by a row or a route of exactly one compact tool, except `actual_notes_update`, which several tools may map only from the action `set_note`), out of scope or pending exactly once; built-in fixtures prove the check names a missing, twice-owned or stale tool, and that `entities_search` and `get_id_by_name` count once under `list_entities` |
| `compact_get_context.test.js` | #672: `get_context`: every topic and option routes to the exact legacy tool and arguments through a stubbed `callOperation`; refusals call nothing; flat schema has no `oneOf`/`anyOf` and no `outputSchema`; read-only publication |
| `prompt_registry.test.js` | #660: prompt registry: offer filter, the surface matrix through the real tool policy, name, required-tool and bounded-argument validators fed bad fixtures, `renderPrompt` |
| `prompt_handlers.test.js` | #660: `registerPromptHandlers` over an in-memory SDK client (list, get, `-32602` for unknown, hidden, malformed and missing arguments, name cleaning) and the wiring assertions for both transports and the three start calls |
| `prompts_entrypoint.test.js` | #660: the built entrypoint over stdio: `initialize` advertises prompts, `prompts/list` holds `monthly_review` on the default (compact, #680), compact and compact read-only surfaces and is `[]` on legacy, `prompts/get` of an unknown name is `-32602` |
| `prompts_completion.test.js` | #775: the month, day and month-count completers (year boundary, month end, December, the 1st), `capCompletions`, argument titles, and `completion/complete` over an SDK pair (unknown and hidden prompts, `ref/resource`, no hook, malformed requests, a hostile value, raw `title` in `prompts/list`, the capability declared at every literal) |
| `prompt_subscription_finder.test.js` | #776: the subscription_finder prompt: the twelve month window (January, leap day, month end, December), the explicit-yes and one-at-a-time rules, no `manage_` name, the date argument, the offer matrix |
| `prompt_monthly_review.test.js` | #661: the `monthly_review` prompt: the four required tools, the `month` schema (malformed, hostile and unknown-key refusals), exact first and last day (leap year included), the schema default month, the read-only text, and the offer matrix through the real tool policy |
| `prompt_spending_check.test.js` | #662: the `spending_check` prompt: the two required read tools, the calendar-checked `date` schema (non-dates, `2026-02-31`, hostile and unknown-key refusals, no echo), `isCalendarDay` never throwing, exact day and days-in-month values, the sign-safe overall-budget wording, the schema default date, and the offer matrix through the real tool policy |
| `prompt_spending_patterns.test.js` | #663: the `spending_patterns` prompt: the `months` string-to-number schema and its refusals, `end_month`, exact ranges (year rollover, leap year, 24 months), the default end month under a faked clock (New Year, a 31st), `assertArgsBounded` seeing through transform and default, and the offer matrix |
| `prompt_budget_cleanup.test.js` | #664: the `budget_cleanup` prompt: the shared calendar-checked `date` schema and its refusals, the exact six month window, the no-write sentence, the `manage_` allow-set and the offer matrix. |
| `prompt_categorize_uncategorized.test.js` | #665: the `categorize_uncategorized` prompt: the optional calendar-checked `since` schema and its refusals, exact substitution with and without it, the confirm-before-write safeguards and the offer matrix (hidden under read-only and on legacy). |
| `prompt_template_calls.test.js` | #661 to #665: every tool call a prompt template spells out is run through the real compact dispatcher with a stubbed `callOperation`, so a renamed argument or a tightened schema fails here instead of at call time; each argument key must still appear in the rendered text; two refusal rows prove the harness can fail |
| `compact_list_entities.test.js` | #672: `list_entities`: every type default and every route (query, name, sort, payee_id, schedule_id, scope) with exact legacy name and arguments; mutual exclusion, required-with and not-valid-for-type refusals; the 4b rewrite keeps a `NotFoundRefusal` a `NotFoundRefusal` |
| `tdqs_capture_env.test.js` | #679: the TDQS harness `captureEnv`: `compact` and `legacy` always set the surface, `MCP_TOOLSETS=all`, empty `MCP_TOOLS` and `MCP_READ_ONLY=false` so a repo `.env` cannot leak into a capture; an unknown, `all` or missing surface throws naming `legacy` and `compact`; importing the module runs no CLI command; `capture --surface bogus` exits 2 with usage and writes no file |
| `compact_search_transactions.test.js` | #673: `search_transactions`: one positive per `by` row with exact legacy name and renamed arguments (no defaults sent); not-valid-for-row, bad date, month, amount, limit, offset and null refusals call nothing; flat schema, description, read-only annotation and the 4b rewrite; #756: `category` and `payee` refuse a missing or null name, and the off-budget refusal names `search_transactions with by account` |
| `search_match_totals.test.js` | #887: the four legacy search tools return `matchCount` and `matchTotalAmount` over every match before the slice, on success, not-found, empty, non-array and by_amount caught-error results; null amounts, split children and off-budget rows; an account that cannot be read fails the by_payee and by_category search instead of shortening the totals (the only cover for that path: no tool input makes a single account read fail, so the Docker E2E stack cannot force it) |
| `raw_synced_data_listings.test.js` | #888 (ADR 0008): the seven tools that list transactions return no `raw_synced_data` on a row or split child, keep every other field and do not change the adapter's rows; the query tool returns the field when named and refuses a misspelled one; both query descriptions say it is large and only for troubleshooting bank sync, also with `MCP_TOOLSETS=chat` (#895) |
| `search_has_more.test.js` | #755: the four legacy search tools return `hasMore` computed before the slice: truncated, exact fit and fewer-than-limit per tool, `count` and `totalAmount` still covering the returned rows, and the unknown-name and empty results carrying `hasMore: false` |
| `search_split_children.test.js` | #750: the five legacy search tools match a split's children (not its parent) when a category, a payee with a category, or notes is searched: the child with `parent_id`, the right `totalAmount`, the parent's notes still matching, a non-matching category returning nothing, an unknown category keeping its error result, and the unrelated searches unchanged; plus the `expandSplitsForSearch` and `childNotesMatch` helpers |
| `search_offbudget_explicit_account.test.js` | #756: the legacy `actual_transactions_filter`, `_search_by_category` and `_search_by_month` refuse an explicit off-budget `accountId` with a typed `OutOfRangeRefusal` naming the id and `actual_transactions_get` before any fetch; an on-budget or absent id, an unknown id (filter keeps `{ result: [] }`, category and month keep the not-found refusal), and the payee, amount and get tools are unchanged; the helper alone |
| `search_duplicate_names.test.js` | #802: the name-keyed legacy searches (category, month, payee, amount) match EVERY category or payee carrying the name (two same-named categories, two payees, a regular and a transfer payee), trimmed and case-insensitive; an unknown or blank name keeps the exact not-found result; a null-named row is never matched; a single match and an unfiltered search are unchanged |
| `compact_summarize_transactions.test.js` | #673: `summarize_transactions`: one positive per `report` row (string and array `group_by`, `account_id` sent as `id`); required-field, date-order, months-versus-start_date, UUID and not-valid-for-report refusals call nothing; flat schema, description, read-only annotation and the 4b rewrite |
| `compact_description_layout.test.js` | #683: the published descriptions of `list_budget_months`, `manage_budget_files`, `list_entities` and `summarize_transactions` are laid out as short lines (pure `layoutProblems`); three negative fixtures, one per rule |
| `compact_published_actions.test.js` | #770: under `MCP_TOOLSETS=chat` each compact tool publishes only the actions it can reach (selector enum, description clauses, Returns shapes, sibling names); a hidden action is still refused naming `MCP_TOOLSETS` with the enabled actions listed; `MCP_READ_ONLY` and the default surface keep the full text |
| `summary_default_dates.test.js` | #683: `actual_transactions_summary_by_category` and `_by_payee` default to the LOCAL first day of the month and local today (they used the UTC day, one day early east of UTC); given dates pass through unchanged |
| `summary_by_payee_filter_and_order.test.js` | #685, #686: `actual_transactions_summary_by_payee` passes its account filter to the query, sorts largest spending first and applies `limit` after the sort (the query is not capped) |
| `summary_offbudget_exclusion.test.js` | #882: `actual_transactions_summary_by_category` and `_by_payee` leave off-budget accounts out unless `accountId` names one, and report them in `excludedOffBudget` |
| `compact_list_budget_months.test.js` | #674: `list_budget_months`: no month lists months, a month routes to the one-month tool; malformed month, null, number and unknown property refused; published schema, description, read-only annotation and the 4b rewrite |
| `compact_run_query.test.js` | #674: `run_query`: the query passes through unchanged; stacked-statement, GraphQL and validator refusals name `run_query` never `actual_query_run`, never reach the adapter, and keep query text out of the logs |
| `compact_manage_accounts.test.js` | #676: `manage_accounts`: each of the seven actions and both entity routes maps to the exact legacy name and arguments (entity never forwarded); per-entity required fields, `close` entity rule, empty update, transfer account equal to id, month id on set_note refused; read-only hides it; annotations are destructive and open-world |
| `compact_manage_categories.test.js` | #676: `manage_categories`: create, update, delete and set_note with both entity routes map to the exact legacy name and arguments; required `group_id` for a category, `hidden` only for a group, empty update and month id refusals; read-only hides it; the tag routes folded in from the former `manage_tags` test (#705) |
| `adapter_category_is_income.test.js` | #764: group create with `is_income` true sets and verifies the flag (compensating delete, exact texts), a category takes its group's flag, a contradiction or a move across kinds is a `ConflictRefusal` with no raw write, a rename reads no group, the repair path, same-drain group create |
| `accounts_update_group.test.js` | #816: the real adapter `updateAccount` with `account_group_id`: a known group reaches the write after one groups read, null ungroups with no read, an unknown group is a typed `NotFoundRefusal` and writes nothing; the legacy tool accepts the field alone and refuses a malformed id |
| `adapter_category_group_guard.test.js` | #763: the adapter refuses `createCategory` and `updateCategory` with an unknown or deleted `group_id` (typed `NotFoundRefusal`, exact legacy text, raw write not called); hidden groups accepted; an update without `group_id` never reads the group listing; a group created earlier in the same drain is visible |
| `adapter_payee_update_transfer_acct.test.js` | #760: `adapter.updatePayee` refuses any `transfer_acct` value (uuid, null, empty string, with a name, unknown payee id) with a typed `ConflictRefusal` and the exact text, before any read or write; rename and category updates unchanged; the legacy tool schema rejects the key and its empty-update text no longer names it |
| `adapter_payee_transfer_rename_and_create_notes.test.js` | #765: `adapter.updatePayee` refuses any `name` on a transfer payee (alone or with `category`) with a typed `ConflictRefusal` and the exact text, writing nothing; `category` alone, an ordinary rename and the not-found refusal are unchanged; `adapter.createPayee` strips `notes` from the raw create, stores it as the payee's note with a polled read-back, writes none for an empty or absent `notes`, and a failed write or read-back reports the id and that the payee exists |
| `categories_create.test.js` | #763: `actual_categories_create` lets a `NotFoundRefusal` through with its class and exact text (no `Failed to create category:` prefix) |
| `compact_manage_payees.test.js` | #676: `manage_payees`: five actions map to the exact legacy name and arguments; `category: null` forwarded, merge bounds and renames, empty update, month id refusals; read-only hides it |
| `compact_manage_rules.test.js` | #677: `manage_rules`: five actions map to the exact legacy name and arguments with no injected default; `conditions_op` renamed, camelCase kept inside batch items and a snake_case item key refused; update action without `op`, 51 rules, delete with conditions refused; a legacy validation error and the rewrite of a legacy name pass through; read-only hides all five. #711: the description names the new fields and operators, an `isbetween` condition passes the compact schema and the real legacy handler, and an unknown field is refused there. #867: the description names `isbetween` on `date`, a date range reaches the legacy call as sent, and a range without `num2` is refused on every write action |
| `compact_manage_schedules.test.js` | #677: `manage_schedules`: three actions map to the exact legacy name and arguments; `amount_op` and `reset_next_date` renamed, no default injected; bad date, isbetween without a range (the translated #527 text), null on create and on non-clearable keys, delete with extra keys refused; the published `type` arrays carry no `anyOf`; read-only hides all three |
| `budget_income_guard.test.js` | #759: through the real tools and adapter with raw api stubs: `set_amount` on an income category is refused on an envelope-shaped month (typed out-of-range, `{ success: false }` from the tool, no write) and written once on a tracking-shaped month; `transfer` into or out of an income category is refused before any write on both shapes; a target above 2251799813685247 is refused before the source write; a batch income amount item fails alone, reads the month once, and the carryover text is unchanged; the amount bound at the schema; the pure helpers |
| `budgets_set_carryover_income.test.js` | #771: through the real adapter with raw api stubs: `set_carryover` on an income category is refused as a ConflictRefusal with no `budget-set-carryover` text and no raw write; an unknown category is a NotFoundRefusal; an expense category still writes |
| `compact_manage_budget_months.test.js` | #678: `manage_budget_months`: seven actions map to the exact legacy name and arguments, `set_note` builds `budget-<month>`; missing and foreign keys, decimal amounts, hold and transfer amount 0, month 2026-13, same-category transfer, batch item rules refused with nothing called; a legacy name in an error is rewritten; read-only hides all seven |
| `budget_listing_active.test.js` | #787: the budget listing marks the session's active budget with `active: true` and no other row; the mark follows a switch, a second session keeps its own, a new session of the same caller (and of the shared legacy token principal) starts on the switched budget; no flag outside a session; the listing hint does not promise a partial name, the switch texts state the per-caller scope and a partial name is still refused |
| `compact_manage_budget_files.test.js` | #678: `manage_budget_files`: three actions map to the exact legacy name and arguments, no default `type` injected; unsafe budget name, both or neither import source, bad base64, unsafe export filename, foreign keys refused with nothing called; the description states the destructive semantics; read-only hides all three |
| `compact_manage_transactions.test.js` | #675: `manage_transactions`: each of the seven actions maps to the exact legacy name and arguments; per-action required fields, null only for update, strict id, date and amount rules, batch bounds, merge ids and transfer refusals name `manage_transactions`; read-only hides it; annotations are destructive |
| `compact_mapping_parity.test.js` (ceiling pin) | #681: the compact registry holds at most 15 tools (decision 3 of the design record); a 16th tool fails the check naming the ceiling unless another compact tool left in the same change |
| `new_tool_completeness.test.js` | #681 (redefined): the surface guard iterates the compact registry. Every (tool, selector value) pair needs a compact E2E row with its negative, a `tests/manual/tests/*.js` call and a prompt line naming the tool and the value together; selector-less tools need only the tool name. A prompt naming a legacy `actual_*` tool fails, except the two session tools inside the block marked `[legacy or all surface only: skip on compact]`. Prompt and README tallies must sum |
| `e2e_uses_compact_names.test.js` | #681: the e2e specs, the manual modules, `scripts/stdio-smoke.mjs` and the manual prompts call compact tool names; a legacy `actual_*` name is allowed only in the 14-row legacy smoke block, for the two session tools, in the compact refusal row, in prompt 3's session block and in the deprecated alias row |
| `manual_support_compact.test.js` | #680: the live suite's support code (`runner.js`, `residue.js`, `cleanup.js`, the clients, `compact-calls.js`) names no legacy `actual_*` tool except the two session tools; every call in `tests/manual/compact-calls.js` runs through the real compact dispatcher (UUID ids, required `entity`) and must reach the intended legacy tool; the guard has a self-check. Needs `npm run build` |
| `tests/e2e/compact-surface.e2e.spec.ts` | #681: the compact-surface E2E spec (Playwright project `docker-e2e-compact-stdio`, run by Step 6c of `run-docker-e2e.sh`): the published `tools/list` is the 15 compact tools, plus the version, an account round trip and the legacy refusal, over stdio with `MCP_E2E_TOOL_SURFACE=compact` |
| `startup_record.test.js` | #623: the pure `sys_startup` builder: keys exactly the allowlist on HTTP, stdio and OIDC; no secret, name, bind address or URL path; auth mode, posture, bearer and principal facts; `bindScope`; paths and logging fields; version and count parity with `actual_server_info` |
| `startup_record_child.test.js` | #623: the built entrypoint: the record on stderr at info under stdio with a clean stdout before the first frame, the real port on HTTP, and no record when the port is taken (exit 1, `sys_crash`) or a weak token refuses a non-loopback bind |
| `http_shutdown_handler.test.js` | #632: every branch of `createShutdownHandler` with injected effects: close, wait for in-flight requests and queued writes, cleanup, then exit 0; shutting-down state from the first signal (the 503 gate reads it); a second signal, a failing cleanup or listener close, in-flight work past its budget (the deadline minus 2 s, never under half) and the deadline each exit 1; a cleanup error logs only its class; two handlers share no state; the 503 gate refuses every route during shutdown, counts admitted requests but not the SSE GET, and is the first `app.use`; `awaitInFlight` waits for the request count, then for queued writes |
| `adapter_await_writes_idle.test.js` | #632: `awaitWritesIdle()` against the real write queue (api stubbed, one child per case) resolves at once when idle, and stays pending until a write in its debounce window has run or a write mid-drain has finished |
| `http_sigterm_exit_child.test.js` | #632: the built entrypoint on HTTP exits 0 within 5 s on SIGTERM and on SIGINT after the session cleanup, an idle keep-alive socket and an active connection with unfinished headers do not hold it open, a second SIGTERM never hangs (an exit 1 names it), and with no signal it keeps running |
| `http_compressed_body_refused.test.js` | #633: the built entrypoint on HTTP refuses a gzip, deflate, br or uppercase GZIP request body with 415 and our `-32600` envelope (also a gzip frame plus trailing bytes, after which `/health` still answers), while an uncompressed or identity body is parsed and `initialize` answers id 1 |
| `issue_templates_no_dashes.test.js` | #635: every `.github/ISSUE_TEMPLATE/*.yml` parses as YAML, carries no em or en dash (file and line named), and labels its scenarios placeholder **Positive:** and **Negative:**; negative cases prove each checker catches what it guards |
| `coderabbit_config.test.js` | #693: `.coderabbit.yaml` keeps the CodeRabbit app advisory and scoped: reviews only for `develop`, both dependency bots ignored, issue enrichment and planning off, no failing commit status, no finishing touch that pushes, no custom recipe or post-merge action (#849), no approvals, no copy of the rules in `path_instructions`, tone within the schema limit, exactly the two custom pre-merge checks (tests and docs, #727) in warning mode, each pointing at its `AGENTS.md` list; #851: eight more keys false or absent (`inheritance`, `early_access`, the two legacy aliases, `drafts`, `auto_assign_reviewers`, `approve_on_skipped_review`, `labeling.auto_apply_labels`), `version` and `auto_approvals.overrides` absent, `chat.auto_reply` present and false, `review_info` true or absent; #854: `auto_review.auto_incremental_review` present and false (one outside round per pull request); #857: `knowledge_base.opt_out` present and true (learnings off); negative cases prove each check refuses the broken config |
| `coderabbit_applied.test.js` | #851: `scripts/check-coderabbit-applied.mjs` on fixture texts: the real Run configuration block of pull request 850 passes; another layer, commit, file, a missing field, parsing error text, an `Enforced overrides` line or no block each give their exact problem; which bot text is picked; the command exits 2 on a non-numeric argument and 3 with no `gh`, with no network |
| `tool_description_checklist.test.js` | #650: the 24 tool descriptions rewritten for Glama's TDQS (#640, #650) each state a `Returns` sentence, name at least one other tool and only published ones, and carry none of the filler phrases `in Actual Budget.`, `Perfect for`, `Ideal for`; built-in fixtures prove each rule fails. Adding a tool to its lists is the deliberate step that holds it to this floor |
| `experimental_gate.test.js` | #840: MCP_EXPERIMENTAL: an unknown name refuses startup naming the valid ones; with it unset the published list is byte-identical on the legacy, compact and all surfaces; a gated tool is hidden for MCP_EXPERIMENTAL whatever MCP_TOOLSETS or MCP_TOOLS say, refused by name and by the compact `list_entities` action; server_info reports `experimental`; the per-tool ceiling holds with the feature on |
| `categories_get_automations.test.js` | #840: the read tool against stubbed upstream bindings: editor-managed and note-managed categories, the #847 `scheduleMissing` marker (a gone, tombstoned or unnamed id; a renamed, emptied, padded or wrong-case name), minor units for 0-place and 2-place currencies, malformed and unknown-type entries reported, cleanup group names, an unknown id refused, and zero sends and zero writes on every case |
| `internal_send_seam.test.js` | #841: the adapter's internal-send seam: only the five allow-listed handlers reach the sender (each refused name asserted with the exact message, nothing sent), an abandoned operation cannot send, and the real bus reports itself unavailable with no budget session |
| `budgets_apply_templates.test.js` | #841: `actual_budgets_apply_templates` and the compact `apply_templates` action against raw api stubs and a test sender: the guard order (flag, month range, envelope budget, unknown category, `categoryId` without `overwrite`, template check), which handler each mode sends, one send and never a retry, the re-read diff, `verified: false` when the month never settles, and a negative with its exact message for each refusal |
| `categories_set_automations.test.js` | #842: `actual_categories_set_automations` against stubbed bindings and a send double: the stored form (minor units to currency units, null priorities, no cleanup key), both flags, unknown category, the note switch, schedules stored by id and trimmed name (#847: both fields accepted, a read's `scheduleMissing` dropped), percentage sources, the combination rules, one non-retried send, the bounded read-back and a read result accepted back; every refusal asserts its exact message and that nothing was sent |
| `budgets_run_cleanup.test.js` | #841: `actual_budgets_run_cleanup` and the compact `run_cleanup` action: one send, the diff, the `cleanup-no-funds` and `cleanup-applied-with-errors` notices, `template-errors` as a plain error, the flag, range and tracking refusals with their exact messages, `FeatureDisabledRefusal` classified as a conflict |
| `tests/e2e/enable-goal-templates.mjs` | #841: not a test. The seed step both E2E bootstrap containers run after creating the budget: it turns the Goal templates setting on (`flags.goalTemplatesEnabled`) and syncs, so the template and cleanup E2E rows meet a budget with the feature on. A crash here fails the bootstrap, so the stack never starts with the setting off |
| `experimental_surface_canary.test.js` | #840: `scripts/check-experimental-surface.mjs` against fixture bundles (a removed column, a removed directive, a new 0-place currency code, a third place count, a missing table); the script exits 0 whatever it finds |
| `tools_list_size_budget.test.js` | #486: the full `tools/list` (all tools, built as the server builds it) stays under a committed total ceiling and a uniform per-tool ceiling; built-in fixtures prove a padded description and a total 1 byte too low are reported by name. Raising a ceiling is a deliberate edit with a comment stating why |
| `tool_param_descriptions.test.js` | #639: every input property every tool publishes in `tools/list` carries a description, at any depth (union branches, array items, `$ref` targets), with the checked tool count equal to the canonical count; in-file fixtures prove an undescribed top-level, union-branch and array-item field are each reported by full path, and two pins prove the descriptions added no validation |
| `tool_titles.test.js` | #641: every published tool carries a display title from `src/lib/tool-titles.ts`: the table covers exactly `IMPLEMENTED_TOOLS`, titles are unique, sentence case, 2 to 5 words, never start with "Actual", and start with a read verb exactly when the tool is read-only; the shared builder and `fetchCapabilities` publish the table title (no `title: tool.name` override); in-file fixtures prove each rule can fail |
| `tool_aliases.test.js` | #652: the six deprecated camelCase budget names resolve to their snake_case tools at the top of `callToolChecked`: same result as the new name, one warning per alias per process (tool, alias, removal date), a typo or `constructor` stays `Tool not found`, `getTool` does not resolve, every target is registered and no alias is listed |
| `tool_name_case.test.js` | #652: every `IMPLEMENTED_TOOLS` name is lower snake_case `actual_<domain>_<action>`; fixtures prove a camelCase, unprefixed or double-underscore name is reported |
| `tool_output_schema.test.js` | #642: `outputSchema` + `structuredContent` for exactly `actual_accounts_list` and `actual_accounts_get_balance`: `frameToolResult` (byte-identical without a verdict, `isError` and no `structuredContent` on a mismatch), `callToolChecked` verdicts and the `output_mismatch` log outcome (tool name and issue paths only, no values), unlisted upstream fields survive, an uncovered tool is unchanged, published schemas are root `type: "object"`, loose, non-empty, SDK `ListToolsResultSchema`-parsable (a `z.union` fixture built with `io: 'output'` fails it), and the real HTTP and stdio call handlers keep the verdict |
| `rules_update_schedules_schema.test.js` | #486: input schemas of `rules_update` (`op` required), `schedules_create` and `schedules_update` keep their Zod rejections (code and path) after the description trim; #527: the `{ num1, num2 }` range amount and its `amountOp` refusals; #478: monthly `patterns`, their refusals, the strict recur config and the optional `endMode`, on both tools and in `tools/list` |
| `rules_update_operators.test.js` | #703: `actual_rules_update` accepts the tag operators `hasTags` and `hasAnyTag` on `notes`, refuses them on another field with the exact message, and refuses a value with no tag in it; no adapter write on a refusal. #710: the same array and boolean value checks on update. #711: the shared operator map on update, with the same exact messages as `actual_rules_create`. #867: a date range on update |
| `rules_required_lists_and_set_values.test.js` | #762: an empty `conditions` or `actions` list is refused on `rules_create`, `rules_update` (key present), `rules_create_or_update` and each `rules_create_batch` item (the item goes to `failed`, the rest are created); an update that omits a list keeps the stored one; a `set` value of the wrong type for `amount`, `date`, `cleared`, `reconciled`, `transfer` or `parent` is refused with the exact message on every path; a truthy `options.template` or `options.formula` skips the type check; no adapter call on a refusal |
| `rules_operator_drift.test.js` | #711: cuts `TYPE_INFO` and `FIELD_INFO` out of the installed `@actual-app/api` dist by their anchors and requires `CONDITION_FIELD_OPERATORS` to equal them, both directions, except the recorded exceptions (`saved`, `transfer` and `parent` omitted, text operators refused on id fields, internal `and`); #766: fails when the installed `prepareTransactionForRules` starts to assign `transfer` or `parent`; fails, never skips, when an anchor moves; fixtures prove a missing operator, a new upstream field and an extra local field are each reported |
| `rules_never_matching_fields.test.js` | #766: a `transfer` or `parent` rule condition is refused with the exact message and nothing written, on `actual_rules_create`, `_update`, `_create_or_update`, `_create_batch` (per item) and `manage_rules`; `cleared` still passes; the unknown-field list omits both |
| `schedules_update_amount_guard.test.js` | #527: `adapter.updateSchedule` reads the stored row in the same drain when only one of `amount` / `amountOp` is sent, and refuses a pair that cannot match before the write |
| `schedules_dead_conditions.test.js` | #547: `adapter.createSchedule` and `adapter.updateSchedule` drop a payee or account rule condition that can never match (omitted field stored as `"undefined"`, cleared one as `"null"`) inside the same drain as the schedule write, with a bounded rule poll; a schedule with both fields set triggers no rule read |
| `schedules_unknown_refs.test.js` | #785: `adapter.createSchedule` and `adapter.updateSchedule` refuse an unknown account or payee id (payee id as account, tombstoned payee, both unknown: account text) with a `NotFoundRefusal` before the raw write; closed account, transfer payee and `null` clears accepted; same-drain listing cache and write-cycle witness |
| `schedules_recur_validation.test.js` | #786: a recurrence refuses `after_n_occurrences` without `endOccurrences`, `on_date` without `endDate`, an impossible `start` or `endDate` (calendar text once) and `endDate` before `start` (equal accepted), on the schema, the compact `manage_schedules` and both legacy writers; read-back echoes (`never` with `endDate`, `weekendSolveMode` alone) accepted; the compact `date` description names every key and publishes no `anyOf` |
| `schedules_dates.test.js` | #479: `adapter.getScheduleDates` lists the schedules and expands the row's `date` field in ONE session (intruder witness, with a teeth case that goes red on two sessions); asks upstream for one date past the limit so `truncated` means more dates exist; caps at 366; typed refusals for an unknown id, `end` before `start` and a weekend skip without `weekendSolveMode`; other upstream errors pass through; Zod rejects a bad count, id or date |
| `source_text_helper.test.js` | #532: `helpers/source-text.js` comment strippers: `stripTsComments` keeps strings, templates (`${}` scanned as code) and regex literals (`/^http:\/\//i` is not a comment) intact, removes `//` and block comments, keeps CR/LF; `stripHashComments` for shell, YAML and `.env`; newline count preserved over every `src/**/*.ts`, `.sh`, workflow and `.env.example`; the C2 anchor check prints `skip:` when absent |
| `transport_onerror.test.js` | `server.onerror` is wired at both `new Server(` sites (HTTP and stdio) before `connect`; the logged record has a constant message and a sanitized `detail` (payload echoes cut, `%`, control, C1 and bidi characters stripped, 200 code point cap, no stack or cause); the handler chains a prior `onerror` and never throws; one per-process 50 per 60 s limiter spans all sessions and reports `suppressed`; under stdio the record goes to stderr and stdout stays empty (#504); #536: a window that ends with suppressed calls and no later allowed call reports the count once through a flush scheduled for the window end (delay clamped to one window so a backward clock step cannot overflow the timer; `unref`'d so it never holds the process open, so a shutdown inside the window drops the pending count; never reported twice; a throwing reporter or timer never escapes `take()` or the timer callback; the next suppression after a flush schedules a fresh one), the summary is logged outside the request context so it carries no `sessionId` or `requestId`, and under stdio it goes to stderr |
| `httpServer_batch_cap.test.js` | A JSON-RPC batch of more than 100 messages on a session-bearing HTTP POST is refused with 400/-32600 by `@modelcontextprotocol/sdk` 1.30.1, and exactly 100 is not; the POST paths still hand the SDK `req.body` and a session-less array is refused by our own handler, both checked on comment-stripped source with mutation fixtures proving each guard can fail (#503); installed and declared SDK are at least 1.30.1 (#500) |
| `httpErrorHandler.test.js` | The final Express error layer (#543): malformed JSON gives 400 (-32700 on the exact MCP path, plain `{error}` elsewhere, `/mcp-info` is not `/mcp`), oversize gives 413, other exposed body-parser 4xx keep their status (unsupported charset or encoding 415, corrupt gzip 400, logged at warn) while a status without `expose` stays 500, a thrown error gives a fixed 500 even under `NODE_ENV=development`; the request text never reaches the response or the logs; after headers are sent the socket is destroyed and `next` is never called. Positive and no-handler controls prove the capture can see the leak (the 5.3.0 control runs only on express >= 5.3.0) |
| `httpServer_error_handler_wiring.test.js` | The real `startHttpServer` (MCP path `/http`) answers a malformed JSON POST with 400 and JSON-RPC -32700 on the MCP path and a plain `{error}` on `/health`; a sentinel in the body never reaches a response or anything logged; `/metrics` keeps its pre-bump Content-Type; the last router layer is the 4-arity #543 handler and stdio does not import it (#543) |
| `httpServer_trust_proxy.test.js` | The real `startHttpServer` leaves `trust proxy` off, so a client `X-Forwarded-For` (including a v4-mapped v6 form) never changes `req.ip`, with a positive control that a trusting app does read it; and the installed `proxy-addr` is at least 2.0.8 (GHSA-jqcg-44mw-7w3h, fixed through express 5.3.0) (#543) |
| `dotenv_stdout_quiet.test.js` | The single `dotenv.config()` in `src/index.ts` pins `quiet`, `debug`, `override` and `path`, and with dotenv 18 those options leave stdout and stderr empty under every `DOTENV_*` knob, keep a preset secret over the file, and ignore `DOTENV_PATH`; two witnesses prove the harness sees dotenv output and that the debug hazard is real (#501); the load path is checked on comment-stripped source: dotenv is imported only in `src/index.ts`, with no `dotenv/config` subpath and no `configDotenv(`, one `dotenv.config({...})` object literal with no spread and all six options pinned, and the binding used nowhere else (#533). Also pins all six options at the two non-server callers (`tests/manual/runner.js`, `scripts/direct-sync/bank-sync-direct.mjs`) and runs the runner's call text under hostile `DOTENV_*` knobs, asserts the `DOTENV_CONFIG_QUIET` grep exits exactly 1, routes child launches through a 10 s timeout helper, and scrubs `NODE_OPTIONS` and `MCP_TEST_BUDGET_SYNC_ID` from the child env (#505) |
| `residue_pattern.test.js` + `harness_cleanup.test.js` | The residue contract (#280, #576): every `MCP-*` template the integration modules generate is visible to the sweep, and so is every `MCP-REG270-*`/`MCP-DIAG270-*` name the step 9 harness scripts generate (harvested from the scripts); human names such as `REG270 budget` and names without a 13-digit run id never match. Listings are read in the shapes the live tools return, so `{ groups }`, `{ rules }` and `{ schedules }` are counted and swept, each key only from its own tool (#584). `scripts/lib/harness-cleanup.mjs` deletes only the current run's objects, categories before groups, each call bounded, stopping at the first timeout |
| `harness_stdio_data_dir.test.js` | #575: a harness stdio server never runs on the live server's `/app/data`. Pins `scripts/lib/harness-stdio.mjs` (`-u app`, its own `MCP_BRIDGE_DATA_DIR`, `/app/data` itself refused, subdirectories allowed) and scans `scripts/*.mjs` and `tests/manual/*.js` so every `docker exec ... --stdio` site goes through it; `scripts/stdio-framing-check.mjs` is the named exclusion (its own `buildDockerArgs`) |
| `rules_stage342_cleanup.test.js` | #585: the integration module `tests/manual/tests/rules.js`, driven by a stub client over an in-memory rule store, deletes the #342 no-stage rule it creates (`MCP-Rule-stage-342`) and clears `context.ruleStage342Id`; a delete that does not take effect is recorded as a failure and leaves the id set for the runner's CLEANUP PHASE, which deletes it in its own try/catch |
| `manual_borrowed_category.test.js` | #590: the integration modules that borrow a PRE-EXISTING category when the budget has one (`rules.js`, `batch_uncategorized_rules_upsert.js`; `budget.js` no longer borrows since #591) record it through `tests/manual/context.js` (`borrowCategory`), and the runner's cleanup phase asks `isBorrowedCategory` before deleting `context.categoryId`. Drives `rules.js` with a stub client: a borrowed id is never deleted and the cleanup decision leaves it in place; a category the module CREATED is still deleted; static guards fail when a module assigns a listed category straight into `context.categoryId`, when the runner deletes without asking the helper, or (#591) when a module that writes budget amounts touches `context.categoryId` or calls `borrowCategory`. Before the fix every mutating run deleted one real category per transport leg, invisible to the residue sweep (which only sees additions) |
| `manual_budget_no_borrowed_writes.test.js` | #591: the integration module `tests/manual/tests/budget.js`, driven by a stub client over an in-memory budget whose category listing has the real flat shape, never writes a budget amount, carryover or transfer to a PRE-EXISTING category (neither when `context.categoryId` is null nor when it holds a borrowed id): every write targets a category in the module's own `MCP-BudgetTest-Group-*`, and the pre-existing category's budgeted and carryover for this month and next are unchanged. Negative rows: a call that throws mid-module still ends with the module's group and categories deleted (cleanup runs in a `finally`), and a pre-existing amount that changes by any path is reported by the module's own before/after snapshot of every category's budgeted and carryover, which is the check the live `full` run relies on (taken after the module's budget-switch steps, so the snapshot, writes and compare read one budget; an empty snapshot is itself a failure). Before the fix every `full` run left a real category at the suite's last written amount, invisible to the residue sweep |
| `refresh_test_budget_snapshot.test.js` | #595: `scripts/refresh-test-budget-snapshot.mjs` refuses before importing the api (exit 2 for an unset or mismatched designation, 3 for an OIDC sync id, 4 for a data dir inside `/app/data`); against a stub api module it sends `upload-budget` once, never sends it for another open budget, and fails on `{ error }`, a changed server file id, or a replay above the limit, without printing the password; `deploy-and-test.sh` runs it as `app` under a timeout before the stdio run and exits when it fails |
| `docs_check.test.js` | #602: the `npm run docs:check` orchestrator (`scripts/docs/check.mjs`) through its `run({ root, modules, env })` seam with stub modules (no lychee, no `PATH`, no real repo): an async module's problem is awaited and reported as `<module>: <problem>` with exit 1; a local skip prints `skip: links: lychee not installed`, exits 0, and the markers module after it still runs and its problem line still appears; with `CI` set the same skip exits 1 as `links: lychee required but not found`; a module that throws fails the run |
| `docs_tools.test.js` | #603: the `tools` docs module (`scripts/docs/tools.mjs`) renders the README tools-summary block (toolset table, `chat` sentence, read-only sentence) from the registry: stub-data render, scope-key reconciliation both ways, idempotent `generate()` (`['README.md']` then `[]`), a stale block, a missing or duplicate marker (README left unchanged), no dist (skip locally, `tools: dist required: ...` under `CI`, `generate()` throws), an inert import (`process.env` unchanged), and a real-registry case that the README block is current and matches no `TOTAL_PATTERNS` entry. The hand-typed-count guard lives in `readme_stats_sync.test.js` |
| `tools_list_sizes_sync.test.js` | #668: `scripts/docs/tools-list-sizes.json` (the README toolset size table source) equals a fresh offline measurement of every configuration (`scripts/measure-tools-list-size.mjs`, one child per configuration); a stale figure fails naming both byte counts; needs `npm run build` |
| `changed_line_coverage.test.js` | #720: `scripts/changed-line-coverage.mjs` (the warn-only changed-line coverage report) against a fixture it compiles with `tsc --inlineSourceMap` and runs under `NODE_V8_COVERAGE`: an unexecuted changed line is named, fully executed lines read 100 percent, processes are merged, a type-only line is not executable, no `src/` change and a missing or empty coverage directory exit 0 with one line, a file no process loaded is reported as not loaded; plus the VLQ decoder, the range-to-line rule, the diff parser, and that the CI job stays `continue-on-error`, pull-request only, outside every `needs`, with no expression in its shell text |
| `advertised_url.test.js` | #777: `advertisedUrlFor` over valid and hostile `Host` headers (CR, LF, userinfo, path, oversized, IPv6 literal, missing: all yield no URL, never the startup address) and `bearerChallenge` exact values |
| `docs_migration.test.js` | #669: the `migration` docs module (`scripts/docs/migration.mjs`) renders the legacy-to-compact table in `docs/guides/migrating-to-compact-tools.md` from the compact registry: one row per `IMPLEMENTED_TOOLS` entry, `actual_notes_update` listing all four `set_note` actions, the session tools marked legacy only, byte-identical reruns, a stub with an unmapped tool or a `build` row without a note failing by name, `OUT_OF_SCOPE` imported (never redefined) in the generator and both tests, a guard that no client example names a registered `actual_*` tool without `MCP_TOOL_SURFACE=legacy` (with a fixture that fails), and the committed page being current |
| `docs_readme_size.test.js` | #607: the `readme-size` docs module (`scripts/docs/readme-size.mjs`), which bounds the README as the Docker Hub long description. Against temp READMEs built to exact line and byte layouts: 23,900 bytes passes and 23,901 raw bytes plus one relative link (projected 24,001) fails; the first `<!-- runnable: <id> -->` fence on line 40 passes and on line 41 fails; an unmarked bash fence is not an install block; absolute, `mailto:` and same-page links are not counted; a missing README is a single problem; a reference-style link definition, a relative link inside any fence and `<details>` each fail with their line. Also the real README passes and the module is registered in `scripts/docs/check.mjs` |
| `docs_markers.test.js` | #602: `scripts/docs/markers.mjs` on temp trees reports `frozen marker: docs/guides/x.md:3` for a nested numeric Version marker and `frozen marker: scripts/README.md:5` for a numeric Tool Count marker, and reports nothing for a marker inside the `version-bump.js` set (`README.md`, top-level `docs/*.md`, `.github/copilot-instructions.md`) or for the bare token in prose; the walk skips `node_modules` and `.git`, and on the real repo the enumerator takes the `git ls-files` path |
| `docs_links_fixture.test.js` | #602: copies the negative fixture `tests/fixtures/lychee/` into a temp tree and asserts the links module reports its broken cross-file link, broken cross-file fragment and broken same-file fragment with file and line; a control run WITHOUT `--include-fragments` misses the cross-file fragment (the flag is load-bearing); the real run's `--exclude-path` hides the fixture. Without lychee it prints `skip: lychee not installed` and exits 0, unless `CI` is set AND `DOCS_CHECK_REQUIRE_LYCHEE=1` (the `Docs check` CI job), where it exits 1 |
| `client_examples.test.js` | #606: every file in `docs/guides/clients/examples/` exists (JSON files parse; the YAML and TOML files are checked line by line, without a parser), holds no em or en dash, and holds no literal secret: `ACTUAL_PASSWORD`, `Authorization` and token fields are references (`${VAR}`, `${env:VAR}`, `${input:id}`, `$VAR`) or placeholders, and no secret sits on a command line (`args`, a `#` recipe line). `gemini-settings.json` keeps `trust: false` and `codex-config.toml` forwards `ACTUAL_PASSWORD` by name (`env_vars`). Every page under `docs/guides/clients/` exists, carries the `Prerequisites`, `Configure`, `Verify`, `Troubleshooting` and `Where the secret lives` headings and links its example; its json, yaml, toml and shell blocks pass the same secret rules, any VS Code install link or Cursor deeplink is decoded and must carry no literal token, and the VS Code and Cursor pages state that no install link is offered |
| `mcp_server_json.test.js` | #610: MCP Registry metadata. `scripts/mcp-server-json.mjs` stamps the three `0.0.0` version slots of `server.json` and refuses an OCI identifier with no tag; `--expect-version` refuses a tag that disagrees with `VERSION` or `package.json`. `checkRegistryMetadata` accepts the committed `server.json`, `package.json` and `Dockerfile`, and names the problem for each negative: a description over 100 characters, a missing or different `mcpName`, a label missing from the final Dockerfile stage, a forbidden or unknown variable, a secret without `isSecret`, a dropped required variable, a missing Authorization header, an Authorization header without a required secret `token` variable (without it a client sends the literal `Bearer {token}`), a port not bound to 127.0.0.1. Every declared variable must be canonical in `config-registry.ts`. Also pins the workflow wiring: the publish job needs `verify-published-artifacts` and is not in `release.needs`, each job's whole permissions block is exactly `contents: read` (validate) or `contents: read` plus `id-token: write` (publish), and both jobs are `continue-on-error`. |
| `glama_json.test.js` | #644: Glama directory metadata. `checkGlamaJson` accepts the committed `glama.json` and names the problem for each negative: a wrong `$schema`, a missing or empty `maintainers`, a duplicate login (case-insensitive), an invalid GitHub login (bad character, leading, trailing or doubled hyphen, over 39 characters), and any key other than `$schema` and `maintainers` (stricter than Glama's schema, on purpose). `checkReadmeBadge` requires the Glama score badge in `README.md`, wrapped in a link to the listing; a missing, mislinked or unlinked badge each fails. |
| `residue_unreadable.test.js` | #583: an unreadable listing (error text, a thrown call, `null`, a foreign object or key) is named in `findResidue`'s `unreadable` without a throw, `assertNoResidue` throws `ResidueUnreadableError` before counting (a partly read budget holding residue is neither certified nor counted), each tool is readable under its own key, a readable empty budget still returns 0, and the sweep names an unreadable listing instead of "budget already clean" while still removing what it read |

**Run**:
```bash
npm run test:unit-js   # runs the full unit chain (~52 files) sequentially
```

**Coverage**: 100/100 tools smoke-validated (offline, stub adapter). 60+ negative-path assertions across 11+ tool schemas.

### 2. Adapter Tests

**Purpose**: Verify Actual API integration

**Location**: `src/tests_adapter_runner.ts`

**What they test**:
- `withActualApi` wrapper lifecycle (init/shutdown)
- Retry logic: 3 attempts, exponential backoff, recovery from transient failures
- Concurrency queue: 5-session limit, overflow queuing
- Adapter-infrastructure assertions only, no tool business logic

**Run**:
```bash
npm run test:adapter
```

### 3. End-to-End Tests

**Purpose**: Test full user workflows

**Location**: `tests/e2e/` (Playwright)

**Framework**: Playwright ^1.66.0

**Scenarios**:
- MCP client connects to server
- LibreChat loads all 100 tools
- User performs complete workflow via chat

**Run**:
```bash
npm run test:e2e
```

**Status**: Fully operational. `docker-all-tools.e2e.spec.ts` covers all 100 tools end-to-end.

### 4. Connection Tests

**Purpose**: Verify Actual Budget connection

**Command**:
```bash
npm run dev -- --test-actual-connection
```

**What it tests**:
- Can connect to Actual Budget server
- Can authenticate with password
- Can download budget data
- Budget data is valid

**Use case**: Quickly verify environment configuration

### 5. Tool Tests (deprecated path; use unit tests instead)

**Purpose**: Smoke test all 100 tools

**Command**:
```bash
npm run test:unit-js
```

**What it tests**:
- All tools are registered
- All tools have valid schemas
- All tools can be called without errors (with stub data)

**Use case**: Verify tool coverage after changes

---

### Hermetic unit suite and chain membership (#321)

Two rules protect every other guard in `tests/unit/`.

**1. No unit test may enumerate the live `@actual-app/api` surface.** A test whose result changes with no commit is not a unit test. `check_coverage.test.js` used to derive its method list from `await import('@actual-app/api')` and assert the genuine-gaps bucket was empty; 26.8.0 added three methods, the test went red, the auto-release train died for two consecutive nights, and security PR #319 was blocked behind the same failure because regenerating its lockfile floated the dependency to 26.8.0.

It now classifies against `FROZEN_API_SURFACE`, a hand-captured fixture that is never regenerated from `node_modules`. The one genuinely external claim, "are there uncovered methods on the live surface", moved out of the unit suite into the `api-surface-drift` lane, where a gap is REPORTED rather than blocking.

The rule is scoped to enumeration. Importing the package to monkeypatch it for mocking is correct and is what 20 unit tests do; an earlier draft of the rule banned the import outright and would have condemned all of them.

**2. Every `tests/unit/*.test.js` must appear in the `test:unit-js` chain.** That chain is a hand-maintained `node A && node B && ...` list with no glob, so an unlisted file never runs in CI or in the mandatory pre-commit sequence while still reading as coverage. `server_info.test.js` and `transfers_create.test.js` were already orphaned this way; both passed and were simply added. `tests/unit/unit_chain_membership.test.js` enforces membership, carries an allowlist that requires a non-empty reason per entry, and ships with that allowlist empty.

---

### Gate parity between CI and the release train (#322)

The release train could **tag what CI would reject.** ci-cd's Lint job ran `knip`, and the repo runs `node-version-drift`, and neither ran in the train, so a dependency bump introducing dead code or an inconsistent Node pin would publish while an ordinary PR carrying the same change was blocked.

**Deliberately not solved by extracting a reusable workflow.** `on: workflow_call` is a job-level construct: it runs on its own runner with its own checkout. The train gates a commit that exists only in the runner's local git (the working branch is pushed to origin *after* the gate) against a `node_modules` mutated in-job. A reusable workflow would gate the **pre-upgrade tree** and report green, which is the same defect class #322 was filed to fix.

The gate's CONTENT is already single-sourced, in `package.json` scripts. What was missing was PRESENCE. So the fix is two steps in the train plus an invariant, not a new abstraction:

| Check | ci-cd | Train | Note |
|---|---|---|---|
| `build` | yes | yes | runs twice in the train (own step plus the #297 re-verify) |
| `test:unit-js` | yes | yes | likewise |
| `knip` | yes | yes | added by #322 |
| `node-version-drift` | yes | yes | added by #322 |
| `actionlint` | yes | **no** | excluded permanently, see below |
| `check:coverage` | yes | **no** | excluded permanently by #321 |

**`actionlint` is excluded on purpose, and permanently (#328).** The reason first recorded here ("pin the installer, then add it") was wrong: #328 pinned the installer and the exclusion still stands. The real reason is **reachability**. The train's only file mutations are `sed -i` on `README.md` and `npm run version:bump`, which writes `README.md`, `docs/*.md` and `.github/copilot-instructions.md`. Nothing under `.github/workflows/` changes, so actionlint's entire input surface is outside the train's mutation set. #322's rationale was "the train could tag what CI would reject", which is a reachability test rather than a completeness checklist: `knip`, `build` and `test:unit-js` earn their place because the dependency bump changes what they inspect, and actionlint does not. It is also already covered on the published tree, since `ci-cd.yml` triggers on tags with no ref filter on its lint job and the train watches that run with `gh run watch --exit-status`.

**`check:coverage` is excluded permanently.** It enumerates the live `@actual-app/api` surface, which is exactly what killed the train (#321).

Invariant `(q1)` asserts set equality against `PARITY_CHECKS` so the two lanes cannot drift apart again, `(q2)` and `(q3)` pin the two exclusions along with their reasons, and the counter-fixture removes each check globally rather than once, because two of them run twice and a single-shot fixture would have proved nothing.

---

### The stdio framing gate (#323)

The release train runs `test:e2e:docker:full` against a live Actual Budget server, so **HTTP already has real integration coverage with real write paths**. stdio, the transport Claude Desktop users run, had none.

**The risk is narrower than it first appears.** The ticket was written around "a new `@actual-app/api` version that adds a `console.log` would silently break every Claude Desktop user". That is not true: `src/logger.ts` already replaces `console.log/info/warn/error/debug`, and `@actual-app/api` already calls `console.log` at 14 sites today while stdio works fine.

The genuinely uncovered failure mode is a direct **`process.stdout.write`**, which the console hijack does not intercept and which is patched nowhere in `src/`. A raw byte on fd 1 corrupts JSON-RPC framing for every stdio client.

**Tiered, deliberately.**

| Tier | What | Blocking? |
|---|---|---|
| 1 | `scripts/stdio-framing-check.mjs`: boots the server over stdio and asserts every stdout byte parses as newline-delimited JSON-RPC | **Yes**, in the train |
| 2 | The full dual-transport run (`scripts/deploy-and-test.sh`) | No. Remains the local main-promotion gate |

Tier 1 is under a minute and deterministic. The full run is 30 to 35 minutes against a job whose step caps already consume most of its budget, so making it blocking would need a cap near 130 and would materially raise the chance of a **job-level cancel**, the unattributable state #325 exists to prevent. It would also put the flakiest suite in the repo on the critical path of an unattended publisher.

It does **not** use the SDK's `StdioClientTransport`. That transport consumes stdout to parse frames, so it structurally cannot report a raw byte that never formed a frame, and that byte is the entire subject of the check.

**Two CI mechanics that are easy to get wrong, both encoded as tests:**

1. **The sync id does not cross the `docker exec` boundary.** `tests/e2e/compose.yaml` does not carry `ACTUAL_BUDGET_SYNC_ID` in its `environment:` block. The service entrypoint reads `/tmp/actual-sync-id.txt` and `export`s it, so it lives in PID 1's runtime environment, and `docker exec` builds a new process's environment from container **config**, not from PID 1. It arrives empty. The framing check reads the same file the entrypoint reads.
2. **The stdio data dir must be writable and must be neither `/tmp` nor `/app/data`.** `/tmp` is mounted `bootstrap-data:/tmp:ro`, so a `mkdir` there fails, and it fails inside a bare `catch {}` that resurfaces later as an ENOENT during adapter init. `/app/data` is the HTTP server's own directory, and #280 established that two `@actual-app/api` instances must never share one budget cache.

---

### Train liveness: detecting a train that never RAN (#327)

`report-train-failure.mjs` reports a train that **failed**. It cannot report one that **never ran**, because no run means no reporter job, which lands in the same found-by-eye state #325 was filed to fix.

Two verified causes:

- **GitHub disables scheduled workflows in PUBLIC repositories after 60 days of repository inactivity.** This repo is public, so it applies. Near-daily commits keep resetting the clock, so this is the lower-probability cause today.
- **Cron dispatches are delayed under load and dropped under sufficiently high load.** GitHub does not guarantee a scheduled run fires. This is the live cause, and it is why the train's cron moved off minute 0, the top-of-hour peak GitHub advises scheduling away from.

**Two signals, because they detect disjoint failures.** The workflow `state` field (`active`, `disabled_manually`, `disabled_inactivity`) is directly observable, immediate and threshold-free, and catches a disabled workflow. Recency of the newest `event=schedule` run catches a workflow that is `active` but not firing anyway. Recency alone was the original proposal and is the worse primary: it is a derived proxy that cannot fire until the threshold has elapsed.

Four query details are load bearing:

- **`event=schedule` is filtered.** `dependency-update.yml` also carries `workflow_dispatch`, and manually dispatching the train is the *first* diagnostic step when it looks dead. An unfiltered query would let that diagnostic reset the liveness clock while the cron stayed dead. Status is deliberately **not** filtered: a scheduled run that failed still proves the cron fired, and reporting that failure is #325's job.
- **`created_at`, not `run_started_at`.** `created_at` timestamps the dispatch, which is the property under test. `run_started_at` conflates dispatch with runner availability and would report a queued-but-dispatched run as a dead cron.
- **An affirmative windowed probe runs FIRST, and can only ever say ALIVE (#443).** Before reading the page, the check asks the API directly whether any `event=schedule` run exists with `created>=<now minus threshold>`. Verified against the live endpoint before it was written: the qualifier IS honoured, but a MALFORMED value returns zero rather than erroring. So a non-empty result is proof of life and is independent of both ordering and which window the API returned, while an empty result proves nothing and falls back to the page read. The worst a broken cutoff can do is degrade to the previous behaviour. On a healthy train it also SHORTENS the run, since the page read is skipped.
- **A PAGE is read and the newest run is selected by timestamp, never by position (#436).** The check used to read `per_page=1` and take `workflow_runs[0]`, which assumes newest-first ordering. That ordering is undocumented and cannot be requested: the endpoint accepts `actor`, `branch`, `check_suite_id`, `created`, `event`, `head_sha` and `status`, and has no `sort` or `direction` parameter. On 2026-09-04 a read placed a 292h-old run at the head while a 4.5h-old run existed, which failed the job, opened a false P2 (#434) and blocked releases until the job was re-run. It now reads `per_page=30` and selects `max(created_at)` via `selectNewestScheduledRun`. Because a read can also be incomplete rather than merely misordered, and no page size fixes an EMPTY page, a workflow the first pass calls stale gets exactly one confirming re-read after `CONFIRM_DELAY_MS`, and is reported only if both reads agree. That delay is paid only when the check is about to call a workflow dead, never on the healthy steady state. A read that FAILED yields an `inconclusive` finding, which suppresses the close branch: an unknown is not evidence of recovery, and closing on one would delete a valid alert and defeat the dedupe.

**Why this is a separate reporter rather than a `stale` member of `TRAIN_OUTCOME`.** Trace `classifyOutcome`'s gate order. Passing `stale` *without* adding it to `KNOWN_OUTCOMES` files a mislabelled "the release train failed" issue pointing at the wrong run. *Adding* it to `KNOWN_OUTCOMES` passes the unknown-value gate, fails the rest, and falls through to `{action:'ignore'}`: exit 0, green, nothing filed. That is the exact defect this ticket exists to eliminate, reproduced inside its own fix.

This is the **inverse** of the `noop_soaking` lesson, where omission from the set caused a false P1 nightly. There the fix was to add the member; here adding it is the silent branch. Two mitigations pulling in opposite directions is why the classifier is separate rather than a judgement call.

**Its own label, for the same reason.** Sharing #325's `train-failure` marker would mean this reporter's healthy path hits `decideTransition`'s `close_all` and closes every open train-failure issue with a comment falsely asserting recovery. Because `ci-cd.yml` runs on every push to `develop`, a genuine unresolved failure would be auto-closed within minutes of the next routine push. The liveness reporter uses `train-stale`, and its healthy steady state performs **zero** tracker writes.

**Accepted limitation:** the check lives in `ci-cd.yml` and so is itself conditional on pushes to `develop`. A genuinely dormant repository silences both it and the cron. That is the same 60-day dormancy that disables the schedule in the first place, so it is recorded as accepted rather than papered over.

---

### The API surface drift lane (#321)

The live `@actual-app/api` surface moves without a commit. That signal used to live inside a unit test, which is why an upstream release could turn the suite red with nobody touching the repo. The signal is real; it is not a unit test. It lives in `.github/workflows/api-surface-drift.yml`, on `schedule` plus `workflow_dispatch` only.

**Non-blocking is structural, not conventional.** Nothing in `ci-cd.yml` or `dependency-update.yml` declares `needs:` on either job, and there is no `pull_request` trigger, so a red run cannot gate a merge or the release train. Invariant (d6) enforces it.

| Job | Permissions | Does |
|---|---|---|
| `detect` | `contents: read` | `npm ci`, reads the live surface, classifies against the baseline, emits JSON as a job output. Holds no tracker-write token. |
| `report` | `issues: write`, `contents: read` | Consumes that JSON and files or dedupes issues. Runs no `npm ci` and never imports `@actual-app/api`. |

The split is mandatory for the same reason as #325's, with more force: reading the surface means `await import('@actual-app/api')`, which **executes upstream top-level module code in-process**. That must never share a process with a tracker-write token.

**Four conditions, not one:**

| # | Condition | Result |
|---|---|---|
| 1 | New uncovered method, not in `accepted` | Red, files one issue |
| 2 | Stale baseline entry: now covered, or no longer exported | Red, no filing |
| 3 | **Removed covered method**: `API_TO_TOOL` maps a method the surface no longer exports | Red, files a P1 |
| 4 | `accepted` larger than `maxAccepted` | Red, no filing |

Condition 3 is the dangerous direction and the one the original design missed. Additions are benign (a feature we lack); a removal means a shipped MCP tool calls a method that does not exist, failing at runtime in a user's budget. `mappingErrors` does not catch it: that only checks the mapped TOOL exists in `IMPLEMENTED_TOOLS`, never that the mapped METHOD still exists upstream.

**Redness and re-filing are separate mechanisms.** `docs/audit/api-coverage-baseline.json` is a committed file, so CI cannot write it; a baseline entry therefore suppresses REDNESS only. Re-filing is suppressed by a tracker query on the `api-coverage-gap` label for a `<!-- api-gap:METHOD -->` body sentinel, with `state=all` rather than `state=open`, because a maintainer closing a gap as wontfix has made a permanent decision. That query paginates to exhaustion; a single page would silently stop suppressing once 100 such issues exist.

Auto-committing the baseline from CI is rejected: an auto-written entry would carry an empty reason and no owning issue, letting the machine grant its own acceptance, and it would need `contents: write` on a job that must stay low-privilege.

Gap names come from `Object.keys()` over a third-party module namespace, so they are validated against a strict identifier pattern before reaching an issue title or body, and per-run filing volume is capped at 5 with the overflow reported.

---

### Release-train failure notification (#325)

The `@actual-app/api` auto-release train publishes unattended, so **the notification is its only human interface.** It was silently dead for two consecutive nights before anyone noticed by eye, which is what this contract exists to prevent.

**Governing principle: when in doubt, notify.** Every control fails toward reporting, never toward silence. A control that fails quiet reproduces the original defect. Two drafts of the design got this backwards (a strict semver check that refused to file, and a `!cancelled()` guard blind to job timeouts) before review caught it.

`dependency-update.yml` publishes a closed `TRAIN_OUTCOME` enum as a job output; the separate `report-train-failure` job switches on it. Since #863 the train is two jobs: `update-and-test` emits only the `noop_*` values (nothing when an update is ready), and only `release-update` emits `success`. An update that was built but not released (release job failed, cancelled or skipped) is a failure with reason `release_job_<result>`:

| `TRAIN_OUTCOME` | Reporter action |
|---|---|
| `success` | Close any open failure issue |
| `noop_up_to_date` | Nothing. Not a success, not a failure |
| `noop_denied`, `noop_not_forward` | Nothing. Working as intended (both added by #324, whose pre-flight work owns the denylist and the `sort -V` direction check) |
| `failure` | Open or update the failure issue |
| unset or unrecognised | Treated as `failure` |

Four properties are load bearing:

1. **The enum is corroborated, not trusted.** It is single-sourced and written mid-job, so if it reports any non-`failure` value while a step concluded `failure`, the observed conclusion wins and the disagreement is stated in the issue.
2. **The reporter is a separate job.** The build job runs `npm install @actual-app/api@^$LATEST`, executing registry postinstall code, and holds no write scope (#863). Granting it `issues: write` would put a tracker-write token in that process. The reporter instead holds only `issues: write` plus `actions: read` and checks out with `persist-credentials: false` and `ref: github.sha`.
3. **No log scraping, ever.** The failing step name comes from the Actions jobs API, which makes "no credential material in the issue body" structural rather than conventional. `::add-mask::` redacts logs, not an API payload.
4. **Errors are asymmetric.** A reporting error on a real failure leaves the run red. A reporting error on a healthy run degrades to a warning annotation, so a tracker blip cannot manufacture a phantom train failure.

Dedupe is on the `train-failure` marker label rather than the version, because `@actual-app/api` has shipped same-day double bumps; a version-scoped issue would be orphaned when the train fails on one and recovers on the next. Recurrences update a counter block in the issue body in place, so an unattended nightly stays readable on night thirty.

There is deliberately **no `concurrency:` group** on the reporter: `cancel-in-progress: false` still evicts a queued run, so a success/failure/success overlap would drop the failure report. Converging duplicate issues onto the oldest is noisy but never silent.

---

## 🛡️ Security Testing

### Dependency Auditing

**Command**:
```bash
npm audit
```

**Severity Levels**:
- **Critical**: Must fix immediately
- **High**: Fix before next release
- **Moderate**: Fix in next patch release
- **Low**: Track but not blocking

**Policy**:
- **Pre-Commit**: No moderate/high/critical vulnerabilities
- **CI/CD**: Fails on high/critical vulnerabilities
- **Regular**: Run `npm audit fix` monthly

### Code Health & Dead-Code Detection (#234)

Dead/unused code (unused files, exports, types, orphaned modules) is detected by **Knip**
via the `knip` key of `package.json`:

```bash
npm run knip            # blocking since #237: exits nonzero on any dead code
```

- **CI/CD**: the `Check for dead code` step in the `Lint Code` job runs `npm run knip` in
  failing mode (#237): it exits nonzero on any unused file/export/type and FAILS the job, so
  new dead code cannot merge. `tests/unit/knip_config.test.js` guards that `scripts.knip`
  stays failing-mode (no `--no-exit-code`).
- **Guard tests** (in `test:unit-js`, fail CI on drift): `tests/unit/knip_config.test.js`
  (every `package.json#knip` entry root exists on disk) and `tests/unit/advertised_tools_sync.test.js`
  (every `actual_<domain>_<action>` tool name advertised in `README.md` resolves to
  `IMPLEMENTED_TOOLS`, catching documented-but-missing/renamed tools). These join the existing
  doc-to-code drift guards: `tool_count_sync`, `config_drift`, `port_alignment`,
  `dockerfile_data_dir_alignment`, `compose_profile_sync` (#600: also the compose security
  posture: production image namespace, optional `.env`, required token, loopback-only dev and
  test ports), `install_snippets` (#600: every `docker run` block in the README and guides uses
  `--env-file` and a registry image and puts no secret or container-side `localhost` on the
  command line; the marked runnable blocks run against stub tools),
  `workflow_release_guards` (#261: auto-release workflow invariants + lockfile agreement),
  `report_train_failure` (#325: the release-train failure notifier),
  `bot_target_branch` (#265: dependabot blocks and the inert renovate config target develop), and
  `node_version_drift` (#275: `engines.node` is canonical; the Dockerfile `FROM node:` tags,
  every workflow's Node pin, and the README must agree with it. Run standalone with
  `npm run node-version-drift`).
- **Install snippet startup smoke** (#600): after a successful E2E run, the `docker-e2e` job
  builds the image and runs `node scripts/install-snippets.mjs smoke --image actual-mcp-server:ci-smoke`,
  which creates `.env` with the README `env-token` block, starts the README `docker-run` block
  with dummy Actual settings, and requires `/health` to answer 200 within 30 seconds.
- **Write-queue wakeup guard** (#278): `tests/unit/adapter_write_queue_wakeup.test.js` pins the
  lost-wakeup regression in `src/lib/actual-adapter.ts`. A write enqueued while a previous batch
  was draining used to be stranded (never dispatched, promise never settled) until an unrelated
  later write drained the queue. `withOpTimeout` (#270) cannot catch that: it bounds execution,
  not queue residency. The test also pins the debounce COALESCING property (5 same-tick writes
  produce exactly ONE batch, via `_getWriteQueueBatchCountForTests()`), because a fix that drained
  on every enqueue would close the deadlock and silently multiply init/sync cycles. Cases that
  depend on `ACTUAL_OP_TIMEOUT_MS` run in child processes: `config.ts` reads `process.env` once at
  module load, so an in-process env override is silently ignored and the assertion becomes vacuous.
- **Tool content logging guard** (#556): `tests/unit/tool_content_logging.test.js` drives the
  real `callTool` and `createTool` path at `MCP_BRIDGE_LOG_LEVEL=debug` with sentinel values in
  the arguments and the result, captures every byte written to stdout and stderr, and asserts no
  sentinel appears on success, on a handler failure or on a validation failure, while the
  content-free `[TOOL RESULT]` record (`tool`, `durationMs`, `outcome`, `bytes`) does.
  Since #559 it also asserts an error MESSAGE (a quoted name, a custom validation message, a
  refused id) reaches the client but no log line.
- **Adapter error logging guard** (#559): `tests/unit/adapter_error_logging.test.js` drives the
  real adapter with raw api stubs at `debug` and asserts a failed category create and a rejected
  query keep their sentinel out of the write queue, retry and query error lines, which log
  `errorLogFields` (class, refusal kind, system error code, log-safe text) instead.
- **Server console guard** (#625): `tests/unit/server_no_console.test.js` strips comments from
  every `src/server/*.ts` and fails on any `console.` reference, so server code logs through
  `createModuleLogger`. It also pins the listen record: one `HTTP` module log line carrying `port`,
  `endpoint` and `health`, whose text still holds `MCP endpoint: <url>` for the E2E scrape.
- **Server instructions guard** (#560): `tests/unit/server_instructions.test.js` checks that the
  `initialize` instructions text, built from the published tools, names only published tools in
  every preset and toolset, in both read-only modes, and stays at most 512 characters. A
  comment-stripped scan of `src/` forbids the old "proxy any API call" text and any non-spec
  `serverInstructions` key, and a real HTTP `initialize` returns the passed string unchanged.
  The full-registry text over both transports is pinned in `docker-all-tools.e2e.spec.ts`.
- **Integration cleanup guard** (#519): `tests/unit/batch_uncategorized_cleanup.test.js` drives
  `tests/manual/tests/batch_uncategorized_rules_upsert.js` with a stub client. Since #517 a
  whole-call failure is a thrown tool error, so the module body runs in `try/finally` (no `catch`):
  the disposable category and group it created are removed, a failing cleanup is recorded via
  `fail()` without masking the original error, and a borrowed category is never deleted.
- **Node floor guard** (#275): `tests/unit/node_version_guard.test.js` covers
  `src/lib/node-version-guard.ts`, which rejects an unsupported interpreter at startup rather
  than letting it die later with a cryptic `ERR_IMPORT_ASSERTION_TYPE_MISSING`. The unit test
  pins the comparator truth table, the fail-open behaviour on an unparseable range, that the
  floor is read from the ROOT `package.json` and not the stale `dist/package.json` mirror, and
  that the module stays dependency-free and stdout-clean. The `Node Floor Guard` CI job proves
  the guard actually fires by running both entry points on a real below-floor Node.
  The same file also covers #277: `--version`, the `--help` banner, and `actual_server_info`
  must all report the ROOT version, asserted on observable process output against a planted
  hostile `dist/package.json`, not by comparing resolver functions to each other. Removing the
  JSON imports from `src/index.ts` also stops `tsc` emitting that mirror in the first place.
- **Periodic deep sweep**: the manual `/code-health-auditor` skill runs Knip plus the drift
  guards, triages against the allowlist, and opens gate-ready tickets for genuine findings
  (cache-first via `docs/audit/deadcode-audit-cache.json`). Run on demand; not scheduled.
  It owns SOURCE dead code; `/dep-auditor` owns DEPENDENCY health.

### Manual Security Checks

```bash
# Check for exposed secrets
git grep -i "password\|token\|secret\|key" -- "*.ts" "*.js" "*.json"

# Verify .env not committed
git log --all --full-history -- .env

# Check Docker image vulnerabilities
docker scout cves actual-mcp-server:latest
```

### Security Testing Tools (Future)

Planned integrations:
- **Snyk**: Continuous security monitoring
- **Dependabot**: Automated dependency updates
- **CodeQL**: Static analysis security testing
- **OWASP ZAP**: Dynamic application security testing

---

## 📊 Test Coverage

### Current Coverage

- **Unit Tests**: schema/shape smoke tests + 23 negative-path assertions across 100 tools
- **Adapter Tests**: Infrastructure smoke (retry, concurrency, lifecycle), not per-tool
- **Docker E2E**: 68/70 tools with named tests (real Actual Budget server); 2 tools excluded (`budgets_list_available` and `budgets_switch` require ≥2 budgets, and the CI stack has 1). All 6 delete tools are named tests with list-absence assertions; `afterAll` is a safety fallback only.
- **Live Integration**: 100/100 tools called against real budget (all delete tools are named tests in `tests/manual/tests/`). The four experimental operations (#840, #841, #842) are called only when the server sets `MCP_EXPERIMENTAL=budget_automations`; the three writes also need the Goal templates setting (and, for the automations save, its Budget automations UI sub-toggle) on in the budget, and `tests/manual/tests/budget_templates.js` and `tests/manual/tests/category_automations.js` report them as skipped otherwise

### Coverage Goals

| Test Type | Current | Target | Priority |
|-----------|---------|--------|----------|
| Unit Tests | 80% | 90% | High |
| Adapter Tests | 100% | 100% | Maintain |
| Integration Tests | 100/100 tools (live) | Maintain | Medium |
| E2E Tests | All 100 tools (Docker) | Maintain | Medium |

### Measuring Coverage

**Changed-line coverage (#720, warn-only).** `npm run test:coverage` reports, for every `src/` line a change adds or edits, whether the unit and adapter suites executed it. It adds no dependency: Node writes raw V8 coverage when `NODE_V8_COVERAGE` is set, and `scripts/changed-line-coverage.mjs` maps it back to `src/` through the inline source maps of a coverage-only build.

```bash
npm run test:coverage                          # diff against origin/develop
npm run test:coverage -- --base v0.35.1        # diff against another ref
node scripts/changed-line-coverage.mjs         # report again from coverage/v8, no re-run
```

What it does and what the numbers mean:

- `--collect` builds with `tsc --inlineSourceMap`, runs the `test:unit-js` chain and the adapter runner under `NODE_V8_COVERAGE=coverage/v8`, prints the table, then rebuilds plainly, so `dist/` is left as a normal build (an interrupted run, Ctrl+C included, skips that rebuild: run `npm run build`). If a suite fails during collection the table is still printed, headed by a `partial:` line, because the tests after the failure never ran. The outcome is kept in `coverage/v8/collection-status.txt`, so a later report-only run over the same data keeps that line. The suites' own output goes to `coverage/changed-line-coverage.log`.
- A line counts as **executed** when any test process ran it. A changed line with no generated code (a type, a comment, a blank) is not executable and is left out. A changed file that no process loaded is reported as **not loaded**.
- Only the unit and adapter suites are measured. A line that only the Docker E2E or the live integration run reaches reads as not executed here; that is a prompt to look, not proof it is untested.
- A diff with no `src/` change prints one line and collects nothing. Missing data (no coverage directory, an unreachable base) prints a `skip:` line and exits 0.

In CI it is its own job, `Changed-line coverage (warn-only)`, on pull requests only. The job is `continue-on-error`, no other job waits on it, and it writes the table to its job summary. It is separate from `Run Tests` because the second, instrumented run of both suites takes as long as the gating one (about 5 to 10 minutes) and must neither delay that job nor push it over its timeout. It is a report, never a gate: there is no threshold.

**Trial exit rule (decided 2026-11-22).** The report is on trial for five code pull requests. It stays if it names at least one untested changed line that a reviewer then covered or consciously accepted; if it named nothing useful in five, the step and the script are removed. Turning it into a gate is a separate decision that needs its own ticket. The V8 source map cache the script reads is documented by Node as experimental; `tests/unit/changed_line_coverage.test.js` runs a real process under coverage, so a change in that shape fails there first.

---

## 🔄 CI/CD Integration

### GitHub Actions Workflow

**File**: `.github/workflows/ci-cd.yml`

**Stages**:
1. **Lint & Type Check** (3 min)
   - `tsc` - TypeScript compilation
   - `npm run check:coverage` - API coverage auditor: classifies every @actual-app/api method as covered (mapped to a tool), intentionally internal (lifecycle), or a genuine gap, sourcing the tool set from IMPLEMENTED_TOOLS so it cannot drift. Guarded by `tests/unit/check_coverage.test.js` (#187).
   - `npm audit` - Security audit (non-blocking)

2. **Test Suite** (3 min)
   - `npm run build` - Build project
   - `npm run test:adapter` - Adapter smoke tests
   - Upload test results

3. **E2E Tests** (5 min)
   - Playwright E2E test suite

4. **Build Artifacts** (3 min)
   - Build production distribution
   - Generate version info
   - Upload artifacts

5. **Docker Test Build** (2 min)
   - Build Docker image
   - Verify image starts
   - Test health endpoint

6. **Publish** (2 min)
   - Push to Docker Hub
   - Push to GitHub Container Registry
   - Create GitHub release

**Total Duration**: ~18 minutes

**Success Criteria**:
- All tests pass
- No TypeScript errors
- No high/critical vulnerabilities
- Docker build successful

### Local Pre-Push Testing

**Recommended**: Add pre-push hook

```bash
# .husky/pre-push (future enhancement)
#!/bin/sh
npm run build && npm run test:adapter && npm audit --audit-level=moderate
```

---

## 🐛 Debugging Failed Tests

### TypeScript Compilation Errors

```bash
# Full error details
npm run build

# Common fixes:
# - Missing type definitions: npm install -D @types/package-name
# - Type mismatch: Check function signatures
# - Import errors: Verify file paths and extensions
```

### Adapter Test Failures

```bash
# Run with debug logging
DEBUG=true npm run test:adapter

# Check Actual Budget connection
npm run dev -- --test-actual-connection

# Verify environment variables
cat .env | grep ACTUAL_
```

### E2E Test Failures

```bash
# Run Playwright with UI
npx playwright test --ui

# Run specific test
npx playwright test tests/e2e/specific-test.spec.ts

# Debug mode
npx playwright test --debug

# View test report
npx playwright show-report
```

### Security Audit Failures

```bash
# View detailed audit
npm audit

# Attempt automatic fix
npm audit fix

# Force fix (may introduce breaking changes)
npm audit fix --force

# View affected packages
npm audit --json | jq '.vulnerabilities'
```

---

## 🔍 Test Writing Guidelines

### Unit Test Template

```javascript
// tests/unit/my_feature.test.js
import { test } from 'node:test';
import assert from 'node:assert';
import { myFeature } from '../../dist/src/my-feature.js';

test('myFeature handles valid input', async () => {
  const result = await myFeature({ input: 'valid' });
  assert.strictEqual(result.success, true);
});

test('myFeature rejects invalid input', async () => {
  await assert.rejects(
    myFeature({ input: null }),
    /Input is required/
  );
});

test('myFeature handles edge cases', async () => {
  const result = await myFeature({ input: '' });
  assert.strictEqual(result.success, false);
});
```

### Best Practices

1. **Descriptive Names**: Test names explain what they verify
2. **Arrange-Act-Assert**: Clear test structure
3. **One Assertion**: Each test verifies one thing
4. **No External Dependencies**: Mock external services
5. **Fast Execution**: Unit tests run in milliseconds

---

## 📝 Test Maintenance

### When to Update Tests

- **Adding features**: Add tests for new functionality
- **Fixing bugs**: Add regression test
- **Refactoring**: Ensure tests still pass
- **Changing behavior**: Update expected results

### Test Debt

Track test improvements:
- Missing test coverage
- Flaky tests
- Slow tests
- Brittle tests

---

## 🎯 Reliability Strategy

### Preventing Failures

1. **Type Safety**: TypeScript catches errors at compile time
2. **Input Validation**: Zod schemas validate all inputs
3. **Error Handling**: Try/catch blocks with proper error messages
4. **Retry Logic**: Automatic retry for transient failures
5. **Graceful Degradation**: Fail gracefully, not catastrophically

### Known limitation: a write that times out between two raw writes (#800)

When a queued write loses its `ACTUAL_OP_TIMEOUT_MS` race, every raw write that operation attempts afterwards is refused with `OperationAbandonedError`, so a late write can never land in whichever budget the api singleton holds by then. A raw write already in flight cannot be cancelled and still lands. An operation that needs two raw writes and times out between them therefore leaves a half-written state: for example a category group created as an expense group instead of an income group (its `is_income` update is refused), or a schedule whose dead link condition was never stripped. The caller sees the timeout error and a retry may find the first row already present. This is accepted; it is not repaired automatically.

### Monitoring Production

- **Health Checks**: `/health` endpoint for load balancers
- **Metrics**: `/metrics` endpoint for Prometheus
- **Logging**: Structured logs with Winston
- **Alerts**: (Future) Alert on repeated failures

---

## Comprehensive Multi-Level Test Plan
### Test Pyramid Strategy

This project follows a comprehensive testing strategy with multiple levels, from unit tests to full E2E integration. Each level builds upon the previous, ensuring complete coverage of both success and failure scenarios.

```
                    🏔️ Test Pyramid
                         
                      /         \
                    /             \
                  /   Level 5:      \
                /   Full E2E Tests    \    ← All 100 tools + Error scenarios
              /     (Docker Stack)      \
            /                              \
          /        Level 4: Protocol E2E    \  ← MCP protocol compliance
        /       (mcp-client.playwright.spec)  \
      /                                          \
    /      Level 3: Live Integration Tests        \  ← Real Actual Budget
  /          (tests/manual/, npm run test:integration:*)  \
/                                                      \
/              Level 2: Unit Tests                      \  ← Offline, stub adapter
\        (3 files: smoke, schema, negative-path)        /
  \                                                  /
    \          Level 1: Adapter Smoke Tests      /  ← Adapter infra (retry, pool)
      \              (src/tests_adapter_runner)  /
        \                                  /
          \____________________________/
```

### Level 1: Adapter Smoke Tests ⚡ (Fast: ~30s)

**Purpose:** Verify tool registration and basic functionality  
**Location:** `src/tests_adapter_runner.ts`  
**Command:** `npm run test:adapter`

**Coverage:**
- ✅ All 100 tools registered correctly
- ✅ Tool schemas valid (Zod validation)
- ✅ Tool descriptions present
- ✅ Basic tool invocation works

**Test Files:**
- `src/tests_adapter_runner.ts` - Main adapter test runner
- `tests/unit/generated_tools.smoke.test.js` - All 100 tools smoke validation

**Success Criteria:**
- All tools found in registry
- All tools have valid input schemas
- No TypeScript compilation errors

**Error Scenarios Tested:**
- ❌ Missing tool registration
- ❌ Invalid schema definitions
- ❌ Tool metadata missing

---

### Level 2: Unit Tests ⚡ (Fast: ~3s)

**Purpose:** Test individual components in isolation, fully offline, no Actual Budget server needed  
**Location:** `tests/unit/`  
**Command:** `npm run test:unit-js`

**Representative test files (the `test:unit-js` chain runs ~52):**

| File | What it tests | Assertions |
|---|---|---|
| `transactions_create.test.js` | Zod schema for `transactions_create`: valid input accepted, empty rejected | 2 |
| `generated_tools.smoke.test.js` | All 100 tools: stub adapter, `call()` succeeds, response shape verified per-tool | 100 + shape checks |
| `schema_validation.test.js` | Negative-path schema + runtime guards for 11+ tool schemas | 60+ |
| `contributor_docs.test.js` | Contributor docs (AGENTS.md, CONTRIBUTING.md, PR template, SUPPORT.md, CODE_OF_CONDUCT.md): real scripts, tracked links, `AGENTS.md` required and short, PR template at most 40 lines, the docs-to-update section links a document in every row, instructions files defer to it (#496, #609, #697) | 20+ |
| `toolsets.test.js` | Toolset policy: partition, preset, read-only set and its call-graph guard, refusal, fail-closed (#483); alias policy (#652) | 58 |
| `tool_error_shape.test.js` | isError results for tool failures, -32602 for unknown tool and malformed envelope, both transports (#769) | 58 |
| `manual_mcp_client_iserror.test.js` | Manual client throws on an isError result, envelope untouched in `callMCP` (#769) | 5 |
| `toolsets_entrypoint.test.js` | Entrypoint spawn: filtered list over stdio and HTTP, refusal, startup failures (#483) | 10 |
| `compact_default_surface.test.js` | Unset `MCP_TOOL_SURFACE` is compact end to end, legacy opt-out, compact `MCP_TOOLS` and toolsets (#680) | 22 |
| `config_tool_surface.test.js` | `MCP_TOOL_SURFACE` parsing, default compact (#671, #680) | 20 |
| `compact_dispatch.test.js` | Compact surface: resolver, dispatcher, routes, 4b rewrite, `callOperation` bypass, import guard, `build` hook (#671, #672, #678) | 61 |
| `compact_mapping_parity.test.js` | Every legacy tool mapped, out of scope or pending exactly once; routes counted under one compact tool, `notes_update` shared from `set_note`, PENDING empty (#671, #672, #676, #677, #678) | 12 |
| `compact_get_context.test.js` | Compact `get_context`: routing, refusals, schema shape (#672) | 19 |
| `prompt_registry.test.js` | Prompt registry offer filter, surface matrix, validators (#660) | 20 |
| `prompt_handlers.test.js` | `prompts/list` and `prompts/get` over an in-memory client, transport wiring guards (#660) | 13 |
| `prompts_completion.test.js` | `completion/complete` completers, cap and argument titles (#775) | 25 |
| `prompt_subscription_finder.test.js` | `subscription_finder` window, text pins, date argument and offer matrix (#776) | 9 |
| `prompts_entrypoint.test.js` | Built entrypoint over stdio: prompts capability, list per surface, `-32602` (#660, #680) | 10 |
| `prompt_monthly_review.test.js` | `monthly_review` prompt: schema, month boundaries, default month, read-only text, offer matrix (#661) | 8 |
| `prompt_spending_check.test.js` | `spending_check` prompt: calendar-checked date schema, day math, sign-safe wording, default date, offer matrix (#662) | 10 |
| `prompt_spending_patterns.test.js` | `spending_patterns` prompt: schemas, exact ranges, default end month, offer matrix (#663) | 11 |
| `prompt_budget_cleanup.test.js` | `budget_cleanup` prompt: date schema, exact window, no-write sentence, offer matrix (#664) | 9 |
| `prompt_categorize_uncategorized.test.js` | `categorize_uncategorized` prompt: since schema, substitution, safeguards, offer matrix (#665) | 8 |
| `prompt_template_calls.test.js` | every call the five prompt templates instruct is accepted by the compact schemas (#661 to #665) | 27 |
| `compact_list_entities.test.js` | Compact `list_entities`: defaults, routes, refusals, 4b rewrite (#672), total and truncated (#755) | 55 |
| `tdqs_capture_env.test.js` | TDQS harness capture env and `--surface` refusal (#679) | 7 |
| `compact_search_transactions.test.js` | Compact `search_transactions`: seven rows, refusals, schema shape, 4b rewrite (#673), required names (#756), hasMore (#755) | 54 |
| `search_has_more.test.js` | `hasMore` on the four legacy search tools (#755) | 32 |
| `search_match_totals.test.js` | `matchCount` and `matchTotalAmount` on the four legacy search tools (#887) | 41 |
| `raw_synced_data_listings.test.js` | `raw_synced_data` left out of every transaction listing, readable by name through the query tool (#888), and set apart in both query descriptions (#895) | 34 |
| `search_split_children.test.js` | Split children in the legacy search tools (#750) | 36 |
| `search_offbudget_explicit_account.test.js` | Explicit off-budget account refused on three legacy searches (#756) | 34 |
| `search_duplicate_names.test.js` | A category or payee name shared by several entities in the legacy searches (#802) | 19 |
| `compact_summarize_transactions.test.js` | Compact `summarize_transactions`: six reports, refusals, schema shape, 4b rewrite (#673) | 44 |
| `compact_description_layout.test.js` | Short-line layout of four compact descriptions: at least 3 lines, none over 400 characters, last line starts with Returns (#683) | 7 |
| `compact_published_actions.test.js` | Narrowed compact tools under the chat preset: enum, text, refusals, read-only, full-surface identity (#770) | 14 |
| `summary_default_dates.test.js` | Default date range of the two summary tools is the local month to date, pinned to UTC+14 (#683) | 8 |
| `summary_by_payee_filter_and_order.test.js` | The by_payee summary applies its account filter and keeps the largest spenders, largest first with a stable tie-break, and refuses a limit below 1 (#685, #686) | 10 |
| `summary_offbudget_exclusion.test.js` | The by_category and by_payee summaries leave off-budget accounts out, report them in `excludedOffBudget`, and count a named one (#882) | 16 |
| `compact_list_budget_months.test.js` | Compact `list_budget_months`: month route, refusals, schema shape, 4b rewrite (#674) | 14 |
| `compact_run_query.test.js` | Compact `run_query`: pass-through, validator refusals name `run_query`, no query text in logs (#674) | 17 |
| `compact_manage_transactions.test.js` | Compact `manage_transactions`: seven actions, refusals, read-only, annotations (#675) | 42 |
| `compact_manage_accounts.test.js` | Compact `manage_accounts`: seven actions, entity routes, refusals, read-only, annotations (#676) | 34 |
| `compact_manage_categories.test.js` | Compact `manage_categories`: four actions, entity routes (category, group, tag since #705), refusals, read-only (#676) | 54 |
| `adapter_category_is_income.test.js` | Adapter: group flag set and verified on create, category takes its group's is_income, conflict refusals, rename reads no group, repair, same-drain (#764) | 14 |
| `accounts_update_group.test.js` | Adapter and legacy tool: account update with `account_group_id`, null ungroup, unknown group refusal (#816) | 13 |
| `adapter_category_group_guard.test.js` | Adapter: create or update of a category with an unknown or deleted group is refused (typed, exact text, no raw write), hidden group accepted, no listing read without `group_id`, same-drain group create, drain-cache use (#763) | 9 |
| `adapter_payee_update_transfer_acct.test.js` | Adapter: `transfer_acct` on a payee update is refused (typed conflict, exact text, no read, no write), rename and category unchanged, legacy schema rejects the key (#760) | 25 |
| `adapter_payee_transfer_rename_and_create_notes.test.js` | Adapter: transfer payee rename refused (typed conflict, exact text, nothing written), create stores notes with a read-back and reports a failure with the payee id (#765) | 22 |
| `adapter_transaction_account_guard.test.js` | Adapter: update, update_batch and import refuse an unknown account (typed refusal, own detail sentence, no raw write, one accounts read per batch, no payee created), a closed account passes, create text unchanged (#744) | 23 |
| `adapter_transaction_reference_guard.test.js` | Adapter: create, update and update_batch refuse an unknown payee or category id (typed refusal, own detail sentence, no raw write, one listing read per kind per batch, no payee created), known, hidden and transfer ids pass (#747) | 60 |
| `adapter_transaction_create_transfer_payee.test.js` | Adapter: create refuses a transfer payee id before any write (#793) |
| `transaction_update_transfer_counterpart.test.js` | Adapter and tools: update refuses a transfer payee that would duplicate an existing row (#874) |
| `categories_create.test.js` | `actual_categories_create` rethrows a typed refusal unchanged, still wraps a plain failure (#763) | 2 |
| `compact_manage_payees.test.js` | Compact `manage_payees`: five actions, refusals, null category, `transfer_acct` refused, read-only (#676, #760) | 26 |
| `compact_manage_rules.test.js` | Compact `manage_rules`: five actions, refusals, batch item keys, legacy passthrough, read-only (#677); new operators and unknown fields (#711) | 37 |
| `compact_manage_schedules.test.js` | Compact `manage_schedules`: three actions, date and amount unions, refusals, read-only (#677) | 31 |
| `budget_income_guard.test.js` | Budget writers: income `set_amount`, `transfer` and batch refusals by budget type, amount bound, helpers (#759) | 34 |
| `budgets_set_carryover_income.test.js` | `set_carryover` on an income category is a ConflictRefusal in the caller's words, an unknown category a NotFoundRefusal, no raw write for either (#771) | 8 |
| `compact_manage_budget_months.test.js` | Compact `manage_budget_months`: seven actions, refusals, rewrite, read-only (#678) | 30 |
| `budget_listing_active.test.js` | Budget listing active marker, hint and switch scope text (#787) | 15 |
| `compact_manage_budget_files.test.js` | Compact `manage_budget_files`: three actions, refusals, destructive description, read-only (#678); behaviour facts and no-leak check (#684) | 27 |
| `startup_record.test.js` | `sys_startup` builder: allowlist, privacy, auth facts, `actual_server_info` parity (#623) | 19 |
| `startup_record_child.test.js` | Entrypoint spawn: record on stdio and HTTP, none on a taken port or a refused start (#623) | 5 |
| `http_shutdown_handler.test.js` | Shutdown factory and 503 gate: order, in-flight wait, state, second signal, failing cleanup and close, deadline, per-instance state, gate refusal and counting, mount order, drain wiring (#632) | 17 |
| `adapter_await_writes_idle.test.js` | Write queue idle wait: idle, debounce window, mid-drain (#632) | 3 |
| `http_sigterm_exit_child.test.js` | Entrypoint spawn: HTTP exits on SIGTERM and SIGINT, with an idle keep-alive socket or an open connection, on a second signal, and not without one (#632) | 7 |
| `http_compressed_body_refused.test.js` | Entrypoint spawn: compressed request bodies get 415 and never crash the server; plain and identity bodies parse (#633) | 7 |
| `issue_templates_no_dashes.test.js` | Issue templates: YAML parses, no dashes, bold scenario labels, plus checker negatives (#635) | 10 |
| `coderabbit_config.test.js` | CodeRabbit config: scoped to `develop`, bots ignored, issue planning off, advisory status, no pushes or approvals, only the two bots ignored, the two warning-mode custom checks, plus checker negatives (#693, #715, #727), custom recipes and post-merge actions pinned empty (#849), twelve more loosening pins (#851), incremental review pinned off (#854), learnings off (#857) | 55 |
| `coderabbit_applied.test.js` | CodeRabbit applied check: real block passes, one negative per problem, heading in prose, text picking, command exit codes 2 and 3 (#851) | 18 |
| `tool_description_checklist.test.js` | tool description checklist: Returns sentence, a named sibling, no filler, one fixture per rule (#650) | 8 |
| `experimental_gate.test.js` | MCP_EXPERIMENTAL gate: startup refusal, byte-identical default lists, hidden-reason precedence, refusals (#840) | 27 |
| `categories_get_automations.test.js` | Category automations read tool: editor and note sources, minor units, errors, no send and no write (#840) | see file |
| `experimental_surface_canary.test.js` | Experimental surface canary: fixture drifts reported, script exits 0 (#840) | see file |
| `internal_send_seam.test.js` | Internal-send seam: allow-list, abandoned-operation and no-session cases (#841) | see file |
| `budgets_apply_templates.test.js` | Budget templates tool: guard order, routes, no retry, diff and verified (#841) | see file |
| `budgets_run_cleanup.test.js` | Budget cleanup tool: notices, plain error after the send, refusals (#841) | see file |
| `categories_set_automations.test.js` | Category automations save tool: stored form, flags, note switch, schedules, combination rules, read-back (#842) | see file |
| `tools_list_size_budget.test.js` | tools/list size budget: total and per-tool ceilings, padded-description and 1-byte-under fixtures (#486) | 5 |
| `tool_param_descriptions.test.js` | Every published input property is described at any depth; fixture self-test and no-validation-change pins (#639) | 10 |
| `tool_titles.test.js` | Every published tool has a unique, well-formed title that agrees with its read-only hint (#641) | 27 |
| `tool_aliases.test.js` | Deprecated camelCase budget aliases: same result, warn once, typo and inherited names refused, never listed (#652); manage_tags alias: entity rule, read-only, MCP_TOOLS (#705) | 15 |
| `tool_name_case.test.js` | Tool names are lower snake_case; camelCase, unprefixed and double-underscore fixtures fail (#652) | 4 |
| `tool_output_schema.test.js` | outputSchema and structuredContent for two tools: framing, verdict, log outcome, SDK parse, both transports (#642) | 23 |
| `rules_update_schedules_schema.test.js` | Schema rejections for `rules_update`, `schedules_create`, `schedules_update` (#486); range amounts and `amountOp` refusals (#527); recur `patterns` and strictness (#478) | 90+ |
| `rules_update_operators.test.js` | Tag operators on `rules_update` conditions (#703); the shared operator map on update (#711) | 20 |
| `rules_required_lists_and_set_values.test.js` | Required rule lists and `set` value types on the four write tools (#762) | 178 |
| `rules_operator_drift.test.js` | The rule condition operator map equals the installed `@actual-app/api` tables, with recorded exceptions; fixture self-checks (#711); the rule engine still never sets `transfer` or `parent` (#766) | 20 |
| `rules_never_matching_fields.test.js` | A `transfer` or `parent` rule condition is refused by every rule writer on both surfaces (#766) | 66 |
| `schedules_update_amount_guard.test.js` | Adapter read-then-write guard for a one-field `amount` / `amountOp` schedule update (#527) | 38 |
| `schedules_dead_conditions.test.js` | Adapter strip of dead payee / account schedule rule conditions on create and clear, same drain, bounded poll (#547) | 35 |
| `schedules_unknown_refs.test.js` | Adapter refusal of an unknown schedule account or payee on create and update, same drain, listing cache (#785) | 16 |
| `schedules_recur_validation.test.js` | Recurrence refusals on `RecurConfigSchema`, compact `manage_schedules` and the legacy schedule writers: `endMode` without its field, impossible `start` or `endDate`, `endDate` before `start`; the compact `date` description names every recurrence key (#786) | 49 |
| `schedules_dates.test.js` | `actual_schedules_dates`: one-session expansion, the 366 cap, `truncated`, typed refusals (#479) | 40 |
| `schema_json_openai_compat.test.js` | Walks all 71 published `z.toJSONSchema()` outputs; asserts no `\p{...}` escape and every `pattern` compiles without the `u` flag, so no tool schema is rejected by OpenAI's Responses validator (#293) | 71 schemas |
| `schema_published_parity.test.js` | Walks every tool's Zod schema down to its regex leaves; asserts every published UUID `pattern` accepts `2E1F5BDB-209B-43F9-AF2C-3CE28E380C00`, that no regex check carries a flag, and that the Zod verdict equals the `AjvJsonSchemaValidator` verdict on a shared fixture set, with negative fixtures proving each detector fires (#588) | 84 tools, 51 id sites |
| `schema_date_calendar.test.js` | Table of impossible and leap days against `CommonSchemas.date`; each legacy date key and the compact re-checks refuse `2018-02-30` with the exact text; `date: null` is refused (#814) and an omitted date still parses on the legacy update tools (#745) | 63 checks |
| `unhandled-rejection.test.js` | Allow-list predicate for `process.on('unhandledRejection')`: production-shape secondary rejection swallowed; unrelated EACCES still exits; existing allow-list entries unchanged (#152) | 12 |
| `process_handlers.test.js` | Process handler factory with recording exit, stderr and logger: one gated `sys_crash` per fatal event, sentinel reasons never echoed, benign and bank sync survival, Node floor hint, throwing getters fall back, the `categorizeError` table and `httpStatus` gate, install order and no logger import (#622) | 41 |
| `process_handlers_child.test.js` | Installed handlers in a child under `MCP_STDIO_MODE=true`: a fatal rejection exits 1 with exactly one `sys_crash` line and no reason text, a bank sync throw is survived, stdout stays empty (#622) | 3 |
| `rejection-allowlist-purity.test.js` | Static analysis of `src/lib/rejection-allowlist.ts`: sentinel marker present; no static, dynamic, or CommonJS imports of non-node modules; no top-level side-effecting statements (#159) | 5 categories |
| `httpServer_bearer_auth.test.js` | Bearer auth path through the shared #572 matcher: SHA-256 digest compare with `timingSafeEqual`, no length short-circuit; forbids token-content log lines and any logger import in the auth modules (#157) | 14 |
| `static_tokens.test.js` | #572 rows S1 to S9: per-principal restore, first permitted budget in registry order, filtered listings, a denied switch keeps the active budget, the narrowed trusted-local skip, interleaved sessions; resolver and Zod config refusals (never naming a token value); the exact-match, every-entry constant-time matcher | 64 |
| `httpServer_static_tokens.test.js` | #572: the real HTTP server in a child process with two static principals plus the legacy token: per-token principal and `allowedBudgets`, session ownership across tokens, 401 on unknown and prefix tokens, the startup summary line with no token in output, the `MCP_ALLOW_UNAUTHENTICATED` run, and a startup refusal on an unknown budget | 25 |
| `session_ownership.test.js` | A session belongs to the principal that created it: `/health` state carries counts but no session id; `actual_session_list` and `actual_session_close` see and close only the caller's own sessions (run against the real pool seeded with two principals); source guards pin the POST and GET ownership check ahead of `touch` and `handleRequest` (with the same `tools/list` discovery reply an unknown id gets), and the owner record and eviction cleanup | 17 |
| `session_ownership_express.test.js` | #529: the POST and GET ownership checks exercised over Express in a child process running the real server in OIDC mode with two RS256 principals (discovery and JWKS from a fetch stub, verification through the server's own path; only `connectionPool.getConnection` is stubbed). A second principal using the first one's session id gets the unknown-id reply byte for byte (`tools/call` and `tools/list` over POST, the "Transport not ready" body over GET), its request never touches the idle clock, a session still initializing is refused the same way, and the owner is served with its clock touched. #550: a session whose init failed (the stub rejects with `ECONNREFUSED` before seeding) answers a non-owner with the unknown-id replies on all three routes while the initiator still gets the cause afterwards, and two further child runs, under a static bearer with no OIDC and with authentication disabled, show the cause reply unchanged for the single principal | 28 |
| `pool_orphan_sweep.test.js` | #530: a session whose pool entry was recycled without eviction is reaped after one idle window with no served request. Pool half in-process against the real sweep with a stepped clock (`registerSession`, `touch` stamping the registration, `beginRequest`/`endRequest` keeping a session with a request in flight off the sweep however long it runs (the end marker is `stream.finished`, with a Node witness that a `close` listener attached after a client abort never fires), the `max(entry, registration)` expiry, `forgetSession` and `shutdownAll` clearing it, `evicted` and `orphaned` listener reasons, nothing fired twice). Server half in a child process running the real server in OIDC mode: an orphaned session is torn down (its id gets the unknown-id reply, one `orphaned` log line), the owner's requests keep an entry-less session alive while another principal's do not, and source guards pin `registerSession` under `isConnectionPoolEnabled()` and the teardown body synchronous | 11 + 12 |
| `session_budget_state_cleanup.test.js` | #564: a session's selected budget is released on every session end, not only by `actual_session_close`. The real HTTP server runs in a child process with auth disabled; budgets are selected with the real `switchBudget` fast path and read back with `_getActiveBudgetConfigForTests`. Idle eviction and the #530 orphan reap release the selection, another session keeps its own, a switch keeps the new selection (negative), a selection committed after teardown (a switch in flight across it) is not recorded, the #189 preference restore is memoized into a live session but not a torn-down one, and a source check pins the map's single write site inside the liveness-checked helper | 9 |
| `http_session_delete.test.js` | #563: HTTP `DELETE` ends a session. Two child-process runs of the real HTTP server: pool on with a static bearer, and `USE_CONNECTION_POOL=false` with the api object stubbed. The owner's DELETE answers 200 and releases the transport, owner, registration, pool entry and budget selection (logged `closed`); a session whose pool entry was dropped is still torn down; negatives: missing id 400, unknown id 404 -32001 with a non-owner getting the same bytes, an unsupported protocol version 400, no bearer 401, each leaving the session alive; another session's call holding the api lock finishes before the pool shutdown, and the 200 arrives only once the slot is free; PUT and PATCH answer 405 with `Allow`; pool off releases the transport and selection; a queued write whose session ended before the drain, or while the drain awaited its preconditions, is refused and never runs, while a live session's queued write runs | 15 |
| `session_admission_race.test.js` | #581: `MAX_CONCURRENT_SESSIONS` is a hard bound at the HTTP route. Child-process runs of the real HTTP server with a delayed login: 6 parallel initializes at a cap of 2 admit exactly 2; a failed login, a throwing `server.connect`, a malformed initialize answered 400 by the SDK, a 401 and refused initializes all release their slot; sequential open, refuse, DELETE, reopen; a 503 while 2 logins are pending reports `pendingReservations` 2 and `availableSlots` 0, and `/health` carries the count with no session id; every row ends with `pendingReservations` 0 | 11 |
| `pool_admission_reservation.test.js` | #581: the pool reservation. Real `ActualConnectionPool.getConnection` with the login and `api` stubbed: 4 parallel `getConnection` at a cap of 2 admit 2; a slow-path budget switch keeps its slot while new sessions race into its shutdown window; reserve and release idempotence; a failed login releases its slot; refused, stdio and skip-init switches leave no reservation; pooling off always admits and records no admission. #577: `admitSession` checks the global cap before the principal cap, a refusal of either scope records nothing, a re-admit does not count itself, `forgetSession` and `releaseAdmission` drop the admission | 21 |
| `config_max_sessions_per_principal.test.js` | #577: `MAX_SESSIONS_PER_PRINCIPAL` parsing. Unset, empty and whitespace mean no cap; a positive integer is parsed; zero, negative, decimal and non-numeric values fail startup with a message naming the variable | 8 |
| `session_principal_cap.test.js` | #577: the per-principal cap at the HTTP route. Child-process runs of the real HTTP server: a named token at its cap gets a 503 with its own count while another principal still connects; parallel initializes cannot exceed the cap; a failed login, a DELETE and an idle eviction free the principal slot, while a pool drop without evict keeps the live session counted; the legacy token and no-auth requests are exempt; the global cap refuses first; unset keeps the old 503 body; OIDC subjects are capped by `sub` | 22 |
| `adapter_drain_listing_budget_switch.test.js` | #799: a budget load inside a write drain drops the per-drain listing cache. Real precondition with `downloadBudget` stubbed (not the skip flag): A then B in one drain each guard reads its own budget (two listing reads, writes land in their own budgets); an id valid only in A is refused for B; two same-budget operations still share one read (#378); after a failed load of B the next operation for A reads its listing again (a re-read is what is observed; the reload of A would drop the cache too), and the `!isApiInitialized()` re-init branch drops the cache | 17 |
| `adapter_write_abandoned_after_timeout.test.js` | #800: a queued write that lost the `ACTUAL_OP_TIMEOUT_MS` race performs no raw write when its awaited pre-read resolves late. Stubbed api, `ACTUAL_OP_TIMEOUT_MS=300`: `createSchedule`, `updateSchedule`, `deleteSchedule`, `updatePayee`, the sibling entry in one drain (it writes, the abandoned one does not), `withActualApiWrite`, the in-bound positives, the concurrency limiter running a queued write under its own operation's token in both directions, an operation whose first write finished late having its follow-up writes refused too (option A: every raw write of an abandoned operation is refused; the known half-written state is pinned for `createSchedule` and `createCategoryGroup`), and an inverted drift guard that reads `actual-adapter.ts` and fails when any binding not starting with `get` (or on the read allowlist) is not wrapped by `guarded()`. |
| `bank_sync_timeout.test.js` | #619: bank sync is bounded by `ACTUAL_BANK_SYNC_TIMEOUT_MS`, not the general bound. Stubbed api, `ACTUAL_OP_TIMEOUT_MS=300` and `ACTUAL_BANK_SYNC_TIMEOUT_MS=1500`: a 700 ms provider call resolves (pooled and fallback path), a never-settling one rejects at 1500 ms naming the bank sync variable with the pooled connection dropped and no `api.sync()`, and another `withActualApiWrite` call still times out at the general bound. A queued write waiting behind a 700 ms sync is rejected at the 300 ms general bound as never run, with its raw write never called, while one behind a 100 ms sync runs. The third write of a batch whose first two take 200 ms each still runs (the bound is disarmed once the batch has the lock). Parse and clamp of the variable. |
| `write_queue_sync_confirmation.test.js` | #908: a queued write is answered after the batch `api.sync()`; a failed sync gives a successful reply plus the fixed warning on the per-call store (two stores, mixed-budget outgoing sync, pool teardown that never ends, a fatal throw in the loop, a legacy teardown throw); an operation that fails keeps its own error | 31 |
| `write_queue_budget_switch.test.js` | #909: a queued write is refused with `ConflictRefusal` (fixed text, nothing written, pool connection and shutdown count untouched) when the session's resolved budget changed between enqueue and dispatch: own switch, stdio-shaped session, explicit switch from the default, a sibling's lock-free no-op switch through the shared discovery preference (before the drain and while the drain loads the budget), a dispatch-time resolver throw failing only its own write; a write issued behind an in-flight switch (fast and slow path) lands on the new budget, and is refused when that switch fails; importBudget is not refused by a pipelined switch; a #189 restore, a no-switch write, a non-discovery sibling switch (restricted and unrestricted) and a call with no session id run as before; an ended session still reports session-ended | 51 |
| `write_queue_budget_switch_no_default.test.js` | #909: with no default budget configured (own process), a write whose enqueue-time budget is unresolved is refused when a pipelined switch gives the session a budget | 3 |
| `write_queue_budget_switch_pending.test.js` | #909: a write behind a stuck switch is rejected at `ACTUAL_OP_TIMEOUT_MS` and never runs after the switch settles; with a finite allow-list and no default, a write behind a switch is checked against the switch target; the final check refuses when the loaded file is not the pinned budget although the selection matches again | 9 |
| `adapter_write_pool_cooperation.test.js` | Write path uses the pool branch when a pooled session is in context: `writeConnectionReuses` increments; legacy branch otherwise; `api.sync()` runs in both branches (#158) | 7 |
| `budget_acl_parse.test.js` | #551: an invalid `AUTH_BUDGET_ACL` refuses startup instead of silently opening every budget. Parser rows by value (invalid JSON, whitespace, array, scalar, null, non-array entry, non-string or empty element; `{}`, email, `sub`, `group:` and `["*"]` accepted; null-prototype map keeps `__proto__` as a key); error-text contract leak rows (no key, value, `cause` or JSON.parse echo in the thrown message, the safeParse issue, the child's stderr or the runtime log); layer 1 `configSchema.safeParse` refusal on path `AUTH_BUDGET_ACL` under OIDC, `AUTH_PROVIDER=none` and `AUTH_BUDGET_ACL_SOURCE=actual`, with unset, `''`, `{}`, `{"a":[]}` and a valid map as witnesses; layer 2 child process importing `dist/src/config.js` with an explicit env exits non-zero naming the variable on stderr with empty stdout; runtime deny state via `_setRawAclForTests` (matching, non-matching and unauthenticated principals all `[]`, `access denied` logged once, `_resetAclForTests` restores `['*']`); `constructor` and `toString` principals get `[]` without throwing | 58 |
| `budget_acl_enforcement.test.js` | Per-session active budget + ACL: stdio short-circuit; OIDC defence-in-depth refusal on missing allowedBudgets; allow on ACL match; warn-level structured denial log; `switchBudget` requires session, exact match only, releases pool entry before mutating session map (#156) | 15 |
| `workflow_release_guards.test.js` | Structural invariants of `dependency-update.yml` (#261): App-token-authenticated checkouts with credential persistence explicitly pinned on (#262: any `persist-credentials: false` spelling, or reliance on the upstream default, fails), no token-in-URL auth, lockfile resync inside the bump step, explicit sync control flow, Release gated behind the ci-cd watch guard, computed tool count; the behavioral lock-agreement check (package-lock.json version fields match package.json) that catches a stale-lock bump from any lane; and the #266 absence guard keeping the retired second auto-release lane retired (file gone, no tracked reference to its identifier under .claude/ or .github/, and no workflow_run trigger in any workflow) | 19 + 13 negative |
| `workflow_secret_environment.test.js` | #694: credential scoping across `ci-cd.yml` and `dependency-update.yml`, parsed with `yaml`. A job referencing `secrets.APP_PRIVATE_KEY` or requesting `id-token: write` (job or workflow level) declares environment `release`; one referencing `secrets.DOCKERHUB_TOKEN` declares `docker` (string or `{name}` form, never an expression); secrets are found in both `secrets.X` and `secrets['X']` form, and a whole-context read such as `toJSON(secrets)` is refused; any other secret must be on the repository-wide allowlist (`GITHUB_TOKEN`, `DOCKERHUB_USER`); a gated job never puts an expression that reads a dispatch input (any form, wrapped or not) into a `run:` or github-script `script:` (an `if:` may read inputs). Asserts the exact six gated jobs and the exact refusal messages, then RUNS the committed `docker_tag_suffix` block under bash: empty adds no tag, a valid or 64-character suffix adds one tag per registry, and injection, whitespace, newline and 65-character values exit 1 with the exact error. #863: `checkTrustSplit` on `dependency-update.yml`: a job that calls a package manager holds no write scope (inherited ones included), reads no credential and keeps no checkout credential on disk; the job that mints the App token runs no npm, npx, node, `setup-node` or cache; values from another job or step reach the shell through `env:`; the bundle is downloaded outside the checkout; the verifier runs before any push. An npm call hidden inside a script or an action is not seen. #893: `checkPublishInstall` on `ci-cd.yml`: a job requesting `id-token: write` runs only the listed npm commands (the install with `--ignore-scripts`) and restores no package cache, and the `test` job holds `contents: read` only. #869: `checkAppTokenClientId`: every `actions/create-github-app-token` step in both workflows sets `with.client-id` to exactly `${{ vars.APP_CLIENT_ID }}` and has no `app-id`; refusals name the workflow, job and step; a commented-out `# app-id:` line is ignored and an adjacent step's `client-id` does not count (fixture strings) | 17 + 68 negative |
| `workflow_action_pinning.test.js` | #915: every third-party `uses:` (step level and job level) in every `.github/workflows/*.yml` and `*.yaml` is `owner/repo@<40 lowercase hex> # v<tag>`; the comment is read with `yaml.parseDocument` (`yaml.parse` drops comments) and must match `^ ?v\d+(\.\d+){0,2}$`. Exempt: owner exactly `actions` or `github`, `./` and `docker://` (so `actions-rs/...` is not exempt). Exports `findUnpinned(yamlText, file)`; refusals name the file, job and step (`step #<n>` for an unnamed step). Asserts at least 14 references were checked so a walk that finds nothing fails, and that the `aquasecurity/trivy-action` step keeps a `version:` input. Every negative (tag, branch, short SHA, no comment, uppercase SHA, `# latest`, job-level tag, unnamed step, `actions-rs`) is an in-memory mutation | 3 + 9 negative + 3 trivy |
| `workflow_permissions.test.js` | #864: pins which `ci-cd.yml` jobs hold a `GITHUB_TOKEN` write scope: workflow level is `contents: read` only and the (job, scope) write pairs equal an allowlist exactly; seven in-memory negatives. A regression guard, not an enforcement boundary |
| `verify_release_handoff.test.js` | #863: runs `scripts/verify-release-handoff.sh` against bundles built in throwaway repositories. A patch and a minor update are accepted; each tampered bundle (extra path, edit undone later, new file, symlink, mode change, merge commit, tag named `origin/main`, foreign commit message, `package.json` script, wrong API range, text added to the README or a doc, another digit in a README link, hidden text after a NUL in a message, a lockfile host, hash, key, `name`, `version`, `inBundle`, `hasShrinkwrap` or dependency range that npm would install from elsewhere, a lockfile field nobody listed, a changed root entry, an install script or lockfile host that the second commit undoes, version jump, `VERSION` mismatch, moved `main`) exits 1 with its exact message and leaves no ref behind | 3 + 78 negative |
| `report_train_failure.test.js` | #325: the release-train failure notifier. Exercises the four pure decision functions of `scripts/report-train-failure.mjs` without network: outcome classification (the `TRAIN_OUTCOME` enum corroborated against the jobs API, unset and unrecognised failing toward notifying, an unattributed job cancel treated as a failure), full-semver validation gating the issue body sink rather than the notification, body construction from named fields only, and the total tracker state machine (open / update counter / converge duplicates / close / never reopen). Plus source-level invariants for the I/O layer: on-demand label creation, label-scoped close, no log endpoint is ever fetched, and the asymmetric error policy. Includes regression cases for four defects found in code review: a cancelled sibling job being attributed to the train, the reporter corroborating against its own job, a human triage note in the issue body being parsed as machine state, and `$` expansion corrupting the counter block. A second review pass added regressions for a sibling job with a failed step inverting a green train, a stale train-job name yielding no corroboration rather than wrong corroboration, and an unreadable version erasing a known-good one. #863 adds the two-job train: an update built but not released is `release_job_<result>`, a quiet night with the release job skipped stays silent | 61 |
| `bot_target_branch.test.js` | #265: every dependabot update block carries target-branch develop and the inert renovate config's baseBranches includes develop with the activation warning; a bot PR against fast-forward-only main is structurally unmergeable | 2 + 2 negative |

**Coverage:**
- ✅ All 100 tools: stub invocation + response-shape assertion
- ✅ Schema parse rejection for empty/invalid inputs (11+ tools, 60+ cases)
- ✅ Runtime guard rejection: `amount ≤ 0`, `fromId === toId` in `budgets_transfer`
- ✅ Schema correctness: parse errors with provided examples surface as test failures

**Error Scenarios Tested:**
- ❌ Missing required fields (`conditions`, `operations`, `amount`, `month`, `categoryId`)
- ❌ Wrong types (string where number expected)
- ❌ Invalid format (month `2025-13`, `25-01`)
- ❌ Empty required strings
- ❌ Zero / negative amounts (runtime guard)
- ❌ Same source and target category (runtime guard)

---

### Level 3: Protocol E2E Tests ⚡ (Fast: ~10s)

**Purpose:** Verify MCP protocol compliance  
**Location:** `tests/e2e/mcp-client.playwright.spec.ts`  
**Command:** `npm run test:e2e`

**Coverage:**
- ✅ MCP initialization handshake
- ✅ tools/list request
- ✅ tools/call request
- ✅ Session management headers
- ✅ JSON-RPC 2.0 format

**Test Scenarios:**

| Test | Success Case | Error Case |
|------|-------------|------------|
| Initialize | ✅ Valid protocol version | ❌ Unsupported version |
| List Tools | ✅ Returns 100 tools | ❌ Timeout |
| Call Tool | ✅ Executes tool | ❌ Unknown tool (-32602) |
| Session Persistence | ✅ Same session across calls | ❌ Session expired |
| Health Check | ✅ Status: ok | ❌ Status: not-initialized |

**Success Criteria:**
- All MCP protocol methods work
- JSON-RPC 2.0 compliance verified
- Session headers managed correctly

**Error Scenarios Tested:**
- ❌ Invalid JSON-RPC format
- ❌ Missing protocol version
- ❌ Invalid tool names
- ❌ Missing required parameters
- ❌ Server not initialized

---

### Level 5: Full Docker E2E Tests 🐳 (Thorough: ~60-120s)

**Purpose:** Test complete production deployment  
**Location:** `tests/e2e/docker.e2e.spec.ts` (smoke), `tests/e2e/docker-all-tools.e2e.spec.ts` (comprehensive)  
**Command:** `npm run test:e2e:docker` OR `npx playwright test tests/e2e/docker-all-tools.e2e.spec.ts`

**Coverage:**
- ✅ Docker build correctness
- ✅ Container networking
- ✅ Real Actual Budget integration
- ✅ **ALL 100 tools execution (100% coverage)**
- ✅ Session management (including `actual_session_close`)
- ✅ Error handling (15+ error scenarios)
- ✅ Regression tests (strict validation, large batches, edge cases)

**Quick Smoke Tests (docker.e2e.spec.ts - 11 tests, ~20s):**

| # | Test Name | Success Scenario | Error Scenarios |
|---|-----------|-----------------|-----------------|
| 1 | Initialize MCP session | ✅ Session created | ❌ Auth failure, timeout |
| 2 | Verify services healthy | ✅ Status: ok | ❌ Not initialized, Actual unreachable |
| 3 | List all tools | ✅ 100 tools returned | ❌ Timeout, server error |
| 4 | Execute actual_server_info | ✅ Server version returned | ❌ Connection refused |
| 5 | List accounts | ✅ Account array returned | ❌ Database error |
| 6 | Create test account | ✅ Account ID returned | ❌ Duplicate name, validation error |
| 7 | Verify session persistence | ✅ 3 consecutive calls work | ❌ Session timeout |
| 8 | *(removed: SSE transport removed)* | N/A | N/A |
| 9 | Docker build verification | ✅ All files present | ❌ Missing dependencies |
| 10 | Handle invalid tool name | ✅ Error -32602: Unknown tool | ❌ Unexpected behavior |
| 11 | Handle invalid arguments | ✅ Validation error returned | ❌ Server crash |

**Comprehensive All-Tools Tests (docker-all-tools.e2e.spec.ts - 80+ tests, ~120s):**

The authoritative per-domain breakdown lives in `tests/e2e/docker-all-tools.e2e.spec.ts` (describe block `Docker E2E - ALL 100 TOOLS`): it exercises all 100 tools plus error scenarios. The per-category counts are not duplicated here, because a hand-maintained copy drifts.

**Success Criteria:**
- All 100 tools execute successfully
- Error scenarios handled gracefully
- Docker containers healthy
- No data corruption
- Complete cleanup after tests

**Error Scenarios Tested:**
- ❌ Invalid tool name (Unknown tool, -32602)
- ❌ Missing required arguments (name, group_id, date)
- ❌ Invalid argument types (date format, amount format)
- ❌ Invalid field names (strict validation)
- ❌ Invalid queries (non-existent tables, invalid fields)
- ❌ Invalid join paths (account.id - account is field not join)
- ❌ Multiple invalid fields in query
- ❌ Invalid fields in WHERE clause
- ❌ Server not initialized (Health check fails)
- ❌ Session timeout (Network error)

**Query Validation Tests (11 scenarios):**
- ✅ Valid: SELECT * FROM transactions
- ✅ Valid: Specific fields (id, date, amount, account)
- ✅ Valid: Join paths (payee.name, category.name)
- ✅ Valid: WHERE and ORDER BY clauses
- ❌ Invalid: payee_name field (should suggest payee)
- ❌ Invalid: category_name field (should suggest category.name)
- ❌ Invalid: table name (transaction vs transactions)
- ❌ Invalid: field in WHERE clause
- ❌ Invalid: multiple invalid fields
- ❌ Invalid: join path account.id (account is not a join)

**Regression Scenarios Verified:**
- ✅ Strict validation on accounts_update (reject invalid fields)
- ✅ Strict validation on payees_update (reject invalid fields)
- ✅ Large batch operations (35+ operations)
- ✅ Rules without 'op' field (defaults to 'set')
- ✅ Payee updates with category field
- ✅ Session persistence across multiple calls

---

### Level 6: Manual Integration Tests 🧪 (Comprehensive: ~60s)

**Purpose:** Test all 100 tools with real Actual Budget data  
**Location:** `tests/manual/index.js` (entry point), `tests/manual/tests/` (16 domain modules)  
**Command:** `npm run test:integration:full`

> **`tags.js` is self-contained (#451).** The four tags tools touch no account, category or
> transaction, so the module creates and deletes its own fixture and leaves no residue. Its name
> is timestamped because `actual_tags_create` is an UPSERT on the tag WORD: a fixed name would
> silently reuse a previous run's row and the create assertion would pass having created nothing.
> The delete is verified by ABSENCE from `actual_tags_list`, since it is a soft delete.

> **`roundtrip.js` runs LAST and only at the `full` level (#332/#334).** `actual_budgets_import` creates a budget on the Actual server and closes the open budget for every session while it runs. It does not move the session: the next call reloads the session's own configured budget (#687). Running it last keeps that reload out of the other modules. Its destructive half additionally requires `MCP_TEST_BUDGET_SYNC_ID` to be set, because the budget it creates is residue this suite has no tool to delete. Without that marker only the read-only export half runs.

**Test Levels:**

#### SMOKE Level (3 tools)
- ✅ Initialize session
- ✅ List tools (70 expected, via EXPECTED_TOOL_COUNT)
- ✅ List accounts

**Error Scenarios:**
- ❌ MCP server not reachable
- ❌ Actual Budget not connected

#### NORMAL Level (7 tools)
- ✅ All SMOKE tests
- ✅ Create account
- ✅ Get account balance
- ✅ Update account
- ✅ Close account
- ✅ Reopen account
- ✅ Delete account (cleanup)

**Error Scenarios:**
- ❌ Invalid account ID (UUID validation)
- ❌ Update with no fields (validation error)
- ❌ Delete non-existent account
- ❌ Reopen already-open account

#### FULL Level (100 tools, 100% coverage)

**Account Tools (7):**
- ✅ All NORMAL account tests
- ❌ Create duplicate account name
- ❌ Update closed account

**Category Groups (4):**
- ✅ Get all groups
- ✅ Create group
- ✅ Update group
- ✅ Delete group
- ❌ Delete group with categories
- ❌ Create duplicate group

**Categories (4):**
- ✅ Get all categories
- ✅ Create category
- ✅ Update category
- ✅ Delete category
- ❌ Create without group_id
- ❌ Delete category with transactions

**Payees (5):**
- ✅ Get all payees
- ✅ Create payee
- ✅ Update payee (with category field)
- ✅ Merge payees
- ✅ Delete payee
- ❌ Merge non-existent payees
- ❌ Update with invalid category ID

**Payee Rules (1):**
- ✅ Get payee rules

**Transactions (6):**
- ✅ Create transaction
- ✅ Get transaction by ID
- ✅ Update transaction
- ✅ Filter transactions
- ✅ Import transactions
- ✅ Delete transaction
- ❌ Create with invalid account
- ❌ Create with invalid amount (not in cents)
- ❌ Create with invalid date format
- ❌ Update non-existent transaction

**Budgets (9):**
- ✅ Get all budgets
- ✅ Get month budget
- ✅ Get multiple months
- ✅ Set budget amount
- ✅ Set carryover
- ✅ Hold for next month
- ✅ Reset hold
- ✅ Transfer between categories
- ✅ Batch updates (35 operations)
- ❌ Set invalid month format
- ❌ Transfer more than available
- ❌ Batch with mixed valid/invalid ops (partial success)

**Rules (4):**
- ✅ Get all rules
- ✅ Create rule (with/without 'op' field)
- ✅ Update rule
- ✅ Delete rule
- ❌ Create rule with invalid field
- ❌ Create rule with invalid condition operator

**Advanced (2):**
- ✅ Bank sync (graceful failure if unavailable)
- ✅ Run ActualQL query
- ❌ Invalid SQL query syntax
- ❌ Query non-existent table

**Session Management (2):**
- ✅ List active sessions
- ✅ Close specific session
- ❌ Close invalid session ID

**Success Criteria:**
- All 100 tools execute successfully
- Error scenarios handled gracefully
- Test data cleaned up properly
- No data corruption

---

### Error Testing Matrix

**By Error Type:**

| Error Type | Tools Affected | Test Coverage | Status |
|------------|---------------|---------------|--------|
| **Validation Errors** | All tools | ✅ Unit tests | Complete |
| Invalid UUID format | accounts_*, categories_*, payees_* | ✅ Unit + Integration | Complete |
| Missing required fields | accounts_create, transactions_create | ✅ Unit + Integration | Complete |
| Invalid date format | transactions_create, budgets_* | ✅ Unit + Integration | Complete |
| Invalid amount (not cents) | transactions_create, budgets_* | ✅ Integration | Complete |
| Unrecognized fields | accounts_update, payees_update | ✅ Regression tests | Complete |
| **Connection Errors** | All tools | ✅ E2E tests | Complete |
| Server unavailable | All tools | ✅ Docker E2E | Complete |
| Network timeout | All tools | ✅ Retry tests | Complete |
| Session expired | All tools | ✅ Integration | Complete |
| **Business Logic Errors** | Specific tools | ✅ Integration | Complete |
| Duplicate account name | accounts_create | ⏳ TODO | Planned |
| Insufficient funds | budgets_transfer | ⏳ TODO | Planned |
| Delete with dependencies | categories_delete, payees_delete | ⏳ TODO | Planned |
| Invalid rule conditions | rules_create | ✅ Regression | Complete |
| **Database Errors** | All tools | ⏳ TODO | Planned |
| Constraint violations | Various | ⏳ TODO | Planned |
| Deadlock handling | Concurrent ops | ⏳ TODO | Planned |
| Data corruption | All tools | ⏳ TODO | Planned |

---

### Test Execution Strategy

**Pre-Commit (Required):**
```bash
npm run build                    # TypeScript compilation
npm run test:adapter             # Smoke tests (30s)
npm run test:unit-js             # Unit tests (5s)
npm audit --audit-level=moderate # Security check
```

**Pre-Merge (CI/CD):**
```bash
npm run test:all                 # All automated tests (90s)
# Includes: adapter + unit + Docker E2E
```

**Pre-Release (Manual):**
```bash
# Full manual integration test with all 100 tools
npm run test:integration:full

# Cleanup only (remove leftover MCP-* test data)
npm run test:integration:cleanup
```

---

### Test Coverage Goals

| Test Level | Current Coverage | Target Coverage | Priority |
|------------|-----------------|-----------------|----------|
| **Level 1:** Adapter Smoke | 100% (adapter infra) | 100% | ✅ Maintain |
| **Level 2:** Unit Tests | 100/100 tools (stub), 23 schema assertions | Maintain + grow | ✅ Good |
| **Level 3:** Live Integration | 100/100 tools called | 100/100 | ✅ Maintain |
| **Level 4:** Protocol E2E | 100% (MCP compliance) | 100% | ✅ Maintain |
| **Level 5:** Docker E2E | **68/70 tools** (100% named; 2 excluded for single-budget CI) | 100% | ✅ Maintain |
| **Level 6:** Manual Full | 100% (100/100 tools) | 100% | ✅ Maintain |
| **Error Scenarios** | ~70% | 90% | 🟡 Medium |

---

### Next Testing Improvements

**High Priority:**
1. ✅ **Completed:** Docker E2E tests with 68/70 tools named (2 excluded: `budgets_list_available`, `budgets_switch` due to single-budget CI constraint)
2. ✅ **Completed:** Unit test suite (~52 files), 100-tool smoke, 23 negative-path assertions
3. ✅ **Completed:** All 6 delete tools promoted to named E2E tests with list-absence assertions; `afterAll` is now fallback-only
4. ✅ **Completed:** Shared `tests/shared/mcp-protocol.js` utility (MCP envelope parsing, reused across E2E and integration tests)
5. ⏳ **TODO:** Add business logic error tests (duplicate accounts, insufficient funds)
6. ⏳ **TODO:** Add concurrency tests (parallel tool execution)

**Medium Priority:**
5. ⏳ **TODO:** Add chaos testing (server failures, network issues)
6. ⏳ **TODO:** Add performance benchmarks (tool execution time)
7. ⏳ **TODO:** Add load testing (concurrent sessions)

**Low Priority:**
8. ⏳ **TODO:** Add mutation testing (verify test quality)
9. ⏳ **TODO:** Add contract testing (API compatibility)
10. ⏳ **TODO:** Add visual regression testing (Docker dashboard)

---

## 🔗 Related Documentation

- [Architecture](../explanation/architecture.md) - System design and components
- [Security & Privacy](../explanation/security-and-privacy.md) - Security testing policies
- Planned and future work: tracked as [GitHub issues](https://github.com/agigante80/actual-mcp-server/issues)

---

## ✨ Summary

**Testing is mandatory, not optional.**

Before every commit:
```bash
npm run build && npm run test:adapter && npm audit --audit-level=moderate
```

If tests fail:
1. ❌ Do not commit
2. ✅ Fix the issue
3. ✅ Re-run tests
4. ✅ Commit only when all tests pass

**Remember**: Tests are your safety net. Maintaining them ensures long-term project health and enables confident development.
