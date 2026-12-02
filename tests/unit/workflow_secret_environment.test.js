// tests/unit/workflow_secret_environment.test.js
// #694: release credentials are scoped to GitHub environments whose deployment
// policy allows only trusted refs, so a workflow pushed on any other branch
// cannot read them. This pins the workflow side of that boundary:
//   - a job referencing secrets.APP_PRIVATE_KEY declares environment `release`
//   - a job referencing secrets.DOCKERHUB_TOKEN declares environment `docker`
//   - a job requesting `id-token: write` (npm and MCP registry OIDC publish)
//     declares environment `release`
//   - any other secrets.* name must be on the repository-wide allowlist
//   - a gated job never interpolates a dispatch input into a `run:` script
//     (pass it through env:, #694 docker_tag_suffix)
// The environments, their policies and the rulesets that protect the trusted
// refs live in repository settings; docs/explanation/security-and-privacy.md is
// their versioned record. A new file rather than a case in
// workflow_release_guards.test.js: it spans both workflows and pins credential
// scoping, not release mechanics.
// Run: node tests/unit/workflow_secret_environment.test.js

import { readFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { parse } from 'yaml';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORKFLOWS = ['ci-cd.yml', 'dependency-update.yml'];

const SECRET_ENVIRONMENT = { APP_PRIVATE_KEY: 'release', DOCKERHUB_TOKEN: 'docker' };
const OIDC_ENVIRONMENT = 'release';
const REPOSITORY_WIDE = new Set(['GITHUB_TOKEN', 'APP_ID', 'DOCKERHUB_USER']);
// Any expression that reads a dispatch input, in any form: `inputs.x`,
// `github.event.inputs.x`, `inputs['x']`, or wrapped (`inputs.x || ''`,
// `format('{0}', inputs.x)`). An `if:` is not a script and may read inputs.
const EXPRESSION = /\$\{\{([\s\S]*?)\}\}/g;
const READS_INPUT = /(?:^|[^A-Za-z0-9_.])(?:github\.event\.)?inputs\s*[.[]/;
// Every way an expression names a secret: `secrets.X` and `secrets['X']`.
const SECRET_NAME = /secrets\s*(?:\.\s*([A-Za-z0-9_]+)|\[\s*['"]([A-Za-z0-9_]+)['"]\s*\])/g;
// A whole-context read (`toJSON(secrets)`, `secrets[matrix.k]`) cannot be classified.
const UNNAMED_SECRET = /secrets(?!\s*\.\s*[A-Za-z0-9_]|\s*\[\s*['"][A-Za-z0-9_]+['"]\s*\])/;

function environmentName(job) {
  const env = job.environment;
  const name = typeof env === 'string' ? env : env && typeof env === 'object' ? env.name : undefined;
  if (typeof name !== 'string' || name.includes('${{')) return null;
  return name;
}

function requestsIdToken(permissions) {
  if (permissions === 'write-all') return true;
  return !!permissions && typeof permissions === 'object' && permissions['id-token'] === 'write';
}

// Returns { messages, gated } where gated maps job id to the environment it must declare.
export function checkWorkflow(doc) {
  const messages = [];
  const gated = {};
  const topLevelOidc = requestsIdToken(doc.permissions);
  for (const [id, job] of Object.entries(doc.jobs || {})) {
    const declared = environmentName(job);
    const expressions = [...JSON.stringify(job).matchAll(EXPRESSION)].map((m) => m[1]);
    const needs = new Set();
    const secrets = [...new Set(expressions.flatMap((e) => [...e.matchAll(SECRET_NAME)].map((m) => m[1] || m[2])))];
    if (expressions.some((e) => UNNAMED_SECRET.test(e))) {
      messages.push(`job ${id} reads secrets without naming one: name each secret`);
    }
    for (const name of secrets) {
      const env = SECRET_ENVIRONMENT[name];
      if (env) {
        needs.add(env);
        if (declared !== env) messages.push(`job ${id} references secrets.${name} without environment: ${env}`);
      } else if (!REPOSITORY_WIDE.has(name)) {
        messages.push(`job ${id} references secrets.${name}, which is not in the repository-wide allowlist or an environment map`);
      }
    }
    const jobPermissions = job.permissions !== undefined ? job.permissions : undefined;
    if (requestsIdToken(jobPermissions) || (jobPermissions === undefined && topLevelOidc)) {
      needs.add(OIDC_ENVIRONMENT);
      if (declared !== OIDC_ENVIRONMENT) messages.push(`job ${id} requests id-token: write without environment: ${OIDC_ENVIRONMENT}`);
    }
    if (needs.size === 0) continue;
    gated[id] = [...needs].join(',');
    for (const step of job.steps || []) {
      const scripts = [['run', step.run], ['script', step.with && step.with.script]];
      for (const [field, body] of scripts) {
        if (typeof body !== 'string') continue;
        for (const m of body.matchAll(EXPRESSION)) {
          if (READS_INPUT.test(m[1])) {
            messages.push(`job ${id} interpolates ${m[1].trim()} in ${field}: pass it through env:`);
          }
        }
      }
    }
  }
  return { messages, gated };
}

const committed = Object.fromEntries(
  WORKFLOWS.map((f) => [f, readFileSync(join(ROOT, '.github', 'workflows', f), 'utf8')]),
);
const load = (f) => parse(committed[f]);

let failures = 0;
function check(label, fn) {
  try {
    const ok = fn();
    if (ok) console.log(`  ok: ${label}`);
    else { console.error(`  FAIL: ${label}`); failures++; }
  } catch (e) {
    console.error(`  FAIL: ${label} -> ${e.message}`);
    failures++;
  }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function expectMessages(doc, expected) {
  const { messages } = checkWorkflow(doc);
  if (!same(messages, expected)) throw new Error(`got ${JSON.stringify(messages)}`);
  return true;
}

console.log('workflow_secret_environment (#694)');

// Positive: the committed workflows are clean.
for (const f of WORKFLOWS) {
  check(`${f}: every gated job declares its environment`, () => expectMessages(load(f), []));
}

// Not vacuous: the check actually sees the six gated jobs.
check('the check gates exactly the six credential jobs', () => {
  const gated = { ...checkWorkflow(load('ci-cd.yml')).gated, ...checkWorkflow(load('dependency-update.yml')).gated };
  const want = {
    'docker-build': 'docker', 'docker-publish': 'docker', 'docker-hub-description': 'docker',
    'npm-publish': 'release', 'mcp-registry-publish': 'release', 'update-test-release': 'release',
  };
  if (!same(Object.keys(gated).sort(), Object.keys(want).sort())) throw new Error(`gated ${JSON.stringify(gated)}`);
  return Object.entries(want).every(([j, e]) => gated[j] === e);
});

check('object-form environment is accepted', () => {
  const doc = load('ci-cd.yml');
  doc.jobs['docker-publish'].environment = { name: 'docker' };
  return expectMessages(doc, []);
});

check('a job using no release credential needs no environment (lint)', () => {
  const { gated, messages } = checkWorkflow(load('ci-cd.yml'));
  return !('lint' in gated) && !messages.some((m) => m.startsWith('job lint '));
});

check('an if: that reads an input is not interpolation (docker-build)', () => {
  const doc = load('ci-cd.yml');
  if (!String(doc.jobs['docker-build'].if).includes('github.event.inputs.skip_docker_publish')) {
    throw new Error('fixture moved: docker-build if: no longer reads skip_docker_publish');
  }
  return expectMessages(doc, []);
});

// Negatives, each with the exact message.
check('a job that drops the environment is refused', () => {
  const doc = load('ci-cd.yml');
  delete doc.jobs['docker-publish'].environment;
  return expectMessages(doc, ['job docker-publish references secrets.DOCKERHUB_TOKEN without environment: docker']);
});

check('a secret under the wrong environment is refused', () => {
  const doc = load('dependency-update.yml');
  doc.jobs['update-test-release'].environment = 'docker';
  return expectMessages(doc, ['job update-test-release references secrets.APP_PRIVATE_KEY without environment: release']);
});

check('an expression environment does not satisfy the requirement', () => {
  const doc = load('dependency-update.yml');
  doc.jobs['update-test-release'].environment = '${{ inputs.env }}';
  return expectMessages(doc, ['job update-test-release references secrets.APP_PRIVATE_KEY without environment: release']);
});

check('an OIDC publish job without the environment is refused', () => {
  const doc = load('ci-cd.yml');
  delete doc.jobs['npm-publish'].environment;
  return expectMessages(doc, ['job npm-publish requests id-token: write without environment: release']);
});

check('an OIDC publish job under the wrong environment is refused', () => {
  const doc = load('ci-cd.yml');
  doc.jobs['npm-publish'].environment = 'docker';
  return expectMessages(doc, ['job npm-publish requests id-token: write without environment: release']);
});

check('workflow-level id-token: write gates every job without its own permissions', () => {
  const doc = { permissions: { 'id-token': 'write' }, jobs: { build: { 'runs-on': 'x', steps: [{ run: 'true' }] } } };
  return expectMessages(doc, ['job build requests id-token: write without environment: release']);
});

check('an unknown secret is refused', () => {
  const doc = load('ci-cd.yml');
  doc.jobs.lint.steps.push({ name: 'x', env: { T: '${{ secrets.NEW_TOKEN }}' }, run: 'true' });
  return expectMessages(doc, ['job lint references secrets.NEW_TOKEN, which is not in the repository-wide allowlist or an environment map']);
});

check('input interpolation in a gated job is refused', () => {
  const doc = load('ci-cd.yml');
  doc.jobs['docker-publish'].steps.push({ run: 'SUFFIX="${{ github.event.inputs.docker_tag_suffix }}"' });
  return expectMessages(doc, ['job docker-publish interpolates github.event.inputs.docker_tag_suffix in run: pass it through env:']);
});

check('inputs.* interpolation in a gated job is refused too', () => {
  const doc = load('ci-cd.yml');
  doc.jobs['docker-publish'].steps.push({ run: 'echo ${{ inputs.docker_tag_suffix }}' });
  return expectMessages(doc, ['job docker-publish interpolates inputs.docker_tag_suffix in run: pass it through env:']);
});

for (const expr of [
  "github.event.inputs.docker_tag_suffix || ''",
  "inputs['docker_tag_suffix']",
  "format('{0}', inputs.docker_tag_suffix)",
]) {
  check(`wrapped input interpolation is refused: ${expr}`, () => {
    const doc = load('ci-cd.yml');
    doc.jobs['docker-publish'].steps.push({ run: `S="\${{ ${expr} }}"` });
    return expectMessages(doc, [`job docker-publish interpolates ${expr} in run: pass it through env:`]);
  });
}

check('input interpolation in a github-script script: is refused', () => {
  const doc = load('ci-cd.yml');
  doc.jobs['docker-publish'].steps.push({ uses: 'actions/github-script@v7', with: { script: 'core.info("${{ inputs.docker_tag_suffix }}")' } });
  return expectMessages(doc, ['job docker-publish interpolates inputs.docker_tag_suffix in script: pass it through env:']);
});

check('bracket-form secret without the environment is refused', () => {
  const doc = load('ci-cd.yml');
  delete doc.jobs['docker-publish'].environment;
  doc.jobs['docker-publish'].steps = doc.jobs['docker-publish'].steps.map((s) => JSON.parse(
    JSON.stringify(s).replaceAll('secrets.DOCKERHUB_TOKEN', "secrets['DOCKERHUB_TOKEN']"),
  ));
  return expectMessages(doc, ['job docker-publish references secrets.DOCKERHUB_TOKEN without environment: docker']);
});

check('a whole-context secrets read is refused', () => {
  const doc = load('ci-cd.yml');
  doc.jobs.lint.steps.push({ env: { ALL: '${{ toJSON(secrets) }}' }, run: 'true' });
  return expectMessages(doc, ['job lint reads secrets without naming one: name each secret']);
});

check('the pre-#694 docker-publish tag step is refused', () => {
  const pre = committed['ci-cd.yml'].replace(
    'if [[ -n "${DOCKER_TAG_SUFFIX}" ]]; then',
    'if [[ -n "${{ github.event.inputs.docker_tag_suffix }}" ]]; then',
  );
  if (pre === committed['ci-cd.yml']) throw new Error('fixture moved: suffix guard line not found');
  return expectMessages(parse(pre), ['job docker-publish interpolates github.event.inputs.docker_tag_suffix in run: pass it through env:']);
});

// Behaviour, not text: run the suffix block from the committed step under bash.
function suffixBlock() {
  const step = load('ci-cd.yml').jobs['docker-publish'].steps.find((s) => s.id === 'meta');
  if (!step || !step.env || step.env.DOCKER_TAG_SUFFIX !== '${{ github.event.inputs.docker_tag_suffix }}') {
    throw new Error('meta step no longer receives the suffix through env: DOCKER_TAG_SUFFIX');
  }
  const lines = step.run.split('\n');
  const open = lines.findIndex((l) => l.trim() === 'if [[ -n "${DOCKER_TAG_SUFFIX}" ]]; then');
  if (open < 0) throw new Error('suffix guard line not found');
  const indent = lines[open].match(/^ */)[0];
  const close = lines.findIndex((l, i) => i > open && l === `${indent}fi`);
  if (close < 0) throw new Error('suffix block has no closing fi');
  const block = lines.slice(open, close + 1).join('\n');
  if (block.includes('${{')) throw new Error('suffix block still contains an expression');
  return block;
}
function runSuffix(value) {
  const script = `HUB_TAGS=img:1.0; GHCR_TAGS=g:1.0; DOCKER_HUB_IMAGE=img; GHCR_IMAGE=g; DOCKER_VERSION=1.0\n${suffixBlock()}\necho "TAGS=$HUB_TAGS|$GHCR_TAGS"`;
  const r = spawnSync('bash', ['-c', script], { env: { PATH: process.env.PATH, DOCKER_TAG_SUFFIX: value }, encoding: 'utf8' });
  return { code: r.status, out: r.stdout.trim() };
}
const REFUSAL = '::error::docker_tag_suffix must match ^[A-Za-z0-9._-]{1,64}$';

check('suffix: empty adds no tag', () => {
  const r = runSuffix('');
  return r.code === 0 && r.out === 'TAGS=img:1.0|g:1.0';
});
check('suffix: a valid value adds one tag per registry', () => {
  const r = runSuffix('rc.1_a-b');
  return r.code === 0 && r.out === 'TAGS=img:1.0,img:1.0-rc.1_a-b|g:1.0,g:1.0-rc.1_a-b';
});
check('suffix: 64 characters is accepted', () => runSuffix('a'.repeat(64)).code === 0);
for (const bad of ['x;id', '$(id)', 'a b', 'a\nb', 'a'.repeat(65)]) {
  check(`suffix: ${JSON.stringify(bad).slice(0, 24)} is refused with the exact error`, () => {
    const r = runSuffix(bad);
    return r.code === 1 && r.out === REFUSAL;
  });
}

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nall workflow_secret_environment checks passed');
