# 0008. Transaction listings leave raw_synced_data out with no opt-in input, and run_query returns it when asked by name

- Status: accepted
- Date: 2026-12-16

## Context

`raw_synced_data` is the bank's raw JSON for an imported transaction. At 1f669484 every listing tool returns whole rows, so each imported row carries it: about 1.3k characters per row, and about 130k characters for a 100 row search, as measured by the author of PR #878. It fills the client's context, sends counterparty details and bank references to the model provider, and does not help answer a budget question.

It is needed now and then to troubleshoot bank sync. `run_query` refuses it by name, because the field list in `src/lib/actual-schema.ts` misses the column, although it exists upstream. `SELECT *` does not help: it returns only ids. So the listings are the only way to read it.

## Options considered

### A. Drop it from the four limited searches only (PR #878)

- Pros: smallest change.
- Cons: the same transaction reads differently in other listings.

### B. Drop it from every listing, with an opt-in input `include_raw_synced_data`

- Pros: one step to get it back, split parents included.
- Cons: a new input on eight tools and in the published tool text, for a field needed only when troubleshooting bank sync.

### C. Keep it

- Pros: no change.
- Cons: the size and the data exposure stay.

### D. Drop it from every listing, no new input, and let `run_query` return it by name (chosen)

- Pros: one contract for every listing; no new input; troubleshooting is a targeted query instead of a flag on a listing.
- Cons: two steps when both the listing and the raw record are wanted; the raw record of a split bank transaction is out of reach.

## Decision

No transaction listing returns `raw_synced_data`, at the top level or in `subtransactions`, and no listing has an input to bring it back. `run_query` accepts the field by name, for example `SELECT id, date, amount, imported_id, raw_synced_data FROM transactions WHERE ...`.

## Consequences

- A client that read the field from a listing must use `run_query` instead; `docs/guides/upgrading.md` must say so and show the query.
- Where the server publishes both a listing and the query tool (the default), the caller could already read the field, so accepting the name exposes nothing new. Where it publishes the query tool without a listing (`MCP_TOOLSETS=chat` or `query`), the caller could not read the field before and now can, by naming it. Accepted: the query tool already reads every transaction of the same budget, and no answer carries the field unless a query names it.
- Where the server publishes the listings without the query tool (`MCP_TOOLSETS=transactions`), the field can no longer be read. The operator has to publish the query tool too, which allows any read-only query.
- Accepted limit: for a bank transaction that was split, the parent holds the raw record, and `run_query` returns the children and never the parent. No tool returns that record any more.
- The adapter still returns whole rows to our own code; the listing tools drop the field. A new listing tool must do the same.
- Less bank data reaches the client and the model provider by default.

## Sources

- https://www.anthropic.com/engineering/writing-tools-for-agents
- `src/lib/actual-schema.ts` (at 1f669484)
- https://github.com/agigante80/actual-mcp-server/issues/888
- https://github.com/agigante80/actual-mcp-server/pull/878

All checked 2026-12-16.

## Revisit when

- People need the field without the query tool, or need the raw record of a split transaction: then reconsider option B, the opt-in input.
