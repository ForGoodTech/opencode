# OpenCode extensions for SurestInfo

The integration lives under ext. The rest of this checkout follows upstream
OpenCode v2.7.0. The SurestInfo workspace pins the fork as its opencode
submodule and owns the WebRTC gateway, operator configuration and browser UI.

## Layout

- docker/pi contains the base image, persistent service, single-request entrypoint and native HTTP
  and event adapter. Run docker/pi/build_image.sh from this directory.
- docker/pi-camera and docker/pi-web provide optional tooling layers on the
  base image. They inherit the same request protocol.
- app-server-protocol-export/openapi.json points to the OpenAPI schema shipped
  with the upstream protocol package so there is only one copy. The .opencode-release
  file pins the CLI version used by the image builders.
- examples/smoke.test.mjs exercises streaming, session lookup, resume and
  history with the real OpenCode CLI and a local inference fixture.
- examples/service.test.mjs checks the persistent service, cancellation, billing
  error handling, process recovery and provider configuration changes.
- examples/surface.test.mjs tests app mirroring and filesystem limits.
- examples/media.test.mjs uses an isolated X display, PulseAudio and FFmpeg.
- examples/team.test.mjs checks roster ownership, scheduling, cancellation and recovery.
- examples/team-{work,app,schedule}.test.mjs check member tools, dependencies, publication and grants.
- opencode-upgrade/check.mjs checks the release pins, API routes and events.

## Verify and upgrade

Run these commands from ext with Node 24 and the matching opencode binary on
PATH. The smoke test uses disposable storage. Initial startup can download
provider dependencies. No inference keys are required.

```sh
node opencode-upgrade/check.mjs
node examples/smoke.test.mjs
node examples/service.test.mjs
node examples/team.test.mjs
node examples/team-work.test.mjs
node examples/team-app.test.mjs
node examples/team-schedule.test.mjs
node examples/files.test.mjs
node examples/surface.test.mjs
node examples/media.test.mjs
```

## Upgrade OpenCode

Run **Upgrade OpenCode** from the Actions tab in the SurestInfo workspace
repository. Its workflow lives in the workspace so the OpenCode fork stays
identical to the official release outside `ext/`.

The workflow checks for a stable release every six hours. To check immediately,
run it on workspace main with **prepare**. Preparation rebases the fork commits
onto the official tag, verifies the rebased history and `ext/` tree, then
updates the version and Linux ARM64 and x64 checksums. The review PR compares
the new pin commit with the rebased fork tip. The workflow also records the fork
commit comparison and runs CLI tests with local inference. If a rebase or
compatibility check fails, resolve it before preparing a new candidate.

The workspace repository needs an Actions secret named
`OPENCODE_UPGRADE_BOT_TOKEN`. Use a fine-grained token from a dedicated account
with write access to this fork, limited to this repository, with Contents,
Workflows, and Pull requests read/write. Workflows permission allows publishing
the official release's upstream workflow files. The dedicated account creates
the PR so the fork owner can approve it. Configure main's branch rules to
allow the upgrade account's lease-checked update while protecting main from
other force pushes.

Mark the draft ready, approve its exact head as the fork owner, and leave it
open. Run **Upgrade OpenCode** on workspace main with **publish** and its PR
number. Publishing checks the successful preparation run, receipt, official
tag, approval, and unchanged fork main. One atomic push archives the previous
tip as `surestinfo/archive-main-<old-sha>`, creates
`surestinfo/pin-<new-sha>`, and advances main to the reviewed commit. Keep
both tags. If fork main moves or the receipt expires, prepare a fresh review.

Advance the workspace submodule to the published pin and update its gateway
defaults and test fixtures in the same PR. Run image and managed workspace
tests before releasing. Back up project homes before first starting v2, which
migrates native databases. Restore the backup with the prior image when
rolling back.
