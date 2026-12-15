# 0006. The automatic updater runs third-party code and holds its App token in two different jobs

- Status: accepted
- Date: 2026-12-15

## Context

`.github/workflows/dependency-update.yml` checks nightly for a new `@actual-app/api`, installs it, tests it and publishes a release without a person. Until #863 one job did all of it. That job minted the updater App token, then ran `npm install`, the build and the tests with the token in reach. Lifecycle scripts and imported package code could read it. The App bypasses the rulesets that restrict pushes to `main`, pushes to `develop` and the creation of `v*` tags, so a compromised package could have published a release.

Moving steps around inside one job does not help: code that ran earlier can leave a background process, edit `$GITHUB_PATH` or `$GITHUB_ENV`, or change an action that runs later. Only another job on a fresh runner is a boundary.

## Options considered

### A. Two jobs, the result handed over as a git bundle that a trusted script verifies (chosen)

- Pros: nothing but data crosses to the runner that holds the token; the build job needs no write scope; no repository setting changes; updates stay automatic.
- Cons: more moving parts (artifact, job outputs, a verifier to maintain); the release job cannot run from a pull request, so the first real update after the merge is its first live proof.

### B. Two jobs, the build job pushes a branch that the release job merges

- Pros: no artifact; the change is visible as a branch.
- Cons: the job that runs third-party code holds `contents: write`.

### C. The release job redoes the edit and compares tree hashes

- Pros: nothing is taken from the build job.
- Cons: npm runs next to the token again, and an unrelated package published between the two resolutions refuses a good update.

### D. One job that mints the token late

- Pros: smallest change.
- Cons: not a boundary, for the reasons in Context.

### E. `npm install --ignore-scripts`

- Pros: one flag.
- Cons: `better-sqlite3` needs its install script, and package code still runs when the tests import it.

## Decision

In `dependency-update.yml`, third-party code runs only in a job with no credential and no write scope (`update-and-test`). Its result crosses to the job that holds the App token (`release-update`) only as a git bundle, which `scripts/verify-release-handoff.sh` from the trusted `main` checkout verifies before any of it reaches a ref. The job that holds the token runs no npm or node code and restores no cache.

## Consequences

- `tests/unit/workflow_secret_environment.test.js` fails when the two kinds of work meet in one job again.
- The update commit may only modify `package.json`, `package-lock.json`, `README.md`, `VERSION` and top-level `docs/*.md`, and in the Markdown files only the version and tool count markers and the API range. If `scripts/version-bump.js` starts to write another tracked file or marker, the verifier must change with it, or the next update is refused.
- The verifier lists what an update may contain, not what is forbidden: a lockfile entry with a field it does not know is refused. A new npm field can therefore stop an update until the list is extended. That is the intended direction of failure, and it includes an honest update whose lockfile holds `inBundle` entries: those have no hash, so that update ships by a manual release.
- A compromised build job can still report green tests, can point a lockfile entry at any tarball on the npm registry, and can claim there is nothing to update. The release job cannot detect any of these. The full list of residuals is in `docs/explanation/security-and-privacy.md`.
- The failure reporter (#325) reads the results of two jobs. Only the release job can report success.

## Sources

- https://docs.github.com/en/actions/reference/security/secure-use
- https://cheatsheetseries.owasp.org/cheatsheets/GitHub_Actions_Security_Cheat_Sheet.html
- https://docs.pypi.org/trusted-publishers/security-model/
- https://scientific-python.org/specs/spec-0008/
- https://github.com/actions/create-github-app-token
- https://git-scm.com/docs/git-bundle
- `.github/workflows/dependency-update.yml`, `scripts/verify-release-handoff.sh`
- https://github.com/agigante80/actual-mcp-server/issues/863

All checked 2026-12-15.

## Revisit when

- GitHub offers a step-level boundary for secrets inside one job.
- The updater has to change files outside the verifier's list, for example when `.github/copilot-instructions.md`, which `scripts/version-bump.js` also writes, becomes tracked.
