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
// #863 adds the split inside dependency-update.yml: a job that runs npm code holds no
// credential and no write scope, and the job that holds the App token runs no npm or
// node code (checkTrustSplit below).
// #893 adds two rules for ci-cd.yml (checkPublishInstall below): a job that can mint an
// OIDC token installs without install scripts and restores no package cache, and the job
// that runs the unit tests holds a read-only token.
// #869: every actions/create-github-app-token step takes the App's Client ID from the
// repository variable APP_CLIENT_ID (checkAppTokenClientId below); `app-id` is deprecated.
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
import { effectivePermissions } from './helpers/workflow-permissions.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORKFLOWS = ['ci-cd.yml', 'dependency-update.yml'];

const SECRET_ENVIRONMENT = { APP_PRIVATE_KEY: 'release', DOCKERHUB_TOKEN: 'docker' };
const OIDC_ENVIRONMENT = 'release';
const REPOSITORY_WIDE = new Set(['GITHUB_TOKEN', 'DOCKERHUB_USER']);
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

// #863. Keyed on behaviour, so a new or renamed job is covered too. "Runs third-party
// code" means a `run:` line calls a package manager; "mints the App token" means a step
// uses create-github-app-token or reads APP_PRIVATE_KEY. Code reached through a script
// or an action that hides its npm call is not seen.
const PACKAGE_MANAGER = /(?<![\w@/.-])(?:npm|npx|pnpm|yarn|corepack)(?![\w/.-])/;
const NODE_CODE = /(?<![\w@/.-])(?:node|tsx)(?![\w/.-])|node_modules/;
const CROSS_VALUE = /\b(?:needs|steps)\s*[.[]/;

export function checkTrustSplit(doc) {
  const messages = [];
  for (const [id, job] of Object.entries(doc.jobs || {})) {
    const steps = job.steps || [];
    const script = (s) => String(s.run ?? '').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    const uses = (s, name) => String(s.uses ?? '').startsWith(name);
    const thirdParty = steps.some((s) => PACKAGE_MANAGER.test(script(s)));
    const mints = steps.some((s) => uses(s, 'actions/create-github-app-token'))
      || JSON.stringify(job).includes('APP_PRIVATE_KEY');

    if (mints && thirdParty) messages.push(`job ${id} runs third-party code (npm) and also mints the App token (#863)`);
    if (mints && (thirdParty || steps.some((s) =>
      NODE_CODE.test(script(s)) || uses(s, 'actions/setup-node') || uses(s, 'actions/cache')))) {
      messages.push('release job must not run npm, npx, node_modules code or setup-node (#863)');
    }
    if (thirdParty) {
      const granted = effectivePermissions(job, doc);
      // No block at all means the repository default, which this file cannot see.
      const readOnly = granted && typeof granted === 'object'
        ? !Object.values(granted).includes('write') : granted === 'read-all';
      if (!readOnly) messages.push(`job ${id} runs third-party code and holds a write scope (#863)`);
      if (/secrets\s*[.[)]|github\.token|create-github-app-token/.test(JSON.stringify(job))) {
        messages.push(`job ${id} runs third-party code and reads a credential (#863)`);
      }
      if (steps.some((s) => uses(s, 'actions/checkout') && s.with?.['persist-credentials'] !== false)) {
        messages.push(`job ${id} runs third-party code and keeps the checkout credential on disk (#863)`);
      }
    }
    if (job.needs === undefined) continue;
    for (const s of steps) {
      if ([...script(s).matchAll(EXPRESSION)].some((m) => CROSS_VALUE.test(m[1]))) {
        messages.push(`step "${s.name}": cross-job values must reach the shell through env: (#863)`);
      }
      if (uses(s, 'actions/download-artifact') && !String(s.with?.path ?? '').startsWith('${{ runner.temp }}/')) {
        messages.push('the handoff artifact must be downloaded outside the checkout (#863)');
      }
    }
  }
  return messages;
}

// #893. Code that runs beside `id-token: write` can publish under our name. Keyed on the
// permission, so a new or renamed publish job is covered. An allowlist, because install scripts
// have many ways back in (`npm rebuild`, `npx`, a bare `yarn`). Each command must carry the flag
// itself: an env or .npmrc setting is not seen and is therefore refused. Not seen either: a call
// inside a script file or an action. What still runs is the build
// (docs/explanation/security-and-privacy.md names that residual).
// Unlike PACKAGE_MANAGER this also sees a call by path, such as `/usr/bin/npm ci`.
const ANY_PACKAGE_MANAGER = /(?<![\w@.-])(?:npm|npx|pnpm|yarn|corepack)(?![\w/.-])/;
const PUBLISH_COMMANDS = [
  /^npm --version$/,
  /^npm ci --ignore-scripts$/,
  /^npm run build$/,
  /^npm publish( --(provenance|access public))*$/,
];

export function checkPublishInstall(doc) {
  const messages = [];
  for (const [id, job] of Object.entries(doc.jobs || {})) {
    if (!requestsIdToken(effectivePermissions(job, doc))) continue;
    const steps = job.steps || [];
    const script = (s) => String(s.run ?? '').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n').replace(/\\\n/g, ' ');
    // One command per entry: command substitutions are split out, then plain `echo` text is skipped.
    const refusedCommands = steps
      .flatMap((s) => script(s).split(/[\n;&|`()]+/))
      .map((c) => c.replace(/\s#.*$/, '').replace(/\s+/g, ' ').trim())
      .filter((c) => ANY_PACKAGE_MANAGER.test(c) && !/^echo\s/.test(c) && !PUBLISH_COMMANDS.some((ok) => ok.test(c)));
    for (const c of refusedCommands) {
      messages.push(`job ${id} can mint a publish credential and runs a command not listed in PUBLISH_COMMANDS: ${c}`);
    }
    if (steps.some((s) => {
      const uses = String(s.uses ?? '');
      if (uses.startsWith('actions/cache')) return true;
      // setup-node turns the npm cache on by itself unless package-manager-cache is false.
      return uses.startsWith('actions/setup-node')
        && (s.with?.cache !== undefined || String(s.with?.['package-manager-cache']) !== 'false');
    })) {
      messages.push(`job ${id} can mint a publish credential and may restore a package cache`);
    }
  }
  if (!same(doc.jobs?.test?.permissions, { contents: 'read' })) {
    messages.push('job test must hold contents: read and nothing else');
  }
  return messages;
}

// #869: parsed YAML, so a commented-out `# app-id:` line or an adjacent step cannot satisfy it.
const APP_TOKEN_ACTION = 'actions/create-github-app-token';
const CLIENT_ID_EXPRESSION = '${{ vars.APP_CLIENT_ID }}';
export function checkAppTokenClientId(doc, file) {
  const messages = [];
  for (const [id, job] of Object.entries(doc.jobs || {})) {
    for (const [index, step] of (job.steps || []).entries()) {
      if (!String(step.uses ?? '').startsWith(`${APP_TOKEN_ACTION}@`)) continue;
      const where = `${file} job ${id} step ${step.name ?? step.id ?? index}`;
      const input = step.with || {};
      if ('app-id' in input) messages.push(`${where} uses the deprecated app-id input: use client-id`);
      if (input['client-id'] !== CLIENT_ID_EXPRESSION) {
        messages.push(`${where} must set client-id to ${CLIENT_ID_EXPRESSION}`);
      }
    }
  }
  return messages;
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
    'npm-publish': 'release', 'mcp-registry-publish': 'release', 'release-update': 'release',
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
  doc.jobs['release-update'].environment = 'docker';
  return expectMessages(doc, ['job release-update references secrets.APP_PRIVATE_KEY without environment: release']);
});

check('an expression environment does not satisfy the requirement', () => {
  const doc = load('dependency-update.yml');
  doc.jobs['release-update'].environment = '${{ inputs.env }}';
  return expectMessages(doc, ['job release-update references secrets.APP_PRIVATE_KEY without environment: release']);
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

// #863: the trust split. Each negative changes the committed workflow in one way.
const UPDATER = 'dependency-update.yml';
const BUILD = 'update-and-test';
const RELEASE = 'release-update';
const NO_NODE = 'release job must not run npm, npx, node_modules code or setup-node (#863)';
const WRITE_SCOPE = `job ${BUILD} runs third-party code and holds a write scope (#863)`;

check('the updater keeps npm code and the App token in different jobs', () => {
  const doc = load(UPDATER);
  if (!doc.jobs[BUILD].steps.some((s) => /npm install @actual-app\/api/.test(s.run ?? ''))) throw new Error('the build job no longer installs the update');
  if (!doc.jobs[RELEASE].steps.some((s) => s.id === 'token')) throw new Error('the release job no longer mints the token');
  const messages = checkTrustSplit(doc);
  if (messages.length) throw new Error(JSON.stringify(messages));
  return true;
});

function splitNegative(label, mutate, expected) {
  check(`refused: ${label}`, () => {
    const doc = load(UPDATER);
    mutate(doc.jobs, doc);
    const messages = checkTrustSplit(doc);
    if (!same(messages, expected)) throw new Error(`got ${JSON.stringify(messages)}`);
    return true;
  });
}
splitNegative('npm in the job that mints the token', (j) => j[RELEASE].steps.push({ name: 'x', run: 'npm ci' }), [
  `job ${RELEASE} runs third-party code (npm) and also mints the App token (#863)`,
  NO_NODE,
  `job ${RELEASE} runs third-party code and reads a credential (#863)`,
  `job ${RELEASE} runs third-party code and keeps the checkout credential on disk (#863)`,
]);
splitNegative('the token minted in the build job', (j) => j[BUILD].steps.push(j[RELEASE].steps[0]), [
  `job ${BUILD} runs third-party code (npm) and also mints the App token (#863)`,
  NO_NODE,
  `job ${BUILD} runs third-party code and reads a credential (#863)`,
]);
splitNegative('a node script in the release job', (j) => j[RELEASE].steps.push({ run: 'node scripts/x.mjs' }), [NO_NODE]);
splitNegative('a node_modules binary in the release job', (j) => j[RELEASE].steps.push({ run: './node_modules/.bin/tsc' }), [NO_NODE]);
splitNegative('setup-node in the release job', (j) => j[RELEASE].steps.push({ uses: 'actions/setup-node@v7' }), [NO_NODE]);
splitNegative('a cache restore in the release job', (j) => j[RELEASE].steps.push({ uses: 'actions/cache@v5' }), [NO_NODE]);
for (const scope of ['contents', 'pull-requests', 'packages', 'id-token', 'issues']) {
  splitNegative(`${scope}: write on the build job`, (j) => { j[BUILD].permissions[scope] = 'write'; }, [WRITE_SCOPE]);
}
splitNegative('write-all on the build job', (j) => { j[BUILD].permissions = 'write-all'; }, [WRITE_SCOPE]);
splitNegative('a write scope inherited from the workflow', (j, doc) => {
  delete j[BUILD].permissions;
  doc.permissions = { contents: 'write' };
}, [WRITE_SCOPE]);
splitNegative('no permissions block anywhere', (j, doc) => { delete j[BUILD].permissions; delete doc.permissions; }, [WRITE_SCOPE]);
splitNegative('a secret in the build job', (j) => { j[BUILD].env = { T: '${{ secrets.GITHUB_TOKEN }}' }; },
  [`job ${BUILD} runs third-party code and reads a credential (#863)`]);
splitNegative('a build checkout on the default credential setting', (j) => { delete j[BUILD].steps[0].with['persist-credentials']; },
  [`job ${BUILD} runs third-party code and keeps the checkout credential on disk (#863)`]);
splitNegative('a build output interpolated into a script', (j) => {
  j[RELEASE].steps.push({ name: 'Say', run: 'echo "${{ needs.update-and-test.outputs.latest_version }}"' });
}, ['step "Say": cross-job values must reach the shell through env: (#863)']);
splitNegative('the bundle downloaded into the checkout', (j) => {
  delete j[RELEASE].steps.find((s) => /download-artifact/.test(s.uses ?? '')).with.path;
}, ['the handoff artifact must be downloaded outside the checkout (#863)']);

check('the verifier runs before anything from the bundle reaches a ref', () => {
  const steps = load(UPDATER).jobs[RELEASE].steps;
  const at = (re) => steps.findIndex((s) => re.test(s.run ?? ''));
  const verify = at(/^bash scripts\/verify-release-handoff\.sh /);
  const push = at(/git push/);
  return verify > 0 && push > verify && steps[push].env.SHA === '${{ steps.verify.outputs.sha }}'
    // The tag name too: the build job's outputs are untrusted.
    && steps[push].env.NEW_VERSION === '${{ steps.verify.outputs.new_version }}'
    && /git merge --ff-only "\$\{SHA\}"/.test(steps[push].run);
});

// The verifier refuses anything but these strings, so a reworded commit or branch in
// the build job would refuse the next real update.
check('the branch, commit messages and bundle path match what the verifier expects', () => {
  const { jobs } = load(UPDATER);
  const verifier = readFileSync(join(ROOT, 'scripts/verify-release-handoff.sh'), 'utf8');
  const build = jobs[BUILD].steps.map((s) => s.run ?? '').join('\n');
  const up = jobs[BUILD].steps.find((s) => /upload-artifact/.test(s.uses ?? '')).with;
  const down = jobs[RELEASE].steps.find((s) => /download-artifact/.test(s.uses ?? '')).with;
  const verify = jobs[RELEASE].steps.find((s) => s.id === 'verify').run;
  const pairs = [
    ['deps/actual-api-${LATEST}', 'deps/actual-api-${api_version}'],
    ['git commit -m "chore(deps): upgrade @actual-app/api to ${LATEST}"', '"chore(deps): upgrade @actual-app/api to ${api_version}"'],
    ['git commit -m "chore(release): bump version to ${NEW}"', '"chore(release): bump version to ${new_version}"'],
  ];
  return pairs.every(([inBuild, inVerifier]) => build.includes(inBuild) && verifier.includes(inVerifier))
    && up.name === down.name && up.path === '${{ runner.temp }}/update.bundle'
    && down.path === '${{ runner.temp }}/handoff' && verify.includes('"${RUNNER_TEMP}/handoff/update.bundle"');
});

check('the release job needs the build job and only starts for an update', () => {
  const job = load(UPDATER).jobs[RELEASE];
  return job.needs === BUILD && job.if === `needs.${BUILD}.outputs.update_needed == 'true'`;
});

check('develop is synced before the watch, and the watch survives a failed sync', () => {
  const steps = load(UPDATER).jobs[RELEASE].steps;
  const sync = steps.findIndex((s) => /git push origin develop/.test(s.run ?? ''));
  const watch = steps.findIndex((s) => /gh run watch/.test(s.run ?? ''));
  return sync > 0 && watch > sync && steps[watch].if === "${{ !cancelled() && steps.push.outcome == 'success' }}";
});

// #893
const PUBLISH = 'npm-publish';
const refusedCommand = (c) => `job ${PUBLISH} can mint a publish credential and runs a command not listed in PUBLISH_COMMANDS: ${c}`;
const CACHE_BACK = `job ${PUBLISH} can mint a publish credential and may restore a package cache`;
const TEST_SCOPE = 'job test must hold contents: read and nothing else';

check('the publish job installs without scripts or cache, and the test job is read-only', () => {
  const doc = load('ci-cd.yml');
  if (!doc.jobs[PUBLISH].steps.some((s) => /npm ci/.test(s.run ?? ''))) throw new Error('the publish job no longer installs');
  const messages = checkPublishInstall(doc);
  if (messages.length) throw new Error(JSON.stringify(messages));
  return true;
});

function publishNegative(label, mutate, expected) {
  check(`refused: ${label}`, () => {
    const doc = load('ci-cd.yml');
    const steps = doc.jobs[PUBLISH].steps;
    mutate({
      jobs: doc.jobs,
      steps,
      install: steps.find((s) => /npm ci/.test(s.run ?? '')),
      setup: steps.find((s) => String(s.uses ?? '').startsWith('actions/setup-node')),
    });
    const messages = checkPublishInstall(doc);
    if (!same(messages, expected)) throw new Error(`got ${JSON.stringify(messages)}`);
    return true;
  });
}
for (const [run, named] of [
  ['npm ci', 'npm ci'],
  ['npm install', 'npm install'],
  ['/usr/bin/npm ci', '/usr/bin/npm ci'],
  ['npm --silent ci', 'npm --silent ci'],
  ['npm ci --ignore-scripts=false', 'npm ci --ignore-scripts=false'],
  ['npm ci # --ignore-scripts', 'npm ci'],
  ['npm ci --ignore-scripts && npm install x', 'npm install x'],
  ['npm ci --ignore-scripts\nnpm rebuild', 'npm rebuild'],
  ['npm run build\nnpm ci', 'npm ci'],
  ['echo "$(npm ci)"', 'npm ci'],
  ['sh -c "npm ci"', 'sh -c "npm ci"'],
  ['npm ci --ignore-scripts\nnpx --yes some-tool', 'npx --yes some-tool'],
  ['npm ci --ignore-scripts\nnpm exec some-tool', 'npm exec some-tool'],
  ['npm ci --ignore-scripts\nyarn', 'yarn'],
  ['npm ci --ignore-scripts\nnpm run other', 'npm run other'],
]) {
  publishNegative(`a package manager command off the list (${JSON.stringify(run)})`, ({ install }) => { install.run = run; }, [refusedCommand(named)]);
}
check('an allowed command split over lines is still allowed', () => {
  const doc = load('ci-cd.yml');
  doc.jobs[PUBLISH].steps.find((s) => /npm publish --/.test(s.run ?? '')).run = 'npm publish \\\n  --provenance \\\n  --access public';
  return checkPublishInstall(doc).length === 0;
});
publishNegative('cache: npm on setup-node', ({ setup }) => { setup.with.cache = 'npm'; }, [CACHE_BACK]);
publishNegative('package-manager-cache left to its default', ({ setup }) => { delete setup.with['package-manager-cache']; }, [CACHE_BACK]);
publishNegative('package-manager-cache: true', ({ setup }) => { setup.with['package-manager-cache'] = true; }, [CACHE_BACK]);
publishNegative('an actions/cache step', ({ steps }) => { steps.push({ uses: 'actions/cache@v5' }); }, [CACHE_BACK]);
publishNegative('an actions/cache/restore step', ({ steps }) => { steps.push({ uses: 'actions/cache/restore@v5' }); }, [CACHE_BACK]);
publishNegative('the test job without a permissions block', ({ jobs }) => { delete jobs.test.permissions; }, [TEST_SCOPE]);
publishNegative('the test job with packages: write', ({ jobs }) => { jobs.test.permissions = { contents: 'read', packages: 'write' }; }, [TEST_SCOPE]);
publishNegative('the test job with contents: write', ({ jobs }) => { jobs.test.permissions = { contents: 'write' }; }, [TEST_SCOPE]);

// #869
const TOKEN_STEP = 'dependency-update.yml job release-update step Generate GitHub App token';
const USES_APP_ID = `${TOKEN_STEP} uses the deprecated app-id input: use client-id`;
const NEEDS_CLIENT_ID = `${TOKEN_STEP} must set client-id to \${{ vars.APP_CLIENT_ID }}`;
const tokenStep = (doc) => doc.jobs[RELEASE].steps.find((s) => String(s.uses ?? '').startsWith('actions/create-github-app-token@'));

check('every create-github-app-token step uses client-id from vars.APP_CLIENT_ID', () => {
  let seen = 0;
  for (const f of WORKFLOWS) {
    const doc = load(f);
    for (const job of Object.values(doc.jobs)) seen += (job.steps || []).filter((s) => String(s.uses ?? '').startsWith('actions/create-github-app-token@')).length;
    const messages = checkAppTokenClientId(doc, f);
    if (messages.length) throw new Error(JSON.stringify(messages));
  }
  if (seen !== 1) throw new Error(`expected exactly one token step, found ${seen}`);
  return true;
});
check('refused: a token step with app-id', () => {
  const doc = load(UPDATER);
  tokenStep(doc).with['app-id'] = '${{ secrets.APP_ID }}';
  return same(checkAppTokenClientId(doc, UPDATER), [USES_APP_ID]);
});
check('refused: app-id instead of client-id', () => {
  const doc = load(UPDATER);
  const step = tokenStep(doc);
  step.with['app-id'] = '${{ secrets.APP_ID }}';
  delete step.with['client-id'];
  return same(checkAppTokenClientId(doc, UPDATER), [USES_APP_ID, NEEDS_CLIENT_ID]);
});
check('refused: a token step without client-id', () => {
  const doc = load(UPDATER);
  delete tokenStep(doc).with['client-id'];
  return same(checkAppTokenClientId(doc, UPDATER), [NEEDS_CLIENT_ID]);
});
check('refused: client-id read from a secret', () => {
  const doc = load(UPDATER);
  tokenStep(doc).with['client-id'] = '${{ secrets.APP_CLIENT_ID }}';
  return same(checkAppTokenClientId(doc, UPDATER), [NEEDS_CLIENT_ID]);
});
check('a commented-out app-id line is ignored by the parsed check', () => {
  const fixture = [
    'jobs:',
    '  j:',
    '    steps:',
    '      - name: Mint',
    '        uses: actions/create-github-app-token@v3',
    '        with:',
    '          # app-id: ${{ secrets.APP_ID }}',
    '          client-id: ${{ vars.APP_CLIENT_ID }}',
  ].join('\n');
  return same(checkAppTokenClientId(parse(fixture), 'fixture.yml'), []);
});
check('an adjacent step with client-id does not satisfy a token step without it', () => {
  const fixture = [
    'jobs:',
    '  j:',
    '    steps:',
    '      - name: Other',
    '        with:',
    '          client-id: ${{ vars.APP_CLIENT_ID }}',
    '      - name: Mint',
    '        uses: actions/create-github-app-token@v3',
    '        with:',
    '          private-key: x',
  ].join('\n');
  return same(checkAppTokenClientId(parse(fixture), 'fixture.yml'), ['fixture.yml job j step Mint must set client-id to ${{ vars.APP_CLIENT_ID }}']);
});

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nall workflow_secret_environment checks passed');
