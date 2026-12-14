# 0005. In the grouped transaction report, the categorized on-budget leg of a transfer to an off-budget account is a regular transaction, following Actual

- Status: accepted
- Date: 2026-12-15

## Context

The `summarize_transactions` grouped report (`actual_transactions_aggregate`, `aggregateTransactions` in `src/lib/financial-analysis.ts`) classifies each row with `classifyExternal`. Issue #398 added that function, which returns `transfer` for any row with a `transfer_id` before any category check ("a transfer is never spending regardless of how it is categorized"; `src/lib/financial-analysis.ts:188-197`).

Actual requires a category on the on-budget side of a transfer from an on-budget account to an off-budget account, and documents that side as "the same as a regular transaction". Upstream budget "spent" (the sum-amount cells in `loot-core/src/server/budget/base.ts`) sums categorized rows on on-budget accounts with no transfer filter. Actual's Spending report excludes only income categories and off-budget accounts. Custom reports show the row under its category.

The `by_category` and `by_payee` groupings of the same tool already count such a row, so the grouped report disagreed with both Actual and the rest of the tool. Mortgage payments into off-budget loan accounts and investment contributions vanished from grouped spending.

## Options considered

### A. Keep the #398 rule

- Pros: no change; matches an accounting view (an investment contribution is not consumption).
- Cons: disagrees with Actual's budget page, Spending report and custom reports, and with `by_category`; mortgage payments vanish.

### B. Classify the categorized on-budget leg of an on-budget to off-budget transfer as a regular transaction (chosen)

- Pros: matches Actual and YNAB; respects the user's category; grouped agrees with `by_category`.
- Cons: totals rise for such budgets (needs an upgrading note); investment contributions count as spending (callers narrow by `categoryIds`); narrows the #398 rule.

### C. B plus a separate field for these rows

- Pros: transparent breakdown.
- Cons: an extra field against tool-list size budgets; grouping by category already gives the breakdown.

### D. Keep the rule and add only a separate field

- Pros: totals unchanged.
- Cons: the default still disagrees with Actual.

## Decision

In the `summarize_transactions` grouped report (`actual_transactions_aggregate`, `aggregateTransactions` in `src/lib/financial-analysis.ts`), a categorized transfer leg on an on-budget account whose counterpart account is off-budget is classified as a regular transaction (expense, credit or income by category and sign), following Actual. Every other transfer stays a transfer. `account_flow` keeps its transfer accounting.

## Consequences

- Grouped totals agree with Actual's budget page, Spending report and custom reports, and with the tool's own `by_category` and `by_payee` groupings.
- Totals rise for budgets with categorized transfers into off-budget accounts; the change needs an upgrading note.
- Investment contributions count as spending; a caller who wants them out narrows by `categoryIds`.
- The #398 rule ("a transfer is never spending") is narrowed: it still holds for every transfer except the categorized on-budget leg of an on-budget to off-budget transfer.
- `account_flow` is unchanged.
- Implementation is ticket #884. Off-budget rows in `by_category` and `by_payee` are a separate ticket, #882.

## Sources

- https://actualbudget.org/docs/transactions/transfers/
- https://actualbudget.org/docs/reports/custom-reports
- https://actualbudget.org/docs/reports/
- https://raw.githubusercontent.com/actualbudget/actual/master/packages/desktop-client/src/components/reports/spreadsheets/spending-spreadsheet.ts
- https://raw.githubusercontent.com/actualbudget/actual/master/packages/desktop-client/src/components/reports/spreadsheets/filterHiddenItems.ts
- `@actual-app/api` 26.12.0 source map: `loot-core/src/server/budget/base.ts`
- https://support.ynab.com/en_us/transfer-transactions-a-guide-HJOsZz4Jj.md
- https://support.ynab.com/en_us/spending-trends-H1inlhzAc.md
- `src/lib/financial-analysis.ts:188-197`
- https://github.com/agigante80/actual-mcp-server/issues/398
- https://github.com/agigante80/actual-mcp-server/issues/884
- https://github.com/agigante80/actual-mcp-server/issues/882

All checked 2026-12-15.

## Revisit when

- Actual changes how its budget or reports treat categorized off-budget transfers (for example a dedicated transfer category, actualbudget/actual#4438).
