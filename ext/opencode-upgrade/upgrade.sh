#!/usr/bin/env bash
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

readonly upstream_url=https://github.com/anomalyco/opencode.git
readonly workflow_file=.github/workflows/surestinfo-opencode-upgrade.yml
readonly snapshot_dir=ext/app-server-protocol-export
readonly stable_tag_pattern='^v[0-9]+\.[0-9]+\.[0-9]+$'
readonly bot_name='github-actions[bot]'
readonly bot_email='41898282+github-actions[bot]@users.noreply.github.com'
readonly source_paths=(. ':(top,exclude)ext' ":(top,exclude,literal)$workflow_file")
readonly pins=(ext/README.md ext/docker/pi/README.md ext/docker/pi/Dockerfile
  ext/docker/pi-camera/Dockerfile ext/docker/pi/opencode.sha256 "$snapshot_dir/.opencode-release")

fail() {
  echo "::error::$*" >&2
  exit 1
}

check_release_tag() {
  [[ "$1" =~ $stable_tag_pattern ]] || fail "Expected an official stable OpenCode release tag, got $1"
}

workspace_release() {
  git show "$1:package.json" | jq -er '"v" + .version'
}

review_branches() {
  local suffix="${1#v}-${2:0:12}"
  review_base_branch="automation/opencode-review-base-$suffix"
  review_head_branch="automation/opencode-imported-$suffix"
}

find_pull_request() {
  gh pr list --repo "$GITHUB_REPOSITORY" --base "$review_base_branch" --head "$review_head_branch" \
    --state "$1" --limit 1 --json state,url --jq '.[0] | if . == null then "" else "\(.state) \(.url)" end'
}

plan() {
  local release current protocol_release existing_pr review_state=all
  release="$(gh api repos/anomalyco/opencode/releases/latest --jq .tag_name)"
  check_release_tag "$release"
  current="$(workspace_release HEAD)"
  check_release_tag "$current"
  protocol_release="$(git show "HEAD:$snapshot_dir/.opencode-release" 2>/dev/null || true)"

  if [[ "$release" == "$current" ]]; then
    [[ "$release" == "$protocol_release" ]] || fail "Main has inconsistent release pins."
    printf 'Fork main already has %s and its protocol export.\n' "$release" >> "$GITHUB_STEP_SUMMARY"
    return
  fi
  if [[ "$(printf '%s\n' "$release" "$current" | sort -V | tail -n1)" != "$release" ]]; then
    printf 'Fork main is already newer (%s) than the current upstream release (%s).\n' \
      "$current" "$release" >> "$GITHUB_STEP_SUMMARY"
    return
  fi

  review_branches "$release" "$(git rev-parse HEAD)"
  if [[ "${GITHUB_EVENT_NAME:-}" == workflow_dispatch ]]; then
    review_state=open
  fi
  existing_pr="$(find_pull_request "$review_state")"
  if [[ -n "$existing_pr" ]]; then
    printf 'A review PR for %s and this fork starting point already exists (%s).\n' \
      "$release" "$existing_pr" >> "$GITHUB_STEP_SUMMARY"
    return
  fi
  [[ "${PUSH_TOKEN_CONFIGURED:-}" == true ]] ||
    fail 'Add the OPENCODE_UPGRADE_PUSH_TOKEN repository Actions secret. See ext/README.md.'
  printf 'release=%s\n' "$release" >> "$GITHUB_OUTPUT"
}

current_main() {
  git ls-remote --exit-code origin refs/heads/main | cut -f1
}

require_current_main() {
  [[ "$(current_main)" == "$1" ]] ||
    fail 'Fork main moved. Prepare and review a fresh candidate for the current main.'
}

fetch_release() {
  local release="$1" ref="refs/opencode-upgrade/upstream/$1"
  check_release_tag "$release"
  git fetch --no-tags "$upstream_url" "refs/tags/$release:$ref"
  git rev-parse "$ref^{commit}"
}

verify_source() {
  local upstream_commit="$1" tip="$2"
  git merge-base --is-ancestor "$upstream_commit" "$tip" ||
    fail "The official release commit $upstream_commit is missing from the ancestry of $tip."
  git diff --quiet "$upstream_commit" "$tip" -- "${source_paths[@]}" ||
    fail "Source at $tip differs from $upstream_commit outside ext/ and $workflow_file."
}

verify_fork_history() {
  local old_upstream="$1" old_tip="$2" new_upstream="$3" imported_tip="$4"
  verify_source "$old_upstream" "$old_tip"
  verify_source "$new_upstream" "$imported_tip"
  [[ "$(git show -s --format=%P "$imported_tip")" == "$old_tip $new_upstream" ]] ||
    fail 'Unexpected parents for the upstream integration.'
  git diff --quiet "$old_tip" "$imported_tip" -- ext "$workflow_file" ||
    fail 'Import changed the fork overlay.'
}

