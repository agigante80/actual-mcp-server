# 0007. The npm publish job installs dependencies without install scripts and restores no package cache

- Status: accepted
- Date: 2026-12-16

## Context

`npm-publish` in `.github/workflows/ci-cd.yml` holds `id-token: write` for npm Trusted Publishing. At 1f669484 it runs a plain `npm ci`, so the install script of any package in the lockfile could request the OIDC token and publish under our name. It also sets `cache: 'npm'`, and any run on `main` can write the cache the tag run restores. ADR 0006 made this matter more: an automatic update can point a lockfile entry at any tarball on the npm registry.

Measured on 2026-12-16 (Node 22.22.2, npm 10.9.7): two clean clones, one installed with `npm ci` and one with `npm ci --ignore-scripts`, give byte-identical `npm pack` tarballs. A build without install scripts on Node 24 with npm 11, the publish job's versions, gives the same tarball. The install scripts contribute nothing to what we publish.

## Options considered

### A. Build in a job without credentials, hand the tarball to a job that only publishes

- Pros: no dependency code at all runs beside the credential.
- Cons: an artifact handover to build and verify. Once B is in place, this is what would keep dependency code away from the credential; a tampered compiler could still alter the tarball it hands over.

### B. Keep one job, install with `--ignore-scripts`, restore no cache (chosen)

- Pros: two lines; the same package; closes install scripts and cache poisoning.
- Cons: code from `node_modules` still runs beside the credential during the build.

### C. npm staged publishing, confirmed by a person with 2FA

- Pros: the strongest control.
- Cons: a manual step for every release, which works against automatic updates.

### D. Leave it

- Pros: no change.
- Cons: the gap stays.

## Decision

Every npm install in a job of `ci-cd.yml` that requests `id-token: write` passes `--ignore-scripts`, and no step of such a job restores a package cache: no `cache:` input, no `actions/cache`, and `package-manager-cache: false` on `actions/setup-node`, which can otherwise turn the npm cache on by itself. Build and publish stay in one job. The unit test that pins this allows only a short list of npm commands in such a job, because `npm rebuild` or `npx` would bring the scripts back.

In the same change, the `test` job, which runs dependency code and needs no write access, declares `permissions: contents: read` and nothing else.

## Consequences

- Residual: the build still runs code from `node_modules` in the job that can publish: the TypeScript compiler, or any locked package that declares a command such as `tsc`, `node` or `sh` (npm puts `node_modules/.bin` first on PATH, and `tsc` starts with `#!/usr/bin/env node`; reproduced 2026-12-16). A tampered lockfile entry can therefore still publish under our name; only the install-script and restored-cache routes are closed. `docs/explanation/security-and-privacy.md` must name this.
- A dependency that needs its install script for the build would break the publish job. None does today.
- `npm-publish` runs on a tag only, so the first live proof is the next release.
- `tests/unit/workflow_secret_environment.test.js` is to fail when any of the three settings is undone.
- ADR 0006 rejected `--ignore-scripts` for the updater and still stands: that job runs the tests, which import package code and need the `better-sqlite3` install script. The publish job only compiles.
- The other jobs that inherit write scopes, and the GHCR credential, are not covered here (#864).

## Sources

- https://docs.npmjs.com/trusted-publishers
- https://docs.npmjs.com/cli/commands/npm-ci
- `.github/workflows/ci-cd.yml` (at 1f669484)
- [ADR 0006](0006-updater-split-by-trust.md)
- https://github.com/agigante80/actual-mcp-server/issues/893

All checked 2026-12-16.

## Revisit when

- The residual is no longer acceptable (for example, a lockfile tampering incident in this or a comparable project), or the publish job needs to run more dependency code than the compiler: then reconsider option A, the split into a build job and a publish job.
