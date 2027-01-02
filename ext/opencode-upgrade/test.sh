#!/usr/bin/env bash
# Exercise a full prepare and review handoff with disposable local remotes.
set -euo pipefail
root=$(git rev-parse --show-toplevel)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export RUNNER_TEMP=$tmp GITHUB_STEP_SUMMARY=$tmp/summary GITHUB_OUTPUT=$tmp/output
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=fixture GIT_AUTHOR_EMAIL=fixture@example.invalid
export GIT_COMMITTER_NAME=$GIT_AUTHOR_NAME GIT_COMMITTER_EMAIL=$GIT_AUTHOR_EMAIL
export OPENCODE_RELEASE=v2.7.1 GITHUB_REPOSITORY=fixture/workspace OPENCODE_FORK_REPOSITORY=fixture/opencode
export GITHUB_SHA=0123456789012345678901234567890123456789
cd "$tmp"
git init -q -b main upstream
cd upstream
mkdir -p packages/{cli,protocol}
cp "$root/packages/protocol/openapi.json" packages/protocol/
for version in 2.7.0 2.7.1; do
  echo "{\"version\":\"$version\"}" > package.json
  cp package.json packages/cli/
  git add .
  git commit -qm "$version"
  git tag "v$version"
done
git switch -qc fork v2.7.0
cp -r "$root/ext" .
current=$(<ext/app-server-protocol-export/.opencode-release)
sed -i "s/${current#v}/2.7.0/g" ext/{README.md,app-server-protocol-export/.opencode-release,docker/pi/{Dockerfile,README.md},docker/pi-camera/Dockerfile}
git add .
git commit -qm overlay
printf 'fixture-only extension\n' > ext/fixture.txt
git add ext/fixture.txt
git commit -qm 'second overlay commit'
git init -q --bare -b main "$tmp/origin"
git push -q "$tmp/origin" HEAD:main
cd "$tmp"
cat >gh <<'MOCK'
#!/usr/bin/env bash
case "$1 $2" in
  "api repos/anomalyco/opencode/releases/latest") echo "$OPENCODE_RELEASE" ;;
  "pr list"|"pr close") ;;
  "api user") echo fixture-bot ;;
  "api repos/fixture/opencode/pulls/1")
    jq '{state:"open",draft:false,user:{login:"fixture-bot"},body:"<!-- surestinfo-opencode-rebase-run: 42 -->",
         base:{ref:("automation/opencode-review-base-2.7.1-"+.previous_main[:12]),sha:.rebased_base,repo:{full_name:env.OPENCODE_FORK_REPOSITORY}},
         head:{ref:("automation/opencode-rebased-2.7.1-"+.previous_main[:12]),sha:.candidate,repo:{full_name:env.OPENCODE_FORK_REPOSITORY}}}' "$record" ;;
  "api repos/fixture/workspace/actions/runs/42")
    jq '{path:".github/workflows/surestinfo-opencode-upgrade.yml",head_branch:"main",head_repository:{full_name:env.GITHUB_REPOSITORY},
         event:"schedule",status:"completed",conclusion:"success",head_sha:(env.REVIEW_WORKFLOW_SHA // .workflow_sha)}' "$record" ;;
  "api --paginate")
    jq '[[{user:{login:"fixture"},state:"APPROVED",commit_id:(env.APPROVED // .candidate)}]]' "$record" ;;
  "run download") cp "$record" "${!#}/" ;;
  "api repos/anomalyco/opencode/releases/tags/"*)
    jq -n '{assets:[("arm64","x64") as $arch|{name:("opencode-linux-"+$arch+".tar.gz"),digest:("sha256:"+("a"*64))}]}' ;;
  *) exit 1 ;;
esac
MOCK
chmod +x gh
export PATH="$tmp:$PATH"
for job in build review; do
  git clone -q "$tmp/origin" "$tmp/$job"
  cd "$tmp/$job"
  git config url."$tmp/upstream".insteadOf https://github.com/anomalyco/opencode.git
  script=ext/opencode-upgrade/upgrade.sh
  if [[ $job == build ]]; then
    PUSH_TOKEN_CONFIGURED=true bash "$script" plan
    grep -Fxq "release=$OPENCODE_RELEASE" "$GITHUB_OUTPUT"
    bash "$script" prepare
    node ext/opencode-upgrade/check.mjs
    build_record=$tmp/opencode-rebase/record.json
    previous=$(jq -r .previous_main "$build_record")
    upstream=$(jq -r .upstream_commit "$build_record")
    base=$(jq -r .rebased_base "$build_record")
    test "$(git rev-list --count "$upstream..$base")" = 2
    test "$(git merge-base "$previous" "$base")" = "$(git rev-parse refs/opencode-upgrade/upstream/v2.7.0)"
    git diff --exit-code "$previous" "$base" -- ext
    git diff --exit-code "$upstream" "$base" -- . ':(top,exclude)ext'
  else
    OPENCODE_UPGRADE_BOT_TOKEN=fixture bash "$script" stage-review >/dev/null
    export record=$tmp/opencode-rebase-review.json
    candidate=$(jq -r .candidate "$record")
    previous=$(git rev-parse HEAD)
    export REVIEW_PR=1 OPENCODE_UPGRADE_BOT_TOKEN=fixture
    if APPROVED="$previous" bash "$script" publish >/dev/null 2>&1; then exit 1; fi
    if REVIEW_WORKFLOW_SHA="$previous" bash "$script" publish >/dev/null 2>&1; then exit 1; fi
    bash "$script" publish >/dev/null
    remote() { git --git-dir="$tmp/origin" rev-parse "$1"; }
    test "$(remote main)" = "$candidate"
    test "$(remote "surestinfo/archive-main-$previous")" = "$previous"
    test "$(remote "surestinfo/pin-$candidate")" = "$candidate"
    if bash "$script" stage-review >/dev/null 2>&1; then exit 1; fi
  fi
done
# Reject even an outside-ext change that a later fork commit restores.
cd "$tmp/upstream"
printf '%s\n' 'fork-only' > outside.txt
git add outside.txt
git commit -qm 'unexpected outside change'
git rm -q outside.txt
git commit -qm 'undo unexpected outside change'
git push -q --force "$tmp/origin" HEAD:main
git clone -q "$tmp/origin" "$tmp/outside-history"
cd "$tmp/outside-history"
git config url."$tmp/upstream".insteadOf https://github.com/anomalyco/opencode.git
if bash ext/opencode-upgrade/upgrade.sh prepare >"$tmp/outside.log" 2>&1; then exit 1; fi
grep -Fq 'fork history contains changes outside ext/' "$tmp/outside.log"
echo 'OpenCode rebase, focused review, approval, publication, archival and history checks passed'