commit_upgrade() {
  git -c user.name="$bot_name" -c user.email="$bot_email" commit --no-gpg-sign -m "$1"
}

prepare() {
  local previous_main previous_release previous_upstream upstream_commit imported_base
  previous_main="$(git rev-parse HEAD)"
  require_current_main "$previous_main"

  previous_release="$(workspace_release "$previous_main")"
  previous_upstream="$(fetch_release "$previous_release")"
  upstream_commit="$(fetch_release "$OPENCODE_RELEASE")"
  [[ "$(workspace_release "$upstream_commit")" == "$OPENCODE_RELEASE" ]] ||
    fail "The official tag $OPENCODE_RELEASE does not match its package version."

  verify_source "$previous_upstream" "$previous_main"
  [[ -z "$(git ls-tree "$upstream_commit" -- ext "$workflow_file")" ]] ||
    fail 'Upstream now owns a reserved path.'
  git switch --detach "$previous_main"
  git restore --source="$upstream_commit" --staged --worktree -- "${source_paths[@]}"
  # A two-parent import keeps existing workspace pins reachable without rewriting main.
  export GIT_AUTHOR_DATE="$(git show -s --format=%aI "$upstream_commit")"
  export GIT_COMMITTER_DATE="$GIT_AUTHOR_DATE"
  imported_base="$(git -c user.name="$bot_name" -c user.email="$bot_email" \
    -c commit.gpgSign=false commit-tree "$(git write-tree)" -p "$previous_main" -p "$upstream_commit" \
    -m "Import official OpenCode $OPENCODE_RELEASE")"
  git reset --soft "$imported_base"
  verify_fork_history "$previous_upstream" "$previous_main" "$upstream_commit" "$imported_base"

  OLD="${previous_release#v}" NEW="${OPENCODE_RELEASE#v}" perl -pi -e \
    's/(?<![0-9.])\Q$ENV{OLD}\E(?![0-9])/$ENV{NEW}/g' "${pins[@]}"
  gh api "repos/anomalyco/opencode/releases/tags/$OPENCODE_RELEASE" |
    jq -er '.assets as $assets | ("x64","arm64") as $arch |
      "opencode-linux-\($arch).tar.gz" as $name | $assets[] | select(.name == $name) |
      (.digest | capture("^sha256:(?<hash>[a-f0-9]{64})$").hash) + "  " + $name' > ext/docker/pi/opencode.sha256
  node ext/opencode-upgrade/check.mjs
  git add -- "${pins[@]}"
  commit_upgrade "Pin runtime and release assets to $OPENCODE_RELEASE"
  local release="$OPENCODE_RELEASE" candidate
  candidate="$(git rev-parse HEAD)"
  verify_review

  mkdir -p "$RUNNER_TEMP/opencode-import"
  write_record "$RUNNER_TEMP/opencode-import/record.json"
  git update-ref refs/opencode-upgrade/build-base "$imported_base"
  git update-ref refs/opencode-upgrade/build-candidate "$candidate"
  git bundle create "$RUNNER_TEMP/opencode-import/candidate.bundle" \
    refs/opencode-upgrade/build-base refs/opencode-upgrade/build-candidate "^$upstream_commit" "^$previous_main"
}

write_record() {
  jq -n --arg release "$release" --arg previous_main "$previous_main" \
    --arg upstream "$upstream_commit" --arg base "$imported_base" --arg candidate "$candidate" \
    '{release: $release, previous_main: $previous_main, upstream_commit: $upstream, imported_base: $base, candidate: $candidate}' \
    > "$1"
}

