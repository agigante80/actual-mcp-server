// tests/unit/workflow_permissions.test.js
// #864: pins which ci-cd.yml jobs hold a GITHUB_TOKEN write scope. The workflow-level block is
// `contents: read` only, and the set of (job, scope) pairs at write level equals ALLOWLIST
// exactly, so an added or a removed write both fail. See docs/architecture/0009-*.md: this is
// a regression guard, not an enforcement boundary (a branch push can edit the workflow and
// this test together), and it pins ci-cd.yml only.
// Run: node tests/unit/workflow_permissions.test.js

import assert from 'assert';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { parse } from 'yaml';
import { effectivePermissions, writeScopes } from './helpers/workflow-permissions.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const doc = parse(readFileSync(join(ROOT, '.github', 'workflows', 'ci-cd.yml'), 'utf8'));

const ALLOWLIST = [
  'docker-build: packages', 'docker-publish: packages', 'release: contents',
  'security-scan: security-events', 'npm-publish: id-token',
  'mcp-registry-publish: id-token', 'train-liveness: issues',
];
const NEEDS_CONTENTS_READ = ['docker-build', 'docker-publish'];

function checkPermissions(d) {
  const top = d.permissions;
  const topOk = top && typeof top === 'object' && !Array.isArray(top)
    && Object.keys(top).length === 1 && top.contents === 'read';
  assert.ok(topOk, 'workflow-level permissions must equal {contents: read}');

  const held = [];
  for (const [id, job] of Object.entries(d.jobs)) {
    const perms = effectivePermissions(job, d);
    assert.notStrictEqual(perms, 'write-all', `job ${id} holds write-all`);
    if (NEEDS_CONTENTS_READ.includes(id)) {
      assert.ok(perms && typeof perms === 'object' && perms.contents === 'read',
        `job ${id} must hold contents: read`);
    }
    for (const scope of writeScopes(perms)) {
      assert.ok(ALLOWLIST.includes(`${id}: ${scope}`),
        `job ${id} holds ${scope}: write, which is not in the allowlist`);
      held.push(`${id}: ${scope}`);
    }
  }
  for (const entry of ALLOWLIST) {
    assert.ok(held.includes(entry), `job ${entry.split(': ')[0]} is missing ${entry.split(': ')[1]}: write`);
  }
}

function negative(name, mutate, message) {
  const clone = structuredClone(doc);
  mutate(clone);
  assert.throws(() => checkPermissions(clone), (e) => e.message === message, `negative: ${name}`);
  console.log(`  ok negative: ${name}`);
}

checkPermissions(doc);
console.log('  ok positive: committed ci-cd.yml');

const TOP = 'workflow-level permissions must equal {contents: read}';
negative('write scope added at workflow level', (d) => { d.permissions.packages = 'write'; }, TOP);
negative('top-level block missing', (d) => { delete d.permissions; }, TOP);
negative('write scope on an unlisted job', (d) => { d.jobs.summary.permissions = { contents: 'write' }; },
  'job summary holds contents: write, which is not in the allowlist');
negative('write-all on a job', (d) => { d.jobs.summary.permissions = 'write-all'; }, 'job summary holds write-all');
negative('listed write removed', (d) => { delete d.jobs['docker-publish'].permissions; },
  'job docker-publish is missing packages: write');
negative('docker job loses contents read', (d) => { d.jobs['docker-build'].permissions = { packages: 'write' }; },
  'job docker-build must hold contents: read');
negative('empty permissions on a docker job', (d) => { d.jobs['docker-publish'].permissions = {}; },
  'job docker-publish must hold contents: read');

console.log('workflow_permissions: all checks passed');
