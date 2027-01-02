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
export OPENCODE_RELEASE=v2.7.1 GITHUB_REPOSITORY=fixture/opencode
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
mkdir -p .github/workflows
cp -r "$root/ext" .
cp "$root/.github/workflows/surestinfo-opencode-upgrade.yml" .github/workflows/
current=$(<ext/app-server-protocol-export/.opencode-release)
sed -i "s/${current#v}/2.7.0/g" ext/{README.md,app-server-protocol-export/.opencode-release,docker/pi/{Dockerfile,README.md},docker/pi-camera/Dockerfile}
git add .
git commit -qm overlay
git init -q --bare -b main "$tmp/origin"
git push -q "$tmp/origin" HEAD:main
cd "$tmp"
cat >gh <<'MOCK'
#!/usr/bin/env bash
case "$1 $2" in
  "api repos/anomalyco/opencode/releases/latest") echo "$OPENCODE_RELEASE" ;;
  "pr list"|"pr close") ;;
  "api repos/fixture/opencode/pulls/1")
    jq '{state:"open",draft:false,user:{login:"github-actions[bot]"},body:"<!-- surestinfo-opencode-import-run: 42 -->",
         base:{ref:("automation/opencode-review-base-2.7.1-"+.previous_main[:12]),sha:.imported_base,repo:{full_name:env.GITHUB_REPOSITORY}},
         head:{ref:("automation/opencode-imported-2.7.1-"+.previous_main[:12]),sha:.candidate,repo:{full_name:env.GITHUB_REPOSITORY}}}' "$record" ;;
  "api repos/fixture/opencode/actions/runs/42")
    jq '{path:".github/workflows/surestinfo-opencode-upgrade.yml",head_branch:"main",head_repository:{full_name:env.GITHUB_REPOSITORY},
         event:"schedule",status:"completed",conclusion:"success",head_sha:.previous_main}' "$record" ;;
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
  else
    OPENCODE_UPGRADE_PUSH_TOKEN=fixture bash "$script" stage-review >/dev/null
    export record=$tmp/opencode-import-review.json
    candidate=$(jq -r .candidate "$record")
    previous=$(git rev-parse HEAD)
    export REVIEW_PR=1 OPENCODE_UPGRADE_PUSH_TOKEN=fixture
    if APPROVED="$previous" bash "$script" publish >/dev/null 2>&1; then exit 1; fi
    bash "$script" publish >/dev/null
    remote() { git --git-dir="$tmp/origin" rev-parse "$1"; }
    test "$(remote main)" = "$candidate"
    test "$(remote "surestinfo/archive-main-$previous")" = "$previous"
    test "$(remote "surestinfo/pin-$candidate")" = "$candidate"
    if bash "$script" stage-review >/dev/null 2>&1; then exit 1; fi
  fi
done
echo 'OpenCode release import, review, approval, publication, archive and stale review checks passed'