load_record() {
  local record sha
  record="$(jq -er '[.release, .previous_main, .upstream_commit, .imported_base, .candidate] | @tsv' "$1")"
  IFS=$'\t' read -r release previous_main upstream_commit imported_base candidate <<< "$record"
  check_release_tag "$release"
  for sha in "$previous_main" "$upstream_commit" "$imported_base" "$candidate"; do
    [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || fail 'The upgrade record contains an invalid commit ID.'
  done
  review_branches "$release" "$previous_main"
}

verify_review() {
  local path
  local -a exclusions=()
  verify_source "$upstream_commit" "$imported_base"
  verify_source "$upstream_commit" "$candidate"
  [[ "$(git show -s --format=%P "$candidate")" == "$imported_base" ]] ||
    fail 'Expected a single pin commit.'
  for path in "${pins[@]}"; do exclusions+=(":(top,exclude,literal)$path"); done
  git diff --quiet "$imported_base" "$candidate" -- . "${exclusions[@]}" ||
    fail 'Unexpected changes outside release pins.'
  [[ "$(git show "$candidate:$snapshot_dir/.opencode-release")" == "$release" ]] ||
    fail 'Wrong release marker.'
}

push_to_fork() {
  local push_auth
  [[ -n "${OPENCODE_UPGRADE_PUSH_TOKEN:-}" ]] || fail 'The fork push token is missing.'
  push_auth="$(printf 'x-access-token:%s' "$OPENCODE_UPGRADE_PUSH_TOKEN" | base64 -w0)"
  printf '::add-mask::%s\n' "$push_auth"
  OPENCODE_UPGRADE_AUTH_HEADER="AUTHORIZATION: basic $push_auth" \
    git --config-env=http.https://github.com/.extraheader=OPENCODE_UPGRADE_AUTH_HEADER push "$@"
}

stage_review() {
  local release previous_main upstream_commit imported_base candidate review_base_branch review_head_branch
  local bundle_dir="$RUNNER_TEMP/opencode-import" previous_upstream remote_refs existing_base existing_head
  load_record "$bundle_dir/record.json"
  [[ "$(git rev-parse HEAD)" == "$previous_main" ]] ||
    fail 'The build record has the wrong fork starting point.'
  require_current_main "$previous_main"
  previous_upstream="$(fetch_release "$(workspace_release "$previous_main")")"
  [[ "$(fetch_release "$release")" == "$upstream_commit" ]] ||
    fail "The official tag $release changed during the build."

  git fetch --no-tags "$bundle_dir/candidate.bundle" \
    refs/opencode-upgrade/build-base:refs/opencode-upgrade/local-base \
    refs/opencode-upgrade/build-candidate:refs/opencode-upgrade/local-candidate
  [[ "$(git rev-parse refs/opencode-upgrade/local-base)" == "$imported_base" && \
     "$(git rev-parse refs/opencode-upgrade/local-candidate)" == "$candidate" ]] ||
    fail 'The Git bundle does not match the build record.'
  verify_fork_history "$previous_upstream" "$previous_main" "$upstream_commit" "$imported_base"
  verify_review

  remote_refs="$(git ls-remote origin "refs/heads/$review_base_branch" "refs/heads/$review_head_branch")"
  existing_base="$(awk -v ref="refs/heads/$review_base_branch" '$2 == ref { print $1 }' <<< "$remote_refs")"
  existing_head="$(awk -v ref="refs/heads/$review_head_branch" '$2 == ref { print $1 }' <<< "$remote_refs")"
  if [[ -n "$existing_base" || -n "$existing_head" ]]; then
    [[ "$existing_base" == "$imported_base" && -n "$existing_head" ]] ||
      fail 'Existing review branches differ from this import. Inspect the branches before retrying.'
    git fetch --no-tags origin "refs/heads/$review_head_branch"
    [[ "$(git rev-parse FETCH_HEAD)" == "$existing_head" ]] ||
      fail 'The existing review branch moved during preparation.'
    git diff --quiet "$candidate" "$existing_head" ||
      fail 'The existing candidate differs from this build. Inspect the review branch before retrying.'
    candidate="$existing_head"
    verify_review
  else
    push_to_fork --atomic \
      "--force-with-lease=refs/heads/$review_base_branch:" \
      "--force-with-lease=refs/heads/$review_head_branch:" \
      origin "$imported_base:refs/heads/$review_base_branch" "$candidate:refs/heads/$review_head_branch"
  fi

  write_record "$RUNNER_TEMP/opencode-import-review.json"
}

open_review() {
  local release previous_main upstream_commit imported_base candidate review_base_branch review_head_branch
  local existing_pr pr_body pr_url
  load_record "$RUNNER_TEMP/opencode-import-review.json"
  existing_pr="$(find_pull_request open)"
  if [[ -n "$existing_pr" ]]; then
    printf 'Review PR for %s already exists (%s).\n' "$release" "$existing_pr" >> "$GITHUB_STEP_SUMMARY"
    return
  fi

  pr_body="$(printf '%s\n\n%s\n\n%s\n\n%s\n\n%s\n' \
    "Preserved the fork extensions on [OpenCode $release](https://github.com/anomalyco/opencode/releases/tag/$release) at $upstream_commit." \
    'The comparison shows the runtime and checksum changes after importing upstream.' \
    'Mark this PR ready and submit an approval for the candidate. Then run **Upgrade OpenCode** on main, choose **publish**, and enter this PR number.' \
    "[Build and import summary]($GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID)" \
    "<!-- surestinfo-opencode-import-run: $GITHUB_RUN_ID -->")"
  pr_url="$(gh pr create --repo "$GITHUB_REPOSITORY" --base "$review_base_branch" --head "$review_head_branch" \
    --draft --title "Review OpenCode $release upgrade" --body "$pr_body")"
  printf 'Review the imported candidate for %s: %s\n' "$release" "$pr_url" >> "$GITHUB_STEP_SUMMARY"
}

require_approval() {
  local number="$1" commit="$2" owner="${GITHUB_REPOSITORY%%/*}"
  gh api --paginate --slurp "repos/$GITHUB_REPOSITORY/pulls/$number/reviews?per_page=100" |
    jq -e --arg owner "$owner" --arg sha "$commit" '
      [flatten[] | select((.user.login | ascii_downcase) == ($owner | ascii_downcase))
        | select(.state == "APPROVED" or .state == "CHANGES_REQUESTED" or .state == "DISMISSED")]
      | last | .state == "APPROVED" and .commit_id == $sha
    ' >/dev/null ||
    fail "The fork owner must approve the exact candidate commit on PR #$number."
}

publish() {
  local release previous_main upstream_commit imported_base candidate review_base_branch review_head_branch
  local number="$REVIEW_PR" pr run run_id receipt_dir
  [[ "$number" =~ ^[1-9][0-9]*$ ]] || fail 'Enter the number of the approved upgrade review PR.'

  pr="$(gh api "repos/$GITHUB_REPOSITORY/pulls/$number")"
  jq -e --arg repo "$GITHUB_REPOSITORY" --arg bot "$bot_name" '
    .state == "open" and .draft == false and .user.login == $bot and
    .base.repo.full_name == $repo and .head.repo.full_name == $repo
  ' <<< "$pr" >/dev/null ||
    fail "PR #$number must be an open, ready review PR created by the fork workflow."
  run_id="$(jq -r '.body // ""' <<< "$pr" | sed -n 's/^<!-- surestinfo-opencode-import-run: \([1-9][0-9]*\) -->$/\1/p')"
  [[ "$run_id" =~ ^[1-9][0-9]*$ ]] || fail "PR #$number has no import build record."
  run="$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$run_id")"
  jq -e --arg file "$workflow_file" --arg repo "$GITHUB_REPOSITORY" '
    .path == $file and .head_branch == "main" and .head_repository.full_name == $repo and
    (.event == "workflow_dispatch" or .event == "schedule") and
    .status == "completed" and .conclusion == "success"
  ' <<< "$run" >/dev/null || fail 'The candidate must come from a successful preparation workflow.'

  receipt_dir="$(mktemp -d "$RUNNER_TEMP/opencode-review.XXXXXXXX")"
  gh run download "$run_id" --repo "$GITHUB_REPOSITORY" --name opencode-import-review --dir "$receipt_dir" ||
    fail "Could not retrieve the candidate record. If it expired, close PR #$number and run prepare manually."
  load_record "$receipt_dir/opencode-import-review.json"
  [[ "$(jq -r '.head_sha' <<< "$run")" == "$previous_main" ]] ||
    fail 'The review record and preparation run have different fork starting points.'
  jq -e --arg base "$review_base_branch" --arg base_sha "$imported_base" \
    --arg head "$review_head_branch" --arg sha "$candidate" '
    .base.ref == $base and .base.sha == $base_sha and .head.ref == $head and .head.sha == $sha
  ' <<< "$pr" >/dev/null || fail 'The review branches changed after preparation. Prepare a fresh candidate.'
  require_approval "$number" "$candidate"
  require_current_main "$previous_main"

  [[ "$(fetch_release "$release")" == "$upstream_commit" ]] ||
    fail "The official tag $release changed after preparation."
  git fetch --no-tags origin "refs/heads/$review_head_branch:refs/opencode-upgrade/publish-candidate"
  [[ "$(git rev-parse refs/opencode-upgrade/publish-candidate)" == "$candidate" ]] ||
    fail 'The candidate moved after approval.'
  verify_review

  push_to_fork --atomic "--force-with-lease=refs/heads/main:$previous_main" origin \
    "$previous_main:refs/tags/surestinfo/archive-main-$previous_main" \
    "$candidate:refs/tags/surestinfo/pin-$candidate" "$candidate:refs/heads/main"
  printf 'Published %s to fork main at %s and archived %s.\n' \
    "$release" "$candidate" "$previous_main" >> "$GITHUB_STEP_SUMMARY"
  if ! gh pr close "$number" --repo "$GITHUB_REPOSITORY"; then
    echo "::warning::Main was published successfully. Close review PR #$number on GitHub."
  fi
}

case "${1:-}" in
  plan) plan ;;
  prepare) prepare ;;
  stage-review) stage_review ;;
  open-review) open_review ;;
  publish) publish ;;
  *) fail 'Usage: upgrade.sh {plan|prepare|stage-review|open-review|publish}' ;;
esac
