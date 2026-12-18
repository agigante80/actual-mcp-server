# Documentation

Every page under `docs/` is listed here, grouped by what you came to do. `npm run docs:check` fails when a page is missing from this index; working notes under `docs/plans/` and generated audit output under `docs/audit/` are not listed.

## Guides: get something done

- [guides/clients/README.md](guides/clients/README.md): start here to connect a client: pick a transport, keep secrets out of config files, verify.
  - [guides/clients/claude-desktop.md](guides/clients/claude-desktop.md): Claude Desktop, over stdio or HTTP.
  - [guides/clients/claude-code.md](guides/clients/claude-code.md): Claude Code.
  - [guides/clients/cursor.md](guides/clients/cursor.md): Cursor.
  - [guides/clients/vscode-copilot.md](guides/clients/vscode-copilot.md): VS Code with GitHub Copilot.
  - [guides/clients/gemini-cli.md](guides/clients/gemini-cli.md): Gemini CLI.
  - [guides/clients/codex.md](guides/clients/codex.md): OpenAI Codex CLI.
  - [guides/clients/librechat.md](guides/clients/librechat.md): LibreChat.
  - [guides/clients/lobechat.md](guides/clients/lobechat.md): LobeChat.
- [guides/deployment.md](guides/deployment.md): Docker, Compose profiles, production configuration.
- [guides/authentication.md](guides/authentication.md): choose an HTTP auth mode and see which budgets each one reaches.
- [guides/multiple-budgets.md](guides/multiple-budgets.md): configure several budgets and switch between them.
- [guides/upgrading.md](guides/upgrading.md): upgrade steps, requirements, and changes that can stop a server from starting.
- [guides/migrating-to-compact-tools.md](guides/migrating-to-compact-tools.md): moving from the `actual_*` tools to the 15 compact tools: the generated name table, the `MCP_TOOL_SURFACE=legacy` escape hatch and re-selecting saved tool choices.
- [guides/troubleshooting.md](guides/troubleshooting.md): common symptoms with their cause and fix.

## Reference: look something up

- [reference/configuration.md](reference/configuration.md): every environment variable, with type, default and source.
- [reference/tools.md](reference/tools.md): every tool, grouped by domain, with its description and caveats.
- [reference/prompts.md](reference/prompts.md): every MCP prompt, with its arguments, required tools and when it is offered.

## Explanation: understand how it works

- [explanation/architecture.md](explanation/architecture.md): components, transports and data flow.
- [architecture/README.md](architecture/README.md): architecture decision records (ADRs) and their index.
- [architecture/0001-pr-per-code-ticket-trial-for-coderabbit-review.md](architecture/0001-pr-per-code-ticket-trial-for-coderabbit-review.md): ADR 0001, the five-ticket pull request trial for CodeRabbit review.
- [architecture/0002-keep-the-pr-flow-for-code-tickets-maintainer-docs-stay-direct.md](architecture/0002-keep-the-pr-flow-for-code-tickets-maintainer-docs-stay-direct.md): ADR 0002, the pull request flow kept for code tickets, maintainer docs direct (supersedes ADR 0001).
- [architecture/0003-experimental-upstream-surfaces-are-published-only-when-named-in-mcp-experimental.md](architecture/0003-experimental-upstream-surfaces-are-published-only-when-named-in-mcp-experimental.md): ADR 0003, experimental upstream surfaces are published only when named in `MCP_EXPERIMENTAL` (superseded by 0004, which restates it).
- [architecture/0004-internal-send-seam-and-feature-disabled-refusal-move-to-ticket-2.md](architecture/0004-internal-send-seam-and-feature-disabled-refusal-move-to-ticket-2.md): ADR 0004, the internal-send seam and `FeatureDisabledRefusal` move to ticket 2 of the budget automations work.
- [architecture/0005-categorized-on-budget-leg-of-an-off-budget-transfer-is-a-regular-transaction-in-grouped.md](architecture/0005-categorized-on-budget-leg-of-an-off-budget-transfer-is-a-regular-transaction-in-grouped.md): ADR 0005, the categorized on-budget leg of a transfer to or from an off-budget account counts as a regular transaction in the grouped report (#884).
- [architecture/0006-updater-split-by-trust.md](architecture/0006-updater-split-by-trust.md): ADR 0006, the automatic updater runs third-party code and holds its App token in two different jobs
- [architecture/0007-npm-publish-job-installs-without-scripts-or-cache.md](architecture/0007-npm-publish-job-installs-without-scripts-or-cache.md): ADR 0007, the npm publish job installs without install scripts and restores no package cache (#893).
- [architecture/0008-listings-omit-raw-synced-data-run-query-returns-it-by-name.md](architecture/0008-listings-omit-raw-synced-data-run-query-returns-it-by-name.md): ADR 0008, transaction listings leave out `raw_synced_data`, and `run_query` returns it by name (#888).
- [architecture/0009-ci-cd-keeps-github-token-for-ghcr-with-least-privilege-scopes.md](architecture/0009-ci-cd-keeps-github-token-for-ghcr-with-least-privilege-scopes.md): ADR 0009, `ci-cd.yml` keeps `GITHUB_TOKEN` for GHCR with least-privilege scopes (#864).
- [architecture/0010-queued-write-replies-wait-for-the-server-sync-and-warn-when-it-fails.md](architecture/0010-queued-write-replies-wait-for-the-server-sync-and-warn-when-it-fails.md): ADR 0010, queued write replies wait for the server sync and carry a warning when it fails (#908).
- [architecture/0011-queued-write-is-refused-when-its-resolved-budget-changed-before-dispatch.md](architecture/0011-queued-write-is-refused-when-its-resolved-budget-changed-before-dispatch.md): ADR 0011, a queued write is refused when the session's resolved budget changed between enqueue and dispatch (#909).
- [explanation/security-and-privacy.md](explanation/security-and-privacy.md): auth model, threat model and hardening.
- [explanation/compact-tool-surface.md](explanation/compact-tool-surface.md): the 15-tool compact surface: decision record, naming rules and the mapping of every legacy tool.

## Development: change the project

- [development/new-tool-checklist.md](development/new-tool-checklist.md): add a new MCP tool end to end.
- [development/testing-and-reliability.md](development/testing-and-reliability.md): test layers, the test-file inventory and the release gate.
- [development/ticket-standards.md](development/ticket-standards.md): what a ready work ticket contains.
- [development/unraid-ca-publishing.md](development/unraid-ca-publishing.md): publishing the Unraid Community Applications template.

## Planning

- [roadmap.md](roadmap.md): the project's phases.
