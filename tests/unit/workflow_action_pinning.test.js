// tests/unit/workflow_action_pinning.test.js
// #915: every third-party GitHub Action is referenced by a full commit SHA with the
// release tag as a trailing comment (`owner/repo@<40 lowercase hex> # v1.2.3`), because
// a tag or branch can be moved by whoever controls the action's repository. Exempt:
// owner exactly `actions` or `github` (GitHub controls those), local `./` references and
// `docker://` references. `actions-rs/...` is NOT exempt.
// The comment is read with yaml.parseDocument (yaml.parse drops comments). Dependabot
// bumps a SHA together with its comment, so the form stays current.
// Also pinned: the aquasecurity/trivy-action step keeps a `version:` input in `with:`.
// Dependabot bumps the action SHA but never this input, so when merging a trivy-action
// bump, re-check that the pinned scanner binary is not older than the new action default.
// Run: node tests/unit/workflow_action_pinning.test.js

import { readFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { parseDocument, isAlias } from 'yaml';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORKFLOW_DIR = join(ROOT, '.github', 'workflows');
const MIN_REFERENCES = 14; // 12 pins from #915 plus the 2 cosign pins
const EXEMPT_OWNERS = new Set(['actions', 'github']);
const SHA_REF = /^[^@\s]+@[0-9a-f]{40}$/;
const VERSION_COMMENT = /^ ?v\d+(\.\d+){0,2}$/;

function isExempt(ref) {
  if (ref.startsWith('./') || ref.startsWith('docker://')) return true;
  return EXEMPT_OWNERS.has(ref.split('/')[0]);
}

function message(file, job, step, ref) {
  const where = step === null ? `job ${job}` : `job ${job} step ${step}`;
  return `${file} ${where}: uses ${ref} is not pinned to a 40-character lowercase SHA with a version comment`;
}

// A `uses: *x` or `- *step` alias is resolved to its anchored node, so an alias cannot
// hide an unpinned reference; the anchored scalar keeps its own trailing comment.
function deref(node, doc) {
  return isAlias(node) ? node.resolve(doc) : node;
}

function checkUses(node, file, job, step, result) {
  if (!node || typeof node.value !== 'string') return;
  const ref = node.value;
  if (isExempt(ref)) return;
  result.checked += 1;
  const comment = typeof node.comment === 'string' ? node.comment : '';
  if (!SHA_REF.test(ref) || !VERSION_COMMENT.test(comment)) {
    result.findings.push(message(file, job, step, ref));
  }
}

export function scanWorkflow(yamlText, file) {
  const result = { findings: [], checked: 0 };
  const doc = parseDocument(yamlText);
  const jobs = deref(doc.get('jobs', true), doc);
  if (!jobs || !jobs.items) return result;
  for (const pair of jobs.items) {
    const jobId = String(pair.key && pair.key.value);
    const job = deref(pair.value, doc);
    if (!job || typeof job.get !== 'function') continue;
    checkUses(deref(job.get('uses', true), doc), file, jobId, null, result);
    const steps = deref(job.get('steps', true), doc);
    if (!steps || !steps.items) continue;
    steps.items.forEach((rawStep, index) => {
      const step = deref(rawStep, doc);
      if (!step || typeof step.get !== 'function') return;
      const name = step.get('name');
      const label = typeof name === 'string' && name !== '' ? name : `#${index + 1}`;
      checkUses(deref(step.get('uses', true), doc), file, jobId, label, result);
    });
  }
  return result;
}

export function findUnpinned(yamlText, file) {
  return scanWorkflow(yamlText, file).findings;
}

// The trivy step must keep a `version:` input (see the header).
export function findTrivyWithoutVersion(yamlText, file) {
  const out = [];
  const jobs = parseDocument(yamlText).toJS().jobs || {};
  for (const [jobId, job] of Object.entries(jobs)) {
    (job.steps || []).forEach((step, index) => {
      if (typeof step.uses !== 'string' || !step.uses.startsWith('aquasecurity/trivy-action@')) return;
      const version = step.with && step.with.version;
      if (typeof version !== 'string' || !/^v\d+\.\d+\.\d+$/.test(version)) {
        out.push(`${file} job ${jobId} step ${step.name || `#${index + 1}`}: aquasecurity/trivy-action has no pinned version input`);
      }
    });
  }
  return out;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  let passed = 0;
  let failed = 0;
  const check = (name, ok, detail) => {
    if (ok) {
      passed += 1;
    } else {
      failed += 1;
      console.error(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`);
    }
  };
  const SHA = '8aa5831fb8d48d8f76594c7ddde61ae58019f550';
  const wf = (jobBody) => `jobs:\n${jobBody}`;
  const stepWf = (jobId, stepYaml) => wf(`  ${jobId}:\n    runs-on: ubuntu-latest\n    steps:\n${stepYaml}`);
  const expectOne = (name, yamlText, expected) => {
    const found = findUnpinned(yamlText, 'x.yml');
    check(name, found.length === 1 && found[0] === expected, JSON.stringify(found));
  };
  const tail = 'is not pinned to a 40-character lowercase SHA with a version comment';

  // Positives
  check('exempt owners, local and docker refs', findUnpinned(stepWf('build',
    '      - uses: actions/checkout@v7\n      - uses: github/codeql-action/upload-sarif@v4\n' +
    '      - uses: ./.github/actions/x\n      - uses: docker://alpine:3\n'), 'x.yml').length === 0);
  check('pinned with version comment passes', findUnpinned(stepWf('build',
    `      - uses: docker/login-action@${SHA} # v4.8.0\n`), 'x.yml').length === 0);
  check('pinned with major-only comment passes', findUnpinned(stepWf('build',
    `      - uses: docker/login-action@${SHA} # v4\n`), 'x.yml').length === 0);

  // Negatives
  expectOne('tag reference', stepWf('build', '      - name: Log in\n        uses: docker/login-action@v4\n'),
    `x.yml job build step Log in: uses docker/login-action@v4 ${tail}`);
  expectOne('branch reference', stepWf('security-scan', '      - name: Scan\n        uses: aquasecurity/trivy-action@master\n'),
    `x.yml job security-scan step Scan: uses aquasecurity/trivy-action@master ${tail}`);
  expectOne('short SHA', stepWf('build', '      - name: s\n        uses: docker/login-action@8aa5831 # v4.8.0\n'),
    `x.yml job build step s: uses docker/login-action@8aa5831 ${tail}`);
  expectOne('SHA without comment', stepWf('build', `      - name: s\n        uses: docker/login-action@${SHA}\n`),
    `x.yml job build step s: uses docker/login-action@${SHA} ${tail}`);
  const upper = SHA.toUpperCase();
  expectOne('uppercase SHA', stepWf('build', `      - name: s\n        uses: docker/login-action@${upper} # v4.8.0\n`),
    `x.yml job build step s: uses docker/login-action@${upper} ${tail}`);
  expectOne('non-version comment', stepWf('build', `      - name: s\n        uses: docker/login-action@${SHA} # latest\n`),
    `x.yml job build step s: uses docker/login-action@${SHA} ${tail}`);
  expectOne('job-level reusable workflow on a tag', wf('  call:\n    uses: org/repo/.github/workflows/x.yml@v1\n'),
    `x.yml job call: uses org/repo/.github/workflows/x.yml@v1 ${tail}`);
  expectOne('unnamed step located by index', stepWf('release',
    '      - name: a\n        run: echo a\n      - run: echo b\n      - uses: softprops/action-gh-release@v3\n'),
    `x.yml job release step #3: uses softprops/action-gh-release@v3 ${tail}`);
  expectOne('actions-rs is not exempt', stepWf('build', '      - name: s\n        uses: actions-rs/toolchain@v1\n'),
    `x.yml job build step s: uses actions-rs/toolchain@v1 ${tail}`);

  // YAML aliases (CodeRabbit on PR 916): `uses: *x` must be checked against the anchored scalar.
  const aliasWf = (anchorValue, stepYaml) => `env:\n  A: &act ${anchorValue}\n` + stepWf('build', stepYaml);
  expectOne('aliased tag reference', aliasWf('docker/login-action@v4', '      - name: s\n        uses: *act\n'),
    `x.yml job build step s: uses docker/login-action@v4 ${tail}`);
  check('aliased pinned reference keeps its comment and passes',
    findUnpinned(aliasWf(`docker/login-action@${SHA} # v4.8.0`, '      - name: s\n        uses: *act\n'), 'x.yml').length === 0);
  expectOne('aliased whole step', 'x-step: &st\n  name: s\n  uses: docker/login-action@v4\n' +
    stepWf('build', '      - *st\n'), `x.yml job build step s: uses docker/login-action@v4 ${tail}`);

  // Trivy version input
  const trivy = (withBlock) => stepWf('security-scan',
    `      - name: Scan\n        uses: aquasecurity/trivy-action@${SHA} # v0.36.0\n        with:\n${withBlock}`);
  check('trivy with version passes', findTrivyWithoutVersion(trivy('          version: v0.77.0\n          format: sarif\n'), 'x.yml').length === 0);
  check('trivy without version fails', findTrivyWithoutVersion(trivy('          format: sarif\n'), 'x.yml').length === 1);
  check('trivy without a with block fails', findTrivyWithoutVersion(stepWf('s',
    `      - name: Scan\n        uses: aquasecurity/trivy-action@${SHA} # v0.36.0\n`), 'x.yml').length === 1);

  // The committed workflows
  const files = readdirSync(WORKFLOW_DIR).filter((f) => /\.ya?ml$/.test(f)).sort();
  check('workflow files found', files.length > 0);
  let total = 0;
  for (const file of files) {
    const text = readFileSync(join(WORKFLOW_DIR, file), 'utf8');
    const { findings, checked } = scanWorkflow(text, file);
    total += checked;
    for (const f of findings) check(`committed ${file}`, false, f);
    for (const f of findTrivyWithoutVersion(text, file)) check(`committed ${file} trivy`, false, f);
  }
  check(`at least ${MIN_REFERENCES} third-party references checked`, total >= MIN_REFERENCES, `checked ${total}`);

  console.log(`workflow_action_pinning: ${passed} passed, ${failed} failed, ${total} third-party references checked`);
  process.exit(failed === 0 ? 0 : 1);
}
