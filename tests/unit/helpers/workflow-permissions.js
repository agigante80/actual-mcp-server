// tests/unit/helpers/workflow-permissions.js
//
// Pure helpers shared by the workflow permission guards (#864). No top-level execution.
// A job-level `permissions:` block REPLACES the workflow-level one; it never merges.

// Every GITHUB_TOKEN scope, so that `write-all` can be read as write on each of them.
export const TOKEN_SCOPES = [
  'actions', 'attestations', 'checks', 'contents', 'deployments', 'discussions',
  'id-token', 'issues', 'models', 'packages', 'pages', 'pull-requests',
  'repository-projects', 'security-events', 'statuses',
];

// The permissions a job actually runs with: its own block when it has one (even an empty
// one), otherwise the workflow-level block.
export function effectivePermissions(job, doc) {
  return job.permissions ?? doc.permissions;
}

// Scopes held at write level by a permissions value (an object, a string or undefined).
export function writeScopes(perms) {
  if (perms === 'write-all') return [...TOKEN_SCOPES];
  if (perms && typeof perms === 'object') {
    return Object.entries(perms).filter(([, v]) => v === 'write').map(([k]) => k);
  }
  return [];
}
