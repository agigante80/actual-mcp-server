# 0010. Queued write replies wait for the batch sync, and a failed sync becomes a fixed warning on a successful result

- Status: accepted
- Date: 2026-12-18

## Context

A write that goes through `queueWriteOperation` in `src/lib/actual-adapter.ts` is run by `processWriteQueue`, which handles a batch one entry after another inside one api lock and then runs one `api.sync()` for the whole batch. At 6c73dce2 each entry's `resolve(result)` fires as soon as its own operation ends, before that sync. The sync failure is logged (`[WRITE QUEUE] Sync failed:`) and swallowed on purpose. So the tool reply reaches the client before the change has left the process, and when the sync fails the client was told "done" and is never told otherwise. On the pool branch the connection is then released, so whether the locally applied change is ever uploaded depends on the next load of that budget. The single-write path `withActualApiWrite` already waits for its own sync and throws when it fails, so the two write paths disagreed.

## Options considered

### A. Keep replying before the sync (status quo)

- Pros: fastest reply.
- Cons: a failed upload is invisible to the caller.

### B. Hold replies until the sync and fail every write of the batch when it fails

- Pros: "success" would mean the server has the change.
- Cons: the write was applied locally, so a caller that retries applies it twice, and a retried create duplicates. Rejected.

### C. Hold replies until the sync, and report a failed sync as a warning on a successful result (chosen)

- Pros: honest about what is known, and it does not invite a duplicate.
- Cons: tool results gain a warning that clients have to show.

## Decision

Option C. The maintainer accepted the recommendation on 2026-12-18 ("Follow suggestions").

- `processWriteQueue` holds each successful entry's result and answers it after the trailing sync has settled, on both the pool and the legacy branch, and before any teardown (the pool release calls an unbounded `api.shutdown()`). Rejections (operation errors, session-ended refusals, fail-fast) stay immediate.
- When the trailing sync threw, or the sync of the outgoing budget at a mid-batch budget switch failed, the held entries are unconfirmed. Each one pushes a fixed text onto `writeWarnings` in its own request store: `The change was applied, but the Actual server did not confirm it (sync failed). Read it back before repeating this write; repeating it may apply it twice.` No upstream error text is included (it can carry the server URL, #438).
- A held entry is never rejected by the whole-batch error paths (the fatal catch and the lock-acquisition catch). Its operation ran, and a rejection would invite the duplicate retry that rejected option B.
- `executeToolCall` in `src/lib/tool-output.ts` gives every tool call its own `writeWarnings` array, so a JSON-RPC batch on one HTTP request cannot share one. After a successful result it appends each distinct warning once as an extra `{ type: 'text', text: 'Warning: ...' }` content item. `structuredContent` is unchanged, and an `isError` result gets no warning.

## Consequences

- Every queued write now waits one sync before its reply. A reply is either confirmed by the server or flagged.
- With `ACTUAL_OP_TIMEOUT_MS=0` a hung `api.sync()` now holds every reply of its batch, the no-error signature of #278.
- The warning can be a false alarm. A flagged change may still reach the server: a later load, a re-select back to the same budget, or the shutdown sync uploads it, and an entry the later trailing sync covers is flagged even though it is then confirmed. The text asks the caller to read back, not to redo.
- Upstream `api.sync` can resolve without uploading (syncing disabled or offline, a budget with no id, or joining a sync already running). This design cannot report those cases.
- A rejected sync leaves the change committed locally, so "did not confirm" is accurate.
- The channel is content only and lives in `AsyncLocalStorage`: scripts and startup callers have no array and keep only the log line.
- `withActualApiWrite` keeps throwing on a sync failure (it is the single-write path and already loud). Bank sync and imports keep their current paths. An `isError` result after an earlier unconfirmed write in the same call carries no warning: the caller already treats the call as failed.
- Clients that drop trailing content items never show the warning; `docs/guides/upgrading.md` says to show it.
- An operation that re-points the loaded budget inside the drain (a budget import closes the open file without a sync) marks every write held before it as unconfirmed, because the trailing sync covers only the file loaded at the end. The drain compares the loaded budget before and after each operation; a re-select by the session precondition happens before that read and keeps its own outgoing-sync check.
- Replies now wait for the whole drain. A client whose own deadline is shorter than the drain can time out on a write that was applied; that was weighed against the silent loss of option A and accepted.

## Sources

- `src/lib/actual-adapter.ts` (`processWriteQueue`, `ensureLoadedBudgetMatchesSession`, at 6c73dce2)
- `src/lib/tool-output.ts` (`executeToolCall`, at 6c73dce2)
- `src/lib/ActualConnectionPool.ts` (`shutdownConnectionLocked`, at 6c73dce2)
- https://github.com/agigante80/actual-mcp-server/issues/908
- https://github.com/agigante80/actual-mcp-server/issues/278
- https://github.com/agigante80/actual-mcp-server/issues/438

All checked 2026-12-18.

## Revisit when

- A client needs the warning outside the content list: then add a structured field to results that declare an output schema.
- Upstream `api.sync` starts reporting whether it uploaded: then the silent cases can be flagged too.
