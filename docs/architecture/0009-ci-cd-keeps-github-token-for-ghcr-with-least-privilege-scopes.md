# 0009. ci-cd.yml keeps GITHUB_TOKEN for GHCR publishing and narrows its write scopes by least privilege

- Status: accepted
- Date: 2026-12-18

## Context

`.github/workflows/ci-cd.yml` grants `contents`, `packages` and `security-events` write at workflow level, so every job inherits write scopes, including jobs that run third-party actions or tests and never use them. ADR 0007 (npm-publish job hardening) noted that the other jobs that inherit write scopes, and the GHCR credential, were not covered there and left them to issue #864.

## Options considered

### A. Least privilege only, keep GITHUB_TOKEN (chosen)

- Pros: no new secret to rotate or leak; the GitHub-recommended pattern (GITHUB_TOKEN with per-job permissions); a small change; tests can pin it.
- Cons: a workflow pushed on any branch by someone with repository write access (the maintainer, installed Apps such as the dependency updater) can still request `packages: write`; repository write access stays the boundary.

### B. A fine-grained PAT or GitHub App token scoped to packages for GHCR

- Pros: decouples package publishing from GITHUB_TOKEN.
- Cons: a long-lived secret to store and rotate; broader blast radius if leaked; does not remove the branch-push residual, because any workflow could still read the secret through an environment it can reach. Rejected.

### C. Keep the current workflow-level contents/packages/security-events write

- Pros: no change.
- Cons: every job, including those that run untrusted-ish third-party actions or tests, holds write scopes it never uses.

## Decision

`ci-cd.yml` keeps GITHUB_TOKEN for GHCR publishing and narrows its write scopes by least privilege:

- The workflow-level `permissions` block becomes `contents: read` only.
- `packages: write` moves to the two jobs that push images, `docker-build` and `docker-publish`, each also repeating `contents: read`.
- The existing job-level grants stay: `release`: `contents: write`; `security-scan`: `security-events: write`; `npm-publish` and `mcp-registry-publish`: `id-token: write`; `train-liveness`: `issues: write`.
- A unit test, `tests/unit/workflow_permissions.test.js`, pins that exact write allowlist for `ci-cd.yml` only.

This extends ADR 0007; it supersedes nothing.

## Consequences

- Residual, accepted: anyone with repository write access, including installed Apps such as the dependency updater, can push a workflow on any branch that requests `packages: write`. Repository write access remains the boundary.
- No new secret is introduced.
- A job that needs a new write scope must be added to the allowlist in `tests/unit/workflow_permissions.test.js`, which makes the change visible in review.
- The test covers `ci-cd.yml` only; other workflows are not pinned by this decision.
- `tests/unit/workflow_permissions.test.js` is a regression guard, not an enforcement boundary: a branch push can edit the workflow and the test together, so only review and repository write access stop that.
- Workflows other than `ci-cd.yml` are not pinned by the test and rely on the repository's default read permission for `GITHUB_TOKEN`.

## Sources

- https://docs.github.com/en/actions/writing-workflows/workflow-syntax-for-github-actions#permissions
- https://docs.github.com/en/actions/security-for-github-actions/security-guides/automatic-token-authentication#modifying-the-permissions-for-the-github_token
- https://docs.github.com/en/packages/managing-github-packages-using-github-actions-workflows/publishing-and-installing-a-package-with-github-actions
- `.github/workflows/ci-cd.yml`
- `docs/explanation/security-and-privacy.md`
- [ADR 0007](0007-npm-publish-job-installs-without-scripts-or-cache.md)
- https://github.com/agigante80/actual-mcp-server/issues/864

URLs checked 2026-12-18.

## Revisit when

- GitHub adds a way to bind `packages: write` to protected refs.
- A second workflow needs `packages: write`.
