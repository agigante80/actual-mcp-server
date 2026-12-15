#!/usr/bin/env bash
# #863: check what the updater's build job hands to its release job.
#
# dependency-update.yml installs and runs third-party code in a job that holds no
# credential, then passes the result on as a git bundle. This script runs in the
# job that DOES hold the App token, from the trusted `main` checkout, before any
# bundled content is checked out or executed. Everything in the bundle is data
# written by a runner that may have been compromised, so it is refused unless it
# is exactly the shape an automatic update has.
#
# Uses bash, git and jq only. It must never run npm or node: that is the point of
# the job it runs in.
#
# Usage: verify-release-handoff.sh <bundle> <api-version>
# Run from a clone whose `origin` has `main`. On success prints `sha=` and
# `new_version=`, and appends them to $GITHUB_OUTPUT when that is set.
set -euo pipefail

VERSION_RE='^[0-9]+\.[0-9]+\.[0-9]+$'
API='@actual-app/api'
REF='refs/handoff/update'

# Values from the bundle can hold line breaks, and a new line starting with `::`
# is a runner command. Escape them the way the runner documents.
refuse() {
  local m=$1
  m=${m//'%'/'%25'}; m=${m//$'\r'/'%0D'}; m=${m//$'\n'/'%0A'}
  echo "::error::${m} (#863)"
  exit 1
}

[ "$#" -eq 2 ] || { echo "usage: $0 <bundle> <api-version>" >&2; exit 2; }
bundle=$1
api_version=$2

[[ "$api_version" =~ $VERSION_RE ]] || refuse "API version is not X.Y.Z; refusing to push"

# Full ref names and a SHA from here on: a bundled tag called `origin/main` would
# win over the remote branch in a short name, and hide commits from every check.
git fetch --quiet origin '+refs/heads/main:refs/remotes/origin/main'
base=$(git rev-parse --verify 'refs/remotes/origin/main^{commit}')

# A bundle made from an older main still names that commit as its prerequisite,
# which this clone has, so `verify` passes and the ancestry check below refuses it.
git bundle verify --quiet "$bundle" >/dev/null 2>&1 || refuse "bundle is not valid for this repository; refusing to push"
git -c fetch.fsckObjects=true -c transfer.fsckObjects=true fetch --quiet --no-tags "$bundle" \
  "+refs/heads/deps/actual-api-${api_version}:${REF}" 2>/dev/null \
  || refuse "bundle does not hold deps/actual-api-${api_version}; refusing to push"
sha=$(git rev-parse --verify "${REF}^{commit}")

git merge-base --is-ancestor "$base" "$sha" || refuse "bundle does not fast-forward origin/main"
[ "$sha" != "$base" ] || refuse "bundle holds no commit; refusing to push"
[ -z "$(git rev-list --merges "${base}..${sha}")" ] || refuse "bundle holds a merge commit; refusing to push"

allowed_path() {
  case "$1" in
    package.json|package-lock.json|README.md|VERSION) return 0 ;;
    docs/*/*) return 1 ;;
    docs/*.md) return 0 ;;
  esac
  return 1
}

# EVERY commit, not only the end result: a workflow edit that a later commit
# undoes would still reach main's history. --no-renames makes a rename show as a
# delete plus an add, both refused. -z keeps unusual file names literal. The list
# goes through a file so a git failure stops the script (set -e does not see
# inside a process substitution).
changes=$(mktemp)
trap 'rm -f "$changes"' EXIT
git rev-list "${base}..${sha}" \
  | git diff-tree --stdin --no-commit-id -r -z --raw --no-renames --no-abbrev > "$changes"
while IFS= read -r -d '' meta && IFS= read -r -d '' path; do
  # meta: ":<old mode> <new mode> <old sha> <new sha> <status>". Only an in-place
  # edit of a regular file is expected, never an add, a delete, an executable bit
  # or a symlink.
  read -r old_mode new_mode _ _ status <<<"${meta#:}"
  if ! allowed_path "$path" || [ "$old_mode $new_mode $status" != '100644 100644 M' ]; then
    refuse "unexpected changed path ${path}; refusing to push"
  fi
done < "$changes"

# The docs reach npm and Docker Hub as they are, so only the three numbers an update
# writes may differ: the two markers of version-bump.js and the API range the workflow
# rewrites. "Any digit" is too wide: the account name in the README's image and links
# ends in digits. Per commit, on the blobs themselves.
markers_out() {
  git cat-file blob "$1" | LC_ALL=C sed -E \
    -e 's/(\*\*Version:\*\*[[:space:]]*)[0-9]+\.[0-9]+\.[0-9]+/\1N/g' \
    -e 's/(\*\*Tool Count:\*\*[[:space:]]*)[0-9]+/\1N/g' \
    -e 's/(@actual-app\/api \^)[0-9.]+/\1N/g'
}
while IFS= read -r -d '' meta && IFS= read -r -d '' path; do
  case "$path" in *.md) ;; *) continue ;; esac
  read -r _ _ old_blob new_blob _ <<<"${meta#:}"
  cmp -s <(markers_out "$old_blob") <(markers_out "$new_blob") \
    || refuse "${path} changed beyond version numbers; refusing to push"
done < "$changes"

show() { git show "$1:$2"; }

# package.json: the version, the tool count in the description ("89 tools") and
# the API range may differ, nothing else. A `scripts` entry would otherwise run
# in the publish pipeline.
# shellcheck disable=SC2016
shape='{
  rest: del(.version, .description, .dependencies[$api]),
  description: (.description // "" | gsub("[0-9]+ tools"; "N tools"))
}'

# package-lock.json: every package comes from the npm registry with a hash. npm reads
# an install source from more than `resolved`: a URL in `version` or `name`, one inside
# the key (`node_modules/x@http:host#`), or one in an entry's dependency maps, where it
# replaces the locked package. So each of those has its exact shape here, and an entry
# may only hold the fields listed: `inBundle` and `link` have no hash, `hasShrinkwrap`
# takes versions from a file nobody checked, and a field npm adds later is refused until
# someone looks at it. The root entry and everything outside `packages` must stay as on
# main, or an old-format `dependencies` tree could come back.
# The answer is `ok` or `bad:<key>`, never an empty string: a key that is only a line
# break would be dropped by $(...) and hide every bad entry after it.
# In jq `$` also matches before a final line break, so the patterns end in \z.
# shellcheck disable=SC2016
lock_check='
  def pkg: "(@[A-Za-z0-9._~-]+/)?[A-Za-z0-9_~-][A-Za-z0-9._~-]*";
  def is(re): type == "string" and test("\\A" + re + "\\z");
  def fields: ["version", "resolved", "integrity", "name", "license", "deprecated", "funding", "engines", "os", "cpu",
    "libc", "bin", "dev", "optional", "devOptional", "peer", "hasInstallScript", "workspaces", "dependencies",
    "optionalDependencies", "peerDependencies", "peerDependenciesMeta"];
  def range: "[0-9A-Za-z^~<>=|*+ -][0-9A-Za-z.^~<>=|*+ -]*";
  def ranges: . == null or (type == "object" and (to_entries
    | all((.key | is(pkg)) and (.value | is("(npm:" + pkg + "@)?" + range)))));
  def good:
    (.key | is("node_modules/" + pkg + "(/node_modules/" + pkg + ")*"))
    and (.value | type) == "object"
    and (.value.version | is("[0-9]+\\.[0-9]+\\.[0-9]+([-+][0-9A-Za-z.+-]+)?"))
    and (.value.resolved | is("https://registry\\.npmjs\\.org/[A-Za-z0-9@._~%/+-]+\\.tgz"))
    and (.value.integrity | is("sha512-[A-Za-z0-9+/]+=*"))
    and ((.value | has("name") | not) or (.value.name | is(pkg)))
    and all(.value.dependencies, .value.optionalDependencies, .value.peerDependencies; ranges)
    and ((.value | keys) - fields == []);
  if (.packages | type) != "object" or (.packages | length) < 2 then "bad:(no packages)" else
    ([ .packages | to_entries[] | select(.key != "") | select(good | not) | .key ]) as $bad
    | if ($bad | length) == 0 then "ok" else "bad:" + $bad[0] end
  end'
# shellcheck disable=SC2016
lock_rest='{ top: del(.version, .packages), root: (.packages[""] | del(.version, .dependencies[$api])) }'

# Both files are checked in EVERY commit, like the paths above: an install script or a
# foreign tarball that the next commit removes would stay in main's history, and a
# revert of the version bump would bring it back.
before=$(show "$base" package.json | jq -S --arg api "$API" "$shape")
lock_before=$(show "$base" package-lock.json | jq -S --arg api "$API" "$lock_rest")
commits=$(git rev-list --reverse "${base}..${sha}")
for commit in $commits; do
  after=$(show "$commit" package.json | jq -S --arg api "$API" "$shape" 2>/dev/null) \
    || refuse "bundled package.json is not valid; refusing to push"
  # tojson here and below: $(...) drops trailing line breaks, which would make
  # "1.2.4\n" look like 1.2.4. Inside JSON quotes they stay visible.
  range=$(show "$commit" package.json | jq -r --arg api "$API" '.dependencies[$api] | tojson')
  if [ "$before" != "$after" ] || [ "$range" != "\"^${api_version}\"" ]; then
    refuse "package.json changed outside version, description and the API range; refusing to push"
  fi

  lock=$(show "$commit" package-lock.json | jq -r "$lock_check" 2>/dev/null) \
    || refuse "bundled package-lock.json is not valid; refusing to push"
  [ "$lock" = ok ] || refuse "package-lock.json entry ${lock#bad:} does not resolve to the npm registry; refusing to push"
  lock_range=$(show "$commit" package-lock.json | jq -r --arg api "$API" '.packages[""].dependencies[$api] | tojson' 2>/dev/null) || lock_range=unreadable
  [ "$lock_before $range" = "$(show "$commit" package-lock.json | jq -S --arg api "$API" "$lock_rest" 2>/dev/null) $lock_range" ] \
    || refuse "package-lock.json changed outside version and packages; refusing to push"
  locked=$(show "$commit" package-lock.json | jq -r --arg api "$API" '.packages["node_modules/" + $api].version | tostring')
  [ "$locked" = "$api_version" ] || refuse "package-lock.json pins ${API} ${locked}, not ${api_version}; refusing to push"
done

# The version that gets tagged comes from here, never from a job output.
new_version=$(show "$sha" package.json | jq -r '.version | tojson')
new_version=${new_version#\"}; new_version=${new_version%\"}
[[ "$new_version" =~ $VERSION_RE ]] || refuse "bundled package.json version is not X.Y.Z; refusing to push"
[ "$(show "$sha" VERSION)" = "$new_version" ] || refuse "bundled VERSION differs from package.json; refusing to push"
# Only the next patch or minor, as version-bump.js writes it. A jump to 999.0.0
# would burn that version on npm, and #324 would then refuse every later update.
old_version=$(show "$base" package.json | jq -r '.version')
IFS=. read -r major minor patch <<<"$old_version"
case "$new_version" in
  "${major}.${minor}.$((patch + 1))"|"${major}.$((minor + 1)).0") ;;
  *) refuse "new version ${new_version} is not the next patch or minor of ${old_version}; refusing to push" ;;
esac

# The messages reach main as they are, where `[skip ci]` stops the publish
# pipeline and a closing keyword closes a ticket. An update is always these two.
# Compared as bytes: git log and $(...) both stop at or drop a NUL, which would hide
# whatever follows it.
message_is() { git cat-file commit "$1" | LC_ALL=C sed '1,/^$/d' | cmp -s - <(printf '%s\n' "$2"); }
if [ "$(git rev-list --count "${base}..${sha}")" -ne 2 ] \
  || ! message_is "${sha}^" "chore(deps): upgrade @actual-app/api to ${api_version}" \
  || ! message_is "$sha" "chore(release): bump version to ${new_version}"; then
  refuse "unexpected commit message or count; refusing to push"
fi
# The first commit upgrades the API, only the second one sets a version.
if [ "$(show "${sha}^" package.json | jq -r '.version | tojson')" != "\"${old_version}\"" ] || [ "$(show "${sha}^" VERSION)" != "$old_version" ]; then
  refuse "the upgrade commit changes the version; refusing to push"
fi

echo "sha=${sha}"
echo "new_version=${new_version}"
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  { echo "sha=${sha}"; echo "new_version=${new_version}"; } >> "$GITHUB_OUTPUT"
fi
